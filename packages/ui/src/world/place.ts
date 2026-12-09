// What every 3D place (the shore, the hall, the rooms) gives the engine, and what the engine gives it.
import type * as THREE from 'three';
import type { Mood } from '../heera.ts';
import type { HallPick, RoomItem } from './bus.ts';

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
  /** The room being shown and its items. */
  room(): HallPick | null;
  items(): RoomItem[];
  /** An item was clicked in a room: the app opens its detail. */
  open(id: string): void;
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
  /** A finger or mouse dragged by `dx`, `dy` CSS pixels; release ends the drag. */
  drag?(dx: number, dy: number): void;
  /** The mouse wheel, in CSS pixels. */
  wheel?(dy: number): void;
  release?(): void;
  mood?(m: MoodState): void;
  /** A short line shown under the scene, e.g. which item of how many is in front ("3 / 9"). */
  status?(): string | null;
  enter?(): void;
  exit?(): void;
}
