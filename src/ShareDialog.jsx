import React, { useEffect, useState } from "react";
import { shareNote, getShareMembers, removeMember, stopSharing, myEmail } from "./share.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ShareDialog({ note, signedIn, onClose }) {
  const [input, setInput] = useState("");
  const [members, setMembers] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmStop, setConfirmStop] = useState(false);
  const me = myEmail();

  useEffect(() => {
    if (!note?.shareId || !signedIn) return;
    getShareMembers(note.shareId).then((d) => setMembers(d?.members || [])).catch((e) => setError(e.message));
  }, [note?.shareId, signedIn]);

  async function add() {
    const emails = input.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean);
    const bad = emails.filter((e) => !EMAIL_RE.test(e));
    if (!emails.length) return;
    if (bad.length) { setError(`Not an email address: ${bad.join(", ")}`); return; }
    setBusy(true); setError("");
    try {
      const sid = await shareNote(note, emails);
      setInput("");
      const d = await getShareMembers(sid);
      setMembers(d?.members || []);
    } catch (e) {
      setError(e.code === "permission-denied" ? "Google didn't allow that. Try signing out and in again." : e.message);
    } finally { setBusy(false); }
  }

  async function remove(email) {
    setBusy(true); setError("");
    try { await removeMember(note, email); setMembers((m) => m.filter((x) => x !== email)); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function stop() {
    setBusy(true); setError("");
    try { await stopSharing(note); onClose(); }
    catch (e) { setError(e.message); setBusy(false); }
  }

  return (
    <div className="vd-sheet-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="vd-sheet" role="dialog" aria-label="Share note">
        <h3>Share “{note?.title}”</h3>
        {!signedIn ? (
          <p className="vd-muted">Sign in with Google in the Notes panel first. People you share with sign in to VoidDraw with their Google account and find the note under “Shared with me”.</p>
        ) : (
          <>
            <p className="vd-muted">Everyone you add can open and edit this note at the same time. Changes appear live on every device.</p>
            <div className="vd-share-add">
              <input
                type="email"
                inputMode="email"
                placeholder="name@gmail.com"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") add(); e.stopPropagation(); }}
                autoFocus
              />
              <button className="vd-btn vd-primary" disabled={busy || !input.trim()} onClick={add}>{busy ? "…" : "Share"}</button>
            </div>
            {members && (
              <ul className="vd-members">
                {members.map((m) => (
                  <li key={m}>
                    <span>{m}{m === me ? " (you)" : ""}</span>
                    {note.shareRole === "owner" && m !== me && (
                      <button className="vd-link" disabled={busy} onClick={() => remove(m)}>Remove</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {note?.shareId && note.shareRole === "owner" && (
              confirmStop
                ? <button className="vd-btn vd-danger-btn" disabled={busy} onClick={stop}>Stop sharing – others lose access</button>
                : <button className="vd-link vd-danger" onClick={() => setConfirmStop(true)}>Stop sharing…</button>
            )}
          </>
        )}
        {error && <div className="vd-error">{error}</div>}
        <div className="vd-sheet-actions"><button className="vd-btn" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}
