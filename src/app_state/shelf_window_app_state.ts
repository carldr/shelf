import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { resolve_album_covers_directory_path } from "../library/album_cover_cache";
import {
  insert_guest_album_into_sorted_albums,
  is_same_guest_album,
  type GuestAlbum,
} from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";
import {
  compute_now_playing_track_progress_ms,
  type SpotifyNowPlayingTrack,
} from "../spotify/spotify_now_playing_poller";
import type { SpotifyRateLimitBlock } from "../spotify/spotify_web_api_client";
import {
  build_now_playing_strip_state,
  build_provisional_now_playing_strip_state,
  type ShelfNowPlayingStripState,
} from "../views/shelf_now_playing_strip";
import type { ShelfView } from "../views/shelf_view";
import {
  SHELF_ACCOUNT_STATE_CHANGED_EVENT,
  SHELF_LIBRARY_CHANGED_EVENT,
  SHELF_NOW_PLAYING_CHANGED_EVENT,
  SHELF_SYNC_STATE_CHANGED_EVENT,
  SHELF_WINDOW_MESSAGE_EVENT,
  type ShelfAccountState,
  type ShelfAppStateSnapshot,
  type ShelfLibraryState,
  type ShelfNowPlayingState,
  type ShelfResumablePausedTrack,
  type ShelfSyncState,
  type ShelfWindowMessage,
} from "./shelf_app_state_protocol";
import type { ShelfAppStateRequestClient } from "./shelf_app_state_request_client";

/** The strip state of the resumable paused track: paused at its position, with an unknown Liked Songs state. */
function build_resumable_paused_track_strip_state(
  resumable_paused_track: ShelfResumablePausedTrack | null,
): ShelfNowPlayingStripState | null {
  if (!resumable_paused_track) {
    return null;
  }
  return {
    spotify_album_id: resumable_paused_track.spotify_album_id,
    spotify_track_uri: resumable_paused_track.spotify_track_uri,
    track_name: resumable_paused_track.track_name,
    track_artist_names: resumable_paused_track.track_artist_names,
    track_duration_ms: resumable_paused_track.track_duration_ms,
    track_progress_ms: resumable_paused_track.track_progress_ms,
    track_progress_read_at_ms: 0,
    is_playing: false,
    track_in_liked_songs: null,
  };
}

/** What differs between the shelf windows. `shelf_popup_main.ts` and `shelf_edge_main.ts` give it. */
export interface ShelfWindowViewHooks {
  /** False until the window shows its first view. */
  is_any_view_shown(): boolean;
  is_shelf_view_shown(): boolean;
  get_shelf_view(): ShelfView | null;
  /** Chooses the view from the state, and shows it. */
  show_view_for_current_state(): Promise<void>;
  /** The window's own now-playing behaviour. It runs after the green bars are set. */
  apply_now_playing_track(now_playing_track: SpotifyNowPlayingTrack | null): void;
  /**
   * Makes the window's follower forget the album of a play that failed, without a move of the shelf.
   * `current_album_id` is the album of the current track, else of the resumable paused track, else null.
   */
  forget_failed_play(current_album_id: string | null): void;
  /** Only a window that shows the account state gives it. `ShelfWindowAppState` calls it after it applies the state. */
  apply_shelf_account_state?: (account_state: ShelfAccountState) => void;
  /** Starts the listeners for the events that only this window receives. */
  listen_to_window_events(): Promise<unknown>[];
  /** Runs after every listener is ready and before the snapshot request. */
  before_state_snapshot?: () => Promise<void>;
  /** Runs after the shelf view shows a new album list from a library broadcast, kept in place or reset. */
  after_album_list_reset?: () => void;
  /** True for a window whose new shelf view opens the now-playing album in the middle when it first shows albums. */
  open_now_playing_album_in_new_shelf_view?: boolean;
}

/**
 * The library and sync state from `shelf_app_state`, as one shelf window holds it.
 * It applies each broadcast to the window's views, and starts the window: listeners first, then the snapshot.
 */
