"use client";

import { useCallback, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import posthog from "posthog-js";
import { AlertTriangle, Check, Info, NotebookPen, Plus, ShoppingCart } from "lucide-react";
import BackNavLink from "@/components/core/BackNavLink";
import Button from "@/components/core/Button/Button";
import DatePickerInput from "@/components/core/DatePickerInput";
import FieldErrorMsg from "@/components/core/FieldErrorMsg";
import Input from "@/components/core/Input";
import Select from "@/components/core/Select";
import Textarea from "@/components/core/Textarea";
import AlertBanner from "@/components/modules/AlertBanner";
import { AsideSummary, AsideSummaryRow } from "@/components/modules/AsideSummary";
import { useProgressionFeedback } from "@/contexts/ProgressionFeedbackContext";
import { useToast } from "@/contexts/ToastContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import {
  ALLOWED_COLLECTOR_BASE_CURRENCY_CODES,
  isAllowedCollectorBaseCurrency,
} from "@/lib/catalog/collectorCountries";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import { formatAmountSymbolOnly, formatCentsForInput } from "@/lib/currency";
import { parseRateInput, sanitizeDecimalInput, sanitizeRateInput } from "@/lib/decimalInput";
import {
  domainDateToIsoString,
  formatDomainDate,
  toDomainDate,
  toLocalIsoDateString,
  utcDomainDateToLocal,
} from "@/lib/domainDate";
import { fetchTodayRate } from "@/lib/fx/exchangeRates";
import { deriveIntakeFill, formatPhotoAmount, reformatPhotoInput } from "@/lib/imageIntake/intakeFormFill";
import type { ImageIntakeQuotaSnapshot } from "@/lib/imageIntake/quota";
import { parseDecimalToMinorUnits } from "@/lib/money/parseDecimalToMinorUnits";
import { trackBalanceWrite } from "@/lib/orders/balanceWrites";
import { createAttemptKey } from "@/lib/orders/paymentAttempt";
import { exchangeRateSchema } from "@/lib/orders/orderValidation";
import { defaultEditedTotal } from "@/lib/orders/productAllocation";
import { describeUnpricedShare, findUncoveredLines, isZeroTotalWithPrices } from "@/lib/orders/productPricing";
import { cn } from "@/lib/styles";
import type { OrderActionResult } from "../../_actions/orderActions";
import DiscrepancyModal from "./DiscrepancyModal";
import { focusFirstInvalidField } from "./focusFirstInvalidField";
import FxRateAttribution from "./FxRateAttribution";
import OrderDeliveryRangeField from "./OrderDeliveryRangeField";
import OrderDraftAccountBoundary from "./OrderDraftAccountBoundary";
import OrderItemsGrid, { createEmptyRow, type ItemRow, type ItemRowErrors, type PaidCells } from "./OrderItemsGrid";
import OrderItemsMobileList from "./OrderItemsMobileList";
import OrderStoreField from "./OrderStoreField";
import PaidAmountField from "./PaidAmountField";
import PhotoIntakePanel from "./photoIntake/PhotoIntakePanel";
import type { PhotoReading } from "./photoIntake/usePhotoReading";
import { Field, FIELD_HELPER_CLASS, fieldErrorId, FormSection, TotalField } from "./ProductFormParts";
import { useIntakeDraft, type IntakeField } from "./useIntakeDraft";
import { NOTHING_PAID, usePaidColumn, type PaidEntry } from "./usePaidColumn";

type ProductEdit = {
  id: string;
  storeId: string;
  purchaseDate: Date;
  expectedDeliveryFrom: Date | null;
  expectedDeliveryTo: Date | null;
  currencyCode: string;
  exchangeRate: number | null;
  lineTotal: number;
  name: string;
  quantity: number;
  unitPrice: number | null;
  productTypeKey: string | null;
  note: string | null;
  /** Already paid against the product: the total cannot go below it. */
  paid: number;
};

type StoreOption = { id: string; name: string; logoUrl?: string | null };

type Props = {
  userId: string;
  returnTo: string;
  stores: StoreOption[];
  initialStoreId?: string;
  productTypes: { value: string; label: string }[];
  baseCurrencyCode: string | null;
  today: Date;
  product?: ProductEdit;
  /** Photos left to read. Only a new purchase offers photos, and only with a base currency. */
  photoQuota?: ImageIntakeQuotaSnapshot | null;
  action: (previous: OrderActionResult | null, form: FormData) => Promise<OrderActionResult>;
};

type RowErrors = Record<string, ItemRowErrors>;

type FieldErrors = {
  store?: string;
  currency?: string;
  rate?: string;
  date?: string;
  range?: string;
  items?: string;
  total?: string;
  paid?: string;
  paymentDate?: string;
};

const isoToLocalDate = (iso: string) => utcDomainDateToLocal(new Date(`${iso}T00:00:00.000Z`));
/** The stored precision is six decimals, but "3.5" is what belongs in a field a person reads. */
const formatRateForInput = (rate: number) => String(Number(rate.toFixed(6)));

/**
 * The form of a new purchase, by hand and with photos, and the one that edits a single product. Both
 * share the same pieces as every other form in Orders: outlined section cards with an accent title, a
 * summary aside on desktop and a sticky action bar on mobile.
 */
export default function ProductForm(props: Props) {
  if (props.product) return <ProductFormContent {...props} />;
  return (
    <OrderDraftAccountBoundary userId={props.userId}>
      {(discardDraft) => <ProductFormContent {...props} onAccountChanged={discardDraft} />}
    </OrderDraftAccountBoundary>
  );
}

