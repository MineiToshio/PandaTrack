"use client";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useRouter } from "next/navigation";
import posthog from "posthog-js";
import { capturePostHogAuthSuccess } from "@/lib/analytics/posthogClient";
import * as Sentry from "@sentry/nextjs";
import AuthFormLayout from "./AuthFormLayout";
import EmailPasswordForm from "./EmailPasswordForm";
import { authClient } from "@/lib/auth/auth-client";
import { POSTHOG_EVENTS } from "@/lib/constants";

/** The server message is English only, so it is never rendered: the code picks the localized copy. */
function getSignInErrorKey(errorCode: string | undefined, status: number) {
  // The rate limiter answers with a status and no code.
  if (status === 429) {
    return "tooManyAttempts";
  }

  switch (errorCode) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "invalidCredentials";
    case "INVALID_EMAIL":
      return "emailInvalid";
    default:
      return "generic";
  }
}

type SignInFormProps = {
  callbackURL: string;
  signUpHref: string;
  forgotPasswordHref: string;
};

export default function SignInForm({ callbackURL, signUpHref, forgotPasswordHref }: SignInFormProps) {
  const locale = useLocale();
  const t = useTranslations("auth.signIn");
  const tErrors = useTranslations("auth.errors");
  const tAuth = useTranslations("auth");
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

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
    posthog.capture(POSTHOG_EVENTS.AUTH.SIGNIN_SUBMITTED, { locale });

    try {
      const { data, error: signInError } = await authClient.signIn.email({
        email: emailTrimmed,
        password: passwordTrimmed,
        callbackURL,
      });

      if (signInError) {
        posthog.capture(POSTHOG_EVENTS.AUTH.SIGNIN_FAILED, {
          locale,
          error_code: signInError.code ?? "unknown",
        });
        setError(tErrors(getSignInErrorKey(signInError.code, signInError.status)));
        return;
      }

      if (data) {
        capturePostHogAuthSuccess(data.user.id, POSTHOG_EVENTS.AUTH.SIGNIN_SUCCESS, locale);
        router.push(callbackURL);
      }
    } catch (requestError) {
      Sentry.captureException(requestError);
      posthog.capture(POSTHOG_EVENTS.AUTH.SIGNIN_FAILED, {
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
      googleVariant="signIn"
      callbackURL={callbackURL}
      dividerLabel={tAuth("divider")}
      foot={{ prefix: t("footPrefix"), linkHref: signUpHref, linkLabel: t("footLink") }}
    >
      <EmailPasswordForm
        idPrefix="signin"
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
        passwordAuxiliaryHref={forgotPasswordHref}
        passwordAuxiliaryLabel={t("forgotPassword")}
        passwordAutoComplete="current-password"
        onSubmit={handleSubmit}
      />
    </AuthFormLayout>
  );
}
