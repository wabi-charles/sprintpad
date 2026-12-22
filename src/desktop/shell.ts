import type { EditorState, TransactionSpec } from "@codemirror/state";
import { createCore, type AppCore, type DocSurface } from "../core/app";
import { createEditor, type Editor } from "../doc/editor";
import { clearCompleted, focusTargetsIn, toggleHeader } from "../doc/edits";
import { focusAnchorsField, resolveFocusedLines } from "../doc/focusField";
import { parseLine } from "../doc/grammar";
import { parkEdit } from "../doc/park";
import { createFocusPanel } from "../focus/panel";
import { createPalette, type PaletteCommand } from "../ui/palette";
import { createSettingsView } from "../ui/settingsView";
import type { SyncStatus } from "../sync/pad";
import { createShortcutsView } from "../ui/shortcutsView";
import { createSnapshotsView } from "../ui/snapshotsView";
import { createPadsView } from "../ui/padsView";
import { createTouchBar } from "../ui/touchBar";
import { createConflictView } from "../ui/conflictView";
import { createUnlockView } from "../ui/unlockView";
import { createMusicBar } from "../ui/musicBar";
import { createParkView } from "../ui/parkView";
import { createTheme } from "../ui/theme";

/**
 * The keyboard-first shell: a text editor with a timer attached.
 *
 * Wiring only. Everything with logic in it lives in core or in the modules
 * above; this file decides what happens when, and owns the screen.
 */
