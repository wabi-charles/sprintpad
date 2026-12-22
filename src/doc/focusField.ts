import { StateEffect, StateField, type EditorState, type Line, type Transaction } from "@codemirror/state";
import { parseLine } from "./grammar";

/**
 * A running focus session has to stay attached to its tasks while the list is
 * rewritten and reordered underneath it. Rather than inventing task ids, we
 * lean on CodeMirror: positions mapped through every transaction.
 *
 * Each anchor sits one character into a task's text: past the marker span, so
 * completing or re-indenting the task leaves it alone, but strictly inside the
 * line, so anything that deletes the line -- including CodeMirror rewriting it
 * to move a neighbour past -- is seen to delete the anchor, instead of silently
 * sliding it onto whichever task takes its place.
 *
 * An edit that stays inside the line is not a deletion, even when it covers
 * the anchor. Selecting the first word of the task and typing another is a
 * rename, and used to end the session.
 */

export const setFocusAnchors = StateEffect.define<number[]>();

export const focusAnchorsField = StateField.define<number[]>({
  create: () => [],

  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setFocusAnchors)) return effect.value;
    }
    if (value.length === 0 || !tr.docChanged) return value;

    const mapped: number[] = [];
    let changed = false;
    for (const pos of value) {
      const next = carryAnchor(tr, pos);
      if (next === null) {
        changed = true;
        continue;
      }
      if (next !== pos) changed = true;
      mapped.push(next);
    }
    return changed ? mapped : value;
  },
});

/**
 * Where an anchor belongs after an edit, or null when its line was deleted.
 *
 * What is followed is the line, not the character the anchor sat on, and the
 * anchor is put back one character into it each time. Left where the edit
 * happened to push it, it could end up at the end of a freshly typed name, and
 * the next Enter would carry it down onto the new line.
 */
function carryAnchor(tr: Transaction, pos: number): number | null {
  const line = tr.startState.doc.lineAt(pos);
  const parsed = parseLine(line.text);
  const blank = parsed.kind === "blank";

  let deleted = false;
  tr.changes.iterChangedRanges((from, to) => {
    const insideLine = from >= line.from && to <= line.to;
    if (from === to || insideLine) return;
    // A blank line has no text to delete, so losing either of its line breaks
    // is losing it: what is left belongs to the line it was joined to.
    if (blank ? from <= line.to && to >= line.from : from < pos && to > pos) deleted = true;
  });
  if (deleted) return null;

  // Text pushed down by an Enter in front of it takes the anchor along; an
  // Enter on a blank line opens another line and leaves this one here.
  const next = blank
    ? tr.changes.mapPos(line.to, -1)
    : tr.changes.mapPos(line.from + parsed.markerTo, 1);
  return anchorForLine(tr.newDoc.lineAt(next));
}

/** The anchor position for a task line: one character into its text. */
export function anchorForLine(line: Line): number {
  const parsed = parseLine(line.text);
  if (parsed.kind === "blank") return line.to;
  return line.from + parsed.markerTo + (parsed.text.length > 0 ? 1 : 0);
}

/** The anchored lines that are still tasks, in document order. */
export function anchoredLines(state: EditorState): Line[] {
  const anchors = state.field(focusAnchorsField, false) ?? [];
  const lines: Line[] = [];
  const seen = new Set<number>();

  for (const anchor of anchors) {
    if (anchor > state.doc.length) continue;
    const line = state.doc.lineAt(anchor);
    if (seen.has(line.from)) continue;
    if (parseLine(line.text).kind !== "task") continue;
    seen.add(line.from);
    lines.push(line);
  }

  return lines.sort((a, b) => a.from - b.from);
}

/**
 * Whether a focused task is blank only because it is being retyped: its line
 * has been emptied and the caret is still on it. The task is not gone yet, so
 * a session should not end over it.
 */
export function rewritingFocused(state: EditorState): boolean {
  const { head } = state.selection.main;
  return (state.field(focusAnchorsField, false) ?? []).some((anchor) => {
    if (anchor > state.doc.length) return false;
    const line = state.doc.lineAt(anchor);
    return line.text.trim() === "" && head >= line.from && head <= line.to;
  });
}

function findTask(state: EditorState, text: string, taken: Set<number>): Line | null {
  const wanted = text.trim();
  if (wanted === "") return null;

  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    if (taken.has(line.from)) continue;
    const parsed = parseLine(line.text);
    if (parsed.kind === "task" && parsed.text.trim() === wanted) return line;
  }
  return null;
}

/**
 * Where the focused tasks live now. Falls back to the titles captured at
 * session start. The fallback is not an edge case: moving a *neighbouring*
 * line past a focused one makes CodeMirror delete and reinsert its text, which
 * legitimately drops the anchor. Losing any anchor re-derives the whole group,
 * which keeps titles and lines from drifting out of correspondence.
 *
 * A task being retyped is blank for a moment, and its old title is no guide to
 * it then: that would find some other task of the same name, or nothing. The
 * anchors stand until the caret leaves the line -- by which time an empty line
 * means the text was cut, and the title is how to find where it was pasted.
 */
export function resolveFocusedLines(state: EditorState, titles: readonly string[]): Line[] {
  const anchored = anchoredLines(state);
  if (anchored.length === titles.length || rewritingFocused(state)) return anchored;

  const lines: Line[] = [];
  const taken = new Set<number>();
  for (const title of titles) {
    const line = findTask(state, title, taken);
    if (!line) continue;
    taken.add(line.from);
    lines.push(line);
  }
  return lines.sort((a, b) => a.from - b.from);
}

/**
 * The anchors to re-attach after the fallback recovered the group, or null
 * when nothing needs to change. Callers dispatch this so that once focus is
 * found again by title, subsequent edits are tracked by position as usual.
 */
export function reanchorTo(state: EditorState, titles: readonly string[]): number[] | null {
  if (anchoredLines(state).length === titles.length || rewritingFocused(state)) return null;
  const lines = resolveFocusedLines(state, titles);
  if (lines.length === 0) return null;
  return lines.map(anchorForLine);
}
