// Local storage for notes and folders (IndexedDB). A note's scene keeps
// deleted elements too, so deletions can be merged across devices.
import { get, set, del } from "idb-keyval";

const INDEX_KEY = "voiddraw-index-v2";
const LEGACY_KEY = "voiddraw-scene-v1";

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

let indexCache = null;
const listeners = new Set();

export function onIndexChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = () => listeners.forEach((fn) => fn(indexCache));

function upgrade(idx) {
  idx.folders ||= {};
  idx.expanded ||= {};
  for (const n of Object.values(idx.notes || {})) {
    if (n.folderId === undefined) n.folderId = null;
    if (!n.metaUpdatedAt) n.metaUpdatedAt = n.updatedAt || Date.now();
  }
  return idx;
}

export async function loadIndex() {
  if (indexCache) return indexCache;
  let idx = await get(INDEX_KEY);
  if (!idx) {
    idx = { notes: {}, folders: {}, expanded: {}, folderId: null, currentId: null };
    // Migrate the single board from v1.
    const firstId = uid();
    let scene = { elements: [], appState: {}, files: {} };
    try {
      const raw = localStorage.getItem(LEGACY_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        scene = { elements: d.elements || [], appState: d.appState || {}, files: d.files || {} };
      }
    } catch {}
    idx.notes[firstId] = newMeta(firstId, "My first note", scene.elements.length > 0);
    idx.currentId = firstId;
    await set(sceneKey(firstId), scene);
    await set(INDEX_KEY, idx);
  }
  indexCache = upgrade(idx);
  return indexCache;
}

export async function saveIndex(mutator) {
  const idx = await loadIndex();
  if (mutator) mutator(idx);
  await set(INDEX_KEY, idx);
  indexCache = { ...idx };
  emit();
  return indexCache;
}

export function newMeta(id, title, dirty = true, folderId = null) {
  const now = Date.now();
  return {
    id,
    title,
    folderId,
    updatedAt: now,
    metaUpdatedAt: now,
    driveFileId: null,
    remoteModified: null,
    dirty,
    deleted: false,
    shareId: null, // set when the note is shared (live collaboration)
    shareOwner: null,
  };
}

const sceneKey = (id) => "voiddraw-scene:" + id;
export const loadScene = async (id) =>
  (await get(sceneKey(id))) || { elements: [], appState: {}, files: {} };
export const saveScene = (id, scene) => set(sceneKey(id), scene);
export const deleteScene = (id) => del(sceneKey(id));

// Only the canvas settings that should travel with a note.
export function pickAppState(appState = {}) {
  const { viewBackgroundColor, gridSize, gridModeEnabled } = appState;
  return { viewBackgroundColor, gridSize, gridModeEnabled };
}

// ---------------- notes & folders (used by the panel) ----------------
export async function createNote({ title, folderId = null, open = true } = {}) {
  const id = uid();
  await saveScene(id, { elements: [], appState: {}, files: {} });
  await saveIndex((i) => {
    const t = title || "Note " + new Date().toLocaleDateString(undefined, { day: "numeric", month: "short" });
    i.notes[id] = newMeta(id, t, true, folderId);
    if (open) i.currentId = id;
    if (folderId) i.expanded[folderId] = true;
  });
  return id;
}

export function updateNoteMeta(id, patch) {
  return saveIndex((i) => {
    const n = i.notes[id];
    if (!n) return;
    Object.assign(n, patch, { dirty: true, metaUpdatedAt: Date.now() });
  });
}

export async function createFolder(name, parentId = null) {
  const id = uid();
  await saveIndex((i) => {
    i.folders[id] = { id, name: name || "New folder", parentId, updatedAt: Date.now(), deleted: false };
    i.foldersDirty = true;
    if (parentId) i.expanded[parentId] = true;
    i.expanded[id] = true;
  });
  return id;
}

export function updateFolder(id, patch) {
  return saveIndex((i) => {
    const f = i.folders[id];
    if (!f) return;
    Object.assign(f, patch, { updatedAt: Date.now() });
    i.foldersDirty = true;
  });
}

// True when `folderId` is `ancestorId` or lives somewhere inside it.
export function isInside(folders, folderId, ancestorId) {
  let cur = folderId;
  for (let guard = 0; cur && guard < 100; guard++) {
    if (cur === ancestorId) return true;
    cur = folders[cur]?.parentId || null;
  }
  return false;
}

// Deleting a folder never deletes notes: its notes and subfolders move up
// to the parent folder.
export function deleteFolder(id) {
  return saveIndex((i) => {
    const f = i.folders[id];
    if (!f) return;
    const parent = f.parentId && i.folders[f.parentId] && !i.folders[f.parentId].deleted ? f.parentId : null;
    const now = Date.now();
    for (const sub of Object.values(i.folders)) {
      if (!sub.deleted && sub.parentId === id) Object.assign(sub, { parentId: parent, updatedAt: now });
    }
    for (const n of Object.values(i.notes)) {
      if (!n.deleted && n.folderId === id) Object.assign(n, { folderId: parent, dirty: true, metaUpdatedAt: now });
    }
    Object.assign(f, { deleted: true, updatedAt: now });
    i.foldersDirty = true;
  });
}

export function liveFolders(idx) {
  return Object.values(idx.folders || {}).filter((f) => !f.deleted);
}

export function folderPath(idx, folderId) {
  const parts = [];
  let cur = folderId;
  for (let g = 0; cur && g < 50; g++) {
    const f = idx.folders[cur];
    if (!f || f.deleted) break;
    parts.unshift(f.name);
    cur = f.parentId;
  }
  return parts;
}

// Settings (per device, not synced).
const SETTINGS_KEY = "voiddraw-settings";
export function getSettings() {
  try {
    return { penToText: true, inkLang: "en-US", penSideButtonErases: true, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") };
  } catch {
    return { penToText: true, inkLang: "en-US", penSideButtonErases: true };
  }
}
export function setSettings(patch) {
  const s = { ...getSettings(), ...patch };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  return s;
}
