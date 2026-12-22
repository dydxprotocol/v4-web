import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

import { logBonsaiError, logBonsaiInfo } from '@/bonsai/logs';
import { selectIndexerUrl } from '@/bonsai/socketSelectors';
import { useMutation } from '@tanstack/react-query';
import { encryptOtpCodeToBundle } from '@turnkey/crypto';
import { TurnkeyIndexedDbClient } from '@turnkey/sdk-browser';
import { useTurnkey } from '@turnkey/sdk-react';
import { jwtDecode } from 'jwt-decode';

import { AnalyticsEvents, AnalyticsUserProperties } from '@/constants/analytics';
import { DialogTypes } from '@/constants/dialogs';
import { ConnectorType, WalletType } from '@/constants/wallets';
import {
  GoogleIdTokenPayload,
  LoginMethod,
  SignInBody,
  TurnkeyOtpInitResponse,
  TurnkeyOtpVerifyResponse,
  TurnkeySessionResponse,
} from '@/types/turnkey';

import { useAccounts } from '@/hooks/useAccounts';
import { useStringGetter } from '@/hooks/useStringGetter';

import { appQueryClient } from '@/state/appQueryClient';
import { useAppDispatch, useAppSelector } from '@/state/appTypes';
import { forceOpenDialog } from '@/state/dialogs';
import { setWalletInfo } from '@/state/wallet';
import { getSourceAccount } from '@/state/walletSelectors';

import { identify, track } from '@/lib/analytics/analytics';
import {
  buildOtpLoginBody,
  generateOtpVerificationKey,
  OtpVerificationKey,
} from '@/lib/turnkey/emailOtp';
import { parseTurnkeyError } from '@/lib/turnkey/turnkeyUtils';

import { useTurnkeyWallet } from './TurnkeyWalletProvider';

const TurnkeyAuthContext = createContext<ReturnType<typeof useTurnkeyAuthContext> | undefined>(
  undefined
);

TurnkeyAuthContext.displayName = 'TurnkeyAuth';

type SignInParams =
  | {
      body: string;
      userEmail: string;
      loginMethod: LoginMethod.Email;
    }
  | {
      body: string;
      userEmail?: string;
      loginMethod: LoginMethod.OAuth;
      providerName: 'google' | 'apple';
    }
  | {
      body: string;
      userEmail?: string;
      loginMethod: LoginMethod.Passkey;
    };

// One emailed code and what it takes to redeem it. Kept and replaced as a whole, so that a code
// is only ever checked against the request and the key it was issued for.
type EmailOtpAttempt = {
  // Orders the attempts, so that a slow response cannot replace a newer code
  requestId: number;
  otpId: string;
  otpEncryptionTargetBundle: string;
  verificationKey: OtpVerificationKey;
};

/** POSTs to one of the indexer's Turnkey endpoints and throws the errors it answers with. */
async function postTurnkeyRequest<T>(url: string, body: string): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body,
  }).then((res) => res.json());

  if (response.errors && Array.isArray(response.errors)) {
    const errorMsg = response.errors.map((e: { msg: string }) => e.msg).join(', ');
    throw new Error(`Backend Error: ${errorMsg}`);
  }

  return response;
}

export const TurnkeyAuthProvider = ({ ...props }) => (
  <TurnkeyAuthContext.Provider value={useTurnkeyAuthContext()} {...props} />
);

export const useTurnkeyAuth = () => useContext(TurnkeyAuthContext)!;

