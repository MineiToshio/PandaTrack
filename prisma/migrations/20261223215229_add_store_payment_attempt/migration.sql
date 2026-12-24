-- CreateTable
CREATE TABLE "store_payment_attempt" (
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "paymentId" TEXT,
    "receipt" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_payment_attempt_pkey" PRIMARY KEY ("userId","key")
);

-- CreateIndex
CREATE UNIQUE INDEX "store_payment_attempt_paymentId_key" ON "store_payment_attempt"("paymentId");

-- AddForeignKey
ALTER TABLE "store_payment_attempt" ADD CONSTRAINT "store_payment_attempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_payment_attempt" ADD CONSTRAINT "store_payment_attempt_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "store_payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
