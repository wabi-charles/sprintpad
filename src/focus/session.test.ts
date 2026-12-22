import { describe, expect, it } from "vitest";
import {
  beginBreak,
  beginSession,
  expireIfDue,
  fromPersisted,
  isBreakOver,
  keepWorking,
  pauseSession,
  resumeSession,
  togglePause,
  totalFocusedSec,
} from "./session";

const T0 = 1_700_000_000_000;
const sec = (n: number) => T0 + n * 1000;

const start = (durationSec = 3000) =>
  beginSession({ tasks: ["Claude data setup"], anchors: [12], mode: "countdown", durationSec, now: T0 });

describe("beginSession", () => {
  it("starts running with the timer already going", () => {
    const session = start();
    expect(session.phase).toBe("running");
    expect(session.timer.running).toBe(true);
    expect(session.bankedSec).toBe(0);
    expect(totalFocusedSec(session, sec(60))).toBe(60);
  });
});

describe("pause and resume", () => {
  it("holds the focus total steady while paused", () => {
    const paused = pauseSession(start(), sec(60));
    expect(paused.phase).toBe("paused");
    expect(totalFocusedSec(paused, sec(600))).toBe(60);
  });

  it("resumes accruing", () => {
    const resumed = resumeSession(pauseSession(start(), sec(60)), sec(600));
    expect(totalFocusedSec(resumed, sec(630))).toBe(90);
  });

  it("toggles both ways", () => {
    const paused = togglePause(start(), sec(60));
    expect(paused.phase).toBe("paused");
    expect(togglePause(paused, sec(90)).phase).toBe("running");
  });

  it("will not resume a session that expired", () => {
    const expired = expireIfDue(start(60), sec(60));
    expect(resumeSession(expired, sec(90)).phase).toBe("expired");
  });
});

describe("expiry", () => {
  it("moves to expired once the timer is up and stops the clock", () => {
    const expired = expireIfDue(start(60), sec(60));
    expect(expired.phase).toBe("expired");
    expect(totalFocusedSec(expired, sec(600))).toBe(60);
  });

  it("counts only the timer's length when the laptop slept through the end", () => {
    const asleep = start(3000);
    const morning = sec(8 * 3600);
    // Before the first tick after waking as well as after it.
    expect(totalFocusedSec(asleep, morning)).toBe(3000);
    const expired = expireIfDue(asleep, morning);
    expect(expired.phase).toBe("expired");
    expect(totalFocusedSec(expired, morning)).toBe(3000);
    expect(keepWorking(expired, "countdown", 3000, morning).bankedSec).toBe(3000);
    expect(beginBreak(expired, 600, morning).bankedSec).toBe(3000);
  });

  it("does not cap a session that counts up, which has no length", () => {
    const open = beginSession({ tasks: ["t"], anchors: [1], mode: "countup", durationSec: 0, now: T0 });
    expect(totalFocusedSec(open, sec(4000))).toBe(4000);
  });

  it("does nothing before the timer is up", () => {
    expect(expireIfDue(start(60), sec(59)).phase).toBe("running");
  });

  it("leaves a paused session alone", () => {
    const paused = pauseSession(start(60), sec(10));
    expect(expireIfDue(paused, sec(600)).phase).toBe("paused");
  });
});

describe("keep working", () => {
  it("banks the first segment and keeps counting into the second", () => {
    const expired = expireIfDue(start(60), sec(60));
    const again = keepWorking(expired, "countdown", 60, sec(60));
    expect(again.phase).toBe("running");
    expect(again.bankedSec).toBe(60);
    expect(totalFocusedSec(again, sec(90))).toBe(90);
  });

  it("can switch to counting up", () => {
    const expired = expireIfDue(start(60), sec(60));
    const again = keepWorking(expired, "countup", 0, sec(60));
    expect(again.timer.mode).toBe("countup");
    expect(totalFocusedSec(again, sec(660))).toBe(660);
  });
});

describe("breaks", () => {
  it("does not count break time as focus", () => {
    const expired = expireIfDue(start(60), sec(60));
    const resting = beginBreak(expired, 600, sec(60));
    expect(resting.phase).toBe("break");
    expect(totalFocusedSec(resting, sec(400))).toBe(60);
  });

  it("reports when the break is over", () => {
    const resting = beginBreak(expireIfDue(start(60), sec(60)), 600, sec(60));
    expect(isBreakOver(resting, sec(500))).toBe(false);
    expect(isBreakOver(resting, sec(660))).toBe(true);
  });

  it("resumes focus after a break without losing the banked time", () => {
    const resting = beginBreak(expireIfDue(start(60), sec(60)), 600, sec(60));
    const back = keepWorking(resting, "countdown", 3000, sec(660));
    expect(back.bankedSec).toBe(60);
    expect(totalFocusedSec(back, sec(720))).toBe(120);
  });

  it("stays a break through pause and resume, and holds the break clock", () => {
    const resting = beginBreak(expireIfDue(start(60), sec(60)), 600, sec(60));
    const held = togglePause(resting, sec(160));
    expect(held.phase).toBe("break");
    expect(held.timer.running).toBe(false);
    // Paused at 100s into a 600s break; an hour later it is still not over.
    expect(isBreakOver(held, sec(3760))).toBe(false);

    const back = togglePause(held, sec(3760));
    expect(back.phase).toBe("break");
    expect(back.timer.running).toBe(true);
    expect(totalFocusedSec(back, sec(3800))).toBe(60);
    expect(isBreakOver(back, sec(4259))).toBe(false);
    expect(isBreakOver(back, sec(4260))).toBe(true);
  });
});

describe("fromPersisted", () => {
  it("defaults banked time when it is missing or invalid", () => {
    const session = start();
    const { bankedSec: _drop, ...withoutBanked } = session;
    expect(fromPersisted(withoutBanked).bankedSec).toBe(0);
    expect(fromPersisted({ ...session, bankedSec: -5 }).bankedSec).toBe(0);
  });

  it("keeps a valid banked total", () => {
    expect(fromPersisted({ ...start(), bankedSec: 120 }).bankedSec).toBe(120);
  });
});
