import { format_album_track_duration } from "../library/album_tracks";
import type { SavedAlbum } from "../library/saved_album";
import {
  start_overflowing_text_scroll_animation,
  stop_overflowing_text_scroll_animation,
} from "../shelf/overflowing_text_scroll_animation";
import type { SettledOpenAlbum } from "../shelf/shelf_renderer";
import { choose_album_spine_and_label_css_colours } from "../shelf/shelf_spine_label";
import {
  compute_now_playing_track_progress_ms,
  type SpotifyNowPlayingTrack,
} from "../spotify/spotify_now_playing_poller";
import { ShelfNowPlayingTrackLikeToggle } from "./shelf_now_playing_track_like_toggle";
import { SHELF_SPINNER_GLYPH_SVG } from "./shelf_round_icon";

/** What the now-playing strip shows: the current track, its progress, its play state and its Liked Songs state. */
export interface ShelfNowPlayingStripState {
  spotify_album_id: string;
  spotify_track_uri: string;
  track_name: string;
  track_artist_names: string;
  track_duration_ms: number;
  track_progress_ms: number;
  /** The `Date.now()` time at which `track_progress_ms` was read. */
  track_progress_read_at_ms: number;
  is_playing: boolean;
  /** Null while unknown. The heart then does not show. */
  track_in_liked_songs: boolean | null;
}

/** The strip state of the current track, or null without a track. */
export function build_now_playing_strip_state(
  now_playing_track: SpotifyNowPlayingTrack | null,
  track_in_liked_songs: boolean | null,
): ShelfNowPlayingStripState | null {
  if (!now_playing_track) {
    return null;
  }
  return {
    spotify_album_id: now_playing_track.spotify_album_id,
    spotify_track_uri: now_playing_track.spotify_track_uri,
    track_name: now_playing_track.track_name,
    track_artist_names: now_playing_track.track_artist_names,
    track_duration_ms: now_playing_track.track_duration_ms,
    track_progress_ms: now_playing_track.track_progress_ms,
    track_progress_read_at_ms: now_playing_track.track_progress_read_at_ms,
    is_playing: now_playing_track.is_playing,
    track_in_liked_songs,
  };
}

/**
 * The strip state just after a click plays `saved_album`, before the next poll reads the player:
 * the album's first stored track at 0:00, playing, with an unknown Liked Songs state.
 * Null when the album has no stored track.
 */
export function build_provisional_now_playing_strip_state(
  saved_album: SavedAlbum,
  now_ms: number,
): ShelfNowPlayingStripState | null {
  const first_album_track = saved_album.album_tracks?.[0];
  if (!first_album_track) {
    return null;
  }
  return {
    spotify_album_id: saved_album.spotify_album_id,
    spotify_track_uri: first_album_track.spotify_track_uri,
    track_name: first_album_track.track_name,
    track_artist_names: saved_album.artist_names,
    track_duration_ms: first_album_track.duration_ms,
    track_progress_ms: 0,
    track_progress_read_at_ms: now_ms,
    is_playing: true,
    track_in_liked_songs: null,
  };
}

/** The strip shows over the settled open album when that album is the strip's album, and the album shows its cover. */
export function should_show_now_playing_strip(
  strip_state: Pick<ShelfNowPlayingStripState, "spotify_album_id"> | null,
  settled_open_album_id: string | null,
  album_turned: boolean,
): boolean {
  return strip_state !== null && strip_state.spotify_album_id === settled_open_album_id && !album_turned;
}

/** The strip covers this share of the cover, at its bottom. */
const NOW_PLAYING_STRIP_HEIGHT_TO_COVER_SIZE_RATIO = 1 / 3;

const HEART_SVG = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 20.6 10.6 19.3C5.4 14.6 2 11.5 2 7.7 2 4.6 4.4 2.2 7.5 2.2c1.7 0 3.4.8 4.5 2.1 1.1-1.3 2.8-2.1 4.5-2.1 3.1 0 5.5 2.4 5.5 5.5 0 3.8-3.4 6.9-8.6 11.6Z"/>
  </svg>`;

/**
 * The requests that the previous, play-pause and next buttons send.
 * Play-pause pauses a playing track and resumes a paused one.
 */
export type ShelfNowPlayingPlaybackControlRequestKind =
  | "skip_to_previous_track"
  | "pause_playback"
  | "resume_playback"
  | "skip_to_next_track";

const PREVIOUS_TRACK_SVG = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="5" y="5" width="2.4" height="14" rx="1"/>
    <path d="M19 5.6v12.8a.8.8 0 0 1-1.25.66L9.2 12.66a.8.8 0 0 1 0-1.32l8.55-6.4A.8.8 0 0 1 19 5.6Z"/>
  </svg>`;

