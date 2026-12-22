/**
 * Following lines from one version of a document into the next.
 *
 * Two things need this. The three-way merge has to know which lines each
 * device kept, and the phone has to know where a task went after an edit --
 * the editor gets that for free from CodeMirror, which maps positions through
 * every change, but the phone replaces the document as a string and gets
 * nothing. Without it, adding a task above the one being focused on left the
 * session pointing at whatever slid into its place, and Done ticked that.
 *
 * The editor's mapping is only as good as the change it is given, though, so
 * a document arriving from another device is handed to it as just the lines
 * that differ (`changedSpans`) rather than as a whole new text.
 */

/**
 * Which lines of `a` survive into `b`, as a map of index to index.
 *
 * The common head and tail are matched first and only the middle goes through
 * the quadratic table. That is what every practical diff does, and it is what
 * makes this cheap enough to run on every keystroke: typing changes one line,
 * so the middle is one line long.
 */
export function survivingLines(a: readonly string[], b: readonly string[]): Map<number, number> {
  const matched = new Map<number, number>();

  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) {
    matched.set(head, head);
    head++;
  }

  let tailA = a.length;
  let tailB = b.length;
  while (tailA > head && tailB > head && a[tailA - 1] === b[tailB - 1]) {
    tailA--;
    tailB--;
  }

  const rows = tailA - head;
  const cols = tailB - head;
  if (rows > 0 && cols > 0) {
    const width = cols + 1;
    const table = new Int32Array((rows + 1) * width);
    const at = (i: number, j: number): number => table[i * width + j] ?? 0;
    for (let i = rows - 1; i >= 0; i--) {
      for (let j = cols - 1; j >= 0; j--) {
        table[i * width + j] =
          a[head + i] === b[head + j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
      }
    }

    let i = 0;
    let j = 0;
    while (i < rows && j < cols) {
      if (a[head + i] === b[head + j]) {
        matched.set(head + i, head + j);
        i++;
        j++;
      } else if (at(i + 1, j) >= at(i, j + 1)) i++;
      else j++;
    }
  }

  for (let k = 0; tailA + k < a.length; k++) matched.set(tailA + k, tailB + k);
  return matched;
}

function lineStarts(lines: readonly string[]): number[] {
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  return starts;
}

/** The line holding a character offset, and how far into it the offset is. */
function locate(starts: readonly number[], lines: readonly string[], position: number) {
  let index = 0;
  while (index + 1 < starts.length && starts[index + 1]! <= position) index++;
  return { index, column: Math.min(position - starts[index]!, lines[index]!.length) };
}

/**
 * Where each position in `before` lands in `after`, or null where its line is
 * gone.
 *
 * In order of how sure the answer is:
 *
 * - A line the diff kept is followed wherever it went.
 * - A line the diff did not keep may simply have been dragged: a move is a
 *   delete and an insert as far as a diff can tell. If exactly one line that
 *   appeared in `after` has exactly its text, that is where it went.
 * - A line edited in place -- renamed, ticked, indented -- has no exact match
 *   anywhere, so it is placed by its neighbours: if the stretch between the
 *   surviving lines either side is as long before as after, the edit replaced
 *   like with like and the position keeps its place in it.
 *
 * Anything else is null. Lines were added or removed around it and there is no
 * honest answer, so the caller falls back to finding the task by name.
 */
export function mapPositions(
  before: string,
  after: string,
  positions: readonly number[],
): (number | null)[] {
  if (before === after) return [...positions];

  const a = before.split("\n");
  const b = after.split("\n");
  const kept = survivingLines(a, b);
  const startsA = lineStarts(a);
  const startsB = lineStarts(b);

  const place = (index: number, column: number): number =>
    startsB[index]! + Math.min(column, b[index]!.length);

  const keptInB = new Set(kept.values());
  const appeared = b.map((_, j) => j).filter((j) => !keptInB.has(j));

  return positions.map((position) => {
    const { index, column } = locate(startsA, a, position);

    const direct = kept.get(index);
    if (direct !== undefined) return place(direct, column);

    const moved = appeared.filter((j) => b[j] === a[index]);
    if (moved.length === 1) return place(moved[0]!, column);

    // The surviving neighbours either side bound the stretch that changed.
    let above = index - 1;
    while (above >= 0 && !kept.has(above)) above--;
    let below = index + 1;
    while (below < a.length && !kept.has(below)) below++;

    const fromB = above >= 0 ? kept.get(above)! + 1 : 0;
    const toB = below < a.length ? kept.get(below)! : b.length;
    const fromA = above + 1;

    if (below - fromA !== toB - fromB) return null;
    return place(fromB + (index - fromA), column);
  });
}

