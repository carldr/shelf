import { describe, expect, it } from "vitest";
import type { SavedAlbum, SpotifySavedAlbumItem } from "./saved_album";
import {
  fetch_first_saved_albums_page,
  insert_saved_album_into_saved_albums_library,
} from "./saved_albums_sync";

function create_spotify_saved_album_item(album_id: string, added_at: string): SpotifySavedAlbumItem {
  return {
    added_at,
    album: {
      id: album_id,
      uri: `spotify:album:${album_id}`,
      name: `Album ${album_id}`,
      release_date: "1999-05-01",
      artists: [{ name: "Artist" }],
      images: [],
      tracks: {
        items: [{ id: "t1", uri: "spotify:track:t1", name: "Track t1", duration_ms: 180_000 }],
        next: "https://api.spotify.com/v1/albums/a1/tracks?offset=1&limit=1",
        total: 12,
      },
    },
  };
}

function create_saved_album(spotify_album_id: string, added_at: string): SavedAlbum {
  return {
    spotify_album_id,
    spotify_album_uri: `spotify:album:${spotify_album_id}`,
    album_name: `Album ${spotify_album_id}`,
    artist_names: "Artist",
    release_year: 2000,
    added_at,
    cover_image_url: null,
    cover_dominant_colour: null,
    album_tracks: [],
    album_track_count: 0,
  };
}

describe("fetch_first_saved_albums_page", () => {
  it("reads_only_the_first_page_and_converts_its_albums_as_the_sync_does", async () => {
    const requested_paths: string[] = [];
    const saved_albums = await fetch_first_saved_albums_page({
      get_json: async <ResponseBody>(path: string) => {
        requested_paths.push(path);
        return {
          items: [create_spotify_saved_album_item("a1", "2026-12-11T10:00:00Z")],
          next: "https://api.spotify.com/v1/me/albums?offset=10&limit=10",
          total: 30,
        } as ResponseBody;
      },
    });
    expect(requested_paths).toEqual(["/me/albums?limit=10&offset=0"]);
    expect(saved_albums).toHaveLength(1);
    expect(saved_albums[0]).toMatchObject({
      spotify_album_id: "a1",
      added_at: "2026-12-11T10:00:00Z",
      release_year: 1999,
      album_track_count: 12,
    });
    expect(saved_albums[0].album_tracks?.map((album_track) => album_track.spotify_track_id)).toEqual(["t1"]);
  });
});

describe("insert_saved_album_into_saved_albums_library", () => {
  it("puts_the_album_in_spotify_order_most_recently_added_first_and_keeps_the_sync_time", () => {
    const saved_albums_library = {
      library_format_version: 6,
      synced_at: "2026-12-10T00:00:00.000Z",
      saved_albums: [
        create_saved_album("newest", "2026-12-11T12:00:00Z"),
        create_saved_album("oldest", "2026-01-01T00:00:00Z"),
      ],
    };
    const next_saved_albums_library = insert_saved_album_into_saved_albums_library(
      saved_albums_library,
      create_saved_album("middle", "2026-12-11T10:00:00Z"),
    );
    expect(next_saved_albums_library.saved_albums.map((saved_album) => saved_album.spotify_album_id)).toEqual([
      "newest",
      "middle",
      "oldest",
    ]);
    expect(next_saved_albums_library.synced_at).toBe("2026-12-10T00:00:00.000Z");
    expect(next_saved_albums_library.library_format_version).toBe(6);
    expect(saved_albums_library.saved_albums).toHaveLength(2);
  });

  it("puts_the_album_last_when_every_album_is_newer", () => {
    const next_saved_albums_library = insert_saved_album_into_saved_albums_library(
      { synced_at: "2026-12-10T00:00:00.000Z", saved_albums: [create_saved_album("newer", "2026-12-11T12:00:00Z")] },
      create_saved_album("older", "2026-01-01T00:00:00Z"),
    );
    expect(next_saved_albums_library.saved_albums.map((saved_album) => saved_album.spotify_album_id)).toEqual([
      "newer",
      "older",
    ]);
  });
});
