"use client";

import { useEffect, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Plus, Store, Trash2 } from "lucide-react";
import Button from "@/components/core/Button/Button";
import DatePickerInput from "@/components/core/DatePickerInput";
import Input from "@/components/core/Input";
import Select from "@/components/core/Select";
import Textarea from "@/components/core/Textarea";
import BackNavLink from "@/components/core/BackNavLink";
import Modal from "@/components/modules/Modal/Modal";
import { StoreCombobox } from "@/components/modules/StoreCombobox";
import { useProgressionFeedback } from "@/contexts/ProgressionFeedbackContext";
import { ALLOWED_COLLECTOR_BASE_CURRENCY_CODES } from "@/lib/catalog/collectorCountries";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import { formatAmountWithSymbol, formatCentsForInput } from "@/lib/currency";
import { domainDateToIsoString, toDomainDate, utcDomainDateToLocal } from "@/lib/domainDate";
import { deriveManualFormPrefill, readAndClearManualPrefillStash } from "@/lib/imageIntake/manualPrefillStash";
import { parseDecimalToMinorUnits } from "@/lib/money/parseDecimalToMinorUnits";
import { createStoreFromIntakeAction } from "../../_actions/imageIntakeStoreActions";
import type { OrderActionResult } from "../../_actions/orderActions";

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
};

type Props = {
  userId: string;
  returnTo: string;
  stores: { id: string; name: string; logoUrl?: string | null }[];
  initialStoreId?: string;
  productTypes: { value: string; label: string }[];
  baseCurrencyCode: string | null;
  today: Date;
  product?: ProductEdit;
  action: (previous: OrderActionResult | null, form: FormData) => Promise<OrderActionResult>;
};

type Line = { key: number; name: string; quantity: string; unitPrice: string; productTypeKey: string | null };