export class ShelfWindowAppState {
  /** Null until the snapshot or the first broadcast arrives. */
  shelf_library_state: ShelfLibraryState | null = null;
  shelf_sync_state: ShelfSyncState | null = null;
  /** See `ShelfAccountState.spotify_rate_limit_block`. The shelf view shows the rate-limit panel until it is null. */
  spotify_rate_limit_block: SpotifyRateLimitBlock | null = null;
  /** The current track, playing or paused. A new shelf view gets its green bars from it. */
  now_playing_track: SpotifyNowPlayingTrack | null = null;
  /** Whether the current track is in Liked Songs. Null while unknown, or without a track. */
  now_playing_track_in_liked_songs: boolean | null = null;
  /**
   * The last paused track, kept after the Spotify player is gone. A click on its album does nothing.
   * Without a current track, the strip shows it, so that play-pause can resume it.
   */
  resumable_paused_track: ShelfResumablePausedTrack | null = null;
  /** The album of the current track when the library does not hold it. The shelf view shows it in the middle of the list. */
  now_playing_guest_album: GuestAlbum | null = null;
  /**
   * The strip state of an album that a click just played, before the poll reads the player.
   * A broadcast of another track or of that album replaces it. A window message, which reports a failed play, drops it.
   */
  private provisional_now_playing_strip_state: ShelfNowPlayingStripState | null = null;
  /**
   * The URI of the current track when the click played the album, or null without a track. A broadcast of this
   * track, such as its Liked Songs answer, comes from before the play, so it keeps the provisional strip state.
   */
  private track_uri_before_provisional_strip: string | null = null;
  /**
   * The strip state just after a tap on play-pause, before the poll reads the player: the shown strip state with
   * the opposite play state, from the progress at the tap. Any now-playing broadcast and any window message drop it.
   */
  private play_pause_provisional_strip_state: ShelfNowPlayingStripState | null = null;
  /**
   * The album that the shelf view jumps to once a shown album list holds it. Tauri does not keep the order of a reply
   * and a broadcast, so the popup can get a polled guest track before the broadcast that adds the guest to the list.
   */
  private album_id_awaiting_jump: string | null = null;
  /** The last shelf view that `show_library_in_shelf_view` got. A different one is new. */
  private known_shelf_view: ShelfView | null = null;
  /** The new shelf view has not yet shown albums, so it has not yet opened the now-playing album. */
  private new_shelf_view_awaits_first_albums = false;

  constructor(
    private readonly shelf_app_state_request_client: ShelfAppStateRequestClient,
    private readonly view_hooks: ShelfWindowViewHooks,
    /** The clock of the provisional strip states. The windows give `Date.now`. */
    private readonly now_ms: () => number,
  ) {}

  apply_shelf_library_state(library_state: ShelfLibraryState): void {
    const previous_library_state = this.shelf_library_state;
    this.shelf_library_state = library_state;
    // Either shelf window can change the sort order, so both shelves always show the one in the state.
    this.view_hooks.get_shelf_view()?.show_sort_order(library_state.saved_album_sort_order);
    if (
      !this.view_hooks.is_any_view_shown() ||
      previous_library_state?.album_view_available !== library_state.album_view_available
    ) {
      void this.view_hooks.show_view_for_current_state();
    } else if (this.view_hooks.is_shelf_view_shown()) {
      const shelf_view = this.view_hooks.get_shelf_view();
      if (!shelf_view) {
        return;
      }
      // A changed library keeps the shelf where it is, so a browsing shelf stays at its album, open or turned.
      // A new sort order and a change between demo and real library put every album in another place, so the shelf resets.
      // A new shelf view resets too, because its first albums open the now-playing album.
      const shelf_resets =
        previous_library_state?.saved_album_sort_order !== library_state.saved_album_sort_order ||
        previous_library_state.demo_mode_enabled !== library_state.demo_mode_enabled ||
        (shelf_view === this.known_shelf_view && this.new_shelf_view_awaits_first_albums);
      if (shelf_resets) {
        this.show_albums_in_shelf_view(shelf_view, library_state);
      } else {
        this.show_albums_keeping_centre_album_in_shelf_view();
      }
      this.view_hooks.after_album_list_reset?.();
    }
  }

