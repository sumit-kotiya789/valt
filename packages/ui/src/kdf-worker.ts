/// <reference lib="webworker" />
import sodium from 'libsodium-wrappers-sumo';
import { lockdownNetwork } from './hardening.ts';

// Workers do not inherit the page's <meta> CSP: deny network APIs here too.
lockdownNetwork();

interface Req {
  id: number;
  password: Uint8Array;
  salt: Uint8Array;
  opslimit: number;
  memlimit: number;
}

self.onmessage = async (e: MessageEvent<Req>) => {
  const { id, password, salt, opslimit, memlimit } = e.data;
  try {
    await sodium.ready;
    const key = sodium.crypto_pwhash(
      32,
      password,
      salt,
      opslimit,
      memlimit,
      sodium.crypto_pwhash_ALG_ARGON2ID13,
    );
    sodium.memzero(password);
    (self as unknown as Worker).postMessage({ id, key }, [key.buffer]);
  } catch {
    sodium.memzero(password);
    (self as unknown as Worker).postMessage({ id, error: 'kdf failed' });
  }
};
