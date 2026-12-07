import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";

// No 0/O/1/I so a code read out over the phone is not misheard.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ACCESS_CODE_LENGTH = 8;

export function newAccessCode(length = ACCESS_CODE_LENGTH) {
  return Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
}

export function normalizeAccessCode(raw: string) {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function hashAccessCode(code: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(normalizeAccessCode(code), salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyAccessCode(code: string, stored: string) {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(normalizeAccessCode(code), salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Changes whenever the link's code is added, changed or removed, so earlier verifications stop working. */
export function accessCodeFingerprint(stored: string | null | undefined) {
  return stored ? createHash("sha256").update(stored).digest("hex").slice(0, 12) : "-";
}
