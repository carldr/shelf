import { is_guest_album } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";

/**
 * The cover that the open centre album shows under its fading full cover, in place of its thumbnail, after an album list
 * change put another record there: the full cover of the record before it, or null for the neutral colour.
 * So a new guest's cover fades in over the old guest's cover. It is kept by album id, so it survives index shifts.
 */
export interface ShelfCentreCoverFadeBase<CoverTexture> {
  spotify_album_id: string;
  cover_texture: CoverTexture | null;
}

/**
 * The fade base after the album list changed. The open centre album before the change is
 * `previous_open_centre_album`, or null when the centre album was closed. The centre album after it is `next_centre_album`.
 * - Another record at the centre gets a fade base: another album, or a guest whose cover the cache now holds.
 * - A fade base of the previous record that has not ended carries over, so guest A, then guest B, then B with its cover
 *   keeps the cover of A under B.
 * - Otherwise the base is the loaded full cover of the previous record, or null.
 * - An unchanged record keeps the current fade base.
 */
export function carry_centre_cover_fade_base_into_album_list_change<CoverTexture>(
  current_fade_base: ShelfCentreCoverFadeBase<CoverTexture> | null,
  previous_open_centre_album: SavedAlbum | null,
  next_centre_album: SavedAlbum | null,
  get_loaded_cover_texture: (spotify_album_id: string) => CoverTexture | null,
): ShelfCentreCoverFadeBase<CoverTexture> | null {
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
  const unended_fade_base =
    current_fade_base?.spotify_album_id === previous_open_centre_album.spotify_album_id ? current_fade_base : null;
  return {
    spotify_album_id: next_centre_album.spotify_album_id,
    cover_texture: unended_fade_base
      ? unended_fade_base.cover_texture
      : get_loaded_cover_texture(previous_open_centre_album.spotify_album_id),
  };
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
