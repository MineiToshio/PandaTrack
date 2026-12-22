-- Pause writers until the direct-only binary is promoted.
-- Send the entire file as one PostgreSQL query, as Prisma migrate deploy does.
-- Statement-by-statement execution would release the locks and temporary tables.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = pg_catalog, public, pg_temp;
SET LOCAL TIME ZONE 'UTC';
LOCK TABLE public.delivery, public.delivery_order_item, public.delivery_purchased_product,
  public.image_intake_usage, public.medal_unlock, public.notification_delivery, public."order",
  public.order_history, public.order_item, public.order_payment, public.payment_allocation,
  public.payment_allocation_split, public.point_ledger_entry, public.progression_settings,
  public.purchased_product, public.store_account_adjustment, public.store_account_adjustment_line,
  public.store_payment, public.user_progress IN ACCESS EXCLUSIVE MODE;

-- Compare with the clean migration chain, including incoming foreign keys and triggers.
DO $preflight$
BEGIN
  IF (
SELECT encode(sha256(convert_to(string_agg(entry, E'\n' ORDER BY entry COLLATE "C"),'UTF8')),'hex')
FROM (
 SELECT conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid) entry
 FROM pg_constraint WHERE connamespace='public'::regnamespace AND conrelid::regclass::text <> '_prisma_migrations' AND contype IN ('c','f','p','u')
 UNION ALL SELECT pg_get_triggerdef(oid) FROM pg_trigger
 WHERE NOT tgisinternal AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace)
 UNION ALL SELECT indexdef FROM pg_indexes WHERE tablename <> '_prisma_migrations' AND schemaname='public'
) dependencies
  ) <> '112aed0f2404d4df014ee4c1a90b3a1227f6657f2e4c8e7ee1921bf326c5c034'
  OR EXISTS (SELECT FROM pg_constraint WHERE connamespace='public'::regnamespace AND NOT convalidated)
  OR EXISTS (SELECT FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid
             WHERE c.relnamespace='public'::regnamespace AND NOT (i.indisvalid AND i.indisready))
  OR EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND (relkind IN ('v','m') OR relrowsecurity))
  OR EXISTS (SELECT FROM pg_constraint WHERE confrelid IN
    (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace) AND connamespace<>'public'::regnamespace)
  THEN RAISE EXCEPTION 'Unexpected catalog dependencies'; END IF;

  IF EXISTS (SELECT FROM purchased_product GROUP BY "userId","batchId",position HAVING count(*)>1)
    OR EXISTS (SELECT FROM purchased_product WHERE btrim("batchId")='' OR "lineTotal"<0 OR quantity<=0
       OR "purchaseDate"::date<>"purchaseDate" OR "expectedDeliveryFrom"::date<>"expectedDeliveryFrom"
       OR "expectedDeliveryTo"::date<>"expectedDeliveryTo" OR "expectedDeliveryFrom">"expectedDeliveryTo")
    OR EXISTS (SELECT FROM store_payment WHERE "paymentDate"::date<>"paymentDate"
       OR ("currencyCode" IN ('CLP','JPY','KRW') AND amount%100<>0))
    OR EXISTS (SELECT FROM delivery WHERE "deliveryDate"::date<>"deliveryDate" OR "receivedDate"::date<>"receivedDate"
       OR "expectedArrivalFrom"::date<>"expectedArrivalFrom" OR "expectedArrivalTo"::date<>"expectedArrivalTo"
       OR "expectedArrivalFrom">"expectedArrivalTo" OR "receivedDate"<"deliveryDate"
       OR (status='DELIVERED' AND "receivedDate" IS NULL))
    OR EXISTS (SELECT FROM delivery_purchased_product dp LEFT JOIN delivery d ON d.id=dp."deliveryId"
       LEFT JOIN purchased_product p ON p.id=dp."purchasedProductId"
       WHERE d.id IS NULL OR p.id IS NULL OR d."userId" IS DISTINCT FROM p."userId"
       -- Cancelled memberships survive later product edits, including store and date changes.
       OR (d.status <> 'CANCELLED' AND (d."storeId" IS DISTINCT FROM p."storeId"
           OR d."deliveryDate" < p."purchaseDate" OR p."cancelledAt" IS NOT NULL)))
    OR EXISTS (SELECT FROM delivery_purchased_product dp JOIN delivery d ON d.id=dp."deliveryId"
       WHERE d.status<>'CANCELLED' GROUP BY dp."purchasedProductId" HAVING count(*)>1)
  THEN RAISE EXCEPTION 'Invalid scope, calendar or delivery'; END IF;
