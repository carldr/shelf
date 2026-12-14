import { describe, expect, it } from "vitest";
import { convert_spotify_player_album_to_guest_album } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";
import type { SavedAlbumSortOrder } from "../library/saved_album_sort_order";
import { ShelfNowPlayingFollowController } from "../shelf/shelf_now_playing_follow";
import {
  compute_now_playing_track_progress_ms,
  type SpotifyNowPlayingTrack,
} from "../spotify/spotify_now_playing_poller";
import type { SpotifyRateLimitBlock } from "../spotify/spotify_web_api_client";
import type { ShelfNowPlayingStripState } from "../views/shelf_now_playing_strip";
import type { ShelfView } from "../views/shelf_view";
import type {
  ShelfAccountState,
  ShelfLibraryState,
  ShelfNowPlayingState,
  ShelfResumablePausedTrack,
} from "./shelf_app_state_protocol";
import { ShelfAppStateRequestClient } from "./shelf_app_state_request_client";
import { ShelfWindowAppState, type ShelfWindowViewHooks } from "./shelf_window_app_state";

function create_library_state(
  album_view_available: boolean,
  saved_album_sort_order: SavedAlbumSortOrder = "recently_added",
  library_status_text = "",
): ShelfLibraryState {
  return {
    sorted_saved_albums: [],
    saved_album_sort_order,
    demo_mode_enabled: false,
    album_view_available,
    library_status_text,
  };
}

/** The time of the fake clock that each test window gets. */
const FAKE_NOW_MS = 5_000_000;

/** The call name and the album ids joined by commas. An empty list gives the call name alone. */
function describe_album_list_call(call_name: string, saved_albums: readonly SavedAlbum[]): string {
  return [call_name, saved_albums.map((saved_album) => saved_album.spotify_album_id).join(",")].filter(Boolean).join(" ");
}

/**
 * A shelf window with fake views. `calls` records each call on the hooks and the shelf view, in order.
 * Before the window shows its first view, it has no shelf view.
 */
function create_shelf_window_app_state_with_fakes(
  initial_shown_view: "shelf_view" | "other_view" | null,
  open_now_playing_album_in_new_shelf_view = false,
  with_after_album_list_reset = false,
) {
  let shown_view = initial_shown_view;
  const fake_clock = { now_ms: FAKE_NOW_MS };
  const calls: string[] = [];
  /** The ids of the last list the fake shelf view showed. `jump_to_album` finds only these. */
  let shown_album_ids: string[] = [];
  let shown_spotify_rate_limit_block: SpotifyRateLimitBlock | null = null;
  const fake_shelf_view = {
    show_albums: (sorted_saved_albums: readonly SavedAlbum[]) => {
      shown_album_ids = sorted_saved_albums.map((saved_album) => saved_album.spotify_album_id);
      calls.push(describe_album_list_call("show_albums", sorted_saved_albums));
    },
    show_albums_keeping_centre_album: (sorted_saved_albums: readonly SavedAlbum[]) => {
      shown_album_ids = sorted_saved_albums.map((saved_album) => saved_album.spotify_album_id);
      calls.push(describe_album_list_call("show_albums_keeping_centre_album", sorted_saved_albums));
    },
    jump_to_album: (spotify_album_id: string) => {
      const album_listed = shown_album_ids.includes(spotify_album_id);
      calls.push(`jump_to_album ${spotify_album_id} ${album_listed}`);
      return album_listed;
    },
    show_sort_order: (saved_album_sort_order: SavedAlbumSortOrder) =>
      calls.push(`show_sort_order ${saved_album_sort_order}`),
    show_sync_in_progress: (sync_progress_text: string | null) => calls.push(`show_sync_in_progress ${sync_progress_text}`),
    show_sync_status: (sync_status_text: string) => calls.push(`show_sync_status ${sync_status_text}`),
    set_now_playing_album: (spotify_album_id: string | null) => calls.push(`set_now_playing_album ${spotify_album_id}`),
    set_now_playing_track: (spotify_track_id: string | null) => calls.push(`set_now_playing_track ${spotify_track_id}`),
    show_now_playing_album_at_once: (spotify_album_id: string | null) =>
      calls.push(`show_now_playing_album_at_once ${spotify_album_id}`),
    show_now_playing_strip: (strip_state: ShelfNowPlayingStripState | null) =>
      calls.push(`show_now_playing_strip ${strip_state?.track_name ?? null}`),
    show_message: (message_text: string) => calls.push(`show_message ${message_text}`),
    // `calls` leaves it out, because each library showing sets it. `read_shown_spotify_rate_limit_block` reads it.
    set_spotify_rate_limit_block: (spotify_rate_limit_block: SpotifyRateLimitBlock | null) =>
      (shown_spotify_rate_limit_block = spotify_rate_limit_block),
  } as unknown as ShelfView;
  const view_hooks: ShelfWindowViewHooks = {
    is_any_view_shown: () => shown_view !== null,
    is_shelf_view_shown: () => shown_view === "shelf_view",
    get_shelf_view: () => (shown_view === null ? null : fake_shelf_view),
    show_view_for_current_state: async () => {
      calls.push("show_view_for_current_state");
    },
    apply_now_playing_track: (now_playing_track) =>
      calls.push(`apply_now_playing_track ${now_playing_track?.spotify_album_id ?? null}`),
    forget_failed_play: (current_album_id) => calls.push(`forget_failed_play ${current_album_id}`),
    listen_to_window_events: () => [],
    open_now_playing_album_in_new_shelf_view,
    after_album_list_reset: with_after_album_list_reset ? () => calls.push("after_album_list_reset") : undefined,
  };
  const shelf_app_state_request_client = new ShelfAppStateRequestClient(
    "shelf_popup",
    async () => {},
    async () => () => {},
    () => "request_1",
  );
  return {
    shelf_window_app_state: new ShelfWindowAppState(shelf_app_state_request_client, view_hooks, () => fake_clock.now_ms),
    calls,
    /** The clock of the window. A test moves it with `fake_clock.now_ms`. */
    fake_clock,
    fake_shelf_view,
    /** Shows the shelf view, as a window does when it has created it. */
    show_shelf_view: () => (shown_view = "shelf_view"),
    read_shown_spotify_rate_limit_block: () => shown_spotify_rate_limit_block,
  };
}

