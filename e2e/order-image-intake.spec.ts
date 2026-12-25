import { expect, test } from "@playwright/test";
import { signInAndLandOnDashboard, skipUnlessAuthenticatedEnv } from "./_helpers/auth";

const FORM_URL = "/en/orders/new";
const OLD_INTAKE_URL = "/en/orders/new/image";

/**
 * Route-level coverage for filling a purchase with photos.
 *
 * It deliberately never runs a real reading: the provider is a paid external API, and a suite that
 * called it would spend money, depend on the network, and send a fixture image to a third party on
 * every run. What is verified here is what only a browser can verify. The reading and the save are
 * covered by their unit suites against doubles.
 */
test.describe("Order image intake", () => {
  test.describe.configure({ mode: "serial" });

  test("offers photos above the form, which stays usable whatever the photo block says", async ({ page }) => {
    skipUnlessAuthenticatedEnv();
    await signInAndLandOnDashboard(page);
    await page.goto(FORM_URL);

    const photos = page.getByRole("region", { name: "Fill in with photos" });
    await expect(photos).toBeVisible({ timeout: 15_000 });
    // One of three: the photo picker, the gate of an account without a base currency, or a spent month.
    await expect(
      photos
        .getByRole("button", { name: /add photos/i })
        .or(photos.getByRole("link", { name: "Go to settings" }))
        .or(photos.getByText(/they renew on/i))
        .first(),
    ).toBeVisible();
    // Nothing is attached, so there is nothing to read and no dialog to confirm.
    await expect(photos.getByRole("button", { name: /^Read / })).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Attached photos" })).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("#purchase-store")).toBeEnabled();
  });

  test("sends the old photo address to the form, keeping what a share needs", async ({ page }) => {
    skipUnlessAuthenticatedEnv();
    await signInAndLandOnDashboard(page);
    await page.goto(`${OLD_INTAKE_URL}?source=share&stash=failed`);
    await expect(page).toHaveURL(/\/en\/orders\/new\?source=share&stash=failed$/);
  });

  test("redirects an anonymous visitor to sign in and back to the form", async ({ page, context }) => {
    await context.clearCookies();
    await page.goto(`${OLD_INTAKE_URL}?source=share`);
    await expect(page).toHaveURL(/sign-in/, { timeout: 15_000 });
    // Signing in returns to the old address, which hands the markers over to the form (test above).
    expect(new URL(page.url()).searchParams.get("returnTo")).toBe(`${OLD_INTAKE_URL}?source=share`);
  });
});
