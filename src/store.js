// Local storage for notes (IndexedDB). Each note's scene keeps deleted
// elements too, so deletions can be merged across devices.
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

export async function loadIndex() {
  if (indexCache) return indexCache;
  let idx = await get(INDEX_KEY);
  if (!idx) {
    idx = { notes: {}, folderId: null, currentId: null };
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
  indexCache = idx;
  return idx;
}

export async function saveIndex(mutator) {
  const idx = await loadIndex();
  if (mutator) mutator(idx);
  await set(INDEX_KEY, idx);
  indexCache = { ...idx };
  emit();
  return indexCache;
}

export function newMeta(id, title, dirty = true) {
  return {
    id,
    title,
    updatedAt: Date.now(),
    driveFileId: null,
    remoteModified: null,
    dirty,
    deleted: false,
  };
}

const sceneKey = (id) => "voiddraw-scene:" + id;
export const loadScene = async (id) =>
  (await get(sceneKey(id))) || { elements: [], appState: {}, files: {} };
export const saveScene = (id, scene) => set(sceneKey(id), scene);
export const deleteScene = (id) => del(sceneKey(id));

// Only the app state that should travel with a note.
export function pickAppState(appState = {}) {
  const { viewBackgroundColor, gridSize, gridModeEnabled, theme } = appState;
  return { viewBackgroundColor, gridSize, gridModeEnabled, theme };
}

// Settings (per device, not synced).
const SETTINGS_KEY = "voiddraw-settings";
export function getSettings() {
  try {
    return { penToText: true, inkLang: "en-US", ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") };
  } catch {
    return { penToText: true, inkLang: "en-US" };
  }
}
export function setSettings(patch) {
  const s = { ...getSettings(), ...patch };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  return s;
}
