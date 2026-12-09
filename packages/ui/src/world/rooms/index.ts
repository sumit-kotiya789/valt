// Which 3D room a view opens. Views without one yet are never sent here (see has3DRoom in bus.ts).
import type { HallPick } from '../bus.ts';
import type { Ctx, PlaceView } from '../place.ts';
import { createKeyCave } from './keys.ts';

export function createRoom(ctx: Ctx, _pick: HallPick): PlaceView {
  // ponytail: one room so far (logins); switch on _pick as the other rooms arrive
  return createKeyCave(ctx);
}
