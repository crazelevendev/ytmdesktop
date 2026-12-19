/**
 * Tests the ListenBrainz integration from player state to HTTP requests.
 * Electron, the app services and the network are replaced by fakes.
 */
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PlayerSignal,
  PlayerState,
  VideoState,
} from "~shared/playerstatestore/types";

const TOKEN = "secret-token-1234";

// ---- Fakes for Electron and the app services ----

const fakes = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  memory: {} as Record<string, unknown>,
  queueFile: {} as Record<string, unknown>,
  logs: [] as string[],
}));

vi.mock("electron", () => ({
  app: { getVersion: () => "2.1.0", getPath: () => "/tmp" },
  ipcMain: { handle: vi.fn() },
  safeStorage: {
    decryptStringAsync: async (buffer: Buffer) => ({
      result: buffer.toString("utf8"),
    }),
  },
}));

vi.mock("conf", () => ({
  default: class {
    constructor(options: { defaults: Record<string, unknown> }) {
      // Like the real conf: defaults only fill the missing keys
      for (const [key, value] of Object.entries(options.defaults)) {
        if (!(key in fakes.queueFile))
          fakes.queueFile[key] = structuredClone(value);
      }
    }
    get(key: string) {
      return structuredClone(fakes.queueFile[key]);
    }
    set(key: string, value: unknown) {
      fakes.queueFile[key] = structuredClone(value);
    }
  },
}));

vi.mock("electron-log", () => {
  const record = (...args: unknown[]) => {
    fakes.logs.push(args.map((a) => String(a)).join(" "));
  };
  return { default: { info: record, warn: record, error: record } };
});

vi.mock("../../services/servicehost", () => ({
  ServiceHost: { INJECT: Symbol("INJECT") },
}));
vi.mock("../../services/integrationmanager", () => ({
  default: {
    ENABLE: Symbol("ENABLE"),
    DISABLE: Symbol("DISABLE"),
    SETUP: Symbol("SETUP"),
  },
}));
vi.mock("../../services/ytmviewmanager", () => ({ default: class {} }));
vi.mock("../../services/service", () => ({ default: class {} }));
vi.mock("../../services/configstore", () => ({
  default: class {
    get(key: string) {
      return fakes.config[key];
    }
  },
}));
vi.mock("../../services/memorystore", () => ({
  default: class {
    get(key: string) {
      return fakes.memory[key];
    }
    set(key: string, value: unknown) {
      fakes.memory[key] = value;
    }
  },
}));
vi.mock("../../services/playerstatestore", async () => {
  const { EventEmitter } = await import("node:events");
  return { default: class extends EventEmitter {} };
});

// Imported after the mocks
const { default: ListenBrainz } = await import("./index");
const { default: ConfigStore } = await import("../../services/configstore");
const { default: MemoryStore } = await import("../../services/memorystore");
const { default: PlayerStateStore } =
  await import("../../services/playerstatestore");
const { ServiceHost } = await import("../../services/servicehost");
const { default: IntegrationManager } =
  await import("../../services/integrationmanager");

// ---- Helpers ----

type Request = { url: string; init: RequestInit; body: any };
let requests: Request[] = [];
let online = true;

function state(
  trackState: VideoState,
  id = "abc",
  durationSeconds = 180,
): PlayerState {
  return {
    videoDetails: {
      album: "The Album",
      albumId: null,
      author: "The Artist",
      channelId: "",
      durationSeconds,
      thumbnails: [],
      title: "The Song",
      id,
      likeStatus: -1,
      videoType: 0,
      isLive: false,
    },
    playlistId: null,
    trackState,
    queue: null,
    videoProgress: 0,
    volume: 100,
    muted: false,
    adPlaying: false,
    hasFullMetadata: true,
  } as PlayerState;
}

function submitted(type: string) {
  return requests.filter(
    (r) => r.url.endsWith("/submit-listens") && r.body.listen_type === type,
  );
}