  /**
   * Shows the library in the window's shelf view: the sync progress while a sync runs, else the albums and the
   * library status. A new shelf view first gets the green bars of the current track.
   * Call it each time the window shows its shelf view, after the view exists.
   */
  show_library_in_shelf_view(shelf_view: ShelfView): void {
    if (shelf_view !== this.known_shelf_view) {
      this.known_shelf_view = shelf_view;
      this.new_shelf_view_awaits_first_albums = true;
      this.set_green_bars(shelf_view);
    }
    shelf_view.set_spotify_rate_limit_block(this.spotify_rate_limit_block);
    const shelf_sync_state = this.shelf_sync_state!;
    if (shelf_sync_state.sync_progress_text !== null) {
      shelf_view.show_sync_in_progress(shelf_sync_state.sync_progress_text);
      return;
    }
    const shelf_library_state = this.shelf_library_state!;
    this.show_albums_in_shelf_view(shelf_view, shelf_library_state);
    if (shelf_library_state.library_status_text) {
      shelf_view.show_sync_status(shelf_library_state.library_status_text);
    }
  }

  /** The first albums in a new shelf view open the now-playing album, if the window asks for it. */
  private show_albums_in_shelf_view(shelf_view: ShelfView, library_state: ShelfLibraryState): void {
    shelf_view.show_albums(this.shown_albums(library_state));
    this.jump_to_album_awaiting_jump(shelf_view);
    if (shelf_view === this.known_shelf_view && this.new_shelf_view_awaits_first_albums) {
      this.new_shelf_view_awaits_first_albums = false;
      if (this.view_hooks.open_now_playing_album_in_new_shelf_view) {
        shelf_view.show_now_playing_album_at_once(this.current_or_resumable_paused_album_id);
      }
    }
  }

  /** The sorted library, with the guest album in the middle while there is one. */
  private shown_albums(library_state: ShelfLibraryState): readonly SavedAlbum[] {
    return insert_guest_album_into_sorted_albums(library_state.sorted_saved_albums, this.now_playing_guest_album);
  }

  /** Shows the rate-limit block in the shelf view, then gives the state to the window's own hook. */
  apply_shelf_account_state(account_state: ShelfAccountState): void {
    this.spotify_rate_limit_block = account_state.spotify_rate_limit_block;
    this.view_hooks.get_shelf_view()?.set_spotify_rate_limit_block(this.spotify_rate_limit_block);
    this.view_hooks.apply_shelf_account_state?.(account_state);
  }

  apply_shelf_sync_state(sync_state: ShelfSyncState): void {
    this.shelf_sync_state = sync_state;
    if (!this.view_hooks.is_any_view_shown()) {
      void this.view_hooks.show_view_for_current_state();
    }
    const shelf_view = this.view_hooks.get_shelf_view();
    if (!shelf_view) {
      return;
    }
    shelf_view.show_sync_in_progress(sync_state.sync_progress_text);
    if (sync_state.sync_progress_text === null && sync_state.sync_status_text) {
      shelf_view.show_sync_status(sync_state.sync_status_text);
    }
  }

  /**
   * The green bars mark only an album and a track that play, not paused ones.
   * A changed guest album joins or leaves the shown list first, so that a following shelf can scroll to the guest
   * in the window hook. The shelf view keeps its centre album, so a browsing shelf stays where it is.
   */
  apply_shelf_now_playing_state(now_playing_state: ShelfNowPlayingState): void {
    this.now_playing_track = now_playing_state.now_playing_track;
    this.now_playing_track_in_liked_songs = now_playing_state.now_playing_track_in_liked_songs;
    this.resumable_paused_track = now_playing_state.resumable_paused_track;
    if (!is_same_guest_album(this.now_playing_guest_album, now_playing_state.now_playing_guest_album)) {
      this.now_playing_guest_album = now_playing_state.now_playing_guest_album;
      this.show_albums_keeping_centre_album_in_shelf_view();
    }
    this.play_pause_provisional_strip_state = null;
    const new_track = this.now_playing_track;
    if (
      (new_track?.spotify_track_uri ?? null) !== this.track_uri_before_provisional_strip ||
      new_track?.spotify_album_id === this.provisional_now_playing_strip_state?.spotify_album_id
    ) {
      this.provisional_now_playing_strip_state = null;
    }
    const shelf_view = this.view_hooks.get_shelf_view();
    if (shelf_view) {
      this.set_green_bars(shelf_view);
    }
    this.view_hooks.apply_now_playing_track(this.now_playing_track);
  }

