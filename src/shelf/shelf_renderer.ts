import {
  Application,
  BitmapFont,
  BitmapText,
  Cache,
  Container,
  Graphics,
  Sprite,
  Texture,
  UPDATE_PRIORITY,
} from "pixi.js";
import { is_uncached_guest_album, shows_not_in_library_mark } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";
import {
  carry_album_index_values_into_next_album_list,
  compute_scroll_x_after_album_list_change,
} from "./shelf_album_list_change";
import {
  carry_centre_cover_fade_base_into_album_list_change,
  keeps_centre_cover_fade_base_after_frame,
  type ShelfCentreCoverFadeBase,
} from "./shelf_centre_cover_fade_base";
import { ShelfCoverTextureCache } from "./shelf_cover_texture_cache";
import { ShelfCoverThumbnailTextures } from "./shelf_cover_thumbnail_textures";
import { is_shelf_frame_still, type ShelfFrameMotion } from "./shelf_frame_stillness";
import {
  compute_album_rect_x,
  compute_closed_album_left_x,
  compute_drawn_scroll_x,
  compute_scroll_x_centring_album,
  compute_scroll_x_range_with_centre_album_closed,
  compute_scroll_x_range_with_centre_album_open,
  ease_toward,
  find_closed_album_index_at,
  find_drawn_album_index_at,
  is_now_playing_marker_shown,
  type OpeningAlbum,
  type ScrollXRange,
  type ShelfGeometry,
} from "./shelf_layout";
import { choose_spine_label_colour, fit_spine_label_texts, parse_hex_colour } from "./shelf_spine_label";

const SHELF_TOP_PADDING = 6;
const SHELF_LEDGE_HEIGHT = 8;
const SHELF_EDGE_PADDING = 12;
/** A CD jewel case spine is 10.4 mm wide and 125 mm tall. */
const SPINE_WIDTH_TO_COVER_SIZE_RATIO = 10.4 / 125;

/** Label type size as a share of spine width. */
const SPINE_LABEL_FONT_SIZE_TO_SPINE_WIDTH_RATIO = 0.36;
const SPINE_LABEL_PADDING_ALONG_SPINE = 10;
/** The gap between artist and album name, as a share of the type size. */
const SPINE_LABEL_GAP_TO_FONT_SIZE_RATIO = 0.6;

/** The hinge caps at each end of a jewel case, as a share of its height. */
export const JEWEL_CASE_CAP_HEIGHT_RATIO = 0.035;
/** The clear plastic rail on each side of the insert, as a share of the spine width. */
const JEWEL_CASE_RAIL_WIDTH_RATIO = 0.06;
export const JEWEL_CASE_BACK_COLOUR = 0x1c1c1f;

/**
 * The "not in library" mark is a round shop sticker on the case, printed with Spotify's "+" for an album not saved.
 * On the open cover it sits in the top right corner, clear of the spin button and the now-playing strip.
 */
const NOT_IN_LIBRARY_COVER_MARK_SIZE_TO_COVER_SIZE_RATIO = 0.085;
const NOT_IN_LIBRARY_COVER_MARK_INSET_TO_COVER_SIZE_RATIO = 0.035;
/** On the spine the sticker sits above the bottom hinge cap, and the label stops above it. */
const NOT_IN_LIBRARY_SPINE_MARK_SIZE_TO_SPINE_WIDTH_RATIO = 0.62;
const NOT_IN_LIBRARY_MARK_STICKER_COLOUR = "#f2c14e";
const NOT_IN_LIBRARY_MARK_INK_COLOUR = "#3b2a0c";
const NOT_IN_LIBRARY_MARK_PAPER_EDGE_COLOUR = "#fbf6ea";

/** The cover face under a fading full cover, when the record before it had no full cover. */
const NEUTRAL_COVER_FACE_COLOUR = 0x808080;

/** Spotify green. */
const NOW_PLAYING_MARKER_COLOUR = 0x1ed760;
const NOW_PLAYING_MARKER_HEIGHT = 4;
const SPINE_LABEL_FONT_FAMILY = "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif";
const SPINE_LABEL_ARTIST_FONT_NAME = "shelf_spine_label_artist_font";
const SPINE_LABEL_ALBUM_NAME_FONT_NAME = "shelf_spine_label_album_name_font";

const SCROLL_EASING_TIME_CONSTANT_MS = 45;
const OPEN_AMOUNT_EASING_TIME_CONSTANT_MS = 80;
/** An album whose open amount falls below this is closed and leaves the opening list. */
const CLOSED_OPEN_AMOUNT_THRESHOLD = 0.002;
/** An opening album whose open amount rises above this is fully open, and its open amount snaps to 1. */
const FULLY_OPEN_OPEN_AMOUNT_THRESHOLD = 0.999;
/** A full cover whose opacity rises above this has faded in, and its opacity snaps to 1. */
const FADED_IN_FULL_COVER_OPACITY_THRESHOLD = 0.999;
/** The shelf snaps to the nearest album once no wheel event has arrived for this long. */
const WHEEL_SNAP_DELAY_MS = 120;
/** Lines from a mouse wheel in line mode become this many pixels. */
const WHEEL_LINE_HEIGHT_PX = 16;
/**
 * An album must stay in the middle this long before its full cover loads. During a flick
 * albums pass the middle faster than this, so only their thumbnails show.
 */
const FULL_COVER_LOAD_DELAY_MS = 100;
const FULL_COVER_FADE_TIME_CONSTANT_MS = 60;
/** A closed cover is drawn this bright, so that a turning case looks lit from the front. */
const TURNING_COVER_MINIMUM_BRIGHTNESS = 0.55;

export interface ShelfRendererOptions {
  host_element: HTMLElement;
  /** Produces the album's full cover at `size_px` square, or null when it has none. */
  load_cover_bitmap: (saved_album: SavedAlbum, size_px: number) => Promise<ImageBitmap | null>;
  /** Produces the album's cover thumbnail, or null when it has none. */
  load_cover_thumbnail_bitmap: (saved_album: SavedAlbum) => Promise<ImageBitmap | null>;
  on_album_click: (saved_album: SavedAlbum) => void;
  /** Receives a click that opens an album other than the open centre album, before the album opens. */
  on_spine_click: () => void;
  /** Receives the open album once it is fully open and the shelf is still, and null when that ends. */
  on_settled_open_album_change: (settled_open_album: SettledOpenAlbum | null) => void;
  /**
   * Receives each click and sideways scroll on the shelf while `set_shelf_input_locked` holds it.
   * If the callback unlocks the shelf, the click or scroll then goes ahead as usual.
   */
  on_shelf_input_while_locked: () => void;
  /**
   * Receives each vertical scroll over an album, with its `deltaY` (positive scrolls down),
   * and whether that album is the open centre album or a closed spine.
   */
  on_vertical_scroll_over_album: (delta_y: number, saved_album: SavedAlbum, album_is_open: boolean) => void;
  /** Receives the duration of each frame, for the performance overlay. */
  on_frame?: (shelf_frame_timing: ShelfFrameTiming) => void;
  /** Dev-only switches that leave out parts of the drawing, to find what limits the frame rate. */
  stress_test_switches?: { without_covers: boolean; without_jewel_case: boolean };
}

/** The fully open centre album, and where its cover sits in the view, in CSS pixels. */
export interface SettledOpenAlbum {
  saved_album: SavedAlbum;
  cover_left_x: number;
  cover_top_y: number;
  cover_size: number;
  spine_width: number;
  spine_label_font_size: number;
}

export interface ShelfFrameTiming {
  /** Time since the previous frame. */
  frame_duration_ms: number;
  /** Time spent laying out the shelf in this frame. */
  layout_ms: number;
  /** Time spent in Pixi's render call, which issues the WebGL commands. */
  render_ms: number;
}

