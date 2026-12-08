import { beforeAll, describe, expect, it } from 'vitest';
import {
  applySync,
  getSodium,
  memorySource,
  planSync,
  type CredentialData,
  type Vault,
} from '../src/index.ts';
import { newVault, read, reopen, text } from './helpers.ts';

beforeAll(getSodium);

const login = (password: string): CredentialData => ({
  kind: 'credential',
  username: 'me',
  password,
  url: '',
  notes: '',
  totp: '',
  fields: [],
});
const note = (markdown: string) => ({ kind: 'note' as const, markdown });
/** What a device holds, compared across copies: everything but timestamps and history. */
const content = (v: Vault) =>
  Object.values(v.index.items)
    .map((i) => ({
      id: i.id,
      title: i.title,
      data: i.data.kind === 'file' ? { ...i.data, blobId: '' } : i.data,
      tags: i.tags,
      favorite: i.favorite,
      trashed: i.deletedAt !== undefined,
      folder: v.folderPath(i.folderId).map((f) => f.name),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
const syncFrom = async (dst: Vault, src: Vault, choose: Parameters<typeof applySync>[3] = {}) => {
  const other = await dst.openCopy(memorySource(await src.toBytes()));
  const plan = planSync(dst, other);
  const report = await applySync(dst, other, plan, choose);
  await other.close();
  return { plan, report };
};

describe('sync of two copies of one vault', () => {
  it('fast-forwards one-sided edits, asks only for two-sided ones, settles in one round trip', async () => {
    // PC creates the vault, the phone gets a copy of the file
    const { vault: pc } = await newVault();
    const work = pc.createFolder('Work');
    const mail = pc.addItem({ title: 'Mail', data: login('old-mail-pw') });
    const ideas = pc.addItem({ title: 'Ideas', data: note('v1') });
    const both = pc.addItem({ title: 'Shared', data: note('base') });
    const old = pc.addItem({ title: 'Old', data: note('bye'), folderId: work.id });
    const doc = await pc.addFile({ name: 'a.txt', data: text('file v1') });
    const phone = await reopen(await pc.toBytes());

    // PC: new item, edits Ideas and Shared
    const pcOnly = pc.addItem({ title: 'PC only', data: note('from pc') });
    pc.updateItem(ideas.id, { data: note('v2 on pc') });
    pc.updateItem(both.id, { data: note('pc edit') });
    // phone: new item, edits Mail and Shared, favourites Ideas, trashes Old, replaces the file
    const phoneOnly = phone.addItem({ title: 'Phone only', data: note('from phone') });
    phone.updateItem(mail.id, { data: login('new-mail-pw') });
    phone.updateItem(both.id, { data: note('phone edit') });
    phone.updateItem(old.id, { tags: ['x'] });
    phone.trashItem(old.id);
    await phone.replaceFile(doc.id, { data: text('file v2') });

    // phone's file comes to the PC
    const { plan, report } = await syncFrom(pc, phone, { [both.id]: 'mine' });
    expect(plan.add.map((i) => i.id)).toEqual([phoneOnly.id]);
    expect(plan.update.map((i) => i.id).sort()).toEqual([mail.id, doc.id].sort());
    expect(plan.meta.map((i) => i.id)).toEqual([old.id]);
    expect(plan.conflicts.map((c) => c.mine.id)).toEqual([both.id]);
    expect(report).toMatchObject({ added: 1, updated: 3, conflicts: 1 });
    expect((pc.index.items[mail.id]!.data as CredentialData).password).toBe('new-mail-pw');
    expect(pc.index.items[ideas.id]!.data).toEqual(note('v2 on pc')); // PC's own edit kept
    expect(pc.index.items[both.id]!.data).toEqual(note('pc edit'));
    expect(pc.index.items[both.id]!.history[0]).toMatchObject({ data: note('phone edit') });
    expect(pc.index.items[old.id]!.deletedAt).toBeDefined();
    expect(new TextDecoder().decode(await read(pc, doc.id))).toBe('file v2');
    expect(pc.index.items[pcOnly.id]).toBeDefined();

    // the PC's file goes back to the phone: no questions, both copies hold the same
    const back = await syncFrom(phone, pc);
    expect(back.plan.conflicts).toEqual([]);
    expect(content(phone)).toEqual(content(pc));
    // and another round finds nothing to do, either way
    const again = planSync(pc, await pc.openCopy(memorySource(await phone.toBytes())));
    expect(again).toEqual({ add: [], update: [], meta: [], conflicts: [] });
  });

  it("'theirs' takes the other version (mine stays in history); 'both' adds a copy", async () => {
    const { vault: a } = await newVault();
    const x = a.addItem({ title: 'X', data: note('base') });
    const y = a.addItem({ title: 'Y', data: note('base') });
    const b = await reopen(await a.toBytes());
    a.updateItem(x.id, { data: note('a') });
    a.updateItem(y.id, { data: note('a') });
    b.updateItem(x.id, { data: note('b') });
    b.updateItem(y.id, { data: note('b') });
    await syncFrom(a, b, { [x.id]: 'theirs', [y.id]: 'both' });
    expect(a.index.items[x.id]!.data).toEqual(note('b'));
    expect(a.index.items[x.id]!.history[0]!.data).toEqual(note('a'));
    expect(a.index.items[y.id]!.data).toEqual(note('a'));
    const copies = Object.values(a.index.items).filter((i) => i.title === 'Y (other copy)');
    expect(copies.map((i) => i.data)).toEqual([note('b')]);
    // back on b: no conflicts, same content
    expect((await syncFrom(b, a)).plan.conflicts).toEqual([]);
    expect(content(b)).toEqual(content(a));
  });

  it('openCopy refuses a different vault and a locked one', async () => {
    const { vault: a } = await newVault();
    const { vault: other } = await newVault('Other');
    await expect(a.openCopy(memorySource(await other.toBytes()))).rejects.toMatchObject({
      code: 'INVALID',
    });
    const bytes = await a.toBytes();
    await a.lock();
    await expect(a.openCopy(memorySource(bytes))).rejects.toMatchObject({ code: 'LOCKED' });
  });
});
