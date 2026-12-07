import { describe, expect, it } from "vitest";
import { format_shelf_frame_timing_summary, summarise_shelf_frame_timings } from "./shelf_frame_timing_summary";
import type { ShelfFrameTiming } from "./shelf_renderer";

function frame(frame_duration_ms: number, layout_ms = 1, render_ms = 2): ShelfFrameTiming {
  return { frame_duration_ms, layout_ms, render_ms };
}

describe("summarise_shelf_frame_timings", () => {
  it("summarise_frames_gives_count_median_p99_and_slow_frames", () => {
    const shelf_frame_timings = [frame(16), frame(17), frame(16), frame(33), frame(16)];
    expect(summarise_shelf_frame_timings(shelf_frame_timings)).toEqual({
      frames: 5,
      median_frame_ms: 16,
      p99_frame_ms: 33,
      frames_over_20_ms: 1,
      median_layout_ms: 1,
      median_render_ms: 2,
    });
  });

  it("summarise_no_frames_gives_null", () => {
    expect(summarise_shelf_frame_timings([])).toBeNull();
  });

  it("format_summary_writes_name_value_pairs_with_fixed_decimals", () => {
    const shelf_frame_timing_summary = summarise_shelf_frame_timings([frame(16.66, 0.5, 1.25)])!;
    expect(format_shelf_frame_timing_summary(shelf_frame_timing_summary)).toBe(
      "frames=1 median_frame_ms=16.7 p99_frame_ms=16.7 frames_over_20_ms=0 median_layout_ms=0.50 median_render_ms=1.25",
    );
  });
});
