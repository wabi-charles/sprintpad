/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createListView } from "./listView";

/**
 * Typing into rows, which is where the offset a row is known by and the offset
 * a caret lands on have been mistaken for each other.
 */

beforeAll(() => {
  // jsdom has the attribute but not the property that sets it.
  Object.defineProperty(HTMLElement.prototype, "contentEditable", {
    configurable: true,
    get(this: HTMLElement) {
      return this.getAttribute("contenteditable") ?? "inherit";
    },
    set(this: HTMLElement, value: string) {
      this.setAttribute("contenteditable", value);
      this.tabIndex = 0;
    },
  });
});

afterEach(() => document.body.replaceChildren());

function listOn(initial: string) {
  let doc = initial;
  const list = createListView(document.body, {
    doc: () => doc,
    change: (applied) => {
      doc = applied.doc;
      list.render();
    },
    typed: (applied) => (doc = applied.doc),
    startFocus: () => {},
    focused: () => [],
    select: () => {},
  });
  list.render();

  const field = () => document.querySelector<HTMLElement>("[contenteditable]");
  const put = (text: string) => {
    field()!.textContent = text;
    field()!.dispatchEvent(new Event("input"));
  };
  return {
    list,
    field,
    get doc() {
      return doc;
    },
    tap: (text: string) =>
      [...document.querySelectorAll<HTMLElement>(".sp-m-row__text")]
        .find((node) => node.textContent === text)!
        .click(),
    /** Letter by letter onto what the field holds, as a keyboard does it. */
    type: (text: string) => {
      for (const letter of text) put((field()!.textContent ?? "") + letter);
    },
    clear: () => put(""),
    press: (key: string) => {
      const selection = document.getSelection()!;
      if (key === "Backspace") selection.collapse(field()!, 0);
      field()!.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true }));
    },
  };
}

describe("a new task after a subtask", () => {
  it("opens a field from the add button, and types into it", () => {
    const h = listOn("Parent\n  Child");
    h.list.addTask();
    expect(h.field()).not.toBeNull();
    h.type("Second");
    expect(h.doc).toBe("Parent\n  Child\n  Second");
  });

  it("does the same from Enter", () => {
    const h = listOn("Parent\n  Child\nAfter");
    h.tap("Child");
    h.press("Enter");
    h.type("Second");
    expect(h.doc).toBe("Parent\n  Child\n  Second\nAfter");
    h.press("Enter");
    h.type("Third");
    expect(h.doc).toBe("Parent\n  Child\n  Second\n  Third\nAfter");
  });

  it("steps back out on Enter or Backspace while it is still empty", () => {
    for (const key of ["Enter", "Backspace"]) {
      const h = listOn("Parent\n  Child");
      h.list.addTask();
      h.press(key);
      expect(h.field(), key).not.toBeNull();
      h.type("Top");
      expect(h.doc, key).toBe("Parent\n  Child\nTop");
      document.body.replaceChildren();
    }
  });

  it("keeps a nested or completed row open through Backspace at its start", () => {
    const h = listOn("Parent\n  [x] Child");
    h.tap("Child");
    h.press("Backspace");
    expect(h.doc).toBe("Parent\n  Child");
    expect(h.field()?.textContent).toBe("Child");
    h.press("Backspace");
    expect(h.doc).toBe("Parent\nChild");
    expect(h.field()?.textContent).toBe("Child");
  });

  it("keeps the nesting of a row that is cleared and typed again", () => {
    const h = listOn("Parent\n  Child");
    h.tap("Child");
    h.clear();
    h.type("New");
    expect(h.doc).toBe("Parent\n  New");
  });
});

describe("typing a marker", () => {
  it("makes one header out of `# Shop`, letter by letter", () => {
    const h = listOn("First");
    h.list.addTask();
    h.type("# Shop");
    expect(h.doc).toBe("First\n# Shop");
    h.list.stopEditing();
    expect(h.doc).toBe("First\n# Shop");
    expect(document.querySelector(".sp-m-section__title")?.textContent).toContain("Shop");
  });

  it("goes on to a task under the new header with Enter", () => {
    const h = listOn("First");
    h.list.addTask();
    h.type("# Shop");
    h.press("Enter");
    h.type("Milk");
    expect(h.doc).toBe("First\n# Shop\nMilk");
  });

  it("does not repeat a typed checkbox either", () => {
    const h = listOn("First");
    h.list.addTask();
    h.type("[x] Done already");
    expect(h.doc).toBe("First\n[x] Done already");
  });

  it("stops editing when a redraw turns the row into a section title", () => {
    const h = listOn("First");
    h.list.addTask();
    h.type("# Sh");
    h.list.render();
    expect(h.list.isEditing).toBe(false);
    expect(h.doc).toBe("First\n# Sh");
  });
});
