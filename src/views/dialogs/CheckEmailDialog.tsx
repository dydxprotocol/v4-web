import { useCallback, useEffect, useRef, useState } from 'react';

import styled from 'styled-components';

import { AnalyticsEvents } from '@/constants/analytics';
import { ButtonAction, ButtonShape, ButtonSize, ButtonType } from '@/constants/buttons';
import { DialogTypes } from '@/constants/dialogs';
import { STRING_KEYS } from '@/constants/localization';
import { TURNKEY_EMAIL_OTP_LENGTH } from '@/constants/turnkey';

import { useStringGetter } from '@/hooks/useStringGetter';
import { useTurnkeyAuth } from '@/providers/TurnkeyAuthProvider';

import { Button } from '@/components/Button';
import { Dialog } from '@/components/Dialog';
import { Icon, IconName } from '@/components/Icon';
import { TimeoutButton } from '@/components/TimeoutButton';
import { Turnstile, TurnstileHandle } from '@/components/Turnstile';

import { useAppDispatch } from '@/state/appTypes';
import { forceOpenDialog } from '@/state/dialogs';

import { track } from '@/lib/analytics/analytics';
import { parseTurnkeyError } from '@/lib/turnkey/turnkeyUtils';

export const CheckEmailDialog = ({
  userEmail,
  onClose,
  setIsOpen,
}: {
  userEmail: string;
  onClose?: () => void;
  setIsOpen: (isOpen: boolean) => void;
}) => {
  const dispatch = useAppDispatch();
  const stringGetter = useStringGetter();
  const { sendEmailOtp, verifyEmailOtp } = useTurnkeyAuth();

  const modifiedSetIsOpen = useCallback(
    (isOpen: boolean) => {
      setIsOpen(isOpen);

      if (!isOpen) {
        onClose?.();
      }
    },
    [onClose, setIsOpen]
  );

  const [otpCode, setOtpCode] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState<string>();
  const [resendCounter, setResendCounter] = useState(0);
  const [isCodeResent, setIsCodeResent] = useState(false);

  const isMountedRef = useRef(true);
  const turnstileRef = useRef<TurnstileHandle>(null);

  useEffect(() => {
    isMountedRef.current = true;

    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const onChangeOtpCode = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setOtpCode(e.target.value.replace(/\D/g, '').slice(0, TURNKEY_EMAIL_OTP_LENGTH));
    setError(undefined);
  }, []);

  const onSubmit = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();

      if (otpCode.length !== TURNKEY_EMAIL_OTP_LENGTH || isVerifying) {
        return;
      }

      setIsVerifying(true);
      setError(undefined);

      try {
        await verifyEmailOtp({ otpCode });
      } catch (err) {
        setError(parseTurnkeyError(err.message, stringGetter).errorMessage);
        setIsVerifying(false);
        return;
      }

      // The code was right and the sign-in is under way, which the status dialog follows from
      // here. This dialog makes way for it, unless the user closed it while the code was checked.
      if (isMountedRef.current) {
        setIsOpen(false);
      }

      dispatch(forceOpenDialog(DialogTypes.EmailSignInStatus({})));
    },
    [dispatch, isVerifying, otpCode, setIsOpen, stringGetter, verifyEmailOtp]
  );

  const onResend = useCallback(async () => {
    track(AnalyticsEvents.TurnkeyResendEmailClick({}));
    setResendCounter((prev) => prev + 1);
    setIsCodeResent(false);
    setError(undefined);

    try {
      const turnstileToken = await turnstileRef.current?.getToken();
      await sendEmailOtp({ userEmail, turnstileToken });
      // Only the newest code is checked from here on, so what was typed of the last one goes
      setOtpCode('');
      setIsCodeResent(true);
    } catch (err) {
      setError(parseTurnkeyError(err.message, stringGetter).errorMessage);
    }
  }, [sendEmailOtp, stringGetter, userEmail]);

  return (
    <Dialog
      css={{
        '--dialog-header-paddingBottom': 0,
      }}
      isOpen
      setIsOpen={modifiedSetIsOpen}
      title={<div />}
    >
      <form onSubmit={onSubmit} tw="column justify-items-center gap-0.5 text-center">
        <Icon tw="size-4 text-color-layer-7" iconName={IconName.Email} />
        <span tw="text-color-text-2 font-medium-medium">
          {stringGetter({ key: STRING_KEYS.ENTER_OTP_CODE })}
        </span>
        <p tw="text-color-text-0">
          {stringGetter({
            key: STRING_KEYS.CHECK_EMAIL_FOR_OTP_CODE,
            params: {
              EMAIL: <span tw="text-color-text-1">&apos;{userEmail}&apos;</span>,
            },
          })}
        </p>

        <$OtpInput
          aria-invalid={error != null}
          aria-label={stringGetter({ key: STRING_KEYS.ENTER_OTP_CODE })}
          autoComplete="one-time-code"
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          inputMode="numeric"
          maxLength={TURNKEY_EMAIL_OTP_LENGTH}
          pattern="[0-9]*"
          placeholder={'0'.repeat(TURNKEY_EMAIL_OTP_LENGTH)}
          value={otpCode}
          onChange={onChangeOtpCode}
        />

        {error != null && (
          <span
            role="alert"
            tw="max-w-full text-color-error font-small-book [overflow-wrap:anywhere]"
          >
            {error}
          </span>
        )}

        <Button
          tw="w-full"
          type={ButtonType.Submit}
          action={ButtonAction.Primary}
          state={{
            isDisabled: otpCode.length !== TURNKEY_EMAIL_OTP_LENGTH,
            isLoading: isVerifying,
          }}
        >
          {stringGetter({ key: STRING_KEYS.CONTINUE })}
        </Button>

        <TimeoutButton
          timeoutInSeconds={15}
          tw="mb-0.25 mt-0.25"
          css={{
            '--button-height': '2.375rem',
            '--button-font': 'var(--font-base-medium)',
          }}
          type={ButtonType.Button}
          action={ButtonAction.AccentFaded}
          size={ButtonSize.Base}
          shape={ButtonShape.Pill}
          resetCounter={resendCounter}
          onClick={onResend}
          renderCustomCountdown={({ secondsLeft }) => (
            <span tw="row mb-0.25 mt-0.25 h-[2.375rem] gap-0.25 text-color-accent font-base-medium">
              <Icon tw="size-1" iconName={IconName.Clock} />
              {stringGetter({
                key: STRING_KEYS.WAIT_TO_RESEND_MAGIC_LINK,
                params: {
                  SECONDS_LEFT: Math.ceil(secondsLeft),
                },
              })}
            </span>
          )}
        >
          <Icon tw="size-1" iconName={IconName.Resend} />
          {stringGetter({ key: STRING_KEYS.RESEND_CODE })}
        </TimeoutButton>

        <Turnstile ref={turnstileRef} />

        {isCodeResent ? (
          <span tw="h-1.25 text-color-text-0 font-base-book">
            {stringGetter({
              key: STRING_KEYS.SIGN_IN_EMAIL_RESENT,
              params: {
                EMAIL: <span tw="text-color-text-1">&apos;{userEmail}&apos;</span>,
              },
            })}
          </span>
        ) : (
          <div tw="h-1.25 w-full" />
        )}

        <Icon tw="mt-[3.5rem] w-[9rem] text-color-layer-7" iconName={IconName.PoweredByTurnkey} />
      </form>
    </Dialog>
  );
};

const $OtpInput = styled.input`
  width: 100%;
  height: 3rem;
  margin-top: 0.5rem;

  font: var(--font-large-book);
  font-feature-settings: var(--fontFeature-monoNumbers);
  letter-spacing: 0.5em;
  // Makes up for the spacing after the last digit, which would put the code left of centre
  text-indent: 0.5em;
  text-align: center;
  color: var(--color-text-2);

  background-color: transparent;
  border: 1px solid var(--color-border);
  border-radius: 0.75rem;
  outline: none;

  &::placeholder {
    color: var(--color-text-0);
  }

  &:focus {
    border-color: var(--color-accent);
  }

  &[aria-invalid='true'] {
    border-color: var(--color-error);
  }
`;
