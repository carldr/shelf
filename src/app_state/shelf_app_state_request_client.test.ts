import { describe, expect, it } from "vitest";
import type { AlbumTrack } from "../library/album_tracks";
import type { SavedAlbum } from "../library/saved_album";
import type { ShelfAppStateReply, ShelfAppStateRequest } from "./shelf_app_state_protocol";
import { ShelfAppStateRequestClient } from "./shelf_app_state_request_client";

function create_album_track(track_number: number): AlbumTrack {
  return {
    spotify_track_id: `track_${track_number}`,
    spotify_track_uri: `spotify:track:track_${track_number}`,
    track_name: `Track ${track_number}`,
    duration_ms: 180000,
  };
}

function create_saved_album(album_tracks: AlbumTrack[] | null, album_track_count: number | null): SavedAlbum {
  return {
    spotify_album_id: "album_1",
    spotify_album_uri: "spotify:album:album_1",
    album_name: "Album",
    artist_names: "Artist",
    release_year: 2000,
    added_at: "2024-01-01T00:00:00Z",
    cover_image_url: null,
    cover_dominant_colour: null,
    album_tracks,
    album_track_count,
  };
}

function create_client_with_fakes() {
  const sent_requests: ShelfAppStateRequest[] = [];
  let deliver_reply: (reply: ShelfAppStateReply) => void = () => {
    throw new Error("The client did not listen to replies.");
  };
  const client = new ShelfAppStateRequestClient(
    "shelf_popup",
    async (request) => {
      sent_requests.push(request);
    },
    async (on_reply) => {
      deliver_reply = on_reply;
      return () => {};
    },
    () => "request_id_1",
  );
  return { client, sent_requests, deliver_reply: (reply: ShelfAppStateReply) => deliver_reply(reply) };
}

async function wait_for_pending_work(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("ShelfAppStateRequestClient", () => {
  it("resolves_request_with_reply_value", async () => {
    const { client, sent_requests, deliver_reply } = create_client_with_fakes();
    const reply_value = client.request<number>({ request_kind: "sync_library" });
    await wait_for_pending_work();
    expect(sent_requests).toEqual([
      { request_id: "request_id_1", window_label: "shelf_popup", request_kind: "sync_library" },
    ]);
    deliver_reply({ request_id: "request_id_1", reply_ok: true, reply_value: 7 });
    expect(await reply_value).toBe(7);
  });

  it("rejects_request_with_reply_error_message", async () => {
    const { client, deliver_reply } = create_client_with_fakes();
    const reply_value = client.request({ request_kind: "sync_library" });
    await wait_for_pending_work();
    deliver_reply({ request_id: "request_id_1", reply_ok: false, reply_error_message: "Spotify said no" });
    await expect(reply_value).rejects.toThrow("Spotify said no");
  });

  it("ignores_replies_for_other_request_ids", async () => {
    const { client, deliver_reply } = create_client_with_fakes();
    const reply_value = client.request({ request_kind: "sync_library" });
    await wait_for_pending_work();
    deliver_reply({ request_id: "another_request_id", reply_ok: true, reply_value: 7 });
    const still_pending = Symbol("still_pending");
    const outcome = await Promise.race([reply_value, wait_for_pending_work().then(() => still_pending)]);
    expect(outcome).toBe(still_pending);
  });

  it("album_tracks_load_reads_remaining_tracks_from_stored_count", async () => {
    const { client, sent_requests, deliver_reply } = create_client_with_fakes();
    const stored_album_tracks = [create_album_track(1), create_album_track(2)];
    const remaining_album_tracks = [create_album_track(3)];
    const album_tracks_load = client.request_album_tracks(create_saved_album(stored_album_tracks, 12));
    await wait_for_pending_work();
    expect(album_tracks_load.stored_album_tracks).toEqual(stored_album_tracks);
    expect(album_tracks_load.album_track_count).toBe(12);
    expect(sent_requests).toEqual([
      {
        request_id: "request_id_1",
        window_label: "shelf_popup",
        request_kind: "load_album_tracks",
        spotify_album_id: "album_1",
        start_offset: 2,
      },
    ]);
    deliver_reply({ request_id: "request_id_1", reply_ok: true, reply_value: remaining_album_tracks });
    expect(await album_tracks_load.remaining_album_tracks).toEqual(remaining_album_tracks);
  });

  it("album_tracks_load_has_no_remaining_read_when_all_tracks_are_stored", async () => {
    const { client, sent_requests } = create_client_with_fakes();
    const stored_album_tracks = [create_album_track(1), create_album_track(2), create_album_track(3)];
    const album_tracks_load = client.request_album_tracks(create_saved_album(stored_album_tracks, 3));
    await wait_for_pending_work();
    expect(album_tracks_load.stored_album_tracks).toEqual(stored_album_tracks);
    expect(album_tracks_load.remaining_album_tracks).toBeNull();
    expect(sent_requests).toEqual([]);
  });
});
