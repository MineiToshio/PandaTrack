-- Run after promotion of the direct product writer. Submit this entire file in
-- one PostgreSQL query (Prisma migrate deploy) for atomic DDL and guard checks.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = pg_catalog, public, pg_temp;
SET LOCAL TIME ZONE 'UTC';
LOCK TABLE public.delivery, public.delivery_order_item, public.delivery_purchased_product,
  public.image_intake_usage, public.medal_unlock, public.notification_delivery, public."order",
  public.order_history, public.order_item, public.order_payment, public.payment_allocation,
  public.payment_allocation_split,
  public.purchased_product, public.store_account_adjustment, public.store_account_adjustment_line,
  public.store_payment IN ACCESS EXCLUSIVE MODE;

DO $contract$
BEGIN
  IF EXISTS (SELECT FROM payment_allocation_split)
    OR EXISTS (SELECT FROM payment_allocation
               WHERE "purchasedProductId" IS NULL OR "settlesTarget" OR "amountMinor" <= 0)
  THEN RAISE EXCEPTION 'Expected only positive, direct product allocations'; END IF;

  IF EXISTS (SELECT FROM store_payment
             WHERE "isHistoricalMirror" IS DISTINCT FROM ("migratedFromOrderId" IS NOT NULL))
  THEN RAISE EXCEPTION 'Payment provenance would be lost'; END IF;

  IF EXISTS (SELECT FROM image_intake_usage WHERE "orderId" IS NOT NULL)
    OR EXISTS (SELECT FROM store_account_adjustment)
    OR EXISTS (SELECT FROM store_account_adjustment_line)
  THEN RAISE EXCEPTION 'Unconverted image links or store adjustments remain'; END IF;

  -- Cancelled parcel links survive moves between stores and later cancellations.
  IF EXISTS (
    SELECT FROM delivery_purchased_product dp
    JOIN delivery d ON d.id = dp."deliveryId"
    JOIN purchased_product p ON p.id = dp."purchasedProductId"
    WHERE d."userId" IS DISTINCT FROM p."userId"
       OR (d.status <> 'CANCELLED' AND (d."storeId" IS DISTINCT FROM p."storeId"
           OR p."cancelledAt" IS NOT NULL))
  ) OR EXISTS (
    SELECT FROM delivery_purchased_product dp JOIN delivery d ON d.id = dp."deliveryId"
    WHERE d.status <> 'CANCELLED' GROUP BY dp."purchasedProductId" HAVING count(*) > 1
  ) THEN RAISE EXCEPTION 'Inconsistent product or owner on a parcel'; END IF;

  IF EXISTS (SELECT FROM medal_unlock WHERE "seenAt" IS NOT NULL)
    OR EXISTS (SELECT FROM notification_delivery WHERE "subjectType" = 'ORDER')
  THEN RAISE EXCEPTION 'Medal timestamps or order notification subjects remain'; END IF;
END $contract$;

ALTER TABLE payment_allocation
  DROP CONSTRAINT "payment_allocation_orderId_fkey",
  DROP CONSTRAINT "payment_allocation_orderItemId_fkey";
DROP INDEX "payment_allocation_orderId_idx", "payment_allocation_orderItemId_idx";
ALTER TABLE payment_allocation
  DROP COLUMN "orderId", DROP COLUMN "orderItemId", DROP COLUMN "settlesTarget";
ALTER TABLE store_payment DROP COLUMN "migratedFromOrderId";
ALTER TABLE image_intake_usage DROP COLUMN "orderId";
DROP TABLE payment_allocation_split;
DROP TABLE store_account_adjustment_line;
DROP TABLE store_account_adjustment;
DROP TABLE delivery_order_item;
DROP TABLE order_history;
DROP TABLE order_payment;
DROP TABLE order_item;
DROP TABLE "order";
DROP TYPE "OrderHistoryEventType", "OrderItemDeliveryState", "OrderStatus";

ALTER TABLE medal_unlock DROP COLUMN "seenAt";
CREATE TYPE public."NotificationSubjectType_next" AS ENUM ('DELIVERY','STORE');
ALTER TABLE notification_delivery ALTER COLUMN "subjectType"
  TYPE "NotificationSubjectType_next" USING "subjectType"::text::"NotificationSubjectType_next";
DROP TYPE "NotificationSubjectType";
ALTER TYPE "NotificationSubjectType_next" RENAME TO "NotificationSubjectType";
