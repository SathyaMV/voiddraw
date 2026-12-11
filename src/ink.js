// S Pen -> text. Strokes drawn with a stylus are collected; after a short
// pause they are sent to on-device handwriting recognition (Android) and
// replaced by a text element in Excalidraw's hand-drawn font. The result is
// a normal text element, so it syncs to every device like any other edit.
import { Capacitor } from "@capacitor/core";
import { convertToExcalidrawElements, FONT_FAMILY, CaptureUpdateAction } from "@excalidraw/excalidraw";
import { VoidNative } from "./auth.js";

export const inkSupported = Capacitor.getPlatform() === "android" || (typeof window !== "undefined" && !!window.__VD_INK_TEST);

export const INK_LANGUAGES = [
  ["en-US", "English"],
  ["en-GB", "English (UK)"],
  ["ta", "Tamil"],
  ["hi", "Hindi"],
  ["te", "Telugu"],
  ["kn", "Kannada"],
  ["ml", "Malayalam"],
];

const randomNonce = () => Math.floor(Math.random() * 2 ** 31);

function strokesOf(elements) {
  const strokes = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const el of elements) {
    const pts = [];
    for (const [px, py] of el.points || []) {
      const x = el.x + px, y = el.y + py;
      pts.push(x, y);
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
    if (pts.length >= 2) strokes.push(pts);
  }
  return { strokes, box: { minX, minY, maxX, maxY } };
}

export async function recognize(elements, lang) {
  const { strokes, box } = strokesOf(elements);
  if (!strokes.length) return null;
  // Normalise to the bounding box: recognition doesn't depend on canvas zoom.
  const shifted = strokes.map((s) => s.map((v, i) => (i % 2 ? v - box.minY : v - box.minX)));
  const r = await VoidNative.recognizeInk({
    strokes: shifted,
    lang,
    width: Math.max(1, box.maxX - box.minX),
    height: Math.max(1, box.maxY - box.minY),
  });
  const text = (r.candidates || [])[0]?.trim();
  return text ? { text, box } : null;
}

// Replace the given freedraw elements with recognised text.
export async function convertInkToText(api, ids, lang) {
  const all = api.getSceneElementsIncludingDeleted();
  const targets = all.filter((e) => ids.includes(e.id) && e.type === "freedraw" && !e.isDeleted);
  if (!targets.length) return false;
  const result = await recognize(targets, lang);
  if (!result) return false;
  const { text, box } = result;
  const height = box.maxY - box.minY;
  const lines = text.split("\n").length;
  const fontSize = Math.round(Math.min(96, Math.max(14, (height / lines) * 0.7)));
  const [textEl] = convertToExcalidrawElements([{
    type: "text",
    x: box.minX,
    y: box.minY,
    text,
    fontSize,
    fontFamily: FONT_FAMILY.Excalifont,
    strokeColor: targets[0].strokeColor,
    opacity: targets[0].opacity,
  }]);
  // Re-read the scene: the user may have drawn more while we were recognising.
  const now = api.getSceneElementsIncludingDeleted();
  const idSet = new Set(targets.map((t) => t.id));
  const next = now.map((e) =>
    idSet.has(e.id)
      ? { ...e, isDeleted: true, version: e.version + 1, versionNonce: randomNonce(), updated: Date.now() }
      : e
  );
  api.updateScene({ elements: [...next, textEl], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  return true;
}

// Watches stylus strokes and converts them after a pause.
export function createPenWatcher(api, getSettings, onToast) {
  let pending = new Set();
  let known = new Set(api.getSceneElementsIncludingDeleted().map((e) => e.id));
  let penActive = false;
  let timer = null;
  let busy = false;

  const unsubDown = api.onPointerDown((tool, _state, event) => {
    const s = getSettings();
    penActive = s.penToText && event?.pointerType === "pen" && tool?.type === "freedraw";
    if (penActive) clearTimeout(timer);
  });

  const onUp = (ev) => {
    if (!penActive || ev.pointerType !== "pen") return;
    penActive = false;
    // Let Excalidraw finish the stroke, then pick up new freedraw elements.
    setTimeout(() => {
      for (const e of api.getSceneElements()) {
        if (!known.has(e.id)) {
          known.add(e.id);
          if (e.type === "freedraw") pending.add(e.id);
        }
      }
      clearTimeout(timer);
      timer = setTimeout(flush, 1200);
    }, 50);
  };
  window.addEventListener("pointerup", onUp, true);

  async function flush() {
    if (busy || !pending.size) return;
    busy = true;
    const ids = [...pending];
    pending = new Set();
    try {
      const ok = await convertInkToText(api, ids, getSettings().inkLang);
      if (!ok) onToast?.("Couldn't read that handwriting – kept as a drawing");
    } catch (e) {
      onToast?.(e.message || String(e));
    } finally {
      busy = false;
      for (const e of api.getSceneElementsIncludingDeleted()) known.add(e.id);
    }
  }

  const sub = inkSupported
    ? VoidNative.addListener("inkModelDownloading", () => onToast?.("Downloading handwriting model (one time)…"))
    : null;

  return () => {
    unsubDown?.();
    window.removeEventListener("pointerup", onUp, true);
    clearTimeout(timer);
    Promise.resolve(sub).then((h) => h?.remove?.());
  };
}
