import type { SavedAlbum } from "../library/saved_album";
import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";
import type { ShelfAppStateRequestBody, ShelfResumablePausedTrack } from "./shelf_app_state_protocol";

/**
 * The request for a click on the open album. A click on another album plays that album from its first track.
 * A click on the album of the current track, playing or paused, or of the resumable paused track, does nothing,
 * so it never starts that album again. The buttons on the now-playing strip pause, resume and skip.
 * The album of the provisional strip is current too: a click played it, and the poll has not read the player yet.
 */
export function choose_album_click_request(
  saved_album: SavedAlbum,
  now_playing_track: SpotifyNowPlayingTrack | null,
  resumable_paused_track: ShelfResumablePausedTrack | null,
  provisional_now_playing_album_id: string | null,
): Extract<ShelfAppStateRequestBody, { request_kind: "play_album" }> | null {
  const { spotify_album_id } = saved_album;
  if (
    now_playing_track?.spotify_album_id === spotify_album_id ||
    resumable_paused_track?.spotify_album_id === spotify_album_id ||
    provisional_now_playing_album_id === spotify_album_id
  ) {
    return null;
  }
  return { request_kind: "play_album", spotify_album_id };
}
