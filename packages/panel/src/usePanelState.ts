import { useCallback, useEffect, useState } from "react";
import type { PanelAction, PanelState } from "@just-the-ba/engine";

/**
 * The panel's only connection to the engine. In Electron this is the preload bridge over IPC;
 * in the demo it is the engine itself. A phone view would implement it over a socket.
 */
export interface PanelBridge {
  subscribe(fn: (s: PanelState) => void): () => void;
  send(a: PanelAction): void;
}

export function usePanelState(bridge: PanelBridge | undefined): [PanelState | undefined, (a: PanelAction) => void] {
  const [state, setState] = useState<PanelState>();
  useEffect(() => (bridge ? bridge.subscribe(setState) : undefined), [bridge]);
  const send = useCallback((a: PanelAction) => bridge?.send(a), [bridge]);
  return [state, send];
}
