import { describe, expect, it } from 'vitest';
import { step, wrapDeg, type Body, type World } from '../src/heera.ts';

const world = (p: Partial<World> = {}): World => ({
  w: 800,
  h: 600,
  target: null,
  home: null,
  gravity: { x: 0, y: 0 },
  speed: 60,
  ...p,
});
const body = (p: Partial<Body> = {}): Body => ({
  x: 400,
  y: 300,
  vx: 0,
  vy: 0,
  dir: 0,
  spin: 0,
  rot: 0,
  ...p,
});
/** Small deterministic PRNG so runs repeat. */
const rng =
  (seed = 1) =>
  () =>
    ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const run = (b: Body, w: World, secs: number, r = rng()) => {
  for (let i = 0; i < secs * 60; i++) b = step(b, 1 / 60, w, r);
  return b;
};

describe('heera physics', () => {
  it('roams for minutes without leaving the screen', () => {
    let b = body();
    const r = rng(7);
    for (let i = 0; i < 60 * 60 * 5; i++) {
      b = step(b, 1 / 60, world(), r);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x).toBeLessThanOrEqual(800);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeLessThanOrEqual(600);
    }
  });

  it('swims to a target and stops there', () => {
    const b = run(body({ x: 50, y: 50 }), world({ target: { x: 600, y: 400 } }), 6);
    expect(Math.hypot(b.x - 600, b.y - 400)).toBeLessThan(5);
    expect(Math.hypot(b.vx, b.vy)).toBeLessThan(5);
  });

  it('a kick glides out in water instead of lasting forever', () => {
    const b = run(body({ vx: 900 }), world({ speed: 0, w: 1e6 }), 3);
    expect(Math.abs(b.vx)).toBeLessThan(30);
  });

  it('settles upright after a spin', () => {
    const b = run(body({ spin: 900 }), world(), 5);
    expect(Math.abs(wrapDeg(b.rot))).toBeLessThan(1);
  });

  it('leans toward home while roaming', () => {
    const home = { x: 500, y: 100, w: 250, h: 400 };
    let inside = 0;
    let b = body({ x: 100, y: 300 });
    const r = rng(3);
    for (let i = 0; i < 60 * 120; i++) {
      b = step(b, 1 / 60, world({ home }), r);
      if (b.x >= home.x && b.x <= home.x + home.w) inside++;
    }
    // home covers under a third of the width, he spends well over half his time there
    expect(inside / (60 * 120)).toBeGreaterThan(0.5);
  });
});
