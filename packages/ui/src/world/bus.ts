/**
 * The link between the app and Jalraj's 3D world: which place shows, the vault's tag names (for the
 * creature friends) and what a door in the hall opens. It never holds item contents or secrets.
 */
import type { ItemKind } from '@vault/core';

/** What the hall can open; Main shows it as its list. */
export type HallPick =
  | { type: 'kind'; id: ItemKind }
  | { type: 'favorites' | 'expiring' | 'trash' }
  | { type: 'tag'; id: string };
/** shore: the lock screen; hall: Jalraj's house; away: a 2D panel covers the world, so it draws slowly. */
export type Place = 'shore' | 'hall' | 'away';

interface State {
  place: Place;
  tags: string[];
}
let state: State = { place: 'shore', tags: [] };
const subs = new Set<() => void>();
let picker: ((p: HallPick) => void) | null = null;

export const worldBus = {
  get: () => state,
  on(fn: () => void) {
    subs.add(fn);
    return () => void subs.delete(fn);
  },
  set(p: Partial<State>) {
    state = { ...state, ...p };
    subs.forEach((f) => f());
  },
  /** Main listens for doors while it shows the hall. */
  onPick(fn: (p: HallPick) => void) {
    picker = fn;
    return () => {
      if (picker === fn) picker = null;
    };
  },
  pick(p: HallPick) {
    picker?.(p);
  },
};

let gl: boolean | undefined;
/** Whether this device can draw the 3D world at all (checked once). */
export function hasWebGL() {
  if (gl === undefined) {
    try {
      gl = !!document.createElement('canvas').getContext('webgl2');
    } catch {
      gl = false;
    }
  }
  return gl;
}
