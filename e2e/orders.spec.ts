import { expect, test } from "@playwright/test";
import { signInAndLandOnDashboard, skipUnlessAuthenticatedEnv } from "./_helpers/auth";
import { deleteStoresByNamePrefix } from "./_helpers/dbCleanup";
import {
  fillProductForm,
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
  await saveProducts(page, names);

  await page.getByRole("searchbox").fill(fixtureStore);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(productRow(page, names[0])).toBeVisible();
  await expect(productRow(page, names[1])).toBeVisible();
  await page.goto(productsPath(names[0]));
  await expect(productRow(page, names[0])).toBeVisible();
  await expect(productRow(page, names[1])).toHaveCount(0);

  const detail = productRow(page, names[0]).getByRole("link", { name: names[0] });
  const href = (await detail.getAttribute("href"))!;
  await detail.click();
  await expect(page).toHaveURL(/\/orders\/product\//);
  await waitForProductFormHydration(page);
  await page.getByLabel("Name", { exact: true }).fill("E2E Search Edited");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // Saving is not optimistic: leaving before the redirect would abort the Server Action.
  await expect(page).not.toHaveURL(/\/orders\/product\//);
  await page.goto(productsPath("E2E Search Edited"));
  await expect(productRow(page, "E2E Search Edited")).toBeVisible();
  await page.goto(href.replace("/orders/product/", "/orders/"));
  await expect(page).toHaveURL(/\/orders\/product\//);
  await expect(page.getByRole("heading", { name: "E2E Search Edited", level: 1 })).toBeVisible();
});

test("keeps pending, received and cancelled in the same workspace", async ({ page }) => {
  skipUnlessAuthenticatedEnv();
  await signInAndLandOnDashboard(page);
  await page.goto("/en/orders");
  const views = page.getByRole("navigation", { name: "Product status" });
  await expect(views.getByRole("link", { name: "Pending" })).toHaveAttribute("aria-current", "page");
  await views.getByRole("link", { name: "Received" }).click();
  await expect(page).toHaveURL(/view=received/);
  await views.getByRole("link", { name: "Cancelled" }).click();
  await expect(page).toHaveURL(/view=cancelled/);
  await expect(page.getByRole("searchbox")).toBeVisible();
  await expect(page.getByRole("navigation", { name: /pagination/i })).toHaveCount(0);
});
