import { expect, test } from "@playwright/test";
import { signInAndLandOnDashboard, skipUnlessAuthenticatedEnv } from "./_helpers/auth";

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test(`offers one Add button with both intake methods at ${viewport.width}px`, async ({ page }) => {
    skipUnlessAuthenticatedEnv();
    await page.setViewportSize(viewport);
    await signInAndLandOnDashboard(page);
    await page.goto("/en/orders");
    const add = page.getByRole("button", { name: "Add", exact: true }).filter({ visible: true });
    await expect(add).toHaveCount(1);
    await add.click();
    const dialog = page.getByRole("dialog", { name: "Add products" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("From a photo", { exact: true })).toBeVisible();
    await dialog.getByRole("link", { name: /by hand/i }).click();
    await expect(page).toHaveURL(/\/en\/orders\/new$/);
    // Phones read the title from the app header; the page heading and the inline product grid are
    // desktop surfaces, and the phone adds products through the add-product sheet instead.
    if (viewport.width >= 768) {
      await expect(page.getByRole("heading", { level: 1, name: "Add by hand" })).toBeVisible();
      await expect(page.getByLabel("Unit price")).toBeVisible();
    } else {
      await expect(page.getByRole("button", { name: "Add product" }).filter({ visible: true })).toBeVisible();
    }
    await expect(page.getByRole("group", { name: "Initial payment" })).toBeVisible();
    await expect(add).toHaveCount(0);
  });
}
