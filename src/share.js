// Live sharing. A shared note lives in Firestore (Firebase, free Spark
// plan) so everyone it's shared with can open and edit it at the same time:
//
//   shares/{shareId}                 { title, owner, members[], updatedAt }
//   shares/{shareId}/elements/{id}   { json, version, versionNonce, by }
//   shares/{shareId}/files/{id}      { json }   (images, < ~900 KB each)
//
// Sign-in reuses the app's Google account (no second login): the Google
// access token is exchanged for a Firebase session. Security rules only let
// listed members read or write a share (see firestore.rules).
import { initializeApp } from "firebase/app";
import { getAuth, signInWithCredential, GoogleAuthProvider, signOut as fbSignOut } from "firebase/auth";
import {
  initializeFirestore, doc, collection, setDoc, updateDoc, deleteDoc, getDocs, query, where,
  onSnapshot, writeBatch, serverTimestamp, arrayUnion,
} from "firebase/firestore";
import { firebaseConfig } from "./firebase-config.js";
import { getToken } from "./auth.js";
import { loadIndex, saveIndex, loadScene, newMeta, uid, pickAppState } from "./store.js";
import { mergeElements, markDirty } from "./sync.js";

let app, auth, db;
const configured = () => !!firebaseConfig?.apiKey && !firebaseConfig.apiKey.startsWith("PASTE");

function init() {
  if (!configured()) throw new Error("Sharing isn't set up yet (Firebase config missing).");
  if (!app) {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
  }
}

const norm = (e) => String(e || "").trim().toLowerCase();
export const myEmail = () => norm(localStorage.getItem("voiddraw-email"));

let signingIn = null;
async function ensureSession() {
  init();
  const me = myEmail();
  if (auth.currentUser && norm(auth.currentUser.email) === me) return auth.currentUser;
  signingIn ||= (async () => {
    const token = await getToken();
    if (!token) throw new Error("Sign in with Google first (Notes panel).");
    const cred = GoogleAuthProvider.credential(null, token);
    const res = await signInWithCredential(auth, cred);
    if (res.user?.email && !me) localStorage.setItem("voiddraw-email", norm(res.user.email));
    return res.user;
  })().finally(() => { signingIn = null; });
  return signingIn;
}

export async function endShareSession() {
  if (auth) await fbSignOut(auth).catch(() => {});
}

// ---------------- element encoding ----------------
// Firestore can't store nested arrays (freedraw/arrow points), so each
// element is stored as JSON text next to its version numbers.
const encodeEl = (el, by) => ({ json: JSON.stringify(el), version: el.version, versionNonce: el.versionNonce, by, at: Date.now() });
const decodeEl = (d) => { try { return JSON.parse(d.json); } catch { return null; } };
const MAX_FILE_JSON = 900_000;

async function writeElements(shareId, elements, by) {
  for (let i = 0; i < elements.length; i += 400) {
    const batch = writeBatch(db);
    for (const el of elements.slice(i, i + 400)) batch.set(doc(db, "shares", shareId, "elements", el.id), encodeEl(el, by));
    await batch.commit();
  }
}

async function writeFiles(shareId, files, sent) {
  const skipped = [];
  for (const f of files) {
    if (sent.has(f.id)) continue;
    const json = JSON.stringify(f);
    if (json.length > MAX_FILE_JSON) { skipped.push(f.id); sent.add(f.id); continue; }
    await setDoc(doc(db, "shares", shareId, "files", f.id), { json });
    sent.add(f.id);
  }
  return skipped;
}

