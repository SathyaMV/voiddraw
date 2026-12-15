const { app, BrowserWindow, shell, Menu, protocol, net, ipcMain, session } = require("electron");
const auth = require("./auth.cjs");
const path = require("path");
const { pathToFileURL } = require("url");

// Serve the app from a custom secure scheme so localStorage, file pickers
// and clipboard behave like a normal website (file:// is restricted).
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

const DIST = path.join(__dirname, "..", "dist");

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 480,
    minHeight: 400,
    title: "VoidDraw",
    icon: path.join(DIST, "icon-512.png"),
    backgroundColor: "#ffffff",
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, spellcheck: false, preload: path.join(__dirname, "preload.cjs") },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.loadURL("app://voiddraw/index.html");
}

// Single instance: a second launch focuses the existing window.
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => {
  const w = BrowserWindow.getAllWindows()[0];
  if (w) { if (w.isMinimized()) w.restore(); w.focus(); }
});

app.whenReady().then(() => {
  auth.register(ipcMain);
  // Make Google API responses readable from the app:// origin.
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ["https://www.googleapis.com/*", "https://oauth2.googleapis.com/*", "https://identitytoolkit.googleapis.com/*", "https://securetoken.googleapis.com/*", "https://firestore.googleapis.com/*", "https://firebaseinstallations.googleapis.com/*"] },
    (details, cb) => {
      const h = { ...details.responseHeaders };
      for (const k of Object.keys(h)) if (k.toLowerCase().startsWith("access-control-")) delete h[k];
      h["Access-Control-Allow-Origin"] = ["app://voiddraw"];
      h["Access-Control-Allow-Headers"] = ["Authorization, Content-Type, *"];
      h["Access-Control-Allow-Methods"] = ["GET, POST, PATCH, DELETE, OPTIONS"];
      h["Access-Control-Expose-Headers"] = ["*"];
      cb({ responseHeaders: h, statusLine: details.method === "OPTIONS" ? "HTTP/1.1 200 OK" : details.statusLine });
    }
  );
  protocol.handle("app", (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
    if (!file.startsWith(DIST)) return new Response("Forbidden", { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "File", submenu: [{ role: "quit" }] },
    { label: "View", submenu: [{ role: "reload" }, { role: "togglefullscreen" }, { role: "zoomIn" }, { role: "zoomOut" }, { role: "resetZoom" }, { role: "toggleDevTools" }] },
  ]));
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => app.quit());
