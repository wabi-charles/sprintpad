/**
 * @vitest-environment jsdom
 */
import { redo, undo } from "@codemirror/commands";
import { beforeAll, describe, expect, it } from "vitest";
import { createEditor, firstOpenTaskEnd } from "./editor";

// jsdom does no layout. CodeMirror only needs these to exist when it measures.
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

describe("where the caret starts", () => {
  it("lands at the end of the first open task, not on the header above it", () => {
    const doc = "# TODAY\nYour first task\nAnother";
    expect(doc.slice(0, firstOpenTaskEnd(doc))).toBe("# TODAY\nYour first task");
  });

  it("skips tasks that are already done", () => {
    const doc = "# TODAY\n[x] Done already\nStill open";
    expect(doc.slice(0, firstOpenTaskEnd(doc)).endsWith("Still open")).toBe(true);
  });

  it("skips blank lines", () => {
    const doc = "# TODAY\n\n\nFirst real task";
    expect(doc.slice(0, firstOpenTaskEnd(doc)).endsWith("First real task")).toBe(true);
  });

  it("falls back to the top when there is nothing to start on", () => {
    expect(firstOpenTaskEnd("# TODAY\n[x] All done")).toBe(0);
    expect(firstOpenTaskEnd("")).toBe(0);
  });
});

describe("a document arriving from another device", () => {
  const DOC = ["# TODAY", "Your first task", "Second task", "", "# BACKLOG", "Something that can wait"].join("\n");

  function editorOn(doc: string) {
    return createEditor({
      parent: document.createElement("div"),
      doc,
      onDocChange: () => {},
      onStartFocus: () => {},
      onCommandPalette: () => {},
      focusSnapshot: () => null,
    });
  }

  /** The line the caret is on, and how far into it. */
  function caret(editor: ReturnType<typeof editorOn>): { line: string; column: number } {
    const { state } = editor.view;
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
    return { line: line.text, column: head - line.from };
  }

  function putCaret(editor: ReturnType<typeof editorOn>, lineText: string, column: number): void {
    const doc = editor.getDoc();
    const at = doc.split("\n").indexOf(lineText);
    const from = doc.split("\n").slice(0, at).reduce((sum, l) => sum + l.length + 1, 0);
    editor.view.dispatch({ selection: { anchor: from + column } });
  }

  it("keeps the caret in its task when a task is added above it", () => {
    const editor = editorOn(DOC);
    putCaret(editor, "Second task", 3);
    editor.setDoc(DOC.replace("Your first task", "Added on the phone\nYour first task"), {
      keepCursor: true,
    });
    expect(caret(editor)).toEqual({ line: "Second task", column: 3 });
  });

  it("keeps a caret at the end of a task there when a task is added right after it", () => {
    const editor = editorOn(DOC);
    putCaret(editor, "Your first task", "Your first task".length);
    editor.setDoc(DOC.replace("Your first task", "Your first task\nAdded on the phone"), {
      keepCursor: true,
    });
    expect(caret(editor)).toEqual({ line: "Your first task", column: "Your first task".length });
  });

  it("keeps a caret at the very start on its line when a task is added at the top", () => {
    const editor = editorOn(DOC);
    // The head of the text: the caret is kept off the hidden `# ` before it.
    putCaret(editor, "# TODAY", 0);
    editor.setDoc(`# INBOX\n${DOC}`, { keepCursor: true });
    expect(caret(editor)).toEqual({ line: "# TODAY", column: 2 });
  });

  it("keeps the caret in its task when a task above is removed", () => {
    const editor = editorOn(DOC);
    putCaret(editor, "Something that can wait", 9);
    editor.setDoc(DOC.replace("Your first task\n", ""), { keepCursor: true });
    expect(caret(editor)).toEqual({ line: "Something that can wait", column: 9 });
  });

  it("leaves a caret between two edits where it was", () => {
    const editor = editorOn(DOC);
    putCaret(editor, "Second task", "Second task".length);
    editor.setDoc(
      DOC.replace("Your first task", "Your first task, renamed").replace("Something", "Anything"),
      { keepCursor: true },
    );
    expect(caret(editor)).toEqual({ line: "Second task", column: "Second task".length });
  });

  it("keeps a caret at the end of a task that was rewritten there", () => {
    const editor = editorOn(DOC);
    putCaret(editor, "Second task", "Second task".length);
    editor.setDoc(DOC.replace("Second task", "Phone renamed this"), { keepCursor: true });
    expect(caret(editor)).toEqual({ line: "Phone renamed this", column: "Phone renamed this".length });
  });

  it("still sends the caret to the top for a version the user asked to restore", () => {
    const editor = editorOn(DOC);
    putCaret(editor, "Second task", 3);
    editor.setDoc(DOC.replace("Second", "2nd"));
    expect(caret(editor)).toEqual({ line: "# TODAY", column: 2 });
    expect(editor.getDoc()).toBe(DOC.replace("Second", "2nd"));
  });

  it("leaves undo to what was typed here", () => {
    const editor = editorOn(DOC);
    const type = (text: string) =>
      editor.view.dispatch(editor.view.state.replaceSelection(text), { userEvent: "input.type" });
    putCaret(editor, "Second task", "Second task".length);
    type(" typed here");
    editor.setDoc(editor.getDoc().replace("Your first task", "Added on the phone\nYour first task"), {
      keepCursor: true,
    });

    // ⌘Z takes back the typing, and the phone's task stays.
    undo(editor.view);
    expect(editor.getDoc()).toBe(DOC.replace("Your first task", "Added on the phone\nYour first task"));
    // There is nothing older to undo, so a second one changes nothing.
    undo(editor.view);
    expect(editor.getDoc()).toContain("Added on the phone");
    redo(editor.view);
    expect(editor.getDoc()).toContain("Second task typed here");
    expect(editor.getDoc()).toContain("Added on the phone");
  });

  it("still lets a restored version be undone", () => {
    const editor = editorOn(DOC);
    editor.setDoc("An older list");
    undo(editor.view);
    expect(editor.getDoc()).toBe(DOC);
  });
});
