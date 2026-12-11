import React, { useEffect, useState } from "react";
import { saveIndex, saveScene, newMeta, uid, getSettings, setSettings } from "./store.js";
import { signIn, signOut, isSignedIn, authPlatform } from "./auth.js";
import { syncNow, startAutoSync, scheduleSync, drive } from "./sync.js";
import { inkSupported, INK_LANGUAGES } from "./ink.js";

function ago(ts) {
  if (!ts) return "";
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  return new Date(ts).toLocaleDateString();
}

export default function NotesPanel({ idx, sync, onClose }) {
  const [signedIn, setSignedIn] = useState(isSignedIn());
  const [email, setEmail] = useState(localStorage.getItem("voiddraw-email") || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [renaming, setRenaming] = useState(null);
  const [confirmDel, setConfirmDel] = useState(null);
  const [settings, setS] = useState(getSettings());

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => { if (sync.state === "signed-out" && !isSignedIn()) setSignedIn(false); }, [sync.state]);

  const notes = Object.values(idx.notes).filter((n) => !n.deleted).sort((a, b) => b.updatedAt - a.updatedAt);

  async function doSignIn() {
    setBusy(true); setError("");
    try {
      await signIn();
      setSignedIn(true);
      try {
        const about = await (await drive("/about?fields=user(emailAddress)")).json();
        const em = about.user?.emailAddress || "";
        setEmail(em); localStorage.setItem("voiddraw-email", em);
      } catch {}
      startAutoSync();
      await syncNow();
    } catch (e) {
      setError(e.message || String(e));
    } finally { setBusy(false); }
  }

  async function doSignOut() {
    await signOut();
    localStorage.removeItem("voiddraw-email");
    setEmail(""); setSignedIn(false);
  }

  async function newNote() {
    const id = uid();
    await saveScene(id, { elements: [], appState: {}, files: {} });
    await saveIndex((i) => {
      i.notes[id] = newMeta(id, "Note " + new Date().toLocaleDateString(undefined, { day: "numeric", month: "short" }), true);
      i.currentId = id;
    });
    setRenaming(id);
    scheduleSync();
  }

  const open = (id) => { saveIndex((i) => { i.currentId = id; }); onClose(); };

  async function rename(id, title) {
    setRenaming(null);
    title = title.trim();
    if (!title) return;
    await saveIndex((i) => { if (i.notes[id]) { i.notes[id].title = title; i.notes[id].dirty = true; i.notes[id].updatedAt = Date.now(); } });
    scheduleSync(500);
  }

  async function remove(id) {
    setConfirmDel(null);
    await saveIndex((i) => {
      i.notes[id].deleted = true;
      if (i.currentId === id) {
        const rest = Object.values(i.notes).filter((n) => !n.deleted).sort((a, b) => b.updatedAt - a.updatedAt);
        if (rest.length) i.currentId = rest[0].id;
        else {
          const nid = uid();
          i.notes[nid] = newMeta(nid, "Untitled", false);
          i.currentId = nid;
        }
      }
    });
    scheduleSync(300);
  }

  const updateSetting = (patch) => setS(setSettings(patch));

  return (
    <div className="vd-panel-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="vd-panel">
        <header>
          <h2>Notes</h2>
          <button className="vd-icon" onClick={onClose} aria-label="Close">✕</button>
        </header>

        <section className="vd-account">
          {signedIn ? (
            <>
              <div className="vd-row">
                <div>
                  <div className="vd-strong">Google Drive sync on</div>
                  <div className="vd-muted">{email || "Signed in"}</div>
                </div>
                <button className="vd-btn" disabled={sync.state === "syncing"} onClick={() => syncNow()}>
                  {sync.state === "syncing" ? "Syncing…" : "Sync now"}
                </button>
              </div>
              <div className={"vd-status vd-" + sync.state}>
                {sync.state === "ok" ? `Synced ${ago(sync.lastSync)}` : sync.message || ""}
              </div>
              {sync.needsReauth && (
                <button className="vd-btn vd-primary" disabled={busy} onClick={async () => { await doSignOut(); await doSignIn(); }}>
                  {busy ? "Waiting for Google…" : "Sign in again"}
                </button>
              )}
              <button className="vd-link" onClick={doSignOut}>Sign out</button>
            </>
          ) : (
            <>
              <div className="vd-strong">Sync with your Google account</div>
              <div className="vd-muted">Notes are saved to a "VoidDraw" folder in your Google Drive and stay in sync between your PC and phone.</div>
              <button className="vd-btn vd-primary" disabled={busy} onClick={doSignIn}>
                {busy ? "Waiting for Google…" : "Sign in with Google"}
              </button>
              {authPlatform === "electron" && busy && <div className="vd-muted">Finish signing in in your browser, then come back here.</div>}
            </>
          )}
          {error && <div className="vd-error">{error}</div>}
        </section>

        <button className="vd-btn vd-new" onClick={newNote}>＋ New note</button>

        <ul className="vd-list">
          {notes.map((n) => (
            <li key={n.id} className={n.id === idx.currentId ? "vd-active" : ""}>
              {renaming === n.id ? (
                <input
                  autoFocus
                  defaultValue={n.title}
                  onBlur={(e) => rename(n.id, e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setRenaming(null); e.stopPropagation(); }}
                />
              ) : (
                <button className="vd-note" onClick={() => open(n.id)}>
                  <span className="vd-note-title">{n.title}</span>
                  <span className="vd-muted">
                    {ago(n.updatedAt)}
                    {signedIn && (n.dirty ? " · waiting to sync" : n.driveFileId ? " · in Drive" : "")}
                  </span>
                </button>
              )}
              <button className="vd-icon" title="Rename" onClick={() => setRenaming(n.id)}>✎</button>
              {confirmDel === n.id ? (
                <button className="vd-icon vd-danger" title="Confirm delete" onClick={() => remove(n.id)}>Delete?</button>
              ) : (
                <button className="vd-icon" title="Delete" onClick={() => setConfirmDel(n.id)}>🗑</button>
              )}
            </li>
          ))}
        </ul>

        {inkSupported && (
          <section className="vd-pen">
            <h3>S Pen</h3>
            <label className="vd-toggle">
              <input type="checkbox" checked={settings.penToText} onChange={(e) => updateSetting({ penToText: e.target.checked })} />
              <span>Turn S Pen handwriting into text</span>
            </label>
            <div className="vd-muted">Pick the pencil (draw) tool and write with the S Pen. After a short pause your writing becomes text in the hand-drawn font. Only stylus strokes are converted — finger and mouse drawings stay as drawings.</div>
            <label className="vd-field">
              Handwriting language
              <select value={settings.inkLang} onChange={(e) => updateSetting({ inkLang: e.target.value })}>
                {INK_LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
          </section>
        )}
      </aside>
    </div>
  );
}
