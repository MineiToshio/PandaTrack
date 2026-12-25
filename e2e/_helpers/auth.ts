import { test, expect, type Page } from "@playwright/test";
import { getUserRole } from "./dbQuery";

// No `returnTo`, so every sign-in also proves where a collector lands by default.
const SIGN_IN_PATH = "/en/sign-in";
const APP_HOME_URL_REGEX = /\/en\/orders\?view=pending$/;
const DASHBOARD_PATH = "/en/dashboard";
const RETRY_ATTEMPTS = 3;

// Better Auth's default local origin (see `trustedOrigins` in src/lib/auth/auth.ts). Playwright
// runs on this port when `PLAYWRIGHT_PORT` is unset, so it is always trusted without extra config.
const BETTER_AUTH_DEFAULT_TRUSTED_PORT = "3000";

export function shouldSkipAuthenticatedE2E() {
  return !process.env.E2E_USER_EMAIL || !process.env.E2E_USER_PASSWORD;
}

/**
 * Authenticated specs sign in through Better Auth, which rejects requests from origins outside
 * `trustedOrigins`. Playwright's configured port is trusted when it matches Better Auth's default
 * local origin (3000) or when the dev-only `BETTER_AUTH_EXTRA_ORIGINS` env var (loaded from
 * `.env.local`, consumed by src/lib/auth/auth.ts) lists `http://localhost:<port>` explicitly.
 */
export function isAuthenticatedPortTrusted() {
  const port = process.env.PLAYWRIGHT_PORT ?? BETTER_AUTH_DEFAULT_TRUSTED_PORT;
  if (port === BETTER_AUTH_DEFAULT_TRUSTED_PORT) {
    return true;
  }

  const extraOrigins = (process.env.BETTER_AUTH_EXTRA_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);

  return extraOrigins.includes(`http://localhost:${port}`);
}

/** Skips the current test unless the E2E user is configured and the Playwright port is trusted by Better Auth. */
export function skipUnlessAuthenticatedEnv() {
  test.skip(shouldSkipAuthenticatedE2E(), "E2E_USER_EMAIL and E2E_USER_PASSWORD must be set");
  test.skip(
    !isAuthenticatedPortTrusted(),
    "Authenticated E2E requires PLAYWRIGHT_PORT to be Better Auth's default (3000) or listed in BETTER_AUTH_EXTRA_ORIGINS",
  );
}

/**
 * The landing URL appears as soon as the redirect commits, while the navigation is still in
 * flight. Returning at that point lets a caller's own `page.goto` interrupt it, so a navigation
 * is only complete once the private page has finished loading.
 */
async function settleOnAppShell(page: Page) {
  // `waitForURL` resolves the moment the client-side route change lands, which is BEFORE the
  // document has rendered, and `waitForLoadState("load")` can then resolve against the load event
  // the previous document already fired. The helper therefore returned while a navigation was
  // still in flight, and the `page.goto(...)` a caller issues on the very next line raced it:
  // "Navigation to /en/orders/new is interrupted by another navigation to /en/dashboard". It
  // reproduced on `main` with no product change involved.
  //
  // Waiting for the private shell's own `<main>` proves a fresh document actually rendered, so the
  // navigation is finished rather than merely addressed.
  await page.waitForLoadState("load");
  await expect(page.locator("main#main-content")).toBeVisible({ timeout: 15_000 });
}

/**
 * Skips the current test unless `E2E_USER_EMAIL` really is a NON-admin account.
 *
 * The two specs that assert what an ordinary collector cannot reach sign in as that account. It was
 * an ordinary collector until it was granted the `admin` role (2026-08-22, the production cutover),
 * and from that moment both tests failed on assertions that were entirely correct about a fixture
 * that no longer matched them. A test that cannot pass is a test everyone learns to scroll past, so
 * this states the requirement instead: the skip reason names the cause and the fix.
 *
 * Restoring the coverage is a configuration change, not a code one: point `E2E_USER_EMAIL` at an
 * account without the role (`E2E_ADMIN_EMAIL` already covers the admin side of these same flows).
 */
export async function skipUnlessConfiguredUserIsNonAdmin() {
  const email = process.env.E2E_USER_EMAIL;
  if (!email) return;
  const role = await getUserRole(email);
  test.skip(
    role === "admin",
    `E2E_USER_EMAIL (${email}) carries the admin role, so it cannot exercise the non-admin gate. ` +
      "Point it at an account without the role to restore this test.",
  );
}

/** True when the dedicated admin E2E account is not configured. Admin moderation specs skip then. */
export function shouldSkipAdminE2E() {
  return !process.env.E2E_ADMIN_EMAIL || !process.env.E2E_ADMIN_PASSWORD;
}

/** Skips the current test unless the admin E2E account is configured and the port is trusted. */
export function skipUnlessAdminEnv() {
  test.skip(shouldSkipAdminE2E(), "E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD must be set");
  test.skip(
    !isAuthenticatedPortTrusted(),
    "Authenticated E2E requires PLAYWRIGHT_PORT to be Better Auth's default (3000) or listed in BETTER_AUTH_EXTRA_ORIGINS",
  );
}

