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

/** Shelf view options with the given now-playing state, which record the requests sent and the calls they make. */
function create_recording_shelf_view_options(
  now_playing_track: SpotifyNowPlayingTrack | null,
  resumable_paused_track: ShelfResumablePausedTrack | null,
  provisional_now_playing_album_id: string | null = null,
) {
  const sent_requests: ShelfAppStateRequest[] = [];
  const recorded_calls = {
    play_requested_album_ids: [] as string[],
    provisional_strip_album_ids: [] as string[],
    provisional_play_pause_strip_count: 0,
    shown_strip_count: 0,
    browse_interaction_count: 0,
  };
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
    saved_album_sort_order: "recently_added",
    is_demo_mode_enabled: () => false,
    on_open_settings: () => {},
    on_browse_interaction: () => {
      recorded_calls.browse_interaction_count += 1;
    },
    shelf_window_app_state: {
      now_playing_track,
      resumable_paused_track,
      provisional_now_playing_album_id,
      show_provisional_now_playing_strip: (saved_album) =>
        recorded_calls.provisional_strip_album_ids.push(saved_album.spotify_album_id),
      show_provisional_play_pause_strip: () => {
        recorded_calls.provisional_play_pause_strip_count += 1;
      },
      show_now_playing_strip_in_shelf_view: () => {
        recorded_calls.shown_strip_count += 1;
      },
    },
    now_playing_follow_controller: {
      start_following: (spotify_album_id) => recorded_calls.play_requested_album_ids.push(spotify_album_id!),
    },
  });
  /** The request kinds sent so far, and the calls. The request client waits for its reply listener before it sends. */
  const read_recording = async () => {
    await Promise.resolve();
    await Promise.resolve();
    return { sent_request_kinds: sent_requests.map((request) => request.request_kind), ...recorded_calls };
  };
  return { shelf_view_options, read_recording };
}

/** Clicks album a1 with the given now-playing state, and records the requests sent and the calls the click made. */
async function click_album_a1(
  now_playing_track: SpotifyNowPlayingTrack | null,
  resumable_paused_track: ShelfResumablePausedTrack | null,
  provisional_now_playing_album_id: string | null = null,
) {
  const { shelf_view_options, read_recording } = create_recording_shelf_view_options(
    now_playing_track,
    resumable_paused_track,
    provisional_now_playing_album_id,
  );
  shelf_view_options.on_album_click(SAVED_ALBUM_A1);
  return read_recording();
}

const NO_REQUEST_AND_NO_CALL = {
  sent_request_kinds: [],
  play_requested_album_ids: [],
  provisional_strip_album_ids: [],
  provisional_play_pause_strip_count: 0,
  shown_strip_count: 0,
  browse_interaction_count: 0,
};

describe("create_shelf_window_shelf_view_options", () => {
  it("click_on_the_current_album_sends_nothing_and_is_no_browse_interaction", async () => {
    expect(await click_album_a1(create_now_playing_track_of_album_a1(true), null)).toEqual(NO_REQUEST_AND_NO_CALL);
    expect(await click_album_a1(create_now_playing_track_of_album_a1(false), null)).toEqual(NO_REQUEST_AND_NO_CALL);
  });

  it("second_click_on_an_album_that_a_click_just_played_sends_nothing", async () => {
    expect(await click_album_a1(null, null, "a1")).toEqual(NO_REQUEST_AND_NO_CALL);
  });

  it("click_that_plays_is_a_play_request_and_shows_a_provisional_strip", async () => {
    const play_click = await click_album_a1(null, null);
    expect(play_click).toEqual({
      sent_request_kinds: ["play_album"],
      play_requested_album_ids: ["a1"],
      provisional_strip_album_ids: ["a1"],
      provisional_play_pause_strip_count: 0,
      shown_strip_count: 1,
      browse_interaction_count: 0,
    });
  });

  it("pause_and_resume_clicks_show_a_provisional_play_pause_strip_before_they_send_their_request", async () => {
    const { shelf_view_options, read_recording } = create_recording_shelf_view_options(
      create_now_playing_track_of_album_a1(true),
      null,
    );
    shelf_view_options.on_now_playing_playback_control_click("pause_playback");
    shelf_view_options.on_now_playing_playback_control_click("resume_playback");
    expect(await read_recording()).toEqual({
      ...NO_REQUEST_AND_NO_CALL,
      sent_request_kinds: ["pause_playback", "resume_playback"],
      provisional_play_pause_strip_count: 2,
      shown_strip_count: 2,
    });
  });

  it("playback_control_click_sends_its_request_and_is_no_play_request_and_no_browse_interaction", async () => {
    const { shelf_view_options, read_recording } = create_recording_shelf_view_options(
      create_now_playing_track_of_album_a1(true),
      null,
    );
    shelf_view_options.on_now_playing_playback_control_click("skip_to_previous_track");
    shelf_view_options.on_now_playing_playback_control_click("pause_playback");
    shelf_view_options.on_now_playing_playback_control_click("resume_playback");
    shelf_view_options.on_now_playing_playback_control_click("skip_to_next_track");
    expect(await read_recording()).toEqual({
      ...NO_REQUEST_AND_NO_CALL,
      sent_request_kinds: ["skip_to_previous_track", "pause_playback", "resume_playback", "skip_to_next_track"],
      provisional_play_pause_strip_count: 2,
      shown_strip_count: 2,
    });
  });

  it("add_guest_album_to_library_sends_save_guest_album_and_is_no_play_request_and_no_browse_interaction", async () => {
    const { shelf_view_options, read_recording } = create_recording_shelf_view_options(
      create_now_playing_track_of_album_a1(true),
      null,
    );
    void shelf_view_options.on_add_guest_album_to_library(SAVED_ALBUM_A1);
    expect(await read_recording()).toEqual({ ...NO_REQUEST_AND_NO_CALL, sent_request_kinds: ["save_guest_album"] });
  });
});
