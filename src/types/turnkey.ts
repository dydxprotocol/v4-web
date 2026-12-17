import type { TurnkeyApiTypes } from '@turnkey/http';

export type TurnkeyWalletAccount =
  TurnkeyApiTypes['v1GetWalletAccountsResponse']['accounts'][number];

export type TurnkeyWallet = TurnkeyApiTypes['v1GetWalletsResponse']['wallets'][number] & {
  accounts: TurnkeyWalletAccount[];
};

export type UserSession = {
  id: string;
  name: string;
  email: string;
  organization: {
    organizationId: string;
    organizationName: string;
  };
};

export enum LoginMethod {
  Passkey = 'PASSKEY',
  Email = 'EMAIL',
  OAuth = 'OAUTH',
}

export enum HashFunction {
  NoOp = 'HASH_FUNCTION_NO_OP',
  SHA256 = 'HASH_FUNCTION_SHA256',
  KECCAK256 = 'HASH_FUNCTION_KECCAK256',
  NotApplicable = 'HASH_FUNCTION_NOT_APPLICABLE',
}

export enum PayloadEncoding {
  Hexadecimal = 'PAYLOAD_ENCODING_HEXADECIMAL',
  TextUTF8 = 'PAYLOAD_ENCODING_TEXT_UTF8',
}

export enum AddressFormat {
  Ethereum = 'ADDRESS_FORMAT_ETHEREUM',
  Solana = 'ADDRESS_FORMAT_SOLANA',
}

export type SignRawPayloadResult = TurnkeyApiTypes['v1SignRawPayloadResult'];

export type GoogleIdTokenPayload = {
  email?: string;
  email_verified?: boolean;
};

export type SignInBody = {
  signinMethod: 'social' | 'passkey';
  targetPublicKey: string;
  provider: 'google' | 'apple';
  oidcToken: string;
  userEmail?: string;
};

// What a completed sign-in returns, whether by OAuth or by email code
export type TurnkeySessionResponse = {
  session?: string;
  salt?: string;
  dydxAddress?: string;
};

export type TurnkeyOtpInitResponse = {
  otpId?: string;
  otpEncryptionTargetBundle?: string;
};

export type TurnkeyOtpVerifyResponse = {
  verificationToken?: string;
  userExists?: boolean;
  // The address the code was sent to, as the backend stores it
  email?: string;
};

export type TurnkeyClientSignature = {
  scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256';
  publicKey: string;
  message: string;
  signature: string;
};

export type TurnkeyOtpLoginBody = {
  verificationToken: string;
  // The key the session is issued to
  publicKey: string;
  clientSignature: TurnkeyClientSignature;
  // Needed only when the email has no account yet, to approve creating one
  signupClientSignature?: TurnkeyClientSignature;
};
