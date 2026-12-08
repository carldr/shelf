/** A like or an unlike that the user started, and that the broadcast state does not show yet. */
interface PendingTrackLikeChange {
  change_number: number;
  spotify_track_uri: string;
  track_in_liked_songs_after_change: boolean;
  /** True after Spotify accepted the change. */
  change_succeeded: boolean;
  /** True while the latest broadcast of the track shows the new state. */
  broadcast_shows_change: boolean;
}

/**
 * The Liked Songs state that the heart shows. A tap changes the heart at once, before Spotify answers.
 * While a change is pending, it wins over the broadcast state of its track.
 * Only the latest change is pending, so the answer to an earlier tap does not move the heart.
 * A succeeded change ends when Spotify has accepted it and a broadcast shows it. These two can arrive in either order.
 */
export class ShelfNowPlayingTrackLikeToggle {
  private pending_track_like_change: PendingTrackLikeChange | null = null;
  private last_change_number = 0;

  /** The pending state for its track, or else the broadcast state. */
  shown_track_in_liked_songs(spotify_track_uri: string, broadcast_track_in_liked_songs: boolean | null): boolean | null {
    const pending_track_like_change = this.pending_track_like_change;
    if (pending_track_like_change?.spotify_track_uri === spotify_track_uri) {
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
      this.pending_track_like_change = null;
      return;
    }
    pending_track_like_change.broadcast_shows_change =
      track_in_liked_songs === pending_track_like_change.track_in_liked_songs_after_change;
    this.end_change_that_succeeded_and_shows();
  }

  /** Returns the change number to give to `finish_change`. */
  start_change(spotify_track_uri: string, track_in_liked_songs_after_change: boolean): number {
    this.last_change_number += 1;
    this.pending_track_like_change = {
      change_number: this.last_change_number,
      spotify_track_uri,
      track_in_liked_songs_after_change,
      change_succeeded: false,
      broadcast_shows_change: false,
    };
    return this.last_change_number;
  }

  /**
   * Records Spotify's answer, if the change is still the latest one. A refused change ends at once,
   * so the heart shows the broadcast state from before the tap. A succeeded change ends when a broadcast shows it.
   */
  finish_change(change_number: number, change_succeeded: boolean): void {
    const pending_track_like_change = this.pending_track_like_change;
    if (pending_track_like_change?.change_number !== change_number) {
      return;
    }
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
}
