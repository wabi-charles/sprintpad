/**
 * @vitest-environment jsdom
 */
import {
  cursorCharLeft,
  cursorCharRight,
  deleteCharForward,
  deleteGroupBackward,
} from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { deleteLineBreak } from "./commands";
import { keepCaretOffMarkers, markerAtomsField } from "./markers";

// jsdom does no layout. CodeMirror only needs these to exist when it measures.
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

/** CodeMirror's own commands, with the same marker wiring as editor.ts. */
function viewOf(marked: string): EditorView {
  const at = marked.indexOf("|");
  const view = new EditorView({
    doc: marked.replace("|", ""),
    selection: { anchor: at },
    extensions: [
      markerAtomsField,
      EditorView.atomicRanges.of((view) => view.state.field(markerAtomsField)),
      keepCaretOffMarkers,
    ],
  });
  views.push(view);
  return view;
}

function caret(view: EditorView): string {
  const head = view.state.selection.main.head;
  return `${view.state.doc.sliceString(0, head)}|${view.state.doc.sliceString(head)}`;
}

describe("the caret around hidden markers", () => {
  it("steps from the line above straight to the head of the text", () => {
    const view = viewOf("One|\n[x] Done");
    cursorCharRight(view);
    expect(caret(view)).toBe("One\n[x] |Done");
  });

  it("steps from the head of the text straight back to the line above", () => {
    const view = viewOf("One\n[x] |Done");
    cursorCharLeft(view);
    expect(caret(view)).toBe("One|\n[x] Done");
    const header = viewOf("Task\n# |TODAY");
    cursorCharLeft(header);
    expect(caret(header)).toBe("Task|\n# TODAY");
  });

  it("does not move into the marker at the top of the document", () => {
    const view = viewOf("# |TODAY");
    cursorCharLeft(view);
    expect(caret(view)).toBe("# |TODAY");
  });

  it("steps across the indentation of a nested completed task and back", () => {
    const view = viewOf("One\n | [x] Nested");
    cursorCharRight(view);
    expect(caret(view)).toBe("One\n  [x] |Nested");
    cursorCharLeft(view);
    expect(caret(view)).toBe("One\n | [x] Nested");
  });

  it("takes the whole marker with a forward delete from the line above", () => {
    // editor.ts binds Delete to this; CodeMirror's own takes only the line break.
    const view = viewOf("One|\n[x] Done");
    expect(deleteLineBreak(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("OneDone");
    const plain = viewOf("One|\nTwo");
    expect(deleteLineBreak(plain)).toBe(false);
    deleteCharForward(plain);
    expect(plain.state.doc.toString()).toBe("OneTwo");
  });

  it("stops a word delete at the head of the text", () => {
    // From there, editor.ts binds ⌥⌫ and ⌘⌫ to unwrap the marker instead.
    const view = viewOf("One\n[x] Done |thing");
    deleteGroupBackward(view);
    expect(view.state.doc.toString()).toBe("One\n[x] thing");
    expect(caret(view)).toBe("One\n[x] |thing");
  });

  it("deletes a marker whole, never in pieces, if a word delete crosses it", () => {
    const view = viewOf("One\n[x] |thing");
    deleteGroupBackward(view);
    expect(view.state.doc.toString()).toBe("One\nthing");
  });
});
