/**
 * @vitest-environment jsdom
 */
import { cursorCharLeft, cursorCharRight } from "@codemirror/commands";
import { runScopeHandlers } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createEditor, type Editor } from "./editor";

// jsdom does no layout. CodeMirror only needs these to exist when it measures.
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.view.destroy();
});

/** The real editor, with the caret at `|`. */
function editorAt(marked: string): Editor {
  const editor = createEditor({
    parent: document.createElement("div"),
    doc: marked.replace("|", ""),
    onDocChange: () => {},
    onStartFocus: () => {},
    onCommandPalette: () => {},
    focusSnapshot: () => null,
  });
  editor.view.dispatch({ selection: { anchor: marked.indexOf("|") } });
  editors.push(editor);
  return editor;
}

function shown({ view }: Editor): string {
  const { head } = view.state.selection.main;
  return `${view.state.doc.sliceString(0, head)}|${view.state.doc.sliceString(head)}`;
}

const press = ({ view }: Editor, key: string) =>
  runScopeHandlers(view, new KeyboardEvent("keydown", { key }), "editor");

const LONG = "https://www.notion.so/a/very/long/page/that/is/cut/off/at/the/end";
const SHORT = "https://example.com/path";

describe("the caret around a shortened link", () => {
  it("steps over the whole address, in both directions", () => {
    const editor = editorAt(`Read |${LONG} today`);
    cursorCharRight(editor.view);
    expect(shown(editor)).toBe(`Read ${LONG}| today`);
    cursorCharLeft(editor.view);
    expect(shown(editor)).toBe(`Read |${LONG} today`);
  });

  it("does so on a completed task and beside another link", () => {
    const editor = editorAt(`[x] |${SHORT} ${LONG}`);
    cursorCharRight(editor.view);
    expect(shown(editor)).toBe(`[x] ${SHORT}| ${LONG}`);
    cursorCharRight(editor.view);
    cursorCharRight(editor.view);
    expect(shown(editor)).toBe(`[x] ${SHORT} ${LONG}|`);
  });

  it("knows a link as soon as it is typed, and forgets it when it stops being one", () => {
    const editor = editorAt("Read |");
    editor.view.dispatch(editor.view.state.replaceSelection(SHORT));
    cursorCharLeft(editor.view);
    expect(shown(editor)).toBe(`Read |${SHORT}`);
    editor.view.dispatch({ changes: { from: 5, to: 13 } });
    cursorCharRight(editor.view);
    expect(shown(editor)).toBe("Read e|xample.com/path");
  });

  it("leaves the caret where it is while a link is typed in front of a word", () => {
    const editor = editorAt("https:/|Buy milk");
    editor.view.dispatch(editor.view.state.replaceSelection("/"), { userEvent: "input.type" });
    editor.view.dispatch(editor.view.state.replaceSelection("e.com "), { userEvent: "input.type" });
    expect(shown(editor)).toBe("https://e.com |Buy milk");
  });
});

describe("Backspace after a link", () => {
  it("takes one letter while the end of the address is on screen", () => {
    const editor = editorAt(`Read ${SHORT}|`);
    press(editor, "Backspace");
    expect(shown(editor)).toBe("Read https://example.com/pat|");
  });

  it("takes the whole link when its end is cut off", () => {
    const editor = editorAt(`Read ${LONG}| today`);
    press(editor, "Backspace");
    expect(shown(editor)).toBe("Read | today");
  });

  it("is ordinary Backspace everywhere else", () => {
    const editor = editorAt(`Read ${SHORT} |now`);
    press(editor, "Backspace");
    expect(shown(editor)).toBe(`Read ${SHORT}|now`);
  });
});
