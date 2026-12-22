import { format_album_track_duration, type AlbumTrack, type AlbumTracksLoad } from "../library/album_tracks";
import type { SavedAlbum } from "../library/saved_album";
import { compute_album_back_track_row_layout } from "./album_back_track_list_layout";
import { start_overflowing_text_scroll_animation } from "./overflowing_text_scroll_animation";
import { JEWEL_CASE_BACK_COLOUR, JEWEL_CASE_CAP_HEIGHT_RATIO, type SettledOpenAlbum } from "./shelf_renderer";
import { choose_album_spine_and_label_css_colours } from "./shelf_spine_label";
import type { VerticalScrollGestureGate } from "./vertical_scroll_gesture_gate";
import {
  create_shelf_round_icon_button,
  SHELF_ROUND_ICON_PLUS_GLYPH_SVG,
  SHELF_SPINNER_GLYPH_SVG,
} from "../views/shelf_round_icon";
import type { ShelfNowPlayingStripState } from "../views/shelf_now_playing_strip";
import { build_spotify_open_track_link } from "../spotify/spotify_open_track_link";
import { shows_add_album_to_library_button } from "./shelf_add_album_to_library_button_visibility";
import { shows_copy_track_link_button } from "./shelf_copy_track_link_button_visibility";
import { choose_copy_track_link_button_appearance } from "./shelf_copy_track_link_button_appearance";
import { ShelfTrackLinkClipboardCopy } from "./shelf_track_link_clipboard_copy";
import { ShelfGuestAlbumLibrarySaveRequests } from "./shelf_guest_album_library_save_requests";
import { choose_shelf_wheel_scroll_direction } from "./shelf_wheel_scroll_direction";
import {
  is_settled_open_album_change_that_keeps_turned_album,
  shown_albums_hold_turned_album,
} from "./shelf_album_spin_turned_album_keeping";

/** The turn from the cover to the back, and from the back to the cover, takes this long. */
const ALBUM_SPIN_DURATION_MS = 400;
/**
 * The spin button sits this far in from the top left corner of the cover, and the "+" from the top right.
 * The share icon sits this far in from the top right too, or this far to the left of the "+" while the "+" shows.
 */
const SPIN_BUTTON_INSET = 8;
/** A clockwise arrow, drawn with the stroke of the settings icon, so the two round buttons match. */
const SPIN_BUTTON_ICON_SVG = `
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor"
       stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="23 4 23 10 17 10"/>
    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
  </svg>`;
/** The thumbnail on the back, as a share of the cover size. It matches `--album_back_thumbnail_size` in styles.css. */
const ALBUM_BACK_THUMBNAIL_SIZE_TO_COVER_SIZE_RATIO = 0.13;

export interface ShelfAlbumSpinLayerOptions {
  host_element: HTMLElement;
  /** Produces the album's full cover at `size_px` square, or null when it has none. */
  load_cover_bitmap: (saved_album: SavedAlbum, size_px: number) => Promise<ImageBitmap | null>;
  load_album_tracks: (saved_album: SavedAlbum) => AlbumTracksLoad;
  on_track_click: (saved_album: SavedAlbum, album_track: AlbumTrack) => void;
  /**
   * Receives the album when the spin starts, and null when the album is back on the shelf.
   * In between, this layer draws the album, and the shelf must not move.
   */
  on_spinning_album_change: (spinning_album: SavedAlbum | null) => void;
  /** Receives a vertical scroll over the spin button, the "+" or the share icon, which sit on the open cover. */
  on_vertical_scroll_over_open_cover_button: (delta_y: number, saved_album: SavedAlbum) => void;
  /**
   * Receives a sideways wheel scroll over the spin button, the "+" or the share icon.
   * `delta_mode` is the `WheelEvent.deltaMode`.
   */
  on_horizontal_wheel_scroll_over_open_cover_button: (delta_x: number, delta_mode: number) => void;
  /**
   * Asks Spotify to add the guest album to the library, after a tap on the "+". Resolves to whether Spotify added it.
   * The tap is no browse interaction.
   */
  on_add_album_to_library_click: (saved_album: SavedAlbum) => Promise<boolean>;
  /**
   * Writes the link to the current track to the clipboard from this window, after a tap on the share icon.
   * Rejects when the write fails. The tap is no browse interaction.
   */
  write_text_to_clipboard: (clipboard_text: string) => Promise<void>;
  /** Receives the error of a failed write of the link to the current track. */
  on_copy_track_link_failed: (copy_error: unknown) => void;
  /** Shared with the shelf, so that one swipe acts once across the cover and its back. */
  vertical_scroll_gesture_gate: VerticalScrollGestureGate;
}

