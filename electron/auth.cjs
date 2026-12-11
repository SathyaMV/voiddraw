// Google OAuth for the desktop app: system browser + loopback redirect + PKCE.
// The refresh token is encrypted with Windows DPAPI (Electron safeStorage).
const { app, shell, safeStorage } = require("electron");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const SCOPES = "openid email https://www.googleapis.com/auth/drive.file";
const TOKEN_FILE = () => path.join(app.getPath("userData"), "google-auth.bin");

// google-config.json is looked up next to VoidDraw.exe first, so you can
// add or change it without rebuilding the app.
function loadConfig() {
  const candidates = [
    path.join(path.dirname(app.getPath("exe")), "google-config.json"),
    path.join(app.getPath("userData"), "google-config.json"),
    path.join(__dirname, "..", "google-config.json"),
    path.join(__dirname, "..", "dist", "google-config.json"),
  ];
  for (const p of candidates) {
    try {
      const c = JSON.parse(fs.readFileSync(p, "utf8"));
      if (c.desktopClientId) return c;
    } catch {}
  }
  return null;
}

let access = { token: null, exp: 0 };

function readRefresh() {
  try {
    const buf = fs.readFileSync(TOKEN_FILE());
    const json = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString("utf8");
    return JSON.parse(json);
  } catch {
    return null;
  }
}
function writeRefresh(data) {
  const json = JSON.stringify(data);
  const buf = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(json) : Buffer.from(json, "utf8");
  fs.writeFileSync(TOKEN_FILE(), buf);
}

const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function emailFromIdToken(idToken) {
  try {
    return JSON.parse(Buffer.from(idToken.split(".")[1], "base64").toString("utf8")).email || null;
  } catch {
    return null;
  }
}

async function tokenRequest(params) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || "Token request failed");
  return data;
}

async function signIn() {
  const cfg = loadConfig();
  if (!cfg) throw new Error("Google sign-in isn't set up yet: put google-config.json next to VoidDraw.exe (see README).");
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  const { code, redirectUri } = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname !== "/") { res.writeHead(404); res.end(); return; }
      const ok = url.searchParams.get("state") === state && url.searchParams.get("code");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<html><body style="font-family:sans-serif;text-align:center;padding-top:80px">
        <h2>${ok ? "Signed in to VoidDraw ✓" : "Sign-in failed"}</h2><p>You can close this tab and go back to the app.</p></body></html>`);
      clearTimeout(timeout);
      server.close();
      if (ok) resolve({ code: url.searchParams.get("code"), redirectUri });
      else reject(new Error(url.searchParams.get("error") || "Sign-in failed"));
    });
    let redirectUri;
    const timeout = setTimeout(() => { server.close(); reject(new Error("Sign-in timed out")); }, 5 * 60 * 1000);
    server.listen(0, "127.0.0.1", () => {
      redirectUri = `http://127.0.0.1:${server.address().port}`;
      const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      auth.search = new URLSearchParams({
        client_id: cfg.desktopClientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: SCOPES,
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
        access_type: "offline",
        prompt: "consent select_account",
      }).toString();
      shell.openExternal(auth.toString());
    });
  });

  const data = await tokenRequest({
    client_id: cfg.desktopClientId,
    client_secret: cfg.desktopClientSecret || "",
    code,
    code_verifier: verifier,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
  });
  if (!String(data.scope || "").includes("auth/drive.file")) {
    // Granular consent: the Drive box was left unticked. Drop this grant so
    // the next sign-in asks again.
    await fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(data.refresh_token || data.access_token), { method: "POST" }).catch(() => {});
    throw new Error("Google Drive access wasn't allowed. Click Sign in again and tick the box \"See, edit, create, and delete only the specific Google Drive files you use with this app\".");
  }
  writeRefresh({ refresh_token: data.refresh_token, email: emailFromIdToken(data.id_token) });
  access = { token: data.access_token, exp: Date.now() + (data.expires_in - 300) * 1000 };
  return access.token;
}

async function getToken(force) {
  if (!force && access.token && Date.now() < access.exp) return access.token;
  const saved = readRefresh();
  const cfg = loadConfig();
  if (!saved?.refresh_token || !cfg) return null;
  try {
    const data = await tokenRequest({
      client_id: cfg.desktopClientId,
      client_secret: cfg.desktopClientSecret || "",
      refresh_token: saved.refresh_token,
      grant_type: "refresh_token",
    });
    access = { token: data.access_token, exp: Date.now() + (data.expires_in - 300) * 1000 };
    return access.token;
  } catch (e) {
    console.warn("refresh failed", e.message);
    return null;
  }
}

async function signOut() {
  const saved = readRefresh();
  access = { token: null, exp: 0 };
  try { fs.unlinkSync(TOKEN_FILE()); } catch {}
  if (saved?.refresh_token) {
    await fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(saved.refresh_token), { method: "POST" }).catch(() => {});
  }
}

function register(ipcMain) {
  ipcMain.handle("auth:signIn", () => signIn());
  ipcMain.handle("auth:getToken", (_e, force) => getToken(!!force));
  ipcMain.handle("auth:signOut", () => signOut());
}

module.exports = { register };