  /**
   * Gives the now-playing strip state to the shelf view. The view shows the strip only on the settled open album
   * of that state, while the shelf follows and while the user browses.
   * A provisional strip state from a tap on play-pause wins until the next now-playing broadcast.
   * After it, a provisional strip state from a click that played an album wins.
   * Without a current track, the strip shows the resumable paused track, so that play-pause can resume it.
   */
  show_now_playing_strip_in_shelf_view(): void {
    this.view_hooks.get_shelf_view()?.show_now_playing_strip(this.choose_now_playing_strip_state());
  }

  private choose_now_playing_strip_state(): ShelfNowPlayingStripState | null {
    return (
      this.play_pause_provisional_strip_state ??
      this.provisional_now_playing_strip_state ??
      build_now_playing_strip_state(this.now_playing_track, this.now_playing_track_in_liked_songs) ??
      build_resumable_paused_track_strip_state(this.resumable_paused_track)
    );
  }

  /**
   * Keeps the strip state of a tap on play-pause, so that the glyph and the progress bar change at once.
   * The state has the opposite play state, and starts from the progress that the strip shows now.
   * So a pause stops the progress, and a resume continues it from there. Without a strip state, it does nothing.
   * Call `show_now_playing_strip_in_shelf_view` after it.
   */
  show_provisional_play_pause_strip(): void {
    const shown_strip_state = this.choose_now_playing_strip_state();
    if (!shown_strip_state) {
      return;
    }
    const now_ms = this.now_ms();
    this.play_pause_provisional_strip_state = {
      ...shown_strip_state,
      track_progress_ms: compute_now_playing_track_progress_ms(shown_strip_state, now_ms),
      track_progress_read_at_ms: now_ms,
      is_playing: !shown_strip_state.is_playing,
    };
  }

  /**
   * Keeps the first stored track of `saved_album` at 0:00 as the strip state, so the strip shows at once
   * after a click plays the album. An album without stored tracks keeps the current strip state.
   * Call `show_now_playing_strip_in_shelf_view` after it.
   */
  show_provisional_now_playing_strip(saved_album: SavedAlbum): void {
    this.provisional_now_playing_strip_state = build_provisional_now_playing_strip_state(saved_album, this.now_ms());
    this.track_uri_before_provisional_strip = this.now_playing_track?.spotify_track_uri ?? null;
  }

  /**
   * The album of the current track, playing or paused, or else of the resumable paused track, or null without both.
   * The shelf opens this album and returns to it, so that the strip with play-pause shows on it.
   */
  get current_or_resumable_paused_album_id(): string | null {
    return this.now_playing_track?.spotify_album_id ?? this.resumable_paused_track?.spotify_album_id ?? null;
  }

  /** The album of the provisional strip state, or null without one. */
  get provisional_now_playing_album_id(): string | null {
    return this.provisional_now_playing_strip_state?.spotify_album_id ?? null;
  }

  /**
   * Shows a message from `shelf_app_state` in the shelf view. The owner sends one when a play, a pause or a resume
   * fails, and then no broadcast follows. So the message drops both provisional strip states, and the strip shows
   * the state from before the click again.
   * The follower forgets the album that did not play, so the shelf stays where it is and later returns to the current album.
   */
  apply_shelf_window_message(window_message: ShelfWindowMessage): void {
    this.view_hooks.get_shelf_view()?.show_message(window_message.message_text);
    this.provisional_now_playing_strip_state = null;
    this.play_pause_provisional_strip_state = null;
    this.view_hooks.forget_failed_play(this.current_or_resumable_paused_album_id);
    this.show_now_playing_strip_in_shelf_view();
  }

