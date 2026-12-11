import { is_guest_album } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";

/**
 * Marks the open centre album as a new record after an album list change. While the mark lasts, the album's cover face
 * shows a placeholder colour under its fading full cover, not its thumbnail and not the cover of the record before it.
 * So a new guest never shows the old guest's cover. The mark is kept by album id, so it survives index shifts.
 */
export interface ShelfCentreCoverFadeBase {
  spotify_album_id: string;
}

/**
 * The fade base after the album list changed. The open centre album before the change is
 * `previous_open_centre_album`, or null when the centre album was closed. The centre album after it is `next_centre_album`.
 * - Another record at the centre gets a fade base: another album, or a guest whose cover the cache now holds.
 * - An unchanged record keeps the current fade base.
 */
export function carry_centre_cover_fade_base_into_album_list_change(
  current_fade_base: ShelfCentreCoverFadeBase | null,
  previous_open_centre_album: SavedAlbum | null,
  next_centre_album: SavedAlbum | null,
): ShelfCentreCoverFadeBase | null {
  if (!previous_open_centre_album || !next_centre_album) {
    return current_fade_base;
  }
  const guest_cover_arrived =
    is_guest_album(previous_open_centre_album) &&
    is_guest_album(next_centre_album) &&
    !previous_open_centre_album.guest_cover_cached &&
    next_centre_album.guest_cover_cached;
  if (previous_open_centre_album.spotify_album_id === next_centre_album.spotify_album_id && !guest_cover_arrived) {
    return current_fade_base;
  }
  return { spotify_album_id: next_centre_album.spotify_album_id };
}

/** What one frame shows of the album that the fade base belongs to. */
export interface ShelfCentreCoverFadeBaseFrame {
  /** The album's cover shows: the album is open, at least in part. */
  cover_visible: boolean;
  /** The album's full cover has faded in completely. */
  full_cover_faded_in: boolean;
  /** False while the stress test draws no covers. */
  covers_enabled: boolean;
  /** The album is a guest whose cover the cache does not hold yet, so its cover can still come. */
  album_is_uncached_guest: boolean;
  /** The last load of the album's full cover ended without a texture. */
  full_cover_load_ended_without_texture: boolean;
}

/**
 * Whether the fade base stays after this frame. It ends when the album closes, when its full cover has faded in,
 * or when no full cover will come: covers are off, or the load ended without a texture for an album that is not an uncached guest.
 */
export function keeps_centre_cover_fade_base_after_frame(fade_base_frame: ShelfCentreCoverFadeBaseFrame): boolean {
  const no_full_cover_will_come =
    !fade_base_frame.covers_enabled ||
    (!fade_base_frame.album_is_uncached_guest && fade_base_frame.full_cover_load_ended_without_texture);
  return fade_base_frame.cover_visible && !fade_base_frame.full_cover_faded_in && !no_full_cover_will_come;
}
