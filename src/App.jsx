import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CanvasEditor, MainMenu, WelcomeScreen, exportToBlob, CaptureUpdateAction } from "./engine.js";
import NotesPanel from "./NotesPanel.jsx";
import CreditsDialog from "./CreditsDialog.jsx";
import {
  loadIndex, onIndexChange, loadScene, pickAppState, getSettings, createNote, saveIndex,
} from "./store.js";
import {
  attachEditor, detachEditor, markDirty, mergeElements, onSyncStatus, startAutoSync, syncNow,
} from "./sync.js";
import { isSignedIn } from "./auth.js";
import { createPenWatcher, convertInkToText, inkSupported } from "./ink.js";
import { installPenSideButtonEraser } from "./pen.js";
import { sceneToFile, saveTextFile, saveBlob, importFileAsNote, fileSafe } from "./fileio.js";
import { attachLiveShare, notifyLocalChange } from "./share.js";

const THEME_KEY = "voiddraw-theme";

// Test hooks (harmless in production).
window.__voiddrawSync = { syncNow, loadIndex };

const sceneSig = (els, appState, files) =>
  els.map((e) => `${e.id}:${e.version}:${e.versionNonce}`).join("|") +
  `#${appState?.viewBackgroundColor}#${Object.keys(files || {}).length}`;

const NotesIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 5h16M4 12h16M4 19h10" />
  </svg>
);
const PlusIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export default function App() {
  const [idx, setIdx] = useState(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME_KEY) || "light");
  const [sync, setSync] = useState({ state: "idle" });

  useEffect(() => {
    loadIndex().then(setIdx);
    const off1 = onIndexChange(setIdx);
    const off2 = onSyncStatus(setSync);
    if (isSignedIn()) startAutoSync();
    return () => { off1(); off2(); };
  }, []);

  const newNote = useCallback(async () => {
    const cur = idx?.notes[idx.currentId];
    await createNote({ folderId: cur?.folderId || null });
    syncNow();
  }, [idx]);

  if (!idx) return null;
  const note = idx.notes[idx.currentId];

  return (
    <div className={"vd-root" + (theme === "dark" ? " vd-dark" : "")}>
      <Editor
        key={idx.currentId}
        noteId={idx.currentId}
        note={note}
        theme={theme}
        setTheme={setTheme}
        sync={sync}
        openPanel={() => setPanelOpen(true)}
        newNote={newNote}
        openCredits={() => setCreditsOpen(true)}
      />
      {panelOpen && (
        <NotesPanel idx={idx} sync={sync} onClose={() => setPanelOpen(false)} />
      )}
      {creditsOpen && <CreditsDialog onClose={() => setCreditsOpen(false)} />}
    </div>
  );
}

const SYNC_DOT = { ok: "#2f9e44", syncing: "#f59f00", error: "#e03131", offline: "#868e96", "signed-out": "#868e96", idle: "#868e96" };

