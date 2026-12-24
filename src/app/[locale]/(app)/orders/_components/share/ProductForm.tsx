"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import posthog from "posthog-js";
import type { LucideProps } from "lucide-react";
import { Check, CircleDollarSign, Info, NotebookPen, Plus, ShoppingCart, Store } from "lucide-react";
import BackNavLink from "@/components/core/BackNavLink";
import Button from "@/components/core/Button/Button";
import Card from "@/components/core/Card";
import Checkbox from "@/components/core/Checkbox";
import DatePickerInput from "@/components/core/DatePickerInput";
import FieldErrorMsg from "@/components/core/FieldErrorMsg";
import Input from "@/components/core/Input";
import Select from "@/components/core/Select";
import Textarea from "@/components/core/Textarea";
import ToggleChoiceGroup from "@/components/core/ToggleChoiceGroup";
import AlertBanner from "@/components/modules/AlertBanner";
import { AsideSummary, AsideSummaryRow } from "@/components/modules/AsideSummary";
import Modal from "@/components/modules/Modal/Modal";
import SectionTitleWithAccent from "@/components/modules/SectionTitleWithAccent";
import { StoreCombobox } from "@/components/modules/StoreCombobox";
import { useProgressionFeedback } from "@/contexts/ProgressionFeedbackContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { ALLOWED_COLLECTOR_BASE_CURRENCY_CODES } from "@/lib/catalog/collectorCountries";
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
import {
  deriveManualFormPrefill,
  formatPhotoAmount,
  reformatPhotoInput,
  readAndClearManualPrefillStash,
  type ManualFormPrefill,
} from "@/lib/imageIntake/manualPrefillStash";
import { parseDecimalToMinorUnits } from "@/lib/money/parseDecimalToMinorUnits";
import { exchangeRateSchema } from "@/lib/orders/orderValidation";
import { defaultEditedTotal } from "@/lib/orders/productAllocation";
import { describeUnpricedShare, findUncoveredLines, isZeroTotalWithPrices } from "@/lib/orders/productPricing";
import { cn } from "@/lib/styles";
import { createStoreFromIntakeAction } from "../../_actions/imageIntakeStoreActions";
import type { OrderActionResult } from "../../_actions/orderActions";
import { checkManualSplit, planInitialPaymentSplit, toInitialPaymentLines } from "../../_utils/initialPaymentSplit";
import DiscrepancyModal from "./DiscrepancyModal";
import { focusFirstInvalidField } from "./focusFirstInvalidField";
import InitialPaymentSplit from "./InitialPaymentSplit";
import OrderDeliveryRangeField from "./OrderDeliveryRangeField";
import OrderItemsGrid, { createEmptyRow, type ItemRow } from "./OrderItemsGrid";
import OrderItemsMobileList from "./OrderItemsMobileList";
import { useToast } from "@/contexts/ToastContext";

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
  action: (previous: OrderActionResult | null, form: FormData) => Promise<OrderActionResult>;
};

type PaymentMode = "none" | "advance" | "full";

type RowErrors = Record<string, { name?: string; quantity?: string; unitPrice?: string }>;

type FieldErrors = {
  store?: string;
  currency?: string;
  rate?: string;
  date?: string;
  range?: string;
  items?: string;
  total?: string;
  advance?: string;
  paymentDate?: string;
  split?: string;
};

/** Label recipe every form in the Orders module uses. */
const FIELD_LABEL_CLASS = "text-[13px] [font-weight:var(--font-weight-medium-body)] [color:var(--text-secondary)]";
const FIELD_HELPER_CLASS = "text-[11.5px] [color:var(--text-muted)]";
const APPROXIMATE_HELPER_ID = "prices-approximate-helper";

/**
 * The one-screen manual purchase form (create) and the single-product edit form, built from the
 * same pieces as every other form in Orders: outlined section cards with an accent title, the
 * shared store, date, range and product-row fields, a summary aside on desktop and a sticky action
 * bar on mobile.
 */