function create_now_playing_track(
  is_playing: boolean,
  spotify_album_id = "album_1",
  spotify_track_id = "track_1",
): SpotifyNowPlayingTrack {
  return {
    spotify_album_id,
    spotify_track_id,
    spotify_track_uri: `spotify:track:${spotify_track_id}`,
    track_name: `Track ${spotify_track_id}`,
    track_artist_names: "Artist",
    track_duration_ms: 200_000,
    track_progress_ms: 0,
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

const playing_track = create_now_playing_track(true);

function create_saved_album_with_first_track(spotify_album_id: string, first_track_name: string): SavedAlbum {
  return {
    spotify_album_id,
    spotify_album_uri: `spotify:album:${spotify_album_id}`,
    album_name: `Album ${spotify_album_id}`,
    artist_names: "Artist",
    release_year: 2001,
    added_at: "2026-01-01T00:00:00Z",
    cover_image_url: null,
    cover_dominant_colour: null,
    album_tracks: [
      {
        spotify_track_id: "first",
        spotify_track_uri: "spotify:track:first",
        track_name: first_track_name,
        duration_ms: 180_000,
      },
    ],
    album_track_count: 1,
  };
}

describe("ShelfWindowAppState", () => {
  it("rate_limit_block_shows_in_the_shelf_view_until_it_clears_and_reaches_a_new_shelf_view", () => {
    const spotify_rate_limit_block = { rate_limited_until_ms: FAKE_NOW_MS + 3_600_000, quota_exceeded: true };
    const account_state: ShelfAccountState = {
      spotify_client_id: "client_id_1",
      spotify_account_connected: true,
      connected_spotify_display_name: null,
      demo_mode_enabled: false,
      start_at_login: true,
      connection_status_message: null,
      spotify_rate_limit_block,
    };
    const { shelf_window_app_state, fake_shelf_view, read_shown_spotify_rate_limit_block, show_shelf_view } =
      create_shelf_window_app_state_with_fakes(null);
    shelf_window_app_state.apply_shelf_account_state(account_state);
    expect(read_shown_spotify_rate_limit_block()).toBeNull();
    show_shelf_view();
    shelf_window_app_state.apply_shelf_library_state(create_library_state(true));
    shelf_window_app_state.apply_shelf_sync_state({ sync_status_text: "", sync_progress_text: null });
    shelf_window_app_state.show_library_in_shelf_view(fake_shelf_view);
    expect(read_shown_spotify_rate_limit_block()).toEqual(spotify_rate_limit_block);
    shelf_window_app_state.apply_shelf_account_state({ ...account_state, spotify_rate_limit_block: null });
    expect(read_shown_spotify_rate_limit_block()).toBeNull();
  });

  it("first_library_state_shows_the_view_for_the_state", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes(null);
    shelf_window_app_state.apply_shelf_library_state(create_library_state(true));
    expect(calls).toEqual(["show_view_for_current_state"]);
  });

  it("library_change_with_the_same_availability_updates_the_shown_shelf_view_only", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.shelf_library_state = create_library_state(true);
    shelf_window_app_state.apply_shelf_library_state(create_library_state(true));
    expect(calls).toEqual(["show_sort_order recently_added", "show_albums_keeping_centre_album"]);
  });

  it("library_change_calls_after_album_list_reset_after_the_albums", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view", false, true);
    shelf_window_app_state.shelf_library_state = create_library_state(true);
    shelf_window_app_state.apply_shelf_library_state(create_library_state(true));
    expect(calls).toEqual([
      "show_sort_order recently_added",
      "show_albums_keeping_centre_album",
      "after_album_list_reset",
    ]);
  });

  it("sync_broadcast_that_adds_and_removes_albums_keeps_the_shelf_where_it_is_and_the_follower_reopens_it", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view", false, true);
    shelf_window_app_state.shelf_library_state = create_library_state_with_albums("a", "b", "c", "d");
    shelf_window_app_state.apply_shelf_library_state(create_library_state_with_albums("x", "a", "c", "d"));
    expect(calls).toEqual([
      "show_sort_order recently_added",
      "show_albums_keeping_centre_album x,a,c,d",
      "after_album_list_reset",
    ]);
  });

  it("library_change_between_demo_and_real_library_resets_the_shelf", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.shelf_library_state = { ...create_library_state_with_albums("a", "b"), demo_mode_enabled: true };
    shelf_window_app_state.apply_shelf_library_state(create_library_state_with_albums("c", "d"));
    expect(calls).toEqual(["show_sort_order recently_added", "show_albums c,d"]);
  });

  it("library_change_with_a_new_sort_order_reaches_the_shelf_view", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.shelf_library_state = create_library_state(true, "recently_added");
    shelf_window_app_state.apply_shelf_library_state(create_library_state(true, "artist_a_to_z"));
    expect(calls).toEqual(["show_sort_order artist_a_to_z", "show_albums"]);
  });

  it("library_change_while_another_view_shows_updates_only_the_shelf_view_sort_order", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("other_view");
    shelf_window_app_state.shelf_library_state = create_library_state(true);
    shelf_window_app_state.apply_shelf_library_state(create_library_state(true, "release_year"));
    expect(calls).toEqual(["show_sort_order release_year"]);
  });

  it("availability_change_shows_the_view_for_the_state_again", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.shelf_library_state = create_library_state(true);
    shelf_window_app_state.apply_shelf_library_state(create_library_state(false));
    expect(calls).toEqual(["show_sort_order recently_added", "show_view_for_current_state"]);
  });

  it("finished_sync_ends_the_overlay_and_shows_the_sync_status", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.apply_shelf_sync_state({ sync_status_text: "Synced today", sync_progress_text: null });
    expect(calls).toEqual(["show_sync_in_progress null", "show_sync_status Synced today"]);
  });

  it("green_bars_mark_only_a_playing_track_and_the_window_hook_gets_every_track", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.apply_shelf_now_playing_state({
      now_playing_track: create_now_playing_track(false),
      now_playing_track_in_liked_songs: null,
      resumable_paused_track: null,
      now_playing_guest_album: null,
    });
    expect(calls).toEqual(["set_now_playing_album null", "set_now_playing_track null", "apply_now_playing_track album_1"]);
  });

  it("now_playing_state_keeps_whether_the_track_is_in_liked_songs", () => {
    const { shelf_window_app_state } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.apply_shelf_now_playing_state({
      now_playing_track: playing_track,
      now_playing_track_in_liked_songs: true,
      resumable_paused_track: null,
      now_playing_guest_album: null,
    });
    expect(shelf_window_app_state.now_playing_track_in_liked_songs).toBe(true);
  });

  it("new_shelf_view_gets_the_green_bars_of_a_track_that_played_before_it_existed", () => {
    const { shelf_window_app_state, calls, fake_shelf_view, show_shelf_view } =
      create_shelf_window_app_state_with_fakes(null);
    shelf_window_app_state.apply_shelf_now_playing_state({ now_playing_track: playing_track, now_playing_track_in_liked_songs: null, resumable_paused_track: null, now_playing_guest_album: null });
    shelf_window_app_state.shelf_sync_state = { sync_status_text: "", sync_progress_text: null };
    shelf_window_app_state.shelf_library_state = create_library_state(true);
    show_shelf_view();
    calls.length = 0;
    shelf_window_app_state.show_library_in_shelf_view(fake_shelf_view);
    expect(calls).toContain("set_now_playing_album album_1");
    expect(calls).toContain("set_now_playing_track track_1");
  });

  it("shelf_view_shows_the_library_status_after_the_albums", () => {
    const { shelf_window_app_state, calls, fake_shelf_view } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.shelf_sync_state = { sync_status_text: "", sync_progress_text: null };
    shelf_window_app_state.shelf_library_state = create_library_state(true, "recently_added", "240 albums");
    shelf_window_app_state.show_library_in_shelf_view(fake_shelf_view);
    expect(calls.slice(2)).toEqual(["show_albums", "show_sync_status 240 albums"]);
  });

  it("shelf_view_during_a_sync_shows_only_the_sync_progress", () => {
    const { shelf_window_app_state, calls, fake_shelf_view } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.shelf_sync_state = { sync_status_text: "", sync_progress_text: "Syncing" };
    shelf_window_app_state.shelf_library_state = create_library_state(true, "recently_added", "240 albums");
    shelf_window_app_state.show_library_in_shelf_view(fake_shelf_view);
    expect(calls.slice(2)).toEqual(["show_sync_in_progress Syncing"]);
  });

  it("new_shelf_view_opens_the_now_playing_album_at_its_first_albums_after_a_sync", () => {
    const { shelf_window_app_state, calls, fake_shelf_view } = create_shelf_window_app_state_with_fakes(
      "shelf_view",
      true,
    );
    shelf_window_app_state.apply_shelf_now_playing_state({ now_playing_track: playing_track, now_playing_track_in_liked_songs: null, resumable_paused_track: null, now_playing_guest_album: null });
    shelf_window_app_state.shelf_sync_state = { sync_status_text: "", sync_progress_text: "Syncing" };
    shelf_window_app_state.shelf_library_state = create_library_state(true);
    shelf_window_app_state.show_library_in_shelf_view(fake_shelf_view);
    calls.length = 0;
    shelf_window_app_state.shelf_sync_state = { sync_status_text: "", sync_progress_text: null };
    shelf_window_app_state.apply_shelf_library_state(create_library_state(true));
    shelf_window_app_state.apply_shelf_library_state(create_library_state(true));
    expect(calls).toEqual([
      "show_sort_order recently_added",
      "show_albums",
      "show_now_playing_album_at_once album_1",
      "show_sort_order recently_added",
      "show_albums_keeping_centre_album",
    ]);
  });

  it("new_shelf_view_without_a_current_track_opens_the_album_of_the_resumable_paused_track", () => {
    const { shelf_window_app_state, calls, fake_shelf_view } = create_shelf_window_app_state_with_fakes(
      "shelf_view",
      true,
    );
    shelf_window_app_state.apply_shelf_now_playing_state({
      now_playing_track: null,
      now_playing_track_in_liked_songs: null,
      resumable_paused_track: RESUMABLE_PAUSED_TRACK_T3_OF_ALBUM_1,
      now_playing_guest_album: null,
    });
    shelf_window_app_state.shelf_sync_state = { sync_status_text: "", sync_progress_text: null };
    shelf_window_app_state.shelf_library_state = create_library_state(true);
    shelf_window_app_state.show_library_in_shelf_view(fake_shelf_view);
    expect(calls).toContain("show_now_playing_album_at_once album_1");
    expect(shelf_window_app_state.current_or_resumable_paused_album_id).toBe("album_1");
  });

  it("window_without_the_hook_option_does_not_open_the_now_playing_album_in_a_new_shelf_view", () => {
    const { shelf_window_app_state, calls, fake_shelf_view } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.apply_shelf_now_playing_state({ now_playing_track: playing_track, now_playing_track_in_liked_songs: null, resumable_paused_track: null, now_playing_guest_album: null });
    shelf_window_app_state.shelf_sync_state = { sync_status_text: "", sync_progress_text: null };
    shelf_window_app_state.shelf_library_state = create_library_state(true);
    shelf_window_app_state.show_library_in_shelf_view(fake_shelf_view);
    expect(calls).not.toContain("show_now_playing_album_at_once album_1");
  });

  it("guest_joins_the_list_before_the_window_hook_runs", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.shelf_library_state = create_library_state_with_albums("a", "b");
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("g"));
    expect(calls).toEqual([
      "show_albums_keeping_centre_album a,g,b",
      "set_now_playing_album g",
      "set_now_playing_track t1",
      "apply_now_playing_track g",
    ]);
  });

  it("library_broadcast_shows_the_guest_in_its_place", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.shelf_library_state = create_library_state_with_albums("a", "b");
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("g"));
    calls.length = 0;
    shelf_window_app_state.apply_shelf_library_state(create_library_state_with_albums("a", "b"));
    expect(calls).toContain("show_albums_keeping_centre_album a,g,b");
  });

  it("library_that_takes_in_the_guest_album_keeps_the_shelf_where_it_is_and_the_follower_reopens_it", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view", false, true);
    shelf_window_app_state.shelf_library_state = create_library_state_with_albums("a", "b");
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("g"));
    calls.length = 0;
    shelf_window_app_state.apply_shelf_library_state(create_library_state_with_albums("g", "a", "b"));
    expect(calls).toEqual([
      "show_sort_order recently_added",
      "show_albums_keeping_centre_album g,a,b",
      "after_album_list_reset",
    ]);
  });

  it("library_that_takes_in_the_guest_album_and_another_album_keeps_the_shelf_where_it_is", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.shelf_library_state = create_library_state_with_albums("a", "b");
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("g"));
    calls.length = 0;
    shelf_window_app_state.apply_shelf_library_state(create_library_state_with_albums("g", "c", "a", "b"));
    expect(calls).toContain("show_albums_keeping_centre_album g,c,a,b");
  });

  it("library_that_takes_in_a_guest_album_after_another_guest_plays_keeps_the_shelf_where_it_is", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view", false, true);
    shelf_window_app_state.shelf_library_state = create_library_state_with_albums("a", "b");
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("g"));
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("h"));
    calls.length = 0;
    shelf_window_app_state.apply_shelf_library_state(create_library_state_with_albums("g", "a", "b"));
    expect(calls).toEqual([
      "show_sort_order recently_added",
      "show_albums_keeping_centre_album g,h,a,b",
      "after_album_list_reset",
    ]);
  });

  it("library_with_a_new_sort_order_resets_the_shelf", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view", false, true);
    shelf_window_app_state.shelf_library_state = create_library_state_with_albums("a", "b");
    shelf_window_app_state.apply_shelf_library_state({
      ...create_library_state_with_albums("b", "a"),
      saved_album_sort_order: "artist_a_to_z",
    });
    expect(calls).toEqual(["show_sort_order artist_a_to_z", "show_albums b,a", "after_album_list_reset"]);
  });

  it("now_playing_broadcast_with_the_same_guest_does_not_replace_the_list", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.shelf_library_state = create_library_state_with_albums("a", "b");
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("g"));
    calls.length = 0;
    // Each broadcast arrives as a new object, so an equal guest in another object is the same guest.
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("g"));
    expect(calls.filter((call) => call.startsWith("show_albums"))).toEqual([]);
  });

  it("guest_that_leaves_leaves_the_list", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.shelf_library_state = create_library_state_with_albums("a", "b");
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("g"));
    calls.length = 0;
    shelf_window_app_state.apply_shelf_now_playing_state({
      now_playing_track: null,
      now_playing_track_in_liked_songs: null,
      resumable_paused_track: null,
      now_playing_guest_album: null,
    });
    expect(calls[0]).toBe("show_albums_keeping_centre_album a,b");
  });

  it("jump_to_a_guest_before_its_broadcast_happens_when_the_guest_joins_the_list", () => {
    const { shelf_window_app_state, calls, fake_shelf_view } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.apply_shelf_library_state(create_library_state_with_albums("a", "b"));
    calls.length = 0;
    shelf_window_app_state.jump_shelf_view_to_album_once_listed(fake_shelf_view, "g");
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("g"));
    expect(calls.filter((call) => call.startsWith("show_albums") || call.startsWith("jump_to_album"))).toEqual([
      "jump_to_album g false",
      "show_albums_keeping_centre_album a,g,b",
      "jump_to_album g true",
    ]);
  });

  it("jump_to_the_album_of_the_resumable_paused_track_happens_when_the_list_holds_it", () => {
    const { shelf_window_app_state, calls, fake_shelf_view } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.apply_shelf_library_state(create_library_state_with_albums("a", "b"));
    shelf_window_app_state.apply_shelf_now_playing_state({
      now_playing_track: null,
      now_playing_track_in_liked_songs: null,
      resumable_paused_track: RESUMABLE_PAUSED_TRACK_T3_OF_ALBUM_1,
      now_playing_guest_album: null,
    });
    shelf_window_app_state.jump_shelf_view_to_album_once_listed(fake_shelf_view, "album_1");
    calls.length = 0;
    shelf_window_app_state.apply_shelf_library_state(create_library_state_with_albums("a", "album_1"));
    expect(calls.filter((call) => call.startsWith("jump_to_album"))).toEqual(["jump_to_album album_1 true"]);
  });

  it("jump_awaiting_a_list_is_dropped_when_cancelled", () => {
    const { shelf_window_app_state, calls, fake_shelf_view } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.apply_shelf_library_state(create_library_state_with_albums("a", "b"));
    shelf_window_app_state.jump_shelf_view_to_album_once_listed(fake_shelf_view, "g");
    shelf_window_app_state.cancel_album_jump_awaiting_list();
    calls.length = 0;
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("g"));
    expect(calls.filter((call) => call.startsWith("jump_to_album"))).toEqual([]);
  });

  it("jump_awaiting_a_list_is_dropped_when_another_album_is_current", () => {
    const { shelf_window_app_state, calls, fake_shelf_view } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.apply_shelf_library_state(create_library_state_with_albums("a", "b"));
    shelf_window_app_state.jump_shelf_view_to_album_once_listed(fake_shelf_view, "g");
    calls.length = 0;
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("h"));
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state_with_guest("g"));
    expect(calls.filter((call) => call.startsWith("jump_to_album"))).toEqual([]);
  });

  it("strip_shows_the_current_track", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.now_playing_track = playing_track;
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    expect(calls).toEqual(["show_now_playing_strip Track track_1"]);
  });

  it("strip_shows_the_current_track_while_the_user_browses", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    const now_playing_follow_controller = new ShelfNowPlayingFollowController({
      now_ms: () => FAKE_NOW_MS,
      set_timeout: () => 0 as unknown as ReturnType<typeof setTimeout>,
      clear_timeout: () => {},
      bring_album_to_middle_and_open: () => {},
      close_shelf_settings_panel: () => {},
    });
    now_playing_follow_controller.note_browse_interaction();
    shelf_window_app_state.now_playing_track = playing_track;
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    expect(now_playing_follow_controller.is_following()).toBe(false);
    expect(calls).toEqual(["show_now_playing_strip Track track_1"]);
  });

  it("provisional_strip_holds_until_a_broadcast_of_another_track", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.now_playing_track = playing_track;
    shelf_window_app_state.show_provisional_now_playing_strip(create_saved_album_with_first_track("album_2", "First"));
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    shelf_window_app_state.apply_shelf_now_playing_state({
      now_playing_track: create_now_playing_track(true, "album_2", "t9"),
      now_playing_track_in_liked_songs: null,
      resumable_paused_track: null,
      now_playing_guest_album: null,
    });
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    expect(calls.filter((call) => call.startsWith("show_now_playing_strip"))).toEqual([
      "show_now_playing_strip First",
      "show_now_playing_strip Track t9",
    ]);
  });

  it("provisional_strip_reads_its_progress_time_from_the_given_clock", () => {
    const { shelf_window_app_state, fake_shelf_view } = create_shelf_window_app_state_with_fakes("shelf_view");
    const shown_strip_states: (ShelfNowPlayingStripState | null)[] = [];
    fake_shelf_view.show_now_playing_strip = (strip_state) => shown_strip_states.push(strip_state);
    shelf_window_app_state.show_provisional_now_playing_strip(create_saved_album_with_first_track("album_2", "First"));
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    expect(shown_strip_states[0]?.track_progress_read_at_ms).toBe(FAKE_NOW_MS);
  });

  it("provisional_strip_outlasts_a_broadcast_of_the_track_from_before_the_click", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.now_playing_track = playing_track;
    shelf_window_app_state.show_provisional_now_playing_strip(create_saved_album_with_first_track("album_2", "First"));
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    shelf_window_app_state.apply_shelf_now_playing_state({
      now_playing_track: playing_track,
      now_playing_track_in_liked_songs: true,
      resumable_paused_track: null,
      now_playing_guest_album: null,
    });
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    expect(calls.filter((call) => call.startsWith("show_now_playing_strip"))).toEqual([
      "show_now_playing_strip First",
      "show_now_playing_strip First",
    ]);
  });

  it("strip_without_a_current_track_shows_the_resumable_paused_track_paused", () => {
    const { shelf_window_app_state, fake_shelf_view } = create_shelf_window_app_state_with_fakes("shelf_view");
    const shown_strip_states: (ShelfNowPlayingStripState | null)[] = [];
    fake_shelf_view.show_now_playing_strip = (strip_state) => shown_strip_states.push(strip_state);
    shelf_window_app_state.apply_shelf_now_playing_state({
      now_playing_track: null,
      now_playing_track_in_liked_songs: null,
      resumable_paused_track: RESUMABLE_PAUSED_TRACK_T3_OF_ALBUM_1,
      now_playing_guest_album: null,
    });
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    expect(shown_strip_states).toEqual([
      {
        spotify_album_id: "album_1",
        spotify_track_uri: "spotify:track:t3",
        track_name: "Track t3",
        track_artist_names: "Artist A, Artist B",
        track_duration_ms: 240_000,
        track_progress_ms: 61_000,
        track_progress_read_at_ms: 0,
        is_playing: false,
        track_in_liked_songs: null,
      },
    ]);
  });

  it("strip_of_the_resumable_paused_track_gives_way_to_a_track_that_plays", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.apply_shelf_now_playing_state({
      now_playing_track: null,
      now_playing_track_in_liked_songs: null,
      resumable_paused_track: RESUMABLE_PAUSED_TRACK_T3_OF_ALBUM_1,
      now_playing_guest_album: null,
    });
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    shelf_window_app_state.apply_shelf_now_playing_state({
      now_playing_track: create_now_playing_track(true, "album_2", "t9"),
      now_playing_track_in_liked_songs: null,
      resumable_paused_track: null,
      now_playing_guest_album: null,
    });
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    expect(calls.filter((call) => call.startsWith("show_now_playing_strip"))).toEqual([
      "show_now_playing_strip Track t3",
      "show_now_playing_strip Track t9",
    ]);
  });

  it("play_pause_tap_shows_the_paused_state_at_once_and_its_progress_stops", () => {
    const { shelf_window_app_state, fake_clock, read_shown_strip_states } =
      create_shelf_window_app_state_with_strip_recording();
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state(TRACK_T1_PLAYING_AT_42_SECONDS));
    fake_clock.now_ms += 3_000;
    shelf_window_app_state.show_provisional_play_pause_strip();
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    const paused_strip_state = read_shown_strip_states().at(-1)!;
    expect(paused_strip_state.is_playing).toBe(false);
    expect(compute_now_playing_track_progress_ms(paused_strip_state, fake_clock.now_ms)).toBe(45_000);
    expect(compute_now_playing_track_progress_ms(paused_strip_state, fake_clock.now_ms + 10_000)).toBe(45_000);
  });

  it("play_pause_tap_on_a_paused_track_shows_the_playing_state_at_once_and_its_progress_runs_on", () => {
    const { shelf_window_app_state, fake_clock, read_shown_strip_states } =
      create_shelf_window_app_state_with_strip_recording();
    shelf_window_app_state.apply_shelf_now_playing_state(
      create_now_playing_state({ ...TRACK_T1_PLAYING_AT_42_SECONDS, is_playing: false }),
    );
    fake_clock.now_ms += 3_000;
    shelf_window_app_state.show_provisional_play_pause_strip();
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    const playing_strip_state = read_shown_strip_states().at(-1)!;
    expect(playing_strip_state.is_playing).toBe(true);
    expect(compute_now_playing_track_progress_ms(playing_strip_state, fake_clock.now_ms)).toBe(42_000);
    expect(compute_now_playing_track_progress_ms(playing_strip_state, fake_clock.now_ms + 2_000)).toBe(44_000);
  });

  it("second_play_pause_tap_before_a_broadcast_flips_the_provisional_state_back", () => {
    const { shelf_window_app_state, fake_clock, read_shown_strip_states } =
      create_shelf_window_app_state_with_strip_recording();
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state(TRACK_T1_PLAYING_AT_42_SECONDS));
    fake_clock.now_ms += 3_000;
    shelf_window_app_state.show_provisional_play_pause_strip();
    fake_clock.now_ms += 5_000;
    shelf_window_app_state.show_provisional_play_pause_strip();
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    const playing_strip_state = read_shown_strip_states().at(-1)!;
    expect(playing_strip_state.is_playing).toBe(true);
    expect(compute_now_playing_track_progress_ms(playing_strip_state, fake_clock.now_ms)).toBe(45_000);
  });

  it("broadcast_that_confirms_the_pause_changes_neither_the_play_state_nor_the_progress", () => {
    const { shelf_window_app_state, fake_clock, read_shown_strip_states } =
      create_shelf_window_app_state_with_strip_recording();
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state(TRACK_T1_PLAYING_AT_42_SECONDS));
    fake_clock.now_ms += 3_000;
    shelf_window_app_state.show_provisional_play_pause_strip();
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    fake_clock.now_ms += 1_000;
    shelf_window_app_state.apply_shelf_now_playing_state(
      create_now_playing_state({
        ...TRACK_T1_PLAYING_AT_42_SECONDS,
        is_playing: false,
        track_progress_ms: 45_000,
        track_progress_read_at_ms: fake_clock.now_ms,
      }),
    );
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    const [provisional_strip_state, confirmed_strip_state] = read_shown_strip_states().slice(-2);
    expect(confirmed_strip_state.is_playing).toBe(provisional_strip_state.is_playing);
    expect(compute_now_playing_track_progress_ms(confirmed_strip_state, fake_clock.now_ms)).toBe(
      compute_now_playing_track_progress_ms(provisional_strip_state, fake_clock.now_ms),
    );
  });

  it("broadcast_of_another_play_state_replaces_the_provisional_play_pause_state", () => {
    const { shelf_window_app_state, fake_clock, read_shown_strip_states } =
      create_shelf_window_app_state_with_strip_recording();
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state(TRACK_T1_PLAYING_AT_42_SECONDS));
    shelf_window_app_state.show_provisional_play_pause_strip();
    fake_clock.now_ms += 1_000;
    shelf_window_app_state.apply_shelf_now_playing_state(
      create_now_playing_state({
        ...TRACK_T1_PLAYING_AT_42_SECONDS,
        track_progress_ms: 43_000,
        track_progress_read_at_ms: fake_clock.now_ms,
      }),
    );
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    const spotify_strip_state = read_shown_strip_states().at(-1)!;
    expect(spotify_strip_state.is_playing).toBe(true);
    expect(compute_now_playing_track_progress_ms(spotify_strip_state, fake_clock.now_ms)).toBe(43_000);
  });

  it("window_message_after_a_play_pause_tap_shows_the_message_and_the_state_from_before_the_tap", () => {
    const { shelf_window_app_state, fake_clock, read_shown_strip_states, calls } =
      create_shelf_window_app_state_with_strip_recording();
    shelf_window_app_state.apply_shelf_now_playing_state(create_now_playing_state(TRACK_T1_PLAYING_AT_42_SECONDS));
    fake_clock.now_ms += 3_000;
    shelf_window_app_state.show_provisional_play_pause_strip();
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    fake_clock.now_ms += 1_000;
    shelf_window_app_state.apply_shelf_window_message({ message_text: "Shelf could not pause." });
    const restored_strip_state = read_shown_strip_states().at(-1)!;
    expect(calls).toContain("show_message Shelf could not pause.");
    expect(restored_strip_state.is_playing).toBe(true);
    expect(compute_now_playing_track_progress_ms(restored_strip_state, fake_clock.now_ms)).toBe(46_000);
  });

  it("play_pause_tap_on_the_resumable_paused_track_shows_it_playing_until_a_broadcast", () => {
    const { shelf_window_app_state, fake_clock, read_shown_strip_states } =
      create_shelf_window_app_state_with_strip_recording();
    shelf_window_app_state.apply_shelf_now_playing_state({
      now_playing_track: null,
      now_playing_track_in_liked_songs: null,
      resumable_paused_track: RESUMABLE_PAUSED_TRACK_T3_OF_ALBUM_1,
      now_playing_guest_album: null,
    });
    shelf_window_app_state.show_provisional_play_pause_strip();
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    const provisional_strip_state = read_shown_strip_states().at(-1)!;
    expect(provisional_strip_state.track_name).toBe("Track t3");
    expect(provisional_strip_state.is_playing).toBe(true);
    expect(compute_now_playing_track_progress_ms(provisional_strip_state, fake_clock.now_ms + 1_000)).toBe(62_000);
    shelf_window_app_state.apply_shelf_now_playing_state(
      create_now_playing_state(create_now_playing_track(true, "album_1", "t3")),
    );
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    expect(read_shown_strip_states().at(-1)!.track_progress_ms).toBe(0);
  });

  it("window_message_drops_the_provisional_strip_because_the_play_failed", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.now_playing_track = playing_track;
    shelf_window_app_state.show_provisional_now_playing_strip(create_saved_album_with_first_track("album_2", "First"));
    shelf_window_app_state.show_now_playing_strip_in_shelf_view();
    shelf_window_app_state.apply_shelf_window_message({ message_text: "Spotify could not play the album." });
    expect(calls.filter((call) => call.startsWith("show_now_playing_strip") || call.startsWith("show_message"))).toEqual([
      "show_now_playing_strip First",
      "show_message Spotify could not play the album.",
      "show_now_playing_strip Track track_1",
    ]);
  });

  it("window_message_makes_the_follower_forget_the_failed_play_and_shows_the_strip_without_a_move", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.now_playing_track = playing_track;
    shelf_window_app_state.show_provisional_now_playing_strip(create_saved_album_with_first_track("album_2", "First"));
    calls.length = 0;
    shelf_window_app_state.apply_shelf_window_message({ message_text: "Spotify could not play the album." });
    expect(calls).toEqual([
      "show_message Spotify could not play the album.",
      `forget_failed_play ${playing_track.spotify_album_id}`,
      "show_now_playing_strip Track track_1",
    ]);
  });
});