function Editor({ noteId, note, theme, setTheme, sync, openPanel, newNote, openCredits }) {
  const [api, setApi] = useState(null);
  const [isMobile, setIsMobile] = useState(false);
  const [uiBusy, setUiBusy] = useState(false); // engine menu/panel open: hide our floating buttons
  const storedRef = useRef([]);
  const lastSig = useRef(null);
  const timer = useRef();
  const wrapRef = useRef();
  const title = note?.title || "Untitled";

  const initialData = useMemo(() => loadScene(noteId).then((s) => {
    storedRef.current = s.elements || [];
    // Baseline: an unchanged scene shouldn't count as an edit.
    lastSig.current = sceneSig(s.elements || [], s.appState, s.files);
    return {
      elements: s.elements || [],
      appState: { ...pickAppState(s.appState), theme, name: title, collaborators: new Map() },
      files: s.files || {},
      scrollToContent: true,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [noteId]);

  // Register with the sync engine so remote edits appear live.
  useEffect(() => {
    if (!api) return;
    window.__voiddraw = { api, noteId };
    const editor = {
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
    };
    attachEditor(editor);
    const stopShare = note?.shareId ? attachLiveShare(note, editor) : null;
    return () => { detachEditor(noteId); stopShare?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, noteId, note?.shareId]);

  // Keep the export file name in step with the note title.
  useEffect(() => { api?.updateScene({ appState: { name: title } }); }, [api, title]);

  // Stylus handwriting -> text.
  useEffect(() => {
    if (!api || !inkSupported) return;
    return createPenWatcher(api, getSettings, (message) => api.setToast({ message, duration: 3000 }));
  }, [api]);

  // S Pen side button -> eraser while held.
  useEffect(() => {
    if (!wrapRef.current) return;
    return installPenSideButtonEraser(wrapRef.current, () => getSettings().penSideButtonErases);
  }, []);

  const onChange = useCallback((_elements, appState, files) => {
    const busy = !!(appState.openMenu || appState.openPopup || appState.openDialog || appState.openSidebar || appState.editingTextElement);
    if (busy !== uiBusy) setUiBusy(busy);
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
      notifyLocalChange(noteId, storedRef.current, files);
    }, 400);
  }, [api, noteId, theme, setTheme, uiBusy]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const saveAsFile = useCallback(async () => {
    if (!api) return;
    const text = sceneToFile(api.getSceneElements(), api.getAppState(), api.getFiles());
    try { await saveTextFile(text, fileSafe(title) + ".voiddraw"); }
    catch (e) { api.setToast({ message: "Couldn't save the file: " + e.message }); }
  }, [api, title]);

  const savePng = useCallback(async () => {
    if (!api) return;
    try {
      const blob = await exportToBlob({ elements: api.getSceneElements(), appState: { ...api.getAppState(), exportBackground: true }, files: api.getFiles(), mimeType: "image/png", exportPadding: 20 });
      await saveBlob(blob, fileSafe(title) + ".png");
    } catch (e) { api.setToast({ message: "Couldn't export the image: " + e.message }); }
  }, [api, title]);

  const importFile = useCallback(async () => {
    try {
      const id = await importFileAsNote(note?.folderId || null);
      if (id) { await saveIndex((i) => { i.currentId = id; }); syncNow(); }
    } catch (e) { api?.setToast({ message: e.message }); }
  }, [api, note?.folderId]);

  const convertSelection = useCallback(async () => {
    if (!api) return;
    const ids = Object.keys(api.getAppState().selectedElementIds || {});
    try {
      const ok = await convertInkToText(api, ids, getSettings().inkLang);
      if (!ok) api.setToast({ message: "Select some pen strokes first" });
    } catch (e) { api.setToast({ message: e.message }); }
  }, [api]);

  const renderTopRightUI = useCallback((mobile) => {
    if (mobile !== isMobile) setTimeout(() => setIsMobile(mobile), 0);
    const dot = <span className="vd-dot" style={{ background: SYNC_DOT[sync.state] || SYNC_DOT.idle }} />;
    if (mobile) return null; // phones: see the floating chip below
    return (
      <div className="vd-topright">
        <button className="vd-notes-btn" onClick={openPanel} title="Notes, folders & sync">
          {dot}
          <span className="vd-notes-title">{title}</span>
          {note?.shareId && <span className="vd-shared-badge" title="Shared – edits appear live">Shared</span>}
        </button>
        <button className="vd-icon-btn" onClick={newNote} title="New note" aria-label="New note"><PlusIcon /></button>
      </div>
    );
  }, [openPanel, newNote, sync.state, title, note?.shareId, isMobile]);

  return (
    <div className="vd-editor" ref={wrapRef}>
      <CanvasEditor
        excalidrawAPI={setApi}
        initialData={initialData}
        onChange={onChange}
        theme={theme}
        name={title}
        renderTopRightUI={renderTopRightUI}
        UIOptions={{ canvasActions: { toggleTheme: true, saveToActiveFile: false, loadScene: false, export: false } }}
      >
        <MainMenu>
          <MainMenu.Item onSelect={openPanel}>Notes, folders &amp; sync…</MainMenu.Item>
          <MainMenu.Item onSelect={newNote}>New note</MainMenu.Item>
          <MainMenu.Separator />
          <MainMenu.Item onSelect={importFile}>Import file…</MainMenu.Item>
          <MainMenu.Item onSelect={saveAsFile}>Save as .voiddraw file…</MainMenu.Item>
          <MainMenu.Item onSelect={savePng}>Export as PNG image</MainMenu.Item>
          {inkSupported && <MainMenu.Item onSelect={convertSelection}>Convert selected ink to text</MainMenu.Item>}
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ToggleTheme />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.Separator />
          <MainMenu.Item onSelect={openCredits}>About VoidDraw &amp; credits</MainMenu.Item>
        </MainMenu>
        <WelcomeScreen>
          <WelcomeScreen.Center>
            <WelcomeScreen.Center.Heading>VoidDraw</WelcomeScreen.Center.Heading>
            <WelcomeScreen.Center.Menu>
              <WelcomeScreen.Center.MenuItem onSelect={openPanel}>Notes &amp; Google sync</WelcomeScreen.Center.MenuItem>
              <WelcomeScreen.Center.MenuItem onSelect={importFile}>Import a file</WelcomeScreen.Center.MenuItem>
            </WelcomeScreen.Center.Menu>
          </WelcomeScreen.Center>
          <WelcomeScreen.Hints.MenuHint />
          <WelcomeScreen.Hints.ToolbarHint />
        </WelcomeScreen>
      </CanvasEditor>
      {isMobile && !uiBusy && (
        <>
          <button className="vd-chip" onClick={openPanel} title="Notes, folders & sync" aria-label={`Notes – current: ${title}`}>
            <NotesIcon />
            <span className="vd-notes-title">{title}</span>
            <span className="vd-dot" style={{ background: SYNC_DOT[sync.state] || SYNC_DOT.idle }} />
          </button>
          <button className="vd-fab" onClick={newNote} title="New note" aria-label="New note"><PlusIcon /></button>
        </>
      )}
    </div>
  );
}
