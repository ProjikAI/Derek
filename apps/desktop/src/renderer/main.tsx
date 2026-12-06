import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Brief, PanelAction } from "@just-the-ba/engine";
import { BriefView, Panel, usePanelState } from "@just-the-ba/panel";
import "@just-the-ba/panel/styles.css";
import "./app.css";
import { api } from "./api.js";
import { startCapture } from "./capture.js";
import { Control } from "./Control.js";
import { PromptWindow } from "./Prompt.js";
import { hotkeyLabel } from "./platform.js";

function PanelWindow() {
  const [state, send] = usePanelState(api());
  const [hotkeys, setHotkeys] = useState<Record<string, string>>();
  useEffect(() => {
    void api()
      .getSettings()
      .then((s) => setHotkeys(Object.fromEntries(Object.entries(s.hotkeys).map(([k, v]) => [k, hotkeyLabel(v ?? "")]))));
  }, []);
  if (!state) return <p className="qp-empty pad">Listening…</p>;
  return (
    <>
      <div className="drag" title="Drag to move" />
      <Panel state={state} onAction={send as (a: PanelAction) => void} hotkeys={hotkeys} localShortcuts={false} />
    </>
  );
}

function BriefWindow() {
  const [brief, setBrief] = useState<Brief>();
  useEffect(() => api().onBrief(setBrief), []);
  if (!brief) return <p className="qp-empty pad">Writing the brief…</p>;
  return (
    <div className="brief-wrap">
      <BriefView markdown={brief.markdown} email={brief.followUpEmail} onCopy={(t) => void api().copy(t)} />
    </div>
  );
}

const view = location.hash.slice(1) || "control";
document.documentElement.dataset.view = view;

if (view === "capture") {
  void startCapture();
} else {
  const App = view === "panel" ? PanelWindow : view === "brief" ? BriefWindow : view === "prompt" ? PromptWindow : Control;
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
