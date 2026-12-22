/**
 * The wiring around sync, exercised against a fake server. This layer had no
 * coverage and is where a silent data loss would actually happen.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "../data/storage";
import { fakeServer, memoryStorage } from "./fakeServer.testing";
import { createPadSync } from "./pad";

let server: ReturnType<typeof fakeServer>;

beforeEach(() => {
  server = fakeServer();
  vi.stubGlobal("fetch", server.handler);
});

afterEach(() => vi.unstubAllGlobals());

function harness(initialDoc: string, padId: string | null = "happy", backend = memoryStorage()) {
  let doc = initialDoc;
  const store = createStore(backend, padId ?? "");
  const applied: string[] = [];
  const statuses: string[] = [];
  const sync = createPadSync({
    padId,
    store,
    getDoc: () => doc,
    applyRemote: (next) => {
      doc = next;
      applied.push(next);
    },
    onStatus: (status) => void statuses.push(status.kind),
  });
  return {
    sync,
    store,
    applied,
    statuses,
    get doc() { return doc; },
    setDoc: (v: string) => (doc = v),
  };
}

describe("the root", () => {
  it("is local, and touches no network whatever happens", async () => {
    const { sync, store } = harness("one", null);
    expect(sync.status).toEqual({ kind: "local" });
    expect(sync.isUnlocked).toBe(false);
    await sync.sync();
    await sync.unlockWith("pw");
    expect(server.handler).not.toHaveBeenCalled();
    expect(store.loadCredentials()).toBeNull();
  });
});

describe("opening a pad", () => {
  it("starts locked until a password is given", () => {
    const { sync } = harness("one");
    expect(sync.status).toEqual({ kind: "locked" });
    expect(sync.isUnlocked).toBe(false);
  });

  it("creates the pad and uploads what is here", async () => {
    const { sync, store } = harness("# TODAY\nShip it");
    await sync.unlockWith("hunter2");

    expect(sync.isUnlocked).toBe(true);
    expect(sync.status).toMatchObject({ kind: "synced" });
    expect(store.loadCredentials()).not.toBeNull();
    expect(server.pads.size).toBe(1);
  });

  it("stores ciphertext, never the document", async () => {
    const { sync } = harness("# TODAY\nPay taxes");
    await sync.unlockWith("hunter2");
    expect(JSON.stringify([...server.pads.values()])).not.toContain("Pay taxes");
  });

  it("keeps each pad's document apart from the root's", () => {
    const backend = memoryStorage();
    createStore(backend, "").saveDoc("local list");
    createStore(backend, "happy").saveDoc("shared list");
    expect(createStore(backend, "").loadDoc()).toBe("local list");
    expect(createStore(backend, "happy").loadDoc()).toBe("shared list");
  });
});

describe("a second device", () => {
  it("opens the same pad with the same password", async () => {
    const first = harness("# TODAY\nFrom device A");
    await first.sync.unlockWith("hunter2");

    const second = harness("# TODAY\nUntouched starter");
    await second.sync.unlockWith("hunter2");

    expect(second.doc).toBe("# TODAY\nFrom device A");
  });

  it("refuses the wrong password and leaves the document alone", async () => {
    const first = harness("# TODAY\nSecret");
    await first.sync.unlockWith("right");

    const second = harness("# TODAY\nMine");
    await second.sync.unlockWith("wrong");

    expect(second.sync.isUnlocked).toBe(false);
    expect(second.store.loadCredentials()).toBeNull();
    expect(second.doc).toBe("# TODAY\nMine");
  });

  it("cannot overwrite a pad it does not know the password for", async () => {
    const owner = harness("owned");
    await owner.sync.unlockWith("right");

    // A stranger who guessed the name is refused at the door.
    const stranger = harness("vandalism");
    await stranger.sync.unlockWith("guessed");

    expect(stranger.sync.isUnlocked).toBe(false);
    expect(server.pads.size).toBe(1);
    await owner.sync.sync();
    expect(owner.sync.status).toMatchObject({ kind: "synced" });
  });
});

describe("keeping in step", () => {
  it("pushes a local edit", async () => {
    const { sync, setDoc } = harness("one");
    await sync.unlockWith("pw");
    const before = server.pads.get("happy")!.updatedAt;

    setDoc("one edited");
    await sync.sync();
    expect(server.pads.get("happy")!.updatedAt).toBeGreaterThan(before);
  });

  it("does nothing when neither side moved", async () => {
    const { sync } = harness("one");
    await sync.unlockWith("pw");
    const calls = server.handler.mock.calls.length;
    await sync.sync();
    // One read to check, and no write.
    expect(server.handler.mock.calls.length).toBe(calls + 1);
  });

  it("does not call a bare stamp change a conflict", async () => {
    const device = harness("one");
    await device.sync.unlockWith("pw");

    device.setDoc("changed here");
    // The stamp moved but the content did not; there is nothing to arbitrate.
    server.editRemotely("happy");
    await device.sync.sync();

    expect(device.sync.status).toMatchObject({ kind: "synced" });
    expect(device.doc).toBe("changed here");
  });
});

describe("when the network is down", () => {
  it("surfaces the failure and keeps the document", async () => {
    const { sync, doc } = harness("one");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await sync.unlockWith("pw");

    expect(sync.status).toMatchObject({ kind: "error" });
    expect(doc).toBe("one");
  });
});

describe("a connection that fails", () => {
  it("leaves the browser local, with nothing stored", async () => {
    const first = harness("# TODAY\nSecret");
    await first.sync.unlockWith("right");

    const second = harness("# TODAY\nMine");
    await second.sync.unlockWith("wrong");

    // Otherwise every later visit comes up in a broken sync state.
    expect(second.sync.isUnlocked).toBe(false);
    expect(second.store.loadCredentials()).toBeNull();
    expect(second.sync.status).toMatchObject({ kind: "error" });
  });

  it("leaves nothing stored when the server cannot be reached", async () => {
    const { sync, store } = harness("one");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await sync.unlockWith("pw");

    expect(sync.isUnlocked).toBe(false);
    expect(store.loadCredentials()).toBeNull();
  });

  it("does not disturb a pad that was already working", async () => {
    const { sync, store } = harness("one");
    await sync.unlockWith("pw");
    const working = store.loadCredentials();

    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await sync.unlockWith("pw");

    expect(sync.isUnlocked).toBe(true);
    expect(store.loadCredentials()).toEqual(working);
  });

  it("stores the pad only once a sync has actually succeeded", async () => {
    const { sync, store } = harness("one");
    expect(store.loadCredentials()).toBeNull();
    await sync.unlockWith("pw");
    expect(store.loadCredentials()).not.toBeNull();
  });
});

/**
 * The case the whole feature exists for, and the one that had no coverage:
 * two devices on one pad, where the second only learns of the first's edit
 * because something asked. Nothing is pushed from the server.
 */
