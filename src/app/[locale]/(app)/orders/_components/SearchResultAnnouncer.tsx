"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

/**
 * Says how many products a search found, for a screen reader whose focus stays in the search box.
 *
 * The region mounts empty and is filled a tick later on purpose: the list arrives by swapping a
 * Suspense boundary, and a live region that is inserted already holding its text is not reliably
 * announced. Filling an existing region is.
 */
export default function SearchResultAnnouncer({ count }: { count: number }) {
  const t = useTranslations("orderListing");
  const message = t("storeView.search.results", { count });
  const [announced, setAnnounced] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setAnnounced(message), 0);
    return () => window.clearTimeout(timer);
  }, [message]);

  return (
    <p className="sr-only" role="status">
      {announced}
    </p>
  );
}
