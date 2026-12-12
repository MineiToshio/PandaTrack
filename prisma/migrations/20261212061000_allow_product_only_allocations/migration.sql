-- AlterTable
ALTER TABLE "payment_allocation" ALTER COLUMN "orderId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "image_intake_usage" ADD COLUMN     "productConfirmation" JSONB;