describe("a pad open on two devices", () => {
  const PASSWORD = "correct horse battery staple";

  async function twoDevices(doc: string) {
    const phone = harness(doc);
    await phone.sync.unlockWith(PASSWORD);
    const desk = harness(doc);
    await desk.sync.unlockWith(PASSWORD);
    return { phone, desk };
  }

  it("picks up the other device's edit on a poll", async () => {
    const { phone, desk } = await twoDevices("shared start");

    phone.setDoc("written on the phone");
    await phone.sync.sync();

    expect(desk.doc).toBe("shared start");
    await desk.sync.sync({ quiet: true });
    expect(desk.doc).toBe("written on the phone");
    expect(desk.sync.status).toMatchObject({ kind: "synced" });
  });

  it("keeps polling in step over several rounds", async () => {
    const { phone, desk } = await twoDevices("one");

    for (const text of ["two", "three", "four"]) {
      phone.setDoc(text);
      await phone.sync.sync();
      await desk.sync.sync({ quiet: true });
      expect(desk.doc).toBe(text);
    }
  });

  it("never overwrites what this device has typed", async () => {
    const { phone, desk } = await twoDevices("shared start");

    phone.setDoc("phone wins?");
    await phone.sync.sync();
    desk.setDoc("no, the desk was mid-sentence");

    await desk.sync.sync({ quiet: true });
    expect(desk.doc).toBe("no, the desk was mid-sentence");
    expect(desk.sync.status).toEqual({ kind: "conflict" });
  });

  it("stays quiet on the badge when polling", async () => {
    const { desk } = await twoDevices("shared start");

    desk.statuses.length = 0;
    await desk.sync.sync({ quiet: true });
    expect(desk.statuses).not.toContain("working");

    desk.statuses.length = 0;
    await desk.sync.sync();
    expect(desk.statuses).toContain("working");
  });
});

/**
 * What happens when two devices really do disagree. Before this, the pad
 * simply stopped syncing and nothing in the app could unstick it.
 */
