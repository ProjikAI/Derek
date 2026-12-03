import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Cipher } from "../store.js";

/**
 * AES-256-GCM for transcript, map and brief at rest.
 * In the fork the 32-byte key is generated once and sealed with Electron's safeStorage,
 * which on macOS is backed by the Keychain.
 */
export class AesGcmCipher implements Cipher {
  private readonly key: Buffer;

  constructor(key: Uint8Array | string) {
    const k = typeof key === "string" ? Buffer.from(key, "base64") : Buffer.from(key);
    if (k.length !== 32) throw new Error("AesGcmCipher needs a 32-byte key");
    this.key = k;
  }

  static generateKey(): string {
    return randomBytes(32).toString("base64");
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return `v1:${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64")}`;
  }

  decrypt(sealed: string): string {
    if (!sealed.startsWith("v1:")) throw new Error("Unknown ciphertext format");
    const raw = Buffer.from(sealed.slice(3), "base64");
    const d = createDecipheriv("aes-256-gcm", this.key, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  }
}

/** No-op cipher, for tests and replay output you want readable. */
export const plainCipher: Cipher = { encrypt: (s) => s, decrypt: (s) => s };
