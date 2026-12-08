import { describe, expect, it } from "vitest";
import type { SavedAlbum } from "../library/saved_album";
import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";
import type { ShelfAppStateRequest, ShelfResumablePausedTrack } from "./shelf_app_state_protocol";
import { ShelfAppStateRequestClient } from "./shelf_app_state_request_client";
import { create_shelf_window_shelf_view_options } from "./shelf_window_app_state_connection";

const SAVED_ALBUM_A1: SavedAlbum = {
  spotify_album_id: "a1",
  spotify_album_uri: "spotify:album:a1",
  album_name: "Album a1",
  artist_names: "Artist",
  release_year: 2000,
  added_at: "2024-01-01T00:00:00Z",
  cover_image_url: null,
  cover_dominant_colour: null,
  album_tracks: [],
  album_track_count: 0,
};

function create_now_playing_track_of_album_a1(is_playing: boolean): SpotifyNowPlayingTrack {
  return {
    spotify_album_id: "a1",
    spotify_track_id: "t1",
    spotify_track_uri: "spotify:track:t1",
    track_name: "Track t1",
    track_artist_names: "Artist",
    track_duration_ms: 200_000,
    track_progress_ms: 10_000,
    track_progress_read_at_ms: 0,
    is_playing,
    spotify_player_album: {
      id: "a1",
      uri: "spotify:album:a1",
      name: "Album a1",
      release_date: "2001",
      artists: [{ name: "Artist" }],
      images: [],
      total_tracks: 10,
    },
  };
}

/** Clicks album a1 with the given now-playing state, and records the requests sent and the albums of the play requests. */
async function click_album_a1(
  now_playing_track: SpotifyNowPlayingTrack | null,
  resumable_paused_track: ShelfResumablePausedTrack | null,
) {
  const sent_requests: ShelfAppStateRequest[] = [];
  const play_requested_album_ids: string[] = [];
  const provisional_strip_album_ids: string[] = [];
  let browse_interaction_count = 0;
  const shelf_app_state_request_client = new ShelfAppStateRequestClient(
    "shelf_edge",
    async (request) => {
      sent_requests.push(request);
    },
    async () => () => {},
    () => `request_${sent_requests.length + 1}`,
  );
  const shelf_view_options = create_shelf_window_shelf_view_options({
    shelf_app_state_request_client,
    shelf_view_controls: "edge_settings_panel",
    saved_album_sort_order: "recently_added",
    is_demo_mode_enabled: () => false,
    on_open_settings: () => {},
    on_browse_interaction: () => {
      browse_interaction_count += 1;
    },
    on_album_play_requested: (saved_album) => play_requested_album_ids.push(saved_album.spotify_album_id),
    show_provisional_now_playing_strip: (saved_album) => provisional_strip_album_ids.push(saved_album.spotify_album_id),
    get_now_playing_track: () => now_playing_track,
    get_resumable_paused_track: () => resumable_paused_track,
  });
  shelf_view_options.on_album_click(SAVED_ALBUM_A1);
  // The request client waits for its reply listener before it sends.
  await Promise.resolve();
  await Promise.resolve();
  return {
    sent_request_kinds: sent_requests.map((request) => request.request_kind),
    play_requested_album_ids,
    provisional_strip_album_ids,
    browse_interaction_count,
  };
}

describe("create_shelf_window_shelf_view_options", () => {
  it("click_that_pauses_or_resumes_is_no_play_request_and_no_browse_interaction", async () => {
    const pause_click = await click_album_a1(create_now_playing_track_of_album_a1(true), null);
    expect(pause_click).toEqual({
      sent_request_kinds: ["pause_playback"],
      play_requested_album_ids: [],
      provisional_strip_album_ids: [],
      browse_interaction_count: 0,
    });
    const resume_click = await click_album_a1(create_now_playing_track_of_album_a1(false), null);
    expect(resume_click).toEqual({
      sent_request_kinds: ["resume_playback"],
      play_requested_album_ids: [],
      provisional_strip_album_ids: [],
      browse_interaction_count: 0,
    });
  });

  it("click_that_plays_is_a_play_request_and_shows_a_provisional_strip", async () => {
    const play_click = await click_album_a1(null, null);
    expect(play_click).toEqual({
      sent_request_kinds: ["play_album"],
      play_requested_album_ids: ["a1"],
      provisional_strip_album_ids: ["a1"],
      browse_interaction_count: 0,
    });
  });
});