interface SpineLabelTexts {
  artist_text: string;
  album_name_text: string;
}

/**
 * The Pixi objects of one visible album. They are pooled and reused as albums scroll in and out.
 * From back to front: the dark case, the coloured paper insert, the label printed on it,
 * the clear plastic of the case, the "not in library" sticker on the spine, the cover thumbnail
 * that turns into view as the album opens, the full cover that fades in over the thumbnail once loaded,
 * and the "not in library" sticker on the cover.
 */
class ShelfAlbumDisplay {
  readonly container = new Container();
  readonly case_back = new Sprite(Texture.WHITE);
  readonly spine_insert = new Sprite(Texture.WHITE);
  readonly spine_label = new Container();
  readonly artist_text: BitmapText;
  readonly album_name_text: BitmapText;
  readonly jewel_case_overlay: Sprite;
  readonly cover_face = new Sprite(Texture.WHITE);
  readonly full_cover_face = new Sprite(Texture.WHITE);
  readonly not_in_library_spine_mark: Sprite;
  readonly not_in_library_cover_mark: Sprite;
  spine_colour = NEUTRAL_COVER_FACE_COLOUR;
  /** See `shows_not_in_library_mark`. */
  shows_not_in_library_mark = false;
  /** 0 shows only the thumbnail, 1 only the full cover. */
  full_cover_opacity = 0;

  constructor(
    jewel_case_overlay_texture: Texture,
    not_in_library_mark_texture: Texture,
    private readonly spine_label_font_size: number,
  ) {
    this.case_back.tint = JEWEL_CASE_BACK_COLOUR;
    this.artist_text = new BitmapText({
      text: "",
      style: { fontFamily: SPINE_LABEL_ARTIST_FONT_NAME, fontSize: spine_label_font_size },
    });
    this.album_name_text = new BitmapText({
      text: "",
      style: { fontFamily: SPINE_LABEL_ALBUM_NAME_FONT_NAME, fontSize: spine_label_font_size },
    });
    this.jewel_case_overlay = new Sprite(jewel_case_overlay_texture);
    this.not_in_library_spine_mark = new Sprite(not_in_library_mark_texture);
    this.not_in_library_cover_mark = new Sprite(not_in_library_mark_texture);
    // Rotated a quarter turn clockwise, so the label reads from top to bottom as on UK CD spines.
    this.spine_label.rotation = Math.PI / 2;
    this.spine_label.addChild(this.artist_text, this.album_name_text);
    this.container.addChild(
      this.case_back,
      this.spine_insert,
      this.spine_label,
      this.jewel_case_overlay,
      this.not_in_library_spine_mark,
      this.cover_face,
      this.full_cover_face,
      this.not_in_library_cover_mark,
    );
  }

  show_album(saved_album: SavedAlbum, spine_label_texts: SpineLabelTexts): void {
    this.full_cover_opacity = 0;
    this.shows_not_in_library_mark = shows_not_in_library_mark(saved_album);
    this.spine_colour = saved_album.cover_dominant_colour
      ? parse_hex_colour(saved_album.cover_dominant_colour)
      : NEUTRAL_COVER_FACE_COLOUR;
    this.spine_insert.tint = this.spine_colour;
    const label_colour = choose_spine_label_colour(this.spine_colour);
    this.artist_text.text = spine_label_texts.artist_text;
    this.album_name_text.text = spine_label_texts.album_name_text;
    this.artist_text.tint = label_colour;
    this.album_name_text.tint = label_colour;
    this.album_name_text.alpha = 0.85;
    this.album_name_text.x =
      this.artist_text.width + this.spine_label_font_size * SPINE_LABEL_GAP_TO_FONT_SIZE_RATIO;
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}

/**
 * Draws the saved albums as a horizontally scrolling shelf of CD spines with PixiJS.
 * Only albums within the viewport, plus a margin, have display objects, so the cost of a
 * frame depends on the window width and not on the size of the library.
 */
export class ShelfRenderer {
  private readonly application = new Application();
  private readonly shelf_content = new Container();
  private readonly shelf_ledge = new Graphics();
  /** A green bar on the ledge under the album Spotify is playing. */
  private readonly now_playing_marker = new Sprite(Texture.WHITE);
  /** The album Spotify plays. It is kept as an id, so a later `set_albums` finds its index in the new library. */
  private now_playing_spotify_album_id: string | null = null;
  /** The index of `now_playing_spotify_album_id` in `saved_albums`, or -1 when that album is not there. */
  private now_playing_album_index = -1;
  private album_indexes_by_spotify_album_id = new Map<string, number>();
  private readonly cover_texture_cache = new ShelfCoverTextureCache(
    () => this.request_frames(),
    // A frame ends the fade base when no full cover will come. The key then starts no new load, so the frames stop.
    (cover_key) => {
      if (this.centre_cover_fade_base?.spotify_album_id === cover_key) {
        this.request_frames();
      }
    },
  );
  private readonly cover_thumbnail_textures: ShelfCoverThumbnailTextures;
  private saved_albums_by_spotify_album_id = new Map<string, SavedAlbum>();
  /** When the album in the middle became the one in the middle, for the full-cover delay. */
  private focused_since_ms = 0;
  private current_frame_duration_ms = 16;
  private readonly displays_by_album_index = new Map<number, ShelfAlbumDisplay>();
  private readonly unused_displays: ShelfAlbumDisplay[] = [];
  private readonly open_amounts_by_album_index = new Map<number, number>();
  private jewel_case_overlay_texture: Texture = Texture.WHITE;
  private not_in_library_mark_texture: Texture = Texture.WHITE;
  /** See `ShelfCentreCoverFadeBase`. A null texture shows `NEUTRAL_COVER_FACE_COLOUR`. */
  private centre_cover_fade_base: ShelfCentreCoverFadeBase<Texture> | null = null;
  private spine_label_font_size = 11;
  private spine_label_texts_by_album_index: (SpineLabelTexts | undefined)[] = [];
  private saved_albums: readonly SavedAlbum[] = [];
  private shelf_geometry: ShelfGeometry = { spine_width: 24, cover_size: 200, edge_padding: SHELF_EDGE_PADDING };
  /** Moved by scrolling and clicks. The album at its middle is the centre album. */
  private scroll_x = 0;
  /** `scroll_x` limited so that the drawn shelf ends at the edges of the view. The shelf is drawn here. */
  private drawn_scroll_x = 0;
  private scroll_target_x = 0;
  private snap_timer: ReturnType<typeof setTimeout> | undefined;
  private focused_album_index = -1;
  /** False while the centre album stays closed, so the shelf shows only spines. */
  private centre_album_open = false;
  private settled_open_album: SettledOpenAlbum | null = null;
  /** The album that another layer draws in its place, or -1. */
  private hidden_album_index = -1;
  private shelf_input_locked = false;
  private layout_start_ms = 0;
  private layout_end_ms = 0;
  /** The last frame's layout, for hit testing clicks against what is on screen. */
  private drawn_opening_albums: OpeningAlbum[] = [];
  private drawn_album_index_range = { first_album_index: 0, last_album_index: -1 };
  private readonly label_measuring_context = document.createElement("canvas").getContext("2d")!;
  /** True between `pause` and `resume`. While paused, `request_frames` does not start the ticker. */
  private paused = false;
  /**
   * Set by `request_frames` and cleared when a frame starts. A callback that runs during the layout,
   * such as `on_settled_open_album_change`, can change the shelf after the layout has drawn it.
   */
  private frames_requested_since_frame_start = false;

