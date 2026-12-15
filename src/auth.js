// Google sign-in across platforms. Each returns a short-lived OAuth access
// token with the drive.file scope (the app can only see files it created).
import { Capacitor, registerPlugin } from "@capacitor/core";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const VoidNative = registerPlugin("VoidNative", {
  web: () => ({
    recognizeInk: (o) => (window.__mockInk ? window.__mockInk(o) : Promise.reject(new Error("Handwriting recognition is available in the Android app"))),
    authorize: () => Promise.reject(new Error("Not available on web")),
    clearToken: () => Promise.resolve(),
    setPenSideButtonEraser: () => Promise.resolve(),
    addListener: () => Promise.resolve({ remove() {} }),
  }),
});

const platform = Capacitor.getPlatform() === "android"
  ? "android"
  : typeof window !== "undefined" && window.voidAuth
  ? "electron"
  : "web";

export const authPlatform = platform;
const SIGNED_IN_KEY = "voiddraw-signed-in";

let cached = { token: null, exp: 0 };
const remember = (token, ttlSec = 3300) => {
  cached = { token, exp: Date.now() + ttlSec * 1000 };
  return token;
};

// ---------- Web (browser / PWA): Google Identity Services ----------
let webConfig;
async function getWebConfig() {
  if (webConfig !== undefined) return webConfig;
  try {
    const r = await fetch("./google-config.json", { cache: "no-store" });
    webConfig = r.ok ? await r.json() : null;
  } catch {
    webConfig = null;
  }
  return webConfig;
}
let gisLoaded;
function loadGis() {
  gisLoaded ||= new Promise((ok, bad) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.onload = ok;
    s.onerror = () => bad(new Error("Could not load Google sign-in"));
    document.head.appendChild(s);
  });
  return gisLoaded;
}
async function webToken(interactive) {
  const cfg = await getWebConfig();
  if (!cfg?.webClientId) throw new Error("Google sign-in isn't configured for the browser version (webClientId missing in google-config.json).");
  await loadGis();
  return new Promise((ok, bad) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: cfg.webClientId,
      scope: DRIVE_SCOPE + " email",
      prompt: interactive ? "" : "none",
      callback: (resp) =>
        resp.error ? bad(new Error(resp.error)) : ok(remember(resp.access_token, Number(resp.expires_in || 3600) - 300)),
      error_callback: (e) => bad(new Error(e?.message || e?.type || "Sign-in failed")),
    });
    client.requestAccessToken();
  });
}

// ---------- Public API ----------
export async function signIn() {
  let token;
  if (platform === "electron") {
    token = await window.voidAuth.signIn().catch((e) => {
      throw new Error(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    });
  } else if (platform === "android") {
    const r = await VoidNative.authorize({ interactive: true });
    token = r.token;
  } else {
    token = await webToken(true);
  }
  if (!token) throw new Error("Sign-in was cancelled");
  localStorage.setItem(SIGNED_IN_KEY, "1");
  return remember(token);
}

export function isSignedIn() {
  return localStorage.getItem(SIGNED_IN_KEY) === "1";
}

// Returns a token without showing UI, or null if the user must sign in again.
export async function getToken({ force = false } = {}) {
  if (!isSignedIn()) return null;
  if (!force && cached.token && Date.now() < cached.exp) return cached.token;
  try {
    if (platform === "electron") {
      const t = await window.voidAuth.getToken(force);
      return t ? remember(t) : null;
    }
    if (platform === "android") {
      const r = await VoidNative.authorize({ interactive: false });
      return r.token ? remember(r.token) : null;
    }
    return await webToken(false);
  } catch (e) {
    console.warn("token refresh failed", e);
    return null;
  }
}

export async function signOut() {
  const token = cached.token;
  localStorage.removeItem(SIGNED_IN_KEY);
  cached = { token: null, exp: 0 };
  try {
    if (platform === "electron") return await window.voidAuth.signOut();
    if (token) {
      await fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(token), { method: "POST" }).catch(() => {});
    }
    if (platform === "android" && token) await VoidNative.clearToken({ token }).catch(() => {});
  } catch (e) {
    console.warn(e);
  }
}
