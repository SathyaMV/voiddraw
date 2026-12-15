// Google Drive sync. Every note is a "<title>.voiddraw" file inside a
// "VoidDraw" folder in the user's Drive; the folder tree lives in
// "folders.voiddraw.json" next to them. Merging is per element: the edit
// with the higher element version wins, so two devices never clobber each
// other's work, and deletions travel as isDeleted tombstones.
import { reconcileElements } from "./engine.js";
import { getToken } from "./auth.js";
import {
  loadIndex, saveIndex, loadScene, saveScene, deleteScene, newMeta, pickAppState,
} from "./store.js";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const FOLDER_NAME = "VoidDraw";
export const DRIVE_PERMISSION_MSG =
  "VoidDraw wasn't given access to Google Drive. Sign out, sign in again, and on Google's screen tick the box \"See, edit, create, and delete only the specific Google Drive files you use with this app\".";

// ---------------- status ----------------
let status = { state: "idle", message: "", lastSync: null };
const statusListeners = new Set();
export const onSyncStatus = (fn) => { statusListeners.add(fn); fn(status); return () => statusListeners.delete(fn); };
const setStatus = (patch) => { status = { ...status, ...patch }; statusListeners.forEach((f) => f(status)); };

// ---------------- Drive REST ----------------
export async function drive(path, opts = {}, base = API) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken({ force: attempt > 0 });
    if (!token) { const e = new Error("Not signed in"); e.code = "AUTH"; throw e; }
    const res = await fetch(base + path, {
      ...opts,
      headers: { ...(opts.headers || {}), Authorization: "Bearer " + token },
    });
    if (res.status === 401 && attempt === 0) continue;
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      if (res.status === 403 && /insufficient|SCOPE_INSUFFICIENT/i.test(text)) {
        const e = new Error(DRIVE_PERMISSION_MSG);
        e.code = "SCOPE";
        throw e;
      }
      const e = new Error(`Drive ${res.status}: ${text.slice(0, 300)}`);
      e.code = res.status === 401 ? "AUTH" : res.status;
      throw e;
    }
    return res;
  }
}
const q = (s) => encodeURIComponent(s);

async function ensureFolder(idx) {
  if (idx.folderId) {
    try {
      const r = await (await drive(`/files/${idx.folderId}?fields=id,trashed`)).json();
      if (!r.trashed) return idx.folderId;
    } catch {}
  }
  const query = `mimeType='${FOLDER_MIME}' and name='${FOLDER_NAME}' and trashed=false`;
  const list = await (await drive(`/files?q=${q(query)}&fields=files(id)&spaces=drive`)).json();
  let id = list.files?.[0]?.id;
  if (!id) {
    const r = await drive("/files?fields=id", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME }),
    });
    id = (await r.json()).id;
  }
  await saveIndex((i) => { i.folderId = id; });
  return id;
}

async function listRemote(folderId) {
  const out = [];
  let pageToken = "";
  do {
    const query = `'${folderId}' in parents and trashed=false`;
    const r = await (await drive(
      `/files?q=${q(query)}&fields=nextPageToken,files(id,name,modifiedTime,appProperties)&pageSize=200` +
        (pageToken ? "&pageToken=" + pageToken : "")
    )).json();
    out.push(...(r.files || []));
    pageToken = r.nextPageToken || "";
  } while (pageToken);
  return out;
}

const FOLDERS_FILE = "folders.voiddraw.json";

const download = async (fileId) => (await drive(`/files/${fileId}?alt=media`)).json();

function safeName(title) {
  return (title || "Untitled").replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) + ".voiddraw";
}
const stripExt = (name) => name.replace(/\.(voiddraw|excalidraw|json)$/i, "");

async function multipartUpload(fileId, metadata, body) {
  const boundary = "voiddraw" + Math.random().toString(36).slice(2);
  const multipart =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
  const path = fileId
    ? `/files/${fileId}?uploadType=multipart&fields=id,modifiedTime`
    : `/files?uploadType=multipart&fields=id,modifiedTime`;
  const r = await drive(path, {
    method: fileId ? "PATCH" : "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body: multipart,
  }, UPLOAD);
  return r.json();
}

async function upload(meta, folderId, scene) {
  const body = JSON.stringify({
    type: "voiddraw",
    version: 1,
    source: "voiddraw",
    elements: scene.elements,
    appState: pickAppState(scene.appState),
    files: scene.files || {},
  });
  const metadata = {
    name: safeName(meta.title),
    appProperties: {
      noteId: meta.id,
      title: meta.title.slice(0, 100),
      folderId: meta.folderId || "",
      metaUpdatedAt: String(meta.metaUpdatedAt || 0),
    },
    ...(meta.driveFileId ? {} : { parents: [folderId], mimeType: "application/json" }),
  };
  return multipartUpload(meta.driveFileId, metadata, body);
}