  private constructor(private readonly options: ShelfRendererOptions) {
    this.cover_thumbnail_textures = new ShelfCoverThumbnailTextures(
      async (spotify_album_id) => {
        const saved_album = this.saved_albums_by_spotify_album_id.get(spotify_album_id);
        return saved_album ? this.options.load_cover_thumbnail_bitmap(saved_album) : null;
      },
      () => this.request_frames(),
    );
  }

  static async create(options: ShelfRendererOptions): Promise<ShelfRenderer> {
    const shelf_renderer = new ShelfRenderer(options);
    await shelf_renderer.initialise();
    return shelf_renderer;
  }

  private async initialise(): Promise<void> {
    await this.application.init({
      resizeTo: this.options.host_element,
      backgroundAlpha: 0,
      antialias: true,
      resolution: window.devicePixelRatio,
      autoDensity: true,
      preference: "webgl",
    });
    this.options.host_element.appendChild(this.application.canvas);
    this.now_playing_marker.tint = NOW_PLAYING_MARKER_COLOUR;
    this.now_playing_marker.visible = false;
    this.application.stage.addChild(this.shelf_ledge, this.shelf_content, this.now_playing_marker);

    this.application.renderer.on("resize", () => this.update_geometry());
    this.update_geometry();
    this.listen_to_click_and_wheel();
    this.application.ticker.add((ticker) => this.render_frame(ticker.deltaMS));
    if (this.options.on_frame) {
      // Pixi renders at LOW priority, after the layout; this runs after the render.
      this.application.ticker.add(
        (ticker) => {
          const render_end_ms = performance.now();
          this.options.on_frame?.({
            frame_duration_ms: ticker.deltaMS,
            layout_ms: this.layout_end_ms - this.layout_start_ms,
            render_ms: render_end_ms - this.layout_end_ms,
          });
        },
        undefined,
        UPDATE_PRIORITY.UTILITY,
      );
    }
  }

  set_albums(saved_albums: readonly SavedAlbum[]): void {
    this.set_album_list(saved_albums);
    this.centre_cover_fade_base = null;
    this.open_amounts_by_album_index.clear();
    // A new library starts with its middle album in the middle, closed.
    this.set_centre_album_open(false);
    this.scroll_album_to_centre(Math.floor(saved_albums.length / 2));
    this.scroll_x = this.scroll_target_x;
  }

  /**
   * Replaces the album list and keeps the shelf where it is on screen, for example when the guest album joins or leaves.
   * The open amounts, the hidden album and the now-playing mark stay with their albums. An album that left gives its
   * open amount and hidden state to the album that takes its index, so a new guest in the old guest's place stays open.
   * The scroll position and the scroll target each move by one spine for each place their middle album moves.
   * When the open centre album gets another record, its new full cover fades in over the cover of the record before it.
   */
  replace_albums_keeping_centre_album(saved_albums: readonly SavedAlbum[]): void {
    const previous_saved_albums = this.saved_albums;
    const previous_open_centre_album =
      this.centre_album_open && (this.open_amounts_by_album_index.get(this.focused_album_index) ?? 0) > CLOSED_OPEN_AMOUNT_THRESHOLD
        ? (previous_saved_albums[this.focused_album_index] ?? null)
        : null;
    const previous_open_amounts_by_album_index = new Map(this.open_amounts_by_album_index);
    const previous_hidden_album_index = this.hidden_album_index;
    this.set_album_list(saved_albums);
    const view_width = this.application.screen.width;
    if (previous_saved_albums.length === 0) {
      // An empty shelf had no middle album, so the new list starts with its middle album in the middle, as in `set_albums`.
      this.open_amounts_by_album_index.clear();
      this.hidden_album_index = -1;
      this.scroll_target_x = compute_scroll_x_centring_album(Math.floor(saved_albums.length / 2), view_width, this.shelf_geometry);
      this.scroll_x = this.scroll_target_x;
    } else {
      const carry_into_next_album_list = <AlbumIndexValue>(values_by_album_index: ReadonlyMap<number, AlbumIndexValue>) =>
        carry_album_index_values_into_next_album_list(
          previous_saved_albums,
          values_by_album_index,
          this.album_indexes_by_spotify_album_id,
        );
      this.open_amounts_by_album_index.clear();
      for (const [album_index, open_amount] of carry_into_next_album_list(previous_open_amounts_by_album_index)) {
        this.open_amounts_by_album_index.set(album_index, open_amount);
      }
      const next_hidden_album_indexes =
        previous_hidden_album_index === -1 ? [] : [...carry_into_next_album_list(new Map([[previous_hidden_album_index, true]])).keys()];
      this.hidden_album_index = next_hidden_album_indexes[0] ?? -1;
      const compute_next_scroll_x = (scroll_x: number) =>
        compute_scroll_x_after_album_list_change(
          scroll_x,
          previous_saved_albums,
          this.album_indexes_by_spotify_album_id,
          view_width,
          this.shelf_geometry,
        );
      this.scroll_x = compute_next_scroll_x(this.scroll_x);
      this.scroll_target_x = compute_next_scroll_x(this.scroll_target_x);
      // The middle album keeps its focus, so its full cover does not wait `FULL_COVER_LOAD_DELAY_MS` again.
      this.focused_album_index = find_closed_album_index_at(this.scroll_x + view_width / 2, saved_albums.length, this.shelf_geometry);
      this.centre_cover_fade_base = carry_centre_cover_fade_base_into_album_list_change(
        this.centre_cover_fade_base,
        previous_open_centre_album,
        saved_albums[this.focused_album_index] ?? null,
        (spotify_album_id) => this.cover_texture_cache.get_loaded(spotify_album_id),
      );
    }
    this.clamp_scroll_target();
    this.request_frames();
  }

  /**
   * Sets the album list and the lookups by album id, and releases every display, because display indexes
   * belong to the old list. The released albums draw again from the next frame.
   */
  private set_album_list(saved_albums: readonly SavedAlbum[]): void {
    this.saved_albums = saved_albums;
    this.album_indexes_by_spotify_album_id = new Map(
      saved_albums.map((saved_album, album_index) => [saved_album.spotify_album_id, album_index]),
    );
    this.saved_albums_by_spotify_album_id = new Map(
      saved_albums.map((saved_album) => [saved_album.spotify_album_id, saved_album]),
    );
    this.cover_thumbnail_textures.load_thumbnails(saved_albums.map((saved_album) => saved_album.spotify_album_id));
    // A new record can have a cover that the old one lacked, for example a guest whose cover the cache now holds.
    this.cover_texture_cache.clear_loads_ended_without_texture();
    this.find_now_playing_album_index();
    this.spine_label_texts_by_album_index = [];
    for (const [album_index, display] of this.displays_by_album_index) {
      this.release_display(album_index, display);
    }
    // The last frame's layout holds indexes of the old list, so a click finds no album until the next frame.
    this.drawn_opening_albums = [];
    this.drawn_album_index_range = { first_album_index: 0, last_album_index: -1 };
  }

  /** Marks the album Spotify is playing, or clears the mark for null or an album not in the album list. */
  set_now_playing_album(spotify_album_id: string | null): void {
    this.now_playing_spotify_album_id = spotify_album_id;
    this.find_now_playing_album_index();
    this.request_frames();
  }

  private find_now_playing_album_index(): void {
    this.now_playing_album_index = this.now_playing_spotify_album_id
      ? (this.album_indexes_by_spotify_album_id.get(this.now_playing_spotify_album_id) ?? -1)
      : -1;
  }