describe("settling a real disagreement", () => {
  const PASSWORD = "correct horse battery staple";

  async function diverged(base: string, mine: string, theirs: string) {
    const phone = harness(base);
    await phone.sync.unlockWith(PASSWORD);
    const desk = harness(base);
    await desk.sync.unlockWith(PASSWORD);

    phone.setDoc(theirs);
    await phone.sync.sync();
    desk.setDoc(mine);
    await desk.sync.sync();
    return { phone, desk };
  }

  it("merges edits that touch different lines, without asking", async () => {
    const { desk } = await diverged(
      "# TODAY\nShip it\nCall the bank",
      "# TODAY\nShip it\nCall the bank\nAdded at the desk",
      "# TODAY\n[x] Ship it\nCall the bank",
    );

    expect(desk.sync.status).toMatchObject({ kind: "synced" });
    expect(desk.doc).toContain("[x] Ship it");
    expect(desk.doc).toContain("Added at the desk");
    expect(desk.sync.standoff).toBeNull();
  });

  it("carries a merge back to the other device", async () => {
    const { phone, desk } = await diverged(
      "# TODAY\nShip it\nCall the bank",
      "# TODAY\nShip it\nCall the bank\nAdded at the desk",
      "# TODAY\n[x] Ship it\nCall the bank",
    );

    await phone.sync.sync({ quiet: true });
    expect(phone.doc).toBe(desk.doc);
  });

  it("asks when both devices rewrote the same line", async () => {
    const { desk } = await diverged(
      "# TODAY\nCall the bank",
      "# TODAY\nCall the bank about the mortgage",
      "# TODAY\nCall the bank before noon",
    );

    expect(desk.sync.status).toEqual({ kind: "conflict" });
    expect(desk.sync.standoff).toEqual({
      mine: "# TODAY\nCall the bank about the mortgage",
      theirs: "# TODAY\nCall the bank before noon",
    });
    // Nothing is touched until a person chooses.
    expect(desk.doc).toBe("# TODAY\nCall the bank about the mortgage");
  });

  it("keeps both lists when asked, losing nothing", async () => {
    const { desk } = await diverged(
      "# TODAY\nCall the bank",
      "# TODAY\nCall the bank about the mortgage",
      "# TODAY\nCall the bank before noon",
    );

    await desk.sync.resolve("both");

    expect(desk.sync.status).toMatchObject({ kind: "synced" });
    expect(desk.doc).toContain("Call the bank about the mortgage");
    expect(desk.doc).toContain("Call the bank before noon");
    expect(desk.doc).toContain("# FROM THE OTHER DEVICE");
    expect(desk.sync.standoff).toBeNull();
  });

  it("can keep just this device, or just the other", async () => {
    const kept = await diverged(
      "# TODAY\nCall the bank",
      "# TODAY\nCall the bank about the mortgage",
      "# TODAY\nCall the bank before noon",
    );
    await kept.desk.sync.resolve("local");
    expect(kept.desk.doc).toBe("# TODAY\nCall the bank about the mortgage");

    const taken = await diverged(
      "# TODAY\nPay rent",
      "# TODAY\nPay rent today",
      "# TODAY\nPay rent tomorrow",
    );
    await taken.desk.sync.resolve("remote");
    expect(taken.desk.doc).toBe("# TODAY\nPay rent tomorrow");
  });

  it("stops being a conflict once it is settled", async () => {
    const { desk } = await diverged(
      "# TODAY\nCall the bank",
      "# TODAY\nCall the bank about the mortgage",
      "# TODAY\nCall the bank before noon",
    );

    await desk.sync.resolve("both");
    await desk.sync.sync({ quiet: true });
    expect(desk.sync.status).toMatchObject({ kind: "synced" });
  });
});

