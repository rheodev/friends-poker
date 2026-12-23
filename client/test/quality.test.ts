import { expect, test } from 'vitest';
import { quality, sampleFrame } from '../assets/scripts/widgets/quality';

const run = (seconds: number, dt: number) => {
  let dropped = false;
  for (let t = 0; t < seconds; t += dt) dropped = sampleFrame(dt) || dropped;
  return dropped;
};

test('effects drop only after sustained slow frames', () => {
  expect(run(10, 1 / 60)).toBe(false);
  expect(run(2, 1 / 25)).toBe(false);
  expect(run(6, 1 / 60)).toBe(false);
  expect(sampleFrame(30)).toBe(false);
  expect(quality.low).toBe(false);
  expect(run(9, 1 / 25)).toBe(true);
  expect(quality.low).toBe(true);
  expect(run(9, 1 / 25)).toBe(false);
});
