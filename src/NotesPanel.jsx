import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  saveIndex, createNote, createFolder, updateFolder, deleteFolder, updateNoteMeta,
  getSettings, setSettings, liveFolders, isInside, folderPath,
} from "./store.js";
import { signIn, signOut, isSignedIn, authPlatform } from "./auth.js";
import { syncNow, startAutoSync, scheduleSync, drive } from "./sync.js";
import { inkSupported, INK_LANGUAGES } from "./ink.js";
import ShareDialog from "./ShareDialog.jsx";
import { refreshSharedWithMe, leaveShare } from "./share.js";
import { syncNativePenSetting } from "./pen.js";

function ago(ts) {
  if (!ts) return "";
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  return new Date(ts).toLocaleDateString();
}

const Icon = {
  folder: (open) => (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
      {open
        ? <path d="M3 7.5V18a1 1 0 0 0 1 1h14.5a1 1 0 0 0 1-.8L21 10H7.2a1 1 0 0 0-1 .8L4.5 19M3 7.5V6a1 1 0 0 1 1-1h5l2 2h7a1 1 0 0 1 1 1v2" />
        : <path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />}
    </svg>
  ),
  note: () => (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h4" />
    </svg>
  ),
  more: () => (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
  ),
  chevron: (open) => (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform .12s" }} aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
  ),
  people: () => (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="9" cy="8" r="3.2" /><path d="M3 19c.8-3.2 3.2-5 6-5s5.2 1.8 6 5M16 5.5a3 3 0 0 1 0 5.6M18 14c1.8.6 2.8 2.4 3 5" /></svg>
  ),
};

