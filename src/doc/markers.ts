import {
  EditorSelection,
  EditorState,
  RangeSet,
  RangeSetBuilder,
  RangeValue,
  StateField,
  type Text,
} from "@codemirror/state";
import { parseLine } from "./grammar";

/**
 * The hidden markers (`[x] `, `# `, the old `[ ] `) are real characters that
 * are drawn as a checkbox or not at all. Every caret position from just before
 * a marker to just after it is painted in the same place, at the head of the
 * text, so a caret resting on any but the last of them is invisible trouble:
 * arrow keys seem dead, and text typed there lands inside the marker or comes
 * out backwards. This module keeps the caret off them.
 */

class Atom extends RangeValue {}
const atom = new Atom();

/** Where a line's hidden marker sits, as document positions, or null. */
function markerSpan(doc: Text, lineNumber: number): { from: number; to: number } | null {
  const line = doc.line(lineNumber);
  const parsed = parseLine(line.text);
  if (parsed.kind === "blank" || parsed.markerTo <= parsed.markerFrom) return null;
  return { from: line.from + parsed.markerFrom, to: line.from + parsed.markerTo };
}

/**
 * The markers, as spans CodeMirror's cursor motion, clicks and deletes treat
 * as one unbreakable piece. They cover the marker alone: reaching back to the
 * line break before it would also stretch a triple-click on a completed task
 * up into the line above.
 */
export function markerAtoms(doc: Text): RangeSet<Atom> {
  const builder = new RangeSetBuilder<Atom>();
  for (let n = 1; n <= doc.lines; n++) {
    const span = markerSpan(doc, n);
    if (span) builder.add(span.from, span.to, atom);
  }
  return builder.finish();
}

export const markerAtomsField = StateField.define<RangeSet<Atom>>({
  create: (state) => markerAtoms(state.doc),
  update: (value, tr) => (tr.docChanged ? markerAtoms(tr.newDoc) : value),
});

/**
 * Moves any bare caret that sits before or inside a hidden marker to a place
 * it can be seen. Returns null when nothing moves.
 *
 * Normally that is the head of the text, where such a caret is drawn anyway.
 * But a caret that came from the head of the text was moving left, and
 * sending it back would leave ← stuck: it goes on to the position before the
 * marker instead -- the end of the line above, or the indentation. `previous`
 * is the selection a keyboard move started from; clicks pass none, so a click
 * in the margin never throws the caret onto another line. Selections are left
 * alone: they show what they cover.
 */
export function caretOffMarkers(
  doc: Text,
  selection: EditorSelection,
  previous?: EditorSelection,
): EditorSelection | null {
  let moved = false;
  const ranges = selection.ranges.map((range, index) => {
    if (!range.empty) return range;
    const span = markerSpan(doc, doc.lineAt(range.head).number);
    if (!span || range.head < span.from || range.head >= span.to) return range;
    const from = previous?.ranges.length === selection.ranges.length ? previous.ranges[index] : undefined;
    const leftward = from !== undefined && from.head === span.to && span.from > 0;
    moved = true;
    return EditorSelection.cursor(leftward ? span.from - 1 : span.to);
  });
  return moved ? EditorSelection.create(ranges, selection.mainIndex) : null;
}

export const keepCaretOffMarkers = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection && !tr.docChanged) return tr;
  const byKey = !tr.docChanged && !tr.isUserEvent("select.pointer");
  const previous = byKey ? tr.startState.selection : undefined;
  const snapped = caretOffMarkers(tr.newDoc, tr.newSelection, previous);
  return snapped ? [tr, { selection: snapped, sequential: true }] : tr;
});
