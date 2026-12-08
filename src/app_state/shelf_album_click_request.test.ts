import { describe, expect, it } from "vitest";
import type { SavedAlbum } from "../library/saved_album";
import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";
import { choose_album_click_request } from "./shelf_album_click_request";
import type { ShelfResumablePausedTrack } from "./shelf_app_state_protocol";

function album(spotify_album_id: string): SavedAlbum {
  return {
    spotify_album_id,
    spotify_album_uri: `spotify:album:${spotify_album_id}`,
    album_name: `Album ${spotify_album_id}`,
    artist_names: "Artist",
    release_year: 2000,
    added_at: "2024-01-01T00:00:00Z",
    cover_image_url: null,
    cover_dominant_colour: null,
    album_tracks: [],
    album_track_count: 0,
  };
}

function track(spotify_album_id: string, is_playing: boolean): SpotifyNowPlayingTrack {
  return {
    spotify_album_id,
    spotify_track_id: "t1",
    spotify_track_uri: "spotify:track:t1",
    track_name: "Track t1",
    track_artist_names: "Artist",
    track_duration_ms: 200_000,
    track_progress_ms: 10_000,
    track_progress_read_at_ms: 0,
    is_playing,
    spotify_player_album: {
      id: spotify_album_id,
      uri: `spotify:album:${spotify_album_id}`,
      name: `Album ${spotify_album_id}`,
      release_date: "2001",
      artists: [{ name: "Artist" }],
      images: [],
      total_tracks: 10,
    },
  };
}

function resumable_paused_track(spotify_album_id: string): ShelfResumablePausedTrack {
  return {
    spotify_album_id,
    spotify_album_uri: `spotify:album:${spotify_album_id}`,
    spotify_track_uri: "spotify:track:t3",
    track_progress_ms: 61_000,
  };
}

describe("choose_album_click_request", () => {
  it("click_on_the_playing_album_pauses", () => {
    expect(choose_album_click_request(album("a1"), track("a1", true), null)).toEqual({ request_kind: "pause_playback" });
  });

  it("click_on_the_paused_current_album_resumes", () => {
    expect(choose_album_click_request(album("a1"), track("a1", false), null)).toEqual({ request_kind: "resume_playback" });
  });

  it("click_on_another_album_plays_it", () => {
    expect(choose_album_click_request(album("a2"), track("a1", true), null)).toEqual({
      request_kind: "play_album",
      spotify_album_id: "a2",
    });
    expect(choose_album_click_request(album("a2"), null, null)).toEqual({ request_kind: "play_album", spotify_album_id: "a2" });
  });

  it("click_on_the_album_of_the_resumable_paused_track_resumes_without_a_current_track", () => {
    expect(choose_album_click_request(album("a1"), null, resumable_paused_track("a1"))).toEqual({
      request_kind: "resume_playback",
    });
    expect(choose_album_click_request(album("a2"), null, resumable_paused_track("a1"))).toEqual({
      request_kind: "play_album",
      spotify_album_id: "a2",
    });
  });
});
