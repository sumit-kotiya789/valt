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
/** shore: the lock screen; hall: Jalraj's house; room: one of its 3D rooms; away: a 2D list covers the world. */
export type Place = 'shore' | 'hall' | 'room' | 'away';

/** What a 3D room shows of an item: never a password or any other secret field. */
export interface RoomItem {
  id: string;
  title: string;
  /** The list's second line (a username, a file name...). */
  sub: string;
  tags: string[];
  created: number;
}

/** Views that already have a 3D room; the others open the list. */
export const has3DRoom = (p: HallPick) =>
  p.type === 'kind' && (p.id === 'credential' || p.id === 'note');

interface State {
  place: Place;
  tags: string[];
  room: HallPick | null;
  items: RoomItem[];
}
let state: State = { place: 'shore', tags: [], room: null, items: [] };
const subs = new Set<() => void>();
let picker: ((p: HallPick) => void) | null = null;
let opener: ((id: string) => void) | null = null;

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
  /** Main opens an item's detail when it is clicked in a room. */
  onOpen(fn: (id: string) => void) {
    opener = fn;
    return () => {
      if (opener === fn) opener = null;
    };
  },
  open(id: string) {
    opener?.(id);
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
