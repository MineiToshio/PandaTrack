import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { AUTH_RETURN_TO_PARAM } from "@/lib/auth/authRedirect";
import { getIsAdmin, getSession } from "@/lib/auth/auth-server";
import { getOrderableStores } from "@/lib/data/stores/storeQueries";
import { listActiveStoreProductTypeKeysCached } from "@/lib/data/catalog/storeProductTypeQueries";
import { getImageIntakeQuotaSnapshotCached } from "@/lib/data/imageIntake/imageIntakeQuotaQueries";
import { getCollectorPreferencesSnapshot } from "@/lib/data/user-settings/userSettingsQueries";
import { getTodayStart } from "@/lib/data/dashboard/dashboardPeriods";
import { ROUTES } from "@/lib/constants";
import {
  SHARE_SOURCE_IOS_SHORTCUT,
  SHARE_SOURCE_PARAM,
  SHARE_SOURCE_SHARE,
  SHARE_STASH_FAILED,
  SHARE_STASH_PARAM,
} from "@/lib/pwa/shareStash";
import { buildPageMetadata } from "@/lib/seo";
import { createOrderAction } from "../_actions/orderActions";
import ProductForm from "../_components/share/ProductForm";

/**
 * Server time budget for this route, and therefore for the photo reading Server Action posted to it.
 *
 * Reading is the one action in this product that is genuinely slow: 20 to 40 seconds against the live
 * provider, and a transport failure can burn 30 more before the retry that succeeds. The hosting
 * default is 10 seconds, which is never enough: the function is killed mid-call on every submission and
 * the reservation the ledger wrote before it keeps counting against the collector's monthly bag. The
 * budget belongs to the page that renders the form, not to the module of the action.
 *
 * 60 is the ceiling the current hosting plan allows. The retry budget in `extractionEngine.ts`
 * (`EXTRACTION_TOTAL_BUDGET_MS`) is sized to land inside it, so the two move together.
 */
export const maxDuration = 60;

type Query = { store?: string; [SHARE_SOURCE_PARAM]?: string | string[]; [SHARE_STASH_PARAM]?: string | string[] };
type Props = { params: Promise<{ locale: string }>; searchParams: Promise<Query> };

export async function generateMetadata({ params }: Props) {
  return buildPageMetadata({
    locale: (await params).locale,
    namespace: "orders",
    pathSegment: "orders",
    titleKey: "products.addTitle",
  });
}

/**
 * Where sign-in returns to. Shared photos wait in the local stash and only this form knows how to pick
 * them up. Known markers alone are carried over, never arbitrary query input.
 */
function resolveReturnTo(locale: string, query: Query): string {
  const first = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value);
  const source = first(query[SHARE_SOURCE_PARAM]);
  const kept = new URLSearchParams();
  if (source === SHARE_SOURCE_SHARE || source === SHARE_SOURCE_IOS_SHORTCUT) kept.set(SHARE_SOURCE_PARAM, source);
  if (first(query[SHARE_STASH_PARAM]) === SHARE_STASH_FAILED) kept.set(SHARE_STASH_PARAM, SHARE_STASH_FAILED);
  return `/${locale}${ROUTES.ordersNew}${kept.size ? `?${kept}` : ""}`;
}

export default async function NewProductsPage({ params, searchParams }: Props) {
  const [{ locale }, query, session] = await Promise.all([params, searchParams, getSession()]);
  if (!session?.user?.id) {
    const signInParams = new URLSearchParams({ [AUTH_RETURN_TO_PARAM]: resolveReturnTo(locale, query) });
    redirect(`/${locale}${ROUTES.signIn}?${signInParams}`);
  }
  const userId = session.user.id;
  const [stores, types, preferences, quota, tTypes] = await Promise.all([
    getOrderableStores(userId),
    listActiveStoreProductTypeKeysCached(),
    getCollectorPreferencesSnapshot(userId),
    getImageIntakeQuotaSnapshotCached(userId, getIsAdmin(session)),
    getTranslations({ locale, namespace: "storeProductTypes" }),
  ]);
  const baseCurrencyCode = preferences?.baseCurrencyCode ?? null;
  return (
    <ProductForm
      key={userId}
      userId={userId}
      stores={stores}
      initialStoreId={stores.find((store) => store.id === query.store)?.id}
      baseCurrencyCode={baseCurrencyCode}
      // Photos rarely name a currency, so a reading needs the base one to fall back on.
      photoQuota={baseCurrencyCode ? quota : null}
      today={getTodayStart(new Date(), preferences?.timezone)}
      productTypes={types.map(({ key }) => ({ value: key, label: tTypes.has(key) ? tTypes(key) : key }))}
      returnTo={`/${locale}${ROUTES.ordersPending}`}
      action={createOrderAction}
    />
  );
}