// Folder tree: last change wins per folder; deleted folders stay as tombstones.
function mergeFolders(a = {}, b = {}) {
  const out = { ...a };
  for (const [id, f] of Object.entries(b)) {
    if (!out[id] || (f.updatedAt || 0) > (out[id].updatedAt || 0)) out[id] = f;
  }
  return out;
}
const foldersSig = (fs) => JSON.stringify(Object.keys(fs).sort().map((k) => [k, fs[k].updatedAt]));

async function syncFolders(folderId, remoteFile) {
  const idx = await loadIndex();
  const remote = remoteFile ? (await download(remoteFile.id)).folders || {} : {};
  const merged = mergeFolders(idx.folders, remote);
  if (foldersSig(merged) !== foldersSig(idx.folders)) {
    await saveIndex((i) => { i.folders = mergeFolders(i.folders, merged); });
  }
  const needUpload = !remoteFile || foldersSig(merged) !== foldersSig(remote);
  if (needUpload && (Object.keys(merged).length || remoteFile)) {
    await multipartUpload(remoteFile?.id, {
      name: FOLDERS_FILE,
      appProperties: { kind: "folders" },
      ...(remoteFile ? {} : { parents: [folderId], mimeType: "application/json" }),
    }, JSON.stringify({ type: "voiddraw-folders", version: 1, folders: merged }));
  }
  await saveIndex((i) => { i.foldersDirty = false; });
}

// ---------------- merging ----------------
const BLANK_APPSTATE = {
  editingTextElement: null, newElement: null, resizingElement: null,
  selectedLinearElement: null, editingLinearElement: null, selectedElementIds: {},
};

export function mergeElements(local, remote, appState) {
  return reconcileElements(local || [], remote || [], { ...BLANK_APPSTATE, ...(appState || {}) });
}

const sig = (els) => (els || []).map((e) => `${e.id}:${e.version}:${e.versionNonce}`).sort().join("|");

// ---------------- the open editor ----------------
// { noteId, getElements, getAppState, getFiles, apply(elements, files) }
let editor = null;
export function attachEditor(e) { editor = e; }
export function detachEditor(noteId) { if (editor?.noteId === noteId) editor = null; }

async function currentScene(id) {
  if (editor?.noteId === id) {
    return {
      elements: editor.getElements(),
      appState: pickAppState(editor.getAppState()),
      files: editor.getFiles(),
    };
  }
  return loadScene(id);
}

// ---------------- sync loop ----------------
let running = null;
let again = false;
let timer = null;

export function scheduleSync(delay = 2500) {
  clearTimeout(timer);
  timer = setTimeout(() => syncNow(), delay);
}

export function syncNow() {
  if (running) { again = true; return running; }
  running = doSync()
    .catch((e) => {
      console.warn("sync failed", e);
      if (e.code === "AUTH") setStatus({ state: "signed-out", message: "Sign in to sync" });
      else if (e.code === "SCOPE") setStatus({ state: "error", message: e.message, needsReauth: true });
      else setStatus({ state: navigator.onLine === false ? "offline" : "error", message: navigator.onLine === false ? "Offline – will sync later" : e.message });
    })
    .finally(() => {
      running = null;
      if (again) { again = false; scheduleSync(500); }
    });
  return running;
}

