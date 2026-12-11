import type { SavedAlbum } from "../library/saved_album";
import type { SettledOpenAlbum } from "./shelf_renderer";

/**
 * Whether a turned album stays turned when the shelf reports another settled open album.
 * A library broadcast gives each album a new record, so the album id decides, not the record.
 * The cover size must stay too, because the turned case has the size of the cover.
 */
export function is_settled_open_album_change_that_keeps_turned_album(
  previous_settled_open_album: SettledOpenAlbum | null,
  next_settled_open_album: SettledOpenAlbum | null,
): boolean {
  return (
    previous_settled_open_album !== null &&
    next_settled_open_album !== null &&
    previous_settled_open_album.saved_album.spotify_album_id === next_settled_open_album.saved_album.spotify_album_id &&
    previous_settled_open_album.cover_size === next_settled_open_album.cover_size
  );
}

/** Whether a new album list still holds the turned album. Without it, the turned album goes back at once. */
export function shown_albums_hold_turned_album(shown_albums: readonly SavedAlbum[], turned_album: SavedAlbum): boolean {
  return shown_albums.some((shown_album) => shown_album.spotify_album_id === turned_album.spotify_album_id);
}
