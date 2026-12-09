// Which 3D room a view opens. Views without one yet are never sent here (see has3DRoom in bus.ts).
import type { HallPick } from '../bus.ts';
import type { Ctx, PlaceView } from '../place.ts';
import { createKeyCave } from './keys.ts';
import { createBottleLagoon } from './notes.ts';

export function createRoom(ctx: Ctx, pick: HallPick): PlaceView {
  if (pick.type === 'kind' && pick.id === 'note') return createBottleLagoon(ctx);
  return createKeyCave(ctx);
}
