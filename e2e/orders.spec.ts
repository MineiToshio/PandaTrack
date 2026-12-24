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
  // The form keeps a running total under the product lines (the summary panel repeats it).
  await expect(page.getByRole("paragraph").filter({ hasText: /^total\s*S\/\s*20\.00$/i })).toBeVisible();
  await saveProducts(page, names, fixtureStore);

  await page.getByRole("searchbox").fill(fixtureStore);
  await page.getByRole("searchbox").press("Enter");
  await expect(page).toHaveURL(/view=all.*sq=/);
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
  // `next dev` compiles a route on its first request. On a fresh dev server, the modal's client-side
  // navigation to the never-compiled edit route intermittently resolved to the `[...rest]` catch-all
  // and rendered a 404 (a production build compiles every route ahead of time). A plain request
  // through the signed-in context compiles it first.
  await page.request.get(`/en/orders/${productId}/edit`);
  await openProductDetail(page, names[0]);
  await page.getByRole("dialog", { name: names[0] }).getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${productId}/edit`));
  await waitForProductFormHydration(page);
  // The edit form marks the field required, so its accessible name is "Name *".
  await page.getByRole("textbox", { name: /^Name\b/ }).fill("E2E Search Edited");
  // A product that has a price cannot lose it; putting it back lets the rest of the edit through.
  const unitPrice = page.getByRole("textbox", { name: /^Unit price/ });
  await unitPrice.fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Add a price. If it's a gift, enter 0.")).toBeVisible();
  await expect(unitPrice).toBeFocused();
  await expect(page).toHaveURL(/\/edit/);
  await unitPrice.fill("10");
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
    await expect(page).toHaveURL(/\/en\/orders\?view=pending$/);
    const pendingChip = page.getByRole("button", { name: "Remove filter Pending" });
    await expect(pendingChip).toBeVisible();
    await pendingChip.click();
    await expect(page).toHaveURL(/\/en\/orders\?view=all$/);
    await expect(pendingChip).toHaveCount(0);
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
