import { uncompressRawPublicKey } from '@turnkey/crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { TurnkeyClientSignature } from '@/types/turnkey';

import { buildOtpLoginBody, generateOtpVerificationKey } from '../emailOtp';

// Browsers all have SubtleCrypto. The DOM these tests run in has it only on newer versions of
// Node (CI runs Node 18), so on the others Node's own implementation stands in for it. It is
// loaded with `require` because an import of 'node:crypto' is resolved to the browser polyfill
// the app is built with, which has no WebCrypto.
beforeAll(() => {
  const { crypto: runtimeCrypto } = globalThis as { crypto?: Partial<Crypto> };

  if (runtimeCrypto?.subtle == null) {
    // eslint-disable-next-line global-require, @typescript-eslint/no-var-requires
    vi.stubGlobal('crypto', require('node:crypto').webcrypto);
  }
});

afterAll(() => {
  vi.unstubAllGlobals();
});

const TOKEN_ID = '5f0d3c1e-9a44-4c53-8f0e-2f6f7f1f2a11';
const EMAIL = 'trader@example.com';
// What the IndexedDB client reports as its public key
const SESSION_PUBLIC_KEY = '03a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

/** A token shaped like the one Turnkey issues for a correct code. Its signature is never read. */
function createVerificationToken(publicKey: string, contact: string = EMAIL) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload = {
    id: TOKEN_ID,
    verification_type: 'OTP_TYPE_EMAIL',
    contact,
    organization_id: 'parent-organization',
    public_key: publicKey,
    exp: Math.floor(Date.now() / 1000) + 300,
  };
  return `${encode({ alg: 'ES256', typ: 'JWT' })}.${encode(payload)}.signature`;
}

async function isSignedBy(publicKey: string, { message, signature }: TurnkeyClientSignature) {
  const key = await crypto.subtle.importKey(
    'raw',
    Uint8Array.from(uncompressRawPublicKey(Buffer.from(publicKey, 'hex'))),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify']
  );
  return crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    Buffer.from(signature, 'hex'),
    new TextEncoder().encode(message)
  );
}

describe('generateOtpVerificationKey', () => {
  it('gives a compressed P-256 public key', async () => {
    const { publicKey } = await generateOtpVerificationKey();

    expect(publicKey).toMatch(/^0[23][0-9a-f]{64}$/);
  });

  it('gives a private key that cannot be read out', async () => {
    const { privateKey } = await generateOtpVerificationKey();

    expect(privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('pkcs8', privateKey)).rejects.toThrow();
  });

  it('gives a new key each time', async () => {
    const first = await generateOtpVerificationKey();
    const second = await generateOtpVerificationKey();

    expect(first.publicKey).not.toEqual(second.publicKey);
  });
});

describe('buildOtpLoginBody', () => {
  it('signs the login for the session key when the account exists', async () => {
    const verificationKey = await generateOtpVerificationKey();
    const verificationToken = createVerificationToken(verificationKey.publicKey);

    const body = await buildOtpLoginBody({
      verificationToken,
      userExists: true,
      email: EMAIL,
      sessionPublicKey: SESSION_PUBLIC_KEY,
      verificationKey,
    });

    expect(body).toEqual({
      verificationToken,
      publicKey: SESSION_PUBLIC_KEY,
      clientSignature: {
        scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256',
        publicKey: verificationKey.publicKey,
        message: expect.any(String),
        signature: expect.stringMatching(/^[0-9a-f]{128}$/),
      },
    });
    // To the letter what getClientSignatureMessageForLogin of @turnkey/core 2.16.0 gives
    expect(body.clientSignature.message).toEqual(
      `{"login":{"publicKey":"${SESSION_PUBLIC_KEY}"},"tokenId":"${TOKEN_ID}","type":"USAGE_TYPE_LOGIN"}`
    );
    expect(await isSignedBy(verificationKey.publicKey, body.clientSignature)).toBe(true);
  });

  it('also signs the creation of the account when there is none', async () => {
    const verificationKey = await generateOtpVerificationKey();
    const verificationToken = createVerificationToken(verificationKey.publicKey);

    const body = await buildOtpLoginBody({
      verificationToken,
      userExists: false,
      email: EMAIL,
      sessionPublicKey: SESSION_PUBLIC_KEY,
      verificationKey,
    });
    const { clientSignature, signupClientSignature } = body;

    expect(JSON.parse(clientSignature.message).type).toEqual('USAGE_TYPE_LOGIN');
    expect(signupClientSignature).toMatchObject({
      scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256',
      publicKey: verificationKey.publicKey,
      signature: expect.stringMatching(/^[0-9a-f]{128}$/),
    });
    // The user the backend creates: this email and no other way to sign in. To the letter what
    // getClientSignatureMessageForSignup of @turnkey/core 2.16.0 gives.
    expect(signupClientSignature!.message).toEqual(
      `{"signupV2":{"apiKeys":[],"authenticators":[],"oauthProviders":[],"email":"${EMAIL}"},"tokenId":"${TOKEN_ID}","type":"USAGE_TYPE_SIGNUP"}`
    );
    expect(await isSignedBy(verificationKey.publicKey, clientSignature)).toBe(true);
    expect(await isSignedBy(verificationKey.publicKey, signupClientSignature!)).toBe(true);
  });

  it('reads a token whose payload has URL-safe characters', async () => {
    const verificationKey = await generateOtpVerificationKey();
    // These characters, where they fall in the payload, are encoded with "-" and "_"
    const email = 'tr~ader??>>@example.com';
    const verificationToken = createVerificationToken(verificationKey.publicKey, email);
    expect(verificationToken.split('.')[1]).toMatch(/[-_]/);

    const body = await buildOtpLoginBody({
      verificationToken,
      userExists: false,
      email,
      sessionPublicKey: SESSION_PUBLIC_KEY,
      verificationKey,
    });

    expect(JSON.parse(body.clientSignature.message).tokenId).toEqual(TOKEN_ID);
    expect(JSON.parse(body.signupClientSignature!.message).signupV2.email).toEqual(email);
  });

  it('does not accept a signature made with another key', async () => {
    const verificationKey = await generateOtpVerificationKey();
    const otherKey = await generateOtpVerificationKey();

    const body = await buildOtpLoginBody({
      verificationToken: createVerificationToken(verificationKey.publicKey),
      userExists: true,
      email: EMAIL,
      sessionPublicKey: SESSION_PUBLIC_KEY,
      verificationKey,
    });

    expect(await isSignedBy(otherKey.publicKey, body.clientSignature)).toBe(false);
  });
});
