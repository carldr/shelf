import { describe, expect, it } from "vitest";
import { ShelfEdgeTouchGestureFrameTimingRecorder } from "./shelf_edge_touch_gesture_frame_timing_recorder";
import type { ShelfFrameTiming } from "./shelf_renderer";

function frame(frame_duration_ms: number): ShelfFrameTiming {
  return { frame_duration_ms, layout_ms: 1, render_ms: 2 };
}

/** Records one frame every 16 ms from `start_ms`, `frame_count` times. */
function record_frames(
  recorder: ShelfEdgeTouchGestureFrameTimingRecorder,
  start_ms: number,
  frame_count: number,
): number {
  for (let frame_index = 0; frame_index < frame_count; frame_index++) {
    recorder.record_frame(frame(16), start_ms + frame_index * 16);
  }
  return start_ms + (frame_count - 1) * 16;
}

describe("ShelfEdgeTouchGestureFrameTimingRecorder", () => {
  it("gesture_report_comes_once_frames_stop_after_the_finger_lifts", () => {
    const recorder = new ShelfEdgeTouchGestureFrameTimingRecorder();
    recorder.start_gesture();
    const last_frame_ms = record_frames(recorder, 10, 61);
    recorder.end_touch(last_frame_ms);
    expect(recorder.take_finished_gesture_report(last_frame_ms + 249)).toBeNull();
    expect(recorder.take_finished_gesture_report(last_frame_ms + 250)).toBe(
      "duration_ms=960 fps=62.5 frames=60 median_frame_ms=16.0 p99_frame_ms=16.0 frames_over_20_ms=0 median_layout_ms=1.00 median_render_ms=2.00",
    );
    expect(recorder.take_finished_gesture_report(last_frame_ms + 1000)).toBeNull();
  });

  it("no_report_while_the_finger_is_down", () => {
    const recorder = new ShelfEdgeTouchGestureFrameTimingRecorder();
    recorder.start_gesture();
    record_frames(recorder, 10, 5);
    expect(recorder.take_finished_gesture_report(5_000)).toBeNull();
  });

  it("frames_after_the_finger_lifts_belong_to_the_gesture", () => {
    const recorder = new ShelfEdgeTouchGestureFrameTimingRecorder();
    recorder.start_gesture();
    record_frames(recorder, 10, 11);
    recorder.end_touch(170);
    const last_momentum_frame_ms = record_frames(recorder, 186, 10);
    expect(recorder.take_finished_gesture_report(last_momentum_frame_ms + 100)).toBeNull();
    expect(recorder.take_finished_gesture_report(last_momentum_frame_ms + 250)).toContain("frames=20");
  });

  it("frames_outside_a_gesture_are_not_recorded", () => {
    const recorder = new ShelfEdgeTouchGestureFrameTimingRecorder();
    record_frames(recorder, 0, 10);
    recorder.start_gesture();
    recorder.end_touch(200);
    expect(recorder.take_finished_gesture_report(1_000)).toBe("duration_ms=0 frames=0");
  });

  it("new_touch_while_a_gesture_waits_returns_that_gesture_and_starts_another", () => {
    const recorder = new ShelfEdgeTouchGestureFrameTimingRecorder();
    recorder.start_gesture();
    const last_frame_ms = record_frames(recorder, 10, 4);
    recorder.end_touch(last_frame_ms);
    expect(recorder.start_gesture()).toContain("frames=3");
    expect(recorder.take_finished_gesture_report(last_frame_ms + 1_000)).toBeNull();
  });
});
