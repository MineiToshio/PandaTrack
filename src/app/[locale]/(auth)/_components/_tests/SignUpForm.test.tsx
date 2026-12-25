import * as Sentry from "@sentry/nextjs";
import { fireEvent, render, screen } from "@testing-library/react";
import posthog from "posthog-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SignUpForm from "@/app/[locale]/(auth)/_components/SignUpForm";
import { POSTHOG_EVENTS } from "@/lib/constants";

const { captureExceptionMock, posthogCaptureMock, signUpEmailMock, routerPushMock } = vi.hoisted(() => ({
  captureExceptionMock: vi.fn(),
  posthogCaptureMock: vi.fn(),
  signUpEmailMock: vi.fn(),
  routerPushMock: vi.fn(),
}));

const translationMap: Record<string, string> = {
  title: "Create your account",
  subtitle: "Start tracking your orders",
  submit: "Sign up",
  email: "Email",
  emailPlaceholder: "you@example.com",
  password: "Password",
  passwordHelp: "At least 8 characters.",
  footPrefix: "Already have an account?",
  footLink: "Sign in",
  divider: "or",
  googleButton: "Continue with Google",
  userAlreadyExists: "Ya existe una cuenta con este correo.",
  emailInvalid: "Ingresa un correo válido.",
  tooManyAttempts: "Demasiados intentos. Espera unos segundos y vuelve a intentarlo.",
  passwordTooLong: "La contraseña no puede superar los 128 caracteres.",
  generic: "Algo salió mal. Inténtalo de nuevo.",
  show: "Show password",
  hide: "Hide password",
  terms: "I agree to the terms and privacy policy",
};

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => {
    const translator = (key: string) => translationMap[key] ?? key;
    translator.rich = (key: string) => translationMap[key] ?? key;
    return translator;
  },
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
    signUp: {
      email: signUpEmailMock,
    },
    signIn: {
      social: vi.fn(),
    },
  },
}));

function fillAndSubmit() {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "collector@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct-horse" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign up" }));
}

describe("SignUpForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("captures a rejected sign-up call instead of crashing the page", async () => {
    const networkError = new Error("Network unavailable");
    signUpEmailMock.mockRejectedValue(networkError);

    render(<SignUpForm callbackURL="/en/dashboard" signInHref="/en/sign-in" />);

    fillAndSubmit();

    expect(await screen.findByRole("alert")).toHaveTextContent(translationMap.generic);
    expect(Sentry.captureException).toHaveBeenCalledWith(networkError);
    expect(posthog.capture).toHaveBeenCalledWith(POSTHOG_EVENTS.AUTH.SIGNUP_FAILED, {
      locale: "en",
      error_code: "network_error",
    });
    expect(screen.getByRole("button", { name: "Sign up" })).not.toBeDisabled();
    expect(routerPushMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      "existing account",
      "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
      "User already exists. Use another email.",
      "userAlreadyExists",
    ],
    ["existing account, short code", "USER_ALREADY_EXISTS", "User already exists.", "userAlreadyExists"],
    ["malformed email", "VALIDATION_ERROR", "[body.email] Invalid email address", "emailInvalid"],
    ["short password", "PASSWORD_TOO_SHORT", "Password too short", "passwordHelp"],
    ["rate limit, which has no code", undefined, "Too many requests. Please try again later.", "tooManyAttempts", 429],
    ["rate limit even with a code", "USER_ALREADY_EXISTS", "User already exists.", "tooManyAttempts", 429],
    ["long password", "PASSWORD_TOO_LONG", "Password too long", "passwordTooLong"],
    ["unknown code", "FAILED_TO_CREATE_USER", "Failed to create user", "generic"],
  ])("shows localized copy for %s", async (_case, code, message, expectedKey, status = 400) => {
    signUpEmailMock.mockResolvedValue({ data: null, error: { code, message, status } });

    render(<SignUpForm callbackURL="/en/dashboard" signInHref="/en/sign-in" />);

    fillAndSubmit();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(translationMap[expectedKey]);
    expect(screen.queryByText(message, { exact: false })).not.toBeInTheDocument();
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
});