function newLine(key: number): Line {
  return { key, name: "", quantity: "1", unitPrice: "", productTypeKey: null };
}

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
  const { announceProgression } = useProgressionFeedback();
  const [storeOptions, setStoreOptions] = useState(stores);
  const [storeId, setStoreId] = useState(product?.storeId ?? initialStoreId ?? null);
  const [currency, setCurrency] = useState(product?.currencyCode ?? baseCurrencyCode ?? "");
  const [purchaseDate, setPurchaseDate] = useState<Date | null>(() =>
    utcDomainDateToLocal(product?.purchaseDate ?? today),
  );
  const [from, setFrom] = useState(() =>
    product?.expectedDeliveryFrom ? utcDomainDateToLocal(product.expectedDeliveryFrom) : null,
  );
  const [to, setTo] = useState(() =>
    product?.expectedDeliveryTo ? utcDomainDateToLocal(product.expectedDeliveryTo) : null,
  );
  const [lines, setLines] = useState<Line[]>(() =>
    product
      ? [
          {
            key: 1,
            name: product.name,
            quantity: String(product.quantity),
            productTypeKey: product.productTypeKey,
            unitPrice: product.unitPrice === null ? "" : formatCentsForInput(product.unitPrice, product.currencyCode),
          },
        ]
      : [newLine(1)],
  );
  const [nextKey, setNextKey] = useState(2);
  const [hasPhotoTotal, setHasPhotoTotal] = useState(false);
  const [intakeUsageId, setIntakeUsageId] = useState<string>();
  const [paymentMode, setPaymentMode] = useState("none");
  const [advance, setAdvance] = useState("");
  const [lineCost, setLineCost] = useState(product ? formatCentsForInput(product.lineTotal, product.currencyCode) : "");
  const [error, setError] = useState<string | null>(null);
  const [creatingStore, setCreatingStore] = useState(false);
  const [busy, startTransition] = useTransition();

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
    if (prefill.storeId) setStoreId(prefill.storeId);
    if (prefill.currencyCode) setCurrency(prefill.currencyCode);
    if (prefill.orderDateIso) setPurchaseDate(utcDomainDateToLocal(new Date(`${prefill.orderDateIso}T00:00:00.000Z`)));
    if (prefill.totalCostMinorUnits !== null) {
      setLineCost(formatCentsForInput(prefill.totalCostMinorUnits, prefill.currencyCode ?? baseCurrencyCode ?? ""));
      setHasPhotoTotal(true);
    }
    if (prefill.items.length) {
      setLines(
        prefill.items.map((item, index) => ({
          ...newLine(index + 1),
          name: item.name,
          productTypeKey: item.productTypeKey,
          unitPrice:
            item.unitPriceMinorUnits == null
              ? ""
              : formatCentsForInput(item.unitPriceMinorUnits, prefill.currencyCode ?? baseCurrencyCode ?? ""),
        })),
      );
      setNextKey(prefill.items.length + 1);
    }
    setIntakeUsageId(handoff.usageId);
  }, [baseCurrencyCode, product, stores, userId]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const explicitTotal = Boolean(product) || hasPhotoTotal;
  const total = explicitTotal
    ? (parseDecimalToMinorUnits(lineCost, currency) ?? 0)
    : lines.reduce(
        (sum, line) => sum + Number(line.quantity) * (parseDecimalToMinorUnits(line.unitPrice, currency) ?? 0),
        0,
      );
  const currencyOptions = [
    ...new Set([...(product ? [product.currencyCode] : []), ...ALLOWED_COLLECTOR_BASE_CURRENCY_CODES]),
  ];
  const showsRate = Boolean(currency && baseCurrencyCode && currency !== baseCurrencyCode);

  function changeLine(key: number, patch: Partial<Line>) {
    setLines((previous) => previous.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function addLine() {
    setLines((previous) => [...previous, newLine(nextKey)]);
    setNextKey(nextKey + 1);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validLines = lines.every(
      (line) =>
        line.name.trim() &&
        Number.isSafeInteger(Number(line.quantity)) &&
        Number(line.quantity) > 0 &&
        ((product && line.unitPrice === "") || parseDecimalToMinorUnits(line.unitPrice, currency) !== null),
    );
    const validTotal =
      Number.isSafeInteger(total) &&
      total >= 0 &&
      (!explicitTotal || parseDecimalToMinorUnits(lineCost, currency) !== null);
    const amount =
      paymentMode === "full" ? total : paymentMode === "advance" ? parseDecimalToMinorUnits(advance, currency) : 0;
    if (
      !storeId ||
      !currency ||
      !purchaseDate ||
      !validLines ||
      !validTotal ||
      (from && to && from > to) ||
      amount === null ||
      amount > total ||
      (paymentMode === "advance" && (amount <= 0 || amount >= total))
    ) {
      setError(t("formInvalid"));
      return;
    }
    const data = new FormData(event.currentTarget);
    data.set("expectedUserId", userId);
    if (intakeUsageId) data.set("imageIntakeUsageId", intakeUsageId);
    data.set("storeId", storeId);
    data.set("orderDate", domainDateToIsoString(toDomainDate(purchaseDate)) ?? "");
    data.set("expectedDeliveryFrom", from ? (domainDateToIsoString(toDomainDate(from)) ?? "") : "");
    data.set("expectedDeliveryTo", to ? (domainDateToIsoString(toDomainDate(to)) ?? "") : "");
    data.set("currencyCode", currency);
    data.set("totalCost", formatCentsForInput(total, currency));
    data.set(
      "items",
      JSON.stringify(
        lines.map((line, index) => ({
          id: product?.id,
          name: line.name.trim(),
          quantity: Number(line.quantity),
          unitPrice: line.unitPrice,
          productTypeKey: line.productTypeKey,
          position: index + 1,
        })),
      ),
    );
    if (amount > 0) data.set("initialPaymentAmount", formatCentsForInput(amount, currency));
    setError(null);
    startTransition(async () => {
      try {
        const result = await action(null, data);
        if (!result.success) {
          const fieldError = Object.values(result.fieldErrors ?? {}).flat()[0];
          const message =
            fieldError && tValidation.has(fieldError)
              ? tValidation(fieldError)
              : tErrors.has(result.error)
                ? tErrors(result.error)
                : t("formInvalid");
          setError(message);
          return;
        }
        announceProgression(result.progression);
        router.replace(product ? returnTo : `/${locale}${ROUTES.orders}?store=${encodeURIComponent(storeId)}`);
      } catch {
        setError(t("error"));
      }
    });
  }

  function handleStoreCreated(store: Props["stores"][number]) {
    setStoreOptions((previous) =>
      previous.some((option) => option.id === store.id) ? previous : [...previous, store],
    );
    setStoreId(store.id);
    setCreatingStore(false);
  }

  return (
    <section className="mx-auto max-w-3xl space-y-5">
      {!product && (
        <>
          <BackNavLink href={returnTo}>{t("backToProducts")}</BackNavLink>
          <h1 className="text-title [font-size:var(--text-display)] [font-weight:var(--font-weight-title)]">
            {t("manualTitle")}
          </h1>
        </>
      )}
      {product && <h2 className="[font-weight:var(--font-weight-title)]">{t("editTitle")}</h2>}
      <form onSubmit={handleSubmit} className="space-y-5">
        <fieldset
          disabled={busy}
          className="border-border grid gap-4 rounded-[var(--radius-xl)] border bg-[var(--surface)] p-4 sm:grid-cols-2"
        >
          <div className="min-w-0">
            <label htmlFor="purchase-store">{t("store")}</label>
            {product ? (
              <p id="purchase-store">{stores.find((store) => store.id === storeId)?.name}</p>
            ) : (
              <StoreCombobox
                id="purchase-store"
                options={storeOptions}
                value={storeId}
                onChange={setStoreId}
                placeholder={t("chooseStore")}
                emptyLabel={t("noStores")}
                mobileTitle={t("store")}
                mobileSearchPlaceholder={t("chooseStore")}
              />
            )}
            {!product && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setCreatingStore(true)}
                data-ph-event={POSTHOG_EVENTS.ORDER.PRODUCT_INLINE_STORE_OPENED}
              >
                {t("createStore")}
              </Button>
            )}
          </div>
          <div>
            <label htmlFor="purchase-currency">{t("currency")}</label>
            {product ? (
              <p id="purchase-currency">{currency}</p>
            ) : (
              <Select
                id="purchase-currency"
                value={currency}
                onChange={setCurrency}
                options={currencyOptions.map((code) => ({ value: code, label: code }))}
                required
              />
            )}
          </div>
          {showsRate && (
            <div>
              <label htmlFor="purchase-rate">{t("rate", { currency, base: baseCurrencyCode ?? "" })}</label>
              <Input
                id="purchase-rate"
                name="exchangeRate"
                inputMode="decimal"
                defaultValue={product?.exchangeRate ?? ""}
              />
            </div>
          )}
          <div>
            <label htmlFor="purchase-date">{t("purchaseDate")}</label>
            <DatePickerInput
              id="purchase-date"
              value={purchaseDate}
              onChange={setPurchaseDate}
              placeholder={t("unspecified")}
              locale={locale}
              disableFuture
            />
          </div>
          <div>
            <label htmlFor="arrival-from">{t("arrivalFrom")}</label>
            <DatePickerInput
              id="arrival-from"
              value={from}
              onChange={setFrom}
              placeholder={t("unspecified")}
              locale={locale}
            />
          </div>
          <div>
            <label htmlFor="arrival-to">{t("arrivalTo")}</label>
            <DatePickerInput
              id="arrival-to"
              value={to}
              onChange={setTo}
              placeholder={t("unspecified")}
              locale={locale}
            />
          </div>
        </fieldset>
        <fieldset
          disabled={busy}
          className="border-border space-y-3 rounded-[var(--radius-xl)] border bg-[var(--surface)] p-4"
        >
          <legend className="px-1 [font-weight:var(--font-weight-title)]">{t(product ? "product" : "title")}</legend>
          {lines.map((line) => (
            <div key={line.key} className="border-border grid gap-3 border-b pb-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`line-name-${line.key}`}>{t("name")}</label>
                <Input
                  id={`line-name-${line.key}`}
                  required
                  value={line.name}
                  maxLength={500}
                  onChange={(event) => changeLine(line.key, { name: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor={`line-category-${line.key}`}>{t("category")}</label>
                <Select
                  id={`line-category-${line.key}`}
                  value={line.productTypeKey}
                  placeholder={t("unspecified")}
                  onChange={(value) => changeLine(line.key, { productTypeKey: value })}
                  options={productTypes}
                  onClear={() => changeLine(line.key, { productTypeKey: null })}
                  clearLabel={t("clear")}
                />
              </div>
              <div>
                <label htmlFor={`line-quantity-${line.key}`}>{t("quantity")}</label>
                <Input
                  id={`line-quantity-${line.key}`}
                  type="number"
                  min={1}
                  required
                  value={line.quantity}
                  onChange={(event) => changeLine(line.key, { quantity: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor={`line-price-${line.key}`}>{t("unitPrice")}</label>
                <Input
                  id={`line-price-${line.key}`}
                  inputMode="decimal"
                  required={!product}
                  value={line.unitPrice}
                  onChange={(event) => changeLine(line.key, { unitPrice: event.target.value })}
                />
              </div>
              {lines.length > 1 && (
                <Button
                  variant="ghost"
                  size="sm"
                  leadingIcon={<Trash2 size={16} aria-hidden />}
                  onClick={() => setLines((previous) => previous.filter((item) => item.key !== line.key))}
                >
                  {t("removeProduct")}
                </Button>
              )}
            </div>
          ))}
          {lines.some((line) => Number(line.quantity) > 1) && (
            <p className="text-text-muted text-sm">{t("quantityHint")}</p>
          )}
          {!product && (
            <Button
              variant="secondary"
              leadingIcon={<Plus size={16} aria-hidden />}
              onClick={addLine}
              data-ph-event={POSTHOG_EVENTS.ORDER.PRODUCT_LINE_ADDED}
            >
              {t("addProduct")}
            </Button>
          )}
          {explicitTotal ? (
            <div>
              <label htmlFor="product-total">{t("total")}</label>
              <Input
                id="product-total"
                value={lineCost}
                onChange={(event) => setLineCost(event.target.value)}
                required
                inputMode="decimal"
              />
            </div>
          ) : (
            <p className="[font-weight:var(--font-weight-title)] tabular-nums" aria-live="polite">
              {t("totalValue", { amount: currency ? formatAmountWithSymbol(total, currency, locale) : total })}
            </p>
          )}
        </fieldset>
        {product ? (
          <div>
            <label htmlFor="product-note">{t("note")}</label>
            <Textarea id="product-note" name="note" rows={3} maxLength={2000} defaultValue={product.note ?? ""} />
          </div>
        ) : (
          <fieldset
            disabled={busy}
            className="border-border space-y-3 rounded-[var(--radius-xl)] border bg-[var(--surface)] p-4"
          >
            <legend className="px-1 [font-weight:var(--font-weight-title)]">{t("initialPayment")}</legend>
            <Select
              value={paymentMode}
              aria-label={t("initialPayment")}
              onChange={setPaymentMode}
              options={[
                { value: "none", label: t("noPayment") },
                { value: "advance", label: t("advance") },
                { value: "full", label: t("fullPayment") },
              ]}
            />
            {paymentMode === "advance" && (
              <div>
                <label htmlFor="initial-payment">{t("amount")}</label>
                <Input
                  id="initial-payment"
                  inputMode="decimal"
                  required
                  value={advance}
                  onChange={(event) => setAdvance(event.target.value)}
                />
              </div>
            )}
          </fieldset>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            {t("save")}
          </Button>
          <Button as="a" href={returnTo} variant="ghost">
            {t("back")}
          </Button>
        </div>
      </form>
      {creatingStore && (
        <InlineStoreDialog userId={userId} onClose={() => setCreatingStore(false)} onCreated={handleStoreCreated} />
      )}
    </section>
  );
}

function InlineStoreDialog({
  userId,
  onClose,
  onCreated,
}: {
  userId: string;
  onClose: () => void;
  onCreated: (store: Props["stores"][number]) => void;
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
        else setError(t(result.code === "country-required" ? "countryRequired" : "error"));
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
        label: t(candidates.length ? "createAnyway" : "createStore"),
        onClick: handleCreate,
        disabled: !name.trim() || busy,
      }}
      secondaryAction={{ label: t("back"), onClick: onClose }}
    >
      <div className="space-y-3">
        <label htmlFor="inline-store-name">{t("name")}</label>
        <Input
          id="inline-store-name"
          value={name}
          maxLength={200}
          disabled={busy}
          onChange={(event) => {
            setName(event.target.value);
            setCandidates([]);
          }}
        />
        {candidates.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <p className="w-full">{t("duplicateStore")}</p>
            {candidates.map((store) => (
              <Button
                variant="secondary"
                key={store.storeId}
                disabled={busy}
                onClick={() => onCreated({ id: store.storeId, name: store.name })}
              >
                {store.name}
              </Button>
            ))}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
