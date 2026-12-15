# VoidDraw

Hand-drawn notes and whiteboards for **Windows** and **Android** — with Google Drive
sync, folders, live sharing and S Pen handwriting. Open source under the MIT License.

## Features

- **Notes & folders** — the **+** button creates a note instantly. In the Notes panel you can
  create folders and subfolders, rename, move (drag & drop on PC, or *Move to…* on a phone),
  delete and search. Deleting a folder never deletes notes: they move up a level.
- **Google Drive sync** — sign in with Google on every device. Notes are saved as
  `<title>.voiddraw` files plus `folders.voiddraw.json` in a **VoidDraw** folder in your Drive
  (the app can only see files it created). Edits merge shape-by-shape, so working on the same
  note on two devices is safe; it all works offline and syncs when you're back online.
- **Live sharing** — *Share…* a note with someone's Google email; both of you can edit it at the
  same time and see each other's changes live. They find it under **Shared with me**.
- **S Pen** — on Android, writing with the S Pen turns into text in the hand-drawn font after a
  short pause (on-device ML Kit handwriting recognition, many languages). **Hold the S Pen side
  button to erase** while it's held. Both can be switched off under *Pen settings*.
- **Files** — *Import file…* opens `.voiddraw` files (and older `.excalidraw`/`.json` scenes);
  *Save as .voiddraw file…* and *Export as PNG* save copies.

## Install

- **Windows**: download `VoidDraw-<version>-win.zip` from the latest GitHub Release, unzip, put
  `google-config.json` next to `VoidDraw.exe`, run it. (Unsigned: SmartScreen → *More info* →
  *Run anyway*.)
- **Android**: download `VoidDraw-<n>.apk` from the latest Release on your phone and open it
  (allow *Install unknown apps* for your browser / Files app).

## One-time Google setup (already done for this project)

Google Cloud project `voiddraw`: Drive API enabled; OAuth consent screen (External, scope
`drive.file`); OAuth clients *VoidDraw Windows* (Desktop app — its ID/secret go in
`google-config.json`, see `google-config.example.json`) and *VoidDraw Android* (package
`com.voiddraw.app` + the release key's SHA-1). Firebase added to the same project for live
sharing: Authentication → Google enabled; Firestore (asia-south1) with `firestore.rules`.

While the consent screen is in **Testing**, only listed **test users** can sign in (add the
people you share with under *Google Auth Platform → Audience → Test users*) and sign-ins expire
after 7 days. Publishing the app ("In production") removes both limits.

## Build

```
npm install --legacy-peer-deps
npm run dev            # browser, http://localhost:5173
npm run dist:win       # Windows zip → release/
npm run android:sync   # web build → android/, then open android/ in Android Studio
```
Every push to `main` builds a signed APK on GitHub Actions and publishes it as a Release
(signing key from the `VOIDDRAW_KEYSTORE_B64` / `VOIDDRAW_KEYSTORE_PASSWORD` secrets).

| Path | What it is |
|---|---|
| `src/App.jsx` | editor shell, menus, top bar / phone controls |
| `src/NotesPanel.jsx` | notes, folders, search, account, pen settings |
| `src/store.js` | local notes & folders (IndexedDB) |
| `src/sync.js` | Google Drive sync with per-shape merging |
| `src/share.js`, `src/ShareDialog.jsx`, `firestore.rules` | live sharing (Firestore) |
| `src/pen.js` | S Pen side button → eraser |
| `src/ink.js` | S Pen handwriting → text |
| `src/fileio.js` | `.voiddraw` import/export |
| `src/engine.js` | the canvas engine (the only file that imports it) |
| `electron/` | Windows app shell and Google sign-in |
| `android/` | Android app (Capacitor) incl. native sign-in + handwriting plugin |

## Licence and credits

VoidDraw is MIT-licensed (see `LICENSE`). It uses the open-source
[Excalidraw](https://github.com/excalidraw/excalidraw) editor component (MIT) as its canvas
engine, plus open-source fonts and libraries; their licence notices are in
`THIRD_PARTY_NOTICES.md` and on the app's *About VoidDraw & credits* screen. VoidDraw is an
independent project, not affiliated with or endorsed by Excalidraw.
