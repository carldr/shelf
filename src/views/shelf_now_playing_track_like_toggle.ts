/** A like or an unlike that the user started, and that the broadcast state does not show yet. */
interface PendingTrackLikeChange {
  change_number: number;
  spotify_track_uri: string;
  track_in_liked_songs_after_change: boolean;
  /** True after Spotify accepted the change. Until then the heart shows the spinner. */
  change_succeeded: boolean;
  /** True while the latest broadcast of the track shows the new state. */
  broadcast_shows_change: boolean;
  /** The time limit of the running change. Null after Spotify accepted it. */
  time_limit_handle: ReturnType<typeof setTimeout> | null;
}

/** A change without an answer after this long ends, and the heart shows its old state again. */
const TRACK_LIKE_CHANGE_TIME_LIMIT_MS = 30_000;

export interface ShelfNowPlayingTrackLikeToggleOptions {
  set_timeout: (callback: () => void, delay_ms: number) => ReturnType<typeof setTimeout>;
  clear_timeout: (timeout_handle: ReturnType<typeof setTimeout>) => void;
  /** Receives the end of a change at its time limit, so that the heart shows its old state again. */
  on_change_time_limit_reached: () => void;
}

/**
 * The Liked Songs state that the heart shows. A tap shows the spinner until Spotify answers, and the heart ignores taps.
 * Spotify's acceptance shows the new state. A refusal, or no answer within 30 s, shows the old state again.
 * A succeeded change wins over the broadcast state of its track until a broadcast shows it.
 * The reply and that broadcast can arrive in either order.
 */
export class ShelfNowPlayingTrackLikeToggle {
  private pending_track_like_change: PendingTrackLikeChange | null = null;
  private last_change_number = 0;

  constructor(private readonly like_toggle_options: ShelfNowPlayingTrackLikeToggleOptions) {}

  /** Whether a change of the track waits for Spotify's answer. The heart then shows the spinner. */
  is_change_running(spotify_track_uri: string): boolean {
    const pending_track_like_change = this.pending_track_like_change;
    return pending_track_like_change?.spotify_track_uri === spotify_track_uri && !pending_track_like_change.change_succeeded;
  }

  /** The state of a succeeded change that no broadcast shows yet, or else the broadcast state. */
  shown_track_in_liked_songs(spotify_track_uri: string, broadcast_track_in_liked_songs: boolean | null): boolean | null {
    const pending_track_like_change = this.pending_track_like_change;
    if (pending_track_like_change?.spotify_track_uri === spotify_track_uri && pending_track_like_change.change_succeeded) {
      return pending_track_like_change.track_in_liked_songs_after_change;
    }
    return broadcast_track_in_liked_songs;
  }

  /**
   * Receives each broadcast Liked Songs state of the now-playing track. A broadcast of another track ends
   * the pending change, because the heart now shows that track.
   */
  apply_broadcast_track_in_liked_songs(spotify_track_uri: string, track_in_liked_songs: boolean | null): void {
    const pending_track_like_change = this.pending_track_like_change;
    if (!pending_track_like_change) {
      return;
    }
    if (pending_track_like_change.spotify_track_uri !== spotify_track_uri) {
      this.end_pending_change();
      return;
    }
    pending_track_like_change.broadcast_shows_change =
      track_in_liked_songs === pending_track_like_change.track_in_liked_songs_after_change;
    this.end_change_that_succeeded_and_shows();
  }

  /** Returns the change number to give to `finish_change`, or null while a change of the track runs. */
  start_change(spotify_track_uri: string, track_in_liked_songs_after_change: boolean): number | null {
    if (this.is_change_running(spotify_track_uri)) {
      return null;
    }
    this.end_pending_change();
    this.last_change_number += 1;
    const change_number = this.last_change_number;
    this.pending_track_like_change = {
      change_number,
      spotify_track_uri,
      track_in_liked_songs_after_change,
      change_succeeded: false,
      broadcast_shows_change: false,
      time_limit_handle: this.like_toggle_options.set_timeout(() => {
        if (this.pending_track_like_change?.change_number === change_number) {
          this.finish_change(change_number, false);
          this.like_toggle_options.on_change_time_limit_reached();
        }
      }, TRACK_LIKE_CHANGE_TIME_LIMIT_MS),
    };
    return change_number;
  }

  /**
   * Records Spotify's answer, if the change is still the current one. A refused change ends at once,
   * so the heart shows the broadcast state from before the tap. A succeeded change ends when a broadcast shows it.
   */
  finish_change(change_number: number, change_succeeded: boolean): void {
    const pending_track_like_change = this.pending_track_like_change;
    if (pending_track_like_change?.change_number !== change_number || pending_track_like_change.change_succeeded) {
      return;
    }
    this.clear_time_limit(pending_track_like_change);
    if (!change_succeeded) {
      this.pending_track_like_change = null;
      return;
    }
    pending_track_like_change.change_succeeded = true;
    this.end_change_that_succeeded_and_shows();
  }

  private end_change_that_succeeded_and_shows(): void {
    if (this.pending_track_like_change?.change_succeeded && this.pending_track_like_change.broadcast_shows_change) {
      this.pending_track_like_change = null;
    }
  }

  private end_pending_change(): void {
    if (this.pending_track_like_change) {
      this.clear_time_limit(this.pending_track_like_change);
      this.pending_track_like_change = null;
    }
  }

  private clear_time_limit(pending_track_like_change: PendingTrackLikeChange): void {
    if (pending_track_like_change.time_limit_handle !== null) {
      this.like_toggle_options.clear_timeout(pending_track_like_change.time_limit_handle);
      pending_track_like_change.time_limit_handle = null;
    }
  }
}
