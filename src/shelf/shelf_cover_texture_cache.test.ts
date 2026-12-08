import { describe, expect, it } from "vitest";
import { ShelfCoverTextureCache } from "./shelf_cover_texture_cache";

/** Lets the load that `get_or_start_loading` started finish. */
async function settle_promises(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await Promise.resolve();
  }
}

describe("ShelfCoverTextureCache", () => {
  it("load_that_ends_without_a_texture_does_not_start_again", async () => {
    const ended_without_texture_cover_keys: string[] = [];
    const cover_texture_cache = new ShelfCoverTextureCache(
      () => {},
      (cover_key) => ended_without_texture_cover_keys.push(cover_key),
    );
    let load_count = 0;
    const load_no_cover = async () => {
      load_count += 1;
      return null;
    };
    expect(cover_texture_cache.get_or_start_loading("a1", load_no_cover)).toBeNull();
    await settle_promises();
    expect(cover_texture_cache.has_load_ended_without_texture("a1")).toBe(true);
    expect(ended_without_texture_cover_keys).toEqual(["a1"]);
    expect(cover_texture_cache.get_or_start_loading("a1", load_no_cover)).toBeNull();
    await settle_promises();
    expect(load_count).toBe(1);
    expect(ended_without_texture_cover_keys).toEqual(["a1"]);
  });

  it("failed_load_counts_as_ended_without_a_texture", async () => {
    const cover_texture_cache = new ShelfCoverTextureCache(() => {});
    const original_console_warn = console.warn;
    console.warn = () => {};
    try {
      cover_texture_cache.get_or_start_loading("a1", async () => {
        throw new Error("Cover file request failed (404)");
      });
      await settle_promises();
    } finally {
      console.warn = original_console_warn;
    }
    expect(cover_texture_cache.has_load_ended_without_texture("a1")).toBe(true);
  });

  it("cleared_load_starts_again", async () => {
    const cover_texture_cache = new ShelfCoverTextureCache(() => {});
    let load_count = 0;
    const load_no_cover = async () => {
      load_count += 1;
      return null;
    };
    cover_texture_cache.get_or_start_loading("a1", load_no_cover);
    await settle_promises();
    cover_texture_cache.clear_loads_ended_without_texture();
    expect(cover_texture_cache.has_load_ended_without_texture("a1")).toBe(false);
    cover_texture_cache.get_or_start_loading("a1", load_no_cover);
    await settle_promises();
    expect(load_count).toBe(2);
  });

  it("load_that_a_texture_size_change_superseded_asks_for_a_frame", async () => {
    let cover_texture_loaded_count = 0;
    const cover_texture_cache = new ShelfCoverTextureCache(() => (cover_texture_loaded_count += 1));
    let resolve_cover_bitmap: (cover_bitmap: ImageBitmap) => void = () => {};
    cover_texture_cache.get_or_start_loading(
      "a1",
      () => new Promise<ImageBitmap>((resolve) => (resolve_cover_bitmap = resolve)),
    );
    cover_texture_cache.set_texture_size_px(1200);
    resolve_cover_bitmap({ close: () => {} } as unknown as ImageBitmap);
    await settle_promises();
    expect(cover_texture_loaded_count).toBe(1);
    expect(cover_texture_cache.has_load_ended_without_texture("a1")).toBe(false);
  });
});