/**
 * True when the dedicated progression E2E account is not configured. The progression unlock
 * surfaces spec skips then: it needs a throwaway account whose progression state (medal unlocks,
 * the rank watermark) it resets on every run, which the shared `E2E_USER_EMAIL` account can never
 * be, since that one carries the collector's own real, permanent history.
 */
export function shouldSkipProgressionE2E() {
  return !process.env.E2E_PROGRESSION_USER_EMAIL || !process.env.E2E_PROGRESSION_USER_PASSWORD;
}

/**
 * Skips the current test unless the progression E2E account is configured and the port is
 * trusted, and hard-guards that account against ever resolving to a real one. The progression spec
 * resets this account's whole progression state on every run (`resetProgressionAccountState`), so a
 * misconfiguration that pointed it at `E2E_USER_EMAIL` or `E2E_ADMIN_EMAIL` would wipe a real
 * collector's medals and rank the moment the suite started, not just fail an assertion.
 */
export function skipUnlessProgressionEnv() {
  test.skip(shouldSkipProgressionE2E(), "E2E_PROGRESSION_USER_EMAIL and E2E_PROGRESSION_USER_PASSWORD must be set");
  test.skip(
    !isAuthenticatedPortTrusted(),
    "Authenticated E2E requires PLAYWRIGHT_PORT to be Better Auth's default (3000) or listed in BETTER_AUTH_EXTRA_ORIGINS",
  );
  const progressionEmail = process.env.E2E_PROGRESSION_USER_EMAIL;
  const realAccountEmails = [process.env.E2E_USER_EMAIL, process.env.E2E_ADMIN_EMAIL].filter(Boolean);
  if (progressionEmail && realAccountEmails.includes(progressionEmail)) {
    throw new Error(
      `E2E_PROGRESSION_USER_EMAIL (${progressionEmail}) matches a real E2E account. It must name a ` +
        "dedicated, throwaway account: this suite resets that account's whole progression state on every run.",
    );
  }
}

async function signInWithCredentials(page: Page, email: string, password: string) {
  await page.context().clearCookies();
  await page.goto(SIGN_IN_PATH);
  await page.getByLabel("Email").fill(email);
  await page.locator('input[name="password"]').fill(password);
  const submitButton = page.locator('form button[type="submit"]');

  for (let attempt = 0; attempt < RETRY_ATTEMPTS; attempt += 1) {
    // The form is gone because the first submit worked and the next page is just slow to arrive.
    if (attempt > 0 && (await submitButton.count()) === 0) break;
    await expect(submitButton).toBeEnabled({ timeout: 10_000 });

    const homeReachedPromise = page
      .waitForURL(APP_HOME_URL_REGEX, { timeout: 10_000 })
      .then(() => true)
      .catch(() => false);

    try {
      await submitButton.click();
    } catch {
      // If the form unmounts because navigation succeeded, click can throw while still being a success.
      if (page.url().match(APP_HOME_URL_REGEX)) {
        await settleOnAppShell(page);
        return;
      }
      throw new Error("E2E sign-in submit click failed before reaching the app");
    }

    const homeReached = await homeReachedPromise;
    if (homeReached || page.url().match(APP_HOME_URL_REGEX)) {
      await settleOnAppShell(page);
      return;
    }

    const alert = page.locator('p[role="alert"]');
    if (await alert.isVisible()) {
      const alertMessage = (await alert.textContent()) ?? "Unknown sign-in error";
      throw new Error(`E2E sign-in failed: ${alertMessage}`);
    }
  }

  // A large collection behind `next dev` can take well over ten seconds to render the list.
  await expect(page).toHaveURL(APP_HOME_URL_REGEX, { timeout: 60_000 });
  await settleOnAppShell(page);
}

async function signInWithCredentialsAndOpenDashboard(page: Page, email: string, password: string) {
  await signInWithCredentials(page, email, password);
  await page.goto(DASHBOARD_PATH);
  await settleOnAppShell(page);
}

/** Signs in as the E2E user and stays where the app opens: the Orders list. */
export async function signInAndLandOnHome(page: Page) {
  await signInWithCredentials(page, process.env.E2E_USER_EMAIL!, process.env.E2E_USER_PASSWORD!);
}

export async function signInAndLandOnDashboard(page: Page) {
  await signInWithCredentialsAndOpenDashboard(page, process.env.E2E_USER_EMAIL!, process.env.E2E_USER_PASSWORD!);
}

/** Signs in as the dedicated administrator account (durable admin role) and lands on the dashboard. */
export async function signInAsAdmin(page: Page) {
  await signInWithCredentialsAndOpenDashboard(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASSWORD!);
}

/** Signs in as the dedicated progression E2E account and lands on the dashboard. */
export async function signInAsProgressionUser(page: Page) {
  await signInWithCredentialsAndOpenDashboard(
    page,
    process.env.E2E_PROGRESSION_USER_EMAIL!,
    process.env.E2E_PROGRESSION_USER_PASSWORD!,
  );
}
