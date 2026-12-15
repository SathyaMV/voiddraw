import React from "react";
import pkg from "../package.json";

// Open-source notices. The MIT and OFL licences of the components below
// require their copyright notices to be shown with the app; the full texts
// are in THIRD_PARTY_NOTICES.md in the source code.
const CREDITS = [
  ["Excalidraw", "Canvas editor engine", "MIT License – Copyright (c) 2020 Excalidraw", "https://github.com/excalidraw/excalidraw"],
  ["Excalifont & Virgil (by Ellinor Rapp)", "Hand-drawn fonts", "SIL Open Font License 1.1", "https://github.com/excalidraw/virgil"],
  ["Assistant, Nunito, Lilita One, Cascadia Code, Liberation Sans, Xiaolai", "Fonts", "SIL Open Font License 1.1", null],
  ["Comic Shanns", "Font", "MIT License – Copyright (c) 2018 Shannon Miwa", null],
  ["React", "UI library", "MIT License – Copyright (c) Meta Platforms, Inc.", "https://react.dev"],
  ["Electron", "Windows app shell", "MIT License – Copyright (c) Electron contributors, (c) 2013-2020 GitHub Inc.", "https://www.electronjs.org"],
  ["Capacitor", "Android app shell", "MIT License – Copyright (c) 2017-present Drifty Co.", "https://capacitorjs.com"],
  ["Firebase JS SDK", "Live sharing", "Apache License 2.0 – Copyright Google LLC", "https://firebase.google.com"],
  ["ML Kit Digital Ink", "Handwriting recognition (Android)", "Google APIs Terms of Service", "https://developers.google.com/ml-kit"],
  ["idb-keyval", "Local storage", "Apache License 2.0 – Copyright Jake Archibald", null],
];

export default function CreditsDialog({ onClose }) {
  return (
    <div className="vd-sheet-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="vd-sheet vd-credits" role="dialog" aria-label="About VoidDraw">
        <h3>VoidDraw {pkg.version}</h3>
        <p className="vd-muted">
          Hand-drawn notes for Windows and Android with Google Drive sync, folders, live sharing and
          S Pen handwriting. Open-source software by Sathya Narayanan M, released under the MIT License.
        </p>
        <h4>Open-source components</h4>
        <ul className="vd-credit-list">
          {CREDITS.map(([name, what, lic, url]) => (
            <li key={name}>
              <div className="vd-strong">{url ? <a href={url} target="_blank" rel="noreferrer">{name}</a> : name}</div>
              <div className="vd-muted">{what} · {lic}</div>
            </li>
          ))}
        </ul>
        <p><a href="./licenses.txt" target="_blank" rel="noreferrer">Full licence texts</a></p>
        <p className="vd-muted">VoidDraw is an independent project and is not affiliated with or endorsed by Excalidraw.</p>
        <div className="vd-sheet-actions"><button className="vd-btn" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
