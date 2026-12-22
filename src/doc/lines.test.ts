import { describe, expect, it } from "vitest";
import { changedSpans, mapPositions, survivingLines } from "./lines";

const DOC = ["# TODAY", "Your first task", "Tap a task to rename it", "", "# BACKLOG", "Later"].join("\n");

/** The offset where a line starts, found by its text. */
const startOf = (doc: string, line: string): number => {
  const at = doc.split("\n").indexOf(line);
  if (at < 0) throw new Error(`no line "${line}"`);
  return doc.split("\n").slice(0, at).reduce((sum, l) => sum + l.length + 1, 0);
};

/** Which line a position sits on, by its text. */
const lineAt = (doc: string, position: number | null): string | null => {
  if (position === null) return null;
  return doc.slice(0, position).split("\n").length - 1 >= 0
    ? doc.split("\n")[doc.slice(0, position).split("\n").length - 1]!
    : null;
};

const follow = (before: string, after: string, line: string): string | null =>
  lineAt(after, mapPositions(before, after, [startOf(before, line)])[0]!);

describe("following a task through an edit", () => {
  it("follows it when a task is added above -- the case that ticked the wrong one", () => {
    const after = DOC.replace("Your first task", "Your first task\nInserted above");
    expect(follow(DOC, after, "Tap a task to rename it")).toBe("Tap a task to rename it");
  });

  it("follows it when a task above is deleted", () => {
    const after = DOC.replace("Your first task\n", "");
    expect(follow(DOC, after, "Tap a task to rename it")).toBe("Tap a task to rename it");
  });

  it("stays with it when it is renamed", () => {
    const after = DOC.replace("Tap a task to rename it", "Renamed while focused");
    expect(follow(DOC, after, "Tap a task to rename it")).toBe("Renamed while focused");
  });

  it("stays with it when it is ticked or indented", () => {
    expect(follow(DOC, DOC.replace("Tap a", "[x] Tap a"), "Tap a task to rename it")).toBe(
      "[x] Tap a task to rename it",
    );
    expect(follow(DOC, DOC.replace("Tap a", "  Tap a"), "Tap a task to rename it")).toBe(
      "  Tap a task to rename it",
    );
  });

  it("follows it when it is dragged somewhere else", () => {
    const after = ["# TODAY", "Your first task", "", "# BACKLOG", "Later", "Tap a task to rename it"].join("\n");
    expect(follow(DOC, after, "Tap a task to rename it")).toBe("Tap a task to rename it");
  });

  it("follows it when a different task is dragged past it", () => {
    const after = ["# TODAY", "Tap a task to rename it", "Your first task", "", "# BACKLOG", "Later"].join("\n");
    expect(follow(DOC, after, "Tap a task to rename it")).toBe("Tap a task to rename it");
  });

  it("gives up rather than guess when it is deleted", () => {
    const after = DOC.replace("Tap a task to rename it\n", "");
    expect(mapPositions(DOC, after, [startOf(DOC, "Tap a task to rename it")])).toEqual([null]);
  });

  it("tells two tasks with the same name apart by where they were", () => {
    const before = ["Call", "Call", "Write"].join("\n");
    const after = ["New", "Call", "Call", "Write"].join("\n");
    // The second "Call" starts at offset 5; it must land on the third line, not the second.
    expect(mapPositions(before, after, [5])).toEqual([startOf(after, "New") + 4 + 5]);
  });

  it("returns positions untouched when nothing changed", () => {
    expect(mapPositions(DOC, DOC, [0, 7, DOC.length])).toEqual([0, 7, DOC.length]);
  });

  it("keeps a position inside its line, not just at its start", () => {
    const at = startOf(DOC, "Tap a task to rename it") + 4;
    const after = DOC.replace("Your first task", "Your first task\nInserted above");
    expect(after.slice(mapPositions(DOC, after, [at])[0]!).startsWith("a task")).toBe(true);
  });
});

