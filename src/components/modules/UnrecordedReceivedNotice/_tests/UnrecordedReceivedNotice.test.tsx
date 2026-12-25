import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UnrecordedReceivedStore } from "@/lib/data/orders/unrecordedReceivedQueries";
import en from "@/i18n/locales/en/cashStrip.json";
import es from "@/i18n/locales/es/cashStrip.json";
import UnrecordedReceivedNotice, { type UnrecordedReceivedNoticeProps } from "../UnrecordedReceivedNotice";

const openPayment = vi.hoisted(() => vi.fn());
const capture = vi.hoisted(() => vi.fn());
const url = vi.hoisted(() => ({ search: "" }));
vi.mock("@/components/modules/PayProducts", () => ({ usePayProducts: () => ({ openPayment }) }));
vi.mock("posthog-js", () => ({ default: { capture } }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(url.search) }));

const AMI: UnrecordedReceivedStore = {
  storeId: "s1",
  storeName: "AmiAmi",
  products: [
    { id: "p1", name: "Rem" },
    { id: "p2", name: "Asuka" },
  ],
  totals: [{ currencyCode: "PEN", amountMinor: 12_050 }],
};
const NIN: UnrecordedReceivedStore = {
  storeId: "s2",
  storeName: "Nin-Nin",
  products: [{ id: "p3", name: "Miku" }],
  totals: [{ currencyCode: "PEN", amountMinor: 950 }],
};

function show(props: Partial<UnrecordedReceivedNoticeProps> = {}) {
  const { locale = "es" } = props;
  return render(
    <NextIntlClientProvider locale={locale} messages={{ cashStrip: locale === "es" ? es : en }}>
      <UnrecordedReceivedNotice stores={[AMI]} locale={locale} surface="orders" {...props} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  url.search = "";
});

describe("UnrecordedReceivedNotice", () => {
  it("renders nothing without products", () => {
    expect(show({ stores: [] }).container).toBeEmptyDOMElement();
  });

  it("opens the store's payment with its products ticked", async () => {
    show();
    expect(screen.getByRole("region")).toHaveTextContent(/120\.50 de algo que ya te llegó, sin pago registrado/);
    await userEvent.click(screen.getByRole("button", { name: "Registrar pago" }));
    expect(openPayment).toHaveBeenCalledWith({
      storeId: "s1",
      storeName: "AmiAmi",
      source: "notice",
      products: AMI.products,
    });
    expect(capture).toHaveBeenCalledWith("orders_unrecorded_notice_clicked", { surface: "orders", store_count: 1 });
  });

  it("adds up several stores and links to the list that holds them", () => {
    show({ stores: [AMI, NIN], locale: "en" });
    expect(screen.getByRole("region")).toHaveTextContent(/130\.00 for things you already received/);
    const link = screen.getByRole("link", { name: "Record payment" });
    expect(link).toHaveAttribute("href", "/en/orders?view=received&balance=true");
    expect(link).toHaveAttribute("data-ph-event", "orders_unrecorded_notice_clicked");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("names each currency when there is more than one, without converting", () => {
    show({ stores: [{ ...AMI, totals: [...AMI.totals, { currencyCode: "USD", amountMinor: 9_000 }] }] });
    expect(screen.getByRole("region")).toHaveTextContent(/120\.50 PEN y .*90\.00 USD/);
  });

  it("asks to pick the store instead of linking to the list already on screen", () => {
    url.search = "view=received&balance=true";
    show({ stores: [AMI, NIN] });
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("region")).toHaveTextContent(es.notice.chooseStore);
  });

  it("explains on the dashboard why the totals do not add up", () => {
    show({ surface: "dashboard" });
    expect(screen.getByRole("region")).toHaveTextContent(es.notice.notDebt);
  });
});
