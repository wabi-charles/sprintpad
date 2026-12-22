import { EditorSelection, EditorState, Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { caretOffMarkers, keepCaretOffMarkers, markerAtoms } from "./markers";

function spans(doc: string): [number, number][] {
  const out: [number, number][] = [];
  markerAtoms(Text.of(doc.split("\n"))).between(0, doc.length, (from, to) => {
    out.push([from, to]);
  });
  return out;
}

function snap(marked: string): string | null {
  const at = marked.indexOf("|");
  const doc = Text.of(marked.replace("|", "").split("\n"));
  const moved = caretOffMarkers(doc, EditorSelection.single(at));
  return moved && doc.sliceString(moved.main.head);
}

describe("markerAtoms", () => {
  it("spans each hidden marker and nothing else", () => {
    const doc = "# TODAY\nOne\n[x] Done\n  [x] Nested";
    expect(spans(doc).map(([from, to]) => doc.slice(from, to))).toEqual(["# ", "[x] ", "[x] "]);
    expect(spans("# TODAY\nTask")).toEqual([[0, 2]]);
  });

  it("leaves bare tasks and blank lines alone", () => {
    expect(spans("One\nTwo\n\n  Three")).toEqual([]);
  });
});

describe("caretOffMarkers", () => {
  it("moves a caret before or inside a marker to the head of the text", () => {
    expect(snap("One\n|[x] Done")).toBe("Done");
    expect(snap("One\n[x|] Done")).toBe("Done");
    expect(snap("One\n[x]| Done")).toBe("Done");
    expect(snap("|# TODAY")).toBe("TODAY");
    expect(snap("One\n  |[x] Nested")).toBe("Nested");
  });

  it("leaves carets that are already somewhere visible", () => {
    expect(snap("One\n[x] |Done")).toBeNull();
    expect(snap("One|\n[x] Done")).toBeNull();
    expect(snap("One\n  |Nested")).toBeNull();
    expect(snap("One\n |  [x] Nested")).toBeNull();
  });

  it("lets ← from the head of the text carry on past the marker", () => {
    const doc = Text.of(["One", "[x] Done", "  [x] Nested"]);
    const from = (pos: number) => EditorSelection.single(pos);
    // From the head of "Done" (8) CodeMirror lands on the marker's edge (4).
    expect(caretOffMarkers(doc, from(4), from(8))?.main.head).toBe(3);
    // On a nested line it carries on into the indentation.
    expect(caretOffMarkers(doc, from(15), from(19))?.main.head).toBe(14);
    // Arriving from anywhere else, it goes to the head of the text.
    expect(caretOffMarkers(doc, from(4), from(1))?.main.head).toBe(8);
    expect(caretOffMarkers(doc, from(4), from(10))?.main.head).toBe(8);
  });

  it("stays put at the top of the document, where there is nowhere left to go", () => {
    const doc = Text.of(["# TODAY"]);
    expect(caretOffMarkers(doc, EditorSelection.single(0), EditorSelection.single(2))?.main.head).toBe(2);
  });

  it("leaves selections alone", () => {
    const doc = Text.of(["One", "[x] Done"]);
    expect(caretOffMarkers(doc, EditorSelection.single(4, 8))).toBeNull();
  });

  it("never sends a click onto another line", () => {
    const state = EditorState.create({
      doc: "One\n[x] Done",
      selection: { anchor: 8 },
      extensions: [keepCaretOffMarkers],
    });
    const clicked = state.update({ selection: { anchor: 4 }, userEvent: "select.pointer" }).state;
    expect(clicked.selection.main.head).toBe(8);
    const stepped = state.update({ selection: { anchor: 4 }, userEvent: "select" }).state;
    expect(stepped.selection.main.head).toBe(3);
  });

  it("applies to every transaction through the filter", () => {
    const state = EditorState.create({ doc: "# TODAY\nTask", extensions: [keepCaretOffMarkers] });
    expect(state.update({ selection: { anchor: 0 } }).state.selection.main.head).toBe(2);
    // An edit that leaves the caret in front of a new marker moves it too.
    const typed = EditorState.create({ doc: "Task", extensions: [keepCaretOffMarkers] }).update({
      changes: { from: 0, insert: "[x] " },
      selection: { anchor: 0 },
    }).state;
    expect(typed.selection.main.head).toBe(4);
  });
});
