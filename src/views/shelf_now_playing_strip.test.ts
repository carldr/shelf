import { describe, expect, it } from "vitest";
import type { SavedAlbum } from "../library/saved_album";
import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";
import {
  build_now_playing_strip_state,
  build_provisional_now_playing_strip_state,
  should_show_now_playing_strip,
} from "./shelf_now_playing_strip";

function track(spotify_album_id: string, spotify_track_id: string): SpotifyNowPlayingTrack {
  return {
    spotify_album_id,
    spotify_track_id,
    spotify_track_uri: `spotify:track:${spotify_track_id}`,
    track_name: `Track ${spotify_track_id}`,
    track_artist_names: "Artist A, Artist B",
    track_duration_ms: 200_000,
    track_progress_ms: 42_000,
    track_progress_read_at_ms: 1_000,
    is_playing: true,
    spotify_player_album: {
      id: spotify_album_id,
      uri: `spotify:album:${spotify_album_id}`,
      name: `Album ${spotify_album_id}`,
      release_date: "2001",
      artists: [{ name: "Artist A" }],
      images: [],
      total_tracks: 10,
    },
  };
}

function album_with_tracks(spotify_album_id: string, track_names: string[]): SavedAlbum {
  return {
    spotify_album_id,
    spotify_album_uri: `spotify:album:${spotify_album_id}`,
    album_name: `Album ${spotify_album_id}`,
    artist_names: "Album Artist",
    release_year: 2001,
    added_at: "2026-01-01T00:00:00Z",
    cover_image_url: null,
    cover_dominant_colour: null,
    album_tracks: track_names.map((track_name, track_index) => ({
      spotify_track_id: `t${track_index}`,
      spotify_track_uri: `spotify:track:t${track_index}`,
      track_name,
      duration_ms: 180_000,
    })),
    album_track_count: track_names.length,
  };
}

describe("now-playing strip state", () => {
  it("strip_state_is_null_without_a_track", () => {
    expect(build_now_playing_strip_state(null, null)).toBeNull();
  });

  it("strip_state_carries_the_track_and_liked_state", () => {
    expect(build_now_playing_strip_state(track("a1", "t1"), true)).toMatchObject({
      spotify_album_id: "a1",
      spotify_track_uri: "spotify:track:t1",
      track_in_liked_songs: true,
    });
  });

  it("provisional_state_is_the_first_track_at_zero", () => {
    expect(build_provisional_now_playing_strip_state(album_with_tracks("a1", ["First", "Second"]), 5_000)).toMatchObject({
      track_name: "First",
      track_progress_ms: 0,
      track_progress_read_at_ms: 5_000,
      is_playing: true,
    });
    expect(build_provisional_now_playing_strip_state(album_with_tracks("a1", []), 5_000)).toBeNull();
  });

  it("provisional_state_shows_the_album_artists_and_an_unknown_liked_state", () => {
    expect(build_provisional_now_playing_strip_state(album_with_tracks("a1", ["First"]), 5_000)).toMatchObject({
      spotify_album_id: "a1",
      track_artist_names: "Album Artist",
      track_duration_ms: 180_000,
      track_in_liked_songs: null,
    });
  });

  it("strip_shows_only_over_the_settled_open_current_album_while_not_turned", () => {
    const strip_state = build_now_playing_strip_state(track("a1", "t1"), null);
    expect(should_show_now_playing_strip(strip_state, "a1", false)).toBe(true);
    expect(should_show_now_playing_strip(strip_state, "a2", false)).toBe(false);
    expect(should_show_now_playing_strip(strip_state, null, false)).toBe(false);
    expect(should_show_now_playing_strip(strip_state, "a1", true)).toBe(false);
    expect(should_show_now_playing_strip(null, "a1", false)).toBe(false);
  });
});
