import { compressRawPublicKey } from '@turnkey/crypto';
import { jwtDecode } from 'jwt-decode';

import { TurnkeyClientSignature, TurnkeyOtpLoginBody } from '@/types/turnkey';

/**
 * The key an emailed code is verified against. Turnkey ties the token it issues for a correct
 * code to the public key, and accepts that token only alongside a signature from the private key.
 */
export type OtpVerificationKey = {
  // Compressed P-256 point, hex
  publicKey: string;
  // Held by the browser, which signs with it but does not let the page read it
  privateKey: CryptoKey;
};

const toHexString = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

export async function generateOtpVerificationKey(): Promise<OtpVerificationKey> {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const rawPublicKey = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey));

  return { publicKey: toHexString(compressRawPublicKey(rawPublicKey)), privateKey };
}

function getTokenId(verificationToken: string): string {
  const { id } = jwtDecode<{ id?: string }>(verificationToken);

  if (!id) {
    throw new Error('Invalid verification token: missing id');
  }

  return id;
}

// The two messages below are the ones getClientSignatureMessageForLogin and
// getClientSignatureMessageForSignup of @turnkey/core build. They are built here because those
// read the token with atob, which rejects the URL-safe characters a token has when, for one, the
// email address in it contains a "~" or a "?".

function getLoginMessage(verificationToken: string, sessionPublicKey: string): string {
  return JSON.stringify({
    login: { publicKey: sessionPublicKey },
    tokenId: getTokenId(verificationToken),
    type: 'USAGE_TYPE_LOGIN',
  });
}

// The empty lists are part of what is signed: the backend creates the user with exactly these.
function getSignupMessage(verificationToken: string, email: string): string {
  return JSON.stringify({
    signupV2: { apiKeys: [], authenticators: [], oauthProviders: [], email },
    tokenId: getTokenId(verificationToken),
    type: 'USAGE_TYPE_SIGNUP',
  });
}

async function signClientMessage(
  verificationKey: OtpVerificationKey,
  message: string
): Promise<TurnkeyClientSignature> {
  // The browser gives the signature as r and s side by side, 64 bytes, which is the form Turnkey
  // takes here (its `SignatureFormat.Raw`) rather than the DER it takes for request stamps.
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    verificationKey.privateKey,
    new TextEncoder().encode(message)
  );

  return {
    scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256',
    publicKey: verificationKey.publicKey,
    message,
    signature: toHexString(new Uint8Array(signature)),
  };
}

/**
 * Builds the request that turns a verified code into a session, POST /v4/turnkey/otp/login.
 *
 * @param email the address as /otp/verify returned it. The signature that approves creating an
 * account covers it, so it has to be the same text the backend creates the account with.
 * @param sessionPublicKey the key the session is issued to, which is the IndexedDB client's.
 */
export async function buildOtpLoginBody({
  verificationToken,
  userExists,
  email,
  sessionPublicKey,
  verificationKey,
}: {
  verificationToken: string;
  userExists: boolean;
  email: string;
  sessionPublicKey: string;
  verificationKey: OtpVerificationKey;
}): Promise<TurnkeyOtpLoginBody> {
  const clientSignature = await signClientMessage(
    verificationKey,
    getLoginMessage(verificationToken, sessionPublicKey)
  );

  if (userExists) {
    return { verificationToken, publicKey: sessionPublicKey, clientSignature };
  }

  const signupClientSignature = await signClientMessage(
    verificationKey,
    getSignupMessage(verificationToken, email)
  );

  return { verificationToken, publicKey: sessionPublicKey, clientSignature, signupClientSignature };
}