type AlbumSpinState = "showing_cover" | "turning_to_back" | "showing_back" | "turning_to_cover";

/**
 * Turns the open album round to show its track list. The album is drawn as a 3D jewel case in HTML over the shelf:
 * the cover on the front, the track list on the back, and the spine on the side that passes the viewer.
 */
export class ShelfAlbumSpinLayer {
  private readonly spin_button = create_shelf_round_icon_button(SPIN_BUTTON_ICON_SVG, "Spin to see the tracks");
  /**
   * The "+" at the top right of the settled open cover of an album that is not in the library.
   * It shows the spinner while its request runs.
   */
  private readonly add_album_to_library_button = create_shelf_round_icon_button(
    SHELF_ROUND_ICON_PLUS_GLYPH_SVG,
    "Add the album to your library",
  );
  private readonly guest_album_library_save_requests = new ShelfGuestAlbumLibrarySaveRequests({
    on_save_requests_change: () => this.update_open_cover_buttons(),
    set_timeout: (callback, delay_ms) => setTimeout(callback, delay_ms),
    clear_timeout: (timeout_handle) => clearTimeout(timeout_handle),
  });
  /**
   * The share icon at the top right of the settled open cover of the strip's album. A tap copies a link to the strip's track.
   * It shows the tick for a short time after the copy.
   */
  private readonly copy_track_link_button = create_shelf_round_icon_button(
    choose_copy_track_link_button_appearance(false).glyph_svg,
    choose_copy_track_link_button_appearance(false).accessible_label,
  );
  private readonly track_link_clipboard_copy: ShelfTrackLinkClipboardCopy;
  /** The album and the track of the now-playing strip, or null without a strip state. */
  private now_playing_strip_track: Pick<ShelfNowPlayingStripState, "spotify_album_id" | "spotify_track_uri"> | null =
    null;
  private settled_open_album: SettledOpenAlbum | null = null;
  private album_spin_state: AlbumSpinState = "showing_cover";
  private spin_stage: HTMLElement | null = null;
  /**
   * The last case put back on the shelf, hidden but still in the page. WebKit ties a scroll gesture to the
   * scrollable element under the pointer, here the track list. Removing that element mid-gesture leaves later
   * vertical scrolls going nowhere, so the case is removed only when the next spin builds a new one.
   */
  private retired_spin_stage: HTMLElement | null = null;
  private spin_box: HTMLElement | null = null;
  private spin_timer: ReturnType<typeof setTimeout> | undefined;
  private now_playing_spotify_track_id: string | null = null;
  private track_rows_by_spotify_track_id = new Map<string, HTMLElement>();