const NEXT_TRACK_SVG = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="16.6" y="5" width="2.4" height="14" rx="1"/>
    <path d="M5 5.6v12.8a.8.8 0 0 0 1.25.66l8.55-6.4a.8.8 0 0 0 0-1.32L6.25 4.94A.8.8 0 0 0 5 5.6Z"/>
  </svg>`;

/** Play-pause holds both marks. The strip's paused class shows the play mark, and otherwise the pause mark shows. */
const PLAY_AND_PAUSE_SVGS = `
  <svg class="shelf_now_playing_strip_play_mark" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 4.6v14.8a1 1 0 0 0 1.52.85l11.6-7.4a1 1 0 0 0 0-1.7L8.52 3.75A1 1 0 0 0 7 4.6Z"/>
  </svg>
  <svg class="shelf_now_playing_strip_pause_mark" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="5.5" y="4.5" width="4.4" height="15" rx="1.2"/>
    <rect x="14.1" y="4.5" width="4.4" height="15" rx="1.2"/>
  </svg>`;

export interface ShelfNowPlayingStripOptions {
  /** Adds the track to Liked Songs or removes it. Rejects with the message to show when Spotify refuses. */
  on_track_like_change: (spotify_track_uri: string, track_in_liked_songs: boolean) => Promise<void>;
  /** Receives the message of a refused like or unlike. */
  on_track_like_change_refused: (error_message: string) => void;
  /** Sends the request of a click on the previous, play-pause or next button. */
  on_playback_control_click: (playback_control_request_kind: ShelfNowPlayingPlaybackControlRequestKind) => void;
}

/** The heart grows and settles back over this time when a click likes the track. */
const HEART_LIKE_POP_DURATION_MS = 240;

/** A playback button shrinks and settles back over this time when a click reaches it. */
const PLAYBACK_CONTROL_PRESS_DURATION_MS = 180;

/**
 * The now-playing strip: an HTML layer over the bottom third of the settled open cover. It shows the track name,
 * the artists, a heart with the Liked Songs state, a progress bar, and the previous, play-pause and next buttons
 * between the elapsed time and the duration.
 *
 * The strip takes no pointer input, so a click or a tap on it reaches the shelf canvas as one on the open album.
 * Only the heart and the three playback buttons take clicks. A click on the heart likes or unlikes the track.
 * The heart shows the spinner until Spotify answers. Play-pause shows the play state of the strip state.
 * After a tap on play-pause, the shelf window gives a strip state with the opposite play state, so the glyph changes at once.
 * A Web Animations API transform moves the progress bar, and a timer changes the elapsed time once a second.
 * Neither makes the shelf renderer draw.
 */
export class ShelfNowPlayingStrip {
  private readonly strip_element = document.createElement("div");
  private readonly track_name_clip_element = document.createElement("div");
  private readonly track_name_text_element = document.createElement("span");
  private readonly track_artists_element = document.createElement("div");
  private readonly heart_button = document.createElement("button");
  private readonly play_pause_button: HTMLButtonElement;
  private readonly progress_fill_element = document.createElement("div");
  private readonly elapsed_time_element = document.createElement("span");
  private readonly duration_element = document.createElement("span");
  private readonly track_like_toggle = new ShelfNowPlayingTrackLikeToggle({
    set_timeout: (callback, delay_ms) => setTimeout(callback, delay_ms),
    clear_timeout: (timeout_handle) => clearTimeout(timeout_handle),
    on_change_time_limit_reached: () => this.show_current_track_in_liked_songs(),
  });
  private settled_open_album: SettledOpenAlbum | null = null;
  private album_turned = false;
  private strip_state: ShelfNowPlayingStripState | null = null;
  /** The track name and the strip width that the name scroll was measured for, or null while the strip hides. */
  private shown_track_name_key: string | null = null;
  private progress_animation: Animation | null = null;
  private elapsed_time_timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    host_element: HTMLElement,
    private readonly strip_options: ShelfNowPlayingStripOptions,
  ) {
    this.strip_element.className = "shelf_now_playing_strip";
    this.strip_element.hidden = true;

    const heading_row = document.createElement("div");
    heading_row.className = "shelf_now_playing_strip_heading_row";
    const track_name_and_artists_column = document.createElement("div");
    track_name_and_artists_column.className = "shelf_now_playing_strip_titles";
    this.track_name_clip_element.className = "shelf_now_playing_strip_track_name";
    this.track_name_clip_element.appendChild(this.track_name_text_element);
    this.track_artists_element.className = "shelf_now_playing_strip_track_artists";
    track_name_and_artists_column.append(this.track_name_clip_element, this.track_artists_element);
    this.heart_button.type = "button";
    this.heart_button.className = "shelf_now_playing_strip_heart";
    this.heart_button.innerHTML = HEART_SVG;
    // A `click` listener, because an Edge tap reaches the heart only as `HTMLElement.click()`.
    this.heart_button.addEventListener("click", () => this.change_track_in_liked_songs());
    heading_row.append(track_name_and_artists_column, this.heart_button);

    const progress_bar = document.createElement("div");
    progress_bar.className = "shelf_now_playing_strip_progress_bar";
    this.progress_fill_element.className = "shelf_now_playing_strip_progress_fill";
    progress_bar.appendChild(this.progress_fill_element);

    const playback_row = document.createElement("div");
    playback_row.className = "shelf_now_playing_strip_playback_row";
    this.elapsed_time_element.className = "shelf_now_playing_strip_elapsed_time";
    this.duration_element.className = "shelf_now_playing_strip_duration";
    const playback_controls = document.createElement("div");
    playback_controls.className = "shelf_now_playing_strip_playback_controls";
    const previous_track_button = this.create_playback_control_button(
      PREVIOUS_TRACK_SVG,
      "Previous track",
      () => "skip_to_previous_track",
    );
    this.play_pause_button = this.create_playback_control_button(PLAY_AND_PAUSE_SVGS, "Pause", () =>
      this.strip_state?.is_playing ? "pause_playback" : "resume_playback",
    );
    this.play_pause_button.classList.add("shelf_now_playing_strip_play_pause");
    const next_track_button = this.create_playback_control_button(
      NEXT_TRACK_SVG,
      "Next track",
      () => "skip_to_next_track",
    );
    playback_controls.append(previous_track_button, this.play_pause_button, next_track_button);
    playback_row.append(this.elapsed_time_element, playback_controls, this.duration_element);

    this.strip_element.append(heading_row, progress_bar, playback_row);
    host_element.appendChild(this.strip_element);
  }

  set_settled_open_album(settled_open_album: SettledOpenAlbum | null): void {
    this.settled_open_album = settled_open_album;
    this.update_strip();
  }

  /** True while the open album turns or shows its back. */
  set_album_turned(album_turned: boolean): void {
    this.album_turned = album_turned;
    this.update_strip();
  }

  show_strip_state(strip_state: ShelfNowPlayingStripState | null): void {
    if (strip_state) {
      this.track_like_toggle.apply_broadcast_track_in_liked_songs(
        strip_state.spotify_track_uri,
        strip_state.track_in_liked_songs,
      );
    }
    this.strip_state = strip_state;
    this.update_strip();
  }

  /** Forgets the strip state and hides the strip, for example when the shelf hides. */
  hide(): void {
    this.show_strip_state(null);
  }

  private update_strip(): void {
    const { strip_state, settled_open_album } = this;
    if (
      !strip_state ||
      !settled_open_album ||
      !should_show_now_playing_strip(strip_state, settled_open_album.saved_album.spotify_album_id, this.album_turned)
    ) {
      this.hide_strip();
      return;
    }
    this.place_strip(settled_open_album);
    this.strip_element.hidden = false;
    this.strip_element.classList.toggle("shelf_now_playing_strip_paused", !strip_state.is_playing);
    this.track_artists_element.textContent = strip_state.track_artist_names;
    this.duration_element.textContent = format_album_track_duration(strip_state.track_duration_ms);
    this.show_track_in_liked_songs(strip_state);
    const play_pause_label = strip_state.is_playing ? "Pause" : "Play";
    this.play_pause_button.title = play_pause_label;
    this.play_pause_button.setAttribute("aria-label", play_pause_label);
    // The name scroll starts again only for a new name or size, so a poll does not jump it back to its start.
    const track_name_key = `${strip_state.track_name}\n${settled_open_album.cover_size}`;
    if (track_name_key !== this.shown_track_name_key) {
      this.shown_track_name_key = track_name_key;
      stop_overflowing_text_scroll_animation(this.track_name_clip_element);
      this.track_name_text_element.textContent = strip_state.track_name;
      start_overflowing_text_scroll_animation(this.track_name_text_element, this.track_name_clip_element);
    }
    this.start_progress_animation(strip_state);
    this.update_elapsed_time();
  }

  private hide_strip(): void {
    this.strip_element.hidden = true;
    this.shown_track_name_key = null;
    stop_overflowing_text_scroll_animation(this.track_name_clip_element);
    this.progress_animation?.cancel();
    this.progress_animation = null;
    clearTimeout(this.elapsed_time_timer);
  }

  /** Puts the strip over the bottom third of the cover, in the album's spine colour and label colour. */
  private place_strip(settled_open_album: SettledOpenAlbum): void {
    const { saved_album, cover_left_x, cover_top_y, cover_size } = settled_open_album;
    const strip_height = Math.round(cover_size * NOW_PLAYING_STRIP_HEIGHT_TO_COVER_SIZE_RATIO);
    const { spine_colour, label_colour } = choose_album_spine_and_label_css_colours(saved_album.cover_dominant_colour);
    const strip_style = this.strip_element.style;
    strip_style.left = `${cover_left_x}px`;
    strip_style.top = `${cover_top_y + cover_size - strip_height}px`;
    strip_style.width = `${cover_size}px`;
    strip_style.height = `${strip_height}px`;
    strip_style.setProperty("--now_playing_strip_cover_size", `${cover_size}px`);
    strip_style.setProperty("--now_playing_strip_spine_colour", spine_colour);
    strip_style.setProperty("--now_playing_strip_label_colour", label_colour);
  }

  /**
   * Shows the spinner in the heart, and sends the change to the opposite Liked Songs state. An unknown state counts
   * as not liked. A click while the spinner shows does nothing. Spotify's acceptance shows the new state.
   * When Spotify refuses, the heart shows its state from before the click, and the strip passes on the message.
   */
  private change_track_in_liked_songs(): void {
    const strip_state = this.strip_state;
    if (!strip_state) {
      return;
    }
    const { spotify_track_uri } = strip_state;
    const track_in_liked_songs_after_change = !this.track_like_toggle.shown_track_in_liked_songs(
      spotify_track_uri,
      strip_state.track_in_liked_songs,
    );
    const change_number = this.track_like_toggle.start_change(spotify_track_uri, track_in_liked_songs_after_change);
    if (change_number === null) {
      return;
    }
    this.show_track_in_liked_songs(strip_state);
    this.strip_options.on_track_like_change(spotify_track_uri, track_in_liked_songs_after_change).then(
      () => {
        this.track_like_toggle.finish_change(change_number, true);
        this.show_current_track_in_liked_songs();
        if (
          track_in_liked_songs_after_change &&
          this.strip_state?.spotify_track_uri === spotify_track_uri &&
          this.track_like_toggle.shown_track_in_liked_songs(spotify_track_uri, this.strip_state.track_in_liked_songs)
        ) {
          this.play_heart_like_pop();
        }
      },
      (track_like_change_error: unknown) => {
        this.track_like_toggle.finish_change(change_number, false);
        this.show_current_track_in_liked_songs();
        this.strip_options.on_track_like_change_refused(
          track_like_change_error instanceof Error ? track_like_change_error.message : String(track_like_change_error),
        );
      },
    );
  }

  /**
   * A button that sends the request `choose_request_kind` gives at the click, and shrinks for a moment.
   * A `click` listener, because an Edge tap reaches the button only as `HTMLElement.click()`, which has no pressed state.
   */
  private create_playback_control_button(
    button_svg: string,
    button_label: string,
    choose_request_kind: () => ShelfNowPlayingPlaybackControlRequestKind,
  ): HTMLButtonElement {
    const playback_control_button = document.createElement("button");
    playback_control_button.type = "button";
    playback_control_button.className = "shelf_now_playing_strip_playback_control";
    playback_control_button.innerHTML = button_svg;
    playback_control_button.title = button_label;
    playback_control_button.setAttribute("aria-label", button_label);
    playback_control_button.addEventListener("click", () => {
      if (!this.strip_state) {
        return;
      }
      this.play_playback_control_press(playback_control_button);
      this.strip_options.on_playback_control_click(choose_request_kind());
    });
    return playback_control_button;
  }

  private play_playback_control_press(playback_control_button: HTMLButtonElement): void {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    playback_control_button.animate([{ transform: "scale(0.82)" }, { transform: "scale(1)" }], {
      duration: PLAYBACK_CONTROL_PRESS_DURATION_MS,
      easing: "ease-out",
    });
  }

  /** Shows the heart of the strip state that the strip has now, which can differ from the one at the click. */
  private show_current_track_in_liked_songs(): void {
    if (this.strip_state) {
      this.show_track_in_liked_songs(this.strip_state);
    }
  }

  /** The heart grows a little and settles back, so a liked track shows the change even without a pressed state. */
  private play_heart_like_pop(): void {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    this.heart_button
      .querySelector("svg")
      ?.animate([{ transform: "scale(1)" }, { transform: "scale(1.3)" }, { transform: "scale(1)" }], {
        duration: HEART_LIKE_POP_DURATION_MS,
        easing: "ease-out",
      });
  }

  /**
   * A filled heart for a track in Liked Songs, an empty one for a track not in it, and none while unknown.
   * While a like or an unlike runs, the spinner shows in place of the heart. A succeeded change shows its new state
   * until a broadcast shows it. An unknown state keeps the heart's space, so the track name does not change width.
   */
  private show_track_in_liked_songs(strip_state: ShelfNowPlayingStripState): void {
    const track_in_liked_songs = this.track_like_toggle.shown_track_in_liked_songs(
      strip_state.spotify_track_uri,
      strip_state.track_in_liked_songs,
    );
    const track_like_change_running = this.track_like_toggle.is_change_running(strip_state.spotify_track_uri);
    // The glyph changes only with the running state, so that a broadcast does not start the spinner's turn again.
    if (this.heart_button.getAttribute("aria-busy") !== String(track_like_change_running)) {
      this.heart_button.setAttribute("aria-busy", String(track_like_change_running));
      this.heart_button.innerHTML = track_like_change_running ? SHELF_SPINNER_GLYPH_SVG : HEART_SVG;
    }
    this.heart_button.classList.toggle(
      "shelf_now_playing_strip_heart_unknown",
      track_in_liked_songs === null && !track_like_change_running,
    );
    this.heart_button.classList.toggle(
      "shelf_now_playing_strip_heart_liked",
      track_in_liked_songs === true && !track_like_change_running,
    );
    const heart_label = track_in_liked_songs ? "In Liked Songs" : "Not in Liked Songs";
    this.heart_button.title = heart_label;
    this.heart_button.setAttribute("aria-label", heart_label);
  }

  /** While the track plays, the bar grows from the current progress to its end over the remaining time. */
  private start_progress_animation(strip_state: ShelfNowPlayingStripState): void {
    this.progress_animation?.cancel();
    this.progress_animation = null;
    const { track_duration_ms } = strip_state;
    const progress_ms = compute_now_playing_track_progress_ms(strip_state, Date.now());
    const progress_fraction = track_duration_ms > 0 ? progress_ms / track_duration_ms : 0;
    this.progress_fill_element.style.transform = `scaleX(${progress_fraction})`;
    const remaining_ms = track_duration_ms - progress_ms;
    if (strip_state.is_playing && remaining_ms > 0) {
      this.progress_animation = this.progress_fill_element.animate(
        [{ transform: `scaleX(${progress_fraction})` }, { transform: "scaleX(1)" }],
        { duration: remaining_ms, easing: "linear", fill: "forwards" },
      );
    }
  }

  /** Shows the elapsed time, and while the track plays, shows it again when the next whole second passes. */
  private update_elapsed_time(): void {
    clearTimeout(this.elapsed_time_timer);
    const strip_state = this.strip_state;
    if (!strip_state) {
      return;
    }
    const progress_ms = compute_now_playing_track_progress_ms(strip_state, Date.now());
    const elapsed_whole_seconds_ms = Math.floor(progress_ms / 1000) * 1000;
    this.elapsed_time_element.textContent = format_album_track_duration(elapsed_whole_seconds_ms);
    if (strip_state.is_playing && progress_ms < strip_state.track_duration_ms) {
      this.elapsed_time_timer = setTimeout(
        () => this.update_elapsed_time(),
        elapsed_whole_seconds_ms + 1000 - progress_ms,
      );
    }
  }
}
