import { EditorSelection, EditorState, Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { keepOnClickedLine, keepPointerSelectionOnLine } from "./pointerSelection";

const doc = Text.of(["# TODAY", "Highrise - weekly deck", "MGA - send SOW"]);
const highrise = doc.line(2);
const mga = doc.line(3);

function trimmed(anchor: number, head: number): [number, number] | null {
  const next = keepOnClickedLine(doc, EditorSelection.single(anchor, head));
  return next && [next.main.anchor, next.main.head];
}

describe("keepOnClickedLine", () => {
  it("keeps a triple-clicked line from running onto the next one", () => {
    expect(trimmed(highrise.from, mga.from)).toEqual([highrise.from, highrise.to]);
  });

  it("turns a double-click after the text into a caret at the end of that line", () => {
    expect(trimmed(highrise.to, mga.from)).toEqual([highrise.to, highrise.to]);
  });

  it("keeps the direction of a selection dragged upwards", () => {
    expect(trimmed(mga.from, highrise.from + 3)).toEqual([highrise.to, highrise.from + 3]);
  });

  it("leaves selections that end inside a line alone", () => {
    expect(trimmed(highrise.from, highrise.to)).toBeNull();
    expect(trimmed(highrise.from + 3, mga.from + 2)).toBeNull();
    expect(trimmed(mga.from, mga.from)).toBeNull();
  });

  it("applies to mouse selections only", () => {
    const state = EditorState.create({ doc, extensions: [keepPointerSelectionOnLine] });
    const byMouse = state.update({ selection: { anchor: highrise.from, head: mga.from }, userEvent: "select.pointer" });
    expect(byMouse.state.selection.main.head).toBe(highrise.to);
    // Shift+Down from the head of a line is a deliberate whole-line selection.
    const byKey = state.update({ selection: { anchor: highrise.from, head: mga.from }, userEvent: "select" });
    expect(byKey.state.selection.main.head).toBe(mga.from);
  });
});