  /** Puts the album in the middle without scrolling to it. Returns false if it is not in the album list. */
  jump_to_album(spotify_album_id: string): boolean {
    const album_index = this.album_indexes_by_spotify_album_id.get(spotify_album_id);
    if (album_index === undefined) {
      return false;
    }
    // Opening first widens the scroll range, so that an album near an end can reach the middle.
    this.set_centre_album_open(true);
    this.scroll_album_to_centre(album_index);
    this.scroll_x = this.scroll_target_x;
    // Open it at once, so the shelf appears with the album already out.
    this.open_amounts_by_album_index.clear();
    this.open_amounts_by_album_index.set(album_index, 1);
    return true;
  }

  /** Brings the album to the middle and opens it, as a click on its spine does. Returns false if it is not in the album list. */
  open_album(spotify_album_id: string): boolean {
    const album_index = this.album_indexes_by_spotify_album_id.get(spotify_album_id);
    if (album_index === undefined) {
      return false;
    }
    this.open_album_at_index(album_index);
    return true;
  }

  private open_album_at_index(album_index: number): void {
    // Opening first widens the scroll range, so that an album near an end can reach the middle.
    this.set_centre_album_open(true);
    this.scroll_album_to_centre(album_index);
  }

  /** Opens the album in the middle, and each album that scrolls to the middle after it. */
  open_centre_album(): void {
    this.set_centre_album_open(true);
  }

  /** Stops drawing the album, while another layer draws it in its place. Null draws every album again. */
  set_hidden_album(spotify_album_id: string | null): void {
    this.hidden_album_index = spotify_album_id
      ? (this.album_indexes_by_spotify_album_id.get(spotify_album_id) ?? -1)
      : -1;
    this.request_frames();
  }

  /** While locked, each click and sideways scroll goes first to `on_shelf_input_while_locked`. */
  set_shelf_input_locked(shelf_input_locked: boolean): void {
    this.shelf_input_locked = shelf_input_locked;
  }

  /** Closes the centre album, so the shelf shows only spines until an album is clicked. */
  close_centre_album(): void {
    this.set_centre_album_open(false);
  }

  /** Closes the centre album without the closing animation. */
  close_centre_album_at_once(): void {
    this.set_centre_album_open(false);
    this.open_amounts_by_album_index.clear();
  }

  /** Lays out and draws one frame now, also while drawing is paused, so the next showing starts from it. */
  draw_frame_now(): void {
    this.lay_out_frame(0);
    this.application.render();
  }

  /** Every open and close goes through here, so this also starts the ticker for the opening or closing animation. */
  private set_centre_album_open(centre_album_open: boolean): void {
    this.request_frames();
    if (centre_album_open !== this.centre_album_open) {
      this.centre_album_open = centre_album_open;
      // Closing narrows the scroll range, so the shelf slides back if an end album was in the middle.
      this.clamp_scroll_target();
    }
  }

  /** Scrolls, with easing, so that `scroll_target_x` is the left edge of the view. */
  scroll_to(scroll_target_x: number): void {
    this.scroll_target_x = scroll_target_x;
    this.clamp_scroll_target();
    this.request_frames();
  }

  scroll_album_to_centre(album_index: number): void {
    this.scroll_to(compute_scroll_x_centring_album(album_index, this.application.screen.width, this.shelf_geometry));
  }

  /** Whether an album is open in the middle, or opens there. */
  get centre_album_is_open(): boolean {
    return this.centre_album_open;
  }

  get scroll_x_range(): ScrollXRange {
    const compute_scroll_x_range = this.centre_album_open
      ? compute_scroll_x_range_with_centre_album_open
      : compute_scroll_x_range_with_centre_album_closed;
    return compute_scroll_x_range(this.saved_albums.length, this.application.screen.width, this.shelf_geometry);
  }

  /**
   * Starts drawing frames until the shelf is still again. Each change to what the shelf shows calls this.
   * While the renderer is paused, this does nothing, and `resume` draws the change.
   */
  request_frames(): void {
    this.frames_requested_since_frame_start = true;
    if (!this.paused) {
      this.application.ticker.start();
    }
  }

  /** Stops drawing while the window is hidden or another view covers the shelf. */
  pause(): void {
    this.paused = true;
    this.application.ticker.stop();
  }

  /** Starts drawing again. The ticker draws at least one frame, then stops when the shelf is still. */
  resume(): void {
    this.paused = false;
    this.application.ticker.start();
  }

  destroy(): void {
    this.cover_texture_cache.destroy();
    this.cover_thumbnail_textures.destroy();
    this.application.destroy(true, { children: true });
  }

  private update_geometry(): void {
    const centred_album_index = Math.max(this.focused_album_index, 0);
    const view_height = this.application.screen.height;
    const cover_size = Math.max(40, Math.floor(view_height - SHELF_TOP_PADDING - SHELF_LEDGE_HEIGHT));
    this.shelf_geometry = {
      spine_width: Math.round(cover_size * SPINE_WIDTH_TO_COVER_SIZE_RATIO),
      cover_size,
      edge_padding: SHELF_EDGE_PADDING,
    };
    this.cover_texture_cache.set_texture_size_px(Math.round(cover_size * window.devicePixelRatio));
    this.spine_label_texts_by_album_index = [];
    for (const [album_index, display] of this.displays_by_album_index) {
      this.release_display(album_index, display);
    }
    // Pooled displays hold the old type size and case texture, so they are rebuilt at the new size.
    for (const unused_display of this.unused_displays.splice(0)) {
      unused_display.destroy();
    }
    this.spine_label_font_size = Math.round(this.shelf_geometry.spine_width * SPINE_LABEL_FONT_SIZE_TO_SPINE_WIDTH_RATIO);
    install_spine_label_fonts(this.spine_label_font_size);
    const previous_jewel_case_overlay_texture = this.jewel_case_overlay_texture;
    this.jewel_case_overlay_texture = create_jewel_case_overlay_texture(this.shelf_geometry);
    if (previous_jewel_case_overlay_texture !== Texture.WHITE) {
      previous_jewel_case_overlay_texture.destroy(true);
    }
    const previous_not_in_library_mark_texture = this.not_in_library_mark_texture;
    this.not_in_library_mark_texture = create_not_in_library_mark_texture(this.not_in_library_cover_mark_size());
    if (previous_not_in_library_mark_texture !== Texture.WHITE) {
      previous_not_in_library_mark_texture.destroy(true);
    }
    this.shelf_ledge
      .clear()
      .rect(0, SHELF_TOP_PADDING + cover_size, this.application.screen.width, 2)
      .fill({ color: 0xffffff, alpha: 0.18 })
      .rect(0, SHELF_TOP_PADDING + cover_size + 2, this.application.screen.width, SHELF_LEDGE_HEIGHT - 2)
      .fill({ color: 0x000000, alpha: 0.25 });
    // Keep the same album in the middle at the new size, within the scroll range.
    this.scroll_album_to_centre(centred_album_index);
    this.scroll_x = this.scroll_target_x;
  }

  /**
   * The pointer does not move focus: the open album is always the one in the middle.
   * With the centre album open, clicking it plays it, and clicking another album brings that album to the middle.
   * With the centre album closed, clicking an album brings it to the middle and opens it.
   */
  private listen_to_click_and_wheel(): void {
    const canvas = this.application.canvas;
    canvas.addEventListener("click", (click_event) => this.click_at_view_x(click_event.offsetX));
    canvas.addEventListener(
      "wheel",
      (wheel_event) => {
        // Only sideways scrolling moves the shelf. Vertical scrolling over an album goes to the view.
        if (Math.abs(wheel_event.deltaX) <= Math.abs(wheel_event.deltaY)) {
          const scrolled_album = this.find_vertical_scroll_album_at_view_x(wheel_event.offsetX);
          if (scrolled_album) {
            wheel_event.preventDefault();
            this.options.on_vertical_scroll_over_album(
              wheel_event.deltaY,
              scrolled_album.saved_album,
              scrolled_album.album_is_open,
            );
          }
          return;
        }
        wheel_event.preventDefault();
        if (!this.may_shelf_input_go_ahead()) {
          return;
        }
        const line_scale = wheel_event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE_HEIGHT_PX : 1;
        this.scroll_to(this.scroll_target_x + wheel_event.deltaX * line_scale);
        // Trackpad momentum arrives as more wheel events, so snap only once they stop.
        clearTimeout(this.snap_timer);
        this.snap_timer = setTimeout(() => this.snap_to_nearest_album(), WHEEL_SNAP_DELAY_MS);
      },
      { passive: false },
    );
  }

