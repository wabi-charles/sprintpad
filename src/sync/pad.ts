import type { PadCredentials, Store } from "../data/storage";
import {
  WrongPassword,
  decryptPad,
  derivePadKeys,
  encryptPad,
  randomSalt,
  type PadKeys,
} from "./crypto";
import { SYNC_ENDPOINT } from "./endpoint";
import { RemoteMovedOn, SyncUnavailable, WriteRefused, createRemote } from "./remote";
import { mergeDocs } from "./merge";
import { reconcile } from "./reconcile";

/**
 * Sync for the pad named by the URL.
 *
 * The root is never a pad: a plain load of the site is the local browser list,
 * and nothing here runs. `/happy` is the pad "happy", which needs its password
 * before it can be opened.
 */

export type SyncStatus =
  | { kind: "local" }
  | { kind: "locked" }
  | { kind: "working" }
  | { kind: "synced"; at: number }
  | { kind: "conflict" }
  | { kind: "error"; detail: string };

export interface PadSyncHooks {
  /** The pad the URL names, or null at the root. */
  padId: string | null;
  store: Store;
  getDoc(): string;
  applyRemote(doc: string): void;
  onStatus(status: SyncStatus): void;
}

export function createPadSync(hooks: PadSyncHooks) {
  const padId = hooks.padId;
  let credentials: PadCredentials | null = padId === null ? null : hooks.store.loadCredentials();
  let keys: PadKeys | null = null;
  let status: SyncStatus =
    padId === null ? { kind: "local" } : credentials === null ? { kind: "locked" } : { kind: "working" };
  let running = false;
  let again = false;
  /** Both sides of a conflict no merge could settle, kept for the prompt. */
  let standoff: { mine: string; theirs: string } | null = null;

  function setStatus(next: SyncStatus): void {
    status = next;
    hooks.onStatus(next);
  }

  async function unlock(): Promise<PadKeys> {
    if (keys) return keys;
    if (!credentials) throw new SyncUnavailable("this pad is locked");
    keys = await derivePadKeys(credentials.password, credentials.salt);
    return keys;
  }

  /**
   * Take up a sync another tab on this pad has finished since our last one.
   *
   * Tabs share one document through storage, so they have to share what it was
   * last agreed to be as well. Judged against a stamp from before the other
   * tab's sync, text that is already on the server looks like an edit made
   * here, and the two versions of it like a conflict.
   *
   * Always read before the document: whoever syncs stores the document first,
   * so the document read after this is at least as new.
   */
  function adoptNewerSync(): boolean {
    if (!credentials?.lastSynced) return false;
    const stored = hooks.store.loadCredentials();
    if (!stored?.lastSynced) return false;
    if (stored.salt !== credentials.salt || stored.password !== credentials.password) return false;
    if (stored.lastSynced.updatedAt <= credentials.lastSynced.updatedAt) return false;
    credentials = { ...credentials, lastSynced: stored.lastSynced };
    return true;
  }

  async function runOnce(): Promise<void> {
    if (padId === null || !credentials) return;
    const remote = createRemote(SYNC_ENDPOINT);
    const derived = await unlock();

    adoptNewerSync();
    const stored = await remote.get(padId);
    // Another tab synced while we were asking, so the answer may already be
    // out of date. Ask again rather than act on it.
    if (adoptNewerSync()) {
      again = true;
      return;
    }
    const localDoc = hooks.getDoc();
    const decision = reconcile(localDoc, credentials.lastSynced, stored?.updatedAt ?? null);

    if (decision.kind === "idle") {
      setStatus({ kind: "synced", at: credentials.lastSynced?.updatedAt ?? Date.now() });
      return;
    }
    if (decision.kind === "conflict") {
      // Both devices changed the pad, which is not the same as disagreeing.
      // The ancestor is on hand, so try to work it out before asking.
      const theirDoc = stored ? await decryptPad(derived.encryption, stored.payload) : "";

      // The server already holds exactly this document: most likely this
      // device's own last write, which landed but whose answer never came
      // back. There is nothing to merge, only a stamp to catch up on.
      if (stored && theirDoc === localDoc) {
        standoff = null;
        credentials = { ...credentials, lastSynced: { doc: theirDoc, updatedAt: stored.updatedAt } };
        hooks.store.saveCredentials(credentials);
        setStatus({ kind: "synced", at: stored.updatedAt });
        return;
      }

      const merged = mergeDocs(credentials.lastSynced!.doc, localDoc, theirDoc);

      if (merged.kind === "conflict") {
        standoff = { mine: localDoc, theirs: theirDoc };
        setStatus({ kind: "conflict" });
        return;
      }

      standoff = null;
      hooks.applyRemote(merged.doc);
      const payload = await encryptPad(derived.encryption, credentials.salt, merged.doc);
      const at = await remote.put(padId, payload, stored?.updatedAt ?? null, derived.writeToken);
      credentials = { ...credentials, lastSynced: { doc: merged.doc, updatedAt: at } };
      hooks.store.saveCredentials(credentials);
      setStatus({ kind: "synced", at });
      return;
    }

    if (decision.kind === "pull") {
      if (!stored) return;
      const doc = await decryptPad(derived.encryption, stored.payload);
      hooks.applyRemote(doc);
      credentials = { ...credentials, lastSynced: { doc, updatedAt: stored.updatedAt } };
      hooks.store.saveCredentials(credentials);
      setStatus({ kind: "synced", at: stored.updatedAt });
      return;
    }

    const payload = await encryptPad(derived.encryption, credentials.salt, localDoc);
    const updatedAt = await remote.put(padId, payload, stored?.updatedAt ?? null, derived.writeToken);
    credentials = { ...credentials, lastSynced: { doc: localDoc, updatedAt } };
    hooks.store.saveCredentials(credentials);
    setStatus({ kind: "synced", at: updatedAt });
  }

  /**
   * `quiet` is for the poll that runs on a timer: it still reports whatever it
   * finds, but it does not announce itself first. Otherwise the badge would
   * blink through "Syncing…" every few seconds on a pad nobody is touching.
   */
  async function sync(options?: { quiet?: boolean }): Promise<void> {
    if (padId === null || !credentials) return;
    if (running) {
      again = true;
      return;
    }

    running = true;
    if (!options?.quiet) setStatus({ kind: "working" });
    try {
      let retries = 0;
      do {
        again = false;
        try {
          await runOnce();
        } catch (error) {
          // Somebody saved between this tab's read and its write. Look again
          // rather than calling it a conflict: usually the two merge.
          if (error instanceof RemoteMovedOn && retries++ < 2) {
            again = true;
            continue;
          }
          throw error;
        }
      } while (again);
    } catch (error) {
      // A wrong password and a pad that answers to a different one are the
      // same thing from here: you cannot get in, and the reason does not help.
      if (error instanceof WrongPassword || error instanceof WriteRefused) {
        setStatus({ kind: "error", detail: "Wrong password" });
      } else if (error instanceof RemoteMovedOn) setStatus({ kind: "conflict" });
      else if (error instanceof SyncUnavailable) setStatus({ kind: "error", detail: error.message });
      else setStatus({ kind: "error", detail: "Sync failed" });
    } finally {
      running = false;
    }
  }

  return {
    get padId(): string | null {
      return padId;
    },

    /** True once this pad has been opened on this device. */
    get isUnlocked(): boolean {
      return padId !== null && credentials !== null;
    },

    get status(): SyncStatus {
      return status;
    },

    /** The two documents a merge could not reconcile, while that is unsettled. */
    get standoff(): { mine: string; theirs: string } | null {
      return standoff;
    },

    /**
     * Open the pad with a password.
     *
     * Nothing is stored until a sync actually succeeds, so a wrong password
     * leaves the browser exactly as it was rather than wedging every later
     * load in a state that needs repairing.
     */
    async unlockWith(password: string): Promise<void> {
      if (padId === null) return;
      const previous = credentials;

      credentials = { salt: randomSalt(), password, lastSynced: null };
      keys = null;

      // An existing pad's salt must be adopted, or the password derives a
      // different key and nothing it holds can be opened.
      try {
        const stored = await createRemote(SYNC_ENDPOINT).get(padId);
        if (stored) credentials = { ...credentials, salt: stored.payload.salt };
      } catch {
        // Offline; the sync below reports it and rolls back.
      }

      await sync();
      if (status.kind !== "synced") {
        credentials = previous;
        keys = null;
        hooks.store.saveCredentials(previous);
      }
    },

    /**
     * Settle a conflict a merge could not.
     *
     * "both" is the default the UI offers, and the only one that cannot lose
     * work: this is a text editor, so the fastest way to reconcile two lists
     * is to be shown both and edit them together.
     */
    async resolve(keep: "local" | "remote" | "both"): Promise<void> {
      if (padId === null || !credentials) return;
      const remote = createRemote(SYNC_ENDPOINT);
      const derived = await unlock();
      setStatus({ kind: "working" });

      try {
        const stored = await remote.get(padId);
        const theirDoc = stored ? await decryptPad(derived.encryption, stored.payload) : "";

        if (keep === "remote") {
          if (!stored) return;
          hooks.applyRemote(theirDoc);
          credentials = { ...credentials, lastSynced: { doc: theirDoc, updatedAt: stored.updatedAt } };
          hooks.store.saveCredentials(credentials);
          standoff = null;
          setStatus({ kind: "synced", at: stored.updatedAt });
          return;
        }

        const localDoc = hooks.getDoc();
        const doc = keep === "both" ? joinBothSides(localDoc, theirDoc) : localDoc;
        if (keep === "both") hooks.applyRemote(doc);

        const payload = await encryptPad(derived.encryption, credentials.salt, doc);
        const updatedAt = await remote.put(padId, payload, null, derived.writeToken);
        credentials = { ...credentials, lastSynced: { doc, updatedAt } };
        hooks.store.saveCredentials(credentials);
        standoff = null;
        setStatus({ kind: "synced", at: updatedAt });
      } catch (error) {
        setStatus({
          kind: "error",
          detail: error instanceof Error ? error.message : "Sync failed",
        });
      }
    },

    sync,
  };
}

/** Both lists, one after the other, with a header saying where the second came from. */
export function joinBothSides(mine: string, theirs: string): string {
  if (theirs.trim() === "") return mine;
  if (mine.trim() === "") return theirs;
  return `${mine.replace(/\n+$/, "")}\n\n# FROM THE OTHER DEVICE\n${theirs.replace(/^\n+/, "")}`;
}

export type PadSync = ReturnType<typeof createPadSync>;
