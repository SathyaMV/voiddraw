# VoidDraw

Offline hand-drawn notes and whiteboard for Windows and Android, built on the
open-source Excalidraw editor (MIT license).

- **Notes**: open the panel from the button at the top right (or the ☰ menu > *Notes & Google sync*).
- **Google Drive sync**: sign in with Google on both PC and phone. Each note is saved as
  `<title>.excalidraw` in a **VoidDraw** folder in your Drive. The files also open on excalidraw.com.
  The app can only see files it created, not the rest of your Drive.
  Edits merge shape by shape, so working on the same note on both devices is fine.
  Notes work offline too and sync when you're back online.
- **S Pen to text (Android)**: pick the pencil tool and write with the S Pen. After a short pause
  your handwriting becomes text in the hand-drawn Excalifont, and that text syncs to the PC like
  anything else. Finger or mouse drawings stay as drawings. Ctrl+Z / undo brings the ink back.
  You can choose the language (English, Tamil, Hindi, …) in the Notes panel. The handwriting model
  (~20 MB) downloads once and then works offline. Select ink and use
  ☰ > *Convert selected ink to text* to convert it manually.

---

## One-time Google setup (about 10 minutes)

Sync needs your own free Google Cloud project, so sign-in shows "VoidDraw" and the data
goes only to your own Drive.

1. Go to https://console.cloud.google.com and create a project named **VoidDraw**.
2. **APIs & Services > Library**: enable the **Google Drive API**.
3. **Google Auth Platform** (OAuth consent screen):
   - Branding: app name *VoidDraw*, your email.
   - Audience: **External**. Add your Gmail as a **Test user**.
   - Data access: add the scope `.../auth/drive.file`.
   - Later, switch the app from *Testing* to **In production** (Audience > Publish app).
     Otherwise Google logs you out every 7 days. `drive.file` is a non-sensitive scope,
     so publishing doesn't need Google review. You'll just see an "unverified app" screen
     the first time: click *Advanced > Go to VoidDraw*.
4. **Clients > Create client > Desktop app** (name: *VoidDraw Windows*).
   Copy the **Client ID** and **Client secret**.
5. **Clients > Create client > Android**:
   - Package name: `com.voiddraw.app`
   - SHA-1: open the `android` folder in Android Studio, then go to *Gradle panel >
     app > Tasks > android > signingReport* (or in a terminal:
     `keytool -list -v -keystore %USERPROFILE%\.android\debug.keystore -alias androiddebugkey -storepass android`).
     Paste the **SHA1** line. If you later sign a release APK with your own keystore,
     add a second Android client with that keystore's SHA-1.
   - Android needs no ID in the code. Google matches the app by package name and SHA-1.
6. Copy `google-config.example.json` to **`google-config.json`**, fill in the desktop
   client ID and secret, and put it **next to `VoidDraw.exe`**. No rebuild is needed.

Then: Windows: Notes panel > **Sign in with Google**. This opens your browser; approve, then come back.
Android: same button, which shows the Google account picker.

---

## Windows
Unzip `VoidDraw-1.1.0-win.zip`, put `google-config.json` beside `VoidDraw.exe`, and run it.
It's unsigned, so SmartScreen may warn: click *More info > Run anyway*.

## Android (build in Android Studio)
1. Install Android Studio. *File > Open* > the `android` folder. Wait for Gradle sync.
2. Do step 5 above (SHA-1) once.
3. Plug in your phone with USB debugging on and press **Run**. Or use *Build > Build APK(s)*:
   the APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.

## Developing
```
npm install --legacy-peer-deps
npm run dev            # browser at http://localhost:5173
npm run build && npm run electron
npm run dist:win       # -> release/VoidDraw-<version>-win.zip
npm run android:sync   # rebuild the web part and copy it into android/
```
Browser/PWA sign-in (optional): create a *Web application* client with the authorized
JavaScript origin `http://localhost:5173` (or your hosting URL), put it in `webClientId`,
and copy `google-config.json` into `public/`.

| File | What it does |
|---|---|
| `src/App.jsx` | editor, menu, autosave |
| `src/NotesPanel.jsx` | notes list, Google account, S Pen settings |
| `src/sync.js` | Google Drive sync and per-element merge |
| `src/store.js` | local storage (IndexedDB) |
| `src/auth.js` | Google sign-in for Windows / Android / web |
| `src/ink.js` | S Pen to text |
| `electron/auth.cjs` | Windows Google sign-in (browser + PKCE; token encrypted with Windows DPAPI) |
| `android/app/src/main/java/com/voiddraw/app/VoidNativePlugin.java` | Android sign-in and ML Kit handwriting recognition |

Credits: Excalidraw (https://github.com/excalidraw/excalidraw), MIT License.
