import { describe, expect, it } from "vitest";
import type { SavedAlbumSortOrder } from "../library/saved_album_sort_order";
import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";
import type { ShelfView } from "../views/shelf_view";
import type { ShelfLibraryState } from "./shelf_app_state_protocol";
import { ShelfAppStateRequestClient } from "./shelf_app_state_request_client";
import { ShelfWindowAppState, type ShelfWindowViewHooks } from "./shelf_window_app_state";

function create_library_state(
  album_view_available: boolean,
  saved_album_sort_order: SavedAlbumSortOrder = "recently_added",
): ShelfLibraryState {
  return {
    sorted_saved_albums: [],
    saved_album_sort_order,
    demo_mode_enabled: false,
    album_view_available,
    library_status_text: "",
  };
}

/**
 * A shelf window with fake views. `calls` records each call on the hooks and the shelf view, in order.
 * Before the window shows its first view, it has no shelf view.
 */
function create_shelf_window_app_state_with_fakes(shown_view: "shelf_view" | "other_view" | null) {
  const calls: string[] = [];
  const fake_shelf_view = {
    show_albums: () => calls.push("show_albums"),
    show_sort_order: (saved_album_sort_order: SavedAlbumSortOrder) =>
      calls.push(`show_sort_order ${saved_album_sort_order}`),
    show_sync_in_progress: (sync_progress_text: string | null) => calls.push(`show_sync_in_progress ${sync_progress_text}`),
    show_sync_status: (sync_status_text: string) => calls.push(`show_sync_status ${sync_status_text}`),
    set_now_playing_album: (spotify_album_id: string | null) => calls.push(`set_now_playing_album ${spotify_album_id}`),
    set_now_playing_track: (spotify_track_id: string | null) => calls.push(`set_now_playing_track ${spotify_track_id}`),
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
    listen_to_window_events: () => [],
  };
  const shelf_app_state_request_client = new ShelfAppStateRequestClient(
    "shelf_popup",
    async () => {},
    async () => () => {},
    () => "request_1",
  );
  return { shelf_window_app_state: new ShelfWindowAppState(shelf_app_state_request_client, view_hooks), calls };
}

describe("ShelfWindowAppState", () => {
  it("first_library_state_shows_the_view_for_the_state", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes(null);
    shelf_window_app_state.apply_shelf_library_state(create_library_state(true));
    expect(calls).toEqual(["show_view_for_current_state"]);
  });

  it("library_change_with_the_same_availability_updates_the_shown_shelf_view_only", () => {
    const { shelf_window_app_state, calls } = create_shelf_window_app_state_with_fakes("shelf_view");
    shelf_window_app_state.shelf_library_state = create_library_state(true);
    shelf_window_app_state.apply_shelf_library_state(create_library_state(true));
    expect(calls).toEqual(["show_sort_order recently_added", "show_albums"]);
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
    const paused_track: SpotifyNowPlayingTrack = { spotify_album_id: "album_1", spotify_track_id: "track_1", is_playing: false };
    shelf_window_app_state.apply_shelf_now_playing_state({ now_playing_track: paused_track });
    expect(calls).toEqual(["set_now_playing_album null", "set_now_playing_track null", "apply_now_playing_track album_1"]);
  });
});
