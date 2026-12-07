import type { AlbumTrack, AlbumTracksLoad } from "../library/album_tracks";
import type { SavedAlbum } from "../library/saved_album";
import type {
  ShelfAppStateReply,
  ShelfAppStateRequest,
  ShelfAppStateRequestBody,
  ShelfWindowLabel,
} from "./shelf_app_state_protocol";

interface PendingRequest {
  resolve_request: (reply_value: unknown) => void;
  reject_request: (error: Error) => void;
}

/** Sends requests from one shelf window to the `shelf_app_state` owner and matches each reply to its request by id. */
export class ShelfAppStateRequestClient {
  private readonly pending_requests_by_request_id = new Map<string, PendingRequest>();
  private reply_listener_ready: Promise<unknown> | null = null;

  constructor(
    private readonly window_label: ShelfWindowLabel,
    private readonly send_request: (request: ShelfAppStateRequest) => Promise<void>,
    private readonly listen_to_replies: (on_reply: (reply: ShelfAppStateReply) => void) => Promise<() => void>,
    private readonly create_request_id: () => string,
  ) {}

  /** Resolves with the reply value. Rejects with the reply error message. */
  async request<T>(request_body: ShelfAppStateRequestBody): Promise<T> {
    // The listener starts before the first request leaves, so no reply arrives unheard.
    this.reply_listener_ready ??= this.listen_to_replies((reply) => this.receive_reply(reply));
    await this.reply_listener_ready;
    const request_id = this.create_request_id();
    const reply_value = new Promise<unknown>((resolve_request, reject_request) => {
      this.pending_requests_by_request_id.set(request_id, { resolve_request, reject_request });
    });
    try {
      await this.send_request({ request_id, window_label: this.window_label, ...request_body });
    } catch (send_error) {
      this.pending_requests_by_request_id.delete(request_id);
      throw send_error;
    }
    return (await reply_value) as T;
  }

  /** The stored tracks at once, and a request for the rest when the sync could not store them all. */
  request_album_tracks(saved_album: SavedAlbum): AlbumTracksLoad {
    const stored_album_tracks = saved_album.album_tracks ?? [];
    const album_track_count = saved_album.album_track_count ?? stored_album_tracks.length;
    if (saved_album.album_tracks && stored_album_tracks.length >= album_track_count) {
      return { stored_album_tracks, remaining_album_tracks: null, album_track_count };
    }
    return {
      stored_album_tracks,
      remaining_album_tracks: this.request<AlbumTrack[]>({
        request_kind: "load_album_tracks",
        spotify_album_id: saved_album.spotify_album_id,
        start_offset: stored_album_tracks.length,
      }),
      album_track_count,
    };
  }

  private receive_reply(reply: ShelfAppStateReply): void {
    const pending_request = this.pending_requests_by_request_id.get(reply.request_id);
    if (!pending_request) {
      return;
    }
    this.pending_requests_by_request_id.delete(reply.request_id);
    if (reply.reply_ok) {
      pending_request.resolve_request(reply.reply_value);
    } else {
      pending_request.reject_request(new Error(reply.reply_error_message));
    }
  }
}