const useTurnkeyAuthContext = () => {
  const dispatch = useAppDispatch();
  const stringGetter = useStringGetter();
  const indexerUrl = useAppSelector(selectIndexerUrl);
  const sourceAccount = useAppSelector(getSourceAccount);
  const { indexedDbClient } = useTurnkey();
  const { setWalletFromSignature, selectWallet } = useAccounts();
  const [emailSignInError, setEmailSignInError] = useState<string>();
  const [emailSignInStatus, setEmailSignInStatus] = useState<
    'idle' | 'loading' | 'success' | 'error'
  >('idle');

  const {
    endTurnkeySession,
    setIsNewTurnkeyUser,
    onboardDydx,
    targetPublicKeys,
    getUploadAddressPayload,
  } = useTurnkeyWallet();

  /* ----------------------------- Upload Address ----------------------------- */

  const { mutateAsync: sendUploadAddressRequest, isPending: isUploadingAddress } = useMutation({
    mutationFn: async ({
      payload,
    }: {
      payload: { dydxAddress: string; signature: string };
    }): Promise<{ success: boolean }> => {
      const body = JSON.stringify(payload);

      const response = await fetch(`${indexerUrl}/v4/turnkey/uploadAddress`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body,
      }).then((res) => res.json());

      if (response.errors && Array.isArray(response.errors)) {
        const errorMsg = response.errors.map((e: { msg: string }) => e.msg).join(', ');
        throw new Error(`useTurnkeyAuth: Backend Error: ${errorMsg}`);
      }

      // TODO(turnkey): handle policy returned in response
      return response;
    },
    onError: (error, variables) => {
      track(
        AnalyticsEvents.UploadAddressError({
          dydxAddress: variables.payload.dydxAddress,
          error: error.message,
        })
      );
      logBonsaiError('TurnkeyOnboarding', 'Error posting to upload address', { error });
    },
    onSuccess: () => {
      appQueryClient.invalidateQueries({ queryKey: ['turnkeyWallets'] });
    },
  });

  const uploadAddress = useCallback(
    async ({
      tkClient,
      dydxAddress,
    }: {
      tkClient?: TurnkeyIndexedDbClient;
      dydxAddress: string;
    }) => {
      try {
        logBonsaiInfo('TurnkeyOnboarding', 'Attempting to upload address');

        if (tkClient == null) {
          throw new Error('No tk client provided');
        }

        const payload = await getUploadAddressPayload({ dydxAddress, tkClient });
        await sendUploadAddressRequest({ payload });
      } catch (error) {
        logBonsaiError('TurnkeyOnboarding', 'Error uploading address', { error });
      }
    },
    [getUploadAddressPayload, sendUploadAddressRequest]
  );

  /* ----------------------------- Sign In ----------------------------- */

  const { mutate: sendSignInRequest, status } = useMutation({
    mutationFn: async ({ body, loginMethod, userEmail, ...rest }: SignInParams) => {
      const providerName = 'providerName' in rest ? rest.providerName : undefined;
      setEmailSignInStatus('loading');

      dispatch(
        setWalletInfo({
          connectorType: ConnectorType.Turnkey,
          name: WalletType.Turnkey,
          userEmail,
          providerName,
          loginMethod,
        })
      );

      // An email sign-in gets here with its code already verified, and has only to log in. It
      // was tracked as initiated when the code was sent.
      const isEmailOtpLogin = loginMethod === LoginMethod.Email;

      if (!isEmailOtpLogin) {
        track(
          AnalyticsEvents.TurnkeyLoginInitiated({
            signinMethod: providerName ?? 'email',
          })
        );
      }

      if (loginMethod === LoginMethod.OAuth) {
        dispatch(forceOpenDialog(DialogTypes.EmailSignInStatus({})));
      }

      const endpoint = isEmailOtpLogin ? 'otp/login' : 'signin';
      const response = await postTurnkeyRequest<
        TurnkeySessionResponse & { alreadyExists?: boolean }
      >(`${indexerUrl}/v4/turnkey/${endpoint}`, body);

      if (response.dydxAddress === '') {
        setIsNewTurnkeyUser(true);
        identify(AnalyticsUserProperties.IsNewUser(true));
      } else {
        identify(AnalyticsUserProperties.IsNewUser(false));
      }

      if (loginMethod === LoginMethod.OAuth && response.alreadyExists) {
        throw new Error('User has already registered using this email');
      }

      switch (loginMethod) {
        case LoginMethod.OAuth:
          handleSessionResponse({ response });
          break;
        case LoginMethod.Email:
          // Awaited, so that a failure to onboard is shown as a failed sign-in
          await handleSessionResponse({ response });
          break;
        case LoginMethod.Passkey: // TODO: handle passkey response
        default:
          throw new Error('Current unsupported login method');
      }
    },
    onError: async (error, variables) => {
      selectWallet(undefined);
      setEmailSignInStatus('error');
      const { errorMessage, shouldLog } = parseTurnkeyError(error.message, stringGetter);
      setEmailSignInError(errorMessage);
      await endTurnkeySession();

      if (shouldLog) {
        logBonsaiError('TurnkeyOnboarding', 'Error during sign-in', { error });
      }

      if (variables.loginMethod === LoginMethod.OAuth) {
        const providerName = variables.providerName;
        track(
          AnalyticsEvents.TurnkeyLoginError({
            signinMethod: providerName,
            error: error.message,
          })
        );
      } else if (variables.loginMethod === LoginMethod.Email) {
        track(
          AnalyticsEvents.TurnkeyLoginError({
            signinMethod: 'email',
            error: error.message,
          })
        );
      }
    },
    onSuccess(data, variables) {
      if (variables.loginMethod === LoginMethod.OAuth) {
        const providerName = variables.providerName;
        track(
          AnalyticsEvents.TurnkeyLoginCompleted({
            signinMethod: providerName,
          })
        );
      } else if (variables.loginMethod === LoginMethod.Email) {
        track(
          AnalyticsEvents.TurnkeyLoginCompleted({
            signinMethod: 'email',
          })
        );
      }
    },
  });

  /* ----------------------------- OAuth Sign In ----------------------------- */

  const signInWithOauth = useCallback(
    async ({
      oidcToken,
      providerName,
    }: {
      oidcToken: string;
      providerName: 'google' | 'apple';
    }) => {
      const decoded = jwtDecode<GoogleIdTokenPayload>(oidcToken);
      const { publicKeyCompressed } = targetPublicKeys ?? {};

      if (!publicKeyCompressed) {
        throw new Error('useTurnkeyAuth: No public key found');
      }

      const inputBody: SignInBody = {
        signinMethod: 'social',
        targetPublicKey: publicKeyCompressed,
        provider: providerName,
        oidcToken,
        userEmail: decoded.email,
      };

      sendSignInRequest({
        body: JSON.stringify(inputBody),
        loginMethod: LoginMethod.OAuth,
        providerName,
        userEmail: decoded.email,
      });
    },
    [sendSignInRequest, targetPublicKeys]
  );

  /**
   * Finishes a sign-in from the session the backend returned for it, which is the same whether
   * the user signed in with OAuth or with an emailed code.
   */
  const handleSessionResponse = useCallback(
    async ({ response }: { response: TurnkeySessionResponse }) => {
      const { session, salt, dydxAddress: uploadedDydxAddress } = response;
      if (session == null) {
        throw new Error('useTurnkeyAuth: No session found');
      } else if (salt == null) {
        throw new Error('useTurnkeyAuth: No salt found');
      }

      await indexedDbClient?.loginWithSession(session);
      const derivedDydxAddress = await onboardDydx({
        salt,
        setWalletFromSignature,
        tkClient: indexedDbClient,
      });

      if (uploadedDydxAddress === '' && derivedDydxAddress) {
        try {
          await uploadAddress({ tkClient: indexedDbClient, dydxAddress: derivedDydxAddress });
        } catch (uploadAddressError) {
          if (
            uploadAddressError instanceof Error &&
            !uploadAddressError.message.includes('Dydx address already uploaded')
          ) {
            throw uploadAddressError;
          }
        }
      }

      setEmailSignInStatus('success');
      setEmailSignInError(undefined);
    },
    [onboardDydx, indexedDbClient, setWalletFromSignature, uploadAddress]
  );

  /* ----------------------------- Email Sign In ----------------------------- */

  const emailOtpAttemptRef = useRef<EmailOtpAttempt>();
  const emailOtpRequestCountRef = useRef(0);

  const onEmailOtpError = useCallback(
    (error: Error, logMessage: string) => {
      track(
        AnalyticsEvents.TurnkeyLoginError({
          signinMethod: 'email',
          error: error.message,
        })
      );

      if (parseTurnkeyError(error.message, stringGetter).shouldLog) {
        logBonsaiError('TurnkeyOnboarding', logMessage, { error });
      }
    },
    [stringGetter]
  );

  /**
   * Emails the user a code to sign in with, POST /v4/turnkey/otp/init. Also what Resend does:
   * the new code takes the place of the last one.
   *
   * @param turnstileToken the token of a bot check run for this request (see Turnstile). The
   * indexer accepts a token once, so a resend needs another.
   * @throws if no code was sent. A code sent earlier can then still be entered.
   */
  const sendEmailOtp = useCallback(
    async ({ userEmail, turnstileToken }: { userEmail: string; turnstileToken?: string }) => {
      emailOtpRequestCountRef.current += 1;
      const requestId = emailOtpRequestCountRef.current;

      track(
        AnalyticsEvents.TurnkeyLoginInitiated({
          signinMethod: 'email',
        })
      );

      try {
        const [verificationKey, { otpId, otpEncryptionTargetBundle }] = await Promise.all([
          generateOtpVerificationKey(),
          postTurnkeyRequest<TurnkeyOtpInitResponse>(
            `${indexerUrl}/v4/turnkey/otp/init`,
            JSON.stringify({ userEmail, ...(turnstileToken ? { turnstileToken } : {}) })
          ),
        ]);

        if (!otpId || !otpEncryptionTargetBundle) {
          throw new Error('No email code was issued');
        }

        if (requestId > (emailOtpAttemptRef.current?.requestId ?? 0)) {
          emailOtpAttemptRef.current = {
            requestId,
            otpId,
            otpEncryptionTargetBundle,
            verificationKey,
          };
        }
      } catch (error) {
        onEmailOtpError(error, 'Error sending email code');
        throw error;
      }
    },
    [indexerUrl, onEmailOtpError]
  );

  /**
   * Checks the code the user entered, POST /v4/turnkey/otp/verify, and starts the sign-in if it
   * is the right one. The code goes to the backend encrypted to Turnkey, which alone can read it.
   *
   * Resolves once the code is accepted. The sign-in then carries on by itself, reporting through
   * `emailSignInStatus` and `emailSignInError`.
   *
   * @throws if the code is not accepted, which includes a wrong and an expired code.
   */
  const verifyEmailOtp = useCallback(
    async ({ otpCode }: { otpCode: string }) => {
      const attempt = emailOtpAttemptRef.current;

      try {
        if (attempt == null) {
          throw new Error('No email code to verify');
        }

        const { publicKeyCompressed } = targetPublicKeys ?? {};

        if (!publicKeyCompressed) {
          throw new Error('No public key found');
        }

        const encryptedOtpBundle = await encryptOtpCodeToBundle(
          otpCode,
          attempt.otpEncryptionTargetBundle,
          attempt.verificationKey.publicKey
        );

        const { verificationToken, userExists, email } =
          await postTurnkeyRequest<TurnkeyOtpVerifyResponse>(
            `${indexerUrl}/v4/turnkey/otp/verify`,
            JSON.stringify({ otpId: attempt.otpId, encryptedOtpBundle })
          );

        if (!verificationToken || !email) {
          throw new Error('No verification token provided in response');
        }

        track(AnalyticsEvents.TurnkeyLoginEmailToken({}));

        const body = await buildOtpLoginBody({
          verificationToken,
          userExists: userExists === true,
          email,
          sessionPublicKey: publicKeyCompressed,
          verificationKey: attempt.verificationKey,
        });

        sendSignInRequest({
          body: JSON.stringify(body),
          loginMethod: LoginMethod.Email,
          userEmail: email,
        });
      } catch (error) {
        onEmailOtpError(error, 'Error verifying email code');
        throw error;
      }
    },
    [indexerUrl, onEmailOtpError, sendSignInRequest, targetPublicKeys]
  );

  const resetEmailSignInStatus = useCallback(() => {
    setEmailSignInStatus('idle');
    setEmailSignInError(undefined);
  }, []);

  const needsAddressUpload = useMemo(() => {
    return (
      sourceAccount.walletInfo?.connectorType === ConnectorType.Turnkey &&
      sourceAccount.walletInfo.requiresAddressUpload
    );
  }, [sourceAccount.walletInfo]);

  /* ----------------------------- Return Values----------------------------- */

  return {
    targetPublicKeys,
    emailSignInError,
    emailSignInStatus,
    isLoading: status === 'pending' || emailSignInStatus === 'loading',
    isError: status === 'error' || emailSignInStatus === 'error',
    needsAddressUpload,
    isUploadingAddress,
    signInWithOauth,
    sendEmailOtp,
    verifyEmailOtp,
    resetEmailSignInStatus,
  };
};
