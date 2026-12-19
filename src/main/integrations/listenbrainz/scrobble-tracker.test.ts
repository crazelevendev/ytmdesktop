import { describe, expect, it } from "vitest";
import ScrobbleTracker, {
  getRequiredListenSeconds,
  MAX_TICK_GAP_MS,
  ScrobbleAction,
  TrackedTrack,
} from "./scrobble-tracker";

const SONG: TrackedTrack = { id: "song", durationSeconds: 180 }; // 3 min: threshold is 90 s
const LONG_SONG: TrackedTrack = { id: "long", durationSeconds: 600 }; // 10 min: threshold is 240 s

/**
 * Simulates the player sending one update per second.
 * Returns the new time and every action, with the second at which it happened.
 */
function run(
  tracker: ScrobbleTracker,
  track: TrackedTrack | null,
  playing: boolean,
  startMs: number,
  seconds: number,
) {
  const actions: { at: number; action: ScrobbleAction }[] = [];
  let now = startMs;
  for (let i = 0; i <= seconds; i++) {
    now = startMs + i * 1000;
    for (const action of tracker.update(track, playing, now))
      actions.push({ at: i, action });
  }
  return { now, actions };
}

function count(actions: { action: ScrobbleAction }[], action: ScrobbleAction) {
  return actions.filter((a) => a.action === action).length;
}

describe("getRequiredListenSeconds", () => {
  it("is half of the track for short tracks", () => {
    expect(getRequiredListenSeconds(180)).toBe(90);
  });

  it("is 4 minutes at most", () => {
    expect(getRequiredListenSeconds(600)).toBe(240);
    expect(getRequiredListenSeconds(480)).toBe(240);
  });
});

describe("ScrobbleTracker", () => {
  it("sends playing_now when the track starts playing", () => {
    const tracker = new ScrobbleTracker();
    expect(tracker.update(SONG, false, 0)).toEqual([]);
    expect(tracker.update(SONG, true, 1000)).toEqual(["now-playing"]);
    expect(tracker.startedAt).toBe(1000);
  });

  it("submits when half of the track has been listened to", () => {
    const tracker = new ScrobbleTracker();
    const { actions } = run(tracker, SONG, true, 0, 120);
    expect(actions).toEqual([
      { at: 0, action: "now-playing" },
      { at: 90, action: "submit" },
    ]);
  });

  it("submits after 4 minutes for long tracks", () => {
    const tracker = new ScrobbleTracker();
    const { actions } = run(tracker, LONG_SONG, true, 0, 300);
    expect(actions.find((a) => a.action === "submit")?.at).toBe(240);
  });

  it("never sends anything for tracks shorter than 30 seconds", () => {
    const tracker = new ScrobbleTracker();
    const { actions } = run(
      tracker,
      { id: "short", durationSeconds: 29 },
      true,
      0,
      60,
    );
    expect(actions).toEqual([]);
  });

  it("accepts a track of exactly 30 seconds", () => {
    const tracker = new ScrobbleTracker();
    const { actions } = run(
      tracker,
      { id: "thirty", durationSeconds: 30 },
      true,
      0,
      30,
    );
    expect(actions).toEqual([
      { at: 0, action: "now-playing" },
      { at: 15, action: "submit" },
    ]);
  });

  it("submits only once per playback", () => {
    const tracker = new ScrobbleTracker();
    const { actions } = run(tracker, SONG, true, 0, 180);
    expect(count(actions, "submit")).toBe(1);
    expect(count(actions, "now-playing")).toBe(1);
  });

  it("does not count paused time", () => {
    const tracker = new ScrobbleTracker();
    let r = run(tracker, SONG, true, 0, 60); // 60 s listened
    r = run(tracker, SONG, false, r.now + 1000, 600); // 10 min paused
    expect(count(r.actions, "submit")).toBe(0);

    r = run(tracker, SONG, true, r.now + 1000, 29); // 89 s listened
    expect(count(r.actions, "submit")).toBe(0);
    r = run(tracker, SONG, true, r.now + 1000, 1); // 90 s listened
    expect(count(r.actions, "submit")).toBe(1);
  });

  it("does not send playing_now again after a pause", () => {
    const tracker = new ScrobbleTracker();
    let r = run(tracker, SONG, true, 0, 10);
    r = run(tracker, SONG, false, r.now + 1000, 10);
    r = run(tracker, SONG, true, r.now + 1000, 10);
    expect(count(r.actions, "now-playing")).toBe(0);
    expect(tracker.startedAt).toBe(0);
  });

  it("does not count a seek to the end of the track as listening time", () => {
    // The tracker measures real time spent playing, not the player position.
    // Seeking to 2:50 after 10 s of listening is still 10 s of listening.
    const tracker = new ScrobbleTracker();
    const { actions } = run(tracker, SONG, true, 0, 10);
    expect(count(actions, "submit")).toBe(0);
    expect(tracker.listenedSeconds).toBe(10);
  });

  it("limits the time counted for a long gap between updates (sleep)", () => {
    const tracker = new ScrobbleTracker();
    tracker.update(SONG, true, 0);
    tracker.update(SONG, true, 60 * 60 * 1000); // one hour later
    expect(tracker.listenedSeconds).toBe(MAX_TICK_GAP_MS / 1000);
  });

  it("does not count time while no usable track is given (ad, missing metadata)", () => {
    const tracker = new ScrobbleTracker();
    let r = run(tracker, SONG, true, 0, 60);
    r = run(tracker, null, true, r.now + 1000, 120);
    expect(r.actions).toEqual([]);
    expect(tracker.listenedSeconds).toBe(60);
  });

  it("can submit the same track again after a reset (repeat)", () => {
    const tracker = new ScrobbleTracker();
    let r = run(tracker, SONG, true, 0, 180);
    expect(count(r.actions, "submit")).toBe(1);

    tracker.reset();
    r = run(tracker, SONG, true, r.now + 1000, 180);
    expect(count(r.actions, "now-playing")).toBe(1);
    expect(count(r.actions, "submit")).toBe(1);
    expect(tracker.startedAt).toBe(181000);
  });

  it("does not submit the same track again without a reset", () => {
    const tracker = new ScrobbleTracker();
    let r = run(tracker, SONG, true, 0, 180);
    r = run(tracker, SONG, true, r.now + 1000, 180);
    expect(count(r.actions, "submit")).toBe(0);
  });

  it("starts a new playback when the track changes", () => {
    const tracker = new ScrobbleTracker();
    let r = run(tracker, SONG, true, 0, 60); // not submitted
    r = run(tracker, LONG_SONG, true, r.now + 1000, 10);
    expect(count(r.actions, "now-playing")).toBe(1);
    expect(tracker.listenedSeconds).toBe(10);
  });
});
