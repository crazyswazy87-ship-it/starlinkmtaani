
/** Web-Crypto helpers (available in Node 22 and browsers). No external dependencies. */

const enc = new TextEncoder();
const subtle = globalThis.crypto.subtle;

export const toB64Url = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let result = "";

  for (const byte of bytes) {
    result += String.fromCharCode(byte);
  }

  return btoa(result)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};

export const fromB64Url = (value: string): Uint8Array => {
  const padded =
    value.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (value.length % 4)) % 4);

  const binary = atob(padded);
  const output = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    output[i] = binary.charCodeAt(i);
  }

  return output;
};

export const constantTimeEqual = (
  a: Uint8Array,
  b: Uint8Array
): boolean => {
  if (a.length !== b.length) return false;

  let difference = 0;

  for (let i = 0; i < a.length; i++) {
    difference |= (a[i] as number) ^ (b[i] as number);
  }

  return difference === 0;
};

export async function hmac(
  secret: string,
  data: string
): Promise<Uint8Array> {
  const key = await subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  return new Uint8Array(
    await subtle.sign("HMAC", key, enc.encode(data))
  );
}

export const randomBytes = (length: number): Uint8Array => {
  if (!Number.isInteger(length) || length < 1 || length > 65536) {
    throw new Error("Invalid random byte length.");
  }

  return globalThis.crypto.getRandomValues(
    new Uint8Array(length)
  );
};

/** Uniform six-digit code using rejection sampling. */
export function randomCode(digits = 6): string {
  if (!Number.isInteger(digits) || digits < 1 || digits > 20) {
    throw new Error("Invalid OTP length.");
  }

  let output = "";

  while (output.length < digits) {
    const byte = randomBytes(1)[0] as number;

    if (byte < 250) {
      output += String(byte % 10);
    }
  }

  return output;
}

const PBKDF2_ITER = 150_000;

async function pbkdf2(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const key = await subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  // Create an ArrayBuffer-backed salt for TypeScript's BufferSource type.
  const saltBuffer = new Uint8Array(salt).buffer as ArrayBuffer;

  const derived = await subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: saltBuffer,
      iterations,
    },
    key,
    256
  );

  return new Uint8Array(derived);
}

export async function hashPassword(
  password: string,
  iterations = PBKDF2_ITER
): Promise<string> {
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error("Invalid PBKDF2 iteration count.");
  }

  const salt = randomBytes(16);
  const hash = await pbkdf2(password, salt, iterations);

  return `pbkdf2$${iterations}$${toB64Url(salt)}$${toB64Url(hash)}`;
}

export async function verifyPassword(
  password: string,
  stored: string | null
): Promise<boolean> {
  // Perform PBKDF2 even for unknown users.
  const fallback =
    "pbkdf2$1000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

  const parts = (stored ?? fallback).split("$");

  const iterations = Number(parts[1]);
  const salt = fromB64Url(parts[2] ?? "");
  const expected = fromB64Url(parts[3] ?? "");

  const validFormat =
    parts.length === 4 &&
    parts[0] === "pbkdf2" &&
    Number.isInteger(iterations) &&
    iterations >= 1 &&
    salt.length === 16 &&
    expected.length === 32;

  const hash = await pbkdf2(
    password,
    validFormat ? salt : new Uint8Array(16),
    validFormat ? iterations : 1000
  );

  return (
    stored !== null &&
    validFormat &&
    constantTimeEqual(hash, expected)
  );
}
