/** A like or an unlike that the user started and that Spotify has not answered yet. */
interface PendingTrackLikeChange {
  change_number: number;
  spotify_track_uri: string;
  track_in_liked_songs_after_change: boolean;
}

/**
 * The Liked Songs state that the heart shows. A tap changes the heart at once, before Spotify answers.
 * While a change is pending, it wins over the broadcast state of its track.
 * When the change completes or Spotify refuses it, the heart shows the broadcast state again.
 * Only the latest change is pending, so the answer to an earlier tap does not move the heart.
 */
export class ShelfNowPlayingTrackLikeToggle {
  private pending_track_like_change: PendingTrackLikeChange | null = null;
  private last_change_number = 0;

  shown_track_in_liked_songs(spotify_track_uri: string, broadcast_track_in_liked_songs: boolean | null): boolean | null {
    const pending_track_like_change = this.pending_track_like_change;
    if (pending_track_like_change?.spotify_track_uri === spotify_track_uri) {
      return pending_track_like_change.track_in_liked_songs_after_change;
    }
    return broadcast_track_in_liked_songs;
  }

  /** Returns the change number to give to `finish_change`. */
  start_change(spotify_track_uri: string, track_in_liked_songs_after_change: boolean): number {
    this.last_change_number += 1;
    this.pending_track_like_change = {
      change_number: this.last_change_number,
      spotify_track_uri,
      track_in_liked_songs_after_change,
    };
    return this.last_change_number;
  }

  /**
   * Ends the pending change, if it is still the latest one. Both outcomes give the heart back to the broadcast state:
   * `shelf_app_state` broadcasts a completed change before it replies, and a refused change does not change the state.
   */
  finish_change(change_number: number, _change_succeeded: boolean): void {
    if (this.pending_track_like_change?.change_number === change_number) {
      this.pending_track_like_change = null;
    }
  }
}