export default function ProductForm({
  userId,
  returnTo,
  stores,
  initialStoreId,
  productTypes,
  baseCurrencyCode,
  today,
  product,
  action,
}: Props) {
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
  const [intakeUsageId, setIntakeUsageId] = useState<string>();
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("none");
  const [advance, setAdvance] = useState("");
  const [splitManual, setSplitManual] = useState(false);
  const [splitValues, setSplitValues] = useState<Record<string, string>>({});
  const [enteredTotal, setEnteredTotal] = useState<string | null>(null);
  const [pendingEdit, setPendingEdit] = useState<FormData | null>(null);
  const [photo, setPhoto] = useState<ManualFormPrefill & { fixedTotal: boolean }>();
  const photoPaymentCount = photo?.payment?.count ?? 0;
  const [paymentDate, setPaymentDate] = useState<Date | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [rowErrors, setRowErrors] = useState<RowErrors>({});
  /** A save was refused over a total that does not fit the prices. What to mark is derived live below. */
  const [showUncovered, setShowUncovered] = useState(false);
  const [pricesApproximate, setPricesApproximate] = useState(false);
  /** Counts refused saves, so the focus moves once the errors they raised are on screen. */
  const [refusedSaves, setRefusedSaves] = useState(0);
  const [serverError, setServerError] = useState<string | null>(null);
  const [creatingStore, setCreatingStore] = useState(false);
  const [busy, startTransition] = useTransition();

  function nextRowId() {
    rowCounter.current += 1;
    return `row-${rowCounter.current}`;
  }

  // The browser-only photo handoff is consumed once for this account.
  /* eslint-disable react-hooks/set-state-in-effect -- hydrate a one-shot sessionStorage payload */
  useEffect(() => {
    if (product) return;
    const handoff = readAndClearManualPrefillStash(userId);
    if (!handoff) return;
    const prefill = deriveManualFormPrefill(
      handoff.draft,
      stores.map(({ id }) => id),
    );
    const prefillCurrency = prefill.currencyCode ?? baseCurrencyCode ?? "";
    if (handoff.review?.exchangeRate) setExchangeRate(String(handoff.review.exchangeRate));
    if (prefill.storeId) setStoreId(prefill.storeId);
    if (prefill.currencyCode) setCurrency(prefill.currencyCode);
    if (prefill.orderDateIso) setPurchaseDate(utcDomainDateToLocal(new Date(`${prefill.orderDateIso}T00:00:00.000Z`)));
    else if (handoff.draft.orderDate.value) setPurchaseDate(null);
    const pricesKnown = prefill.items.every(({ unitPriceMinorUnits }) => unitPriceMinorUnits !== null);
    const originalSum = prefill.items.reduce((sum, item) => sum + (item.unitPriceMinorUnits ?? 0), 0);
    setPhoto({
      ...prefill,
      totalCostMinorUnits: handoff.review?.originalTotalMinor ?? prefill.totalCostMinorUnits,
      fixedTotal: handoff.review?.fixedTotal ?? (!pricesKnown || originalSum !== prefill.totalCostMinorUnits),
      pricesChanged: handoff.review?.pricesChanged,
    });
    if (prefill.payment) {
      setPaymentMode("advance");
      if (prefill.payment.amountMinor !== null)
        setAdvance(formatPhotoAmount(prefill.payment.amountMinor, prefillCurrency));
      const amounts = new Map<number, number>();
      for (const entry of handoff.review?.breakdown ?? []) {
        if (entry.isAutomatic) continue;
        for (const { position, amountMinor } of entry.lines)
          amounts.set(position, (amounts.get(position) ?? 0) + amountMinor);
      }
      if (amounts.size) {
        setSplitManual(true);
        setSplitValues(
          Object.fromEntries(
            prefill.items.map((_, index) => [
              `row-${index + 1}`,
              formatPhotoAmount(amounts.get(index + 1) ?? 0, prefillCurrency),
            ]),
          ),
        );
      }
      if (prefill.payment.dateIso) setPaymentDate(utcDomainDateToLocal(new Date(prefill.payment.dateIso)));
    }
    if (prefill.items.length) {
      rowCounter.current = prefill.items.length;
      setRows(
        prefill.items.map((item, index) => ({
          ...createEmptyRow(`row-${index + 1}`),
          name: item.name,
          productTypeKey: item.productTypeKey ?? "",
          unitPrice:
            item.unitPriceMinorUnits == null ? "" : formatPhotoAmount(item.unitPriceMinorUnits, prefillCurrency),
        })),
      );
    }
    setIntakeUsageId(handoff.usageId ?? "");
  }, [baseCurrencyCode, product, stores, userId]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (refusedSaves) focusFirstInvalidField(formRef.current);
  }, [refusedSaves]);

  const editRow = rows[0];
  const products = rows.map((row) => ({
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
  const allPricesValid = products.length > 0 && products.every(isPriced);
  const calculatedTotal = products.reduce((sum, item) => sum + (item.quantity || 0) * (item.unitPrice ?? 0), 0);
  const explicitTotal = isEdit || photo?.totalCostMinorUnits != null;
  const defaultTotal = product
    ? defaultEditedTotal(product, editPrice, editQuantity)
    : photo?.totalCostMinorUnits != null && (photo.fixedTotal || !allPricesValid)
      ? photo.totalCostMinorUnits
      : calculatedTotal;
  const lineCost = enteredTotal ?? formatPhotoAmount(defaultTotal, currency);
  const total = enteredTotal === null ? defaultTotal : (parseDecimalToMinorUnits(enteredTotal, currency) ?? 0);
  const advanceMinor = parseDecimalToMinorUnits(advance, currency);
  const paidAtPurchase = paymentMode === "full" ? total : paymentMode === "advance" ? (advanceMinor ?? 0) : 0;
  const currencyOptions = [
    ...new Set([...(product ? [product.currencyCode] : []), ...ALLOWED_COLLECTOR_BASE_CURRENCY_CODES]),
  ];
  const showsRate = Boolean(currency && baseCurrencyCode && currency !== baseCurrencyCode);
  const storeName = storeOptions.find((store) => store.id === storeId)?.name ?? null;
  const money = (minor: number) => (currency ? formatAmountSymbolOnly(minor, currency, locale) : "—");
  const productTypeKeys = productTypes.map(({ value }) => value);
  const productTypeName = (key: string) => productTypes.find(({ value }) => value === key)?.label ?? key;
  const namedRows = rows.filter((row) => row.name.trim());

  // If a manual split loses its destination, require a decision before falling back to automatic.
  const splitProducts = products.filter((item) => item.name);
  // Only a photo brings a total of its own, so only there can a product be left without a price.
  const allowsUnpriced = !isEdit && photo?.totalCostMinorUnits != null && Boolean(intakeUsageId);
  const hasReadableTotal = parseDecimalToMinorUnits(lineCost, currency) !== null;
  const hasZeroTotal = !isEdit && hasReadableTotal && isZeroTotalWithPrices(total, splitProducts);
  const canShareTotal =
    allowsUnpriced &&
    hasReadableTotal &&
    !hasZeroTotal &&
    splitProducts.every((item) => isPriced(item) || (item.isBlank && isCounted(item)));
  const uncoveredKeys = canShareTotal
    ? findUncoveredLines(total, currency, splitProducts).map((index) => splitProducts[index].key)
    : [];
  const unpricedShare = canShareTotal ? describeUnpricedShare(total, currency, splitProducts) : null;
  const splitPricesComplete = splitProducts.every(isPriced) || unpricedShare !== null;
  const aboveZeroCount = splitProducts.filter((item) => item.unitPrice !== null && item.unitPrice > 0).length;
  const offersApproximate = !isEdit && aboveZeroCount > 0;
  const offersSplit = !isEdit && paymentMode === "advance" && Boolean(currency) && splitProducts.length > 1;
  const splitPlan =
    offersSplit &&
    splitPricesComplete &&
    advanceMinor !== null &&
    advanceMinor > 0 &&
    (advanceMinor < total || (splitManual && advanceMinor === total))
      ? planInitialPaymentSplit({
          products: splitProducts.map(({ key, unitPrice, quantity }) => ({ key, unitPrice, quantity })),
          advanceMinor,
          totalMinor: total,
          currencyCode: currency,
        })
      : null;
  const manualSplitActive = Boolean(splitPlan) && splitManual;
  const needsSplitReview = paymentMode === "advance" && splitManual && !splitPlan;
  const needsPhotoRecovery = intakeUsageId === "" && (paymentMode !== "none" || total !== calculatedTotal);
  const manualAmounts = splitProducts.map(({ key }) => {
    const raw = splitValues[key]?.trim() ?? "";
    return raw === "" ? 0 : parseDecimalToMinorUnits(raw, currency);
  });
  const manualCheck =
    splitPlan && advanceMinor !== null
      ? checkManualSplit({ amounts: manualAmounts, capacities: splitPlan.capacities, advanceMinor })
      : null;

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
      if (!row.name.trim() && (photo || rows.length === 1 || row.unitPrice.trim()))
        errors.name = tValidation("itemNameRequired");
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
    if (!namedRows.length && !nextRowErrors[rows[0]?.rowId ?? ""]) nextErrors.items = tValidation("itemsRequired");

    if (explicitTotal) {
      const parsed = parseDecimalToMinorUnits(lineCost, currency);
      if (!lineCost.trim()) nextErrors.total = tValidation("totalCostRequired");
      else if (parsed === null || parsed < 0) nextErrors.total = tValidation("totalCostInvalid");
      else if (product && parsed < product.paid)
        nextErrors.total = tValidation("totalBelowPaid", { paid: money(product.paid) });
    }
    if (paymentMode !== "none" && photo?.payment?.invalidDate && !paymentDate)
      nextErrors.paymentDate = t("detail.paymentDateInvalid");
    if (paymentMode === "advance") {
      if (advanceMinor === null || advanceMinor <= 0) nextErrors.advance = tValidation("initialPaymentInvalid");
      else if (advanceMinor > total || (advanceMinor === total && !photoPaymentCount))
        nextErrors.advance = tValidation("initialPaymentExceedsTotal");
      else if (manualSplitActive && manualCheck && !manualCheck.isValid)
        nextErrors.split =
          !manualCheck.allParsed || manualCheck.overIndexes.length
            ? tValidation("initialPaymentSplitLineOver")
            : tValidation("initialPaymentSplitMismatch", { amount: money(advanceMinor) });
    }

    if (
      paymentMode !== "none" &&
      paymentDate &&
      purchaseDate &&
      (paymentDate < purchaseDate || toDomainDate(paymentDate) > today)
    )
      nextErrors.paymentDate = t("detail.paymentDateInvalid");

    setFieldErrors(nextErrors);
    setRowErrors(nextRowErrors);
    const isTotalUnfit = hasZeroTotal || uncoveredKeys.length > 0;
    setShowUncovered(isTotalUnfit);
    return (
      Object.values(nextErrors).every((value) => !value) && Object.keys(nextRowErrors).length === 0 && !isTotalUnfit
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || pendingEdit) return;
    if (!validate()) {
      setRefusedSaves((count) => count + 1);
      return;
    }
    if (!storeId || !purchaseDate || needsPhotoRecovery || needsSplitReview) return;
    const lines = isEdit ? rows : namedRows;
    const data = new FormData(event.currentTarget);
    data.set("expectedUserId", userId);
    if (intakeUsageId !== undefined) data.set("imageIntakeUsageId", intakeUsageId);
    data.set("storeId", storeId);
    data.set("orderDate", domainDateToIsoString(toDomainDate(purchaseDate)) ?? "");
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
    if (offersApproximate && pricesApproximate) data.set("pricesApproximate", "true");
    if (paidAtPurchase > 0) {
      data.set("initialPaymentAmount", formatCentsForInput(paidAtPurchase, currency));
      if (paymentDate) data.set("initialPaymentDate", toLocalIsoDateString(paymentDate));
    }
    if (paymentMode === "advance" && manualSplitActive)
      data.set("initialPaymentLines", JSON.stringify(toInitialPaymentLines(manualAmounts)));
    setServerError(null);
    const pricingChanged = product
      ? editPrice !== null &&
        (editPrice !== product.unitPrice || editQuantity !== product.quantity || total !== product.lineTotal)
      : photo &&
        // With a price missing the difference is the share it receives, already stated under the total.
        splitProducts.every((item) => item.unitPrice !== null) &&
        // Prices that are all zero say nothing about a real total, so it is confirmed even untouched.
        (calculatedTotal === 0 ||
          photo.pricesChanged ||
          photo.totalCostMinorUnits !== total ||
          photo.items.length !== splitProducts.length ||
          splitProducts.some(
            (item, index) => item.quantity !== 1 || item.unitPrice !== photo.items[index].unitPriceMinorUnits,
          ));
    if (pricingChanged && total !== calculatedTotal) {
      posthog.capture(POSTHOG_EVENTS.ORDER.DISCREPANCY_MODAL_OPENED);
      setPendingEdit(data);
      return;
    }
    savePurchase(data);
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
        const result = await action(null, data);
        if (!result.success) {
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
        addToast(t("created", { count: namedRows.length }), { variant: "success" });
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
    setAdvance(reformat(advance));
    setSplitValues(Object.fromEntries(Object.entries(splitValues).map(([key, raw]) => [key, reformat(raw)])));
    setCurrency(next);
    setExchangeRate("");
    setFieldErrors({});
    setRowErrors({});
    setShowUncovered(false);
  }

  function handleRateChange(value: string) {
    setExchangeRate(sanitizeRateInput(value));
    clearFieldError("rate");
  }

  function handlePurchaseDateChange(next: Date | null) {
    setPurchaseDate(next);
    clearFieldError("date");
    clearFieldError("paymentDate");
  }

  function handleTotalChange(next: string) {
    setEnteredTotal(next);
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

  function handleApproximateChange(checked: boolean) {
    setPricesApproximate(checked);
    posthog.capture(POSTHOG_EVENTS.ORDER.PRICES_APPROXIMATE_TOGGLED, { checked });
  }

  function handleSplitManualChange(next: boolean) {
    // Manual mode starts from the automatic split, so the collector adjusts a proposal that already
    // adds up instead of typing every line from nothing.
    if (next && splitPlan) {
      setSplitValues(
        Object.fromEntries(
          splitProducts.map(({ key }, index) => [key, formatCentsForInput(splitPlan.automatic[index], currency)]),
        ),
      );
    }
    setSplitManual(next);
    clearFieldError("split");
    posthog.capture(POSTHOG_EVENTS.ORDER.INITIAL_PAYMENT_SPLIT_TOGGLED, {
      manual: next,
      product_count: splitProducts.length,
    });
  }

  function handleSplitValueChange(key: string, raw: string) {
    setSplitValues((previous) => ({ ...previous, [key]: sanitizeDecimalInput(raw, currency) }));
    clearFieldError("split");
  }

  function handleStoreCreated(store: StoreOption) {
    setStoreOptions((previous) =>
      previous.some((option) => option.id === store.id) ? previous : [...previous, store],
    );
    setStoreId(store.id);
    clearFieldError("store");
    setCreatingStore(false);
  }

  const editRowErrors = editRow ? rowErrors[editRow.rowId] : undefined;
  const shownUncoveredKeys = showUncovered ? uncoveredKeys : [];
  const shownRowErrors: RowErrors = { ...rowErrors };
  for (const key of shownUncoveredKeys)
    shownRowErrors[key] = { ...shownRowErrors[key], unitPrice: tValidation("unitPriceRequired") };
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
        {isEdit ? t("editTitle") : t("manualTitle")}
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
                    <StoreCombobox
                      id="purchase-store"
                      options={storeOptions}
                      value={storeId}
                      onChange={(next) => {
                        setStoreId(next);
                        clearFieldError("store");
                      }}
                      placeholder={t("chooseStore")}
                      emptyLabel={t("noStores")}
                      mobileTitle={t("store")}
                      mobileSearchPlaceholder={t("chooseStore")}
                      error={Boolean(fieldErrors.store)}
                    />
                  )}
                  {!isEdit && (
                    <p className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] [color:var(--text-muted)]">
                      {t("form.createStoreHint")}
                      <button
                        type="button"
                        onClick={() => setCreatingStore(true)}
                        data-ph-event={POSTHOG_EVENTS.ORDER.PRODUCT_INLINE_STORE_OPENED}
                        className="rounded-sm [font-weight:var(--font-weight-medium-body)] [color:var(--accent)] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]"
                      >
                        {t("createStore")}
                      </button>
                    </p>
                  )}
                </Field>
                <Field
                  htmlFor="purchase-currency"
                  label={t("currency")}
                  required={!isEdit}
                  error={fieldErrors.currency}
                  helper={isEdit ? t("form.currencyLockedHelper") : undefined}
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
              <div className="grid items-start gap-4 md:grid-cols-2">
                <Field htmlFor="purchase-date" label={t("purchaseDate")} required error={fieldErrors.date}>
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
                    onChange={(nextFrom, nextTo) => {
                      setFrom(nextFrom);
                      setTo(nextTo);
                      clearFieldError("range");
                    }}
                  />
                </Field>
              </div>
              {showsRate && (
                <div className="grid items-start gap-4 md:grid-cols-2">
                  <Field
                    htmlFor="purchase-rate"
                    label={t("rate", { currency, base: baseCurrencyCode ?? "" })}
                    error={fieldErrors.rate}
                    helper={t("form.rateHelper", { base: baseCurrencyCode ?? "" })}
                  >
                    <Input
                      id="purchase-rate"
                      inputMode="decimal"
                      value={exchangeRate}
                      error={Boolean(fieldErrors.rate)}
                      onChange={(event) => handleRateChange(event.target.value)}
                    />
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
                      keepEmptyRow={!photo?.items.length}
                      onChange={handleRowsChange}
                      currencyCode={currency}
                      productTypeKeys={productTypeKeys}
                      tProductTypes={productTypeName}
                      nextRowId={nextRowId}
                      priceRequired={!allowsUnpriced}
                      itemErrors={shownRowErrors}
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
                  {offersApproximate && (
                    <div>
                      <Checkbox
                        id="prices-approximate"
                        checked={pricesApproximate}
                        disabled={busy}
                        onChange={handleApproximateChange}
                        label={t("form.approximate", { count: aboveZeroCount })}
                        ariaDescribedById={APPROXIMATE_HELPER_ID}
                        className="min-h-11 rounded-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:[outline-color:var(--focus-ring)] lg:min-h-0"
                      />
                      <p id={APPROXIMATE_HELPER_ID} className={cn(FIELD_HELPER_CLASS, "mt-1.5 pl-7")}>
                        {t("form.approximateHelper")}
                      </p>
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
                            enteredTotal === null && !photo?.fixedTotal
                              ? t("form.liveTotalHelper")
                              : t("form.photoTotalHelper")
                          }
                          onChange={handleTotalChange}
                        />
                      </div>
                    ) : (
                      <p
                        aria-live="polite"
                        className="flex items-baseline justify-between gap-3 text-[13px] [color:var(--text-secondary)]"
                      >
                        <span>{t("total")}</span>
                        <span className="numeric text-[17px] [font-weight:var(--font-weight-display)] [color:var(--text-primary)]">
                          {money(total)}
                        </span>
                      </p>
                    )}
                    {unpricedShare && (
                      <p role="status" className="text-[12px] [color:var(--text-secondary)]">
                        {t("form.unpricedShare", {
                          count: unpricedShare.count,
                          amount: money(unpricedShare.amountMinor),
                        })}
                      </p>
                    )}
                  </div>
                </>
              )}
            </FormSection>

            {isEdit ? (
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
            ) : (
              <FormSection id="product-form-payment" title={t("form.paymentSection")} icon={CircleDollarSign}>
                <p className="text-[12px] [color:var(--text-muted)]">{t("form.paymentHelper")}</p>
                <div role="group" aria-label={t("initialPayment")}>
                  <ToggleChoiceGroup
                    mode="single"
                    appearance="chip"
                    value={paymentMode}
                    onChange={(next) => {
                      setPaymentMode(next as PaymentMode);
                      clearFieldError("advance");
                    }}
                    options={[
                      { value: "none", label: t("noPayment") },
                      { value: "advance", label: t("advance") },
                      { value: "full", label: t("fullPayment") },
                    ]}
                  />
                </div>
                {photoPaymentCount > 1 && paymentMode !== "none" && (
                  <AlertBanner tone="info" role="status" icon={<Info size={16} />}>
                    <span id="combined-payments">
                      {photo?.payment?.uncombined
                        ? t("form.reviewPayments", { amounts: photo.payment.uncombined })
                        : t("form.combinedPayments", { count: photoPaymentCount })}
                    </span>
                  </AlertBanner>
                )}
                {paymentMode === "advance" && (
                  <div className="grid items-start gap-4 md:grid-cols-2">
                    <Field
                      htmlFor="initial-payment"
                      label={`${t("amount")}${currency ? ` (${currency})` : ""}`}
                      required
                      error={fieldErrors.advance}
                      helper={
                        advanceMinor !== null && advanceMinor > 0 && advanceMinor < total
                          ? t("form.advanceRemaining", { amount: money(total - advanceMinor) })
                          : undefined
                      }
                    >
                      <Input
                        id="initial-payment"
                        aria-describedby={photoPaymentCount > 1 ? "combined-payments" : undefined}
                        inputMode="decimal"
                        value={advance}
                        error={Boolean(fieldErrors.advance)}
                        onChange={(event) => {
                          setAdvance(sanitizeDecimalInput(event.target.value, currency));
                          clearFieldError("advance");
                        }}
                      />
                    </Field>
                  </div>
                )}
                {photoPaymentCount > 0 && paymentMode !== "none" && (
                  <div className="grid items-start gap-4 md:grid-cols-2">
                    <Field htmlFor="initial-payment-date" label={t("paymentDate")} error={fieldErrors.paymentDate}>
                      <DatePickerInput
                        id="initial-payment-date"
                        value={paymentDate ?? (photo?.payment?.invalidDate ? null : purchaseDate)}
                        error={Boolean(fieldErrors.paymentDate)}
                        onChange={handlePaymentDateChange}
                        placeholder={t("unspecified")}
                        locale={locale}
                        disableFuture
                      />
                    </Field>
                  </div>
                )}
                {splitPlan && advanceMinor !== null && (
                  <InitialPaymentSplit
                    lines={splitProducts.map((item, index) => ({
                      key: item.key,
                      name: item.name,
                      capacityMinor: splitPlan.capacities[index],
                      automaticMinor: splitPlan.automatic[index],
                      value: splitValues[item.key] ?? "",
                      isOver: manualCheck?.overIndexes.includes(index) ?? false,
                    }))}
                    currencyCode={currency}
                    advanceMinor={advanceMinor}
                    remainingMinor={manualCheck?.remainingMinor ?? 0}
                    manual={splitManual}
                    onManualChange={handleSplitManualChange}
                    onValueChange={handleSplitValueChange}
                    error={fieldErrors.split}
                    disabled={busy}
                  />
                )}
                {needsPhotoRecovery && <FieldErrorMsg>{t("form.recoverPhoto")}</FieldErrorMsg>}
                {needsSplitReview && (
                  <div className="space-y-2">
                    <FieldErrorMsg>{t("form.reviewSplit")}</FieldErrorMsg>
                    <Button type="button" variant="tonal" size="sm" onClick={() => handleSplitManualChange(false)}>
                      {t("form.useAutomaticSplit")}
                    </Button>
                  </div>
                )}
                {offersSplit && !splitPricesComplete && (
                  <p className={FIELD_HELPER_CLASS}>{t("form.splitNeedsPrices")}</p>
                )}
                {paymentMode === "full" && total > 0 && (
                  <p className={FIELD_HELPER_CLASS}>{t("form.fullPaymentHint", { amount: money(total) })}</p>
                )}
              </FormSection>
            )}

            {/* Desktop footer (inline). Mobile uses the sticky bar below. */}
            <div className="hidden flex-wrap items-center justify-end gap-3 pt-2 md:flex">
              <Button as="a" href={returnTo} variant="ghost">
                {t("back")}
              </Button>
              <Button type="submit" disabled={busy} loading={busy} leadingIcon={<Check size={14} aria-hidden />}>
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
              {(isEdit ? (product?.paid ?? 0) > 0 : paidAtPurchase > 0) && (
                <AsideSummaryRow
                  label={isEdit ? t("paid") : t("form.summaryPaid")}
                  value={money(isEdit ? (product?.paid ?? 0) : paidAtPurchase)}
                />
              )}
            </AsideSummary>
          )}
        </div>
      </form>

      {/* Sticky mobile action bar: one primary. */}
      <div
        role="toolbar"
        aria-label={isEdit ? t("editTitle") : t("manualTitle")}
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
          disabled={busy}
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
      {creatingStore && (
        <InlineStoreDialog userId={userId} onClose={() => setCreatingStore(false)} onCreated={handleStoreCreated} />
      )}
    </div>
  );
}

