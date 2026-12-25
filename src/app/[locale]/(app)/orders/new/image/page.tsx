import { redirect } from "next/navigation";
import { ROUTES } from "@/lib/constants";
import { SHARE_SOURCE_PARAM, SHARE_STASH_PARAM } from "@/lib/pwa/shareStash";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * The photo reading lives in the purchase form. This address stays because installed service workers,
 * home screen shortcuts and the iOS Shortcut keep opening it, with the markers the form needs to pick
 * shared photos up.
 */
export default async function ImageIntakePage({ params, searchParams }: Props) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const kept = new URLSearchParams();
  for (const name of [SHARE_SOURCE_PARAM, SHARE_STASH_PARAM]) {
    const value = [query[name]].flat()[0];
    if (value) kept.set(name, value);
  }
  redirect(`/${locale}${ROUTES.ordersNew}${kept.size ? `?${kept}` : ""}`);
}
