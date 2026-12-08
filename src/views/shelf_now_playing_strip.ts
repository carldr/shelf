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
  strip_state: ShelfNowPlayingStripState | null,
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

export interface ShelfNowPlayingStripOptions {
  /** Adds the track to Liked Songs or removes it. Rejects with the message to show when Spotify refuses. */
  on_track_like_change: (spotify_track_uri: string, track_in_liked_songs: boolean) => Promise<void>;
  /** Receives the message of a refused like or unlike. */
  on_track_like_change_refused: (error_message: string) => void;
}

/** The heart grows and settles back over this time when a click likes the track. */
const HEART_LIKE_POP_DURATION_MS = 240;

/**
 * The now-playing strip: an HTML layer over the bottom third of the settled open cover. It shows the track name,
 * the artists, a heart with the Liked Songs state, and a progress bar with the elapsed time and the duration.
 *
 * The strip takes no pointer input, so a click or a tap on it reaches the shelf canvas as one on the open album.
 * Only the heart takes clicks. A click on it likes or unlikes the track, and the heart changes at once.
 * A Web Animations API transform moves the progress bar, and a timer changes the elapsed time once a second.
 * Neither makes the shelf renderer draw.
 */
export class ShelfNowPlayingStrip {
  private readonly strip_element = document.createElement("div");
  private readonly track_name_clip_element = document.createElement("div");
  private readonly track_name_text_element = document.createElement("span");
  private readonly track_artists_element = document.createElement("div");
  private readonly heart_button = document.createElement("button");
  private readonly progress_fill_element = document.createElement("div");
  private readonly elapsed_time_element = document.createElement("span");
  private readonly duration_element = document.createElement("span");
  private readonly track_like_toggle = new ShelfNowPlayingTrackLikeToggle();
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
    const titles = document.createElement("div");
    titles.className = "shelf_now_playing_strip_titles";
    this.track_name_clip_element.className = "shelf_now_playing_strip_track_name";
    this.track_name_clip_element.appendChild(this.track_name_text_element);
    this.track_artists_element.className = "shelf_now_playing_strip_track_artists";
    titles.append(this.track_name_clip_element, this.track_artists_element);
    this.heart_button.type = "button";
    this.heart_button.className = "shelf_now_playing_strip_heart";
    this.heart_button.innerHTML = HEART_SVG;
    // A `click` listener, because an Edge tap reaches the heart only as `HTMLElement.click()`.
    this.heart_button.addEventListener("click", () => this.change_track_in_liked_songs());
    heading_row.append(titles, this.heart_button);

    const progress_bar = document.createElement("div");
    progress_bar.className = "shelf_now_playing_strip_progress_bar";
    this.progress_fill_element.className = "shelf_now_playing_strip_progress_fill";
    progress_bar.appendChild(this.progress_fill_element);

    const times = document.createElement("div");
    times.className = "shelf_now_playing_strip_times";
    const elapsed_group = document.createElement("span");
    elapsed_group.className = "shelf_now_playing_strip_elapsed";
    const pause_mark = document.createElement("span");
    pause_mark.className = "shelf_now_playing_strip_pause_mark";
    pause_mark.setAttribute("aria-label", "Paused");
    elapsed_group.append(pause_mark, this.elapsed_time_element);
    times.append(elapsed_group, this.duration_element);

    this.strip_element.append(heading_row, progress_bar, times);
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
   * Shows the opposite Liked Songs state at once, and sends the change. An unknown state counts as not liked.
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
    this.show_track_in_liked_songs(strip_state);
    if (track_in_liked_songs_after_change) {
      this.play_heart_like_pop();
    }
    this.strip_options.on_track_like_change(spotify_track_uri, track_in_liked_songs_after_change).then(
      () => {
        this.track_like_toggle.finish_change(change_number, true);
        this.show_current_track_in_liked_songs();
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
   * A pending like or unlike shows its new state in place of the broadcast state.
   * An unknown state keeps the heart's space, so the track name does not change width when the state arrives.
   */
  private show_track_in_liked_songs(strip_state: ShelfNowPlayingStripState): void {
    const track_in_liked_songs = this.track_like_toggle.shown_track_in_liked_songs(
      strip_state.spotify_track_uri,
      strip_state.track_in_liked_songs,
    );
    this.heart_button.classList.toggle("shelf_now_playing_strip_heart_unknown", track_in_liked_songs === null);
    this.heart_button.classList.toggle("shelf_now_playing_strip_heart_liked", track_in_liked_songs === true);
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
