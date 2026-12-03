import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Brief, PanelAction, PanelState } from "@just-the-ba/engine";
import { BriefView, Panel, usePanelState, type PanelBridge } from "@just-the-ba/panel";
import "@just-the-ba/panel/src/panel.css";
import "./window.css";

interface QuestionPrompterApi extends PanelBridge {
  onBrief(cb: (b: Brief) => void): () => void;
  endSession(): Promise<unknown>;
  copy(text: string): Promise<void>;
}

declare global {
  interface Window {
    questionPrompter: QuestionPrompterApi;
  }
}

const api = window.questionPrompter;

function PanelWindow() {
  const [state, send] = usePanelState(api);
  if (!state) return <p className="qp-empty">Waiting for the meeting…</p>;
  return (
    <>
      <div className="qp-drag" />
      <Panel state={state} onAction={send as (a: PanelAction) => void} localShortcuts={false} />
      <footer className="qp-footer">
        <button className="qp-link" onClick={() => void api.endSession()}>
          End and write brief
        </button>
      </footer>
    </>
  );
}

function BriefWindow() {
  const [brief, setBrief] = useState<Brief>();
  useEffect(() => api.onBrief(setBrief), []);
  if (!brief) return <p className="qp-empty">Writing the brief…</p>;
  return <BriefView markdown={brief.markdown} email={brief.followUpEmail} onCopy={(t) => void api.copy(t)} />;
}

function App() {
  return location.hash === "#brief" ? <BriefWindow /> : <PanelWindow />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

export type { PanelState };
