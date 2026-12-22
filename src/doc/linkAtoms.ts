import {
  RangeSet,
  RangeSetBuilder,
  RangeValue,
  StateField,
  findClusterBreak,
  type EditorState,
  type Text,
  type TransactionSpec,
} from "@codemirror/state";
import { parseLine } from "./grammar";
import { findLinks, type LinkMatch } from "./links";

/**
 * A link is drawn as its short form, but the whole address is still in the
 * text, and the caret could walk through it: → seemed to stop working for as
 * many presses as the address has letters, and anything typed along the way
 * landed inside it and broke the link. So the caret steps over a link in one
 * go, the way it does over a hidden marker (see markers.ts).
 *
 * Only motion is held to this. Typing is not moved out of a link, because a
 * link typed in front of a word starts out swallowing that word, and the
 * caret has to stay where the address is being written.
 */

/** The links drawn in a line: any that are not inside its hidden marker. */
export function drawnLinks(lineText: string): LinkMatch[] {
  const { markerTo } = parseLine(lineText);
  return findLinks(lineText).filter((link) => link.from >= markerTo);
}

class Atom extends RangeValue {}
const atom = new Atom();

export function linkAtoms(doc: Text): RangeSet<Atom> {
  const builder = new RangeSetBuilder<Atom>();
  let start = 0;
  for (const text of doc.iterLines()) {
    for (const link of drawnLinks(text)) builder.add(start + link.from, start + link.to, atom);
    start += text.length + 1;
  }
  return builder.finish();
}

export const linkAtomsField = StateField.define<RangeSet<Atom>>({
  create: (state) => linkAtoms(state.doc),
  update: (value, tr) => (tr.docChanged ? linkAtoms(tr.newDoc) : value),
});

/**
 * Backspace just after a link, or inside one that is still being typed.
 *
 * Deleting treats a link as one piece too, which is right when its end is cut
 * off: letters would go missing where nobody can see. But most links typed by
 * hand are drawn in full, and there a slip in the last letter must not cost
 * the whole address -- so those lose one character, like any other text.
 */
export function backspaceInLink(state: EditorState): TransactionSpec | null {
  const range = state.selection.main;
  if (state.selection.ranges.length > 1 || !range.empty) return null;

  const line = state.doc.lineAt(range.head);
  const offset = range.head - line.from;
  const link = drawnLinks(line.text).find((l) => offset > l.from && offset <= l.to);
  if (!link || (offset === link.to && link.label.endsWith("…"))) return null;

  const from = line.from + findClusterBreak(line.text, offset, false);
  return { changes: { from, to: range.head } };
}