function FormSection({
  id,
  title,
  icon,
  children,
}: {
  id: string;
  title: string;
  icon: React.ComponentType<LucideProps>;
  children: ReactNode;
}) {
  return (
    <Card as="section" variant="outlined" padding="none" aria-labelledby={id}>
      <header className="border-border border-b px-4 py-4 md:px-5">
        <SectionTitleWithAccent as="h2" id={id} icon={icon} iconClassName="text-accent">
          {title}
        </SectionTitleWithAccent>
      </header>
      <div className="flex min-w-0 flex-col gap-4 p-4 md:p-5">{children}</div>
    </Card>
  );
}

const fieldErrorId = (fieldId: string) => `${fieldId}-error`;

function Field({
  htmlFor,
  label,
  required,
  error,
  helper,
  children,
}: {
  htmlFor: string;
  label: string;
  required?: boolean;
  error?: string;
  helper?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={htmlFor} className={cn(FIELD_LABEL_CLASS, error && "[color:var(--destructive-chip-text)]")}>
        {label}
        {required && <span className="[color:var(--destructive-chip-text)]"> *</span>}
      </label>
      {children}
      {error ? (
        <FieldErrorMsg id={fieldErrorId(htmlFor)}>{error}</FieldErrorMsg>
      ) : helper ? (
        <p className={FIELD_HELPER_CLASS}>{helper}</p>
      ) : null}
    </div>
  );
}

