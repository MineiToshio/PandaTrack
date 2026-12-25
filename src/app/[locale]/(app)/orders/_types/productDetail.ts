import type { StoreRemovalReason, StoreStatus } from "../../../../../../generated/prisma/client";

/**
 * The product detail the Orders modal renders. A plain, serializable projection of the ledger's
 * `Product` so a Server Action can hand it to the client without leaking allocation internals.
 */
export type ProductDetailPayment = {
  id: string;
  paymentDate: Date;
  /** This product's share of the payment, in minor units. */
  amountMinor: number;
  /** The whole payment the share comes from, when it was split across products. */
  sourceAmountMinor: number;
  shared: boolean;
  /** The payment was recorded by a receipt ("Ya me llegó") rather than by hand. */
  settledOnArrival: boolean;
};

export type ProductDetailCredit = {
  currencyCode: string;
  paymentDate: Date;
  remainderMinor: number;
};

export type ProductDetail = {
  id: string;
  name: string;
  quantity: number;
  productTypeKey: string | null;
  store: {
    id: string;
    slug: string;
    name: string;
    logoUrl: string | null;
    status: StoreStatus;
    removalReason: StoreRemovalReason | null;
  };
  currencyCode: string;
  lineTotal: number;
  unitPrice: number | null;
  paid: number;
  balance: number;
  isEstimated: boolean;
  purchaseDate: Date;
  expectedDeliveryFrom: Date | null;
  expectedDeliveryTo: Date | null;
  deliveryState: "NONE" | "ARRIVED_AT_STORE" | "IN_TRANSIT" | "DELIVERED";
  delivery: {
    id: string;
    status: "IN_TRANSIT" | "DELIVERED" | "CANCELLED";
    deliveryDate: Date | null;
    receivedDate: Date | null;
    expectedArrivalFrom: Date | null;
    expectedArrivalTo: Date | null;
  } | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  cancellationDisposition: "LOST" | "CREDIT" | null;
  note: string | null;
  payments: ProductDetailPayment[];
  /** Dated store credit the "Pagué el saldo" flow may apply before recording cash. */
  credits: ProductDetailCredit[];
};

/** What a row hands the modal so its header can render before the detail arrives. */
export type ProductDetailPreview = { id: string; name: string; storeName?: string };

export type ProductDetailView = "pending" | "received" | "cancelled";

export function productDetailView(product: Pick<ProductDetail, "cancelledAt" | "deliveryState">): ProductDetailView {
  if (product.cancelledAt) return "cancelled";
  return product.deliveryState === "DELIVERED" ? "received" : "pending";
}