  /** The shelf canvas. A touch on the Edge finds it under the finger, and then calls `click_at_view_x`. */
  get canvas(): HTMLCanvasElement {
    return this.application.canvas;
  }

  /** Clicks the shelf at `view_x`, in CSS pixels from the left edge of the canvas. A mouse click on the canvas comes here. */
  click_at_view_x(view_x: number): void {
    if (!this.may_shelf_input_go_ahead()) {
      return;
    }
    const clicked_album_index = this.find_album_index_at_view_x(view_x);
    if (clicked_album_index === -1) {
      return;
    }
    if (this.centre_album_open && clicked_album_index === this.focused_album_index) {
      this.options.on_album_click(this.saved_albums[clicked_album_index]);
      return;
    }
    this.options.on_spine_click();
    this.open_album_at_index(clicked_album_index);
  }

  /**
   * Moves the shelf content by `delta_x` at once, without easing, so that it stays under a finger.
   * A positive `delta_x` moves the content to the right. Returns false when the shelf did not move, for example at its end.
   */
  drag_scroll_by(delta_x: number): boolean {
    if (!this.may_shelf_input_go_ahead()) {
      return false;
    }
    clearTimeout(this.snap_timer);
    const previous_scroll_x = this.scroll_x;
    this.scroll_target_x = this.scroll_x - delta_x;
    this.clamp_scroll_target();
    this.scroll_x = this.scroll_target_x;
    this.request_frames();
    return this.scroll_x !== previous_scroll_x;
  }

  /**
   * The album that a vertical scroll at `view_x` acts on, and whether it is the open centre album.
   * Null when no album is there, or while the shelf input is locked.
   */
  find_vertical_scroll_album_at_view_x(view_x: number): { saved_album: SavedAlbum; album_is_open: boolean } | null {
    const scrolled_album_index = this.shelf_input_locked ? -1 : this.find_album_index_at_view_x(view_x);
    if (scrolled_album_index === -1) {
      return null;
    }
    return {
      saved_album: this.saved_albums[scrolled_album_index],
      album_is_open: this.centre_album_open && scrolled_album_index === this.focused_album_index,
    };
  }

  /**
   * While the shelf input is locked, gives a click or sideways movement to `on_shelf_input_while_locked` first.
   * Returns whether the input may go ahead.
   */
  private may_shelf_input_go_ahead(): boolean {
    if (this.shelf_input_locked) {
      this.options.on_shelf_input_while_locked();
    }
    return !this.shelf_input_locked;
  }

  /** The album that the last frame drew at `view_x`, or -1 for none. */
  private find_album_index_at_view_x(view_x: number): number {
    return find_drawn_album_index_at(
      this.drawn_scroll_x + view_x,
      this.drawn_album_index_range.first_album_index,
      this.drawn_album_index_range.last_album_index,
      this.drawn_opening_albums,
      this.shelf_geometry,
    );
  }

  /** Settles the scroll so that the album nearest the middle is exactly in the middle. */
  snap_to_nearest_album(): void {
    if (this.saved_albums.length === 0) {
      return;
    }
    const view_width = this.application.screen.width;
    this.scroll_album_to_centre(
      find_closed_album_index_at(this.scroll_target_x + view_width / 2, this.saved_albums.length, this.shelf_geometry),
    );
  }

  private clamp_scroll_target(): void {
    const { minimum_scroll_x, maximum_scroll_x } = this.scroll_x_range;
    this.scroll_target_x = Math.min(Math.max(this.scroll_target_x, minimum_scroll_x), maximum_scroll_x);
  }

  private render_frame(frame_duration_ms: number): void {
    this.layout_start_ms = performance.now();
    this.frames_requested_since_frame_start = false;
    const shelf_frame_motion = this.lay_out_frame(frame_duration_ms);
    this.layout_end_ms = performance.now();
    // Pixi still renders this frame and calls the later listeners; the ticker then requests no next frame.
    if (is_shelf_frame_still(shelf_frame_motion) && !this.frames_requested_since_frame_start) {
      this.application.ticker.stop();
    }
  }

  /** Lays out one frame and returns what can still change in the next one. */
  private lay_out_frame(frame_duration_ms: number): ShelfFrameMotion {
    this.current_frame_duration_ms = frame_duration_ms;
    const album_count = this.saved_albums.length;
    if (album_count === 0) {
      return {
        scroll_x: this.scroll_x,
        scroll_target_x: this.scroll_x,
        opening_album_open_amounts: [],
        full_cover_opacities_fading: 0,
        pending_texture_count: 0,
      };
    }
    const view_width = this.application.screen.width;
    this.scroll_x = ease_toward(this.scroll_x, this.scroll_target_x, frame_duration_ms, SCROLL_EASING_TIME_CONSTANT_MS);
    if (Math.abs(this.scroll_x - this.scroll_target_x) < 0.1) {
      this.scroll_x = this.scroll_target_x;
    }

    const focused_album_index = find_closed_album_index_at(
      this.scroll_x + view_width / 2,
      album_count,
      this.shelf_geometry,
    );
    if (focused_album_index !== this.focused_album_index) {
      this.focused_album_index = focused_album_index;
      this.focused_since_ms = performance.now();
    }
    // Measured once per frame, so the drawing and the stillness check agree on whether the delay has passed.
    const full_cover_load_delay_passed = performance.now() - this.focused_since_ms >= FULL_COVER_LOAD_DELAY_MS;
    const opening_albums = this.update_open_amounts(frame_duration_ms);
    this.drawn_scroll_x = compute_drawn_scroll_x(
      this.scroll_x,
      album_count,
      opening_albums,
      view_width,
      this.shelf_geometry,
    );

    // Opening albums push neighbours at most half a cover each way, so a margin of one cover covers them.
    const margin_x = this.shelf_geometry.cover_size;
    const first_visible_index = find_closed_album_index_at(
      this.drawn_scroll_x - margin_x,
      album_count,
      this.shelf_geometry,
    );
    const last_visible_index = find_closed_album_index_at(
      this.drawn_scroll_x + view_width + margin_x,
      album_count,
      this.shelf_geometry,
    );

    for (const [album_index, display] of this.displays_by_album_index) {
      if (album_index < first_visible_index || album_index > last_visible_index) {
        this.release_display(album_index, display);
      }
    }
    let full_cover_opacities_fading = 0;
    for (let album_index = first_visible_index; album_index <= last_visible_index; album_index += 1) {
      const display = this.displays_by_album_index.get(album_index) ?? this.acquire_display(album_index);
      this.position_display(display, album_index, opening_albums, full_cover_load_delay_passed);
      display.container.visible = album_index !== this.hidden_album_index;
      if (display.full_cover_face.visible && display.full_cover_opacity < 1) {
        full_cover_opacities_fading += 1;
      }
    }
    this.drawn_opening_albums = opening_albums;
    this.drawn_album_index_range = { first_album_index: first_visible_index, last_album_index: last_visible_index };
    this.position_now_playing_marker(opening_albums);
    this.update_settled_open_album(opening_albums);

    return {
      scroll_x: this.scroll_x,
      scroll_target_x: this.scroll_target_x,
      opening_album_open_amounts: opening_albums.map((opening_album) => ({
        open_amount: opening_album.open_amount,
        target_open_amount: this.target_open_amount(opening_album.album_index),
      })),
      full_cover_opacities_fading,
      pending_texture_count: this.is_full_cover_load_delay_pending(full_cover_load_delay_passed) ? 1 : 0,
    };
  }

