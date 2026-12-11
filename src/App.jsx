import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Excalidraw, MainMenu, WelcomeScreen, serializeAsJSON, exportToBlob, CaptureUpdateAction,
} from "@excalidraw/excalidraw";
import { Capacitor } from "@capacitor/core";
import NotesPanel from "./NotesPanel.jsx";
import {
  loadIndex, onIndexChange, loadScene, pickAppState, getSettings,
} from "./store.js";
import {
  attachEditor, detachEditor, markDirty, mergeElements, onSyncStatus, startAutoSync, syncNow,
} from "./sync.js";
import { loadIndex as _li } from "./store.js";
window.__voiddrawSync = { syncNow, loadIndex: _li };
import { isSignedIn } from "./auth.js";
import { createPenWatcher, convertInkToText, inkSupported } from "./ink.js";

const THEME_KEY = "voiddraw-theme";
const isAndroid = Capacitor.getPlatform() === "android";

const sceneSig = (els, appState, files) =>
  els.map((e) => `${e.id}:${e.version}:${e.versionNonce}`).join("|") +
  `#${appState?.viewBackgroundColor}#${Object.keys(files || {}).length}`;

async function androidSave(data, name, isBase64 = false) {
  const { Filesystem, Directory, Encoding } = await import("@capacitor/filesystem");
  const { Share } = await import("@capacitor/share");
  const res = await Filesystem.writeFile({ path: name, data, directory: Directory.Cache, ...(isBase64 ? {} : { encoding: Encoding.UTF8 }) });
  await Share.share({ title: name, url: res.uri, dialogTitle: "Save or share drawing" });
}

export default function App() {
  const [idx, setIdx] = useState(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME_KEY) || "light");
  const [sync, setSync] = useState({ state: "idle" });

  useEffect(() => {
    loadIndex().then(setIdx);
    const off1 = onIndexChange(setIdx);
    const off2 = onSyncStatus(setSync);
    if (isSignedIn()) startAutoSync();
    return () => { off1(); off2(); };
  }, []);

  if (!idx) return null;
  const note = idx.notes[idx.currentId];

  return (
    <div className={"vd-root" + (theme === "dark" ? " vd-dark" : "")}>
      <Editor
        key={idx.currentId}
        noteId={idx.currentId}
        title={note?.title || "Untitled"}
        theme={theme}
        setTheme={setTheme}
        sync={sync}
        openPanel={() => setPanelOpen(true)}
      />
      {panelOpen && <NotesPanel idx={idx} sync={sync} onClose={() => setPanelOpen(false)} />}
    </div>
  );
}

const SYNC_DOT = { ok: "#2f9e44", syncing: "#f59f00", error: "#e03131", offline: "#868e96", "signed-out": "#868e96", idle: "#868e96" };

