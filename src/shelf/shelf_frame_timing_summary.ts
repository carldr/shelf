import type { ShelfFrameTiming } from "./shelf_renderer";

/** A frame that takes longer than this misses at least one refresh of a 60 Hz display. */
const SLOW_FRAME_THRESHOLD_MS = 20;

/** Frame-time figures for a run of shelf frames. The dev stress test and the Edge touch log print them. */
export interface ShelfFrameTimingSummary {
  frames: number;
  median_frame_ms: number;
  p99_frame_ms: number;
  frames_over_20_ms: number;
  median_layout_ms: number;
  median_render_ms: number;
}

/** Returns null for no frames. */
export function summarise_shelf_frame_timings(
  shelf_frame_timings: readonly ShelfFrameTiming[],
): ShelfFrameTimingSummary | null {
  if (shelf_frame_timings.length === 0) {
    return null;
  }
  const frame_durations_ms = shelf_frame_timings.map((shelf_frame_timing) => shelf_frame_timing.frame_duration_ms);
  const sorted_frame_durations_ms = sort_numbers(frame_durations_ms);
  return {
    frames: shelf_frame_timings.length,
    median_frame_ms: median(frame_durations_ms),
    p99_frame_ms: sorted_frame_durations_ms[Math.floor(sorted_frame_durations_ms.length * 0.99)],
    frames_over_20_ms: frame_durations_ms.filter((frame_duration_ms) => frame_duration_ms > SLOW_FRAME_THRESHOLD_MS)
      .length,
    median_layout_ms: median(shelf_frame_timings.map((shelf_frame_timing) => shelf_frame_timing.layout_ms)),
    median_render_ms: median(shelf_frame_timings.map((shelf_frame_timing) => shelf_frame_timing.render_ms)),
  };
}

/** Writes the summary as `name=value` pairs, for one line in the dev terminal. */
export function format_shelf_frame_timing_summary(shelf_frame_timing_summary: ShelfFrameTimingSummary): string {
  return [
    `frames=${shelf_frame_timing_summary.frames}`,
    `median_frame_ms=${shelf_frame_timing_summary.median_frame_ms.toFixed(1)}`,
    `p99_frame_ms=${shelf_frame_timing_summary.p99_frame_ms.toFixed(1)}`,
    `frames_over_20_ms=${shelf_frame_timing_summary.frames_over_20_ms}`,
    `median_layout_ms=${shelf_frame_timing_summary.median_layout_ms.toFixed(2)}`,
    `median_render_ms=${shelf_frame_timing_summary.median_render_ms.toFixed(2)}`,
  ].join(" ");
}

function sort_numbers(values: readonly number[]): number[] {
  return [...values].sort((first, second) => first - second);
}

function median(values: readonly number[]): number {
  return sort_numbers(values)[Math.floor(values.length / 2)];
}