function ProductFormContent({
  userId,
  returnTo,
  stores,
  initialStoreId,
  productTypes,
  baseCurrencyCode,
  today,
  product,
  photoQuota = null,
  action,
  onAccountChanged,
}: Props & { onAccountChanged?: () => void }) {
  const t = useTranslations("orders.products");
  const tValidation = useTranslations("orders.validation");
  const tErrors = useTranslations("orders.error");
  const locale = useLocale();
  const router = useRouter();
  const isMobile = useIsMobile();
  const { announceProgression } = useProgressionFeedback();
  const { addToast } = useToast();
  const formRef = useRef<HTMLFormElement>(null);
  const rowCounter = useRef(1);
  /** The last save sent. The same content goes again under the same key, so it is stored once. */
  const lastSave = useRef<{ content: string; key: string } | null>(null);
  const isEdit = Boolean(product);

  const [storeOptions, setStoreOptions] = useState(stores);
  const [storeId, setStoreId] = useState(product?.storeId ?? initialStoreId ?? null);
  const [currency, setCurrency] = useState(product?.currencyCode ?? baseCurrencyCode ?? "");
  const [exchangeRate, setExchangeRate] = useState(product?.exchangeRate == null ? "" : String(product.exchangeRate));
  const [purchaseDate, setPurchaseDate] = useState<Date | null>(() =>
    utcDomainDateToLocal(product?.purchaseDate ?? today),
  );
  const [from, setFrom] = useState(() =>
    product?.expectedDeliveryFrom ? utcDomainDateToLocal(product.expectedDeliveryFrom) : null,
  );
  const [to, setTo] = useState(() =>
    product?.expectedDeliveryTo ? utcDomainDateToLocal(product.expectedDeliveryTo) : null,
  );
  const [rows, setRows] = useState<ItemRow[]>(() =>
    product
      ? [
          {
            rowId: "row-1",
            id: product.id,
            name: product.name,
            quantity: String(product.quantity),
            productTypeKey: product.productTypeKey ?? "",
            unitPrice: product.unitPrice === null ? "" : formatCentsForInput(product.unitPrice, product.currencyCode),
          },
        ]
      : [createEmptyRow("row-1")],
  );
  const [enteredTotal, setEnteredTotal] = useState<string | null>(null);
  const [pendingEdit, setPendingEdit] = useState<FormData | null>(null);
  const intake = useIntakeDraft(initialStoreId ? ["store"] : []);
  const { reading } = intake;
  const [isReadingPhotos, setIsReadingPhotos] = useState(false);
  const [isRateTyped, setIsRateTyped] = useState(false);
  const [rateLookup, setRateLookup] = useState<{ pair: string; date: string | null } | null>(null);
  const [paymentDate, setPaymentDate] = useState<Date | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [rowErrors, setRowErrors] = useState<RowErrors>({});
  /** A save was refused over a total that does not fit the prices. What to mark is derived live below. */
  const [showUncovered, setShowUncovered] = useState(false);
  /** Counts refused saves, so the focus moves once the errors they raised are on screen. */
  const [refusedSaves, setRefusedSaves] = useState(0);
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  function nextRowId() {
    rowCounter.current += 1;
    return `row-${rowCounter.current}`;
  }

  useEffect(() => {
    if (refusedSaves) focusFirstInvalidField(formRef.current);
  }, [refusedSaves]);

  const editRow = rows[0];
  // A row the photos brought always counts, even without a name: it is a product still to be named.
  const isBlankRow = (row: ItemRow) => !row.name.trim() && !row.unitPrice.trim() && !intake.readRowIds.has(row.rowId);
  const filledRows = rows.filter((row) => !isBlankRow(row));
  const products = (isEdit ? rows : filledRows).map((row) => ({
    key: row.rowId,
    name: row.name.trim(),
    unitPrice: parseDecimalToMinorUnits(row.unitPrice, currency),
    isBlank: !row.unitPrice.trim(),
    quantity: Number(row.quantity),
  }));
  const editPrice = products[0]?.unitPrice ?? null;
  const editQuantity = products[0]?.quantity;
  const isCounted = (item: (typeof products)[number]) => Number.isSafeInteger(item.quantity) && item.quantity >= 1;
  const isPriced = (item: (typeof products)[number]) => item.unitPrice !== null && isCounted(item);
  const calculatedTotal = products.reduce((sum, item) => sum + (item.quantity || 0) * (item.unitPrice ?? 0), 0);
  const readTotal = reading?.fill.totalMinor ?? null;
  // What the photos say stands on its own when the prices do not add up to it.
  const usesReadTotal =
    reading !== null &&
    (enteredTotal !== null ||
      reading.fill.isTotalFixed ||
      products.some((item) => item.isBlank && intake.readRowIds.has(item.key)));
  const explicitTotal = isEdit || usesReadTotal;
  const keptRowsCost = products.reduce(
    (sum, item) => (reading?.keptRowIds.has(item.key) ? sum + (item.quantity || 0) * (item.unitPrice ?? 0) : sum),
    0,
  );
  const defaultTotal = product
    ? defaultEditedTotal(product, editPrice, editQuantity)
    : usesReadTotal
      ? readTotal === null
        ? null
        : readTotal + keptRowsCost
      : calculatedTotal;
  const lineCost = enteredTotal ?? (defaultTotal === null ? "" : formatPhotoAmount(defaultTotal, currency));
  const total =
    enteredTotal === null ? (defaultTotal ?? calculatedTotal) : (parseDecimalToMinorUnits(enteredTotal, currency) ?? 0);
  const paid = usePaidColumn({
    products: products.map(({ key, unitPrice, quantity }) => ({ key, unitPrice, quantity })),
    rowIds: rows.map(({ rowId }) => rowId),
    totalMinor: total,
    currency,
  });
  const currencyOptions = [
    ...new Set([...(product ? [product.currencyCode] : []), ...ALLOWED_COLLECTOR_BASE_CURRENCY_CODES]),
  ];
  const showsRate = Boolean(currency && baseCurrencyCode && currency !== baseCurrencyCode);
  const lookupPair = reading && showsRate && !isRateTyped ? `${currency}-${baseCurrencyCode}` : null;
  const foundRate = lookupPair && rateLookup?.pair === lookupPair ? rateLookup : null;
  const storeName = storeOptions.find((store) => store.id === storeId)?.name ?? null;
  const money = (minor: number) => (currency ? formatAmountSymbolOnly(minor, currency, locale) : "—");
  const productTypeKeys = productTypes.map(({ value }) => value);
  const productTypeName = (key: string) => productTypes.find(({ value }) => value === key)?.label ?? key;
  const namedRows = rows.filter((row) => row.name.trim());

  // Only a photo brings a total of its own, so only there can a product be left without a price.
  const allowsUnpriced = !isEdit && usesReadTotal;
  const hasReadableTotal = parseDecimalToMinorUnits(lineCost, currency) !== null;
  const hasZeroTotal = !isEdit && hasReadableTotal && isZeroTotalWithPrices(total, products);
  const canShareTotal =
    allowsUnpriced &&
    hasReadableTotal &&
    !hasZeroTotal &&
    products.every((item) => isPriced(item) || (item.isBlank && isCounted(item)));
  const uncoveredKeys = canShareTotal
    ? findUncoveredLines(total, currency, products).map((index) => products[index].key)
    : [];
  const unpricedShare = canShareTotal ? describeUnpricedShare(total, currency, products) : null;
  const isEveryPriceKnown = products.length > 0 && products.every(isPriced);
  // A stated shipping cost counts toward the total: a photo that shows one usually totals with it in.
  const isTotalMismatched =
    !isEdit &&
    usesReadTotal &&
    hasReadableTotal &&
    !hasZeroTotal &&
    isEveryPriceKnown &&
    calculatedTotal !== total &&
    calculatedTotal + (reading?.fill.shippingMinor ?? 0) !== total;

  const readPaid = intake.reading?.filled.has("paid") ? reading?.fill.paid : null;
  const typedCells = paid.entry.kind === "custom" ? paid.entry.cells : {};
  const hasPaidOnRead = [...intake.readRowIds].some((rowId) => typedCells[rowId]?.trim());
  const unreadablePaid = readPaid?.kind === "single" && !intake.isTyped("paid") ? readPaid.unreadable : undefined;
  const combinedPayments =
    readPaid?.kind === "dated" ? (paid.entry.kind === "dated" ? 0 : readPaid.payments.length) : (readPaid?.count ?? 0);
  const asksPaymentDate = Boolean(readPaid) && paid.entry.kind !== "dated" && paid.paidMinor > 0;
  const isPaymentDateMissing = readPaid?.kind === "single" && readPaid.isDateInvalid && !paymentDate;
  // Reading never converts: amounts read in one currency stay as numbers in whichever the form has.
  const readCurrencyCode = reading && !reading.fill.currency.isAssumed ? reading.fill.currency.code : null;
  const isReadCurrencyIgnored = readCurrencyCode !== null && readCurrencyCode !== currency;
  const guessMark = (isGuess: boolean | undefined) =>
    isGuess ? { label: t("form.guessed"), hint: t("form.guessedHint") } : undefined;

  useEffect(() => {
    if (!lookupPair || !baseCurrencyCode) return;
    let isCurrent = true;
    void fetchTodayRate(currency, baseCurrencyCode).then((result) => {
      if (!isCurrent) return;
      setRateLookup({ pair: lookupPair, date: result.ok ? result.date : null });
      if (result.ok) setExchangeRate(formatRateForInput(result.rate));
    });
    return () => {
      isCurrent = false;
    };
  }, [lookupPair, currency, baseCurrencyCode]);

  function clearFieldError(field: keyof FieldErrors) {
    setFieldErrors((previous) => (previous[field] ? { ...previous, [field]: undefined } : previous));
  }

  function validate(): boolean {
    const nextErrors: FieldErrors = {};
    const nextRowErrors: RowErrors = {};
    if (!storeId) nextErrors.store = tValidation("storeRequired");
    const rate = parseRateInput(exchangeRate);
    if (showsRate && exchangeRate.trim() && !exchangeRateSchema.safeParse(rate).success)
      nextErrors.rate = t("form.rateInvalid");
    if (!currency) nextErrors.currency = tValidation("currencyRequired");
    if (!purchaseDate) nextErrors.date = tValidation("orderDateRequired");
    if (from && to && from > to) nextErrors.range = tValidation("deliveryToBeforeFrom");

    for (const row of rows) {
      const errors: RowErrors[string] = {};
      const quantity = Number(row.quantity);
      if (!row.name.trim() && (rows.length === 1 || !isBlankRow(row))) errors.name = tValidation("itemNameRequired");
      if (row.name.trim() && (!Number.isSafeInteger(quantity) || quantity < 1))
        errors.quantity = tValidation("itemQuantityTooLow");
      // A stored price cannot be erased, but a product that never had one keeps its other fields editable.
      const priceRequired = product ? product.unitPrice !== null : Boolean(row.name.trim()) && !allowsUnpriced;
      if (!row.unitPrice.trim()) {
        if (priceRequired) errors.unitPrice = tValidation("unitPriceRequired");
      } else if (parseDecimalToMinorUnits(row.unitPrice, currency) === null)
        errors.unitPrice = tValidation("unitPriceInvalid");
      if (Object.keys(errors).length) nextRowErrors[row.rowId] = errors;
    }
    if (!isEdit && !namedRows.length && !nextRowErrors[rows[0]?.rowId ?? ""])
      nextErrors.items = tValidation("itemsRequired");

    if (explicitTotal) {
      const parsed = parseDecimalToMinorUnits(lineCost, currency);
      if (!lineCost.trim()) nextErrors.total = tValidation("totalCostRequired");
      else if (parsed === null || parsed < 0) nextErrors.total = tValidation("totalCostInvalid");
      else if (product && parsed < product.paid)
        nextErrors.total = tValidation("totalBelowPaid", { paid: money(product.paid) });
    }
    const isOutsidePurchase = (date: Date) =>
      toDomainDate(date) > today || (purchaseDate !== null && toDomainDate(date) < toDomainDate(purchaseDate));
    if (unreadablePaid) nextErrors.paid = tValidation("paidInvalid");
    if (asksPaymentDate && (isPaymentDateMissing || (paymentDate && isOutsidePurchase(paymentDate))))
      nextErrors.paymentDate = t("detail.paymentDateInvalid");
    if (
      paid.entry.kind === "dated" &&
      paid.entry.payments.some(({ dateIso }) => dateIso && isOutsidePurchase(isoToLocalDate(dateIso)))
    )
      nextErrors.paid = t("detail.paymentDateInvalid");
    const hasPaidErrors = Boolean(paid.error) || Object.keys(paid.rowErrors).length > 0;

    setFieldErrors(nextErrors);
    setRowErrors(nextRowErrors);
    const isTotalUnfit = hasZeroTotal || uncoveredKeys.length > 0;
    setShowUncovered(isTotalUnfit);
    return (
      Object.values(nextErrors).every((value) => !value) &&
      Object.keys(nextRowErrors).length === 0 &&
      !isTotalUnfit &&
      !hasPaidErrors
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || pendingEdit || isReadingPhotos) return;
    if (!validate()) {
      setRefusedSaves((count) => count + 1);
      return;
    }
    if (!storeId || !purchaseDate) return;
    const lines = isEdit ? rows : filledRows;
    const data = new FormData(event.currentTarget);
    data.set("expectedUserId", userId);
    if (reading) data.set("imageIntakeUsageId", reading.usageId);
    data.set("storeId", storeId);
    const orderDateIso = domainDateToIsoString(toDomainDate(purchaseDate)) ?? "";
    data.set("orderDate", orderDateIso);
    data.set("expectedDeliveryFrom", from ? (domainDateToIsoString(toDomainDate(from)) ?? "") : "");
    data.set("expectedDeliveryTo", to ? (domainDateToIsoString(toDomainDate(to)) ?? "") : "");
    data.set("currencyCode", currency);
    if (isEdit && enteredTotal !== null) data.set("totalConfirmed", "true");
    data.set("totalCost", formatCentsForInput(total, currency));
    if (showsRate && exchangeRate.trim()) data.set("exchangeRate", exchangeRate.trim());
    data.set(
      "items",
      JSON.stringify(
        lines.map((row, index) => ({
          id: product?.id,
          name: row.name.trim(),
          quantity: Number(row.quantity),
          unitPrice: row.unitPrice,
          productTypeKey: row.productTypeKey || null,
          position: index + 1,
        })),
      ),
    );
    if (!isEdit) {
      appendPayments(data, orderDateIso);
      const content = JSON.stringify([...data.entries()]);
      if (lastSave.current?.content !== content) lastSave.current = { content, key: createAttemptKey() };
      data.set("submissionKey", lastSave.current.key);
    }
    setServerError(null);
    const pricingChanged = product
      ? editPrice !== null &&
        (editPrice !== product.unitPrice || editQuantity !== product.quantity || total !== product.lineTotal)
      : isTotalMismatched;
    if (pricingChanged && total !== calculatedTotal) {
      posthog.capture(POSTHOG_EVENTS.ORDER.DISCREPANCY_MODAL_OPENED);
      setPendingEdit(data);
      return;
    }
    savePurchase(data);
  }

  /** The split travels only when the column states it. Otherwise the server makes it and marks it. */
  function appendPayments(data: FormData, orderDateIso: string) {
    const positions = new Map(products.map(({ key }, index) => [key, index + 1]));
    const toLines = (lines: { id: string; amountMinor: number }[]) =>
      lines.map(({ id, amountMinor }) => ({ position: positions.get(id) ?? 0, amountMinor }));
    if (paid.entry.kind === "dated") {
      const { payments } = paid.entry;
      data.set(
        "payments",
        JSON.stringify(
          payments.map(({ amountMinor, dateIso }, index) => ({
            amount: amountMinor,
            paymentDate: dateIso ?? orderDateIso,
            lines: paid.isExact && paid.datedLines ? toLines(paid.datedLines[index]) : undefined,
          })),
        ),
      );
      return;
    }
    if (paid.paidMinor <= 0) return;
    data.set("initialPaymentAmount", formatCentsForInput(paid.paidMinor, currency));
    if (asksPaymentDate && paymentDate) data.set("initialPaymentDate", toLocalIsoDateString(paymentDate));
    if (paid.isExact) data.set("initialPaymentLines", JSON.stringify(toLines(paid.lines)));
  }

  function handleDiscrepancy(confirmed: boolean) {
    setPendingEdit(null);
    posthog.capture(POSTHOG_EVENTS.ORDER.DISCREPANCY_RESOLVED, {
      resolution: confirmed ? "kept_entered" : "cancelled",
    });
    if (confirmed && pendingEdit) savePurchase(pendingEdit);
  }

  function savePurchase(data: FormData) {
    startTransition(async () => {
      try {
        const result = await trackBalanceWrite(action(null, data));
        if (!result.success) {
          if (result.error === "account_changed" && onAccountChanged) {
            onAccountChanged();
            return;
          }
          const fieldError = Object.values(result.fieldErrors ?? {}).flat()[0];
          setServerError(
            fieldError && tValidation.has(fieldError)
              ? tValidation(fieldError)
              : tErrors.has(result.error)
                ? tErrors(result.error)
                : t("formInvalid"),
          );
          return;
        }
        announceProgression(result.progression);
        if (product) {
          router.replace(returnTo);
          return;
        }
        // A new purchase lands on the whole list, never one narrowed to its store: the collector
        // came to add something, not to change what the list shows. The toast says where it went.
        addToast(t("created", { count: filledRows.length }), { variant: "success" });
        router.replace(`/${locale}${ROUTES.ordersPending}`);
      } catch {
        setServerError(t("error"));
      }
    });
  }

  function handleAddRow() {
    setRows((previous) => [...previous, createEmptyRow(nextRowId())]);
  }

  function handleRowsChange(next: ItemRow[]) {
    setRows(next);
    setRowErrors({});
    clearFieldError("items");
  }

  function handleCurrencyChange(next: string) {
    if (next === currency) return;
    const reformat = (raw: string) => reformatPhotoInput(raw, next);
    setRows(rows.map((row) => ({ ...row, unitPrice: reformat(row.unitPrice) })));
    if (enteredTotal !== null) setEnteredTotal(reformat(enteredTotal));
    paid.changeCurrency(next);
    setCurrency(next);
    setExchangeRate("");
    setIsRateTyped(false);
    intake.noteTyped("currency");
    setFieldErrors({});
    setRowErrors({});
    setShowUncovered(false);
  }

  function handleRateChange(value: string) {
    setExchangeRate(sanitizeRateInput(value));
    setIsRateTyped(true);
    clearFieldError("rate");
  }

  function handlePurchaseDateChange(next: Date | null) {
    setPurchaseDate(next);
    intake.noteTyped("date");
    clearFieldError("date");
    clearFieldError("paymentDate");
  }

  function handleTotalChange(next: string) {
    setEnteredTotal(next);
    intake.noteTyped("total");
    clearFieldError("total");
  }

  function handlePaymentDateChange(next: Date | null) {
    setPaymentDate(next);
    clearFieldError("paymentDate");
  }

  function handleEditRowChange(patch: Partial<ItemRow>) {
    if (enteredTotal === null && (patch.unitPrice !== undefined || patch.quantity !== undefined))
      clearFieldError("total");
    setRows((previous) => previous.map((row, index) => (index === 0 ? { ...row, ...patch } : row)));
    setRowErrors({});
  }

  function handleStoreChange(next: string | null) {
    setStoreId(next);
    intake.noteTyped("store");
    clearFieldError("store");
  }

  function handleStoreCreated(store: StoreOption) {
    setStoreOptions((previous) =>
      previous.some((option) => option.id === store.id) ? previous : [...previous, store],
    );
  }

  function handleWindowChange(nextFrom: Date | null, nextTo: Date | null) {
    setFrom(nextFrom);
    setTo(nextTo);
    intake.noteTyped("window");
    clearFieldError("range");
  }

  function handlePaidChange(next: PaidEntry) {
    paid.setEntry(next);
    intake.noteTyped("paid");
    clearFieldError("paid");
  }

  function handlePaidCellChange(rowId: string, value: string) {
    paid.changeCell(rowId, value);
    intake.noteTyped("paid");
    clearFieldError("paid");
  }

  function handleMergeDated() {
    if (paid.entry.kind !== "dated") return;
    const { payments } = paid.entry;
    const lastDay = payments
      .flatMap(({ dateIso }) => dateIso ?? [])
      .sort()
      .at(-1);
    handlePaidChange({
      kind: "free",
      unit: "amount",
      text: formatPhotoAmount(
        payments.reduce((sum, { amountMinor }) => sum + amountMinor, 0),
        currency,
      ),
    });
    setPaymentDate(lastDay ? isoToLocalDate(lastDay) : null);
  }

  function handleUseProductsTotal() {
    handleTotalChange(formatCentsForInput(calculatedTotal, currency));
    posthog.capture(POSTHOG_EVENTS.IMAGE_INTAKE.CALCULATED_TOTAL_USED);
  }

  /** Fills what is empty or came from an earlier reading. What was typed from nothing stays. */
  function handlePhotosRead({ draft, usageId, photoCount }: PhotoReading) {
    const fill = deriveIntakeFill(draft, { photoCount, todayIso: domainDateToIsoString(today) ?? "" });
    const filled = new Set<IntakeField>();
    let hasKeptTyped = false;
    function apply(field: IntakeField, hasValue: boolean, fillField: () => void, resetField: () => void) {
      if (!intake.canFill(field)) hasKeptTyped ||= hasValue;
      else if (hasValue) {
        fillField();
        filled.add(field);
      } else if (intake.isUntouched(field)) resetField();
    }

    const matchedId = storeOptions.find(({ id }) => id === fill.store.matchedStoreId)?.id ?? null;
    apply(
      "store",
      matchedId !== null,
      () => setStoreId(matchedId),
      () => setStoreId(null),
    );
    if (!matchedId && !intake.canFill("store") && fill.store.name) hasKeptTyped = true;

    // A code the app does not handle leaves the field empty: another currency would change the amounts.
    const readCode = fill.currency.code;
    const readCurrency = readCode && isAllowedCollectorBaseCurrency(readCode) ? readCode : "";
    let nextCurrency = currency;
    const changeCurrencyTo = (next: string) => {
      nextCurrency = next;
      if (next === currency) return;
      setCurrency(next);
      setExchangeRate("");
      setIsRateTyped(false);
      paid.changeCurrency(next);
    };
    apply(
      "currency",
      readCode !== null,
      () => changeCurrencyTo(readCurrency),
      () => changeCurrencyTo(baseCurrencyCode ?? ""),
    );
    const { iso } = fill.orderDate;
    apply(
      "date",
      iso !== null,
      () => setPurchaseDate(isoToLocalDate(iso ?? "")),
      () => setPurchaseDate(utcDomainDateToLocal(today)),
    );
    const { fromIso, toIso } = fill.window;
    apply(
      "window",
      fromIso !== null || toIso !== null,
      () => {
        setFrom(fromIso ? isoToLocalDate(fromIso) : null);
        setTo(toIso ? isoToLocalDate(toIso) : null);
      },
      () => {
        setFrom(null);
        setTo(null);
      },
    );
    setEnteredTotal(null);
    if (fill.totalMinor !== null) filled.add("total");

    const readPayment = fill.paid;
    apply(
      "paid",
      readPayment !== null,
      () => {
        if (readPayment?.kind === "dated") paid.setEntry(readPayment);
        else
          paid.setEntry(
            readPayment?.amountMinor == null
              ? NOTHING_PAID
              : { kind: "free", unit: "amount", text: formatPhotoAmount(readPayment.amountMinor, nextCurrency) },
          );
        const day = readPayment?.kind === "single" ? readPayment.dateIso : null;
        setPaymentDate(day ? isoToLocalDate(day) : null);
      },
      () => {
        paid.setEntry(NOTHING_PAID);
        setPaymentDate(null);
      },
    );

    const kept = filledRows
      .filter(({ rowId }) => !intake.readRowIds.has(rowId))
      .map((row) =>
        nextCurrency === currency ? row : { ...row, unitPrice: reformatPhotoInput(row.unitPrice, nextCurrency) },
      );
    const readRows = fill.items.map((item) => ({
      ...createEmptyRow(nextRowId()),
      name: item.name,
      productTypeKey: item.productTypeKey ?? "",
      unitPrice: item.unitPriceMinor === null ? "" : formatPhotoAmount(item.unitPriceMinor, nextCurrency),
    }));
    setRows(kept.length + readRows.length ? [...kept, ...readRows] : [createEmptyRow(nextRowId())]);
    intake.record({
      fill,
      usageId,
      photoCount,
      filled,
      rows: readRows,
      keptRowIds: new Set(kept.map(({ rowId }) => rowId)),
      hasKeptTyped: hasKeptTyped || kept.length > 0,
    });
    setFieldErrors({});
    setRowErrors({});
    setShowUncovered(false);
  }

  /** Takes back what the photos filled. A value the collector corrected is theirs, and stays. */
  function handlePhotosCleared() {
    if (intake.isUntouched("store")) setStoreId(null);
    if (intake.isUntouched("currency")) {
      setCurrency(baseCurrencyCode ?? "");
      setExchangeRate("");
      setIsRateTyped(false);
    }
    if (intake.isUntouched("date")) setPurchaseDate(utcDomainDateToLocal(today));
    if (intake.isUntouched("window")) {
      setFrom(null);
      setTo(null);
    }
    if (intake.isUntouched("paid")) paid.setEntry(NOTHING_PAID);
    setPaymentDate(null);
    setEnteredTotal(null);
    const left = rows.filter((row) => !intake.isRowUntouched(row) && !isBlankRow(row));
    setRows(left.length ? left : [createEmptyRow(nextRowId())]);
    intake.forget();
    setFieldErrors({});
    setRowErrors({});
    setShowUncovered(false);
  }

  const handleReadingChange = useCallback((isReading: boolean) => setIsReadingPhotos(isReading), []);

  const editRowErrors = editRow ? rowErrors[editRow.rowId] : undefined;
  const shownUncoveredKeys = showUncovered ? uncoveredKeys : [];
  const shownRowErrors: RowErrors = { ...rowErrors };
  for (const key of shownUncoveredKeys)
    shownRowErrors[key] = { ...shownRowErrors[key], unitPrice: tValidation("unitPriceRequired") };
  for (const [rowId, message] of Object.entries(paid.rowErrors))
    shownRowErrors[rowId] = { ...shownRowErrors[rowId], paid: message };
  const paidCells: PaidCells = {
    values: paid.cells,
    shares: paid.shares,
    readOnly: paid.entry.kind === "dated",
    onChange: handlePaidCellChange,
  };
  const remainingMinor = Math.max(0, total - paid.paidMinor);
  const totalError =
    fieldErrors.total ??
    (showUncovered && hasZeroTotal
      ? tValidation("totalCostZeroWithPrices")
      : shownUncoveredKeys.length
        ? tValidation("unpricedNotCovered")
        : undefined);
  const submitLabel = busy ? t("form.saving") : t("save");

  return (
    // Width and horizontal padding come from the app shell `<main>`.
    <div className="space-y-4 pb-[calc(76px+env(safe-area-inset-bottom))] md:pb-0">
      <BackNavLink href={returnTo}>{t("backToOrders")}</BackNavLink>
      <h1 className="hidden text-[28px] leading-tight [font-weight:var(--font-weight-title)] [color:var(--text-primary)] md:block">
        {isEdit ? t("editTitle") : t("addTitle")}
      </h1>

      {serverError && (
        <p
          role="alert"
          className="rounded-lg px-3 py-2 text-[13px] [color:var(--destructive-chip-text)] [background:color-mix(in_oklch,var(--destructive)_8%,transparent)]"
        >
          {serverError}
        </p>
      )}

      <form ref={formRef} onSubmit={handleSubmit} noValidate data-product-form={isEdit ? "edit" : "create"}>
        <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
          <div className="flex min-w-0 flex-col gap-4">
            {!isEdit && (
              <PhotoIntakePanel
                userId={userId}
                quota={photoQuota}
                fill={reading?.fill ?? null}
                photoCount={reading?.photoCount ?? 0}
                hasKeptTyped={reading?.hasKeptTyped ?? false}
                hasEditedRead={intake.hasEdits(rows) || hasPaidOnRead}
                onRead={handlePhotosRead}
                onReadingChange={handleReadingChange}
                onClear={handlePhotosCleared}
              />
            )}
            <FormSection id="product-form-purchase" title={t("form.purchaseSection")} icon={Info}>
              <div className="grid items-start gap-4 md:grid-cols-2">
                <Field
                  htmlFor="purchase-store"
                  label={t("store")}
                  required={!isEdit}
                  error={fieldErrors.store}
                  helper={isEdit ? t("form.storeLockedHelper") : undefined}
                >
                  {isEdit ? (
                    <Input id="purchase-store" value={storeName ?? ""} readOnly disabled />
                  ) : (
                    <OrderStoreField
                      id="purchase-store"
                      userId={userId}
                      options={storeOptions}
                      value={storeId}
                      onChange={handleStoreChange}
                      onCreated={handleStoreCreated}
                      read={reading?.fill.store ?? null}
                      error={Boolean(fieldErrors.store)}
                    />
                  )}
                </Field>
                <Field
                  htmlFor="purchase-currency"
                  label={t("currency")}
                  required={!isEdit}
                  error={fieldErrors.currency}
                  helper={isEdit ? t("form.currencyLockedHelper") : undefined}
                  mark={guessMark(intake.isUntouched("currency") && reading?.fill.currency.isAssumed)}
                >
                  {isEdit ? (
                    <Input id="purchase-currency" value={currency} readOnly disabled />
                  ) : (
                    <Select
                      id="purchase-currency"
                      value={currency}
                      onChange={handleCurrencyChange}
                      options={currencyOptions.map((code) => ({ value: code, label: code }))}
                      error={Boolean(fieldErrors.currency)}
                    />
                  )}
                </Field>
              </div>
              {isReadCurrencyIgnored && (
                <AlertBanner tone="warning" role="status" icon={<AlertTriangle size={16} />}>
                  {t("form.readCurrencyDiffers", { currency: readCurrencyCode })}
                </AlertBanner>
              )}
              <div className="grid items-start gap-4 md:grid-cols-2">
                <Field
                  htmlFor="purchase-date"
                  label={t("purchaseDate")}
                  required
                  error={fieldErrors.date}
                  mark={guessMark(reading?.fill.orderDate.isAssumed && !intake.isTyped("date"))}
                >
                  <DatePickerInput
                    id="purchase-date"
                    value={purchaseDate}
                    error={Boolean(fieldErrors.date)}
                    onChange={handlePurchaseDateChange}
                    placeholder={t("unspecified")}
                    locale={locale}
                    disableFuture
                  />
                </Field>
                <Field htmlFor="purchase-arrival" label={t("arrivalWindow")} error={fieldErrors.range}>
                  <OrderDeliveryRangeField
                    id="purchase-arrival"
                    from={from}
                    to={to}
                    error={Boolean(fieldErrors.range)}
                    onChange={handleWindowChange}
                  />
                </Field>
              </div>
              {showsRate && (
                <div className="grid items-start gap-4 md:grid-cols-2">
                  <Field
                    htmlFor="purchase-rate"
                    label={t("rate", { currency, base: baseCurrencyCode ?? "" })}
                    error={fieldErrors.rate}
                    helper={
                      foundRate?.date
                        ? t("form.rateFound", { date: formatDomainDate(new Date(foundRate.date), locale) })
                        : foundRate
                          ? t("form.rateNotFound")
                          : lookupPair
                            ? t("form.rateLoading")
                            : t("form.rateHelper", { base: baseCurrencyCode ?? "" })
                    }
                  >
                    <Input
                      id="purchase-rate"
                      inputMode="decimal"
                      value={exchangeRate}
                      error={Boolean(fieldErrors.rate)}
                      onChange={(event) => handleRateChange(event.target.value)}
                    />
                    {foundRate?.date && <FxRateAttribution />}
                  </Field>
                </div>
              )}
            </FormSection>

            <FormSection
              id="product-form-products"
              title={isEdit ? t("product") : t("form.productsSection")}
              icon={ShoppingCart}
            >
              {isEdit && editRow ? (
                <>
                  <Field htmlFor="product-name" label={t("name")} required error={editRowErrors?.name}>
                    <Input
                      id="product-name"
                      value={editRow.name}
                      maxLength={500}
                      error={Boolean(editRowErrors?.name)}
                      onChange={(event) => handleEditRowChange({ name: event.target.value })}
                    />
                  </Field>
                  <div className="grid items-start gap-4 md:grid-cols-2">
                    <Field htmlFor="product-type" label={t("category")}>
                      <Select
                        id="product-type"
                        value={editRow.productTypeKey || null}
                        placeholder={t("unspecified")}
                        onChange={(value) => handleEditRowChange({ productTypeKey: value })}
                        options={productTypes}
                        onClear={() => handleEditRowChange({ productTypeKey: "" })}
                        clearLabel={t("clear")}
                      />
                    </Field>
                    <Field
                      htmlFor="product-quantity"
                      label={t("quantity")}
                      required
                      error={editRowErrors?.quantity}
                      helper={Number(editRow.quantity) > 1 ? t("quantityHint") : undefined}
                    >
                      <Input
                        id="product-quantity"
                        type="number"
                        min={1}
                        inputMode="numeric"
                        value={editRow.quantity}
                        error={Boolean(editRowErrors?.quantity)}
                        onChange={(event) => handleEditRowChange({ quantity: event.target.value })}
                      />
                    </Field>
                  </div>
                  <div className="grid items-start gap-4 md:grid-cols-2">
                    <Field
                      htmlFor="product-unit-price"
                      label={`${t("unitPrice")} (${currency})`}
                      required={product?.unitPrice !== null}
                      error={editRowErrors?.unitPrice}
                    >
                      <Input
                        id="product-unit-price"
                        aria-describedby={editRowErrors?.unitPrice ? fieldErrorId("product-unit-price") : undefined}
                        inputMode="decimal"
                        value={editRow.unitPrice}
                        error={Boolean(editRowErrors?.unitPrice)}
                        onChange={(event) =>
                          handleEditRowChange({ unitPrice: sanitizeDecimalInput(event.target.value, currency) })
                        }
                      />
                    </Field>
                    <TotalField
                      currency={currency}
                      value={lineCost}
                      error={fieldErrors.total}
                      helper={t("form.totalHelper")}
                      onChange={handleTotalChange}
                    />
                  </div>
                </>
              ) : (
                <>
                  {!explicitTotal && <p className="text-[12px] [color:var(--text-muted)]">{t("form.productsHint")}</p>}
                  {isMobile ? (
                    <OrderItemsMobileList
                      rows={rows}
                      keepEmptyRow={!reading?.rows.length}
                      onChange={handleRowsChange}
                      currencyCode={currency}
                      productTypeKeys={productTypeKeys}
                      tProductTypes={productTypeName}
                      nextRowId={nextRowId}
                      priceRequired={!allowsUnpriced}
                      itemErrors={shownRowErrors}
                      paid={{ ...paidCells, helper: paid.sheetHelper, follow: paid.followPrice }}
                    />
                  ) : (
                    <>
                      <OrderItemsGrid
                        rows={rows}
                        onChange={handleRowsChange}
                        productTypeKeys={productTypeKeys}
                        tProductTypes={productTypeName}
                        itemErrors={shownRowErrors}
                        createNewRow={() => createEmptyRow(nextRowId())}
                        currencyCode={currency || undefined}
                        paid={paidCells}
                      />
                      <div>
                        <Button
                          type="button"
                          variant="tonal"
                          size="sm"
                          onClick={handleAddRow}
                          leadingIcon={<Plus size={14} aria-hidden />}
                          data-ph-event={POSTHOG_EVENTS.ORDER.PRODUCT_LINE_ADDED}
                        >
                          {t("addProduct")}
                        </Button>
                      </div>
                    </>
                  )}
                  {/* A price error is named on its own row. The rest has no place in the compact list. */}
                  {isMobile && Object.values(rowErrors).some((errors) => errors.name || errors.quantity) && (
                    <FieldErrorMsg>{t("formInvalid")}</FieldErrorMsg>
                  )}
                  {fieldErrors.items && <FieldErrorMsg>{fieldErrors.items}</FieldErrorMsg>}
                  {rows.some((row) => Number(row.quantity) > 1) && (
                    <p className={FIELD_HELPER_CLASS}>{t("quantityHint")}</p>
                  )}
                  {reading?.rows.some((row) => row.productTypeKey) && (
                    <p className={FIELD_HELPER_CLASS}>{t("form.suggestedCategories")}</p>
                  )}
                  <PaidAmountField
                    entry={paid.entry}
                    currency={currency}
                    error={paid.error ?? fieldErrors.paid}
                    onChange={handlePaidChange}
                    onMergeDated={handleMergeDated}
                  />
                  {unreadablePaid && (
                    <AlertBanner tone="warning" role="status" icon={<AlertTriangle size={16} />}>
                      {t("form.reviewPayments", { amounts: unreadablePaid })}
                    </AlertBanner>
                  )}
                  {!unreadablePaid && combinedPayments > 1 && asksPaymentDate && (
                    <AlertBanner tone="info" role="status" icon={<Info size={16} />}>
                      {t("form.combinedPayments", { count: combinedPayments })}
                    </AlertBanner>
                  )}
                  {asksPaymentDate && (
                    <div className="grid items-start gap-4 md:grid-cols-2">
                      <Field htmlFor="initial-payment-date" label={t("paymentDate")} error={fieldErrors.paymentDate}>
                        <DatePickerInput
                          id="initial-payment-date"
                          value={paymentDate ?? (isPaymentDateMissing ? null : purchaseDate)}
                          error={Boolean(fieldErrors.paymentDate)}
                          onChange={handlePaymentDateChange}
                          placeholder={t("unspecified")}
                          locale={locale}
                          disableFuture
                        />
                      </Field>
                    </div>
                  )}
                  <div className="space-y-2 pt-3.5 [border-top:1px_solid_var(--border)]">
                    {explicitTotal ? (
                      <div className="grid items-start gap-4 md:grid-cols-2">
                        <TotalField
                          currency={currency}
                          value={lineCost}
                          error={totalError}
                          helper={
                            readTotal === null && enteredTotal === null
                              ? t("form.missingTotalHelper")
                              : t("form.photoTotalHelper")
                          }
                          onChange={handleTotalChange}
                        />
                      </div>
                    ) : (
                      <TotalLine label={t("total")} value={money(total)} isStrong />
                    )}
                    {unpricedShare && (
                      <p role="status" className="text-[12px] [color:var(--text-secondary)]">
                        {t("form.unpricedShare", {
                          count: unpricedShare.count,
                          amount: money(unpricedShare.amountMinor),
                        })}
                      </p>
                    )}
                    {isTotalMismatched && (
                      <AlertBanner
                        tone="warning"
                        role="status"
                        icon={<AlertTriangle size={16} />}
                        title={t("form.totalMismatchTitle")}
                        action={
                          <Button type="button" variant="secondary" size="sm" onClick={handleUseProductsTotal}>
                            {t("form.useProductsTotal")}
                          </Button>
                        }
                      >
                        {t("form.totalMismatch", { products: money(calculatedTotal), total: money(total) })}
                      </AlertBanner>
                    )}
                    <div aria-live="polite" className="space-y-2">
                      <TotalLine label={t("paid")} value={money(paid.paidMinor)} />
                      <TotalLine label={t("form.remaining")} value={money(remainingMinor)} isStrong />
                    </div>
                  </div>
                </>
              )}
            </FormSection>

            {isEdit && (
              <FormSection id="product-form-note" title={t("form.noteSection")} icon={NotebookPen}>
                <Field htmlFor="product-note" label={t("note")}>
                  <Textarea
                    id="product-note"
                    name="note"
                    rows={3}
                    maxLength={2000}
                    defaultValue={product?.note ?? ""}
                  />
                </Field>
              </FormSection>
            )}

            {/* Desktop footer (inline). Mobile uses the sticky bar below. */}
            <div className="hidden flex-wrap items-center justify-end gap-3 pt-2 md:flex">
              <Button as="a" href={returnTo} variant="ghost">
                {t("back")}
              </Button>
              <Button
                type="submit"
                disabled={busy || isReadingPhotos}
                loading={busy}
                leadingIcon={<Check size={14} aria-hidden />}
              >
                {submitLabel}
              </Button>
            </div>
          </div>

          {!isMobile && (
            <AsideSummary eyebrow={t("form.summaryTitle")} ariaLabel={t("form.summaryTitle")}>
              <AsideSummaryRow label={t("form.summaryStore")} value={storeName ?? "—"} muted={!storeName} />
              <AsideSummaryRow
                label={t("form.summaryDate")}
                value={purchaseDate ? formatDomainDate(toDomainDate(purchaseDate), locale) : "—"}
              />
              <AsideSummaryRow
                label={t("form.summaryProducts")}
                value={namedRows.length ? String(namedRows.length) : "—"}
                muted={!namedRows.length}
              />
              <AsideSummaryRow label={t("form.summaryTotal")} value={money(total)} strong />
              {isEdit
                ? (product?.paid ?? 0) > 0 && <AsideSummaryRow label={t("paid")} value={money(product?.paid ?? 0)} />
                : paid.paidMinor > 0 && (
                    <>
                      <AsideSummaryRow label={t("form.summaryPaid")} value={money(paid.paidMinor)} />
                      <AsideSummaryRow label={t("form.remaining")} value={money(remainingMinor)} />
                    </>
                  )}
            </AsideSummary>
          )}
        </div>
      </form>

      {/* Sticky mobile action bar: one primary. */}
      <div
        role="toolbar"
        aria-label={isEdit ? t("editTitle") : t("addTitle")}
        className="fixed inset-x-0 bottom-0 z-30 flex items-stretch gap-2 px-4 pt-3 [box-shadow:0_-4px_18px_color-mix(in_oklch,var(--text-primary)_8%,transparent)] [background:var(--surface-elevated)] [border-top:1px_solid_var(--border)] md:hidden"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + var(--space-3))" }}
      >
        <Button
          as="a"
          href={returnTo}
          variant="ghost"
          className="[min-width:96px] flex-shrink-0 [justify-content:center]"
        >
          {t("back")}
        </Button>
        <Button
          type="button"
          disabled={busy || isReadingPhotos}
          loading={busy}
          leadingIcon={<Check size={14} aria-hidden />}
          onClick={() => formRef.current?.requestSubmit()}
          className="flex-1 [justify-content:center]"
        >
          {submitLabel}
        </Button>
      </div>

      {pendingEdit && (
        <DiscrepancyModal
          isOpen
          enteredTotal={total}
          calculatedTotal={calculatedTotal}
          formatAmount={money}
          onGoBack={() => handleDiscrepancy(false)}
          onSaveAnyway={() => handleDiscrepancy(true)}
        />
      )}
    </div>
  );
}

function TotalLine({ label, value, isStrong }: { label: string; value: string; isStrong?: boolean }) {
  return (
    <p className="flex items-baseline justify-between gap-3 text-[13px] [color:var(--text-secondary)]">
      <span>{label}</span>
      <span
        className={cn(
          "numeric [color:var(--text-primary)]",
          isStrong ? "text-[17px] [font-weight:var(--font-weight-display)]" : "text-[14px]",
        )}
      >
        {value}
      </span>
    </p>
  );
}
