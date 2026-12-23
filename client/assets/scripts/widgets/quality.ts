const { deviceMemory } = navigator as { deviceMemory?: number };

/** Safari hides deviceMemory and reports two cores everywhere, so cores alone prove nothing. */
export const quality = {
  low: deviceMemory !== undefined && (deviceMemory <= 2 || (deviceMemory <= 4 && navigator.hardwareConcurrency <= 4)),
};

const WINDOW = 3;
const SLOW_FRAME = 0.028;
let elapsed = 0;
let frames = 0;
let slow = 0;
let slowWindows = 0;

/** Feeds one frame time in seconds; true when the device just turned out to be too slow. */
export function sampleFrame(dt: number): boolean {
  // Long gaps are page switches or loading, not rendering speed.
  if (quality.low || dt > 0.5) return false;
  elapsed += dt;
  frames++;
  if (dt > SLOW_FRAME) slow++;
  if (elapsed < WINDOW) return false;
  slowWindows = slow / frames > 0.25 ? slowWindows + 1 : 0;
  elapsed = frames = slow = 0;
  quality.low = slowWindows >= 2;
  return quality.low;
}
