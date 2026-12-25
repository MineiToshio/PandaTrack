"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import posthog from "posthog-js";
import { capturePostHogAuthSuccess } from "@/lib/analytics/posthogClient";
import * as Sentry from "@sentry/nextjs";
import AuthFormLayout from "./AuthFormLayout";
import EmailPasswordForm from "./EmailPasswordForm";
import { authClient } from "@/lib/auth/auth-client";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";

type SignUpFormProps = {
  callbackURL: string;
  signInHref: string;
};

export default function SignUpForm({ callbackURL, signInHref }: SignUpFormProps) {
  const locale = useLocale();
  const t = useTranslations("auth.signUp");
  const tErrors = useTranslations("auth.errors");
  const tAuth = useTranslations("auth");
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const termsHref = `/${locale}${ROUTES.terms}`;
  const privacyHref = `/${locale}${ROUTES.privacy}`;

  // The server message is English only, so it is never rendered: the code picks the localized copy.
  const getSignUpErrorMessage = (errorCode: string | undefined, status: number) => {
    // The rate limiter answers with a status and no code.
    if (status === 429) {
      return tErrors("tooManyAttempts");
    }

    switch (errorCode) {
      case "USER_ALREADY_EXISTS":
      case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
        return tErrors("userAlreadyExists");
      // Sign-up rejects a malformed address in the request schema, before the endpoint's own check.
      case "VALIDATION_ERROR":
      case "INVALID_EMAIL":
        return tErrors("emailInvalid");
      case "PASSWORD_TOO_SHORT":
        return t("passwordHelp");
      case "PASSWORD_TOO_LONG":
        return tErrors("passwordTooLong");
      default:
        return tErrors("generic");
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    const emailTrimmed = email.trim();
    const passwordTrimmed = password.trim();
    if (!emailTrimmed || !passwordTrimmed) {
      setError(tErrors("invalidCredentials"));
      return;
    }

    setIsPending(true);
    posthog.capture(POSTHOG_EVENTS.AUTH.SIGNUP_SUBMITTED, { locale });

    try {
      const { data, error: signUpError } = await authClient.signUp.email({
        email: emailTrimmed,
        password: passwordTrimmed,
        name: "",
        callbackURL,
      });

      if (signUpError) {
        posthog.capture(POSTHOG_EVENTS.AUTH.SIGNUP_FAILED, {
          locale,
          error_code: signUpError.code ?? "unknown",
        });
        setError(getSignUpErrorMessage(signUpError.code, signUpError.status));
        return;
      }

      if (data) {
        capturePostHogAuthSuccess(data.user.id, POSTHOG_EVENTS.AUTH.SIGNUP_SUCCESS, locale);
        router.push(callbackURL);
      }
    } catch (requestError) {
      Sentry.captureException(requestError);
      posthog.capture(POSTHOG_EVENTS.AUTH.SIGNUP_FAILED, {
        locale,
        error_code: "network_error",
      });
      setError(tErrors("generic"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <AuthFormLayout
      title={t("title")}
      description={t("subtitle")}
      googleVariant="signUp"
      callbackURL={callbackURL}
      dividerLabel={tAuth("divider")}
      foot={{ prefix: t("footPrefix"), linkHref: signInHref, linkLabel: t("footLink") }}
    >
      <EmailPasswordForm
        idPrefix="signup"
        email={email}
        password={password}
        onEmailChange={setEmail}
        onPasswordChange={setPassword}
        error={error}
        isPending={isPending}
        submitLabel={t("submit")}
        emailLabel={t("email")}
        emailPlaceholder={t("emailPlaceholder")}
        passwordLabel={t("password")}
        passwordHelp={t("passwordHelp")}
        passwordAutoComplete="new-password"
        beforeSubmit={
          <label className="auth-check mb-[18px]">
            <input type="checkbox" />
            <span>
              {t.rich("terms", {
                terms: (chunks) => <Link href={termsHref}>{chunks}</Link>,
                privacy: (chunks) => <Link href={privacyHref}>{chunks}</Link>,
              })}
            </span>
          </label>
        }
        onSubmit={handleSubmit}
      />
    </AuthFormLayout>
  );
}