async function doSync() {
  if (!(await getToken())) { setStatus({ state: "signed-out", message: "Not signed in" }); return; }
  setStatus({ state: "syncing", message: "Syncing…" });
  let idx = await loadIndex();
  const folderId = await ensureFolder(idx);
  const all = await listRemote(folderId);
  const remote = all.filter((f) => f.appProperties?.noteId);
  await syncFolders(folderId, all.find((f) => f.appProperties?.kind === "folders"));
  idx = await loadIndex();
  const byNote = new Map(remote.map((f) => [f.appProperties.noteId, f]));

  // 1. Pull remote changes.
  for (const f of remote) {
    const id = f.appProperties.noteId;
    const meta = idx.notes[id];
    if (meta?.deleted) continue; // handled in step 3
    if (meta && meta.remoteModified === f.modifiedTime) continue;
    const data = await download(f.id);
    const remoteEls = data.elements || [];
    if (!meta) {
      await saveScene(id, { elements: remoteEls, appState: data.appState || {}, files: data.files || {} });
      await saveIndex((i) => {
        i.notes[id] = { ...newMeta(id, f.appProperties.title || stripExt(f.name), false, f.appProperties.folderId || null),
          driveFileId: f.id, remoteModified: f.modifiedTime, updatedAt: Date.parse(f.modifiedTime) || Date.now(),
          metaUpdatedAt: Number(f.appProperties.metaUpdatedAt) || 0 };
      });
      continue;
    }
    const local = await currentScene(id);
    const merged = mergeElements(local.elements, remoteEls, editor?.noteId === id ? editor.getAppState() : null);
    const files = { ...(data.files || {}), ...(local.files || {}) };
    const localChangedByMerge = sig(merged) !== sig(local.elements);
    const remoteMissesLocal = sig(merged) !== sig(remoteEls);
    if (localChangedByMerge) {
      if (editor?.noteId === id) editor.apply(merged, data.files || {});
    }
    await saveScene(id, { elements: merged, appState: { ...(data.appState || {}), ...(local.appState || {}) }, files });
    await saveIndex((i) => {
      const m = i.notes[id];
      m.driveFileId = f.id;
      m.remoteModified = f.modifiedTime;
      // Title and folder: the newer rename/move wins.
      const remoteMeta = Number(f.appProperties.metaUpdatedAt) || 0;
      if (remoteMeta > (m.metaUpdatedAt || 0) || (!m.dirty && !remoteMeta)) {
        if (f.appProperties.title) m.title = f.appProperties.title;
        m.folderId = f.appProperties.folderId || null;
        m.metaUpdatedAt = remoteMeta || m.metaUpdatedAt;
      }
      m.dirty = m.dirty || remoteMissesLocal;
      if (localChangedByMerge) m.updatedAt = Math.max(m.updatedAt, Date.parse(f.modifiedTime) || 0);
    });
  }

  // 1b. A brand-new device's empty starter note gives way to Drive notes.
  idx = await loadIndex();
  if (remote.length) {
    for (const meta of Object.values(idx.notes)) {
      if (meta.driveFileId || meta.dirty || meta.deleted || meta.shareId) continue;
      const sc = await currentScene(meta.id);
      if ((sc.elements || []).some((e) => !e.isDeleted)) continue;
      await deleteScene(meta.id);
      await saveIndex((i) => {
        delete i.notes[meta.id];
        if (i.currentId === meta.id) {
          const rest = Object.values(i.notes).sort((a, b) => b.updatedAt - a.updatedAt);
          i.currentId = rest[0]?.id;
        }
      });
    }
  }

  // 2. Notes deleted on another device: remote file is gone.
  idx = await loadIndex();
  for (const meta of Object.values(idx.notes)) {
    if (meta.deleted || !meta.driveFileId || byNote.has(meta.id)) continue;
    if (meta.dirty) {
      // Edited here after being deleted elsewhere: keep it as a new file.
      await saveIndex((i) => { i.notes[meta.id].driveFileId = null; i.notes[meta.id].remoteModified = null; });
    } else if (editor?.noteId !== meta.id) {
      await deleteScene(meta.id);
      await saveIndex((i) => { delete i.notes[meta.id]; });
    }
  }

  // 3. Push local deletions and changes.
  idx = await loadIndex();
  for (const meta of Object.values(idx.notes)) {
    if (meta.deleted) {
      if (meta.driveFileId) {
        await drive(`/files/${meta.driveFileId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ trashed: true }),
        }).catch((e) => { if (e.code !== 404) throw e; });
      }
      await deleteScene(meta.id);
      await saveIndex((i) => { delete i.notes[meta.id]; });
      continue;
    }
    if (!meta.dirty) continue; // untouched notes don't need uploading
    if (meta.shareRole === "guest") continue; // lives in the owner's Drive
    const scene = await currentScene(meta.id);
    const res = await upload(meta, folderId, scene);
    await saveIndex((i) => {
      const m = i.notes[meta.id];
      if (!m) return;
      m.driveFileId = res.id;
      m.remoteModified = res.modifiedTime;
      // If it was edited again during the upload, keep it dirty.
      if (m.updatedAt <= (meta.updatedAt || 0)) m.dirty = false;
    });
  }
  setStatus({ state: "ok", message: "Synced", lastSync: Date.now(), needsReauth: false });
}

// Mark a note as changed locally (called from the editor's onChange).
export async function markDirty(id, scene) {
  await saveScene(id, scene);
  await saveIndex((i) => {
    if (i.notes[id]) { i.notes[id].dirty = true; i.notes[id].updatedAt = Date.now(); }
  });
  scheduleSync();
}

let started = false;
export function startAutoSync() {
  if (started) return;
  started = true;
  syncNow();
  setInterval(() => { if (document.visibilityState === "visible") syncNow(); }, 20000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncNow(); });
  window.addEventListener("online", () => syncNow());
  window.addEventListener("focus", () => syncNow());
}
