import React from "react";
import { createRoot } from "react-dom/client";
import "@excalidraw/excalidraw/index.css";
import "./vd.css";
import App from "./App.jsx";
createRoot(document.getElementById("root")).render(<App />);
if ("serviceWorker" in navigator && location.protocol.startsWith("http") && !location.hostname.match(/localhost$/)) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
