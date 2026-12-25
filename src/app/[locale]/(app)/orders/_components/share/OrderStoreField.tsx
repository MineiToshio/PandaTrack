"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import Button from "@/components/core/Button/Button";
import FieldErrorMsg from "@/components/core/FieldErrorMsg";
import Select from "@/components/core/Select";
import { StoreCombobox, type StoreComboboxOption } from "@/components/modules/StoreCombobox";
import { COUNTRY_CODES } from "@/lib/catalog/collectorCountries";
import type { IntakeFill } from "@/lib/imageIntake/intakeFormFill";
import { confirmStoreMatchAction, createStoreFromIntakeAction } from "../../_actions/imageIntakeStoreActions";

type StoreOption = StoreComboboxOption;

/** What creating a store still needs from the collector. */
type Question =
  | { kind: "duplicate"; name: string; countryCode?: string; candidates: { storeId: string; name: string }[] }
  | { kind: "country"; name: string; isDuplicateConfirmed: boolean };

type Props = {
  id: string;
  userId: string;
  options: StoreOption[];
  value: string | null;
  onChange: (storeId: string | null) => void;
  onCreated: (store: StoreOption) => void;
  /** The store the photos name, while the form still shows a reading. */
  read: IntakeFill["store"] | null;
  error: boolean;
};

/**
 * Picks the store of a purchase or creates it on the spot. A similar store or a missing country is asked
 * right below the field, never in another screen: the collector is adding a purchase, not a store.
 */
export default function OrderStoreField({ id, userId, options, value, onChange, onCreated, read, error }: Props) {
  const t = useTranslations("orders.products");
  const tCountries = useTranslations("countries");
  const [question, setQuestion] = useState<Question | null>(null);
  const [country, setCountry] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [isCreating, startCreating] = useTransition();
  const candidates = read?.candidates.filter(({ storeId }) => options.some((option) => option.id === storeId)) ?? [];

  async function create(name: string, answers: { confirmDuplicate?: boolean; countryCode?: string } = {}) {
    setFailure(null);
    setQuestion(null);
    try {
      const result = await createStoreFromIntakeAction({
        name,
        ...answers,
        phone: read?.phone ?? null,
        wasAmbiguous: candidates.length > 0,
        expectedUserId: userId,
        source: read ? "image" : "manual",
      });
      if (result.ok) {
        const store = { id: result.storeId, name: result.name };
        onCreated(store);
        return store;
      }
      if (result.code === "possible-duplicate" && result.candidates?.length)
        setQuestion({ kind: "duplicate", name, countryCode: answers.countryCode, candidates: result.candidates });
      else if (result.code === "country-required")
        setQuestion({ kind: "country", name, isDuplicateConfirmed: Boolean(answers.confirmDuplicate) });
      else setFailure(t("form.storeCreateError"));
    } catch {
      setFailure(t("form.storeCreateError"));
    }
    return null;
  }

  function handleCreate(name: string, answers?: Parameters<typeof create>[1]) {
    startCreating(async () => {
      const store = await create(name, answers);
      if (store) onChange(store.id);
    });
  }

  function handlePick(storeId: string | null) {
    setQuestion(null);
    setFailure(null);
    onChange(storeId);
    // Teaches the matcher which store that phone belongs to. The pick stands whatever it answers.
    if (storeId && read && storeId !== read.matchedStoreId && options.some((option) => option.id === storeId))
      void confirmStoreMatchAction({
        storeId,
        phone: read.phone,
        candidateCount: candidates.length || undefined,
      }).catch(() => undefined);
  }

  const showsReadStore = !value && !question && !isCreating && Boolean(read?.name || candidates.length);

  return (
    <div className="space-y-2">
      <StoreCombobox
        id={id}
        options={options}
        value={value}
        onChange={handlePick}
        onCreate={(name) =>
          new Promise((resolve) => {
            startCreating(async () => resolve(await create(name)));
          })
        }
        createLabel={(name) => t("form.createNamedStore", { name })}
        placeholder={t("chooseStore")}
        emptyLabel={t("noStores")}
        mobileTitle={t("store")}
        mobileSearchPlaceholder={t("chooseStore")}
        disabled={isCreating}
        error={error || Boolean(failure)}
      />
      {isCreating && (
        <p role="status" className="text-[11.5px] [color:var(--text-muted)]">
          {t("form.creatingStore")}
        </p>
      )}
      {showsReadStore && (
        <Prompt text={candidates.length ? t("form.whichStore") : t("form.storeNotListed")}>
          {candidates.map((store) => (
            <Button
              key={store.storeId}
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => handlePick(store.storeId)}
            >
              {store.name}
            </Button>
          ))}
          {read?.name && (
            <Button type="button" variant="tonal" size="sm" onClick={() => handleCreate(read.name ?? "")}>
              {t("form.createNamedStore", { name: read.name })}
            </Button>
          )}
        </Prompt>
      )}
      {question?.kind === "duplicate" && (
        <Prompt text={t("duplicateStore")}>
          {question.candidates.map((store) => (
            <Button
              key={store.storeId}
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                if (!options.some((option) => option.id === store.storeId))
                  onCreated({ id: store.storeId, name: store.name });
                handlePick(store.storeId);
              }}
            >
              {store.name}
            </Button>
          ))}
          <Button
            type="button"
            variant="tonal"
            size="sm"
            onClick={() => handleCreate(question.name, { confirmDuplicate: true, countryCode: question.countryCode })}
          >
            {t("createAnyway")}
          </Button>
        </Prompt>
      )}
      {question?.kind === "country" && (
        <Prompt text={t("form.storeCountryQuestion", { name: question.name })}>
          <div className="min-w-0 flex-1 basis-40">
            <Select
              id={`${id}-country`}
              aria-label={t("form.storeCountry")}
              value={country}
              placeholder={t("form.storeCountry")}
              onChange={setCountry}
              options={COUNTRY_CODES.map((code) => ({ value: code, label: tCountries(code) }))}
            />
          </div>
          <Button
            type="button"
            variant="tonal"
            size="md"
            disabled={!country}
            onClick={() =>
              handleCreate(question.name, {
                confirmDuplicate: question.isDuplicateConfirmed,
                countryCode: country ?? undefined,
              })
            }
          >
            {t("createStore")}
          </Button>
        </Prompt>
      )}
      {failure && <FieldErrorMsg>{failure}</FieldErrorMsg>}
    </div>
  );
}

function Prompt({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div
      role="status"
      className="space-y-2.5 rounded-xl p-3 [background:var(--surface-elevated)] [border:1px_solid_var(--border)]"
    >
      <p className="text-[13px] leading-snug [color:var(--text-secondary)]">{text}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
