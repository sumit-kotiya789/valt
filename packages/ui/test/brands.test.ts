import { describe, expect, it } from 'vitest';
import type { CredentialData, ItemData } from '@vault/core';
import { brandOf } from '../src/brands.tsx';

const login = (p: Partial<CredentialData>): ItemData => ({
  kind: 'credential',
  username: '',
  password: '',
  url: '',
  notes: '',
  totp: '',
  fields: [],
  ...p,
});
const wallet = (network: string): ItemData => ({
  kind: 'wallet',
  network,
  address: '',
  seed: '',
  privateKey: '',
  notes: '',
});
const name = (title: string, d: ItemData) => brandOf(title, d)?.title ?? null;

describe('brandOf', () => {
  it('matches the URL host, subdomains included, specific before generic', () => {
    expect(name('x', login({ url: 'https://www.instagram.com/' }))).toBe('Instagram');
    expect(name('x', login({ url: 'mail.google.com' }))).toBe('Gmail');
    expect(name('x', login({ url: 'https://accounts.google.com' }))).toBe('Google');
    expect(name('x', login({ url: 'discord.gg/abc' }))).toBe('Discord');
    expect(name('x', login({ url: 'https://twitter.com' }))).toBe('X');
    expect(name('x', login({ url: 'https://notinstagram.com' }))).toBeNull();
  });

  it('then title words, then the email domain', () => {
    expect(name('WhatsApp Business', login({}))).toBe('WhatsApp');
    expect(name('GitHub work', login({ username: 'me@gmail.com' }))).toBe('GitHub');
    expect(name('Email Login', login({ username: 'me@gmail.com' }))).toBe('Gmail');
    expect(name('LinkedIn', login({}))).toBe('LinkedIn'); // letter badge
    expect(name('My bank', login({ username: 'someone' }))).toBeNull();
    expect(name('Instagrammer', login({}))).toBeNull(); // whole words only
  });

  it('wallets: title first, then network; other kinds never', () => {
    expect(name('MetaMask main', wallet('Ethereum'))).toBe('MetaMask');
    expect(name('Cold storage', wallet('Bitcoin'))).toBe('Bitcoin');
    expect(name('Savings', wallet('ETH'))).toBe('Ethereum');
    expect(name('Instagram', { kind: 'note', markdown: '' })).toBeNull();
  });
});