  /**
   * True while the open centre album waits `FULL_COVER_LOAD_DELAY_MS` before its full cover starts to load.
   * A load that has started needs no frames: `ShelfCoverTextureCache` requests frames when the texture arrives.
   */
  private is_full_cover_load_delay_pending(full_cover_load_delay_passed: boolean): boolean {
    const focused_album = this.saved_albums[this.focused_album_index];
    return (
      !full_cover_load_delay_passed &&
      this.centre_album_open &&
      !this.options.stress_test_switches?.without_covers &&
      focused_album !== undefined &&
      this.cover_texture_cache.get_loaded(focused_album.spotify_album_id) === null
    );
  }

  /** Reports the centre album once it is fully open and the shelf has stopped moving. */
  private update_settled_open_album(opening_albums: OpeningAlbum[]): void {
    const open_amount = this.open_amounts_by_album_index.get(this.focused_album_index) ?? 0;
    const album_settled =
      this.centre_album_open &&
      open_amount > FULLY_OPEN_OPEN_AMOUNT_THRESHOLD &&
      opening_albums.length === 1 &&
      this.scroll_x === this.scroll_target_x;
    const { cover_size, spine_width } = this.shelf_geometry;
    const settled_open_album: SettledOpenAlbum | null = album_settled
      ? {
          saved_album: this.saved_albums[this.focused_album_index],
          // Placed as fully open and rounded, so the last fraction of the opening does not report a new position each frame.
          cover_left_x: Math.round(
            compute_closed_album_left_x(this.focused_album_index, this.shelf_geometry) +
              spine_width / 2 -
              cover_size / 2 -
              this.drawn_scroll_x,
          ),
          cover_top_y: SHELF_TOP_PADDING,
          cover_size,
          spine_width,
          spine_label_font_size: this.spine_label_font_size,
        }
      : null;
    const previous = this.settled_open_album;
    const unchanged =
      previous === settled_open_album ||
      (previous !== null &&
        settled_open_album !== null &&
        previous.saved_album === settled_open_album.saved_album &&
        previous.cover_left_x === settled_open_album.cover_left_x &&
        previous.cover_size === settled_open_album.cover_size);
    if (!unchanged) {
      this.settled_open_album = settled_open_album;
      this.options.on_settled_open_album_change(settled_open_album);
    }
  }

  private position_now_playing_marker(opening_albums: OpeningAlbum[]): void {
    this.now_playing_marker.visible = is_now_playing_marker_shown(
      this.now_playing_album_index,
      this.displays_by_album_index.has(this.now_playing_album_index),
      opening_albums,
    );
    if (!this.now_playing_marker.visible) {
      return;
    }
    const album_rect = compute_album_rect_x(this.now_playing_album_index, opening_albums, this.shelf_geometry);
    this.now_playing_marker.x = album_rect.left_x - this.drawn_scroll_x;
    this.now_playing_marker.y = SHELF_TOP_PADDING + this.shelf_geometry.cover_size;
    this.now_playing_marker.width = album_rect.width;
    this.now_playing_marker.height = NOW_PLAYING_MARKER_HEIGHT;
  }

  private update_open_amounts(frame_duration_ms: number): OpeningAlbum[] {
    if (this.centre_album_open && !this.open_amounts_by_album_index.has(this.focused_album_index)) {
      this.open_amounts_by_album_index.set(this.focused_album_index, 0);
    }
    const opening_albums: OpeningAlbum[] = [];
    for (const [album_index, open_amount] of this.open_amounts_by_album_index) {
      const target_open_amount = this.target_open_amount(album_index);
      let next_open_amount = ease_toward(
        open_amount,
        target_open_amount,
        frame_duration_ms,
        OPEN_AMOUNT_EASING_TIME_CONSTANT_MS,
      );
      if (target_open_amount === 0 && next_open_amount < CLOSED_OPEN_AMOUNT_THRESHOLD) {
        this.open_amounts_by_album_index.delete(album_index);
        continue;
      }
      if (target_open_amount === 1 && next_open_amount > FULLY_OPEN_OPEN_AMOUNT_THRESHOLD) {
        next_open_amount = 1;
      }
      this.open_amounts_by_album_index.set(album_index, next_open_amount);
      opening_albums.push({ album_index, open_amount: next_open_amount });
    }
    return opening_albums;
  }

  /** 1 for the open centre album, which opens or stays open; 0 for every other album, which closes. */
  private target_open_amount(album_index: number): number {
    return this.centre_album_open && album_index === this.focused_album_index ? 1 : 0;
  }

  private position_display(
    display: ShelfAlbumDisplay,
    album_index: number,
    opening_albums: OpeningAlbum[],
    full_cover_load_delay_passed: boolean,
  ): void {
    const { spine_width, cover_size } = this.shelf_geometry;
    const open_amount = this.open_amounts_by_album_index.get(album_index) ?? 0;
    const album_rect = compute_album_rect_x(album_index, opening_albums, this.shelf_geometry);
    const left_x = album_rect.left_x - this.drawn_scroll_x;

    // A turning case: the spine narrows as the cover widens, and together they fill the album's width.
    const drawn_spine_width = spine_width * (1 - open_amount);
    const drawn_cover_width = cover_size * open_amount;

    display.container.x = left_x;
    display.container.y = SHELF_TOP_PADDING;
    display.case_back.width = drawn_spine_width;
    display.case_back.height = cover_size;
    const drawn_rail_width = spine_width * JEWEL_CASE_RAIL_WIDTH_RATIO * (1 - open_amount);
    display.spine_insert.x = drawn_rail_width;
    display.spine_insert.width = drawn_spine_width - 2 * drawn_rail_width;
    display.spine_insert.height = cover_size;
    display.jewel_case_overlay.width = drawn_spine_width;
    display.jewel_case_overlay.height = cover_size;
    display.jewel_case_overlay.visible = !this.options.stress_test_switches?.without_jewel_case;

    display.spine_label.visible = open_amount < 0.6;
    display.spine_label.scale.y = 1 - open_amount;
    display.spine_label.x = drawn_spine_width / 2 + (display.artist_text.height / 2) * (1 - open_amount);
    display.spine_label.y = this.spine_label_start_y();

    // The spine sticker narrows with the spine as the case turns.
    const spine_mark_size = this.not_in_library_spine_mark_size();
    display.not_in_library_spine_mark.visible = display.shows_not_in_library_mark && display.spine_label.visible;
    display.not_in_library_spine_mark.width = spine_mark_size * (1 - open_amount);
    display.not_in_library_spine_mark.height = spine_mark_size;
    display.not_in_library_spine_mark.x = (drawn_spine_width - display.not_in_library_spine_mark.width) / 2;
    display.not_in_library_spine_mark.y = cover_size - this.spine_label_start_y() - spine_mark_size;

    const saved_album = this.saved_albums[album_index];
    const cover_is_visible = open_amount > CLOSED_OPEN_AMOUNT_THRESHOLD;
    display.cover_face.visible = cover_is_visible;
    display.full_cover_face.visible = false;
    display.not_in_library_cover_mark.visible = cover_is_visible && display.shows_not_in_library_mark;
    const cover_fade_base =
      this.centre_cover_fade_base?.spotify_album_id === saved_album.spotify_album_id ? this.centre_cover_fade_base : null;
    if (cover_is_visible) {
      this.position_cover_faces(
        display,
        album_index,
        open_amount,
        drawn_spine_width,
        drawn_cover_width,
        full_cover_load_delay_passed,
        cover_fade_base,
      );
    } else {
      display.full_cover_opacity = 0;
    }
    if (
      cover_fade_base &&
      !keeps_centre_cover_fade_base_after_frame({
        cover_visible: cover_is_visible,
        full_cover_faded_in: display.full_cover_opacity === 1,
        covers_enabled: !this.options.stress_test_switches?.without_covers,
        album_is_uncached_guest: is_uncached_guest_album(saved_album),
        full_cover_load_ended_without_texture: this.cover_texture_cache.has_load_ended_without_texture(
          saved_album.spotify_album_id,
        ),
      })
    ) {
      this.centre_cover_fade_base = null;
    }
  }

