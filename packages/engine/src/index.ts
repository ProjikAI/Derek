/**
 * @just-the-ba/engine - the question engine for the Live Meeting Question Prompter.
 *
 * Browser- and Node-safe: no Electron, React, filesystem or SDK imports in this entry.
 * Cloud and local model adapters (Anthropic, OpenAI-compatible) live in `@just-the-ba/engine/anthropic`; Node stores and the replay
 * harness live in `@just-the-ba/engine/node`.
 */
export * from "./types.js";
export * from "./templates.js";
export * from "./map.js";
export * from "./clock.js";
export * from "./turns.js";
export * from "./models.js";
export * from "./heuristic.js";
export * from "./style.js";
export * from "./gate.js";
export * from "./store.js";
export * from "./brief.js";
export * from "./engine.js";
export * from "./providers.js";
export * from "./adapter/openwhispr.js";
export { overlap, jaccard, contentWords, median } from "./text.js";
export * from "./replay/parse.js";
export * from "./replay/runner.js";
