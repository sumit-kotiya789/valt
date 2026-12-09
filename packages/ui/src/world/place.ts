// What every 3D place (the shore, the hall, the rooms) gives the engine, and what the engine gives it.
import type * as THREE from 'three';
import type { Mood } from '../heera.ts';
import type { HallPick } from './bus.ts';

export interface Ctx {
  /** Mouse or finger position, -1..1 on both axes, for a little parallax. */
  pointer: THREE.Vector2;
  /** Seconds since the person last touched anything. */
  idleFor(): number;
  setCursor(c: string): void;
  /** Jalraj speaks (shown as his speech bubble). */
  say(text: string, ms?: number): void;
  pick(p: HallPick): void;
  /** The vault's tag names, most used first. */
  tags(): string[];
  reduceMotion(): boolean;
}

/** The app's mood bus as the shore reads it. */
export interface MoodState {
  base: Mood;
  flash: Mood | null;
  typed: number;
}

export interface PlaceView {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  update(dt: number, t: number): void;
  /** Where Jalraj's speech bubble points, in normalized device coordinates; false hides it. */
  bubble(out: THREE.Vector3): boolean;
  pointer?(ndc: THREE.Vector2): void;
  click?(ndc: THREE.Vector2): void;
  /** A finger or mouse dragged sideways by `dx` CSS pixels; release ends the drag. */
  drag?(dx: number): void;
  release?(): void;
  mood?(m: MoodState): void;
  enter?(): void;
  exit?(): void;
}
