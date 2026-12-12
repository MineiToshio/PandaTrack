import { DeliveryStatus, NotificationSubjectType, NotificationType } from "../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { productInclude, projectProduct } from "../orders/productQueries";
import {
  REMINDER_ARRIVAL_LEAD_DAYS,
  REMINDER_COARSE_WINDOW_PADDING_DAYS,
  REMINDER_PAYMENT_LEAD_DAYS,
} from "@/lib/notifications/reminderConstants";

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export type ReminderNotificationType =
  typeof NotificationType.PAYMENT_DUE | typeof NotificationType.ARRIVAL_DUE | typeof NotificationType.ARRIVAL_OVERDUE;

export interface ReminderCandidate {
  userId: string;
  type: ReminderNotificationType;
  subjectType: NotificationSubjectType;
  subjectId: string;

  dueDate: Date;

  descriptor: string;
  locale: string | null;
  timezone: string | null;
}

const HAS_ACTIVE_SUBSCRIPTION = { pushSubscriptions: { some: {} } } as const;

function daysFromNow(now: Date, days: number): Date {
  return new Date(now.getTime() + days * MILLISECONDS_PER_DAY);
}

function coarseDueBounds(now: Date, leadDays: number): { gte: Date; lte: Date } {
  return {
    gte: daysFromNow(now, -REMINDER_COARSE_WINDOW_PADDING_DAYS),
    lte: daysFromNow(now, leadDays + REMINDER_COARSE_WINDOW_PADDING_DAYS),
  };
}

function coarseOverdueUpperBound(now: Date): Date {
  return daysFromNow(now, REMINDER_COARSE_WINDOW_PADDING_DAYS);
}

async function candidates(now: Date, type: ReminderNotificationType): Promise<ReminderCandidate[]> {
  const overdue = type === NotificationType.ARRIVAL_OVERDUE;
  const payment = type === NotificationType.PAYMENT_DUE;
  const bounds = coarseDueBounds(now, payment ? REMINDER_PAYMENT_LEAD_DAYS : REMINDER_ARRIVAL_LEAD_DAYS);
  const lt = coarseOverdueUpperBound(now);
  const user = { select: { locale: true, timezone: true } } as const;
  const products = await prisma.purchasedProduct.findMany({
    where: {
      user: HAS_ACTIVE_SUBSCRIPTION,
      cancelledAt: null,
      ...(payment
        ? { deliveryItems: { none: { delivery: { status: "DELIVERED" } } } }
        : { readyAtStore: false, deliveryItems: { none: { delivery: { status: { not: "CANCELLED" } } } } }),
      ...(overdue
        ? { OR: [{ expectedDeliveryTo: { lt } }, { expectedDeliveryTo: null, expectedDeliveryFrom: { lt } }] }
        : { expectedDeliveryFrom: bounds }),
    },
    include: { ...productInclude, user },
  });
  const result = new Map<string, ReminderCandidate>();
  function add(
    row: {
      userId: string;
      storeId: string;
      currencyCode: string;
      store: { name: string };
      user: { locale: string | null; timezone: string | null };
    },
    dueDate: Date | null,
  ) {
    if (!dueDate) return;
    const subjectId = row.storeId + "|" + row.currencyCode;
    result.set(JSON.stringify([row.userId, subjectId, type, dueDate]), {
      userId: row.userId,
      type,
      subjectType: NotificationSubjectType.STORE,
      subjectId,
      dueDate,
      descriptor: row.store.name,
      ...row.user,
    });
  }
  for (const row of products) {
    if (payment && !projectProduct(row).balance) continue;
    add(row, overdue ? (row.expectedDeliveryTo ?? row.expectedDeliveryFrom) : row.expectedDeliveryFrom);
  }
  if (!payment) {
    const deliveries = await prisma.delivery.findMany({
      where: {
        user: HAS_ACTIVE_SUBSCRIPTION,
        status: DeliveryStatus.IN_TRANSIT,
        ...(overdue
          ? { OR: [{ expectedArrivalTo: { lt } }, { expectedArrivalTo: null, expectedArrivalFrom: { lt } }] }
          : { expectedArrivalFrom: bounds }),
      },
      include: {
        store: { select: { name: true } },
        user,
        purchasedProducts: { select: { purchasedProduct: { select: { currencyCode: true } } } },
      },
    });
    for (const d of deliveries) {
      const currencies = new Set(d.purchasedProducts.map((link) => link.purchasedProduct.currencyCode));
      if (!currencies.size) currencies.add(d.currencyCode);
      for (const currencyCode of currencies)
        add({ ...d, currencyCode }, overdue ? (d.expectedArrivalTo ?? d.expectedArrivalFrom) : d.expectedArrivalFrom);
    }
  }
  return [...result.values()];
}
export function getPaymentDueCandidates(now: Date) {
  return candidates(now, NotificationType.PAYMENT_DUE);
}
export function getArrivalDueCandidates(now: Date) {
  return candidates(now, NotificationType.ARRIVAL_DUE);
}
export function getArrivalOverdueCandidates(now: Date) {
  return candidates(now, NotificationType.ARRIVAL_OVERDUE);
}
export async function getAllReminderCandidates(now: Date): Promise<ReminderCandidate[]> {
  const hasPushSubscription = await prisma.pushSubscription.findFirst({ select: { id: true } });
  if (!hasPushSubscription) return [];

  const [paymentDue, arrivalDue, arrivalOverdue] = await Promise.all([
    getPaymentDueCandidates(now),
    getArrivalDueCandidates(now),
    getArrivalOverdueCandidates(now),
  ]);
  return [...paymentDue, ...arrivalDue, ...arrivalOverdue];
}
