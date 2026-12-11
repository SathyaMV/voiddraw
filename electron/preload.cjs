const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("voidAuth", {
  signIn: () => ipcRenderer.invoke("auth:signIn"),
  getToken: (force) => ipcRenderer.invoke("auth:getToken", force),
  signOut: () => ipcRenderer.invoke("auth:signOut"),
});