  constructor(private readonly options: ShelfAlbumSpinLayerOptions) {
    this.track_link_clipboard_copy = new ShelfTrackLinkClipboardCopy({
      write_text_to_clipboard: options.write_text_to_clipboard,
      on_copied_mark_change: (shows_copied_mark) => {
        const { glyph_svg, accessible_label } = choose_copy_track_link_button_appearance(shows_copied_mark);
        this.copy_track_link_button.innerHTML = glyph_svg;
        this.copy_track_link_button.title = accessible_label;
        this.copy_track_link_button.setAttribute("aria-label", accessible_label);
      },
      on_copy_failed: options.on_copy_track_link_failed,
      set_timeout: (callback, delay_ms) => setTimeout(callback, delay_ms),
      clear_timeout: (timeout_handle) => clearTimeout(timeout_handle),
    });
    this.spin_button.classList.add("shelf_album_spin_button");
    this.spin_button.hidden = true;
    this.spin_button.addEventListener("click", () => void this.turn_to_back());
    this.add_album_to_library_button.classList.add("shelf_album_add_to_library_button");
    this.add_album_to_library_button.hidden = true;
    this.add_album_to_library_button.addEventListener("click", () => this.add_settled_open_album_to_library());
    this.copy_track_link_button.classList.add("shelf_album_copy_track_link_button");
    this.copy_track_link_button.hidden = true;
    // A `click` listener, because an Edge tap reaches the share icon only as `HTMLElement.click()`.
    this.copy_track_link_button.addEventListener("click", () => this.copy_now_playing_track_link());
    // The buttons sit on the cover, so a scroll over one acts as one over the cover.
    for (const open_cover_button of [this.spin_button, this.add_album_to_library_button, this.copy_track_link_button]) {
      open_cover_button.addEventListener(
        "wheel",
        (wheel_event) => {
          const wheel_scroll_direction = choose_shelf_wheel_scroll_direction(wheel_event.deltaX, wheel_event.deltaY);
          if (wheel_scroll_direction === "horizontal") {
            wheel_event.preventDefault();
            this.options.on_horizontal_wheel_scroll_over_open_cover_button(wheel_event.deltaX, wheel_event.deltaMode);
          } else if (wheel_scroll_direction === "vertical" && this.settled_open_album) {
            wheel_event.preventDefault();
            this.options.on_vertical_scroll_over_open_cover_button(wheel_event.deltaY, this.settled_open_album.saved_album);
          }
        },
        { passive: false },
      );
    }
    options.host_element.append(this.spin_button, this.add_album_to_library_button, this.copy_track_link_button);
  }

  /**
   * Shows the spin button on a settled open album. A turned album follows a small move of its cover,
   * and goes back at once when the album changes, the cover size changes, or no album is settled.
   */
  set_settled_open_album(settled_open_album: SettledOpenAlbum | null): void {
    const previous = this.settled_open_album;
    this.settled_open_album = settled_open_album;
    if (this.spin_stage && !is_settled_open_album_change_that_keeps_turned_album(previous, settled_open_album)) {
      this.put_album_back_at_once();
    } else if (this.spin_stage && settled_open_album) {
      this.spin_stage.style.left = `${settled_open_album.cover_left_x}px`;
      this.spin_stage.style.top = `${settled_open_album.cover_top_y}px`;
    }
    this.update_open_cover_buttons();
  }

  /**
   * Receives each album list that the shelf shows. A list that confirms a save from the "+" ends that save,
   * so the guest record decides again whether the "+" shows. A list without the turned album puts it back at once.
   */
  apply_shown_albums(shown_albums: readonly SavedAlbum[]): void {
    this.guest_album_library_save_requests.forget_succeeded_saves_that_shown_albums_confirm(shown_albums);
    const turned_album = this.spin_stage ? (this.settled_open_album?.saved_album ?? null) : null;
    if (turned_album && !shown_albums_hold_turned_album(shown_albums, turned_album)) {
      this.put_album_back_at_once();
    }
  }

  /** Marks the track Spotify is playing on the back of the album. Null clears the mark. */
  set_now_playing_track(spotify_track_id: string | null): void {
    this.now_playing_spotify_track_id = spotify_track_id;
    for (const [row_spotify_track_id, track_row] of this.track_rows_by_spotify_track_id) {
      track_row.classList.toggle("shelf_album_back_track_row_now_playing", row_spotify_track_id === spotify_track_id);
    }
  }

