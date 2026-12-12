-- CreateEnum
CREATE TYPE "CancellationDisposition" AS ENUM ('LOST', 'CREDIT');

-- AlterTable
ALTER TABLE "payment_allocation" ADD COLUMN     "purchasedProductId" TEXT;

-- CreateTable
CREATE TABLE "purchased_product" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "productTypeKey" TEXT,
    "purchaseDate" TIMESTAMP(3) NOT NULL,
    "expectedDeliveryFrom" TIMESTAMP(3),
    "expectedDeliveryTo" TIMESTAMP(3),
    "note" TEXT,
    "currencyCode" TEXT NOT NULL,
    "exchangeRate" DECIMAL(18,8),
    "exchangeRateBaseCode" TEXT,
    "lineTotal" INTEGER NOT NULL,
    "unitPrice" INTEGER,
    "isEstimated" BOOLEAN NOT NULL DEFAULT false,
    "readyAtStore" BOOLEAN NOT NULL DEFAULT false,
    "cancelledAt" TIMESTAMP(3),
    "cancellationReason" TEXT,
    "cancellationDisposition" "CancellationDisposition",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchased_product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocation_split" (
    "allocationId" TEXT NOT NULL,
    "purchasedProductId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,

    CONSTRAINT "payment_allocation_split_pkey" PRIMARY KEY ("allocationId","purchasedProductId")
);

-- CreateTable
CREATE TABLE "delivery_purchased_product" (
    "deliveryId" TEXT NOT NULL,
    "purchasedProductId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_purchased_product_pkey" PRIMARY KEY ("deliveryId","purchasedProductId")
);

-- CreateIndex
CREATE INDEX "purchased_product_userId_storeId_currencyCode_idx" ON "purchased_product"("userId", "storeId", "currencyCode");

-- CreateIndex
CREATE INDEX "purchased_product_userId_expectedDeliveryFrom_idx" ON "purchased_product"("userId", "expectedDeliveryFrom");

-- CreateIndex
CREATE UNIQUE INDEX "purchased_product_userId_batchId_position_key" ON "purchased_product"("userId", "batchId", "position");

-- CreateIndex
CREATE INDEX "payment_allocation_split_purchasedProductId_idx" ON "payment_allocation_split"("purchasedProductId");

-- CreateIndex
CREATE INDEX "delivery_purchased_product_purchasedProductId_idx" ON "delivery_purchased_product"("purchasedProductId");

-- CreateIndex
CREATE INDEX "payment_allocation_purchasedProductId_idx" ON "payment_allocation"("purchasedProductId");

-- AddForeignKey
ALTER TABLE "purchased_product" ADD CONSTRAINT "purchased_product_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchased_product" ADD CONSTRAINT "purchased_product_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchased_product" ADD CONSTRAINT "purchased_product_productTypeKey_fkey" FOREIGN KEY ("productTypeKey") REFERENCES "store_product_type"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocation_split" ADD CONSTRAINT "payment_allocation_split_allocationId_fkey" FOREIGN KEY ("allocationId") REFERENCES "payment_allocation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocation_split" ADD CONSTRAINT "payment_allocation_split_purchasedProductId_fkey" FOREIGN KEY ("purchasedProductId") REFERENCES "purchased_product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_purchased_product" ADD CONSTRAINT "delivery_purchased_product_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "delivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_purchased_product" ADD CONSTRAINT "delivery_purchased_product_purchasedProductId_fkey" FOREIGN KEY ("purchasedProductId") REFERENCES "purchased_product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocation" ADD CONSTRAINT "payment_allocation_purchasedProductId_fkey" FOREIGN KEY ("purchasedProductId") REFERENCES "purchased_product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve the identity used by historical progression and split arrivals.
CREATE FUNCTION protect_product_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."batchId" IS DISTINCT FROM OLD."batchId" THEN
        RAISE EXCEPTION 'Product batch is immutable';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER purchased_product_batch_immutable BEFORE UPDATE OF "batchId"
ON "purchased_product" FOR EACH ROW EXECUTE FUNCTION protect_product_batch();

ALTER TABLE "purchased_product"
    ADD CONSTRAINT "purchased_product_amounts_check" CHECK (
        quantity > 0 AND "lineTotal" >= 0 AND "unitPrice" >= 0 AND
        ("currencyCode" NOT IN ('CLP', 'JPY', 'KRW') OR
         ("lineTotal" % 100 = 0 AND ("unitPrice" IS NULL OR "unitPrice" % 100 = 0)))
    );
ALTER TABLE "payment_allocation_split"
    ADD CONSTRAINT "payment_allocation_split_amount_check" CHECK ("amountMinor" > 0);
