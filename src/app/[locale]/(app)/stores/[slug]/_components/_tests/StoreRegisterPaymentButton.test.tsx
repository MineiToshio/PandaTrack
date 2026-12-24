import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import StoreRegisterPaymentButton from "../StoreRegisterPaymentButton";

const { openPayment, state } = vi.hoisted(() => ({ openPayment: vi.fn(), state: { debts: [] as object[] } }));
vi.mock("next-intl", () => ({ useTranslations: (namespace: string) => (key: string) => `${namespace}.${key}` }));
vi.mock("@/components/modules/PayProducts", () => ({ usePayProducts: () => ({ openPayment }) }));
vi.mock("../StorePaymentStateProvider", () => ({
  useStorePaymentState: () => ({ storeDebtByCurrency: state.debts }),
}));

const debt = (debtMinor: number, openOrderDebtMinor: number, unrecordedPaymentsMinor: number) => ({
  currencyCode: "PEN",
  debtMinor,
  openOrderDebtMinor,
  unrecordedPaymentsMinor,
});

const renderButton = () => render(<StoreRegisterPaymentButton storeId="s1" storeName="Pop Dealer" />);

describe("StoreRegisterPaymentButton", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ["a pending product is unpaid", [debt(500, 500, 0)]],
    ["only a received product is unpaid", [debt(500, 0, 500)]],
    ["money without a product covers it all", [debt(-100, 500, 0)]],
    ["only the second currency is unpaid", [debt(0, 0, 0), debt(500, 500, 0)]],
  ])("opens the payment here when %s", (_case, debts) => {
    state.debts = debts;
    renderButton();
    fireEvent.click(screen.getByRole("button", { name: "stores.redesign.detail.actions.registerPayment" }));
    expect(openPayment).toHaveBeenCalledExactlyOnceWith({ storeId: "s1", storeName: "Pop Dealer", source: "store" });
  });

  it.each([
    ["nothing was bought", []],
    ["everything is paid", [debt(-100, 0, 0)]],
  ])("is not offered when %s", (_case, debts) => {
    state.debts = debts;
    renderButton();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
