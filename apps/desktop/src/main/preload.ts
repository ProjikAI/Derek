// One preload for every window. Each window uses only its part of the API.
import { contextBridge, ipcRenderer } from "electron";

const on = <T>(channel: string, cb: (v: T) => void) => {
  const h = (_e: unknown, v: T) => cb(v);
  ipcRenderer.on(channel, h);
  return () => {
    ipcRenderer.removeListener(channel, h);
  };
};

contextBridge.exposeInMainWorld("jtba", {
  // Ask-next panel (PanelBridge)
  subscribe(cb: (state: unknown) => void) {
    const off = on("jtba:state", cb);
    ipcRenderer.send("jtba:ready");
    return off;
  },
  send(action: unknown) {
    ipcRenderer.send("jtba:action", action);
  },
  // Brief window
  onBrief(cb: (brief: unknown) => void) {
    const off = on("jtba:brief", cb);
    ipcRenderer.send("jtba:brief-ready");
    return off;
  },
  copy: (text: string) => ipcRenderer.invoke("jtba:copy", text),

  // Capture window
  captureConfig: () => ipcRenderer.invoke("jtba:capture-config"),
  audio(channel: "mic" | "system", samples: Float32Array) {
    ipcRenderer.send("jtba:audio", channel, samples);
  },
  captureStatus(channel: "mic" | "system", state: string) {
    ipcRenderer.send("jtba:capture-status", channel, state);
  },
  simulationEnded() {
    ipcRenderer.send("jtba:simulation-ended");
  },
  onCapturePaused: (cb: (paused: boolean) => void) => on("jtba:capture-paused", cb),

  // Control window
  status: () => ipcRenderer.invoke("jtba:status"),
  onStatus: (cb: (s: unknown) => void) => on("jtba:status", cb),
  onError: (cb: (msg: string) => void) => on("jtba:error", cb),
  templates: () => ipcRenderer.invoke("jtba:templates"),
  saveTemplate: (t: unknown) => ipcRenderer.invoke("jtba:save-template", t),
  deleteTemplate: (id: string) => ipcRenderer.invoke("jtba:delete-template", id),
  getSettings: () => ipcRenderer.invoke("jtba:get-settings"),
  setSettings: (patch: unknown) => ipcRenderer.invoke("jtba:set-settings", patch),
  addProvider: (kind: string) => ipcRenderer.invoke("jtba:add-provider", kind),
  updateProvider: (id: string, patch: unknown) => ipcRenderer.invoke("jtba:update-provider", id, patch),
  removeProvider: (id: string) => ipcRenderer.invoke("jtba:remove-provider", id),
  setProviderKey: (id: string, key: string) => ipcRenderer.invoke("jtba:set-provider-key", id, key),
  clearProviderKey: (id: string) => ipcRenderer.invoke("jtba:clear-provider-key", id),
  setRole: (role: string, ref: unknown) => ipcRenderer.invoke("jtba:set-role", role, ref),
  listModels: (id: string) => ipcRenderer.invoke("jtba:list-models", id),
  testRole: (role: string) => ipcRenderer.invoke("jtba:test-role", role),
  downloadModel: (id: string) => ipcRenderer.invoke("jtba:download-model", id),
  cancelDownload: () => ipcRenderer.invoke("jtba:cancel-download"),
  chooseWhisperServer: () => ipcRenderer.invoke("jtba:choose-whisper-server"),
  testWhisper: () => ipcRenderer.invoke("jtba:test-whisper"),
  start: (opts: unknown) => ipcRenderer.invoke("jtba:start", opts),
  chooseRecording: () => ipcRenderer.invoke("jtba:choose-recording"),
  chooseContext: () => ipcRenderer.invoke("jtba:choose-context"),
  clientHistory: (client: string) => ipcRenderer.invoke("jtba:client-history", client),
  end: () => ipcRenderer.invoke("jtba:end"),
  sessions: () => ipcRenderer.invoke("jtba:sessions"),
  deleteSession: (id: string) => ipcRenderer.invoke("jtba:delete-session", id),
  openBriefs: () => ipcRenderer.invoke("jtba:open-briefs"),
  openLog: () => ipcRenderer.invoke("jtba:open-log"),
  openPrivacy: (which: "microphone" | "screen" | "calendars") => ipcRenderer.invoke("jtba:open-privacy", which),
  calendar: () => ipcRenderer.invoke("jtba:calendar"),
  onCalendar: (cb: (c: unknown) => void) => on("jtba:calendar", cb),
  addCalendar: (name: string, link: string) => ipcRenderer.invoke("jtba:add-calendar", name, link),
  removeCalendar: (id: string) => ipcRenderer.invoke("jtba:remove-calendar", id),
  refreshCalendar: () => ipcRenderer.invoke("jtba:refresh-calendar"),
  setMacCalendar: (on: boolean) => ipcRenderer.invoke("jtba:set-mac-calendar", on),
  calendarPrefill: (id: string) => ipcRenderer.invoke("jtba:calendar-prefill", id),
  forgetClientDomain: (domain: string) => ipcRenderer.invoke("jtba:forget-client-domain", domain),
  onPrefill: (cb: (p: unknown) => void) => on("jtba:prefill", cb),

  // Pop-up before a meeting or when a call starts
  prompt: () => ipcRenderer.invoke("jtba:prompt-ready"),
  onPrompt: (cb: (p: unknown) => void) => on("jtba:prompt", cb),
  promptAction: (action: "start" | "details" | "dismiss") => ipcRenderer.invoke("jtba:prompt-action", action),
});
