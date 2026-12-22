import type { AlbumTrack, AlbumTracksLoad } from "../library/album_tracks";
import { insert_guest_album_into_sorted_albums, is_guest_album } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";
import type { SavedAlbumSortOrder } from "../library/saved_album_sort_order";
import type { SpotifyRateLimitBlock } from "../spotify/spotify_web_api_client";
import { ShelfAlbumSpinLayer } from "../shelf/shelf_album_spin_layer";
import { format_shelf_frame_timing_summary, summarise_shelf_frame_timings } from "../shelf/shelf_frame_timing_summary";
import { ShelfRenderer, type ShelfFrameTiming } from "../shelf/shelf_renderer";
import { choose_shelf_vertical_swipe_action } from "../shelf/shelf_vertical_swipe_action";
import { VerticalScrollGestureGate, type VerticalSwipeDirection } from "../shelf/vertical_scroll_gesture_gate";
import {
  create_shelf_settings_panel,
  type ShelfHorizontalDragTarget,
  type ShelfSettingsPanel,
} from "./shelf_settings_panel";
import { ShelfSpotifyRateLimitPanel } from "./shelf_spotify_rate_limit_panel";
import {
  block_shelf_touch_gestures_while_spotify_rate_limited,
  is_shelf_dom_event_dropped_while_spotify_rate_limited,
  type ShelfViewTouchGestureMethods,
} from "./shelf_spotify_rate_limit_shelf_input_block";
import {
  ShelfNowPlayingStrip,
  type ShelfNowPlayingPlaybackControlRequestKind,
  type ShelfNowPlayingStripState,
} from "./shelf_now_playing_strip";

/**
 * The popup and the Edge show the same shelf view. The shelf takes the full height,
 * and a settings icon over the shelf opens its settings panel.
 */
export interface ShelfViewOptions {
  saved_album_sort_order: SavedAlbumSortOrder;
  on_sort_order_change: (saved_album_sort_order: SavedAlbumSortOrder) => void;
  on_refresh_library: () => void;
  /** Shows the Settings view, after a click on Spotify settings in the settings panel. */
  on_open_settings: () => void;
  on_quit: () => void;
  on_album_click: (saved_album: SavedAlbum) => void;
  /**
   * Receives each browse interaction: a scroll, a drag, a swipe, a click on a spine, a sort change,
   * and a click in the settings panel or on its icon. A click that plays an album is no browse interaction.
   */
  on_browse_interaction: () => void;
  /**
   * Adds the now-playing track to Liked Songs or removes it, after a click on the heart. Rejects with the message
   * to show when Spotify refuses. A click on the heart is no browse interaction.
   */
  on_now_playing_track_like_change: (spotify_track_uri: string, track_in_liked_songs: boolean) => Promise<void>;
  /**
   * Asks Spotify to add the guest album to the library, after a click on the "+" on its open cover.
   * Resolves to whether Spotify added it. A click on the "+" is no browse interaction.
   */
  on_add_guest_album_to_library: (saved_album: SavedAlbum) => Promise<boolean>;
  /**
   * Sends the request of a click on the previous, play-pause or next button of the now-playing strip.
   * Such a click is no browse interaction.
   */
  on_now_playing_playback_control_click: (playback_control_request_kind: ShelfNowPlayingPlaybackControlRequestKind) => void;
  /**
   * Writes the link to the current track to the clipboard from this window, after a click on the share icon
   * on the open cover. Rejects when the write fails. A click on the share icon is no browse interaction.
   */
  write_text_to_clipboard: (clipboard_text: string) => Promise<void>;
  /** The album's stored tracks and a read of the rest from Spotify, or generated tracks in demo mode. */
  load_album_tracks: (saved_album: SavedAlbum) => AlbumTracksLoad;
  on_track_click: (saved_album: SavedAlbum, album_track: AlbumTrack) => void;
  /** Cached Spotify covers, or generated covers in demo mode. */
  load_cover_bitmap: (saved_album: SavedAlbum, size_px: number) => Promise<ImageBitmap | null>;
  /** Cached Spotify cover thumbnails, or generated ones in demo mode. */
  load_cover_thumbnail_bitmap: (saved_album: SavedAlbum) => Promise<ImageBitmap | null>;
  /**
   * Popup only: hides the popup window, after a swipe or scroll up over the shelf with no album open.
   * The Edge shelf has no window to hide, so it leaves this out, and there such a swipe does nothing.
   */
  hide_shelf_popup_window?: () => void;
  /** Dev builds only: receives the timing of each frame the shelf draws. The stress test replaces it. */
  on_frame?: (shelf_frame_timing: ShelfFrameTiming) => void;
}

