import { shortenLinksIn } from "../doc/links";
import { dropsContent, recordSnapshot, type RecordOptions, type Snapshot } from "../data/snapshots";
import { browserStorage, createStore, debounce, type Settings } from "../data/storage";
import { createChime } from "../focus/chime";
import { createSessionController, type FocusedTask } from "../focus/lifecycle";
import { createMusic } from "../focus/music";
import { createNotifier } from "../focus/notifications";
import { mergeKeepingBoth } from "../sync/merge";
import { createPadSync, type SyncStatus } from "../sync/pad";
import { rememberPlace } from "../sync/lastPlace";
import { padIdFromPath } from "../sync/padId";

/**
 * Everything Sprintpad is that is not a picture of it.
 *
 * Storage, settings, snapshots, sync, the focus session and the clock live
 * here; a shell draws them. There are two shells -- a keyboard-first editor
 * and a phone -- and the whole point of this seam is that they share one
 * document, one set of storage keys and one implementation of every rule.
 * Anything that behaves differently on a phone is a decision, not an accident.
 */

const TICK_MS = 250;

/*
 * Placeholder, not a tutorial. Every line here is a task, so instructions
 * become task titles -- and a focus session then displays "press ⌘Enter to
 * start focusing" as the thing you are working on.
 */
export const STARTER_DOC = [
  "# TODAY",
  "Your first task",
  "Press ⌘/ to see the shortcuts",
  "",
  "# BACKLOG",
  "Something that can wait",
].join("\n");

/**
 * The document, as the shell that draws it can act on.
 *
 * The desktop implements this over a CodeMirror view and the phone over its
 * own rows; positions are character offsets into the text either way, which
 * is what lets one session controller drive both.
 */
export interface DocSurface {
  getDoc(): string;
  setDoc(doc: string, options?: { keepCursor?: boolean }): void;
  focus(): void;
  /** The focused tasks as they stand now, found by anchor and then by title. */
  locate(tasks: readonly string[]): FocusedTask[];
  /** Whether a focused task is empty only because it is being retyped. */
  isRewriting(): boolean;
  /** What a new session would run on, given where the user is. */
  candidates(): FocusedTask[];
  anchorTo(positions: readonly number[]): void;
  clearAnchor(): void;
  completeAt(positions: readonly number[]): void;
  /** Live anchor positions, saved beside the document. */
  anchors(): number[];
  restoreFocus(anchors: readonly number[], tasks: readonly string[]): void;
}

export interface SurfaceHooks {
  /** Call on every change to the text, however it was made. */
  onDocChange(doc: string): void;
  /** The document to open with. */
  initialDoc: string;
}

