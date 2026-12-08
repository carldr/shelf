import type { SavedAlbum } from "../library/saved_album";
import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";
import type { ShelfAppStateRequestBody, ShelfResumablePausedTrack } from "./shelf_app_state_protocol";

/**
 * The request for a click on the open album. A click on the album of the current track pauses it while it plays,
 * and resumes it while it is paused. Without a current track, a click on the album of the resumable paused track
 * resumes it. A click on another album plays that album.
 */
export function choose_album_click_request(
  saved_album: SavedAlbum,
  now_playing_track: SpotifyNowPlayingTrack | null,
  resumable_paused_track: ShelfResumablePausedTrack | null,
): ShelfAppStateRequestBody {
  if (now_playing_track) {
    if (now_playing_track.spotify_album_id === saved_album.spotify_album_id) {
      return { request_kind: now_playing_track.is_playing ? "pause_playback" : "resume_playback" };
    }
  } else if (resumable_paused_track?.spotify_album_id === saved_album.spotify_album_id) {
    return { request_kind: "resume_playback" };
  }
  return { request_kind: "play_album", spotify_album_id: saved_album.spotify_album_id };
}
