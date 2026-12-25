"use client";

import { AlertTriangle, HandCoins, Loader2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { productDetailHref } from "@/app/[locale]/(app)/orders/_utils/productListing";
import Button from "@/components/core/Button/Button";
import Skeleton from "@/components/core/Skeleton";
import { Modal } from "@/components/modules/Modal";
import {
  evaluateDraft,
  setDraftAmount,
  setDraftDate,
  toggleDraftProduct,
  type PayDraftIssue,
  type SkippedProduct,
  type SkippedReason,
} from "@/lib/orders/payProductsDraft";
import type { StoreFigure } from "@/lib/orders/payProductsShownStore";
import { cn } from "@/lib/styles";
import { payRowIds } from "./PayProductRow";
import PayProductsBar, { type BarMessage } from "./PayProductsBar";
import PayProductsList from "./PayProductsList";
import type { PayLoadError, PayNotice, PayPhase, PayProductsController, PayScreen } from "./payProductsController";
import { createMoneyFormatter, formatNames } from "./payProductsFormat";

const SKELETON_ROWS = [72, 54, 64, 48, 60, 40];

/** Shown with the list on screen; every other phase is a short question over the page. */
const LIST_PHASES = new Set<PayPhase>(["loading", "editing", "saving"]);

const PANEL_ALIGNMENT = "[&>header]:px-4 [&>header]:pb-3";
/** The whole phone screen, minus the keyboard, and measurable so the bar can react to it. */
const FULL_SCREEN_ON_PHONES = cn(
  "max-md:[--sheet-max-height:100dvh] max-md:h-[var(--sheet-viewport-height,100dvh)] max-md:[border-radius:0] max-md:[border-top:0]",
  "max-md:pt-[env(safe-area-inset-top)] max-md:[container:pay-sheet/size] max-md:[&>header]:pt-4",
  "[@container_pay-sheet_(max-height:500px)]:[&>header]:pt-2 [@container_pay-sheet_(max-height:500px)]:[&>header]:pb-1",
  "[@container_pay-sheet_(max-height:500px)]:[&>header>span]:hidden [@container_pay-sheet_(max-height:500px)]:[&>header_p]:hidden",
);

/**
 * A centered dialog moves up by half of whatever it grows. Rows can still arrive under an opening
 * from the list, so its top edge is pinned where it was first painted and it only grows downward.
 */
const PANEL_TOP = "--pay-panel-top";
const PINNED_TOP =
  "md:self-start md:mt-[var(--pay-panel-top,24px)] md:max-h-[calc(100vh-56px-var(--pay-panel-top,24px))]";
/** The dialog container's own padding, already between the viewport and the panel's margin. */
const DIALOG_GUTTER_PX = 16;

const rowSelector = (productId: string) => `[data-product-id="${CSS.escape(productId)}"]`;

type PayProductsModalProps = { controller: PayProductsController };

/** Every phase of paying a store, in one modal that never unmounts between them. */
export default function PayProductsModal({ controller }: PayProductsModalProps) {
  const { screen, isOpen } = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  if (!screen) return null;
  return <PayProductsDialog controller={controller} screen={screen} isOpen={isOpen} />;
}

function PayProductsDialog({
  controller,
  screen,
  isOpen,
}: PayProductsModalProps & { screen: PayScreen; isOpen: boolean }) {
  const t = useTranslations("payProducts");
  const locale = useLocale();
  const baseId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const answerRef = useRef<HTMLButtonElement>(null);
  /** Where the collector was, to put them back after a question. */
  const placeRef = useRef<{ scrollTop: number; focusedId: string | null } | null>(null);
  /** What the screen gives the focus to on opening. The dialog asks for it after it is painted. */
  const initialFocusRef = useRef<HTMLElement | null>(null);
  const focusedRowRef = useRef<{ element: HTMLElement; productId: string } | null>(null);
  const { phase, store, draft, request } = screen;
  const showsList = LIST_PHASES.has(phase);
  const isReady = showsList && store !== null && draft !== null && phase !== "loading";
  const isPinned = isReady && store.isFromList;
  const dateId = `${baseId}-date`;

  const view = useMemo(() => (store && draft ? evaluateDraft(draft, store) : null), [store, draft]);
  const formatMoney = useMemo(() => createMoneyFormatter(store, locale), [store, locale]);

  const getScroller = () => contentRef.current?.parentElement ?? null;
  const focusElement = (id: string) => document.getElementById(id)?.focus({ preventScroll: true });

  // Keyboard and screen reader follow the phase: a question takes the focus, and answering it gives
  // back the exact spot in the list.
  const previousPhaseRef = useRef<PayPhase | null>(null);
  useLayoutEffect(() => {
    const previousPhase = previousPhaseRef.current;
    previousPhaseRef.current = isOpen ? phase : null;
    if (!isOpen) {
      initialFocusRef.current = null;
      focusedRowRef.current = null;
    }
    if (!isOpen || previousPhase === phase) return;
    if (phase === "loading") {
      placeRef.current = null;
      return;
    }
    if (!LIST_PHASES.has(phase)) {
      answerRef.current?.focus({ preventScroll: true });
      return;
    }
    if (phase !== "editing" || previousPhase === "saving") return;
    const place = placeRef.current;
    const scroller = getScroller();
    if (place && scroller) {
      scroller.scrollTop = place.scrollTop;
      if (place.focusedId && document.getElementById(place.focusedId)) {
        focusElement(place.focusedId);
        return;
      }
    }
    const firstTicked = draft?.lines[0]?.productId;
    const target = firstTicked
      ? document.getElementById(payRowIds(baseId, firstTicked).check)
      : contentRef.current?.querySelector<HTMLElement>('input[type="checkbox"]');
    target?.focus({ preventScroll: Boolean(place) });
    if (previousPhase === null) initialFocusRef.current = target ?? null;
  }, [isOpen, phase, draft, baseId]);

  useLayoutEffect(() => {
    const panel = contentRef.current?.closest<HTMLElement>('[role="dialog"]');
    if (!isOpen || !isPinned || !panel || panel.style.getPropertyValue(PANEL_TOP)) return;
    const top = (window.innerHeight - panel.offsetHeight) / 2 - DIALOG_GUTTER_PX;
    // Relative to the window, so resizing it keeps the proportion.
    panel.style.setProperty(PANEL_TOP, `${(Math.max(0, top) / window.innerHeight) * 100}vh`);
  }, [isOpen, isPinned]);

  // A product that stops being payable, or is unticked, loses its fields. The focus stays in its row,
  // which says what happened, and never lands on the control of another product.
  useLayoutEffect(() => {
    const focused = focusedRowRef.current;
    if (!focused || focused.element.isConnected || document.activeElement !== document.body) return;
    focusedRowRef.current = null;
    const row = contentRef.current?.querySelector<HTMLElement>(rowSelector(focused.productId));
    (row ?? contentRef.current)?.focus({ preventScroll: true });
  }, [store]);

  const handleListFocus = (event: FocusEvent<HTMLDivElement>) => {
    const productId = event.target.closest<HTMLElement>("[data-product-id]")?.dataset.productId;
    focusedRowRef.current = productId ? { element: event.target, productId } : null;
  };

  const handleRetryRefresh = () => {
    // The button goes away with the press.
    saveRef.current?.focus({ preventScroll: true });
    controller.retryRefresh();
  };

  // The date was refused by the server: take the collector to the one thing to change.
  const isDateRefused = phase === "editing" && screen.notice?.kind === "dateRefused";
  useEffect(() => {
    if (isDateRefused) document.getElementById(dateId)?.focus({ preventScroll: true });
  }, [isDateRefused, dateId]);

  const rememberPlace = () => {
    if (!showsList) return;
    placeRef.current = {
      scrollTop: getScroller()?.scrollTop ?? 0,
      focusedId: document.activeElement?.id || null,
    };
  };

  const handleClose = () => {
    rememberPlace();
    controller.requestClose();
  };

  const handleOpenDetail = (href: string) => {
    rememberPlace();
    controller.requestClose(href);
  };

  const focusProblem = (issue: PayDraftIssue) => {
    switch (issue.kind) {
      case "line": {
        const row = contentRef.current?.querySelector(rowSelector(issue.productId));
        row?.querySelector<HTMLElement>('input[type="text"]')?.focus();
        return;
      }
      case "nothingSelected":
      case "totalTooHigh":
        contentRef.current?.querySelector<HTMLElement>('input[type="checkbox"]')?.focus();
        return;
      default:
        focusElement(dateId);
    }
  };

  const handleSave = () => {
    rememberPlace();
    const issue = view?.issue ?? null;
    // Flushed so the focus can move inside the same tap: a phone only opens its keyboard then.
    const outcome = flushSync(() => controller.save());
    if (outcome === "sent") saveRef.current?.focus({ preventScroll: true });
    if (outcome === "invalid" && issue) focusProblem(issue);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.repeat || phase !== "editing") return;
    event.preventDefault();
    handleSave();
  };

  const describeIssue = (issue: PayDraftIssue): string => {
    switch (issue.kind) {
      case "line":
        return t("issue.line", { name: issue.name });
      case "totalTooHigh":
        return t("issue.totalTooHigh", { amount: formatMoney(issue.maxMinor, view?.currencyCode ?? "") });
      case "dateBeforePurchase":
        return t("issue.dateBeforePurchase", { count: issue.count, name: issue.name });
      default:
        return t(`issue.${issue.kind}`);
    }
  };

  const describeSkipped = (skipped: SkippedProduct[]): string => {
    const byReason = new Map<SkippedReason, string[]>();
    for (const { name, reason } of skipped) byReason.set(reason, [...(byReason.get(reason) ?? []), name]);
    return [...byReason]
      .map(([reason, names]) =>
        t("notMarked", { names: formatNames(names, locale), reason: t(`notMarkedReason.${reason}`) }),
      )
      .join(" ");
  };

  const describeNotice = (notice: PayNotice): string => {
    switch (notice.kind) {
      case "notMarked":
        return describeSkipped(notice.skipped);
      case "changed":
        return [
          t("changed", { names: formatNames(notice.names, locale) }),
          ...(notice.skipped.length > 0 ? [describeSkipped(notice.skipped)] : []),
        ].join(" ");
      default:
        return t(notice.kind);
    }
  };

  const describeLoadError = (error: PayLoadError): string => {
    switch (error.kind) {
      case "read":
        return t("loadError");
      case "nothingToPay":
        return t("nothingToPay");
      case "undo":
        return t("undoFailed");
      case "undoChanged":
        return error.name ? t("undoChanged", { name: error.name }) : t("undoChangedSome");
      case "undoMissing":
        return t("undoMissing");
      case "signedOut":
        return t("sessionEnded");
      case "unverified":
        return t("unverified");
    }
  };

  const issue = view?.issue ?? null;
  // A row explains its own amount while it is being typed; the bar speaks up on saving, or at once
  // for what no row can show.
  const showsIssue =
    issue !== null && (screen.hasTriedSaving || issue.kind === "dateBeforePurchase" || issue.kind === "totalTooHigh");
  const message: BarMessage | null = screen.notice
    ? {
        text: describeNotice(screen.notice),
        tone: ["notSaved", "earlierNotSaved", "signedOut", "dateRefused"].includes(screen.notice.kind)
          ? "error"
          : "info",
      }
    : showsIssue
      ? { text: describeIssue(issue), tone: "error" }
      : null;
  const isDateProblem = isDateRefused || (showsIssue && issue.kind.startsWith("date"));

  if (!showsList) {
    const { title, body, footer } = renderQuestion();
    return (
      <Modal
        isOpen={isOpen}
        onClose={handleClose}
        title={title}
        icon={
          phase === "conflict" ? (
            <AlertTriangle size={24} />
          ) : phase === "checking" ? undefined : (
            <HandCoins size={24} />
          )
        }
        tone={phase === "conflict" ? "warning" : "default"}
        initialFocusRef={initialFocusRef}
        role={phase === "confirmExit" || phase === "conflict" ? "alertdialog" : "dialog"}
        className="[&>header]:px-4 md:[&>header]:px-6"
        bodyClassName="px-4 pb-4 md:px-6"
        footer={footer}
      >
        {body}
      </Modal>
    );
  }

  function renderQuestion(): { title: string; body: ReactNode; footer: ReactNode } {
    const actions = (children: ReactNode) => (
      <div className="flex justify-end gap-2.5 px-4 pt-3 pb-4 md:px-6 max-md:[&>*]:flex-1">{children}</div>
    );
    const text = (content: ReactNode) => (
      <p role="status" className="[font-size:var(--text-body)] [color:var(--text-primary)]">
        {content}
      </p>
    );
    if (phase === "confirmExit") {
      return {
        title: t("exitTitle"),
        body: text(t("exitBody")),
        footer: actions(
          <>
            <Button variant="secondary" onClick={controller.leave}>
              {t("leave")}
            </Button>
            <Button ref={answerRef} onClick={controller.stay}>
              {t("stay")}
            </Button>
          </>,
        ),
      };
    }
    if (phase === "conflict") {
      return {
        title: t("conflictTitle"),
        body: (
          <>
            {text(t("conflictIntro"))}
            <ul className="mt-3 grid gap-2">
              {screen.conflicts.map((conflict) => (
                <li key={conflict.productId} className="[font-size:var(--text-body)] [line-height:1.25rem]">
                  <span className="[font-weight:var(--font-weight-medium-body)] [overflow-wrap:anywhere] [color:var(--text-primary)]">
                    {conflict.name}
                  </span>
                  <span className="block [font-size:var(--text-caption)] [color:var(--text-secondary)]">
                    {t(`conflict.${conflict.reason}`)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ),
        footer: actions(
          <Button ref={answerRef} onClick={controller.review}>
            {t("review")}
          </Button>,
        ),
      };
    }
    if (phase === "checking") {
      return {
        title: t("title"),
        body: (
          <div className="flex items-start gap-3">
            <Loader2
              size={20}
              aria-hidden
              className="mt-0.5 shrink-0 animate-spin [color:var(--accent)] motion-reduce:animate-none"
            />
            <p role="status" className="[font-size:var(--text-body)] [color:var(--text-primary)]">
              {screen.isEarlierPayment ? t("checkingPrevious") : t("checking")}
              {screen.isSlow && ` ${t("slow")}`}
            </p>
          </div>
        ),
        footer: actions(
          <Button ref={answerRef} variant="secondary" onClick={handleClose}>
            {t("leaveChecking")}
          </Button>,
        ),
      };
    }
    const error = screen.loadError ?? { kind: "read" as const };
    const canRetry = error.kind === "read" || error.kind === "undo" || error.kind === "unverified";
    return {
      title: t("title"),
      body: text([screen.notice && describeNotice(screen.notice), describeLoadError(error)].filter(Boolean).join(" ")),
      footer: actions(
        <>
          <Button ref={canRetry ? undefined : answerRef} variant="secondary" onClick={handleClose}>
            {t("close")}
          </Button>
          {canRetry && (
            <Button ref={answerRef} onClick={controller.retryLoad}>
              {t("retry")}
            </Button>
          )}
        </>,
      ),
    };
  }

  const isSaving = phase === "saving";
  const storeName = store?.store.name ?? request.storeName;
  const refreshProblemText =
    screen.refresh === "failed"
      ? t("refreshFailed")
      : // Said already when it was the payment that found the session gone.
        screen.refresh === "signedOut" && screen.notice?.kind !== "signedOut"
        ? t("sessionEnded")
        : null;

  // What was received with no payment recorded is not debt: it is named apart from what is owed.
  function describeBalances(figures: StoreFigure[]): string {
    const describe = (key: "owed" | "unrecorded", field: "owedMinor" | "unrecordedMinor"): string[] => {
      const amounts = figures
        .filter((figure) => figure[field] > 0)
        .map((figure) => formatMoney(figure[field], figure.currencyCode));
      return amounts.length > 0 ? [` · ${t(key, { amounts: formatNames(amounts, locale) })}`] : [];
    };
    return [...describe("owed", "owedMinor"), ...describe("unrecorded", "unrecordedMinor")].join("");
  }

  function renderSubtitle(): ReactNode {
    if (!isReady || !store) return storeName;
    if (store.areFiguresKnown) return `${storeName}${describeBalances(store.figures)}`;
    // Not to be read yet: it only holds the room the figures will take, so nothing moves below.
    return (
      <>
        {storeName}
        <span className="invisible">{describeBalances(store.reservedFigures)}</span>
      </>
    );
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t("title")}
      subtitle={renderSubtitle()}
      icon={
        screen.refresh === "slow" ? (
          <Loader2 size={24} className="animate-spin motion-reduce:animate-none" />
        ) : (
          <HandCoins size={24} />
        )
      }
      size="lg"
      initialFocusRef={initialFocusRef}
      className={cn(
        PANEL_ALIGNMENT,
        FULL_SCREEN_ON_PHONES,
        isReady && store.hasSearch && "md:h-[min(760px,calc(100vh-80px))]",
        isPinned && PINNED_TOP,
      )}
      bodyClassName="px-0 pt-0 pb-0 [scroll-padding-top:7rem] md:px-0"
      footer={
        isReady && view ? (
          <div onKeyDown={handleKeyDown}>
            <PayProductsBar
              dateId={dateId}
              count={view.count}
              total={formatMoney(view.totalMinor, view.currencyCode)}
              message={message}
              refreshProblem={
                refreshProblemText === null
                  ? null
                  : {
                      text: refreshProblemText,
                      onRetry: screen.refresh === "failed" ? handleRetryRefresh : undefined,
                    }
              }
              isDateProblem={isDateProblem}
              paymentDate={draft.paymentDate}
              today={store.today}
              locale={locale}
              isSaving={isSaving}
              saveRef={saveRef}
              onDateChange={(day) => controller.editDraft((current) => setDraftDate(current, day))}
              onCancel={handleClose}
              onSave={handleSave}
            />
          </div>
        ) : undefined
      }
    >
      <div
        ref={contentRef}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onFocus={handleListFocus}
        inert={isSaving}
        className="outline-none"
      >
        {/* Always mounted, because a live region is only read out when its text changes. */}
        {isReady && (
          <p role="status" className="sr-only">
            {screen.refresh === "slow" ? t("loading") : refreshProblemText}
          </p>
        )}
        {isReady && view ? (
          <PayProductsList
            baseId={baseId}
            store={store}
            draft={draft}
            view={view}
            query={screen.query}
            heldRows={screen.heldRows}
            isLoadingMore={store.isUnread && refreshProblemText === null}
            locale={locale}
            formatMoney={formatMoney}
            getDetailHref={(productId) => productDetailHref(locale, { id: productId, storeId: store.store.id })}
            onQueryChange={controller.setQuery}
            onToggle={(productId) =>
              controller.editDraft((current, { products }) => toggleDraftProduct(current, products, productId))
            }
            onAmountChange={(productId, raw) =>
              controller.editDraft((current) => setDraftAmount(current, productId, raw))
            }
            onAmountDone={() => saveRef.current?.focus({ preventScroll: true })}
            onOpenDetail={handleOpenDetail}
          />
        ) : (
          <div role="status" aria-busy="true" className="px-4 pb-6">
            <span className="sr-only">{t("loading")}</span>
            {SKELETON_ROWS.map((width) => (
              <div key={width} className="flex min-h-16 items-center gap-3 [border-bottom:1px_solid_var(--border)]">
                <Skeleton width={20} height={20} />
                <span className="grid flex-1 gap-2">
                  <Skeleton variant="text" height={14} width={`${width}%`} />
                  <Skeleton variant="text" height={11} width="28%" />
                </span>
                <Skeleton width={64} height={16} />
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