  /** Receives each strip state of the window. The share icon shows on the strip's album, and copies a link to its track. */
  set_now_playing_strip_state(strip_state: ShelfNowPlayingStripState | null): void {
    this.now_playing_strip_track = strip_state
      ? { spotify_album_id: strip_state.spotify_album_id, spotify_track_uri: strip_state.spotify_track_uri }
      : null;
    this.update_open_cover_buttons();
  }

  /** Whether the open album has settled and can turn to its back now. */
  can_turn_to_back(): boolean {
    return this.settled_open_album !== null && this.spin_stage === null;
  }

  /** Whether `node` is the spin button, the "+" or the share icon on the open cover, or is in one of them. */
  is_in_open_cover_button(node: Node): boolean {
    return (
      this.spin_button.contains(node) ||
      this.add_album_to_library_button.contains(node) ||
      this.copy_track_link_button.contains(node)
    );
  }

  /** Whether `node` is in the turned album. A case put back on the shelf does not count. */
  is_in_turned_album(node: Node): boolean {
    return this.spin_stage?.contains(node) ?? false;
  }

  /** The turned album's track list, if it contains `node` and has more tracks than it shows. Else null. */
  find_scrolling_track_list_containing(node: Node): HTMLElement | null {
    const track_list = this.spin_stage?.querySelector<HTMLElement>(".shelf_album_back_track_list") ?? null;
    if (!track_list || track_list.scrollHeight <= track_list.clientHeight || !track_list.contains(node)) {
      return null;
    }
    return track_list;
  }

  /** Turns the album from its back to its cover, then gives it back to the shelf. */
  turn_to_cover(): void {
    if (!this.spin_box || (this.album_spin_state !== "showing_back" && this.album_spin_state !== "turning_to_back")) {
      return;
    }
    this.album_spin_state = "turning_to_cover";
    this.spin_box.classList.remove("shelf_album_spin_box_turned");
    clearTimeout(this.spin_timer);
    this.spin_timer = setTimeout(() => this.put_album_back_at_once(), ALBUM_SPIN_DURATION_MS);
  }

  /** Removes the turned album without a turn, for example when the shelf hides. */
  put_album_back_at_once(): void {
    clearTimeout(this.spin_timer);
    if (!this.spin_stage) {
      return;
    }
    this.retired_spin_stage?.remove();
    this.spin_stage.classList.add("shelf_album_spin_stage_retired");
    for (const animation of this.spin_stage.getAnimations({ subtree: true })) {
      animation.cancel();
    }
    this.retired_spin_stage = this.spin_stage;
    this.spin_stage = null;
    this.spin_box = null;
    this.track_rows_by_spotify_track_id.clear();
    this.album_spin_state = "showing_cover";
    this.update_open_cover_buttons();
    this.options.on_spinning_album_change(null);
  }

  /** Sends the request to add the settled open guest album to the library. The "+" shows the spinner until the answer. */
  private add_settled_open_album_to_library(): void {
    const settled_open_album = this.settled_open_album;
    if (!settled_open_album) {
      return;
    }
    const { saved_album } = settled_open_album;
    this.guest_album_library_save_requests.request_save(saved_album.spotify_album_id, () =>
      this.options.on_add_album_to_library_click(saved_album),
    );
  }

  /** The link to the strip's track while the share icon shows, or else null. */
  private find_shown_track_link(): string | null {
    if (this.copy_track_link_button.hidden || !this.now_playing_strip_track) {
      return null;
    }
    return build_spotify_open_track_link(this.now_playing_strip_track.spotify_track_uri);
  }

  /** Copies the link to the strip's track, while the share icon shows. */
  private copy_now_playing_track_link(): void {
    const track_link = this.find_shown_track_link();
    if (track_link) {
      void this.track_link_clipboard_copy.copy_track_link(track_link);
    }
  }