END $preflight$;

-- Pin receipt eligibility, FX, credit, cash and progression identities.
CREATE TEMP VIEW preserved_rows AS
SELECT 'purchased_product' AS relation, to_jsonb(r) AS value FROM purchased_product r
UNION ALL SELECT 'delivery' AS relation, to_jsonb(r) AS value FROM delivery r
UNION ALL SELECT 'delivery_purchased_product' AS relation, to_jsonb(r) AS value FROM delivery_purchased_product r
UNION ALL SELECT 'image_intake_usage' AS relation, to_jsonb(r) AS value FROM image_intake_usage r
UNION ALL SELECT 'point_ledger_entry' AS relation, to_jsonb(r) AS value FROM point_ledger_entry r
UNION ALL SELECT 'progression_settings' AS relation, to_jsonb(r) AS value FROM progression_settings r
UNION ALL SELECT 'user_progress' AS relation, to_jsonb(r) AS value FROM user_progress r
UNION ALL SELECT 'medal_unlock' AS relation, to_jsonb(r) AS value FROM medal_unlock r
UNION ALL SELECT 'store_payment' AS relation, to_jsonb(r) - 'isHistoricalMirror' AS value FROM store_payment r;
CREATE TEMP TABLE original_rows ON COMMIT DROP AS TABLE preserved_rows;

CREATE TEMP TABLE before_lines ON COMMIT DROP AS
WITH expanded AS (
 SELECT a.id origin,a.id,a."paymentId",a."userId",a."createdAt",a."consumedByDeliveryId",a."purchasedProductId",a."amountMinor" FROM payment_allocation a WHERE a."purchasedProductId" IS NOT NULL
 UNION ALL SELECT a.id, CASE WHEN row_number() over(partition by a.id order by s."purchasedProductId" collate "C")=1 THEN a.id ELSE 'split_'||a.id||'_'||s."purchasedProductId" END,a."paymentId",a."userId",a."createdAt",a."consumedByDeliveryId",s."purchasedProductId",s."amountMinor" FROM payment_allocation a JOIN payment_allocation_split s ON s."allocationId"=a.id
)
SELECT * FROM expanded;

CREATE TEMP TABLE original_parent ON COMMIT DROP AS
SELECT id, "paymentId", "userId", "createdAt", "consumedByDeliveryId",
       "amountMinor"::bigint AS amount
FROM payment_allocation;
CREATE TEMP TABLE original_parts ON COMMIT DROP AS
SELECT * FROM payment_allocation_split;