  /**
   * Places the cover thumbnail, the full cover and the cover sticker of an album whose cover shows.
   * With a fade base, the base takes the place of the thumbnail.
   */
  private position_cover_faces(
    display: ShelfAlbumDisplay,
    album_index: number,
    open_amount: number,
    drawn_spine_width: number,
    drawn_cover_width: number,
    full_cover_load_delay_passed: boolean,
    cover_fade_base: ShelfCentreCoverFadeBase<Texture> | null,
  ): void {
    const { cover_size } = this.shelf_geometry;
    const saved_album = this.saved_albums[album_index];
    const covers_enabled = !this.options.stress_test_switches?.without_covers;
    const brightness = TURNING_COVER_MINIMUM_BRIGHTNESS + (1 - TURNING_COVER_MINIMUM_BRIGHTNESS) * open_amount;
    const lit_tint = scale_colour_brightness(0xffffff, brightness);

    // The thumbnail shows from the first frame; without one, the face takes the spine colour.
    const thumbnail_texture = covers_enabled
      ? this.cover_thumbnail_textures.get_thumbnail_texture(saved_album.spotify_album_id)
      : null;
    for (const cover_sprite of [display.cover_face, display.full_cover_face]) {
      cover_sprite.x = drawn_spine_width;
      cover_sprite.width = drawn_cover_width;
      cover_sprite.height = cover_size;
    }
    display.cover_face.texture = thumbnail_texture ?? Texture.WHITE;
    display.cover_face.tint = thumbnail_texture ? lit_tint : display.spine_colour;
    if (cover_fade_base) {
      // The cover cache may have destroyed the texture to make room; the face then shows the neutral colour.
      const fade_base_texture =
        cover_fade_base.cover_texture && !cover_fade_base.cover_texture.destroyed ? cover_fade_base.cover_texture : null;
      display.cover_face.texture = fade_base_texture ?? Texture.WHITE;
      display.cover_face.tint = fade_base_texture ? lit_tint : NEUTRAL_COVER_FACE_COLOUR;
    }

    const cover_mark_size = this.not_in_library_cover_mark_size();
    const cover_mark_inset = cover_size * NOT_IN_LIBRARY_COVER_MARK_INSET_TO_COVER_SIZE_RATIO;
    display.not_in_library_cover_mark.width = cover_mark_size * open_amount;
    display.not_in_library_cover_mark.height = cover_mark_size;
    display.not_in_library_cover_mark.x =
      drawn_spine_width + drawn_cover_width - (cover_mark_inset + cover_mark_size) * open_amount;
    display.not_in_library_cover_mark.y = cover_mark_inset;
    display.not_in_library_cover_mark.tint = lit_tint;

    // The full cover loads only once the album has stayed in the middle, then fades in.
    const album_has_settled_in_middle =
      this.centre_album_open && album_index === this.focused_album_index && full_cover_load_delay_passed;
    const full_cover_texture = !covers_enabled
      ? null
      : album_has_settled_in_middle
        ? this.cover_texture_cache.get_or_start_loading(saved_album.spotify_album_id, (size_px) =>
            this.options.load_cover_bitmap(saved_album, size_px),
          )
        : this.cover_texture_cache.get_loaded(saved_album.spotify_album_id);
    if (!full_cover_texture) {
      display.full_cover_opacity = 0;
      return;
    }
    display.full_cover_opacity = ease_toward(
      display.full_cover_opacity,
      1,
      this.current_frame_duration_ms,
      FULL_COVER_FADE_TIME_CONSTANT_MS,
    );
    if (display.full_cover_opacity > FADED_IN_FULL_COVER_OPACITY_THRESHOLD) {
      display.full_cover_opacity = 1;
    }
    display.full_cover_face.visible = true;
    display.full_cover_face.texture = full_cover_texture;
    display.full_cover_face.tint = lit_tint;
    display.full_cover_face.alpha = display.full_cover_opacity;
  }

  private acquire_display(album_index: number): ShelfAlbumDisplay {
    const display =
      this.unused_displays.pop() ??
      new ShelfAlbumDisplay(this.jewel_case_overlay_texture, this.not_in_library_mark_texture, this.spine_label_font_size);
    display.show_album(this.saved_albums[album_index], this.spine_label_texts(album_index));
    this.shelf_content.addChild(display.container);
    this.displays_by_album_index.set(album_index, display);
    return display;
  }

  private release_display(album_index: number, display: ShelfAlbumDisplay): void {
    this.shelf_content.removeChild(display.container);
    this.displays_by_album_index.delete(album_index);
    this.unused_displays.push(display);
  }

  /** The label starts below the top hinge cap of the case. */
  private spine_label_start_y(): number {
    return this.shelf_geometry.cover_size * JEWEL_CASE_CAP_HEIGHT_RATIO + SPINE_LABEL_PADDING_ALONG_SPINE;
  }

  private not_in_library_cover_mark_size(): number {
    return Math.round(this.shelf_geometry.cover_size * NOT_IN_LIBRARY_COVER_MARK_SIZE_TO_COVER_SIZE_RATIO);
  }

  private not_in_library_spine_mark_size(): number {
    return Math.round(this.shelf_geometry.spine_width * NOT_IN_LIBRARY_SPINE_MARK_SIZE_TO_SPINE_WIDTH_RATIO);
  }

