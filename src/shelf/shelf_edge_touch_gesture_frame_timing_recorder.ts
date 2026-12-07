import { format_shelf_frame_timing_summary, summarise_shelf_frame_timings } from "./shelf_frame_timing_summary";
import type { ShelfFrameTiming } from "./shelf_renderer";

/** A gesture ends when no frame comes for this long after the finger lifts. Momentum frames come every 16 ms. */
const GESTURE_END_IDLE_MS = 250;

/**
 * Collects the shelf frames of one touch gesture on the Edge, from the finger going down
 * until the frames stop after it lifts, and writes them as one report line.
 * The first frame is left out of the figures: its duration covers the still time before the touch.
 */
export class ShelfEdgeTouchGestureFrameTimingRecorder {
  private gesture: {
    frame_timings: ShelfFrameTiming[];
    first_frame_ms: number | null;
    last_frame_ms: number | null;
    touch_up_ms: number | null;
  } | null = null;

  /** Starts a gesture. Returns the report of a gesture that still waited for its frames to stop, or null. */
  start_gesture(): string | null {
    const unfinished_gesture_report = this.gesture ? this.write_report() : null;
    this.gesture = { frame_timings: [], first_frame_ms: null, last_frame_ms: null, touch_up_ms: null };
    return unfinished_gesture_report;
  }

  record_frame(shelf_frame_timing: ShelfFrameTiming, now_ms: number): void {
    if (!this.gesture) {
      return;
    }
    if (this.gesture.first_frame_ms === null) {
      this.gesture.first_frame_ms = now_ms;
    } else {
      this.gesture.frame_timings.push(shelf_frame_timing);
    }
    this.gesture.last_frame_ms = now_ms;
  }

  end_touch(now_ms: number): void {
    if (this.gesture) {
      this.gesture.touch_up_ms = now_ms;
    }
  }

  /** Returns the report once the finger is up and no frame has come for `GESTURE_END_IDLE_MS`, and ends the gesture. */
  take_finished_gesture_report(now_ms: number): string | null {
    if (!this.gesture || this.gesture.touch_up_ms === null) {
      return null;
    }
    const last_activity_ms = Math.max(this.gesture.touch_up_ms, this.gesture.last_frame_ms ?? 0);
    if (now_ms - last_activity_ms < GESTURE_END_IDLE_MS) {
      return null;
    }
    const finished_gesture_report = this.write_report();
    this.gesture = null;
    return finished_gesture_report;
  }

  private write_report(): string {
    const { frame_timings, first_frame_ms, last_frame_ms } = this.gesture!;
    const duration_ms = first_frame_ms !== null && last_frame_ms !== null ? last_frame_ms - first_frame_ms : 0;
    const shelf_frame_timing_summary = summarise_shelf_frame_timings(frame_timings);
    if (!shelf_frame_timing_summary || duration_ms === 0) {
      return `duration_ms=${Math.round(duration_ms)} frames=${frame_timings.length}`;
    }
    const frames_per_second = (frame_timings.length * 1000) / duration_ms;
    return `duration_ms=${Math.round(duration_ms)} fps=${frames_per_second.toFixed(1)} ${format_shelf_frame_timing_summary(shelf_frame_timing_summary)}`;
  }
}