async function setup() {
  const services = new Map<unknown, unknown>([
    [ConfigStore, new ConfigStore()],
    [MemoryStore, new MemoryStore()],
    [PlayerStateStore, new PlayerStateStore()],
  ]);
  const integration = new ListenBrainz();
  (integration as any)[ServiceHost.INJECT]({
    getService: (cls: unknown) => services.get(cls),
  });
  (integration as any)[IntegrationManager.SETUP]();
  await (integration as any)[IntegrationManager.ENABLE]();
  const player = services.get(PlayerStateStore) as EventEmitter;
  return { integration, player };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
  requests = [];
  online = true;
  fakes.logs.length = 0;
  for (const key of Object.keys(fakes.queueFile)) delete fakes.queueFile[key];
  fakes.config["listenbrainz.userToken"] = Buffer.from(TOKEN).toString("hex");
  fakes.memory["safeStorageAvailable"] = true;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (!online) throw new TypeError("fetch failed");
    requests.push({
      url,
      init,
      body: init.body ? JSON.parse(init.body as string) : null,
    });
    return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ---- Tests ----

describe("ListenBrainz integration", () => {
  it("sends playing_now then one listen after half of the track", async () => {
    const { player } = await setup();
    player.emit("state-changed", state(VideoState.Playing));
    await vi.advanceTimersByTimeAsync(0);

    expect(submitted("playing_now")).toHaveLength(1);
    const nowPlaying = submitted("playing_now")[0];
    expect(
      (nowPlaying.init.headers as Record<string, string>).Authorization,
    ).toBe(`Token ${TOKEN}`);
    expect(nowPlaying.body.payload[0].track_metadata).toMatchObject({
      artist_name: "The Artist",
      track_name: "The Song",
      release_name: "The Album",
      additional_info: {
        media_player: "YouTube Music Desktop",
        origin_url: "https://music.youtube.com/watch?v=abc",
        duration_ms: 180000,
      },
    });
    expect(nowPlaying.body.payload[0].listened_at).toBeUndefined();

    await vi.advanceTimersByTimeAsync(89_000);
    expect(submitted("single")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(submitted("single")).toHaveLength(1);
    expect(submitted("single")[0].body.payload[0].listened_at).toBe(
      Math.floor(new Date("2026-01-01T12:00:00Z").getTime() / 1000),
    );

    // Keep playing to the end: still one listen
    await vi.advanceTimersByTimeAsync(120_000);
    expect(submitted("single")).toHaveLength(1);
  });

  it("does not count paused time", async () => {
    const { player } = await setup();
    player.emit("state-changed", state(VideoState.Playing));
    await vi.advanceTimersByTimeAsync(60_000);
    player.emit("state-changed", state(VideoState.Paused));
    await vi.advanceTimersByTimeAsync(600_000);
    expect(submitted("single")).toHaveLength(0);

    player.emit("state-changed", state(VideoState.Playing));
    await vi.advanceTimersByTimeAsync(31_000);
    expect(submitted("single")).toHaveLength(1);
  });

  it("submits a repeated track again after a NewPlayback signal", async () => {
    const { player } = await setup();
    player.emit("state-changed", state(VideoState.Playing));
    await vi.advanceTimersByTimeAsync(181_000);
    player.emit("player-signal", PlayerSignal.NewPlayback);
    await vi.advanceTimersByTimeAsync(181_000);
    expect(submitted("single")).toHaveLength(2);
    expect(submitted("playing_now")).toHaveLength(2);
  });

  it("sends nothing for a track shorter than 30 seconds", async () => {
    const { player } = await setup();
    player.emit("state-changed", state(VideoState.Playing, "short", 25));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(requests).toHaveLength(0);
  });

  it("queues the listen when offline and sends it later", async () => {
    const { player } = await setup();
    online = false;
    player.emit("state-changed", state(VideoState.Playing));
    await vi.advanceTimersByTimeAsync(91_000);

    expect(submitted("single")).toHaveLength(0);
    expect(fakes.queueFile.listens).toHaveLength(1);
    expect(fakes.memory.listenBrainzQueuedListens).toBe(1);

    online = true;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(submitted("single")).toHaveLength(1);
    expect(fakes.queueFile.listens).toHaveLength(0);
    expect(fakes.memory.listenBrainzQueuedListens).toBe(0);
  });

  it("sends the queued listens when the integration starts", async () => {
    fakes.queueFile.listens = [
      {
        listened_at: 1,
        track_metadata: { artist_name: "A", track_name: "B" },
      },
    ];
    await setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(submitted("single")).toHaveLength(1);
  });

  it("never writes the token in the logs", async () => {
    const { player } = await setup();
    online = false;
    player.emit("state-changed", state(VideoState.Playing));
    await vi.advanceTimersByTimeAsync(91_000);
    expect(fakes.logs.length).toBeGreaterThan(0);
    expect(fakes.logs.join("\n")).not.toContain(TOKEN);
  });

  it("does nothing without a token", async () => {
    fakes.config["listenbrainz.userToken"] = null;
    const { player } = await setup();
    player.emit("state-changed", state(VideoState.Playing));
    await vi.advanceTimersByTimeAsync(200_000);
    expect(requests).toHaveLength(0);
  });

  it("stops when disabled", async () => {
    const { integration, player } = await setup();
    player.emit("state-changed", state(VideoState.Playing));
    await vi.advanceTimersByTimeAsync(10_000);
    await integration[IntegrationManager.DISABLE]();
    await vi.advanceTimersByTimeAsync(200_000);
    expect(submitted("single")).toHaveLength(0);
  });
});