/** One replacement in a document, as CodeMirror takes it. */
export interface Span {
  from: number;
  to: number;
  insert: string;
  /**
   * Which way a position sitting exactly at `from` should go: -1 stays before
   * the inserted text, 1 moves past it. See `changedSpans`.
   */
  assoc: -1 | 1;
}

/**
 * Past this many cells the line table costs more than it is worth, and the
 * whole middle is rewritten as one block instead: still correct, just less
 * careful with a caret inside it. A document has to be thousands of lines
 * long, edited at both ends at once, to get here.
 */
const MAX_TABLE = 4_000_000;

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/**
 * The replacements that turn `before` into `after`, in document order and
 * with positions in `before`; none when they are already the same.
 *
 * The editor needs this to take a document from another device without
 * moving the caret to a different task. Swapping in the whole text kept the
 * caret's character offset, so a line added above sent typing into whatever
 * had slid under it. Rewriting only what changed lets CodeMirror carry the
 * caret, the selection and the focus anchors across the edit.
 *
 * Whole lines are matched first, and each block of lines that differs is its
 * own replacement, so a caret between two edits is left alone rather than
 * swept into one span covering both. Characters are compared only inside a
 * block whose lines were rewritten. A character-level diff alone gets line
 * boundaries wrong: a task "Pressing on" added above "Press ⌘/" shares the
 * characters "Press", so it would land inside the line the caret was on.
 *
 * Lines that were purely added hang off the end of the line above them, so a
 * caret at the end of that line stays where it is. Only at the very top is
 * there no line above, and there the insertion pushes the first line down: a
 * caret at offset zero belongs to that line, so `assoc` says to follow it.
 */
export function changedSpans(before: string, after: string): Span[] {
  if (before === after) return [];

  const a = before.split("\n");
  const b = after.split("\n");
  const starts = lineStarts(a);
  const endOf = (index: number): number => starts[index]! + a[index]!.length;

  const kept = matchedLines(a, b);
  const spans: Span[] = [];

  // Walk the matched pairs, with a sentinel past the end of both documents.
  let lastA = -1;
  let lastB = -1;
  for (const [i, j] of [...kept, [a.length, b.length] as const]) {
    const span = block(lastA, i, b.slice(lastB + 1, j));
    if (span) spans.push(span);
    lastA = i;
    lastB = j;
  }
  return spans;

  /** The replacement for the lines strictly between `above` and `below` in `a`. */
  function block(above: number, below: number, added: string[]): Span | null {
    const firstGone = above + 1;
    const lastGone = below - 1;

    if (firstGone > lastGone) {
      if (added.length === 0) return null;
      const text = added.join("\n");
      if (above >= 0) {
        const at = endOf(above);
        return { from: at, to: at, insert: `\n${text}`, assoc: -1 };
      }
      return { from: 0, to: 0, insert: `${text}\n`, assoc: 1 };
    }

    // Only removals: take the line break before them with them, or after them
    // at the top, so no blank line is left behind.
    if (added.length === 0) {
      if (above >= 0) return { from: endOf(above), to: endOf(lastGone), insert: "", assoc: -1 };
      return { from: 0, to: starts[below]!, insert: "", assoc: -1 };
    }

    /*
     * Lines rewritten. The first and last lines on each side differ, or the
     * match would have paired them, so trimming shared characters from either
     * end can never reach past a line break.
     */
    const from = starts[firstGone]!;
    const to = endOf(lastGone);
    const removed = before.slice(from, to);
    const insert = added.join("\n");

    const most = Math.min(removed.length, insert.length);
    let same = 0;
    while (same < most && removed[same] === insert[same]) same++;
    let sameEnd = 0;
    while (
      sameEnd < most - same &&
      removed[removed.length - 1 - sameEnd] === insert[insert.length - 1 - sameEnd]
    ) {
      sameEnd++;
    }
    // Never split an emoji or any other character made of two code units.
    if (same > 0 && isHighSurrogate(removed.charCodeAt(same - 1))) same--;
    if (sameEnd > 0 && isLowSurrogate(removed.charCodeAt(removed.length - sameEnd))) sameEnd--;

    return {
      from: from + same,
      to: to - sameEnd,
      insert: insert.slice(same, insert.length - sameEnd),
      assoc: -1,
    };
  }
}

/**
 * Line pairs kept between two versions, in order: `survivingLines`, unless
 * its table would be too big, in which case only the untouched head and tail.
 */
function matchedLines(a: readonly string[], b: readonly string[]): [number, number][] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail++;
  }

  if ((a.length - head - tail) * (b.length - head - tail) <= MAX_TABLE) {
    return [...survivingLines(a, b)].sort(([x], [y]) => x - y);
  }
  const pairs: [number, number][] = [];
  for (let k = 0; k < head; k++) pairs.push([k, k]);
  for (let k = tail; k > 0; k--) pairs.push([a.length - k, b.length - k]);
  return pairs;
}
