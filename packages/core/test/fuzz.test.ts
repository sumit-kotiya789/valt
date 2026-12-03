import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  collect,
  getSodium,
  isVaultError,
  memorySource,
  readStructure,
  searchItems,
  Vault,
} from '../src/index.ts';
import { newVault, pattern, PW } from './helpers.ts';

let good: Uint8Array;
let fileId: string;
beforeAll(async () => {
  await getSodium();
  const { vault } = await newVault();
  fileId = (await vault.addFile({ name: 'f', data: pattern(5000) })).id;
  vault.addItem({ title: 'n', data: { kind: 'note', markdown: 'hello' } });
  good = await vault.toBytes();
});

/** Opening + reading either succeeds with the original content or throws a VaultError. */
async function outcome(bytes: Uint8Array): Promise<'ok' | 'rejected'> {
  try {
    const v = await Vault.open(memorySource(bytes), { password: PW });
    const content = await collect(v.readFile(fileId));
    expect(content).toEqual(pattern(5000));
    expect(searchItems(v.index).length).toBe(2);
    return 'ok';
  } catch (e) {
    if (!isVaultError(e)) throw e;
    return 'rejected';
  }
}

describe('format parser fuzzing', () => {
  it('random byte mutations never yield garbage or non-VaultErrors', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.nat(), fc.integer({ min: 1, max: 255 })), {
          minLength: 1,
          maxLength: 4,
        }),
        async (muts) => {
          const b = good.slice();
          for (const [pos, x] of muts) b[pos % b.length]! ^= x;
          expect(await outcome(b)).toBe('rejected');
        },
      ),
      { numRuns: 150 },
    );
  });

  it('random truncation / extension is rejected', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: -good.length, max: 64 }), async (delta) => {
        fc.pre(delta !== 0);
        const b =
          delta < 0 ? good.slice(0, good.length + delta) : new Uint8Array(good.length + delta);
        if (delta > 0) b.set(good);
        expect(await outcome(b)).toBe('rejected');
      }),
      { numRuns: 100 },
    );
  });

  it('arbitrary bytes only ever produce VaultErrors from the structure parser', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 2000 }), fc.boolean(), async (arr, magic) => {
        if (magic && arr.length >= 4) arr.set([0x56, 0x4c, 0x54, 0x31]);
        try {
          await readStructure(memorySource(arr));
        } catch (e) {
          expect(isVaultError(e)).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });
});
