import { expect, test } from "@playwright/test";
import { signInAndLandOnDashboard, skipUnlessAuthenticatedEnv } from "./_helpers/auth";
import { deleteStoresByNamePrefix } from "./_helpers/dbCleanup";
import {
  expandProductStore,
  fillProductForm,
  openProductDetail,
  productRow,
  productsPath,
  saveProducts,
  waitForProductFormHydration,
} from "./_helpers/purchasedProducts";
import { createFixtureStore } from "./_helpers/storeFixtures";

const fixtureStore = `E2E Product Search ${Date.now()}`;
test.afterAll(() => deleteStoresByNamePrefix(fixtureStore));

test("searches by store or product and edits one product", async ({ page }) => {
  test.setTimeout(240_000);
  skipUnlessAuthenticatedEnv();
  await signInAndLandOnDashboard(page);
  await createFixtureStore(page, fixtureStore);
  const names = ["E2E Search Needle", "E2E Search Sibling"];
  await fillProductForm(page, fixtureStore, names);
  await expect(page.getByText(/total: .*20/i)).toBeVisible();
  await saveProducts(page, names, fixtureStore);

  await page.getByRole("searchbox").fill(fixtureStore);
  await page.getByRole("searchbox").press("Enter");
  await expect(page).toHaveURL(/sq=/);
  await expandProductStore(page, fixtureStore);
  await expect(productRow(page, names[0])).toBeVisible();
  await expect(productRow(page, names[1])).toBeVisible();
  await expect(page.getByRole("button", { name: /remove filter/i })).toBeVisible();
  await page.goto(productsPath(names[0]));
  await expandProductStore(page, fixtureStore);
  await expect(productRow(page, names[0])).toBeVisible();
  await expect(productRow(page, names[1])).toHaveCount(0);

  const detail = productRow(page, names[0]).getByRole("link", { name: names[0] });
  const productId = new URL((await detail.getAttribute("href"))!, "http://localhost").searchParams.get("product")!;
  await openProductDetail(page, names[0]);
  await page.getByRole("dialog", { name: names[0] }).getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${productId}/edit`));
  await waitForProductFormHydration(page);
  await page.getByLabel("Name", { exact: true }).fill("E2E Search Edited");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // Saving is not optimistic: leaving before the redirect would abort the Server Action.
  await expect(page).not.toHaveURL(/\/edit/);
  await page.goto(productsPath("E2E Search Edited"));
  await expandProductStore(page, fixtureStore);
  await expect(productRow(page, "E2E Search Edited")).toBeVisible();
  // The old per-product URL still lands on the product, now as the modal over its store.
  await page.goto(`/en/orders/${productId}`);
  await expect(page).toHaveURL(new RegExp(`[?&]product=${productId}`));
  await expect(page.getByRole("dialog", { name: "E2E Search Edited" })).toBeVisible();
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
  test(`shows the Orders store view at ${viewport.width}px`, async ({ page }) => {
    skipUnlessAuthenticatedEnv();
    await page.setViewportSize(viewport);
    await signInAndLandOnDashboard(page);
    await page.goto("/en/orders");
    await expect(page).toHaveTitle(/^Orders/);
    await expect(page.getByRole("searchbox")).toBeVisible();
    const sort = page.getByRole(viewport.width >= 1024 ? "combobox" : "button", { name: /^sort by/i });
    await expect(sort).toBeVisible();
    await expect(page.getByRole("button", { name: "Add", exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Product status" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /group by/i })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: /pagination/i })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  });
}
