import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { ManualClock, QuestionEngine, getTemplate, newSession, type PanelState } from "@just-the-ba/engine";
import { Panel, renderMarkdown } from "../src/index.js";

afterEach(cleanup);

function baseState(): PanelState {
  const clock = new ManualClock(0);
  const engine = new QuestionEngine({ session: newSession({ title: "Acme scoping", startedAt: 0, scheduledEnd: 60 * 60_000 }, 0), template: getTemplate("technical"), clock });
  return engine.getState();
}

describe("Panel", () => {
  it("shows the question large with its quote, and sends hotkey actions", () => {
    const onAction = vi.fn();
    const state: PanelState = {
      ...baseState(),
      current: { id: "s1", text: "Who signs this off besides you?", quote: "my GM would need to approve", type: "decision_maker", dimensionId: "people", dimensionName: "People", origin: "auto" },
      queue: [{ id: "s2", text: "Is that date fixed by something external?", quote: "", type: "evidence", dimensionId: "constraints", dimensionName: "Constraints", origin: "auto" }],
    };
    render(<Panel state={state} onAction={onAction} />);
    expect(screen.getByText("Who signs this off besides you?").className).toBe("qp-q");
    expect(screen.getByText("“my GM would need to approve”")).toBeTruthy();
    expect(screen.getByText("Is that date fixed by something external?")).toBeTruthy();
    fireEvent.click(screen.getByText("Dismiss"));
    fireEvent.click(screen.getByText("Pin"));
    fireEvent.click(screen.getByText("Dig deeper"));
    fireEvent.keyDown(window, { key: "n" });
    fireEvent.keyDown(window, { key: " " });
    expect(onAction.mock.calls.map((c) => c[0].type)).toEqual(["dismiss", "pin", "dig_deeper", "next", "pause"]);
  });

  it("shows coverage chips for every dimension and always shows whether it is listening", () => {
    render(<Panel state={{ ...baseState(), paused: true, listening: false }} onAction={() => {}} />);
    expect(screen.getAllByRole("listitem").filter((li) => li.className.includes("qp-chip"))).toHaveLength(10);
    expect(screen.getByText("Paused")).toBeTruthy();
    expect(screen.getByText("Resume")).toBeTruthy();
  });

  it("switches to 'before you leave' in the last minutes", () => {
    const s = baseState();
    render(
      <Panel
        state={{ ...s, mode: "before_you_leave", beforeYouLeave: [{ id: "g", text: "Is a budget set aside, or do we shape one?", quote: "Commercials: untouched", type: "clarify", dimensionId: "commercials", dimensionName: "Commercials", origin: "before_you_leave" }] }}
        onAction={() => {}}
      />,
    );
    expect(screen.getByText(/Before you leave/)).toBeTruthy();
    expect(screen.queryByText("Ask next")).toBeNull();
  });

  it("offers the one-tap voice picker in person", () => {
    const onAction = vi.fn();
    render(<Panel state={{ ...baseState(), meetingMode: "in_person", speakerTags: ["speaker_0", "speaker_1"] }} onAction={onAction} />);
    fireEvent.click(screen.getByText("Speaker 1"));
    expect(onAction).toHaveBeenCalledWith({ type: "set_my_tag", tag: "speaker_1" });
  });
});

describe("renderMarkdown", () => {
  it("escapes transcript HTML but keeps line anchors and links", () => {
    const html = renderMarkdown('- Fact ([L3](#L3))\n<a id="L3"></a>**L3** <script>alert(1)</script>');
    expect(html).toContain('<a href="#L3">L3</a>');
    expect(html).toContain('<a id="L3"></a>');
    expect(html).not.toContain("<script>");
  });
});