  private spine_label_texts(album_index: number): SpineLabelTexts {
    let spine_label_texts = this.spine_label_texts_by_album_index[album_index];
    if (!spine_label_texts) {
      const saved_album = this.saved_albums[album_index];
      // The label stops one label gap above the spine sticker.
      const spine_label_gap = this.spine_label_font_size * SPINE_LABEL_GAP_TO_FONT_SIZE_RATIO;
      const not_in_library_spine_mark_length = shows_not_in_library_mark(saved_album)
        ? this.not_in_library_spine_mark_size() + spine_label_gap
        : 0;
      const measure_with_font = (font_weight: string) => (text: string) => {
        this.label_measuring_context.font = `${font_weight} ${this.spine_label_font_size}px ${SPINE_LABEL_FONT_FAMILY}`;
        return this.label_measuring_context.measureText(text).width;
      };
      spine_label_texts = fit_spine_label_texts(
        saved_album,
        this.shelf_geometry.cover_size - 2 * this.spine_label_start_y() - not_in_library_spine_mark_length,
        spine_label_gap,
        measure_with_font("700"),
        measure_with_font("400"),
      );
      this.spine_label_texts_by_album_index[album_index] = spine_label_texts;
    }
    return spine_label_texts;
  }
}

/** Installs the label fonts at `font_size`, replacing any installed at another size. */
function install_spine_label_fonts(font_size: number): void {
  for (const [font_name, font_weight] of [
    [SPINE_LABEL_ARTIST_FONT_NAME, "700"],
    [SPINE_LABEL_ALBUM_NAME_FONT_NAME, "400"],
  ] as const) {
    // Pixi stores installed fonts under "<name>-bitmap"; uninstalling a missing one logs a warning.
    if (Cache.has(`${font_name}-bitmap`)) {
      BitmapFont.uninstall(font_name);
    }
    // White glyphs, tinted per spine. Missing characters, such as Japanese titles, are added on first use.
    BitmapFont.install({
      name: font_name,
      style: { fontFamily: SPINE_LABEL_FONT_FAMILY, fontSize: font_size, fontWeight: font_weight, fill: 0xffffff },
      resolution: window.devicePixelRatio,
      dynamicFill: true,
    });
  }
}

/**
 * The clear plastic of a jewel case seen from the spine, drawn once per spine size at screen
 * resolution: hinge caps with knuckles at both ends, a clear rail down each side of the insert,
 * a light outer left edge, a dark outer right edge, and a glare streak on the plastic.
 */
function create_jewel_case_overlay_texture(shelf_geometry: ShelfGeometry): Texture {
  const pixel_ratio = window.devicePixelRatio;
  const spine_width = shelf_geometry.spine_width;
  const spine_height = shelf_geometry.cover_size;
  const overlay_canvas = document.createElement("canvas");
  overlay_canvas.width = Math.round(spine_width * pixel_ratio);
  overlay_canvas.height = Math.round(spine_height * pixel_ratio);
  const overlay_context = overlay_canvas.getContext("2d")!;
  overlay_context.scale(pixel_ratio, pixel_ratio);

  const cap_height = spine_height * JEWEL_CASE_CAP_HEIGHT_RATIO;
  const rail_width = spine_width * JEWEL_CASE_RAIL_WIDTH_RATIO;

  // Clear rails on each side of the insert.
  overlay_context.fillStyle = "rgba(255,255,255,0.10)";
  overlay_context.fillRect(0, 0, rail_width, spine_height);
  overlay_context.fillRect(spine_width - rail_width, 0, rail_width, spine_height);

  // Glare streak on the plastic, a little in from the left edge.
  const glare_gradient = overlay_context.createLinearGradient(spine_width * 0.12, 0, spine_width * 0.34, 0);
  glare_gradient.addColorStop(0, "rgba(255,255,255,0)");
  glare_gradient.addColorStop(0.5, "rgba(255,255,255,0.16)");
  glare_gradient.addColorStop(1, "rgba(255,255,255,0)");
  overlay_context.fillStyle = glare_gradient;
  overlay_context.fillRect(spine_width * 0.12, cap_height, spine_width * 0.22, spine_height - 2 * cap_height);

  // Hinge caps at both ends, with a knuckle in each and a thin highlight on the inner edge.
  for (const cap_top of [0, spine_height - cap_height]) {
    overlay_context.fillStyle = "rgba(18,18,20,0.82)";
    overlay_context.fillRect(0, cap_top, spine_width, cap_height);
    overlay_context.fillStyle = "rgba(255,255,255,0.16)";
    const inner_edge_y = cap_top === 0 ? cap_height - 1 : cap_top;
    overlay_context.fillRect(0, inner_edge_y, spine_width, 1);
    const knuckle_width = spine_width * 0.5;
    const knuckle_height = cap_height * 0.5;
    overlay_context.beginPath();
    overlay_context.roundRect(
      (spine_width - knuckle_width) / 2,
      cap_top + (cap_height - knuckle_height) / 2,
      knuckle_width,
      knuckle_height,
      knuckle_height / 2,
    );
    overlay_context.fillStyle = "rgba(255,255,255,0.14)";
    overlay_context.fill();
    overlay_context.strokeStyle = "rgba(255,255,255,0.28)";
    overlay_context.lineWidth = 0.5;
    overlay_context.stroke();
  }

  // Outer edges: light on the left, dark on the right, so neighbouring cases read as separate.
  overlay_context.fillStyle = "rgba(255,255,255,0.35)";
  overlay_context.fillRect(0, 0, 1, spine_height);
  overlay_context.fillStyle = "rgba(0,0,0,0.55)";
  overlay_context.fillRect(spine_width - 1, 0, 1, spine_height);

  return Texture.from(overlay_canvas);
}

/**
 * The "not in library" sticker, drawn once per cover size at screen resolution and scaled down for the spine:
 * a round paper sticker with a pale edge and a soft shadow on the plastic, a light sheen across its upper half, and a "+" in ink.
 */
function create_not_in_library_mark_texture(mark_size: number): Texture {
  const pixel_ratio = window.devicePixelRatio;
  const mark_canvas = document.createElement("canvas");
  mark_canvas.width = mark_canvas.height = Math.max(1, Math.round(mark_size * pixel_ratio));
  const mark_context = mark_canvas.getContext("2d")!;
  mark_context.scale(pixel_ratio, pixel_ratio);
  const centre = mark_size / 2;
  const sticker_radius = mark_size * 0.44;

  // The die-cut paper edge keeps the sticker apart from a spine or cover of a similar colour.
  mark_context.save();
  mark_context.shadowColor = "rgba(0,0,0,0.45)";
  mark_context.shadowBlur = mark_size * 0.06;
  mark_context.shadowOffsetY = mark_size * 0.025;
  mark_context.beginPath();
  mark_context.arc(centre, centre, sticker_radius, 0, Math.PI * 2);
  mark_context.fillStyle = NOT_IN_LIBRARY_MARK_PAPER_EDGE_COLOUR;
  mark_context.fill();
  mark_context.restore();
  mark_context.beginPath();
  mark_context.arc(centre, centre, sticker_radius * 0.86, 0, Math.PI * 2);
  mark_context.fillStyle = NOT_IN_LIBRARY_MARK_STICKER_COLOUR;
  mark_context.fill();

  const sheen_gradient = mark_context.createLinearGradient(0, centre - sticker_radius, 0, centre + sticker_radius);
  sheen_gradient.addColorStop(0, "rgba(255,255,255,0.35)");
  sheen_gradient.addColorStop(0.5, "rgba(255,255,255,0)");
  sheen_gradient.addColorStop(1, "rgba(0,0,0,0.12)");
  mark_context.beginPath();
  mark_context.arc(centre, centre, sticker_radius, 0, Math.PI * 2);
  mark_context.fillStyle = sheen_gradient;
  mark_context.fill();
  mark_context.lineWidth = Math.max(0.5, mark_size * 0.015);
  mark_context.strokeStyle = "rgba(59,42,12,0.35)";
  mark_context.stroke();

  const plus_arm_length = sticker_radius * 0.5;
  mark_context.beginPath();
  mark_context.moveTo(centre - plus_arm_length, centre);
  mark_context.lineTo(centre + plus_arm_length, centre);
  mark_context.moveTo(centre, centre - plus_arm_length);
  mark_context.lineTo(centre, centre + plus_arm_length);
  mark_context.lineCap = "round";
  mark_context.lineWidth = Math.max(1, mark_size * 0.09);
  mark_context.strokeStyle = NOT_IN_LIBRARY_MARK_INK_COLOUR;
  mark_context.stroke();

  return Texture.from(mark_canvas);
}

function scale_colour_brightness(rgb_colour: number, brightness: number): number {
  const scale_channel = (shift: number) => Math.round(((rgb_colour >> shift) & 0xff) * brightness) << shift;
  return scale_channel(16) | scale_channel(8) | scale_channel(0);
}