describe("the lines that survive", () => {
  it("matches the untouched head and tail without the table", () => {
    const kept = survivingLines(["a", "b", "c", "d"], ["a", "b", "X", "c", "d"]);
    expect([...kept]).toEqual([
      [0, 0],
      [1, 1],
      [2, 3],
      [3, 4],
    ]);
  });

  it("still finds a moved line in the middle", () => {
    const kept = survivingLines(["x", "F", "y", "z"], ["F", "y", "z", "x"]);
    expect(kept.get(1)).toBe(0);
  });

  it("handles empty sides", () => {
    expect(survivingLines([], ["a"]).size).toBe(0);
    expect(survivingLines(["a"], []).size).toBe(0);
  });
});

describe("the spans that changed", () => {
  /** Applied back to front, since every position is in the original document. */
  const apply = (before: string, spans: ReturnType<typeof changedSpans>): string =>
    [...spans]
      .reverse()
      .reduce((doc, span) => doc.slice(0, span.from) + span.insert + doc.slice(span.to), before);

  it("is nothing when nothing changed", () => {
    expect(changedSpans(DOC, DOC)).toEqual([]);
  });

  it("hangs a task added above off the end of the line before it", () => {
    const after = DOC.replace("Your first task", "Your first task\nAdded on the phone");
    const spans = changedSpans(DOC, after);
    const end = startOf(DOC, "Your first task") + "Your first task".length;
    expect(spans).toEqual([{ from: end, to: end, insert: "\nAdded on the phone", assoc: -1 }]);
    expect(apply(DOC, spans)).toBe(after);
  });

  it("does not split the line a new task happens to share a prefix with", () => {
    const before = "# TODAY\nPress on\nLater";
    const after = "# TODAY\nPressing matters\nPress on\nLater";
    // Whole line, between "# TODAY" and "Press on" -- not "ing matters\nPress" inside it.
    expect(changedSpans(before, after)).toEqual([
      { from: "# TODAY".length, to: "# TODAY".length, insert: "\nPressing matters", assoc: -1 },
    ]);
  });

  it("pushes the first line down when a task is added at the very top", () => {
    expect(changedSpans(DOC, `New first\n${DOC}`)).toEqual([
      { from: 0, to: 0, insert: "New first\n", assoc: 1 },
    ]);
  });

  it("takes a removed line's break with it", () => {
    const gone = changedSpans(DOC, DOC.replace("\nYour first task", ""));
    expect(gone.map((span) => span.insert)).toEqual([""]);
    expect(apply(DOC, gone)).toBe(DOC.replace("\nYour first task", ""));

    expect(changedSpans(DOC, DOC.replace("# TODAY\n", ""))).toEqual([
      { from: 0, to: "# TODAY\n".length, insert: "", assoc: -1 },
    ]);
  });

  it("narrows an edit inside one line to the characters that changed", () => {
    const [span] = changedSpans(DOC, DOC.replace("Tap a task", "Tap a big task"));
    expect(span!.insert).toBe("big ");
    expect(span!.to - span!.from).toBe(0);
  });

  it("keeps two edits far apart as two, leaving the lines between them alone", () => {
    const after = DOC.replace("Your first task", "Your first task, renamed").replace("Later", "Sooner");
    const spans = changedSpans(DOC, after);
    expect(spans).toHaveLength(2);
    const untouched = startOf(DOC, "Tap a task to rename it");
    for (const span of spans) expect(span.to <= untouched || span.from > untouched + 23).toBe(true);
    expect(apply(DOC, spans)).toBe(after);
  });

  it("does not cut a two-unit character in half", () => {
    const [span] = changedSpans("Ship 😀", "Ship 😁");
    expect(span!.insert).toBe("😁");
    expect("Ship 😀".slice(span!.from, span!.to)).toBe("😀");
  });

  it("always rebuilds the document exactly", () => {
    const pieces = ["", "a", "b", "ab", "# H", "[x] done", "😀"];
    // Deterministic, so a failure can be replayed.
    let seed = 7;
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const doc = (): string =>
      Array.from({ length: next(8) }, () => pieces[next(pieces.length)]).join("\n");
    for (let i = 0; i < 3000; i++) {
      const before = doc();
      const after = doc();
      const spans = changedSpans(before, after);
      // In order and not overlapping, which is what CodeMirror requires.
      for (let k = 1; k < spans.length; k++) expect(spans[k]!.from).toBeGreaterThanOrEqual(spans[k - 1]!.to);
      expect(apply(before, spans)).toBe(after);
    }
  });
});
