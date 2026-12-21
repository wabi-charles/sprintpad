import { trapFocus } from "./focusTrap";
import { forgetPadLocally, knownPadIds, type StorageLike } from "../data/storage";
import { goLocal } from "../sync/lastPlace";
import { deletePadEverywhere, openOrCreatePad, padExists } from "../sync/pads";
import type { PadSync, SyncStatus } from "../sync/pad";
import { describePadIdProblem, normalizePadId, padIdProblem, padUrl } from "../sync/padId";
import { describePasswordProblem, passwordProblem } from "../sync/password";

/**
 * The pads on this device: open one, make one, or remove one.
 *
 * The local list is always first and cannot be removed -- it is what the app
 * is without any of this.
 */
export interface PadsViewHooks {
  backend: StorageLike;
  sync: PadSync;
  /** The document as it stands, which seeds a newly created pad. */
  getDoc(): string;
  onChange(): void;
  /** False where a keyboard would have to be summoned to use it. */
  takeFocus?: boolean;
}

export function createPadsView(parent: HTMLElement, hooks: PadsViewHooks) {
  const overlay = document.createElement("div");
  overlay.className = "sp-overlay";
  overlay.hidden = true;

  const box = document.createElement("div");
  box.className = "sp-pads";
  overlay.append(box);
  parent.append(overlay);

  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay) close();
  });

  let restoreFocus: (() => void) | null = null;
  let releaseTrap: (() => void) | null = null;
  /** The pad whose deletion is one more click away. */
  let confirming: string | null = null;
  /** The open pad's sync note, the one thing a status change needs to touch. */
  let currentNote: HTMLElement | null = null;

  function close(): void {
    overlay.hidden = true;
    releaseTrap?.();
    releaseTrap = null;
    confirming = null;
    const restore = restoreFocus;
    restoreFocus = null;
    restore?.();
  }

  function button(label: string, run: () => void, kind = ""): HTMLButtonElement {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `sp-btn${kind}`;
    el.textContent = label;
    el.addEventListener("click", run);
    return el;
  }

  function statusFor(padId: string): string {
    if (hooks.sync.padId !== padId) return "";
    const status: SyncStatus = hooks.sync.status;
    switch (status.kind) {
      case "synced":
        return `synced ${new Date(status.at).toLocaleTimeString()}`;
      case "working":
        return "syncing…";
      case "conflict":
        return "both changed";
      case "error":
        return status.detail;
      case "locked":
        return "locked";
      default:
        return "";
    }
  }

  function row(title: string, note: string, controls: HTMLElement[], current = false): HTMLElement {
    const el = document.createElement("div");
    // The open pad is marked rather than merely lacking an Open button, so its
    // emptier right-hand side reads as deliberate.
    el.className = `sp-pads__row${current ? " is-current" : ""}`;

    const label = document.createElement("div");
    label.className = "sp-pads__label";
    const name = document.createElement("span");
    name.className = "sp-pads__name";
    name.textContent = title;
    label.append(name);

    if (note !== "") {
      const meta = document.createElement("span");
      meta.className = "sp-pads__note";
      meta.textContent = note;
      label.append(meta);
    }

    const actions = document.createElement("div");
    actions.className = "sp-pads__actions";
    actions.append(...controls);

    el.append(label, actions);
    return el;
  }

  /** The row's note line, made (empty and hidden) if the row had none yet. */
  function noteIn(rowEl: HTMLElement): HTMLElement {
    const existing = rowEl.querySelector<HTMLElement>(".sp-pads__note");
    if (existing) return existing;
    const meta = document.createElement("span");
    meta.className = "sp-pads__note";
    meta.hidden = true;
    rowEl.querySelector(".sp-pads__label")?.append(meta);
    return meta;
  }

  function paint(): void {
    box.replaceChildren();
    currentNote = null;

    const heading = document.createElement("h2");
    heading.className = "sp-pads__title";
    heading.textContent = "Pads";
    box.append(heading);

    const here = hooks.sync.padId;

    box.append(
      row(
        "Local",
        "stays in this browser",
        here === null ? [] : [button("Open", () => goLocal(hooks.backend))],
        here === null,
      ),
    );

    for (const padId of knownPadIds(hooks.backend)) {
      const isHere = padId === here;
      const controls: HTMLElement[] = [];
      if (!isHere) controls.push(button("Open", () => location.assign(padUrl(padId))));

      if (confirming === padId) {
        controls.push(
          button(
            "Delete everywhere",
            async () => {
              const result = await deletePadEverywhere(hooks.backend, padId);
              confirming = null;
              if (!result.ok) listNote(result.detail ?? "Could not delete the pad");
              else if (isHere) goLocal(hooks.backend);
              else paint();
            },
            " sp-btn--danger",
          ),
          button("Cancel", () => {
            confirming = null;
            paint();
          }),
        );
      } else {
        controls.push(
          button("Remove here", () => {
            forgetPadLocally(hooks.backend, padId);
            if (isHere) goLocal(hooks.backend);
            else paint();
          }),
          button("Delete…", () => {
            confirming = padId;
            paint();
          }),
        );
      }

      const el = row(padId, isHere ? statusFor(padId) : "syncs across devices", controls, isHere);
      if (isHere) currentNote = noteIn(el);
      box.append(el);
    }

    // Failures from the list's own buttons, reported under the list itself.
    const listNote = problemLine();

    section(
      "Add a pad",
      "One name, one password. If the pad exists you join it; if it does not, " +
        "it is made as a copy of the list you are looking at now. The password is the key — " +
        "the server cannot read a pad, and nobody can reset it.",
    );

    const pad = fields();
    const note = problemLine();

    const submit = button(
      "Open or create pad",
      async () => {
        const padId = normalizePadId(pad.name.value);
        const shape = padIdProblem(padId);
        if (shape) return note(describePadIdProblem(shape));
        /*
         * Only judged when making a pad. An existing one already has whatever
         * password it has, and refusing to let someone type it would lock them
         * out of their own list.
         */
        // Already here: this device holds its password, so there is nothing to
        // ask for -- the button just goes there.
        const here = knownPadIds(hooks.backend).includes(padId);
        if (here) {
          // Falls through to openOrCreatePad, which goes there and touches nothing.
        } else if (willCreate !== false) {
          const weak = passwordProblem(pad.password.value);
          if (weak) return note(describePasswordProblem(weak));
        } else if (pad.password.value === "") {
          return note("Enter this pad's password.");
        }

        submit.disabled = true;
        note("Working…");
        const result = await openOrCreatePad(
          hooks.backend,
          padId,
          pad.password.value,
          hooks.getDoc(),
        );
        submit.disabled = false;

        if (result.kind === "opened" || result.kind === "created" || result.kind === "alreadyHere") {
          location.assign(padUrl(padId));
        }
        else if (result.kind === "wrongPassword") note("Wrong password.");
        else note(result.detail);
      },
      " sp-btn--primary",
    );
    submitOn([pad.name, pad.password], submit);
    buttonRow(submit);

    /*
     * Which of the two things the button will do, said before it is pressed --
     * otherwise a mistyped name quietly makes a pad instead of opening one.
     */
    let checking: ReturnType<typeof setTimeout> | null = null;
    /** True, false, or null while we do not yet know. */
    let willCreate: boolean | null = null;

    pad.name.addEventListener("input", () => {
      if (checking) clearTimeout(checking);
      submit.textContent = "Open or create pad";
      willCreate = null;
      note("");

      const padId = normalizePadId(pad.name.value);
      if (padIdProblem(padId) !== null) return;

      if (knownPadIds(hooks.backend).includes(padId)) {
        willCreate = false;
        submit.textContent = "Open pad";
        note("Already on this device — no password needed.");
        return;
      }

      checking = setTimeout(async () => {
        const exists = await padExists(padId);
        // The field may have moved on while we asked.
        if (normalizePadId(pad.name.value) !== padId) return;
        if (exists === null) return;
        willCreate = !exists;
        submit.textContent = exists ? "Open pad" : "Create pad";
        note(
          exists
            ? "That pad exists — enter its password to join it here."
            : "New pad — starts as a copy of the list you are looking at.",
        );
      }, 400);
    });

    function section(title: string, blurb: string): void {
      const el = document.createElement("h3");
      el.className = "sp-pads__subtitle";
      el.textContent = title;
      box.append(el);
      hint(blurb);
    }

    function hint(text: string): void {
      const el = document.createElement("p");
      el.className = "sp-pads__hint";
      el.textContent = text;
      box.append(el);
    }

    function fields(): { name: HTMLInputElement; password: HTMLInputElement } {
      return { name: field("Name", "text"), password: field("Password", "password") };
    }

    function field(label: string, type: string): HTMLInputElement {
      const rowEl = document.createElement("label");
      rowEl.className = "sp-pads__field";
      const caption = document.createElement("span");
      caption.textContent = label;
      const input = document.createElement("input");
      input.className = "sp-pads__input";
      input.type = type;
      rowEl.append(caption, input);
      box.append(rowEl);
      return input;
    }

    function problemLine(): (text: string) => void {
      const el = document.createElement("p");
      el.className = "sp-pads__problem";
      box.append(el);
      return (text) => {
        el.textContent = text;
      };
    }

    function submitOn(inputs: HTMLInputElement[], target: HTMLButtonElement): void {
      for (const input of inputs) {
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter") target.click();
        });
      }
    }

    function buttonRow(...controls: HTMLElement[]): void {
      const actions = document.createElement("div");
      actions.className = "sp-pads__actions";
      actions.append(...controls);
      box.append(actions);
    }
  }

  return {
    get isOpen(): boolean {
      return !overlay.hidden;
    },

    open(onClose: () => void): void {
      restoreFocus = onClose;
      paint();
      overlay.hidden = false;
      releaseTrap = trapFocus(box);
      // Only where a keyboard is already there. On a phone this raises the
      // on-screen one over the sheet that has just arrived, so you cannot read
      // what you opened before it is covered up.
      if (hooks.takeFocus !== false) box.querySelector("input")?.focus();
    },

    /*
     * Sync reports a status on every poll, every 20 seconds on an open pad.
     * Repainting the panel for that would wipe a name and password half typed
     * into "Add a pad", so only the open pad's note is brought up to date.
     */
    refresh(): void {
      const here = hooks.sync.padId;
      if (overlay.hidden || currentNote === null || here === null) return;
      const text = statusFor(here);
      currentNote.textContent = text;
      currentNote.hidden = text === "";
    },

    close,
  };
}

export type PadsView = ReturnType<typeof createPadsView>;
