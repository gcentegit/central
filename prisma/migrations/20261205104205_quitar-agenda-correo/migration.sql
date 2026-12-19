-- DropForeignKey
ALTER TABLE "CalendarEventLink" DROP CONSTRAINT "CalendarEventLink_clientId_fkey";

-- DropForeignKey
ALTER TABLE "CalendarEventLink" DROP CONSTRAINT "CalendarEventLink_connectionId_fkey";

-- DropForeignKey
ALTER TABLE "CalendarEventLink" DROP CONSTRAINT "CalendarEventLink_projectId_fkey";

-- DropForeignKey
ALTER TABLE "MailAccount" DROP CONSTRAINT "MailAccount_connectionId_fkey";

-- DropForeignKey
ALTER TABLE "SavedMessage" DROP CONSTRAINT "SavedMessage_accountId_fkey";

-- DropForeignKey
ALTER TABLE "SavedMessage" DROP CONSTRAINT "SavedMessage_clientId_fkey";

-- DropForeignKey
ALTER TABLE "SavedMessage" DROP CONSTRAINT "SavedMessage_projectId_fkey";

-- DropTable
DROP TABLE "CalendarEventLink";

-- DropTable
DROP TABLE "MailAccount";

-- DropTable
DROP TABLE "SavedMessage";

-- DropEnum
DROP TYPE "MailProvider";

-- Quita GOOGLE y GOOGLE_APP de IntegrationProvider conservando los demás valores que tenga la base de datos.
-- En este fork la migración llega después de las que añaden DOKPLOY, ZEROBYTE y S3_BACKUP: una lista fija los
-- borraría y fallaría con almacenes ya guardados.
DELETE FROM "IntegrationConnection" WHERE "provider"::text IN ('GOOGLE', 'GOOGLE_APP');

DO $$
DECLARE vals text;
BEGIN
  SELECT string_agg(quote_literal(enumlabel), ', ' ORDER BY enumsortorder) INTO vals
  FROM pg_enum WHERE enumtypid = '"IntegrationProvider"'::regtype AND enumlabel NOT IN ('GOOGLE', 'GOOGLE_APP');
  EXECUTE 'CREATE TYPE "IntegrationProvider_new" AS ENUM (' || vals || ')';
END $$;
ALTER TABLE "IntegrationConnection" ALTER COLUMN "provider" TYPE "IntegrationProvider_new" USING ("provider"::text::"IntegrationProvider_new");
ALTER TYPE "IntegrationProvider" RENAME TO "IntegrationProvider_old";
ALTER TYPE "IntegrationProvider_new" RENAME TO "IntegrationProvider";
DROP TYPE "public"."IntegrationProvider_old";
