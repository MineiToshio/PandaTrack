"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import AlertBanner from "@/components/modules/AlertBanner";
import { getFreshBrowserSession, isAuthSessionStorageEvent } from "@/lib/auth/authSessionChanges";
import { clearManualPrefillStash } from "@/lib/imageIntake/manualPrefillStash";

type Props = {
  userId: string;
  children: (discardDraft: () => void) => ReactNode;
};

export default function OrderDraftAccountBoundary({ userId, children }: Props) {
  const t = useTranslations("orders.create");
  const [mountedUserId] = useState(userId);
  const [discarded, setDiscarded] = useState(false);
  const accountChanged = userId !== mountedUserId;

  const discardDraft = useCallback(() => {
    clearManualPrefillStash();
    setDiscarded(true);
  }, []);

  useEffect(() => {
    if (accountChanged) clearManualPrefillStash();
    if (discarded || accountChanged) return;
    let generation = 0;

    async function checkAccount() {
      const request = ++generation;
      try {
        const { data, error } = await getFreshBrowserSession();
        if (request === generation && !error && data?.user.id !== mountedUserId) discardDraft();
      } catch {
        // The submit action still checks the session when the browser cannot revalidate.
      }
    }

    function handleStorage(event: StorageEvent) {
      if (isAuthSessionStorageEvent(event)) void checkAccount();
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") void checkAccount();
    }

    function handlePageShow(event: PageTransitionEvent) {
      if (event.persisted) void checkAccount();
    }

    window.addEventListener("storage", handleStorage);
    window.addEventListener("pageshow", handlePageShow);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      generation++;
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("pageshow", handlePageShow);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [accountChanged, discarded, discardDraft, mountedUserId]);

  if (discarded || accountChanged) {
    return (
      <AlertBanner tone="destructive">
        {t("draftAccountChanged")}
      </AlertBanner>
    );
  }

  return children(discardDraft);
}