export function createCore(
  makeSurface: (hooks: SurfaceHooks) => DocSurface,
  options?: { starterDoc?: string },
) {
  /**
   * The URL names the pad. The root is always the local browser list; /happy
   * is the pad "happy", which keeps its own document, history and session.
   */
  const padId = padIdFromPath(window.location.pathname);

  /*
   * Sync used to be a single global toggle with its own key. Pads are
   * addressed by URL now, so that record is orphaned -- and it holds a
   * password, which should not linger.
   */
  try {
    window.localStorage.removeItem("sprintpad.sync");
  } catch {
    // Storage unavailable; nothing to clean up.
  }

  const backend = browserStorage(window.localStorage);
  const store = createStore(backend, padId ?? "");
  let settings: Settings = store.loadSettings();
  let snapshots: Snapshot[] = store.loadSnapshots();

  const notifier = createNotifier(() => settings.notifications);
  const chime = createChime(() => settings.sound);
  const music = createMusic(() => settings.musicVolume);

  const initialDoc = store.loadDoc() ?? options?.starterDoc ?? STARTER_DOC;
  /**
   * The last text this tab and storage agreed on: the candidate for the next
   * snapshot, and the common ancestor when another tab has written since.
   */
  let savedDoc = initialDoc;

  const tickListeners = new Set<() => void>();
  const statusListeners = new Set<(status: SyncStatus) => void>();

  /** The version history as it stands, another tab's additions included. */
  function currentSnapshots(): Snapshot[] {
    const stored = store.loadSnapshots();
    // Ours is the newer one when storage is full or unavailable, and then it
    // is all there is.
    const newest = (list: readonly Snapshot[]): number => list[list.length - 1]?.at ?? 0;
    if (newest(stored) >= newest(snapshots)) snapshots = stored;
    return snapshots;
  }

  function keepVersion(doc: string, options?: RecordOptions): void {
    const held = currentSnapshots();
    const next = recordSnapshot(held, doc, Date.now(), options);
    if (next === held) return;
    snapshots = next;
    store.saveSnapshots(next);
  }

  /**
   * Take in what another tab on this list has written since we last looked.
   *
   * Every tab holds the whole document and saves the whole document, so one
   * that had not noticed the other's edits wrote them out of existence with
   * its next keystroke. Now each tab takes them in as they are saved, and
   * looks once more before every save of its own, for a tab that was asleep
   * when they were made.
   *
   * The other tab has kept a version of what it replaced, so none is kept here.
   */
  function catchUp(): void {
    const stored = store.loadDoc();
    if (stored === null || stored === savedDoc) return;

    const mine = surface.getDoc();
    const merged = mergeKeepingBoth(savedDoc, mine, stored);
    savedDoc = stored;
    if (merged !== mine) surface.setDoc(merged, { keepCursor: true });
    // Nothing of our own to add: the other tab has saved this already, and
    // sending it to the pad is that tab's business too.
    if (merged === stored) {
      saveState.cancel();
      saveSessionPlace();
    }
  }

  // The focus anchor moves with every edit, so it is saved alongside the
  // document -- otherwise a reload would resume focus on a stale line.
  const saveState = debounce(() => {
    catchUp();
    const doc = surface.getDoc();
    if (doc !== savedDoc) {
      // Snapshot what is being replaced, not what replaces it: after a
      // destructive edit, the state worth having back is the one before it.
      keepVersion(savedDoc);
      store.saveDoc(doc);
      // Read back rather than assumed. A write can fail, and taking the older
      // text still in storage for another tab's edit would undo this one.
      savedDoc = store.loadDoc() ?? doc;
    }
    saveSessionPlace();
    if (sync.isUnlocked) pushToPad();
  }, 300);

  /**
   * Only while storage still holds this very session. Another tab may have
   * ended it or begun another, and that is not for this one to undo.
   */
  function saveSessionPlace(): void {
    const { session } = sessions;
    if (session === null || store.loadSession()?.id !== session.id) return;
    store.saveSession({ ...session, anchors: surface.anchors() });
  }

  const surface = makeSurface({
    initialDoc,
    onDocChange: () => {
      saveState();
      sessions.noteDocChange();
    },
  });

  /**
   * Restoring is itself an edit, so it lands in the undo history and the
   * current text becomes a snapshot in its own right -- restoring the wrong
   * version is recoverable too.
   */
  function restoreVersion(
    doc: string,
    options?: { keepCursor?: boolean; spaced?: boolean },
  ): void {
    // A restore the user asked for always keeps what it replaces. `spaced`
    // gives the ordinary three-minute spacing instead, for changes that merely
    // arrive -- see applyRemote below.
    keepVersion(surface.getDoc(), options?.spaced ? {} : { minGapMs: 0 });
    surface.setDoc(doc, options);
  }

  const sync = createPadSync({
    padId,
    store,
    // Stored before it is synced, and with other tabs' edits in it: they read
    // what was last synced from storage, and must find the document there too.
    getDoc: () => {
      saveState.flush();
      catchUp();
      return surface.getDoc();
    },
    /*
     * Arriving from another device is an edit like any other, and the text it
     * replaces becomes a version of its own -- but not unconditionally. The
     * history holds twelve, and with two busy devices and a twenty-second poll
     * a version per arrival filled it in minutes, evicting the hour-old state
     * it exists to give back. So arrivals that only add or tick are spaced like
     * typing; one that removes a task, which someone may well want to undo,
     * is always kept.
     */
    applyRemote: (doc) => {
      restoreVersion(doc, { keepCursor: true, spaced: !dropsContent(surface.getDoc(), doc) });
      saveState.flush();
    },
    onStatus: (status) => {
      // A pad unlocked just now is where the user is, and where a fresh
      // entry should bring them back to.
      if (padId !== null && sync.isUnlocked) rememberPlace(backend, padId);
      statusListeners.forEach((listen) => listen(status));
    },
  });

  const pushToPad = debounce(() => void sync.sync(), 1500);

  let askedForNotifications = false;

  const sessions = createSessionController({
    now: () => Date.now(),
    settings: () => settings,
    locate: (tasks) => surface.locate(tasks),
    isRewriting: () => surface.isRewriting(),
    candidates: () => surface.candidates(),
    anchorTo: (positions) => surface.anchorTo(positions),
    clearAnchor: () => {
      surface.clearAnchor();
      surface.focus();
    },
    completeAt: (positions) => surface.completeAt(positions),
    persist: (session) =>
      store.saveSession(session === null ? null : { ...session, anchors: surface.anchors() }),
    notify: (title, body) => notifier.notify(title, body),
    chime: () => chime.play(),
    unlockAudio: () => {
      // Once per visit. This runs on resuming as well as starting, and someone
      // who dismissed the permission prompt should not meet it on every resume.
      if (!askedForNotifications) {
        askedForNotifications = true;
        void notifier.request();
      }
      chime.prepare();
      // Inside the tap or keystroke, which is the only moment iOS allows it.
      // The music itself starts on the next tick, by which time it would not.
      if (settings.station !== null) music.unlock();
    },
  });

  /** What the player was told to do last, so it is only told once. */
  let musicWanted = false;

  /**
   * Music belongs to the session rather than to the app: it starts when you
   * start, and stops when you stop or take a break. The first start comes from
   * a click or a keystroke, which is what browsers require before any audio
   * plays at all -- so a session begun by hand unlocks every later one.
   */
  function followSession(kind: string): void {
    const shouldPlay = kind === "running" && settings.station !== null;
    if (shouldPlay === musicWanted) return;
    musicWanted = shouldPlay;
    if (shouldPlay) music.play(settings.station);
    else music.stop();
  }

  function tick(): void {
    sessions.tick();
    const view = sessions.view();
    followSession(view.kind);
    // A tab is a few dozen characters wide; a pasted address would fill it
    // and leave no room for the task it belongs to.
    document.title =
      view.kind === "running" || view.kind === "paused" || view.kind === "break"
        ? `${view.clock} — ${shortenLinksIn(view.task)}`
        : view.kind === "expired"
          ? // The moment the timer runs out is the moment you are most likely
            // in another tab -- so this is when the tab must not go quiet.
            `Time's up — ${shortenLinksIn(view.task)}`
          : "Sprintpad";
    tickListeners.forEach((listen) => listen());
  }

  return {
    padId,
    backend,
    surface,
    sessions,
    sync,
    music,
    restoreVersion,

    settings: () => settings,
    snapshots: currentSnapshots,

    updateSettings(patch: Partial<Settings>): void {
      settings = { ...settings, ...patch };
      store.saveSettings(settings);
      if (patch.musicVolume !== undefined) music.refreshVolume();
      tick();
    },

    /** Write anything pending to storage now. */
    flush: () => saveState.flush(),

    /** Called every clock tick, after the session has been advanced. */
    onTick(listen: () => void): void {
      tickListeners.add(listen);
    },

    onSyncStatus(listen: (status: SyncStatus) => void): void {
      statusListeners.add(listen);
    },

    /**
     * Start the clock and the network. Shells call this once they have drawn
     * themselves and subscribed, so the first tick has somewhere to land.
     */
    start(): void {
      // Where the user is, for the next time they open the app. A locked pad
      // is not somewhere to come back to: resuming it would be a password
      // prompt, so it changes nothing.
      if (padId === null) rememberPlace(backend, null);
      else if (sync.isUnlocked) rememberPlace(backend, padId);

      const stored = store.loadSession();
      sessions.restore(stored);
      if (stored) surface.restoreFocus(stored.anchors, stored.tasks);

      /*
       * Write anything pending the moment the page might go away. beforeunload
       * alone is not that moment on a phone: iOS rarely fires it, and an app
       * switched away from can be killed without another chance -- taking the
       * last few hundred milliseconds of typing with it. Hidden and pagehide
       * are the events that do fire.
       */
      const flushNow = (): void => {
        saveState.flush();
        if (sync.isUnlocked) pushToPad.flush();
      };
      window.addEventListener("beforeunload", flushNow);
      window.addEventListener("pagehide", flushNow);

      // A paused tab stops ticking; catching up on return is what keeps the
      // wall-clock timer honest.
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          flushNow();
          return;
        }
        catchUp();
        tick();
        if (sync.isUnlocked) void sync.sync();
      });

      // Another tab on this list has saved. Browsers tell every tab but the
      // one that wrote -- unless it was frozen, or restored from the back
      // button, which is what the looks on return and before saving are for.
      window.addEventListener("storage", (event) => {
        if (event.key === store.docKey) catchUp();
      });
      window.addEventListener("pageshow", (event) => {
        if (event.persisted) catchUp();
      });

      /*
       * Another device's edit has to be fetched -- the server pushes nothing
       * -- so a pad left open on a desk would otherwise show yesterday's list
       * until it was reloaded. Only while the tab is visible: a hidden one
       * catches up the moment it comes back, which the handler above does.
       *
       * A poll can only ever pull when this device has not touched the
       * document since its last sync; the moment it has, reconcile calls it a
       * push or a conflict. So this cannot overwrite anything typed here.
       */
      setInterval(() => {
        if (document.hidden || !sync.isUnlocked) return;
        void sync.sync({ quiet: true });
      }, 20_000);

      // A device just back online is the one most likely to be behind.
      window.addEventListener("online", () => {
        if (sync.isUnlocked) void sync.sync();
      });

      setInterval(tick, TICK_MS);
      tick();

      // The badge starts with whatever state the session opened in; onStatus
      // only speaks up when that changes.
      statusListeners.forEach((listen) => listen(sync.status));

      // Pick up anything another device wrote while this one was closed.
      if (sync.isUnlocked) void sync.sync();
    },
  };
}

export type AppCore = ReturnType<typeof createCore>;