DO $guard$
BEGIN
  IF EXISTS (SELECT FROM "order") AND NOT EXISTS (SELECT FROM purchased_product)
     THEN RAISE EXCEPTION 'Legacy source without live projection'; END IF;
  IF EXISTS (SELECT FROM store_account_adjustment)
     OR EXISTS (SELECT FROM store_account_adjustment_line)
     OR EXISTS (SELECT FROM image_intake_usage WHERE "orderId" IS NOT NULL)
     OR EXISTS (SELECT FROM store_payment WHERE amount <= 0)
     OR EXISTS (SELECT FROM original_parts s LEFT JOIN original_parent a
                ON a.id = s."allocationId" WHERE a.id IS NULL OR s."amountMinor" <= 0)
     OR EXISTS (
       SELECT FROM payment_allocation a LEFT JOIN (
         SELECT "allocationId", count(*) n, sum("amountMinor") total
         FROM original_parts GROUP BY 1
       ) s ON a.id = s."allocationId"
       WHERE a."settlesTarget" OR a."amountMinor" <= 0
          OR (a."purchasedProductId" IS NULL) <> (coalesce(s.n,0) > 0)
          OR (s.n > 0 AND s.total IS DISTINCT FROM a."amountMinor")
     ) THEN RAISE EXCEPTION 'Unmapped source or invalid parent'; END IF;

  IF EXISTS (SELECT FROM before_lines GROUP BY id HAVING count(*) > 1)
     OR EXISTS (
       SELECT FROM before_lines l JOIN payment_allocation a ON a.id = l.origin
       LEFT JOIN purchased_product p ON p.id = l."purchasedProductId"
       LEFT JOIN store_payment m ON m.id = l."paymentId"
       WHERE l.id IS NULL OR length(l.id) > 128 OR l."amountMinor" <= 0
          OR (l.id <> l.origin AND EXISTS (SELECT FROM original_parent x WHERE x.id=l.id))
          OR p.id IS NULL OR m.id IS NULL OR l."userId" <> p."userId"
          OR (p."userId",p."storeId",p."currencyCode")
             IS DISTINCT FROM (m."userId",m."storeId",m."currencyCode")
          OR m."paymentDate" < p."purchaseDate"
          OR (a."orderId" IS NOT NULL AND a."orderId" <> p."batchId")
          OR (a."orderItemId" IS NOT NULL AND a."orderItemId" <> p.id)
          OR (m."currencyCode" IN ('CLP','JPY','KRW')
              AND (m.amount % 100 <> 0 OR l."amountMinor" % 100 <> 0))
     ) OR EXISTS (
       SELECT FROM before_lines l JOIN purchased_product p ON p.id=l."purchasedProductId"
       GROUP BY p.id HAVING sum(l."amountMinor") > p."lineTotal"
     ) OR EXISTS (
       SELECT FROM before_lines l JOIN store_payment m ON m.id=l."paymentId"
       GROUP BY m.id HAVING sum(l."amountMinor") > m.amount
     ) THEN RAISE EXCEPTION 'Invalid destination, identity or capacity'; END IF;
END $guard$;

DO $funding$
BEGIN
  IF EXISTS (SELECT FROM original_parent a LEFT JOIN before_lines l ON l.origin=a.id AND l.id=a.id
             GROUP BY a.id HAVING count(l.id)<>1)
    OR EXISTS (SELECT FROM store_payment m LEFT JOIN delivery d ON d.id=m."settledByDeliveryId"
       WHERE m."settledByDeliveryId" IS NOT NULL AND (d.id IS NULL OR d.status<>'DELIVERED'
       OR (m."userId",m."storeId") IS DISTINCT FROM (d."userId",d."storeId")
       OR m.amount IS DISTINCT FROM (SELECT sum(amount) FROM original_parent a WHERE a."paymentId"=m.id)))
    OR EXISTS (SELECT FROM before_lines l JOIN store_payment m ON m.id=l."paymentId"
       LEFT JOIN delivery_purchased_product dp ON dp."deliveryId"=m."settledByDeliveryId"
         AND dp."purchasedProductId"=l."purchasedProductId"
       LEFT JOIN delivery c ON c.id=l."consumedByDeliveryId"
       WHERE (m."settledByDeliveryId" IS NOT NULL AND dp."deliveryId" IS NULL)
          OR (l."consumedByDeliveryId" IS NOT NULL AND
              (c."userId",c."storeId") IS DISTINCT FROM (m."userId",m."storeId")))
  THEN RAISE EXCEPTION 'Invalid settlement or consumed credit'; END IF;
END $funding$;

CREATE TEMP VIEW assignment_vectors AS
SELECT m."userId",m."storeId",m."currencyCode",l."paymentId",p."batchId",p.id,
       count(*) AS lines, sum(l."amountMinor") AS assigned,
       sum(l."amountMinor") FILTER (WHERE p."cancelledAt" IS NOT NULL) AS lost
