import { app, ipcMain, safeStorage } from "electron";
import Conf from "conf";
import log from "electron-log";

import Integration from "../integration";
import ConfigStore from "../../services/configstore";
import MemoryStore from "../../services/memorystore";
import PlayerStateStore from "../../services/playerstatestore";
import { MemoryStoreSchema } from "~shared/store/schema";
import {
  PlayerSignal,
  PlayerState,
  VideoDetails,
  VideoState,
} from "~shared/playerstatestore/types";

import ListenBrainzClient, { ListenBrainzError } from "./listenbrainz-client";
import ListenQueue from "./listen-queue";
import ScrobbleTracker, {
  ScrobbleAction,
  TrackedTrack,
} from "./scrobble-tracker";
import {
  ListenBrainzListen,
  ListenBrainzTokenValidationResult,
} from "./schemas";

const TICK_INTERVAL_MS = 1000;
const FLUSH_INTERVAL_MS = 5 * 60 * 1000;

type QueueFile = {
  listens: ListenBrainzListen[];
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default class ListenBrainz extends Integration {
  public name = "ListenBrainz";
  public storeEnableProperty: Integration["storeEnableProperty"] =
    "integrations.listenBrainzEnabled";
  // Restart the integration when the user saves a new token
  public override dependentStoreProperties: Integration["dependentStoreProperties"] =
    ["listenbrainz.userToken"];

  private client: ListenBrainzClient | null = null;
  private queue: ListenQueue | null = null;
  private tracker = new ScrobbleTracker();

  private lastState: PlayerState | null = null;
  private currentListen: ListenBrainzListen | null = null;

  private playerStateFunction: ((state: PlayerState) => void) | null = null;
  private playerSignalFunction: ((signal: PlayerSignal) => void) | null = null;
  private tickInterval: ReturnType<typeof setInterval> | null = null;
  private flushInterval: ReturnType<typeof setInterval> | null = null;

  public onSetup() {
    // Registered once here (not in onEnabled) so the handler is never added twice
    ipcMain.handle(
      "listenbrainz:validateToken",
      async (): Promise<ListenBrainzTokenValidationResult> => {
        const token = await this.getToken();
        if (!token)
          return {
            checked: false,
            valid: false,
            userName: null,
            error: "No token saved",
          };

        try {
          const response = await ListenBrainzClient.validateToken(token);
          return {
            checked: true,
            valid: response.valid,
            userName: response.user_name ?? null,
            error: response.valid ? null : response.message,
          };
        } catch (error) {
          log.warn(
            `ListenBrainz: token validation failed: ${errorMessage(error)}`,
          );
          return {
            checked: false,
            valid: false,
            userName: null,
            error: errorMessage(error),
          };
        }
      },
    );
  }

  public async onEnabled() {
    const memoryStore = this.getService(MemoryStore<MemoryStoreSchema>);

    if (!memoryStore.get("safeStorageAvailable")) {
      log.info(
        "Refusing to enable ListenBrainz Integration with reason: safeStorage unavailable",
      );
      return;
    }

    if (!this.queue) {
      const queueFile = new Conf<QueueFile>({
        configName: "listenbrainz-queue",
        cwd: app.getPath("userData"),
        defaults: { listens: [] },
      });
      this.queue = new ListenQueue({
        load: () => queueFile.get("listens"),
        save: (listens) => queueFile.set("listens", listens),
      });
    }
    this.updateQueueSize();

    const token = await this.getToken();
    if (!token) {
      log.info("ListenBrainz: no user token saved, nothing will be submitted");
      return;
    }
    this.client = new ListenBrainzClient(token);
    this.tracker = new ScrobbleTracker();

    this.playerStateFunction = (state: PlayerState) =>
      this.onPlayerState(state);
    this.playerSignalFunction = (signal: PlayerSignal) =>
      this.onPlayerSignal(signal);

    const playerStateStore = this.getService(PlayerStateStore);
    playerStateStore.on("state-changed", this.playerStateFunction);
    playerStateStore.on("player-signal", this.playerSignalFunction);

    // State updates can be rare during playback, this makes sure listening time is counted every second
    this.tickInterval = setInterval(() => {
      if (this.lastState) this.onPlayerState(this.lastState);
    }, TICK_INTERVAL_MS);
    this.flushInterval = setInterval(
      () => this.flushQueue(),
      FLUSH_INTERVAL_MS,
    );

    this.flushQueue();
  }

  public onDisabled() {
    const playerStateStore = this.getService(PlayerStateStore);
    if (this.playerStateFunction)
      playerStateStore.off("state-changed", this.playerStateFunction);
    if (this.playerSignalFunction)
      playerStateStore.off("player-signal", this.playerSignalFunction);
    this.playerStateFunction = null;
    this.playerSignalFunction = null;

    if (this.tickInterval) clearInterval(this.tickInterval);
    if (this.flushInterval) clearInterval(this.flushInterval);
    this.tickInterval = null;
    this.flushInterval = null;

    this.client = null;
    this.lastState = null;
    this.currentListen = null;
    this.tracker.reset();
  }

  private async getToken(): Promise<string | null> {
    const encryptedToken = this.getService(ConfigStore).get(
      "listenbrainz.userToken",
    );
    if (!encryptedToken) return null;

    try {
      const token = (
        await safeStorage.decryptStringAsync(Buffer.from(encryptedToken, "hex"))
      ).result.trim();
      return token || null;
    } catch (error) {
      // Do not log the value, only the reason
      log.error(
        `ListenBrainz: failed to decrypt the user token: ${errorMessage(error)}`,
      );
      return null;
    }
  }

  private onPlayerSignal(signal: PlayerSignal) {
    // NewPlayback is a new video or a looped video: it can be submitted again
    if (signal === PlayerSignal.NewPlayback) {
      this.tracker.reset();
    }
  }

  private onPlayerState(state: PlayerState) {
    if (!this.isEnabled || !this.client) return;
    this.lastState = state;

    const details = state.videoDetails;
    const usable =
      details !== null &&
      state.hasFullMetadata &&
      !state.adPlaying &&
      !details.isLive;
    const track: TrackedTrack | null = usable
      ? { id: details.id, durationSeconds: details.durationSeconds }
      : null;

    const actions = this.tracker.update(
      track,
      state.trackState === VideoState.Playing,
      Date.now(),
    );
    for (const action of actions) this.runAction(action, details!);
  }

  private runAction(action: ScrobbleAction, details: VideoDetails) {
    if (action === "now-playing") {
      // Metadata is taken when the playback starts, and the same values are used for the listen
      this.currentListen = this.buildListen(details);
      this.sendPlayingNow(this.currentListen);
    } else if (action === "submit") {
      const listen = this.currentListen ?? this.buildListen(details);
      const startedAt = this.tracker.startedAt ?? Date.now();
      this.submitListen({
        ...listen,
        listened_at: Math.floor(startedAt / 1000),
      });
    }
  }

  private buildListen(details: VideoDetails): ListenBrainzListen {
    const appVersion = app.getVersion();
    return {
      track_metadata: {
        artist_name: details.author,
        track_name: details.title,
        ...(details.album ? { release_name: details.album } : {}),
        additional_info: {
          media_player: "YouTube Music Desktop",
          media_player_version: appVersion,
          submission_client: "YouTube Music Desktop ListenBrainz Scrobbler",
          submission_client_version: appVersion,
          music_service: "music.youtube.com",
          origin_url: `https://music.youtube.com/watch?v=${encodeURIComponent(details.id)}`,
          duration_ms: Math.round(details.durationSeconds * 1000),
        },
      },
    };
  }

  private async sendPlayingNow(listen: ListenBrainzListen) {
    try {
      await this.client?.submitListens("playing_now", [listen]);
    } catch (error) {
      // playing_now is temporary information, it is never queued
      log.warn(
        `ListenBrainz: failed to send playing_now: ${errorMessage(error)}`,
      );
    }
  }

  private async submitListen(listen: ListenBrainzListen) {
    const client = this.client;
    if (!client) return;

    try {
      await client.submitListens("single", [listen]);
      log.info(
        `ListenBrainz: listen submitted (${listen.track_metadata.artist_name} - ${listen.track_metadata.track_name})`,
      );
      this.flushQueue();
    } catch (error) {
      if (error instanceof ListenBrainzError && !error.retryable) {
        log.error(
          `ListenBrainz: listen rejected, not queued: ${error.message}`,
        );
        return;
      }
      log.warn(`ListenBrainz: listen queued for later: ${errorMessage(error)}`);
      this.queue?.enqueue(listen);
      this.updateQueueSize();
    }
  }

  private async flushQueue() {
    const client = this.client;
    if (!client || !this.queue || this.queue.size === 0) return;

    const result = await this.queue.flush(
      (listen) => client.submitListens("single", [listen]),
      (_listen, error) =>
        log.error(
          `ListenBrainz: queued listen rejected and removed: ${errorMessage(error)}`,
        ),
    );
    if (result.sent > 0 || result.dropped > 0) {
      log.info(
        `ListenBrainz: queue flushed (sent ${result.sent}, removed ${result.dropped}, remaining ${result.remaining})`,
      );
    }
    this.updateQueueSize();
  }

  private updateQueueSize() {
    this.getService(MemoryStore<MemoryStoreSchema>).set(
      "listenBrainzQueuedListens",
      this.queue?.size ?? 0,
    );
  }
}
