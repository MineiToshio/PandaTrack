import * as Sentry from "@sentry/nextjs";
import { fireEvent, render, screen } from "@testing-library/react";
import posthog from "posthog-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SignInForm from "@/app/[locale]/(auth)/_components/SignInForm";
import { POSTHOG_EVENTS } from "@/lib/constants";

const { captureExceptionMock, posthogCaptureMock, signInEmailMock, routerPushMock } = vi.hoisted(() => ({
  captureExceptionMock: vi.fn(),
  posthogCaptureMock: vi.fn(),
  signInEmailMock: vi.fn(),
  routerPushMock: vi.fn(),
}));

const translationMap: Record<string, string> = {
  title: "Sign in",
  subtitle: "Welcome back",
  submit: "Sign in",
  email: "Email",
  emailPlaceholder: "you@example.com",
  password: "Password",
  forgotPassword: "Forgot password?",
  footPrefix: "No account?",
  footLink: "Sign up",
  divider: "or",
  googleButton: "Continue with Google",
  // Spanish on purpose: the server messages are English, so the two can never be confused.
  invalidCredentials: "Correo o contraseña incorrectos.",
  emailInvalid: "Ingresa un correo válido.",
  tooManyAttempts: "Demasiados intentos. Espera unos segundos y vuelve a intentarlo.",
  generic: "Algo salió mal. Inténtalo de nuevo.",
  show: "Show password",
  hide: "Hide password",
};

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => translationMap[key] ?? key,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPushMock }),
}));

vi.mock("posthog-js", () => ({
  default: { capture: posthogCaptureMock },
}));

vi.mock("@sentry/nextjs", () => ({
  captureException: captureExceptionMock,
}));

vi.mock("@/lib/auth/auth-client", () => ({
  authClient: {
    signIn: {
      email: signInEmailMock,
      social: vi.fn(),
    },
  },
}));

function fillAndSubmit() {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "collector@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct-horse" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("SignInForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("captures a rejected sign-in call instead of crashing the page", async () => {
    const networkError = new Error("Network unavailable");
    signInEmailMock.mockRejectedValue(networkError);

    render(
      <SignInForm callbackURL="/en/dashboard" signUpHref="/en/sign-up" forgotPasswordHref="/en/forgot-password" />,
    );

    fillAndSubmit();

    expect(await screen.findByRole("alert")).toHaveTextContent(translationMap.generic);
    expect(Sentry.captureException).toHaveBeenCalledWith(networkError);
    expect(posthog.capture).toHaveBeenCalledWith(POSTHOG_EVENTS.AUTH.SIGNIN_FAILED, {
      locale: "en",
      error_code: "network_error",
    });
    expect(screen.getByRole("button", { name: "Sign in" })).not.toBeDisabled();
    expect(routerPushMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      "wrong password or unknown account",
      "INVALID_EMAIL_OR_PASSWORD",
      401,
      "Invalid email or password",
      "invalidCredentials",
    ],
    ["malformed email", "INVALID_EMAIL", 400, "Invalid email", "emailInvalid"],
    ["rate limit, which has no code", undefined, 429, "Too many requests. Please try again later.", "tooManyAttempts"],
    ["rate limit even with a code", "INVALID_EMAIL_OR_PASSWORD", 429, "Invalid email or password", "tooManyAttempts"],
    ["server failure", "FAILED_TO_CREATE_SESSION", 401, "Failed to create session", "generic"],
    ["unknown code", "SOMETHING_NEW", 500, "Internal server error", "generic"],
    ["no code and no message", undefined, 500, undefined, "generic"],
  ])("shows localized copy for %s", async (_case, code, status, message, expectedKey) => {
    signInEmailMock.mockResolvedValue({ data: null, error: { code, status, message } });

    render(
      <SignInForm callbackURL="/en/dashboard" signUpHref="/en/sign-up" forgotPasswordHref="/en/forgot-password" />,
    );

    fillAndSubmit();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(translationMap[expectedKey]);
    if (message) {
      expect(screen.queryByText(message, { exact: false })).not.toBeInTheDocument();
    }
    expect(posthog.capture).toHaveBeenCalledWith(POSTHOG_EVENTS.AUTH.SIGNIN_FAILED, {
      locale: "en",
      error_code: code ?? "unknown",
    });
  });
});