/** An inline message stays on the shelf this long. */
const SHELF_MESSAGE_DURATION_MS = 5_000;

export interface ShelfView {
  /** Shows a short message over the shelf, such as a playback error. */
  show_message(message_text: string): void;
  /**
   * Shows the rate-limit panel over a dimmed shelf while the block lasts. The shelf then ignores every input,
   * but the settings icon and panel keep working. Null removes the panel and the dim layer at once.
   */
  set_spotify_rate_limit_block(spotify_rate_limit_block: SpotifyRateLimitBlock | null): void;
  set_now_playing_album(spotify_album_id: string | null): void;
  /** Marks the playing track on the back of a turned album. Null clears the mark. */
  set_now_playing_track(spotify_track_id: string | null): void;
  /**
   * Shows the now-playing strip over the open cover while its album is the settled open album and shows its cover.
   * Null hides the strip, for example when no track plays and no paused track can resume. While the shelf hides, the view keeps the state for later.
   */
  show_now_playing_strip(strip_state: ShelfNowPlayingStripState | null): void;
  /** Puts the album in the middle, open. Returns false if it is not in the album list. */
  jump_to_album(spotify_album_id: string): boolean;
  /**
   * Scrolls the album to the middle and opens it, as a click on its spine does.
   * A turned album goes back at once first. Returns false if the album is not in the album list.
   */
  bring_album_to_middle_and_open(spotify_album_id: string): boolean;
  /** Closes the centre album, so the shelf shows only spines. */
  close_centre_album(): void;
  /**
   * Clicks the element under a touch at page point (`touch_x`, `touch_y`). On the shelf canvas this runs the
   * canvas click path, because a touch on the Edge moves no pointer and makes no DOM click.
   */
  tap_at(touch_x: number, touch_y: number): void;
  /**
   * Moves the shelf content with a finger at once. A positive `delta_x` moves the content to the right.
   * Returns false when the shelf did not move, for example at its end.
   */
  drag_shelf_by(delta_x: number): boolean;
  /**
   * What a horizontal touch drag from page point (`touch_x`, `touch_y`) moves. A drag that starts on the sync overlay,
   * or on the settings icon or the layer around the open settings panel, moves nothing.
   */
  find_horizontal_drag_target_at(touch_x: number, touch_y: number): ShelfHorizontalDragTarget;
  /** Closes the settings panel. */
  close_shelf_settings_panel(): void;
  /** Scrolls the shelf so that the album nearest the middle is exactly in the middle. */
  settle_shelf(): void;
  /**
   * The drag travel that centres the album nearest the end of a flick's free travel, `free_drag_travel_x`.
   * The flick's momentum moves this far, so it stops on an album.
   */
  compute_momentum_drag_travel_x_landing_on_nearest_album(free_drag_travel_x: number): number;
  /**
   * Acts on one touch swipe at a page point, as one scroll down or up there does. A touch swipe is one action,
   * so it does not go through the gate that lets a trackpad swipe's many wheel events act once.
   */
  swipe_vertically_at(swipe_direction: VerticalSwipeDirection, touch_x: number, touch_y: number): void;
  /** The track list on the back of a turned album at a page point, if it has more tracks than it shows. Else null. */
  find_scrolling_track_list_at(touch_x: number, touch_y: number): HTMLElement | null;
  /**
   * Scrolls a track list that `find_scrolling_track_list_at` found, by one touch move.
   * Returns false when it did not scroll, because a rate-limit block started during the touch.
   */
  scroll_track_list_by(scrolling_track_list: HTMLElement, delta_y: number): boolean;
  /**
   * Without animation, puts the album in the middle and opens it, or closes the centre album for null
   * or an album not in the album list. Draws the result at once, also while the shelf is hidden.
   */
  show_now_playing_album_at_once(spotify_album_id: string | null): void;
  /** Shows a new album list with its middle album in the middle, closed. A turned album goes back at once first. */
  show_albums(sorted_saved_albums: readonly SavedAlbum[]): void;
  /**
   * Shows a new album list, such as the list with the guest album added or removed, and keeps the shelf where it is:
   * the centre album, its open amount and a turned album stay on screen. Albums after a joined or removed album move one place.
   */
  show_albums_keeping_centre_album(sorted_saved_albums: readonly SavedAlbum[]): void;
  /** Marks the library's sort order in the settings panel. */
  show_sort_order(saved_album_sort_order: SavedAlbumSortOrder): void;
  show_sync_status(sync_status_text: string): void;
  /**
   * While a sync runs, covers the shelf with a spinner and `sync_progress_text`, stops drawing,
   * and disables the settings panel's sort choices and Refresh,
   * because the library changes under the shelf. Null ends it.
   */
  show_sync_in_progress(sync_progress_text: string | null): void;
  pause(): void;
  resume(): void;
}

