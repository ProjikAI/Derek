// Preload for the ask-next and brief windows. The panel only renders state and sends actions.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("questionPrompter", {
  subscribe(callback) {
    const handler = (_e, state) => callback(state);
    ipcRenderer.on("qp:state", handler);
    ipcRenderer.send("qp:ready");
    return () => ipcRenderer.removeListener("qp:state", handler);
  },
  send(action) {
    ipcRenderer.send("qp:action", action);
  },
  onBrief(callback) {
    const handler = (_e, brief) => callback(brief);
    ipcRenderer.on("qp:brief", handler);
    ipcRenderer.send("qp:brief-ready");
    return () => ipcRenderer.removeListener("qp:brief", handler);
  },
  endSession() {
    return ipcRenderer.invoke("qp:end-session");
  },
  getSettings() {
    return ipcRenderer.invoke("qp:get-settings");
  },
  setSettings(patch) {
    return ipcRenderer.invoke("qp:set-settings", patch);
  },
  copy(text) {
    return ipcRenderer.invoke("qp:copy", text);
  },
});
