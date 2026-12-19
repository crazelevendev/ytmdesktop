/**
 * Pure scrobble rule for ListenBrainz (no Electron imports, so it can be unit tested).
 *
 * Rules (https://listenbrainz.readthedocs.io/en/latest/users/api/core.html):
 * - Tracks shorter than 30 seconds are never submitted.
 * - A listen is submitted once half of the track OR 4 minutes have been listened to, whichever comes first.
 * - Only time actually spent playing counts: pauses and seeks do not add listening time.
 * - Only one submission per playback. A new playback (new track or repeat) starts with {@link ScrobbleTracker.reset}.
 */

export const MIN_TRACK_DURATION_SECONDS = 30;
export const MAX_REQUIRED_LISTEN_SECONDS = 240;
/**
 * Largest gap between two updates that still counts as listening time.
 * A bigger gap (e.g. the computer went to sleep) only counts up to this value.
 */
export const MAX_TICK_GAP_MS = 5000;

export type TrackedTrack = {
  id: string;
  durationSeconds: number;
};

export type ScrobbleAction = "now-playing" | "submit";

export function getRequiredListenSeconds(durationSeconds: number): number {
  return Math.min(durationSeconds / 2, MAX_REQUIRED_LISTEN_SECONDS);
}

export function isTrackEligible(durationSeconds: number): boolean {
  return (
    Number.isFinite(durationSeconds) &&
    durationSeconds >= MIN_TRACK_DURATION_SECONDS
  );
}

export default class ScrobbleTracker {
  private trackId: string | null = null;
  private eligible = false;
  private requiredMs = 0;
  private listenedMs = 0;
  private lastTickMs: number | null = null;
  private startedAtMs: number | null = null;
  private nowPlayingSent = false;
  private submitted = false;

  /**
   * Time (ms since epoch) when the current playback started playing, used as `listened_at`.
   */
  public get startedAt(): number | null {
    return this.startedAtMs;
  }

  public get listenedSeconds(): number {
    return this.listenedMs / 1000;
  }

  /**
   * Forget the current playback. The next update starts a new playback, even for the same track id (repeat).
   */
  public reset() {
    this.trackId = null;
    this.lastTickMs = null;
  }

  /**
   * Feed the current player state.
   *
   * @param track The current track, or null if there is no usable track (no metadata, ad playing...)
   * @param isPlaying True if the track is currently playing
   * @param nowMs The current time in milliseconds
   * @returns The actions to perform, in order
   */
  public update(
    track: TrackedTrack | null,
    isPlaying: boolean,
    nowMs: number,
  ): ScrobbleAction[] {
    if (!track) {
      this.lastTickMs = null;
      return [];
    }

    if (track.id !== this.trackId) {
      this.trackId = track.id;
      this.eligible = isTrackEligible(track.durationSeconds);
      this.requiredMs = getRequiredListenSeconds(track.durationSeconds) * 1000;
      this.listenedMs = 0;
      this.lastTickMs = null;
      this.startedAtMs = null;
      this.nowPlayingSent = false;
      this.submitted = false;
    }

    if (!this.eligible) return [];

    if (!isPlaying) {
      this.lastTickMs = null;
      return [];
    }

    const actions: ScrobbleAction[] = [];

    if (!this.nowPlayingSent) {
      this.nowPlayingSent = true;
      this.startedAtMs = nowMs;
      actions.push("now-playing");
    }

    if (this.lastTickMs !== null) {
      const delta = nowMs - this.lastTickMs;
      if (delta > 0) this.listenedMs += Math.min(delta, MAX_TICK_GAP_MS);
    }
    this.lastTickMs = nowMs;

    if (!this.submitted && this.listenedMs >= this.requiredMs) {
      this.submitted = true;
      actions.push("submit");
    }

    return actions;
  }
}
