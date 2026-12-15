import { Capacitor } from "@capacitor/core";
import { VoidNative } from "./auth.js";

// Stylus side button -> eraser.
//
// On Android the main work happens natively (MainActivity): a stroke that
// starts with the S Pen side button held reaches the canvas as an eraser-tip
// stroke, including Samsung's own S Pen action codes. This file covers other
// platforms (Windows pens, desktop browsers) and keeps the native setting in
// step with the app's "Pen side button erases" option.
//
// The canvas already switches to the eraser while a stylus reports its
// eraser button (PointerEvent.button === 5) and switches back on release.
// Samsung's S Pen side button (and most other pens' barrel button) is
// reported by Chrome/WebView as the *secondary* button (button 2, like a
// right-click), which the canvas ignores. We translate those presses into
// eraser presses, and stop the right-click menu that would otherwise open.
const translated = new WeakSet();
const ERASER_BUTTON = 5;
const ERASER_BUTTONS = 32;

function isBarrelPress(e) {
  return e.pointerType === "pen" && (e.button === 2 || (e.buttons & 2) === 2);
}


export function syncNativePenSetting(enabled) {
  if (Capacitor.getPlatform() === "android") VoidNative.setPenSideButtonEraser({ enabled: !!enabled }).catch(() => {});
}

export function installPenSideButtonEraser(root, isEnabled) {
  syncNativePenSetting(isEnabled());
  let penButtonUntil = 0;

  const onPointerDown = (e) => {
    if (translated.has(e) || !isEnabled() || !isBarrelPress(e)) return;
    e.stopPropagation();
    e.preventDefault();
    penButtonUntil = Date.now() + 800;
    const clone = new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: e.pointerId,
      pointerType: "pen",
      isPrimary: e.isPrimary,
      clientX: e.clientX,
      clientY: e.clientY,
      screenX: e.screenX,
      screenY: e.screenY,
      pressure: e.pressure,
      tiltX: e.tiltX,
      tiltY: e.tiltY,
      width: e.width,
      height: e.height,
      button: ERASER_BUTTON,
      buttons: ERASER_BUTTONS,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      metaKey: e.metaKey,
    });
    translated.add(clone);
    e.target.dispatchEvent(clone);
  };

  // While the side button is held, the pen also fires a right-click.
  const onContextMenu = (e) => {
    if (Date.now() < penButtonUntil || e.pointerType === "pen") {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const onPointerUp = (e) => {
    if (e.pointerType === "pen") penButtonUntil = Math.max(penButtonUntil, Date.now() + 300);
  };

  root.addEventListener("pointerdown", onPointerDown, true);
  root.addEventListener("contextmenu", onContextMenu, true);
  window.addEventListener("pointerup", onPointerUp, true);
  return () => {
    root.removeEventListener("pointerdown", onPointerDown, true);
    root.removeEventListener("contextmenu", onContextMenu, true);
    window.removeEventListener("pointerup", onPointerUp, true);
  };
}