/** Track t1 of album_1 plays, at 0:42 when the window clock starts. */
const TRACK_T1_PLAYING_AT_42_SECONDS: SpotifyNowPlayingTrack = {
  ...create_now_playing_track(true),
  track_progress_ms: 42_000,
  track_progress_read_at_ms: FAKE_NOW_MS,
};

function create_now_playing_state(now_playing_track: SpotifyNowPlayingTrack): ShelfNowPlayingState {
  return {
    now_playing_track,
    now_playing_track_in_liked_songs: null,
    resumable_paused_track: null,
    now_playing_guest_album: null,
  };
}

/** A window with a shown shelf view, whose fake view also keeps each strip state it gets. */
function create_shelf_window_app_state_with_strip_recording() {
  const window_with_fakes = create_shelf_window_app_state_with_fakes("shelf_view");
  const shown_strip_states: ShelfNowPlayingStripState[] = [];
  const record_strip_call = window_with_fakes.fake_shelf_view.show_now_playing_strip;
  window_with_fakes.fake_shelf_view.show_now_playing_strip = (strip_state) => {
    record_strip_call(strip_state);
    if (strip_state) {
      shown_strip_states.push(strip_state);
    }
  };
  return { ...window_with_fakes, read_shown_strip_states: () => shown_strip_states };
}

function create_library_state_with_albums(...spotify_album_ids: string[]): ShelfLibraryState {
  return {
    ...create_library_state(true),
    sorted_saved_albums: spotify_album_ids.map((spotify_album_id) =>
      create_saved_album_with_first_track(spotify_album_id, "First"),
    ),
  };
}

/** Track t1 of the album `spotify_album_id` plays, and that album is the guest. */
function create_now_playing_state_with_guest(spotify_album_id: string): ShelfNowPlayingState {
  const now_playing_track = create_now_playing_track(true, spotify_album_id, "t1");
  return {
    now_playing_track,
    now_playing_track_in_liked_songs: null,
    resumable_paused_track: null,
    now_playing_guest_album: convert_spotify_player_album_to_guest_album(now_playing_track.spotify_player_album),
  };
}

const RESUMABLE_PAUSED_TRACK_T3_OF_ALBUM_1: ShelfResumablePausedTrack = {
  spotify_album_id: "album_1",
  spotify_album_uri: "spotify:album:album_1",
  spotify_track_uri: "spotify:track:t3",
  track_name: "Track t3",
  track_artist_names: "Artist A, Artist B",
  track_duration_ms: 240_000,
  track_progress_ms: 61_000,
};
