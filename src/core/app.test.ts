/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore, type StorageLike } from "../data/storage";
import { createCore, type DocSurface } from "./app";

/**
 * Two tabs on one list. Each holds the whole document and saves the whole
 * document, so this is where one can write the other's work out of existence.
 */

const DOC = ["# TODAY", "Alpha", "Bravo", "Charlie"].join("\n");

/** What the tabs of one test listen to, so they can be closed after it. */
let closing: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  createStore(backend()).saveDoc(DOC);
  for (const target of [window, document]) {
    const listen = target.addEventListener.bind(target);
    vi.spyOn(target, "addEventListener").mockImplementation(
      (type: string, handler: EventListenerOrEventListenerObject) => {
        listen(type, handler);
        closing.push(() => target.removeEventListener(type, handler));
      },
    );
  }
});
afterEach(() => {
  for (const close of closing) close();
  closing = [];
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const backend = (): StorageLike => ({
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
  removeItem: (key) => window.localStorage.removeItem(key),
  keys: () => Object.keys(window.localStorage),
});

const stored = () => createStore(backend()).loadDoc();

/** Both tabs live in one jsdom window, which is told about writes by hand. */
const tellTabs = () =>
  window.dispatchEvent(new StorageEvent("storage", { key: "sprintpad.doc" }));

function openTab() {
  let doc = "";
  let anchors: number[] = [];
  const rows = () => {
    let from = 0;
    return doc.split("\n").map((raw) => {
      const row = { from, text: raw.replace(/^\[x\] /, ""), completed: raw.startsWith("[x] ") };
      from += raw.length + 1;
      return row;
    });
  };
  const core = createCore((hooks): DocSurface => {
    doc = hooks.initialDoc;
    return {
      getDoc: () => doc,
      setDoc: (next) => {
        doc = next;
        hooks.onDocChange(doc);
      },
      focus: () => {},
      locate: (titles) => rows().filter((row) => titles.includes(row.text)),
      isRewriting: () => false,
      candidates: () => [],
      anchorTo: (positions) => (anchors = [...positions]),
      clearAnchor: () => (anchors = []),
      completeAt: () => {},
      anchors: () => anchors,
      restoreFocus: () => {},
    };
  });
  core.start();
  return {
    core,
    get doc() {
      return doc;
    },
    /** An edit made here, not yet saved. */
    edit: (from: string, to: string) => core.surface.setDoc(doc.replace(from, to)),
    save: () => vi.advanceTimersByTime(300),
    moveAnchors: (positions: number[]) => (anchors = positions),
  };
}

describe("two tabs on one list", () => {
  it("shows in one what was saved in the other", () => {
    const a = openTab();
    const b = openTab();
    a.edit("Alpha", "Alpha\nAdded in A");
    a.save();
    tellTabs();
    expect(b.doc).toBe(a.doc);
  });

  it("does not lose the other tab's line to the next keystroke, even unnoticed", () => {
    const a = openTab();
    const b = openTab();
    a.edit("Alpha", "Alpha\nAdded in A");
    a.save();
    // No event: the tab was frozen when it came.
    b.edit("Charlie", "Charlie!");
    b.save();

    const both = DOC.replace("Alpha", "Alpha\nAdded in A").replace("Charlie", "Charlie!");
    expect(stored()).toBe(both);
    expect(b.doc).toBe(both);
    tellTabs();
    expect(a.doc).toBe(both);
  });

  it("keeps an edit still waiting to be saved when the other tab's arrives", () => {
    const a = openTab();
    const b = openTab();
    b.edit("Charlie", "Charlie!");
    a.edit("Alpha", "Alpha\nAdded in A");
    // A alone gets to save first.
    a.core.flush();
    tellTabs();
    expect(b.doc).toContain("Added in A");
    expect(b.doc).toContain("Charlie!");
    b.save();
    expect(stored()).toBe(b.doc);
  });

  it("settles, rather than passing the same text back and forth", () => {
    const a = openTab();
    openTab();
    a.edit("Alpha", "Alpha\nAdded in A");
    a.save();
    const writes = vi.spyOn(Storage.prototype, "setItem");
    tellTabs();
    vi.advanceTimersByTime(5000);
    expect(writes).not.toHaveBeenCalled();
  });

  it("keeps both tabs' versions in the history", () => {
    const a = openTab();
    const b = openTab();
    a.core.restoreVersion(DOC.replace("Alpha", "From A"));
    a.save();
    tellTabs();
    b.core.restoreVersion(DOC.replace("Alpha", "From B"));
    b.save();
    const versions = createStore(backend()).loadSnapshots().map((version) => version.doc);
    expect(versions).toEqual([DOC, DOC.replace("Alpha", "From A")]);
    expect(a.core.snapshots()).toEqual(b.core.snapshots());
  });

  it("does not take its own unsaved text for another tab's when storage is full", () => {
    const a = openTab();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    a.edit("Alpha", "Alpha one");
    a.save();
    a.edit("Bravo", "Bravo two");
    a.save();
    expect(a.doc).toBe(DOC.replace("Alpha", "Alpha one").replace("Bravo", "Bravo two"));
  });
});

describe("the session saved beside the document", () => {
  const session = () => createStore(backend()).loadSession();

  it("follows the document, so a reload finds the task where it now is", () => {
    const a = openTab();
    a.core.sessions.start([{ from: 14, text: "Bravo", completed: false }]);
    expect(session()?.anchors).toEqual([14]);
    a.moveAnchors([20]);
    a.edit("Alpha", "Added\nAlpha");
    a.save();
    expect(session()?.anchors).toEqual([20]);
  });

  it("does not bring back a session another tab has ended", () => {
    const a = openTab();
    a.core.sessions.start([{ from: 14, text: "Bravo", completed: false }]);
    const b = openTab();
    b.core.sessions.stop();
    expect(session()).toBeNull();
    a.edit("Alpha", "Alpha!");
    a.save();
    expect(session()).toBeNull();
  });
});