FROM (
 SELECT "paymentId","purchasedProductId","amountMinor" FROM payment_allocation WHERE "purchasedProductId" IS NOT NULL
 UNION ALL SELECT a."paymentId",s."purchasedProductId",s."amountMinor"
 FROM payment_allocation a JOIN payment_allocation_split s ON s."allocationId"=a.id
) l JOIN purchased_product p ON p.id=l."purchasedProductId" JOIN store_payment m ON m.id=l."paymentId"
GROUP BY m."userId",m."storeId",m."currencyCode",GROUPING SETS ((l."paymentId"),(p."batchId"),(p.id),());
CREATE TEMP TABLE original_vectors ON COMMIT DROP AS TABLE assignment_vectors;

ALTER TABLE public.store_payment ADD COLUMN "isHistoricalMirror" boolean NOT NULL DEFAULT false;
UPDATE public.store_payment SET "isHistoricalMirror"=true WHERE "migratedFromOrderId" IS NOT NULL;
UPDATE public.payment_allocation a
SET "purchasedProductId"=l."purchasedProductId", "amountMinor"=l."amountMinor"
FROM before_lines l
WHERE a.id=l.origin AND l.id=l.origin AND a."purchasedProductId" IS NULL;
INSERT INTO public.payment_allocation
  (id,"paymentId","userId","createdAt","consumedByDeliveryId","purchasedProductId","amountMinor","settlesTarget")
SELECT id,"paymentId","userId","createdAt","consumedByDeliveryId","purchasedProductId","amountMinor",false
FROM before_lines WHERE id<>origin;

DO $compare$
BEGIN
  IF EXISTS (SELECT FROM store_payment
             WHERE "isHistoricalMirror" IS DISTINCT FROM ("migratedFromOrderId" IS NOT NULL))
     OR EXISTS (
       WITH actual AS (
         SELECT l.origin,a.id,a."paymentId",a."userId",a."createdAt",a."consumedByDeliveryId",
                a."purchasedProductId",a."amountMinor"
         FROM payment_allocation a LEFT JOIN before_lines l ON l.id=a.id
       )
       (TABLE actual EXCEPT ALL TABLE before_lines)
       UNION ALL (TABLE before_lines EXCEPT ALL TABLE actual)
     ) OR EXISTS (
       WITH restored AS (
         SELECT l.origin,a."paymentId",a."userId",a."createdAt",a."consumedByDeliveryId",
                sum(a."amountMinor") amount
         FROM payment_allocation a JOIN before_lines l ON l.id=a.id GROUP BY 1,2,3,4,5
       )
       (TABLE restored EXCEPT ALL TABLE original_parent)
       UNION ALL (TABLE original_parent EXCEPT ALL TABLE restored)
     ) THEN RAISE EXCEPTION 'Line or parent drift'; END IF;
END $compare$;
DELETE FROM public.payment_allocation_split s USING original_parts b
WHERE (s."allocationId",s."purchasedProductId",s."amountMinor")
    = (b."allocationId",b."purchasedProductId",b."amountMinor");
DO $empty$
BEGIN
  IF EXISTS (SELECT FROM payment_allocation_split) THEN
    RAISE EXCEPTION 'Residual destinations';
  END IF;
END $empty$;
ALTER TABLE public.payment_allocation
  ALTER COLUMN "purchasedProductId" SET NOT NULL,
  ALTER COLUMN "amountMinor" DROP DEFAULT,
  ADD CONSTRAINT payment_allocation_amount_positive CHECK ("amountMinor" > 0);

DO $verify$
BEGIN
  IF EXISTS (SELECT FROM payment_allocation WHERE "purchasedProductId" IS NULL OR "amountMinor"<=0)
    OR EXISTS ((TABLE assignment_vectors EXCEPT ALL TABLE original_vectors)
               UNION ALL (TABLE original_vectors EXCEPT ALL TABLE assignment_vectors))
    OR EXISTS ((TABLE preserved_rows EXCEPT ALL TABLE original_rows)
               UNION ALL (TABLE original_rows EXCEPT ALL TABLE preserved_rows))
  THEN RAISE EXCEPTION 'Ledger or preserved data drift'; END IF;
END $verify$;
DROP VIEW pg_temp.assignment_vectors, pg_temp.preserved_rows;