function Editor({ noteId, title, theme, setTheme, sync, openPanel }) {
  const [api, setApi] = useState(null);
  const storedRef = useRef([]);
  const lastSig = useRef(null);
  const timer = useRef();

  const initialData = useMemo(() => loadScene(noteId).then((s) => {
    storedRef.current = s.elements || [];
    // Baseline: an unchanged scene shouldn't count as an edit.
    lastSig.current = sceneSig(s.elements || [], s.appState, s.files);
    return {
      elements: s.elements || [],
      appState: { ...pickAppState(s.appState), theme, collaborators: new Map() },
      files: s.files || {},
      scrollToContent: true,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [noteId]);

  // Register with the sync engine so remote edits appear live.
  useEffect(() => {
    if (!api) return;
    window.__voiddraw = { api, noteId };
    attachEditor({
      noteId,
      getElements: () => (storedRef.current = mergeElements(storedRef.current, api.getSceneElementsIncludingDeleted())),
      getAppState: () => api.getAppState(),
      getFiles: () => api.getFiles(),
      apply: (elements, files) => {
        const f = Object.values(files || {});
        if (f.length) api.addFiles(f);
        api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
        storedRef.current = elements;
        lastSig.current = sceneSig(api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles());
      },
    });
    return () => detachEditor(noteId);
  }, [api, noteId]);

  // Stylus handwriting -> text.
  useEffect(() => {
    if (!api || !inkSupported) return;
    return createPenWatcher(api, getSettings, (message) => api.setToast({ message, duration: 3000 }));
  }, [api]);

  const onChange = useCallback((_elements, appState, files) => {
    if (appState.theme && appState.theme !== theme) {
      setTheme(appState.theme);
      localStorage.setItem(THEME_KEY, appState.theme);
    }
    if (!api) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const all = api.getSceneElementsIncludingDeleted();
      const sig = sceneSig(all, appState, files);
      if (sig === lastSig.current) return; // selection/scroll only
      lastSig.current = sig;
      storedRef.current = mergeElements(storedRef.current, all);
      markDirty(noteId, { elements: storedRef.current, appState: pickAppState(appState), files });
    }, 500);
  }, [api, noteId, theme, setTheme]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const exportToAndroid = useCallback(async () => {
    if (!api) return;
    const json = serializeAsJSON(api.getSceneElements(), api.getAppState(), api.getFiles(), "local");
    const name = (title || "drawing").replace(/[^\w\- ]+/g, "_") + ".excalidraw";
    try { await androidSave(json, name); } catch (e) { api.setToast({ message: "Could not share file: " + e.message }); }
  }, [api, title]);

  const sharePng = useCallback(async () => {
    if (!api) return;
    try {
      const blob = await exportToBlob({ elements: api.getSceneElements(), appState: { ...api.getAppState(), exportBackground: true }, files: api.getFiles(), mimeType: "image/png", exportPadding: 20 });
      const b64 = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = bad; r.readAsDataURL(blob); });
      await androidSave(b64, (title || "drawing").replace(/[^\w\- ]+/g, "_") + ".png", true);
    } catch (e) { api.setToast({ message: "Could not share image: " + e.message }); }
  }, [api, title]);

  const convertSelection = useCallback(async () => {
    if (!api) return;
    const ids = Object.keys(api.getAppState().selectedElementIds || {});
    try {
      const ok = await convertInkToText(api, ids, getSettings().inkLang);
      if (!ok) api.setToast({ message: "Select some pen strokes first" });
    } catch (e) { api.setToast({ message: e.message }); }
  }, [api]);

  const renderTopRightUI = useCallback(() => (
    <button className="vd-notes-btn" onClick={openPanel} title="Notes & sync">
      <span className="vd-dot" style={{ background: SYNC_DOT[sync.state] || SYNC_DOT.idle }} />
      <span className="vd-notes-title">{title}</span>
    </button>
  ), [openPanel, sync.state, title]);

  return (
    <Excalidraw
      excalidrawAPI={setApi}
      initialData={initialData}
      onChange={onChange}
      theme={theme}
      renderTopRightUI={renderTopRightUI}
      UIOptions={{ canvasActions: { toggleTheme: true } }}
    >
      <MainMenu>
        <MainMenu.Item onSelect={openPanel}>Notes &amp; Google sync…</MainMenu.Item>
        <MainMenu.Separator />
        <MainMenu.DefaultItems.LoadScene />
        <MainMenu.DefaultItems.SaveToActiveFile />
        {isAndroid && <MainMenu.Item onSelect={exportToAndroid}>Share .excalidraw file</MainMenu.Item>}
        {isAndroid && <MainMenu.Item onSelect={sharePng}>Share as PNG</MainMenu.Item>}
        {inkSupported && <MainMenu.Item onSelect={convertSelection}>Convert selected ink to text</MainMenu.Item>}
        {!isAndroid && <MainMenu.DefaultItems.Export />}
        {!isAndroid && <MainMenu.DefaultItems.SaveAsImage />}
        <MainMenu.DefaultItems.SearchMenu />
        <MainMenu.DefaultItems.Help />
        <MainMenu.DefaultItems.ClearCanvas />
        <MainMenu.Separator />
        <MainMenu.DefaultItems.ToggleTheme />
        <MainMenu.DefaultItems.ChangeCanvasBackground />
      </MainMenu>
      <WelcomeScreen>
        <WelcomeScreen.Center>
          <WelcomeScreen.Center.Heading>VoidDraw</WelcomeScreen.Center.Heading>
          <WelcomeScreen.Center.Menu>
            <WelcomeScreen.Center.MenuItem onSelect={openPanel}>Notes &amp; Google sync</WelcomeScreen.Center.MenuItem>
            <WelcomeScreen.Center.MenuItemLoadScene />
            <WelcomeScreen.Center.MenuItemHelp />
          </WelcomeScreen.Center.Menu>
        </WelcomeScreen.Center>
        <WelcomeScreen.Hints.MenuHint />
        <WelcomeScreen.Hints.ToolbarHint />
      </WelcomeScreen>
    </Excalidraw>
  );
}