describe("a sync that half finished", () => {
  const PASSWORD = "correct horse battery staple";
  const count = (doc: string, line: string) => doc.split("\n").filter((l) => l === line).length;

  /** The next PUT reaches the server, but its answer never comes back. */
  function loseNextPutResponse() {
    const real = server.handler.getMockImplementation()!;
    let lost = false;
    server.handler.mockImplementation(async (input, init) => {
      const response = await real(input, init);
      if (init?.method === "PUT" && !lost) {
        lost = true;
        throw new TypeError("Failed to fetch");
      }
      return response;
    });
  }

  /** The next PUT never reaches the server at all. */
  function failNextPut() {
    const real = server.handler.getMockImplementation()!;
    let failed = false;
    server.handler.mockImplementation(async (input, init) => {
      if (init?.method === "PUT" && !failed) {
        failed = true;
        throw new TypeError("Failed to fetch");
      }
      return real(input, init);
    });
  }

  it("does not repeat a line when the server kept a write whose answer was lost", async () => {
    const desk = harness("# TODAY\nShip it");
    await desk.sync.unlockWith(PASSWORD);

    desk.setDoc("# TODAY\nShip it\nBuy milk");
    loseNextPutResponse();
    await desk.sync.sync();
    expect(desk.sync.status).toMatchObject({ kind: "error" });

    await desk.sync.sync();
    expect(desk.sync.status).toMatchObject({ kind: "synced" });
    expect(count(desk.doc, "Buy milk")).toBe(1);
    expect(desk.applied).toEqual([]);
  });

  it("does not repeat the other device's lines when a merge failed to upload", async () => {
    const base = "# TODAY\nShip it\nCall the bank";
    const phone = harness(base);
    await phone.sync.unlockWith(PASSWORD);
    const desk = harness(base);
    await desk.sync.unlockWith(PASSWORD);

    phone.setDoc(`${base}\nFrom the phone`);
    await phone.sync.sync();

    desk.setDoc(`${base}\nFrom the desk`);
    failNextPut();
    await desk.sync.sync();
    expect(desk.sync.status).toMatchObject({ kind: "error" });
    // The merge was applied here before the upload failed.
    expect(desk.doc).toContain("From the phone");

    await desk.sync.sync();
    expect(desk.sync.status).toMatchObject({ kind: "synced" });
    expect(count(desk.doc, "From the phone")).toBe(1);
    expect(count(desk.doc, "From the desk")).toBe(1);

    await phone.sync.sync({ quiet: true });
    expect(phone.doc).toBe(desk.doc);
  });
});

describe("two tabs on one pad", () => {
  /** Two tabs share one browser's storage, and so one set of credentials. */
  async function twoTabs(doc: string) {
    const backend = memoryStorage();
    const a = harness(doc, "happy", backend);
    await a.sync.unlockWith("hunter2");
    const b = harness(doc, "happy", backend);
    await b.sync.sync();
    server.handler.mockClear();
    return { a, b };
  }
  const writes = () => server.handler.mock.calls.filter(([, init]) => init?.method === "PUT").length;
  const onServer = async () => {
    const reader = harness("");
    await reader.sync.unlockWith("hunter2");
    return reader.doc;
  };

  it("does not mistake the other tab's sync for a conflict", async () => {
    const { a, b } = await twoTabs("Buy");
    a.setDoc("Buy milk");
    await a.sync.sync();
    // The rest of the word, typed in A and taken in by B through storage,
    // before A has sent it. B last synced before either.
    a.setDoc("Buy milk and eggs");
    b.setDoc("Buy milk and eggs");
    await b.sync.sync();

    expect(b.sync.status.kind).toBe("synced");
    expect(b.statuses).not.toContain("conflict");
    expect(await onServer()).toBe("Buy milk and eggs");
    await a.sync.sync();
    expect(a.sync.status.kind).toBe("synced");
  });

  it("has nothing to send for what the other tab already sent", async () => {
    const { a, b } = await twoTabs("Buy");
    a.setDoc("Buy milk");
    await a.sync.sync();
    b.setDoc("Buy milk");
    await b.sync.sync();
    expect(writes()).toBe(1);
    expect(b.applied).toEqual([]);
  });

  it("never puts back what the server said before the other tab saved", async () => {
    const { a, b } = await twoTabs("Buy");
    // B asks; before the answer is in, A saves and B takes A's text in.
    const answer = server.handler.getMockImplementation()!;
    server.handler.mockImplementationOnce(async (input, init) => {
      const old = await answer(input, init);
      a.setDoc("Buy milk");
      await a.sync.sync();
      b.setDoc("Buy milk");
      return old;
    });
    await b.sync.sync();
    expect(b.doc).toBe("Buy milk");
    expect(await onServer()).toBe("Buy milk");
  });

  it("looks again when another device saves between the read and the write", async () => {
    const first = harness("one\ntwo");
    await first.sync.unlockWith("hunter2");
    const second = harness("");
    await second.sync.unlockWith("hunter2");

    first.setDoc("one\ntwo\nfrom the first");
    second.setDoc("zero\none\ntwo");
    const answer = server.handler.getMockImplementation()!;
    server.handler.mockImplementationOnce(async (input, init) => {
      const old = await answer(input, init);
      await second.sync.sync();
      return old;
    });
    await first.sync.sync();
    expect(first.sync.status.kind).toBe("synced");
    expect(first.doc).toBe("zero\none\ntwo\nfrom the first");
  });
});