export default function NotesPanel({ idx, sync, onClose }) {
  const [signedIn, setSignedIn] = useState(isSignedIn());
  const [email, setEmail] = useState(localStorage.getItem("voiddraw-email") || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [renaming, setRenaming] = useState(null); // {kind, id}
  const [menu, setMenu] = useState(null); // {kind, id}
  const [moving, setMoving] = useState(null); // {kind, id}
  const [sharing, setSharing] = useState(null); // note id
  const [confirmDel, setConfirmDel] = useState(null);
  const [query, setQuery] = useState("");
  const [dragOver, setDragOver] = useState(null);
  const [settings, setS] = useState(getSettings());
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") { if (menu || moving || sharing) { setMenu(null); setMoving(null); setSharing(null); } else onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, menu, moving, sharing]);

  useEffect(() => { if (sync.state === "signed-out" && !isSignedIn()) setSignedIn(false); }, [sync.state]);
  useEffect(() => { if (signedIn) refreshSharedWithMe().catch(() => {}); }, [signedIn]);

  const folders = useMemo(() => liveFolders(idx), [idx]);
  const notes = useMemo(() => Object.values(idx.notes).filter((n) => !n.deleted), [idx]);
  const myNotes = notes.filter((n) => n.shareRole !== "guest");
  const sharedWithMe = notes.filter((n) => n.shareRole === "guest");

  // ---------------- account ----------------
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
      refreshSharedWithMe().catch(() => {});
    } catch (e) {
      setError(e.message || String(e));
    } finally { setBusy(false); }
  }
  async function doSignOut() {
    await signOut();
    localStorage.removeItem("voiddraw-email");
    setEmail(""); setSignedIn(false);
  }

  // ---------------- actions ----------------
  const open = (id) => { saveIndex((i) => { i.currentId = id; }); onClose(); };
  const toggle = (id) => saveIndex((i) => { i.expanded[id] = !i.expanded[id]; });

  async function newNote(folderId = null) {
    const id = await createNote({ folderId });
    setRenaming({ kind: "note", id });
    scheduleSync();
  }
  async function newFolder(parentId = null) {
    const id = await createFolder("New folder", parentId);
    setRenaming({ kind: "folder", id });
    scheduleSync(800);
  }
  async function commitRename(kind, id, value) {
    setRenaming(null);
    const name = value.trim();
    if (!name) return;
    if (kind === "note") await updateNoteMeta(id, { title: name });
    else await updateFolder(id, { name });
    scheduleSync(600);
  }
  async function moveTo(item, folderId) {
    setMoving(null); setMenu(null);
    if (item.kind === "note") {
      await updateNoteMeta(item.id, { folderId });
    } else {
      if (folderId && isInside(idx.folders, folderId, item.id)) return; // can't move into itself
      await updateFolder(item.id, { parentId: folderId });
    }
    if (folderId) saveIndex((i) => { i.expanded[folderId] = true; });
    scheduleSync(600);
  }
  async function removeNote(id) {
    setConfirmDel(null); setMenu(null);
    const n = idx.notes[id];
    if (n?.shareRole === "guest") await leaveShare(n).catch(() => {});
    await saveIndex((i) => {
      i.notes[id].deleted = true;
      if (i.currentId === id) {
        const rest = Object.values(i.notes).filter((x) => !x.deleted).sort((a, b) => b.updatedAt - a.updatedAt);
        i.currentId = rest[0]?.id;
      }
    });
    if (!Object.values((await saveIndex()).notes).some((x) => !x.deleted)) await createNote({ title: "Untitled" });
    scheduleSync(300);
  }
  async function removeFolder(id) {
    setConfirmDel(null); setMenu(null);
    await deleteFolder(id);
    scheduleSync(600);
  }

  // ---------------- drag & drop (desktop) ----------------
  const dragProps = (kind, id) => ({
    draggable: renaming?.id !== id,
    onDragStart: (e) => { e.dataTransfer.setData("text/voiddraw", JSON.stringify({ kind, id })); e.dataTransfer.effectAllowed = "move"; },
  });
  const dropProps = (folderId) => ({
    onDragOver: (e) => { if (e.dataTransfer.types.includes("text/voiddraw")) { e.preventDefault(); setDragOver(folderId ?? "root"); } },
    onDragLeave: () => setDragOver(null),
    onDrop: (e) => {
      e.preventDefault(); setDragOver(null);
      try { moveTo(JSON.parse(e.dataTransfer.getData("text/voiddraw")), folderId); } catch {}
    },
  });

  // ---------------- rendering ----------------
  const q = query.trim().toLowerCase();
  const sortNotes = (list) => [...list].sort((a, b) => b.updatedAt - a.updatedAt);
  const sortFolders = (list) => [...list].sort((a, b) => a.name.localeCompare(b.name));

  function RenameInput({ kind, id, value }) {
    return (
      <input
        className="vd-rename"
        autoFocus
        defaultValue={value}
        onFocus={(e) => e.target.select()}
        onBlur={(e) => commitRename(kind, id, e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setRenaming(null); e.stopPropagation(); }}
      />
    );
  }

  function ItemMenu({ kind, id }) {
    const n = kind === "note" ? idx.notes[id] : null;
    const isGuest = n?.shareRole === "guest";
    return (
      <div className="vd-menu" role="menu" onPointerDown={(e) => e.stopPropagation()}>
        {kind === "folder" && <button role="menuitem" onClick={() => { setMenu(null); newNote(id); }}>New note here</button>}
        {kind === "folder" && <button role="menuitem" onClick={() => { setMenu(null); newFolder(id); }}>New subfolder</button>}
        {!isGuest && <button role="menuitem" onClick={() => { setMenu(null); setRenaming({ kind, id }); }}>Rename</button>}
        {!isGuest && <button role="menuitem" onClick={() => { setMenu(null); setMoving({ kind, id }); }}>Move to…</button>}
        {kind === "note" && !isGuest && <button role="menuitem" onClick={() => { setMenu(null); setSharing(id); }}>{n?.shareId ? "Sharing…" : "Share…"}</button>}
        {confirmDel === id
          ? <button role="menuitem" className="vd-danger" onClick={() => (kind === "note" ? removeNote(id) : removeFolder(id))}>
              {kind === "folder" ? "Delete folder (notes move up)" : isGuest ? "Remove from my list" : "Yes, delete note"}
            </button>
          : <button role="menuitem" className="vd-danger" onClick={() => setConfirmDel(id)}>{isGuest ? "Remove…" : "Delete…"}</button>}
      </div>
    );
  }

  function NoteRow({ n, depth }) {
    const active = n.id === idx.currentId;
    return (
      <li className={"vd-row" + (active ? " vd-active" : "")} style={{ "--depth": depth }} {...dragProps("note", n.id)}>
        {renaming?.kind === "note" && renaming.id === n.id ? (
          RenameInput({ kind: "note", id: n.id, value: n.title })
        ) : (
          <button className="vd-item" onClick={() => open(n.id)}>
            <span className="vd-item-icon">{Icon.note()}</span>
            <span className="vd-item-text">
              <span className="vd-item-title">{n.title}</span>
              <span className="vd-muted">
                {ago(n.updatedAt)}
                {n.shareId && <> · <span className="vd-inline-icon">{Icon.people()}</span> {n.shareRole === "guest" ? `from ${n.shareOwner || "someone"}` : "shared"}</>}
                {q && n.folderId && <> · {folderPath(idx, n.folderId).join(" / ")}</>}
                {signedIn && !n.shareId && n.dirty && " · waiting to sync"}
              </span>
            </span>
          </button>
        )}
        <button className="vd-icon vd-more" aria-label={`More actions for ${n.title}`} onClick={(e) => { e.stopPropagation(); setConfirmDel(null); setMenu(menu?.id === n.id ? null : { kind: "note", id: n.id }); }}>{Icon.more()}</button>
        {menu?.id === n.id && ItemMenu({ kind: "note", id: n.id })}
      </li>
    );
  }

  function FolderNode({ f, depth }) {
    const isOpen = !!idx.expanded[f.id];
    const childFolders = sortFolders(folders.filter((x) => x.parentId === f.id));
    const childNotes = sortNotes(myNotes.filter((n) => n.folderId === f.id));
    const count = childNotes.length;
    return (
      <>
        <li className={"vd-row vd-folder" + (dragOver === f.id ? " vd-drop" : "")} style={{ "--depth": depth }} {...dragProps("folder", f.id)} {...dropProps(f.id)}>
          {renaming?.kind === "folder" && renaming.id === f.id ? (
            RenameInput({ kind: "folder", id: f.id, value: f.name })
          ) : (
            <button className="vd-item" onClick={() => toggle(f.id)} aria-expanded={isOpen}>
              <span className="vd-chev">{Icon.chevron(isOpen)}</span>
              <span className="vd-item-icon vd-folder-icon">{Icon.folder(isOpen)}</span>
              <span className="vd-item-text"><span className="vd-item-title">{f.name}</span></span>
              {!isOpen && count > 0 && <span className="vd-count">{count}</span>}
            </button>
          )}
          <button className="vd-icon vd-more" aria-label={`More actions for folder ${f.name}`} onClick={(e) => { e.stopPropagation(); setConfirmDel(null); setMenu(menu?.id === f.id ? null : { kind: "folder", id: f.id }); }}>{Icon.more()}</button>
          {menu?.id === f.id && ItemMenu({ kind: "folder", id: f.id })}
        </li>
        {isOpen && childFolders.map((c) => <React.Fragment key={c.id}>{FolderNode({ f: c, depth: depth + 1 })}</React.Fragment>)}
        {isOpen && childNotes.map((n) => <React.Fragment key={n.id}>{NoteRow({ n: n, depth: depth + 1 })}</React.Fragment>)}
        {isOpen && !childFolders.length && !childNotes.length && (
          <li className="vd-row vd-empty" style={{ "--depth": depth + 1 }}><span className="vd-muted">Empty folder</span></li>
        )}
      </>
    );
  }

  function MoveDialog({ item }) {
    const current = item.kind === "note" ? idx.notes[item.id]?.folderId || null : idx.folders[item.id]?.parentId || null;
    const options = [{ id: null, label: "Notes (top level)", depth: 0 }];
    const walk = (parentId, depth) => {
      for (const f of sortFolders(folders.filter((x) => (x.parentId || null) === parentId))) {
        if (item.kind === "folder" && isInside(idx.folders, f.id, item.id)) continue;
        options.push({ id: f.id, label: f.name, depth });
        walk(f.id, depth + 1);
      }
    };
    walk(null, 1);
    return (
      <div className="vd-sheet-backdrop" onPointerDown={(e) => e.target === e.currentTarget && setMoving(null)}>
        <div className="vd-sheet" role="dialog" aria-label="Move to folder">
          <h3>Move “{item.kind === "note" ? idx.notes[item.id]?.title : idx.folders[item.id]?.name}” to…</h3>
          <ul>
            {options.map((o) => (
              <li key={o.id || "root"}>
                <button disabled={o.id === current} style={{ paddingLeft: 12 + o.depth * 16 }} onClick={() => moveTo(item, o.id)}>
                  <span className="vd-item-icon vd-folder-icon">{Icon.folder(false)}</span> {o.label}{o.id === current ? " (current)" : ""}
                </button>
              </li>
            ))}
          </ul>
          <div className="vd-sheet-actions">
            <button className="vd-btn" onClick={async () => { const id = await createFolder("New folder", null); await moveTo(item, id); setRenaming({ kind: "folder", id }); }}>New folder</button>
            <button className="vd-btn" onClick={() => setMoving(null)}>Cancel</button>
          </div>
        </div>
      </div>
    );
  }

  const rootFolders = sortFolders(folders.filter((f) => !f.parentId || !idx.folders[f.parentId] || idx.folders[f.parentId].deleted));
  const rootNotes = sortNotes(myNotes.filter((n) => !n.folderId || !idx.folders[n.folderId] || idx.folders[n.folderId].deleted));
  const searchResults = q ? sortNotes(notes.filter((n) => n.title.toLowerCase().includes(q))) : null;

  return (
    <div className="vd-panel-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); else if (!e.target.closest(".vd-menu, .vd-more")) setMenu(null); }}>
      <aside className="vd-panel" aria-label="Notes">
        <header>
          <h2>Notes</h2>
          <div className="vd-header-actions">
            <button className="vd-icon" title="New folder" aria-label="New folder" onClick={() => newFolder(null)}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM12 10.5v5M9.5 13h5" /></svg>
            </button>
            <button className="vd-icon" onClick={onClose} aria-label="Close">✕</button>
          </div>
        </header>

        <div className="vd-toolbar">
          <button className="vd-btn vd-primary vd-grow" onClick={() => newNote(null)}>＋ New note</button>
        </div>

        <input className="vd-search" type="search" placeholder="Search notes" value={query} onChange={(e) => setQuery(e.target.value)} />

        <ul className={"vd-tree" + (dragOver === "root" ? " vd-drop" : "")} {...dropProps(null)}>
          {searchResults
            ? (searchResults.length ? searchResults.map((n) => <React.Fragment key={n.id}>{NoteRow({ n: n, depth: 0 })}</React.Fragment>) : <li className="vd-row vd-empty"><span className="vd-muted">No notes match “{query}”</span></li>)
            : <>
                {rootFolders.map((f) => <React.Fragment key={f.id}>{FolderNode({ f: f, depth: 0 })}</React.Fragment>)}
                {rootNotes.map((n) => <React.Fragment key={n.id}>{NoteRow({ n: n, depth: 0 })}</React.Fragment>)}
              </>}
        </ul>

        {!q && sharedWithMe.length > 0 && (
          <>
            <h3 className="vd-section">Shared with me</h3>
            <ul className="vd-tree">{sortNotes(sharedWithMe).map((n) => <React.Fragment key={n.id}>{NoteRow({ n: n, depth: 0 })}</React.Fragment>)}</ul>
          </>
        )}

        <section className="vd-account">
          {signedIn ? (
            <>
              <div className="vd-row-flex">
                <div>
                  <div className="vd-strong">Google Drive sync on</div>
                  <div className="vd-muted">{email || "Signed in"}</div>
                </div>
                <button className="vd-btn" disabled={sync.state === "syncing"} onClick={() => { syncNow(); refreshSharedWithMe().catch(() => {}); }}>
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
              <div className="vd-muted">Notes and folders are saved to a "VoidDraw" folder in your Google Drive and stay in sync between your PC and phone.</div>
              <button className="vd-btn vd-primary" disabled={busy} onClick={doSignIn}>
                {busy ? "Waiting for Google…" : "Sign in with Google"}
              </button>
              {authPlatform === "electron" && busy && <div className="vd-muted">Finish signing in in your browser, then come back here.</div>}
            </>
          )}
          {error && <div className="vd-error">{error}</div>}
        </section>

        <button className="vd-link vd-settings-toggle" onClick={(e) => { const btn = e.currentTarget; setShowSettings((v) => { if (!v) setTimeout(() => btn.nextElementSibling?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 50); return !v; }); }}>{showSettings ? "Hide" : "Show"} pen settings</button>
        {showSettings && (
          <section className="vd-pen">
            <label className="vd-toggle">
              <input type="checkbox" checked={settings.penSideButtonErases} onChange={(e) => { setS(setSettings({ penSideButtonErases: e.target.checked })); syncNativePenSetting(e.target.checked); }} />
              <span>Pen side button erases</span>
            </label>
            <div className="vd-muted">Hold the S Pen side button and strike through anything to erase it, like in Samsung Notes. Lift the pen to go back to your tool.</div>
            {inkSupported && (
              <>
                <label className="vd-toggle">
                  <input type="checkbox" checked={settings.penToText} onChange={(e) => setS(setSettings({ penToText: e.target.checked }))} />
                  <span>Turn S Pen handwriting into text</span>
                </label>
                <div className="vd-muted">Pick the pencil tool and write with the S Pen. After a short pause your writing becomes text in the hand-drawn font. Only stylus strokes are converted.</div>
                <label className="vd-field">
                  Handwriting language
                  <select value={settings.inkLang} onChange={(e) => setS(setSettings({ inkLang: e.target.value }))}>
                    {INK_LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </label>
              </>
            )}
          </section>
        )}
      </aside>
      {moving && MoveDialog({ item: moving })}
      {sharing && <ShareDialog note={idx.notes[sharing]} signedIn={signedIn} onClose={() => setSharing(null)} />}
    </div>
  );
}