/**
 * Dev builds only: `VITE_SHELF_STRESS_TEST_ALBUM_COUNT=1200 pnpm tauri dev` repeats the library
 * to that many albums, sweeps the shelf back and forth, and reports frame timings each second
 * in the settings panel's sync status and the dev terminal.
 * VITE_SHELF_STRESS_TEST_WITHOUT_COVERS=1 and VITE_SHELF_STRESS_TEST_WITHOUT_JEWEL_CASE=1 leave
 * those parts out, to find what limits the frame rate.
 */
const STRESS_TEST_ALBUM_COUNT = import.meta.env.DEV
  ? Number(import.meta.env.VITE_SHELF_STRESS_TEST_ALBUM_COUNT ?? 0)
  : 0;
const STRESS_TEST_SWITCHES = {
  without_covers: import.meta.env.DEV && import.meta.env.VITE_SHELF_STRESS_TEST_WITHOUT_COVERS === "1",
  without_jewel_case: import.meta.env.DEV && import.meta.env.VITE_SHELF_STRESS_TEST_WITHOUT_JEWEL_CASE === "1",
};

/**
 * The library screen: the shelf, with a settings icon and panel over it.
 * Create it once; the shelf keeps its GPU state between showings.
 */
export async function create_shelf_view(container: HTMLElement, options: ShelfViewOptions): Promise<ShelfView> {
  container.innerHTML = `
    <section class="shelf_view">
      <div class="shelf_view_canvas_host">
        <p class="shelf_view_message" role="alert" hidden></p>
        <div class="shelf_view_sync_overlay" hidden>
          <div class="shelf_view_sync_spinner" aria-hidden="true"></div>
          <p class="shelf_view_sync_progress" role="status"></p>
        </div>
      </div>
    </section>`;

  const message_element = container.querySelector<HTMLElement>(".shelf_view_message")!;
  let message_timer: ReturnType<typeof setTimeout> | undefined;
  const show_message = (message_text: string) => {
    message_element.textContent = message_text;
    message_element.hidden = false;
    clearTimeout(message_timer);
    message_timer = setTimeout(() => (message_element.hidden = true), SHELF_MESSAGE_DURATION_MS);
  };
  const sync_overlay_element = container.querySelector<HTMLElement>(".shelf_view_sync_overlay")!;
  const sync_progress_element = container.querySelector<HTMLElement>(".shelf_view_sync_progress")!;
  let sync_in_progress = false;
  let window_shown = true;
  /** The last strip state the window gave. The strip shows it again when the shelf shows again. */
  let now_playing_strip_state: ShelfNowPlayingStripState | null = null;

  const canvas_host_element = container.querySelector<HTMLElement>(".shelf_view_canvas_host")!;
  const shelf_settings_panel: ShelfSettingsPanel = create_shelf_settings_panel(canvas_host_element, {
    saved_album_sort_order: options.saved_album_sort_order,
    on_sort_order_change: (saved_album_sort_order) => {
      options.on_browse_interaction();
      options.on_sort_order_change(saved_album_sort_order);
    },
    on_refresh_library: options.on_refresh_library,
    on_open_spotify_settings: options.on_open_settings,
    on_quit: options.on_quit,
    on_settings_panel_interaction: options.on_browse_interaction,
  });
  // After the settings panel, so that the rate-limit dim layer covers the sync overlay but not the settings.
  const spotify_rate_limit_panel = new ShelfSpotifyRateLimitPanel(canvas_host_element);
  let spotify_rate_limit_block_lasts = false;
  /** During a rate-limit block, a click, a key press or a wheel event outside the settings stops here. */
  const is_dom_event_dropped_while_spotify_rate_limited = (dom_event: Event, pressed_key: string | null) =>
    is_shelf_dom_event_dropped_while_spotify_rate_limited({
      shelf_input_blocked: spotify_rate_limit_block_lasts,
      event_target_is_shelf_settings_element:
        dom_event.target instanceof Element && shelf_settings_panel.contains_element(dom_event.target),
      pressed_key,
    });
  // The dim layer takes the pointer over the shelf. But a key press on a focused button of the shelf makes a click,
  // and a key press can scroll a focused track list. These two listeners stop both before they reach the shelf.
  canvas_host_element.addEventListener(
    "click",
    (click_event) => {
      if (is_dom_event_dropped_while_spotify_rate_limited(click_event, null)) {
        click_event.stopPropagation();
        click_event.preventDefault();
      }
    },
    { capture: true },
  );
  canvas_host_element.addEventListener(
    "keydown",
    (keyboard_event) => {
      if (is_dom_event_dropped_while_spotify_rate_limited(keyboard_event, keyboard_event.key)) {
        keyboard_event.preventDefault();
      }
    },
    { capture: true },
  );
  // A scroll anywhere on the shelf, its open album or a track list is a browse interaction, except during a block.
  canvas_host_element.addEventListener(
    "wheel",
    (wheel_event) => {
      if (!is_dom_event_dropped_while_spotify_rate_limited(wheel_event, null)) {
        options.on_browse_interaction();
      }
    },
    { capture: true, passive: true },
  );
  const vertical_scroll_gesture_gate = new VerticalScrollGestureGate();
  /** Puts a turned album back at once and closes the centre album. */
  const put_cd_away = () => {
    album_spin_layer.put_album_back_at_once();
    shelf_renderer.close_centre_album();
  };
  /**
   * A swipe down over the open cover turns it to its back, and a swipe up puts it away.
   * A swipe down over a spine opens that album, as a click does. In the popup, a swipe up with no album open
   * hides the popup. Returns whether the swipe acted.
   */
  const act_on_vertical_swipe_over_album = (
    swipe_direction: VerticalSwipeDirection,
    saved_album: SavedAlbum,
    album_is_open: boolean,
  ): boolean => {
    const vertical_swipe_action = choose_shelf_vertical_swipe_action({
      swipe_direction,
      swiped_album_is_open: album_is_open,
      centre_album_is_open: shelf_renderer.centre_album_is_open,
      album_can_turn_to_back: album_spin_layer.can_turn_to_back(),
      shelf_popup_window_can_hide: options.hide_shelf_popup_window !== undefined,
    });
    switch (vertical_swipe_action) {
      case "turn_album_to_back":
        void album_spin_layer.turn_to_back();
        break;
      case "put_cd_away":
        put_cd_away();
        break;
      case "open_album":
        shelf_renderer.open_album(saved_album.spotify_album_id);
        break;
      case "hide_shelf_popup_window":
        options.hide_shelf_popup_window?.();
        break;
    }
    return vertical_swipe_action !== null;
  };
  /** A trackpad swipe sends many wheel events, so the gate lets each swipe act once. */
  const handle_vertical_scroll_over_album = (delta_y: number, saved_album: SavedAlbum, album_is_open: boolean) => {
    if (
      vertical_scroll_gesture_gate.may_act(delta_y) &&
      act_on_vertical_swipe_over_album(delta_y > 0 ? "down" : "up", saved_album, album_is_open)
    ) {
      vertical_scroll_gesture_gate.mark_acted();
    }
  };
  const album_spin_layer = new ShelfAlbumSpinLayer({
    host_element: canvas_host_element,
    load_cover_bitmap: options.load_cover_bitmap,
    load_album_tracks: options.load_album_tracks,
    on_track_click: options.on_track_click,
    on_vertical_scroll_over_open_cover_button: (delta_y, saved_album) =>
      handle_vertical_scroll_over_album(delta_y, saved_album, true),
    on_horizontal_wheel_scroll_over_open_cover_button: (delta_x, delta_mode) =>
      shelf_renderer.scroll_sideways_by_wheel(delta_x, delta_mode),
    on_add_album_to_library_click: options.on_add_guest_album_to_library,
    write_text_to_clipboard: options.write_text_to_clipboard,
    on_copy_track_link_failed: (copy_error) => {
      console.warn("Shelf could not copy the link to the track", copy_error);
      show_message("Shelf could not copy the link.");
    },
    vertical_scroll_gesture_gate,
    // While the album turns or shows its back, the layer draws it and the shelf stays still.
    on_spinning_album_change: (spinning_album) => {
      shelf_renderer.set_hidden_album(spinning_album?.spotify_album_id ?? null);
      shelf_renderer.set_shelf_input_locked(spinning_album !== null);
      now_playing_strip.set_album_turned(spinning_album !== null);
    },
  });
  const now_playing_strip = new ShelfNowPlayingStrip(canvas_host_element, {
    on_track_like_change: options.on_now_playing_track_like_change,
    on_track_like_change_refused: show_message,
    on_playback_control_click: options.on_now_playing_playback_control_click,
  });

  const shelf_frame_timings: ShelfFrameTiming[] = [];
  let cover_load_count = 0;
  const shelf_renderer = await ShelfRenderer.create({
    host_element: canvas_host_element,
    load_cover_bitmap: STRESS_TEST_ALBUM_COUNT
      ? (saved_album, size_px) => {
          cover_load_count += 1;
          return options.load_cover_bitmap(saved_album, size_px);
        }
      : options.load_cover_bitmap,
    load_cover_thumbnail_bitmap: options.load_cover_thumbnail_bitmap,
    on_album_click: options.on_album_click,
    on_spine_click: options.on_browse_interaction,
    on_settled_open_album_change: (settled_open_album) => {
      album_spin_layer.set_settled_open_album(settled_open_album);
      now_playing_strip.set_settled_open_album(settled_open_album);
    },
    // A click or sideways scroll on the shelf puts a turned album back at once, and then goes ahead as usual.
    on_shelf_input_while_locked: () => album_spin_layer.put_album_back_at_once(),
    on_vertical_scroll_over_album: handle_vertical_scroll_over_album,
    on_frame: STRESS_TEST_ALBUM_COUNT
      ? (shelf_frame_timing) => shelf_frame_timings.push(shelf_frame_timing)
      : options.on_frame,
    stress_test_switches: STRESS_TEST_SWITCHES,
  });

  if (STRESS_TEST_ALBUM_COUNT) {
    run_stress_test_sweep(
      shelf_renderer,
      shelf_frame_timings,
      () => {
        const counted_cover_loads = cover_load_count;
        cover_load_count = 0;
        return counted_cover_loads;
      },
      (stress_test_report) => shelf_settings_panel.show_sync_status(stress_test_report),
    );
  }

  /** The albums the shelf draws, repeated in the stress test. Shows the count of library albums: a guest album does not count. */
  const prepare_shown_albums = (sorted_saved_albums: readonly SavedAlbum[]): readonly SavedAlbum[] => {
    const shown_albums = STRESS_TEST_ALBUM_COUNT
      ? repeat_library_albums_to_count(sorted_saved_albums, STRESS_TEST_ALBUM_COUNT)
      : sorted_saved_albums;
    const library_album_count = shown_albums.filter((shown_album) => !is_guest_album(shown_album)).length;
    shelf_settings_panel.show_album_count(library_album_count);
    album_spin_layer.apply_shown_albums(shown_albums);
    return shown_albums;
  };

  /** The Edge gestures without the rate-limit block. `block_shelf_touch_gestures_while_spotify_rate_limited` wraps them. */
  const shelf_touch_gesture_methods: ShelfViewTouchGestureMethods = {
    tap_at(touch_x, touch_y) {
      const tapped_element = document.elementFromPoint(touch_x, touch_y);
      if (tapped_element === shelf_renderer.canvas) {
        shelf_renderer.click_at_view_x(touch_x - shelf_renderer.canvas.getBoundingClientRect().left);
      } else if (tapped_element instanceof HTMLElement) {
        // The click bubbles, so a tap on a part of a button, such as a track row's name, reaches the button.
        tapped_element.click();
      }
    },
    find_horizontal_drag_target_at(touch_x, touch_y) {
      const touched_element = document.elementFromPoint(touch_x, touch_y);
      if (!touched_element || sync_overlay_element.contains(touched_element)) {
        return "nothing";
      }
      return shelf_settings_panel.find_horizontal_drag_target(touched_element) ?? "shelf";
    },
    drag_shelf_by(delta_x) {
      options.on_browse_interaction();
      return shelf_renderer.drag_scroll_by(delta_x);
    },
    settle_shelf: () => shelf_renderer.snap_to_nearest_album(),
    compute_momentum_drag_travel_x_landing_on_nearest_album: (free_drag_travel_x) =>
      shelf_renderer.compute_drag_travel_x_landing_on_nearest_album(free_drag_travel_x),
    swipe_vertically_at(swipe_direction, touch_x, touch_y) {
      options.on_browse_interaction();
      const swiped_element = document.elementFromPoint(touch_x, touch_y);
      if (!swiped_element) {
        return;
      }
      if (album_spin_layer.is_in_turned_album(swiped_element)) {
        if (swipe_direction === "up") {
          album_spin_layer.turn_to_cover();
        }
        return;
      }
      // The spin button, the "+" and the share icon sit on the open cover, so a swipe over one acts as one over the cover.
      if (swiped_element !== shelf_renderer.canvas && !album_spin_layer.is_in_open_cover_button(swiped_element)) {
        return;
      }
      const swiped_album = shelf_renderer.find_vertical_scroll_album_at_view_x(
        touch_x - shelf_renderer.canvas.getBoundingClientRect().left,
      );
      if (swiped_album) {
        act_on_vertical_swipe_over_album(swipe_direction, swiped_album.saved_album, swiped_album.album_is_open);
      }
    },
    find_scrolling_track_list_at(touch_x, touch_y) {
      const touched_element = document.elementFromPoint(touch_x, touch_y);
      return touched_element ? album_spin_layer.find_scrolling_track_list_containing(touched_element) : null;
    },
    scroll_track_list_by(scrolling_track_list, delta_y) {
      scrolling_track_list.scrollTop += delta_y;
      return true;
    },
  };

  return {
    ...block_shelf_touch_gestures_while_spotify_rate_limited(shelf_touch_gesture_methods, {
      is_shelf_input_blocked: () => spotify_rate_limit_block_lasts,
      find_element_at: (touch_x, touch_y) => document.elementFromPoint(touch_x, touch_y),
      is_shelf_settings_element: (element) => shelf_settings_panel.contains_element(element),
    }),
    show_albums(sorted_saved_albums) {
      const shown_albums = prepare_shown_albums(sorted_saved_albums);
      album_spin_layer.put_album_back_at_once();
      shelf_renderer.set_albums(shown_albums);
      if (STRESS_TEST_ALBUM_COUNT) {
        // The sweep measures the shelf with an album opening in the middle, as a user sees it while scrolling.
        shelf_renderer.open_centre_album();
      }
    },
    show_albums_keeping_centre_album(sorted_saved_albums) {
      // The turned album keeps its id, so the renderer keeps it hidden and the spin layer keeps drawing it.
      shelf_renderer.replace_albums_keeping_centre_album(prepare_shown_albums(sorted_saved_albums));
    },
    show_sort_order(saved_album_sort_order) {
      shelf_settings_panel.show_sort_order(saved_album_sort_order);
    },
    show_message,
    set_spotify_rate_limit_block(spotify_rate_limit_block) {
      spotify_rate_limit_block_lasts = spotify_rate_limit_block !== null;
      spotify_rate_limit_panel.show_rate_limit_block(spotify_rate_limit_block);
    },
    set_now_playing_album: (spotify_album_id) => shelf_renderer.set_now_playing_album(spotify_album_id),
    set_now_playing_track: (spotify_track_id) => album_spin_layer.set_now_playing_track(spotify_track_id),
    show_now_playing_strip(strip_state) {
      now_playing_strip_state = strip_state;
      album_spin_layer.set_now_playing_strip_state(strip_state);
      if (window_shown) {
        now_playing_strip.show_strip_state(strip_state);
      }
    },
    jump_to_album(spotify_album_id) {
      album_spin_layer.put_album_back_at_once();
      return shelf_renderer.jump_to_album(spotify_album_id);
    },
    bring_album_to_middle_and_open(spotify_album_id) {
      album_spin_layer.put_album_back_at_once();
      return shelf_renderer.open_album(spotify_album_id);
    },
    close_centre_album: put_cd_away,
    close_shelf_settings_panel: () => shelf_settings_panel.close(),
    show_now_playing_album_at_once(spotify_album_id) {
      album_spin_layer.put_album_back_at_once();
      if (!spotify_album_id || !shelf_renderer.jump_to_album(spotify_album_id)) {
        shelf_renderer.close_centre_album_at_once();
      }
      shelf_renderer.draw_frame_now();
    },
    show_sync_status(sync_status_text) {
      // In the stress test, the sync status shows the frame timings.
      if (!STRESS_TEST_ALBUM_COUNT) {
        shelf_settings_panel.show_sync_status(sync_status_text);
      }
    },
    show_sync_in_progress(sync_progress_text) {
      sync_in_progress = sync_progress_text !== null;
      sync_overlay_element.hidden = !sync_in_progress;
      sync_progress_element.textContent = sync_progress_text ?? "";
      shelf_settings_panel.set_sync_in_progress(sync_in_progress);
      if (sync_in_progress) {
        shelf_renderer.pause();
      } else if (window_shown) {
        shelf_renderer.resume();
      }
    },
    pause() {
      window_shown = false;
      // The album always shows its cover when the shelf opens again.
      album_spin_layer.put_album_back_at_once();
      now_playing_strip.hide();
      shelf_renderer.pause();
    },
    resume() {
      window_shown = true;
      now_playing_strip.show_strip_state(now_playing_strip_state);
      if (!sync_in_progress) {
        shelf_renderer.resume();
      }
    },
  };
}