  /** Shows the spinner in the "+" while its request runs, and else the plus. It changes the glyph only when the state changes. */
  private show_add_album_to_library_button_glyph(album_save_pending: boolean): void {
    if (this.add_album_to_library_button.getAttribute("aria-busy") === String(album_save_pending)) {
      return;
    }
    this.add_album_to_library_button.setAttribute("aria-busy", String(album_save_pending));
    this.add_album_to_library_button.innerHTML = album_save_pending ? SHELF_SPINNER_GLYPH_SVG : SHELF_ROUND_ICON_PLUS_GLYPH_SVG;
  }

  /** Shows or hides the spin button, the "+" and the share icon, and places each one on the settled open cover. */
  private update_open_cover_buttons(): void {
    const settled_open_album = this.settled_open_album;
    const settled_open_album_is_turned = this.spin_stage !== null;
    this.spin_button.hidden = !settled_open_album || settled_open_album_is_turned;
    const settled_open_album_id = settled_open_album?.saved_album.spotify_album_id ?? null;
    this.add_album_to_library_button.hidden = !shows_add_album_to_library_button(
      settled_open_album?.saved_album ?? null,
      settled_open_album_is_turned,
      settled_open_album_id !== null && this.guest_album_library_save_requests.is_save_succeeded(settled_open_album_id),
    );
    this.copy_track_link_button.hidden = !shows_copy_track_link_button(
      this.now_playing_strip_track,
      settled_open_album_id,
      settled_open_album_is_turned,
    );
    this.track_link_clipboard_copy.set_shown_track_link(this.find_shown_track_link());
    this.show_add_album_to_library_button_glyph(
      settled_open_album_id !== null && this.guest_album_library_save_requests.is_save_pending(settled_open_album_id),
    );
    if (settled_open_album) {
      this.spin_button.style.left = `${settled_open_album.cover_left_x + SPIN_BUTTON_INSET}px`;
      this.spin_button.style.top = `${settled_open_album.cover_top_y + SPIN_BUTTON_INSET}px`;
      // The right edge of the "+" sits the inset in from the cover's right edge.
      this.add_album_to_library_button.style.left =
        `calc(${settled_open_album.cover_left_x + settled_open_album.cover_size - SPIN_BUTTON_INSET}px - var(--shelf_round_icon_size))`;
      this.add_album_to_library_button.style.top = `${settled_open_album.cover_top_y + SPIN_BUTTON_INSET}px`;
      // While the "+" shows, the share icon sits the inset to the left of it. Else it takes the place of the "+".
      const copy_track_link_button_right_x = this.add_album_to_library_button.hidden
        ? `${settled_open_album.cover_left_x + settled_open_album.cover_size - SPIN_BUTTON_INSET}px`
        : `${settled_open_album.cover_left_x + settled_open_album.cover_size - 2 * SPIN_BUTTON_INSET}px - var(--shelf_round_icon_size)`;
      this.copy_track_link_button.style.left = `calc(${copy_track_link_button_right_x} - var(--shelf_round_icon_size))`;
      this.copy_track_link_button.style.top = `${settled_open_album.cover_top_y + SPIN_BUTTON_INSET}px`;
    }
  }

