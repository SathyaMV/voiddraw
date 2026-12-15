// The drawing canvas. VoidDraw uses the open-source Excalidraw editor
// component (MIT License, (c) Excalidraw) as its canvas engine; its licence
// notice is kept in THIRD_PARTY_NOTICES.md and on the Credits screen.
// Every other module imports the canvas through this file only.
export {
  Excalidraw as CanvasEditor,
  MainMenu,
  WelcomeScreen,
  Footer,
  useDevice,
  serializeAsJSON,
  exportToBlob,
  CaptureUpdateAction,
  reconcileElements,
  restoreElements,
  restoreAppState,
  convertToExcalidrawElements as createElements,
  FONT_FAMILY,
} from "@excalidraw/excalidraw";
