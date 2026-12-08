import { describe, expect, it } from "vitest";
import type { GuestAlbum } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";
import {
  carry_centre_cover_fade_base_into_album_list_change,
  keeps_centre_cover_fade_base_after_frame,
  type ShelfCentreCoverFadeBaseFrame,
} from "./shelf_centre_cover_fade_base";

function library_album(spotify_album_id: string): SavedAlbum {
  return {
    spotify_album_id,
    spotify_album_uri: `spotify:album:${spotify_album_id}`,
    album_name: `Album ${spotify_album_id}`,
    artist_names: "Artist",
    release_year: 2000,
    added_at: "2024-01-01T00:00:00Z",
    cover_image_url: null,
    cover_dominant_colour: null,
    album_tracks: null,
    album_track_count: null,
  };
}

function guest(spotify_album_id: string, guest_cover_cached: boolean): GuestAlbum {
  return {
    ...library_album(spotify_album_id),
    is_guest_album: true,
    guest_cover_cached,
    saved_in_spotify_library_since_sync: null,
  };
}

/** The loaded full covers are named after their album. Album "none" has none. */
const get_loaded_cover_texture = (spotify_album_id: string) =>
  spotify_album_id === "none" ? null : `cover of ${spotify_album_id}`;

const FRAME_DURING_FADE: ShelfCentreCoverFadeBaseFrame = {
  cover_visible: true,
  full_cover_faded_in: false,
  covers_enabled: true,
  album_is_uncached_guest: false,
  full_cover_load_ended_without_texture: false,
};

describe("carry_centre_cover_fade_base_into_album_list_change", () => {
  it("another_album_at_the_centre_fades_in_over_the_previous_cover", () => {
    expect(
      carry_centre_cover_fade_base_into_album_list_change(null, guest("a", true), guest("b", false), get_loaded_cover_texture),
    ).toEqual({ spotify_album_id: "b", cover_texture: "cover of a" });
  });

  it("previous_album_without_a_loaded_cover_gives_a_neutral_base", () => {
    expect(
      carry_centre_cover_fade_base_into_album_list_change(null, guest("none", true), guest("b", false), get_loaded_cover_texture),
    ).toEqual({ spotify_album_id: "b", cover_texture: null });
  });

  it("guest_whose_cover_arrives_keeps_the_cover_of_the_guest_before_it", () => {
    const fade_base_after_b = carry_centre_cover_fade_base_into_album_list_change(
      null,
      guest("a", true),
      guest("b", false),
      get_loaded_cover_texture,
    );
    expect(
      carry_centre_cover_fade_base_into_album_list_change(
        fade_base_after_b,
        guest("b", false),
        guest("b", true),
        get_loaded_cover_texture,
      ),
    ).toEqual({ spotify_album_id: "b", cover_texture: "cover of a" });
  });

  it("guest_whose_cover_arrives_without_a_fade_base_takes_its_own_loaded_cover", () => {
    expect(
      carry_centre_cover_fade_base_into_album_list_change(null, guest("none", false), guest("none", true), get_loaded_cover_texture),
    ).toEqual({ spotify_album_id: "none", cover_texture: null });
  });

  it("unchanged_record_keeps_the_current_fade_base", () => {
    const current_fade_base = { spotify_album_id: "b", cover_texture: "cover of a" };
    expect(
      carry_centre_cover_fade_base_into_album_list_change(
        current_fade_base,
        library_album("b"),
        library_album("b"),
        get_loaded_cover_texture,
      ),
    ).toBe(current_fade_base);
    expect(
      carry_centre_cover_fade_base_into_album_list_change(null, library_album("c"), library_album("c"), get_loaded_cover_texture),
    ).toBeNull();
  });

  it("closed_centre_album_gets_no_fade_base", () => {
    expect(
      carry_centre_cover_fade_base_into_album_list_change(null, null, guest("b", false), get_loaded_cover_texture),
    ).toBeNull();
  });
});

describe("keeps_centre_cover_fade_base_after_frame", () => {
  it("fade_base_stays_while_the_full_cover_fades_in", () => {
    expect(keeps_centre_cover_fade_base_after_frame(FRAME_DURING_FADE)).toBe(true);
  });

  it("fade_base_ends_when_the_album_closes", () => {
    expect(keeps_centre_cover_fade_base_after_frame({ ...FRAME_DURING_FADE, cover_visible: false })).toBe(false);
  });

  it("fade_base_ends_when_the_full_cover_has_faded_in", () => {
    expect(keeps_centre_cover_fade_base_after_frame({ ...FRAME_DURING_FADE, full_cover_faded_in: true })).toBe(false);
  });

  it("fade_base_ends_when_no_full_cover_will_come", () => {
    expect(keeps_centre_cover_fade_base_after_frame({ ...FRAME_DURING_FADE, covers_enabled: false })).toBe(false);
    expect(
      keeps_centre_cover_fade_base_after_frame({ ...FRAME_DURING_FADE, full_cover_load_ended_without_texture: true }),
    ).toBe(false);
  });

  it("fade_base_of_an_uncached_guest_waits_for_its_cover", () => {
    expect(
      keeps_centre_cover_fade_base_after_frame({
        ...FRAME_DURING_FADE,
        album_is_uncached_guest: true,
        full_cover_load_ended_without_texture: true,
      }),
    ).toBe(true);
  });

  it("guest_whose_cover_attempt_ended_without_a_cover_drops_the_base_after_its_empty_load", () => {
    const fade_base = carry_centre_cover_fade_base_into_album_list_change(
      { spotify_album_id: "b", cover_texture: "cover of a" },
      guest("b", false),
      { ...guest("b", true), cover_image_url: null },
      get_loaded_cover_texture,
    );
    expect(fade_base).toEqual({ spotify_album_id: "b", cover_texture: "cover of a" });
    // The frame that starts the load keeps the base; the frame after the empty load ends it.
    expect(keeps_centre_cover_fade_base_after_frame(FRAME_DURING_FADE)).toBe(true);
    expect(
      keeps_centre_cover_fade_base_after_frame({ ...FRAME_DURING_FADE, full_cover_load_ended_without_texture: true }),
    ).toBe(false);
  });
});