  /** As for a library broadcast, only a shown shelf view gets the list. Another one gets it when it shows the library. */
  private show_albums_keeping_centre_album_in_shelf_view(): void {
    const shelf_view = this.view_hooks.get_shelf_view();
    if (!shelf_view || !this.view_hooks.is_shelf_view_shown() || !this.shelf_library_state) {
      return;
    }
    shelf_view.show_albums_keeping_centre_album(this.shown_albums(this.shelf_library_state));
    this.jump_to_album_awaiting_jump(shelf_view);
  }

  /**
   * Puts the album in the middle of the shelf view, open, at once. If the album list does not hold it yet,
   * the view jumps to it when a shown list first holds it, while it is still the current album.
   */
  jump_shelf_view_to_album_once_listed(shelf_view: ShelfView, spotify_album_id: string): void {
    this.album_id_awaiting_jump = shelf_view.jump_to_album(spotify_album_id) ? null : spotify_album_id;
  }

  /** Drops the album that waits for a list, for example when the user browses or the window hides. */
  cancel_album_jump_awaiting_list(): void {
    this.album_id_awaiting_jump = null;
  }

  private jump_to_album_awaiting_jump(shelf_view: ShelfView): void {
    if (this.album_id_awaiting_jump === null) {
      return;
    }
    if (this.album_id_awaiting_jump !== this.current_or_resumable_paused_album_id) {
      this.album_id_awaiting_jump = null;
      return;
    }
    if (shelf_view.jump_to_album(this.album_id_awaiting_jump)) {
      this.album_id_awaiting_jump = null;
    }
  }

  private set_green_bars(shelf_view: ShelfView): void {
    const playing_track = this.now_playing_track?.is_playing ? this.now_playing_track : null;
    shelf_view.set_now_playing_album(playing_track?.spotify_album_id ?? null);
    shelf_view.set_now_playing_track(playing_track?.spotify_track_id ?? null);
  }

  /**
   * Listens before the first request, so that the broadcasts at the end of the start of `shelf_app_state`
   * reach the window even if `shelf_app_state` was not yet listening for the snapshot request.
   */
  async start(): Promise<void> {
    await resolve_album_covers_directory_path();
    await Promise.all([
      listen<ShelfLibraryState>(SHELF_LIBRARY_CHANGED_EVENT, (state_event) =>
        this.apply_shelf_library_state(state_event.payload),
      ),
      listen<ShelfSyncState>(SHELF_SYNC_STATE_CHANGED_EVENT, (state_event) =>
        this.apply_shelf_sync_state(state_event.payload),
      ),
      listen<ShelfAccountState>(SHELF_ACCOUNT_STATE_CHANGED_EVENT, (state_event) =>
        this.apply_shelf_account_state(state_event.payload),
      ),
      listen<ShelfNowPlayingState>(SHELF_NOW_PLAYING_CHANGED_EVENT, (state_event) =>
        this.apply_shelf_now_playing_state(state_event.payload),
      ),
      getCurrentWebviewWindow().listen<ShelfWindowMessage>(SHELF_WINDOW_MESSAGE_EVENT, (message_event) =>
        this.apply_shelf_window_message(message_event.payload),
      ),
      ...this.view_hooks.listen_to_window_events(),
    ]);
    await this.view_hooks.before_state_snapshot?.();
    const shelf_app_state_snapshot = await this.shelf_app_state_request_client.request<ShelfAppStateSnapshot>({
      request_kind: "get_state_snapshot",
    });
    this.apply_shelf_sync_state(shelf_app_state_snapshot.sync);
    this.apply_shelf_now_playing_state(shelf_app_state_snapshot.now_playing);
    this.apply_shelf_account_state(shelf_app_state_snapshot.account);
    this.apply_shelf_library_state(shelf_app_state_snapshot.library);
  }
}
