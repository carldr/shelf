import { build_spotify_open_track_link } from "../spotify/spotify_open_track_link";
import { should_show_now_playing_strip, type ShelfNowPlayingStripState } from "../views/shelf_now_playing_strip";

/**
 * Whether the share icon that copies a link to the current track shows on the open cover.
 * It shows by the rule of the now-playing strip, so the link always matches the track on the strip.
 * Thus it shows only on a settled open album that shows its cover, as the spin button does.
 * It also needs a track that has an open.spotify.com link.
 */
export function shows_copy_track_link_button(
  now_playing_track: Pick<ShelfNowPlayingStripState, "spotify_album_id" | "spotify_track_uri"> | null,
  settled_open_album_id: string | null,
  settled_open_album_is_turned: boolean,
): boolean {
  return (
    now_playing_track !== null &&
    should_show_now_playing_strip(now_playing_track, settled_open_album_id, settled_open_album_is_turned) &&
    build_spotify_open_track_link(now_playing_track.spotify_track_uri) !== null
  );
}
