import { describe, expect, it } from 'vitest';
import { importBitwarden, importCsv, parseCsv } from '../src/index.ts';

describe('importers', () => {
  it('parses RFC 4180 CSV', () => {
    expect(parseCsv('a,"b,c","d ""q"""\r\n"multi\nline",x,\n')).toEqual([
      ['a', 'b,c', 'd "q"'],
      ['multi\nline', 'x', ''],
    ]);
  });
  it('KeePassXC CSV', () => {
    const r = importCsv(
      '"Group","Title","Username","Password","URL","Notes","TOTP"\n"Root/Work","Mail","me","pw,1","https://m","n",""\n',
    );
    expect(r[0]).toMatchObject({
      title: 'Mail',
      folder: ['Work'],
      data: { username: 'me', password: 'pw,1', url: 'https://m' },
    });
  });
  it('KeePass 2 CSV headers', () => {
    const r = importCsv(
      '"Account","Login Name","Password","Web Site","Comments"\n"Bank","u","p","https://b","c"\n',
    );
    expect(r[0]).toMatchObject({
      title: 'Bank',
      data: { username: 'u', password: 'p', notes: 'c' },
    });
  });
  it('Bitwarden JSON logins + notes, rejects encrypted', () => {
    const j = {
      folders: [{ id: 'f', name: 'Dev' }],
      items: [
        {
          type: 1,
          name: 'GH',
          folderId: 'f',
          favorite: true,
          login: {
            username: 'u',
            password: 'p',
            totp: 'JBSWY3DPEHPK3PXP',
            uris: [{ uri: 'https://github.com' }],
          },
          fields: [{ name: 'pin', value: '1', type: 1 }],
        },
        { type: 2, name: 'Note', notes: 'hello' },
        { type: 3, name: 'Card' },
      ],
    };
    const r = importBitwarden(JSON.stringify(j));
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({
      title: 'GH',
      folder: ['Dev'],
      favorite: true,
      data: { totp: 'JBSWY3DPEHPK3PXP', fields: [{ hidden: true }] },
    });
    expect(r[1]!.data).toEqual({ kind: 'note', markdown: 'hello' });
    expect(() => importBitwarden('{"encrypted":true}')).toThrow();
  });
});