// ---------------- owner actions ----------------
export async function shareNote(note, emails) {
  const user = await ensureSession();
  const me = norm(user.email);
  const others = [...new Set(emails.map(norm).filter((e) => e && e !== me))];
  if (!others.length) throw new Error("Add at least one email address.");
  if (note.shareId) {
    await updateDoc(doc(db, "shares", note.shareId), { members: arrayUnion(...others), updatedAt: serverTimestamp() });
    return note.shareId;
  }
  const shareId = uid() + uid().slice(-6);
  await setDoc(doc(db, "shares", shareId), {
    title: note.title, owner: me, members: [me, ...others], createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  const scene = await loadScene(note.id);
  await writeElements(shareId, scene.elements || [], me);
  const used = new Set((scene.elements || []).filter((e) => !e.isDeleted && e.fileId).map((e) => e.fileId));
  await writeFiles(shareId, Object.values(scene.files || {}).filter((f) => used.has(f.id)), new Set());
  await saveIndex((i) => { Object.assign(i.notes[note.id], { shareId, shareRole: "owner", shareOwner: me }); });
  return shareId;
}

export async function getShareMembers(shareId) {
  await ensureSession();
  return new Promise((resolve, reject) => {
    const off = onSnapshot(doc(db, "shares", shareId), (s) => { off(); resolve(s.data() || null); }, (e) => { off(); reject(e); });
  });
}

export async function removeMember(note, email) {
  await ensureSession();
  const data = await getShareMembers(note.shareId);
  const members = (data?.members || []).filter((m) => m !== norm(email));
  await updateDoc(doc(db, "shares", note.shareId), { members, updatedAt: serverTimestamp() });
}

export async function stopSharing(note) {
  await ensureSession();
  const sid = note.shareId;
  for (const sub of ["elements", "files"]) {
    const snap = await getDocs(collection(db, "shares", sid, sub));
    for (let i = 0; i < snap.docs.length; i += 400) {
      const batch = writeBatch(db);
      snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }
  await deleteDoc(doc(db, "shares", sid));
  await saveIndex((i) => { Object.assign(i.notes[note.id], { shareId: null, shareRole: null, shareOwner: null }); });
}

// ---------------- guest side ----------------
// Finds notes other people shared with me and lists them under
// "Shared with me". Shares that were stopped disappear.
export async function refreshSharedWithMe() {
  if (!configured() || !myEmail()) return;
  const user = await ensureSession();
  const me = norm(user.email);
  const snap = await getDocs(query(collection(db, "shares"), where("members", "array-contains", me)));
  const live = new Map();
  snap.forEach((d) => { const v = d.data(); if (v.owner !== me) live.set(d.id, v); });
  const idx = await loadIndex();
  const known = new Map(Object.values(idx.notes).filter((n) => n.shareRole === "guest").map((n) => [n.shareId, n]));
  await saveIndex((i) => {
    for (const [sid, v] of live) {
      const n = known.get(sid);
      if (!n) {
        const id = uid();
        i.notes[id] = { ...newMeta(id, v.title || "Shared note", false), shareId: sid, shareRole: "guest", shareOwner: v.owner };
      } else if (i.notes[n.id]) {
        Object.assign(i.notes[n.id], { title: v.title || n.title, deleted: false });
      }
    }
    for (const [sid, n] of known) {
      if (!live.has(sid) && i.notes[n.id] && i.currentId !== n.id) i.notes[n.id].deleted = true;
    }
  });
}

export async function leaveShare(note) {
  // Guests just drop it from their list; the owner controls membership.
  await saveIndex((i) => { if (i.notes[note.id]) i.notes[note.id].deleted = true; });
}

// ---------------- live editing ----------------
// Keeps the open editor and the shared copy in step, both ways.
const pushers = new Map(); // noteId -> (elements, files) => void

export function notifyLocalChange(noteId, elements, files) {
  pushers.get(noteId)?.(elements, files);
}

export function attachLiveShare(note, editor) {
  let stopped = false;
  const unsubs = [];
  const sentVersion = new Map(); // element id -> "version:nonce" known to the server
  const sentFiles = new Set();
  let pending = null;
  let timer = null;
  let ready = false; // don't send anything until we've seen the shared copy
  const status = (message) => window.dispatchEvent(new CustomEvent("voiddraw-share-status", { detail: { noteId: note.id, message } }));

  (async () => {
    try {
      const user = await ensureSession();
      if (stopped) return;
      const me = norm(user.email);
      const sid = note.shareId;

      unsubs.push(onSnapshot(doc(db, "shares", sid), (s) => {
        const v = s.data();
        if (!v) { status("This note is no longer shared."); return; }
        if (note.shareRole === "guest" && v.title && v.title !== note.title) {
          saveIndex((i) => { if (i.notes[note.id]) i.notes[note.id].title = v.title; });
        }
      }, (e) => status(e.code === "permission-denied" ? "You no longer have access to this shared note." : e.message)));

      unsubs.push(onSnapshot(collection(db, "shares", sid, "elements"), (snap) => {
        const remote = [];
        snap.docChanges().forEach((ch) => {
          if (ch.type === "removed") return;
          const d = ch.doc.data();
          sentVersion.set(ch.doc.id, `${d.version}:${d.versionNonce}`);
          const el = decodeEl(d);
          if (el) remote.push(el);
        });
        const firstSnapshot = !ready;
        ready = true;
        status(null);
        if (!remote.length) { if (firstSnapshot && pending) { clearTimeout(timer); timer = setTimeout(flush, 0); } return; }
        const local = editor.getElements();
        const merged = mergeElements(local, remote, editor.getAppState());
        const sig = (els) => els.map((e) => `${e.id}:${e.version}:${e.versionNonce}`).join("|");
        if (sig(merged) !== sig(local)) {
          editor.apply(merged, {});
          // Keep the local copy (and, for the owner, the Drive copy) up to date.
          markDirty(note.id, { elements: merged, appState: pickAppState(editor.getAppState()), files: editor.getFiles() });
        }
        if (firstSnapshot) { pending = { elements: editor.getElements(), files: editor.getFiles(), lastTitle: pending?.lastTitle }; clearTimeout(timer); timer = setTimeout(flush, 0); }
      }, (e) => status(e.message)));

      unsubs.push(onSnapshot(collection(db, "shares", sid, "files"), (snap) => {
        const files = {};
        snap.docChanges().forEach((ch) => {
          if (ch.type === "removed") return;
          try { const f = JSON.parse(ch.doc.data().json); files[f.id] = f; sentFiles.add(f.id); } catch {}
        });
        if (Object.keys(files).length) editor.apply(editor.getElements(), files);
      }));

      async function flush() {
        if (!ready) return; // resumes after the first snapshot
        const job = pending; pending = null;
        if (!job || stopped) return;
        const changed = job.elements.filter((el) => sentVersion.get(el.id) !== `${el.version}:${el.versionNonce}`);
        changed.forEach((el) => sentVersion.set(el.id, `${el.version}:${el.versionNonce}`));
        try {
          if (changed.length) await writeElements(sid, changed, me);
          const needed = new Set(job.elements.filter((e) => !e.isDeleted && e.fileId).map((e) => e.fileId));
          const skipped = await writeFiles(sid, Object.values(job.files || {}).filter((f) => needed.has(f.id)), sentFiles);
          if (skipped.length) status("An image is too large to share (limit about 650 KB) – others won't see it.");
          if (note.shareRole === "owner") {
            const idx = await loadIndex();
            const title = idx.notes[note.id]?.title;
            if (title && title !== job.lastTitle) {
              await updateDoc(doc(db, "shares", sid), { title, updatedAt: serverTimestamp() });
              job.lastTitle = title;
            }
          }
        } catch (e) {
          changed.forEach((el) => sentVersion.delete(el.id)); // retry next time
          status("Couldn't send changes: " + e.message);
        }
      }
      pushers.set(note.id, (elements, files) => {
        pending = { elements, files, lastTitle: pending?.lastTitle };
        clearTimeout(timer);
        timer = setTimeout(flush, 150);
      });
    } catch (e) {
      status(e.message);
    }
  })();

  return () => {
    stopped = true;
    clearTimeout(timer);
    pushers.delete(note.id);
    unsubs.forEach((u) => u());
  };
}
