import type { SavedAlbum } from "../library/saved_album";
import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";
import type { ShelfAppStateRequestBody } from "./shelf_app_state_protocol";

/**
 * The request for a click on the open album. A click on the album of the current track pauses it while it plays,
 * and resumes it while it is paused. A click on another album plays that album.
 */
export function choose_album_click_request(
  saved_album: SavedAlbum,
  now_playing_track: SpotifyNowPlayingTrack | null,
): ShelfAppStateRequestBody {
  if (now_playing_track?.spotify_album_id === saved_album.spotify_album_id) {
    return { request_kind: now_playing_track.is_playing ? "pause_playback" : "resume_playback" };
  }
  return { request_kind: "play_album", spotify_album_id: saved_album.spotify_album_id };
}