export function startDesktop(): void {
  const app = document.getElementById("app")!;

  const header = document.createElement("header");
  header.className = "sp-bar";
  const brand = document.createElement("span");
  brand.className = "sp-bar__brand";
  brand.textContent = "SPRINTPAD";

  /*
   * Which list you are looking at. A pad and the local list are identical on
   * screen, so the badge is always present rather than appearing only on a
   * pad: "Local" is a statement, where an empty space is merely an absence,
   * and it gives the pad manager somewhere to be found from the root.
   */
  const padBadge = document.createElement("button");
  padBadge.type = "button";
  padBadge.className = "sp-bar__pad";
  const barActions = document.createElement("div");
  barActions.className = "sp-bar__actions";
  header.append(brand, padBadge, barActions);

  const focusHost = document.createElement("div");
  const workpad = document.createElement("main");
  workpad.className = "sp-workpad";
  const touchHost = document.createElement("div");
  app.append(header, focusHost, touchHost, workpad);

  let editor!: Editor;

  const core: AppCore = createCore((hooks): DocSurface => {
    editor = createEditor({
      parent: workpad,
      doc: hooks.initialDoc,
      onDocChange: hooks.onDocChange,
      onStartFocus: (targets) =>
        core.sessions.start(
          targets.map((target) => ({
            from: target.from,
            text: target.text,
            completed: target.completed,
          })),
        ),
      onCommandPalette: openPalette,
      focusSnapshot: () => core.sessions.session?.tasks ?? null,
    });

    return {
      getDoc: () => editor.getDoc(),
      setDoc: (doc, options) => editor.setDoc(doc, options),
      focus: () => editor.focus(),
      locate: (tasks) =>
        resolveFocusedLines(editor.view.state, tasks).map((line) => ({
          from: line.from,
          text: parseLine(line.text).text.trim(),
          completed: parseLine(line.text).completed,
        })),
      isRewriting: () => editor.isRewriting(),
      candidates: () =>
        focusTargetsIn(editor.view.state).map((target) => ({
          from: target.from,
          text: target.text,
          completed: target.completed,
        })),
      anchorTo: (positions) => editor.anchorTo(positions),
      clearAnchor: () => editor.clearAnchor(),
      completeAt: (positions) => editor.completeAt(positions),
      anchors: () => editor.view.state.field(focusAnchorsField, false) ?? [],
      restoreFocus: (anchors, tasks) => editor.restoreFocus(anchors, tasks),
    };
  });

  padBadge.addEventListener("click", () => {
    // A conflicted pad has one thing worth doing, and this is the only badge
    // there is to reach it from.
    const state = core.sync.status.kind;
    if (state === "conflict") conflictPanel.open(() => editor.focus());
    else if (state === "locked") unlockPanel.open(() => editor.focus());
    else padsPanel.open(() => editor.focus());
  });
  {
    const name = document.createElement("span");
    name.className = "sp-bar__padname";
    name.textContent = core.padId ?? "Local";
    const dot = document.createElement("span");
    dot.className = "sp-bar__dot";
    padBadge.append(name, dot);
  }

  const theme = createTheme(core.settings().theme, (dark) => editor.setDark(dark));
  createTouchBar(touchHost, () => editor);

  const panel = createFocusPanel(focusHost, {
    start: () => core.sessions.startAtCursor(),
    setDuration: (seconds) => core.updateSettings({ mode: "countdown", focusSec: seconds }),
    togglePause: () => core.sessions.togglePause(),
    done: () => core.sessions.complete(),
    stop: () => core.sessions.stop(),
    keepWorking: () => core.sessions.toggleClock(),
    takeBreak: () => core.sessions.takeBreak(),
    endBreak: () => core.sessions.stop(),
  });

  createMusicBar(panel.root, {
    music: core.music,
    station: () => core.settings().station,
    choose: (station) => core.updateSettings({ station }),
  });

  const timerSettings = createSettingsView(app, core.settings, (patch) =>
    core.updateSettings(patch),
  );
  const shortcuts = createShortcutsView(app);
  const versions = createSnapshotsView(app, core.snapshots, core.restoreVersion);
  const unlockPanel = createUnlockView(app, core.sync, () => core.flush());
  const conflictPanel = createConflictView(app, core.sync, () => core.flush());
  const padsPanel = createPadsView(app, {
    backend: core.backend,
    sync: core.sync,
    getDoc: () => editor.getDoc(),
  });
  const palette = createPalette(app, buildCommands);

  /**
   * The edit lands past everything else, so the selection maps through it
   * unchanged -- no cursor to restore, and a running session stays anchored
   * to the task it was on.
   */
  const parkPanel = createParkView(app, (text) => {
    const edit = parkEdit(editor.getDoc(), text);
    if (edit) editor.view.dispatch({ changes: edit, userEvent: "input" });
  });

  function showPadStatus(status: SyncStatus): void {
    padBadge.dataset.state = status.kind;
    if (core.padId === null) {
      padBadge.title = "This list stays in this browser";
      return;
    }
    padBadge.title =
      status.kind === "synced"
        ? `Synced ${new Date(status.at).toLocaleTimeString()}`
        : status.kind === "error"
          ? status.detail
          : status.kind === "conflict"
            ? "Both devices changed the same lines — click to settle it"
            : status.kind === "locked"
              ? "Locked — enter this pad's password"
              : "Syncing…";
  }

  core.onSyncStatus((status) => {
    unlockPanel.refresh();
    padsPanel.refresh();
    conflictPanel.refresh();
    showPadStatus(status);
    // Sync is stopped until this is answered, so it is asked rather than left
    // in a badge nobody looks at. Merging first is what makes it rare enough
    // to be worth interrupting for.
    if (status.kind === "conflict" && !conflictPanel.isOpen && !unlockPanel.isOpen) {
      conflictPanel.open(() => editor.focus());
    }
  });

  core.onTick(() => panel.render(core.sessions.view()));

  function editorCommand(produce: (state: EditorState) => TransactionSpec | null) {
    return () => {
      const spec = produce(editor.view.state);
      if (spec) editor.view.dispatch({ ...spec, userEvent: "input" });
      editor.focus();
    };
  }

  /**
   * The palette holds what has no other route. Anything reachable by a key you
   * already know -- ⌘Enter, ⌘D, ⌘↑/↓, Tab, ⌘Z, ⌘F -- or by a button already
   * on screen during a session stays out of it, so the list is short enough to
   * read.
   */
  function buildCommands(): PaletteCommand[] {
    const cursorLine = editor.view.state.doc.lineAt(editor.view.state.selection.main.head);
    const onHeader = parseLine(cursorLine.text).kind === "header";

    return [
      { id: "timer", label: "Timer settings", run: () => timerSettings.open(() => editor.focus()) },
      { id: "clear", label: "Clear completed tasks", run: editorCommand(clearCompleted) },
      {
        id: "theme",
        label: "Toggle dark mode",
        run: () => core.updateSettings({ theme: theme.toggle() }),
      },
      {
        id: "header",
        label: onHeader ? "Turn into task" : "Turn into header",
        run: editorCommand(toggleHeader),
      },
      {
        id: "versions",
        label: "Restore an earlier version…",
        run: () => versions.open(() => editor.focus()),
      },
      /*
       * The phone's menu offers the desktop layout, so this has to offer the
       * way back -- otherwise choosing it on a phone is a door that locks
       * behind you. Reachable there because the bar's ⋯ opens this list where
       * there is no ⌘K to press.
       */
      {
        id: "layout",
        label: "Use the mobile layout",
        run: () => location.assign(`${location.pathname}?ui=mobile`),
      },
    ];
  }

  function openPalette(): void {
    if (timerSettings.isOpen) timerSettings.close();
    if (shortcuts.isOpen) shortcuts.close();
    if (versions.isOpen) versions.close();
    if (padsPanel.isOpen) padsPanel.close();
    if (conflictPanel.isOpen) conflictPanel.close();
    palette.open(() => editor.focus());
  }

  function openShortcuts(): void {
    if (palette.isOpen) palette.close();
    if (timerSettings.isOpen) timerSettings.close();
    if (versions.isOpen) versions.close();
    if (padsPanel.isOpen) padsPanel.close();
    if (conflictPanel.isOpen) conflictPanel.close();
    shortcuts.open(() => editor.focus());
  }

  /**
   * Two labels: the shortcut where there is a keyboard, a plain glyph where
   * there is not. CSS picks between them, so there is no device detection to
   * get wrong.
   */
  function barButton(shortcut: string, touchLabel: string, run: () => void): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sp-bar__button";

    const keys = document.createElement("span");
    keys.className = "sp-bar__keys";
    keys.textContent = shortcut;

    const glyph = document.createElement("span");
    glyph.className = "sp-bar__glyph";
    glyph.textContent = touchLabel;

    button.append(keys, glyph);
    button.addEventListener("click", run);
    return button;
  }

  barActions.append(barButton("⌘/", "?", openShortcuts), barButton("⌘K", "⋯", openPalette));

  const anyDialogOpen = () =>
    palette.isOpen ||
    timerSettings.isOpen ||
    shortcuts.isOpen ||
    versions.isOpen ||
    unlockPanel.isOpen ||
    padsPanel.isOpen ||
    parkPanel.isOpen ||
    conflictPanel.isOpen;

  // Global keys, live even when the editor does not have focus.
  window.addEventListener("keydown", (event) => {
    const mod = event.metaKey || event.ctrlKey;

    /*
     * A locked pad is a gate, not a dialog. Nothing behind it is the pad, and
     * every shortcut below opens something on top of it -- the palette among
     * them, whose close hands focus straight back to the editor underneath,
     * so the starter list the gate exists to keep you out of was typeable
     * after all. Escape is swallowed for the same reason: it opens nothing.
     */
    if (unlockPanel.isOpen) {
      if (event.key === "Escape") event.preventDefault();
      return;
    }

    if (event.key === "Escape" && anyDialogOpen()) {
      // Handled here rather than on the dialogs themselves: clicking inside
      // one moves focus to the body, and Escape has to keep working from
      // there.
      event.preventDefault();
      if (palette.isOpen) palette.close();
      else if (timerSettings.isOpen) timerSettings.close();
      else if (shortcuts.isOpen) shortcuts.close();
      else if (versions.isOpen) versions.close();
      else if (padsPanel.isOpen) padsPanel.close();
      else if (parkPanel.isOpen) parkPanel.close();
      // "Decide later": the conflict stays, and the badge leads back to it.
      else if (conflictPanel.isOpen) conflictPanel.close();
      return;
    }

    if (mod && !event.shiftKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openPalette();
      return;
    }
    if (mod && event.key === "/") {
      event.preventDefault();
      openShortcuts();
      return;
    }
    /*
     * Live during a session on purpose, and the one shortcut that does not
     * touch the session at all: the point is to get a stray thought out of
     * your head without the timer or the cursor noticing.
     */
    if (mod && event.shiftKey && event.key.toLowerCase() === "p") {
      event.preventDefault();
      // Not on top of another dialog: closing the park line would hand focus
      // to the editor behind both of them.
      if (!anyDialogOpen()) parkPanel.open(() => editor.focus());
      return;
    }

    /*
     * Session controls are global on purpose: during a session the cursor is
     * in the document, so anything scoped to the timer panel is out of reach
     * without going for the mouse.
     */
    if (!core.sessions.session || !mod || !event.shiftKey || anyDialogOpen()) return;

    if (event.code === "Space") {
      event.preventDefault();
      core.sessions.toggleClock();
    } else if (event.key === "Enter") {
      event.preventDefault();
      core.sessions.complete();
    } else if (event.key === "." || event.key === ">") {
      event.preventDefault();
      core.sessions.stop();
    } else if (event.key.toLowerCase() === "b") {
      event.preventDefault();
      core.sessions.takeBreak();
    }
  });

  /*
   * Clicks around the document put the cursor back in it -- the workpad is
   * the interface. Below the document that is all they do. Beside a row, in
   * the margins either side of the column, they put the caret on that row:
   * left to the browser, a click there selects whatever text is nearest, and
   * a double-click selects the line break, so the selection ends on the row
   * below.
   */
  app.addEventListener("mousedown", (event) => {
    if (event.target !== workpad && event.target !== app) return;
    event.preventDefault();
    const content = editor.view.contentDOM.getBoundingClientRect();
    if (event.target === app && event.clientY >= content.top && event.clientY < content.bottom) {
      const x = Math.min(Math.max(event.clientX, content.left), content.right - 1);
      const pos = editor.view.posAtCoords({ x, y: event.clientY });
      if (pos !== null) editor.view.dispatch({ selection: { anchor: pos }, userEvent: "select.pointer" });
    }
    editor.focus();
  });

  core.start();
  editor.focus();

  /*
   * On a pad URL that has never been opened here, ask for the password before
   * anything else. The root never reaches this: a plain load is always local.
   */
  if (core.padId !== null && !core.sync.isUnlocked) {
    unlockPanel.open(() => editor.focus());
  }
}
