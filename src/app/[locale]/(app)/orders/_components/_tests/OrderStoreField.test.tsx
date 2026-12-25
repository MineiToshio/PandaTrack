import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import common from "@/i18n/locales/en/common.json";
import components from "@/i18n/locales/en/components.json";
import countries from "@/i18n/locales/en/countries.json";
import orders from "@/i18n/locales/en/orders.json";
import type { IntakeFill } from "@/lib/imageIntake/intakeFormFill";
import OrderStoreField from "../share/OrderStoreField";

const { createStore, confirmMatch } = vi.hoisted(() => ({ createStore: vi.fn(), confirmMatch: vi.fn() }));
vi.mock("../../_actions/imageIntakeStoreActions", () => ({
  createStoreFromIntakeAction: createStore,
  confirmStoreMatchAction: confirmMatch,
}));

const onChange = vi.fn();
const NO_READ_STORE: IntakeFill["store"] = { matchedStoreId: null, name: null, phone: null, candidates: [] };

function Harness({ read }: { read: IntakeFill["store"] | null }) {
  const [options, setOptions] = useState<{ id: string; name: string }[]>([
    { id: "s1", name: "Pop Dealer" },
    { id: "s2", name: "Manga House" },
  ]);
  const [value, setValue] = useState<string | null>(null);
  return (
    <>
      <OrderStoreField
        id="store"
        userId="u"
        options={options}
        value={value}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
        onCreated={(store) => setOptions((current) => [...current, store])}
        read={read}
        error={false}
      />
      <output>{options.find(({ id }) => id === value)?.name ?? "none"}</output>
    </>
  );
}

function renderField(read: IntakeFill["store"] | null = null) {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ orders, common, components, countries }}>
      <Harness read={read} />
    </NextIntlClientProvider>,
  );
}

function typeNewStore(name: string) {
  fireEvent.click(document.getElementById("store")!);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: name } });
}
const press = async (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

beforeEach(() => {
  vi.clearAllMocks();
  confirmMatch.mockResolvedValue({ ok: true });
  createStore.mockResolvedValue({ ok: true, storeId: "new", name: "Akiba" });
});

it("creates the store typed in the search, with the keyboard alone, and selects it", async () => {
  renderField();
  typeNewStore("Akiba");
  await act(async () => void fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Akiba"));
  expect(createStore).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ name: "Akiba", expectedUserId: "u", source: "manual" }),
  );
  expect(onChange).toHaveBeenLastCalledWith("new");
});

it("offers the similar store before creating another", async () => {
  createStore.mockResolvedValueOnce({
    ok: false,
    code: "possible-duplicate",
    candidates: [{ storeId: "s1", name: "Pop Dealer" }],
  });
  renderField({ ...NO_READ_STORE, name: "Pop Dealers" });
  await press("Create the store “Pop Dealers”");
  expect(screen.getByText(orders.products.duplicateStore)).toBeInTheDocument();
  await press(orders.products.createAnyway);
  expect(createStore).toHaveBeenLastCalledWith(
    expect.objectContaining({ name: "Pop Dealers", confirmDuplicate: true, source: "image" }),
  );
  expect(onChange).toHaveBeenLastCalledWith("new");
});

it("asks for the country right there when none is set", async () => {
  createStore.mockResolvedValueOnce({ ok: false, code: "country-required" });
  renderField({ ...NO_READ_STORE, name: "Akiba" });
  await press("Create the store “Akiba”");
  expect(screen.getByText("Which country is Akiba in?")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: orders.products.createStore })).toBeDisabled();
  fireEvent.click(document.getElementById("store-country")!);
  fireEvent.click(screen.getByRole("option", { name: "Mexico" }));
  await press(orders.products.createStore);
  expect(createStore).toHaveBeenLastCalledWith(expect.objectContaining({ countryCode: "MX" }));
  expect(onChange).toHaveBeenLastCalledWith("new");
});

it("offers the stores that look like the one in the photos and remembers the pick", async () => {
  renderField({
    ...NO_READ_STORE,
    name: "Pop",
    phone: "999",
    candidates: [
      { storeId: "s1", name: "Pop Dealer" },
      { storeId: "gone", name: "Not in the list" },
    ] as IntakeFill["store"]["candidates"],
  });
  expect(screen.queryByRole("button", { name: "Not in the list" })).toBeNull();
  await press("Pop Dealer");
  expect(onChange).toHaveBeenLastCalledWith("s1");
  expect(confirmMatch).toHaveBeenCalledExactlyOnceWith({ storeId: "s1", phone: "999", candidateCount: 1 });
});

it("says when the store could not be created", async () => {
  createStore.mockRejectedValueOnce(new Error("offline"));
  renderField({ ...NO_READ_STORE, name: "Akiba" });
  await press("Create the store “Akiba”");
  expect(screen.getByText(orders.products.form.storeCreateError)).toBeInTheDocument();
  expect(onChange).not.toHaveBeenCalled();
});