  /** Turns the settled open album round to show its back. */
  async turn_to_back(): Promise<void> {
    const settled_open_album = this.settled_open_album;
    if (!settled_open_album || this.spin_stage) {
      return;
    }
    const { saved_album, cover_size } = settled_open_album;
    const album_tracks_load = this.options.load_album_tracks(saved_album);
    // The cover is drawn before the shelf hides its own, so the swap does not show.
    const cover_bitmap = await this.options
      .load_cover_bitmap(saved_album, Math.round(cover_size * window.devicePixelRatio))
      .catch(() => null);
    if (this.settled_open_album !== settled_open_album || this.spin_stage) {
      return;
    }
    this.build_spin_stage(settled_open_album, cover_bitmap);
    cover_bitmap?.close();
    this.album_spin_state = "turning_to_back";
    this.update_open_cover_buttons();
    this.options.on_spinning_album_change(saved_album);
    // One frame at the cover first, so the browser animates the turn instead of jumping to the back.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (this.album_spin_state === "turning_to_back") {
          this.spin_box?.classList.add("shelf_album_spin_box_turned");
        }
      }),
    );
    clearTimeout(this.spin_timer);
    this.spin_timer = setTimeout(() => {
      if (this.album_spin_state === "turning_to_back") {
        this.album_spin_state = "showing_back";
        this.start_album_name_scroll();
      }
    }, ALBUM_SPIN_DURATION_MS);
    void this.show_album_tracks(settled_open_album, album_tracks_load);
  }

  private build_spin_stage(settled_open_album: SettledOpenAlbum, cover_bitmap: ImageBitmap | null): void {
    const { saved_album, cover_left_x, cover_top_y, cover_size, spine_width, spine_label_font_size } =
      settled_open_album;
    const { spine_colour, label_colour } = choose_album_spine_and_label_css_colours(saved_album.cover_dominant_colour);

    const spin_stage = document.createElement("div");
    spin_stage.className = "shelf_album_spin_stage";
    spin_stage.style.left = `${cover_left_x}px`;
    spin_stage.style.top = `${cover_top_y}px`;
    spin_stage.style.setProperty("--album_spin_cover_size", `${cover_size}px`);
    spin_stage.style.setProperty("--album_spin_depth", `${spine_width}px`);
    spin_stage.style.setProperty("--album_spin_duration", `${ALBUM_SPIN_DURATION_MS}ms`);
    spin_stage.style.setProperty("--album_spin_spine_colour", spine_colour);
    spin_stage.style.setProperty("--album_spin_label_colour", label_colour);
    spin_stage.style.setProperty(
      "--album_spin_case_colour",
      `#${JEWEL_CASE_BACK_COLOUR.toString(16).padStart(6, "0")}`,
    );
    spin_stage.style.setProperty("--album_spin_cap_height", `${Math.round(cover_size * JEWEL_CASE_CAP_HEIGHT_RATIO)}px`);
    spin_stage.style.setProperty("--album_spin_spine_label_font_size", `${spine_label_font_size}px`);
    spin_stage.addEventListener(
      "wheel",
      (wheel_event) => {
        // A case put back on the shelf ignores the scrolls that still reach it.
        if (spin_stage !== this.spin_stage) {
          return;
        }
        // A sideways scroll puts the album back at once, so the scrolls after it move the shelf.
        if (Math.abs(wheel_event.deltaX) > Math.abs(wheel_event.deltaY)) {
          wheel_event.preventDefault();
          this.put_album_back_at_once();
          return;
        }
        // A scroll up turns the album to its cover, unless it is over a track list that scrolls.
        if (wheel_event.target instanceof Node && this.find_scrolling_track_list_containing(wheel_event.target)) {
          return;
        }
        wheel_event.preventDefault();
        const vertical_scroll_gesture_gate = this.options.vertical_scroll_gesture_gate;
        if (vertical_scroll_gesture_gate.may_act(wheel_event.deltaY) && wheel_event.deltaY < 0) {
          vertical_scroll_gesture_gate.mark_acted();
          this.turn_to_cover();
        }
      },
      { passive: false },
    );

    const spin_box = document.createElement("div");
    spin_box.className = "shelf_album_spin_box";

    const front_face = document.createElement("div");
    front_face.className = "shelf_album_spin_face shelf_album_spin_front_face";
    front_face.appendChild(create_cover_canvas(cover_bitmap, cover_size));

    const spine_face = document.createElement("div");
    spine_face.className = "shelf_album_spin_face shelf_album_spin_spine_face";
    const spine_label = document.createElement("div");
    spine_label.className = "shelf_album_spin_spine_label";
    const spine_artist = document.createElement("span");
    spine_artist.className = "shelf_album_spin_spine_artist";
    spine_artist.textContent = saved_album.artist_names;
    const spine_album_name = document.createElement("span");
    spine_album_name.className = "shelf_album_spin_spine_album_name";
    spine_album_name.textContent = saved_album.album_name;
    spine_label.append(spine_artist, spine_album_name);
    spine_face.appendChild(spine_label);

    const edge_face = document.createElement("div");
    edge_face.className = "shelf_album_spin_face shelf_album_spin_edge_face";

    const back_face = document.createElement("div");
    back_face.className = "shelf_album_spin_face shelf_album_spin_back_face";
    const back_header = document.createElement("div");
    back_header.className = "shelf_album_back_header";
    const back_thumbnail = document.createElement("button");
    back_thumbnail.type = "button";
    back_thumbnail.className = "shelf_album_back_thumbnail";
    back_thumbnail.title = "Turn back to the cover";
    back_thumbnail.setAttribute("aria-label", "Turn back to the cover");
    back_thumbnail.appendChild(
      create_cover_canvas(cover_bitmap, cover_size * ALBUM_BACK_THUMBNAIL_SIZE_TO_COVER_SIZE_RATIO),
    );
    back_thumbnail.addEventListener("click", () => this.turn_to_cover());
    const back_titles = document.createElement("div");
    back_titles.className = "shelf_album_back_titles";
    const back_artist = document.createElement("div");
    back_artist.className = "shelf_album_back_artist";
    back_artist.textContent = saved_album.artist_names;
    const back_album_name = document.createElement("div");
    back_album_name.className = "shelf_album_back_album_name";
    const back_album_name_text = document.createElement("span");
    back_album_name_text.className = "shelf_album_back_album_name_text";
    back_album_name_text.textContent = saved_album.album_name;
    back_album_name.appendChild(back_album_name_text);
    back_titles.append(back_album_name, back_artist);
    back_header.append(back_thumbnail, back_titles);
    const track_list = document.createElement("div");
    track_list.className = "shelf_album_back_track_list";
    const track_list_message = document.createElement("p");
    track_list_message.className = "shelf_album_back_track_list_message";
    track_list_message.textContent = "Loading tracks…";
    track_list.appendChild(track_list_message);
    // The turn button sits in the same spot as the spin button on the front.
    const back_turn_button = create_shelf_round_icon_button(SPIN_BUTTON_ICON_SVG, "Turn back to the cover");
    back_turn_button.classList.add("shelf_album_back_turn_button");
    back_turn_button.addEventListener("click", () => this.turn_to_cover());
    back_face.append(back_header, track_list, back_turn_button);

    spin_box.append(front_face, spine_face, edge_face, back_face);
    spin_stage.appendChild(spin_box);
    this.retired_spin_stage?.remove();
    this.retired_spin_stage = null;
    this.options.host_element.appendChild(spin_stage);
    this.spin_stage = spin_stage;
    this.spin_box = spin_box;
  }

  /** Scrolls an album name too long for the back to show its end, and back. The animation ends with the stage. */
  private start_album_name_scroll(): void {
    const album_name = this.spin_stage?.querySelector<HTMLElement>(".shelf_album_back_album_name");
    const album_name_text = album_name?.querySelector<HTMLElement>(".shelf_album_back_album_name_text");
    if (album_name && album_name_text) {
      start_overflowing_text_scroll_animation(album_name_text, album_name);
    }
  }

  /** Lists the stored tracks at once, then adds the remaining tracks below them when Spotify returns them. */
  private async show_album_tracks(settled_open_album: SettledOpenAlbum, album_tracks_load: AlbumTracksLoad): Promise<void> {
    const spin_stage = this.spin_stage;
    const track_list = spin_stage?.querySelector<HTMLElement>(".shelf_album_back_track_list");
    if (!spin_stage || !track_list) {
      return;
    }
    // styles.css sets the list's height from the cover size, so it is measured here, not computed again.
    // The layout uses the full track count, so rows added later do not change it.
    const { row_height, type_scale } = compute_album_back_track_row_layout(
      album_tracks_load.album_track_count,
      track_list.clientHeight,
    );
    track_list.style.setProperty("--album_back_track_row_height", `${row_height}px`);
    track_list.style.setProperty("--album_back_track_type_scale", String(type_scale));
    const update_track_list_fade = () => {
      track_list.classList.toggle("shelf_album_back_track_list_more_above", track_list.scrollTop > 1);
      track_list.classList.toggle(
        "shelf_album_back_track_list_more_below",
        track_list.scrollTop + track_list.clientHeight < track_list.scrollHeight - 1,
      );
    };
    track_list.addEventListener("scroll", update_track_list_fade);

    const { stored_album_tracks, remaining_album_tracks } = album_tracks_load;
    if (stored_album_tracks.length > 0) {
      track_list.replaceChildren(
        ...stored_album_tracks.map((album_track, track_index) =>
          this.create_track_row(settled_open_album.saved_album, album_track, track_index),
        ),
      );
      this.set_now_playing_track(this.now_playing_spotify_track_id);
      update_track_list_fade();
    }
    if (!remaining_album_tracks) {
      return;
    }
    let remaining_tracks: AlbumTrack[];
    try {
      remaining_tracks = await remaining_album_tracks;
    } catch (load_error) {
      console.warn("Shelf could not read the album's tracks", load_error);
      const track_list_message = track_list.querySelector(".shelf_album_back_track_list_message");
      if (this.spin_stage === spin_stage && track_list_message) {
        track_list_message.textContent = "Shelf could not read the tracks.";
      }
      return;
    }
    if (this.spin_stage !== spin_stage) {
      return;
    }
    if (stored_album_tracks.length === 0) {
      track_list.replaceChildren();
    }
    track_list.append(
      ...remaining_tracks.map((album_track, remaining_index) =>
        this.create_track_row(settled_open_album.saved_album, album_track, stored_album_tracks.length + remaining_index),
      ),
    );
    this.set_now_playing_track(this.now_playing_spotify_track_id);
    update_track_list_fade();
  }

  private create_track_row(saved_album: SavedAlbum, album_track: AlbumTrack, track_index: number): HTMLButtonElement {
    const track_row = document.createElement("button");
    track_row.type = "button";
    track_row.className = "shelf_album_back_track_row";
    track_row.title = `Play ${album_track.track_name}`;
    const track_number = document.createElement("span");
    track_number.className = "shelf_album_back_track_number";
    track_number.textContent = `${track_index + 1}.`;
    const track_name = document.createElement("span");
    track_name.className = "shelf_album_back_track_name";
    track_name.textContent = album_track.track_name;
    const track_duration = document.createElement("span");
    track_duration.className = "shelf_album_back_track_duration";
    track_duration.textContent = format_album_track_duration(album_track.duration_ms);
    track_row.append(track_number, track_name, track_duration);
    track_row.addEventListener("click", () => this.options.on_track_click(saved_album, album_track));
    this.track_rows_by_spotify_track_id.set(album_track.spotify_track_id, track_row);
    return track_row;
  }
}

/** A canvas showing the cover at `size` CSS pixels square, or the spine colour when there is no cover. */
function create_cover_canvas(cover_bitmap: ImageBitmap | null, size: number): HTMLCanvasElement {
  const cover_canvas = document.createElement("canvas");
  cover_canvas.className = "shelf_album_spin_cover_canvas";
  cover_canvas.width = cover_canvas.height = Math.round(size * window.devicePixelRatio);
  if (cover_bitmap) {
    cover_canvas.getContext("2d")!.drawImage(cover_bitmap, 0, 0, cover_canvas.width, cover_canvas.height);
  }
  return cover_canvas;
}
