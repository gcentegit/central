-- AlterEnum
ALTER TYPE "IntegrationProvider" ADD VALUE 'S3_BACKUP';

-- AlterTable
ALTER TABLE "Backup" ADD COLUMN     "file" TEXT,
ADD COLUMN     "manifest" JSONB,
ADD COLUMN     "testError" TEXT,
ADD COLUMN     "testInfo" JSONB,
ADD COLUMN     "testMs" INTEGER,
ADD COLUMN     "testStatus" TEXT,
ADD COLUMN     "testedAt" TIMESTAMP(3);