/** Repeats the library albums to `album_count`, then puts a guest album in the middle once, so its id stays unique. */
function repeat_library_albums_to_count(saved_albums: readonly SavedAlbum[], album_count: number): readonly SavedAlbum[] {
  const guest_album = saved_albums.find(is_guest_album) ?? null;
  const library_albums = saved_albums.filter((saved_album) => !is_guest_album(saved_album));
  return insert_guest_album_into_sorted_albums(repeat_albums_to_count(library_albums, album_count), guest_album);
}

function repeat_albums_to_count(saved_albums: readonly SavedAlbum[], album_count: number): SavedAlbum[] {
  if (saved_albums.length === 0) {
    return [];
  }
  return Array.from({ length: album_count }, (_, album_index) => saved_albums[album_index % saved_albums.length]);
}

/** Sweeps from one end of the shelf to the other every 8 seconds and reports frame timings each second. */
function run_stress_test_sweep(
  shelf_renderer: ShelfRenderer,
  shelf_frame_timings: ShelfFrameTiming[],
  take_cover_load_count: () => number,
  show_report: (stress_test_report: string) => void,
): void {
  const switch_names = Object.entries(STRESS_TEST_SWITCHES)
    .filter(([, switch_enabled]) => switch_enabled)
    .map(([switch_name]) => switch_name);
  const sweep_period_ms = 8000;
  const sweep_start_ms = performance.now();
  const move_scroll_target = () => {
    const sweep_phase = ((performance.now() - sweep_start_ms) % sweep_period_ms) / sweep_period_ms;
    const sweep_position = sweep_phase < 0.5 ? sweep_phase * 2 : 2 - sweep_phase * 2;
    const { minimum_scroll_x, maximum_scroll_x } = shelf_renderer.scroll_x_range;
    shelf_renderer.scroll_to(minimum_scroll_x + sweep_position * (maximum_scroll_x - minimum_scroll_x));
    requestAnimationFrame(move_scroll_target);
  };
  requestAnimationFrame(move_scroll_target);

  setInterval(() => {
    const cover_loads = take_cover_load_count();
    const shelf_frame_timing_summary = summarise_shelf_frame_timings(shelf_frame_timings);
    if (!shelf_frame_timing_summary) {
      return;
    }
    const stress_test_report = [
      format_shelf_frame_timing_summary(shelf_frame_timing_summary),
      `cover_loads=${cover_loads}`,
      `switches=${switch_names.join(",") || "none"}`,
    ].join(" ");
    show_report(stress_test_report);
    console.info(`[shelf_stress_test] ${stress_test_report}`);
    shelf_frame_timings.length = 0;
  }, 1000);
}
