import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OrderItemDeliveryState } from "@/types/productStatus";
import deliveries from "@/i18n/locales/es/deliveries.json";
import DeliveryEditForm, { type DeliveryEditInitialData } from "../DeliveryEditForm";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/es/deliveries" }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const action = vi.fn();

const product = (id: string, name: string) => ({
  orderId: id,
  orderHumanReadableId: `group ${name}`,
  orderDate: day("2026-05-01"),
  products: [
    {
      orderItemId: id,
      orderItemName: name,
      quantity: 1,
      productTypeKey: null,
      deliveryState: OrderItemDeliveryState.NONE,
      orderId: id,
      orderHumanReadableId: `group ${name}`,
      orderDate: day("2026-05-01"),
    },
  ],
});

const ARRIVAL: DeliveryEditInitialData = {
  id: "d",
  humanReadableId: "DLV-1",
  storeName: "Tienda Saga",
  deliveryDate: day("2026-06-01"),
  expectedArrivalFrom: null,
  expectedArrivalTo: null,
  cost: 0,
  currencyCode: "PEN",
  exchangeRate: null,
  needsExchangeRateUpdate: false,
  currentProductIds: ["a", "b", "c"],
  arrival: {
    receivedDate: day("2026-06-10"),
    payments: {
      a: [{ currencyCode: "PEN", amountMinor: 1050 }],
      b: [{ currencyCode: "USD", amountMinor: 2000 }],
    },
  },
};

function form(overrides: Partial<DeliveryEditInitialData> = {}) {
  return (
    <NextIntlClientProvider
      locale="es"
      messages={{ deliveries }}
      timeZone="America/Lima"
      onError={() => {}}
      getMessageFallback={({ key }) => key}
    >
      <DeliveryEditForm
        action={action}
        initialDelivery={{ ...ARRIVAL, ...overrides }}
        detailHref="/es/deliveries/d"
        products={{
          byOrder: [product("a", "Alfa"), product("b", "Beta"), product("c", "Gama"), product("n", "Nuevo")],
        }}
        baseCurrencyCode="PEN"
      />
    </NextIntlClientProvider>
  );
}
const renderForm = (overrides?: Partial<DeliveryEditInitialData>) => render(form(overrides));
const toggle = (name: string) => userEvent.click(screen.getByRole("checkbox", { name: new RegExp(name) }));
const save = () => userEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
const text = () => document.body.textContent!.replace(/\u00a0/g, " ");

describe("DeliveryEditForm correcting an arrival", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    action.mockResolvedValue({ success: true, deliveryId: "d" });
  });

  it("asks for the arrival date and expects nothing else", () => {
    renderForm();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Corregir llegada");
    expect(screen.getByLabelText(/^Fecha de llegada/)).toBeInTheDocument();
    expect(screen.queryByText("Fecha de envío")).toBeNull();
    expect(screen.queryByText("Llegada estimada")).toBeNull();
    expect(screen.queryByText("Llegada est.")).toBeNull();
  });

  it("says which payment goes away with a product before saving", async () => {
    renderForm();
    expect(text()).not.toContain("se quita su pago");
    await toggle("Alfa");
    expect(text()).toContain("vuelve a Pedidos como pendiente y se quita su pago de S/ 10.50");
    expect(text()).toContain("1 producto vuelve a Pedidos al guardar. Se quita el pago de S/ 10.50 PEN anotado");

    // Two currencies are named, never added up.
    await toggle("Beta");
    expect(text()).toMatch(
      /2 productos vuelven a Pedidos al guardar\. Se quita el pago de S\/ 10\.50 PEN \+ [^+]*20\.00/,
    );

    await toggle("Alfa");
    await toggle("Beta");
    expect(text()).not.toContain("se quita su pago");
  });

  it("does not announce a payment for a product that had none", async () => {
    renderForm();
    await toggle("Gama");
    expect(text()).toContain("Al guardar vuelve a Pedidos como pendiente");
    expect(text()).not.toContain("se quita su pago");
    expect(text()).not.toContain("Se quita el pago");
  });

  it("sends the correction with the arrival as it was opened, even if the page refreshed since", async () => {
    const { rerender } = renderForm();
    await toggle("Alfa");
    await toggle("Nuevo");
    // Someone else's correction arrives with a refresh: this form never showed it.
    rerender(form({ cost: 700, currentProductIds: ["a"] }));
    await save();

    await waitFor(() => expect(push).toHaveBeenCalledWith("/es/deliveries/d"));
    const sent = action.mock.lastCall![1] as FormData;
    expect(JSON.parse(sent.get("productIds") as string)).toEqual(["b", "c", "n"]);
    expect(sent.get("receivedDate")).toBe("2026-06-10");
    expect(sent.has("deliveryDate")).toBe(false);
    expect(JSON.parse(sent.get("expected") as string)).toEqual({
      productIds: ["a", "b", "c"],
      receivedDate: "2026-06-10",
      cost: 0,
      currencyCode: "PEN",
      exchangeRate: null,
    });
  });

  it("needs no rate for a foreign currency until there is a cost to convert", async () => {
    renderForm({ currencyCode: "USD" });
    expect(screen.queryByLabelText(/^Tipo de cambio/)).toBeNull();
    const cost = screen.getByLabelText(/^Costo de envío/);
    await userEvent.clear(cost);
    await userEvent.type(cost, "5");
    expect(screen.getByLabelText(/^Tipo de cambio/)).toBeInTheDocument();
    await save();
    expect(action).not.toHaveBeenCalled();
  });

  it("never lets an arrival end up with no products", async () => {
    renderForm();
    for (const name of ["Alfa", "Beta", "Gama"]) await toggle(name);
    await save();
    expect(screen.getByText("Selecciona al menos un producto.")).toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();
  });

  it.each([
    ["ARRIVAL_CHANGED", "Esta llegada cambió mientras la corregías"],
    ["INVALID_STATUS", "No se pudo corregir"],
    ["RECEIVED_BEFORE_PURCHASE", "anterior a la compra"],
  ])("explains a refusal with %s and stays on the form", async (error, message) => {
    action.mockResolvedValue({ success: false, error });
    renderForm();
    await toggle("Alfa");
    await save();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("DeliveryEditForm on a delivery that is still on its way", () => {
  it("keeps its own dates, texts and fields", async () => {
    action.mockResolvedValue({ success: true, deliveryId: "d" });
    renderForm({ arrival: undefined });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Editar entrega");
    expect(screen.getByLabelText(/^Llegada estimada/)).toBeInTheDocument();
    await toggle("Alfa");
    expect(text()).toContain("Al guardar vuelve a Listo en tienda");
    await save();
    const sent = action.mock.lastCall![1] as FormData;
    expect(sent.get("deliveryDate")).toBe("2026-06-01");
    expect(sent.has("receivedDate")).toBe(false);
    expect(sent.has("expected")).toBe(false);
  });
});