function TotalField({
  currency,
  value,
  error,
  helper,
  onChange,
}: {
  currency: string;
  value: string;
  error?: string;
  helper: string;
  onChange: (next: string) => void;
}) {
  const t = useTranslations("orders.products");
  return (
    <Field
      htmlFor="product-total"
      label={`${t("total")}${currency ? ` (${currency})` : ""}`}
      required
      error={error}
      helper={helper}
    >
      <Input
        id="product-total"
        aria-describedby={error ? fieldErrorId("product-total") : undefined}
        inputMode="decimal"
        value={value}
        error={Boolean(error)}
        onChange={(event) => onChange(sanitizeDecimalInput(event.target.value, currency))}
      />
    </Field>
  );
}

function InlineStoreDialog({
  userId,
  onClose,
  onCreated,
}: {
  userId: string;
  onClose: () => void;
  onCreated: (store: StoreOption) => void;
}) {
  const t = useTranslations("orders.products");
  const [name, setName] = useState("");
  const [candidates, setCandidates] = useState<{ storeId: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  function handleCreate() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await createStoreFromIntakeAction({
          name,
          expectedUserId: userId,
          confirmDuplicate: candidates.length > 0,
          source: "manual",
        });
        if (result.ok) onCreated({ id: result.storeId, name: result.name });
        else if (result.candidates?.length) setCandidates(result.candidates);
        else setError(result.code === "country-required" ? t("countryRequired") : t("error"));
      } catch {
        setError(t("error"));
      }
    });
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t("createStore")}
      icon={<Store aria-hidden />}
      primaryAction={{
        label: candidates.length ? t("createAnyway") : t("createStore"),
        onClick: handleCreate,
        disabled: !name.trim() || busy,
        loading: busy,
      }}
      secondaryAction={{ label: t("back"), onClick: onClose }}
    >
      <div className="space-y-4">
        <Field htmlFor="inline-store-name" label={t("name")} required error={error ?? undefined}>
          <Input
            id="inline-store-name"
            value={name}
            maxLength={200}
            disabled={busy}
            error={Boolean(error)}
            onChange={(event) => {
              setName(event.target.value);
              setCandidates([]);
            }}
          />
        </Field>
        {candidates.length > 0 && (
          <div className="space-y-2.5 rounded-xl p-3 [background:var(--surface-elevated)] [border:1px_solid_var(--border)]">
            <p className="text-[13px] leading-snug [color:var(--text-secondary)]">{t("duplicateStore")}</p>
            <div className="flex flex-wrap gap-2">
              {candidates.map((store) => (
                <Button
                  key={store.storeId}
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => onCreated({ id: store.storeId, name: store.name })}
                >
                  {store.name}
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
