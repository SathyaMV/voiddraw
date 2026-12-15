// Import/export of notes as files. VoidDraw's own format is ".voiddraw"
// (JSON: { type: "voiddraw", version, elements, appState, files }).
// Older .excalidraw / .json scene files can still be imported.
import { Capacitor } from "@capacitor/core";
import { restoreElements } from "./engine.js";
import { createNote, saveScene, pickAppState } from "./store.js";

const isAndroid = Capacitor.getPlatform() === "android";

export function sceneToFile(elements, appState, files) {
  const live = elements.filter((e) => !e.isDeleted);
  const used = new Set(live.map((e) => e.fileId).filter(Boolean));
  const keptFiles = Object.fromEntries(Object.entries(files || {}).filter(([id]) => used.has(id)));
  return JSON.stringify({
    type: "voiddraw",
    version: 1,
    source: "voiddraw",
    elements: live,
    appState: pickAppState(appState),
    files: keptFiles,
  }, null, 2);
}

export const fileSafe = (title) => (title || "note").replace(/[^\p{L}\p{N}\- _.]+/gu, "_").trim() || "note";

async function androidShare(data, name, isBase64 = false) {
  const { Filesystem, Directory, Encoding } = await import("@capacitor/filesystem");
  const { Share } = await import("@capacitor/share");
  const res = await Filesystem.writeFile({ path: name, data, directory: Directory.Cache, ...(isBase64 ? {} : { encoding: Encoding.UTF8 }) });
  await Share.share({ title: name, url: res.uri, dialogTitle: "Save or share" });
}

export async function saveTextFile(text, name) {
  if (isAndroid) return androidShare(text, name);
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: "VoidDraw note", accept: { "application/json": [".voiddraw"] } }],
      });
      const w = await handle.createWritable();
      await w.write(text);
      await w.close();
      return;
    } catch (e) {
      if (e?.name === "AbortError") return;
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export async function saveBlob(blob, name) {
  if (isAndroid) {
    const b64 = await new Promise((ok, bad) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(",")[1]);
      r.onerror = bad;
      r.readAsDataURL(blob);
    });
    return androidShare(b64, name, true);
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function pickFile() {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".voiddraw,.excalidraw,.json,application/json";
    input.onchange = () => resolve(input.files?.[0] || null);
    input.click();
  });
}

// Opens a file chooser and imports the drawing as a new note.
export async function importFileAsNote(folderId = null) {
  const file = await pickFile();
  if (!file) return null;
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error("That file isn't a VoidDraw note.");
  }
  if (!Array.isArray(data?.elements)) throw new Error("That file isn't a VoidDraw note.");
  const title = file.name.replace(/\.(voiddraw|excalidraw|json)$/i, "");
  const id = await createNote({ title, folderId, open: false });
  await saveScene(id, {
    elements: restoreElements(data.elements, null),
    appState: pickAppState(data.appState || {}),
    files: data.files || {},
  });
  return id;
}
