import { EditorSelection, EditorState, type Text } from "@codemirror/state";

/**
 * Triple-clicking a line, or double-clicking the empty space after its text,
 * makes CodeMirror select through the line break. That leaves the selection
 * ending at the start of the next line, which reads as the cursor jumping
 * down a row. A mouse selection that ends exactly at a line start is pulled
 * back to the end of the line before, so it stays on the line that was
 * clicked. Returns null when nothing changes.
 */
export function keepOnClickedLine(doc: Text, selection: EditorSelection): EditorSelection | null {
  let moved = false;
  const ranges = selection.ranges.map((range) => {
    if (range.empty || doc.lineAt(range.to).from !== range.to) return range;
    moved = true;
    const end = range.to - 1;
    return range.head === range.to
      ? EditorSelection.range(range.anchor, end)
      : EditorSelection.range(end, range.head);
  });
  return moved ? EditorSelection.create(ranges, selection.mainIndex) : null;
}

export const keepPointerSelectionOnLine = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || !tr.isUserEvent("select.pointer")) return tr;
  const trimmed = keepOnClickedLine(tr.newDoc, tr.newSelection);
  return trimmed ? [tr, { selection: trimmed, sequential: true }] : tr;
});
