-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "IntegrationProvider" ADD VALUE 'DOKPLOY';
ALTER TYPE "IntegrationProvider" ADD VALUE 'ZEROBYTE';

-- AlterTable
ALTER TABLE "Server" ADD COLUMN     "sqliteAt" TIMESTAMP(3),
ADD COLUMN     "sqliteError" TEXT,
ADD COLUMN     "zerobyteMounts" JSONB;

-- CreateTable
CREATE TABLE "Backup" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "engine" TEXT,
    "group" TEXT,
    "appName" TEXT,
    "destination" TEXT,
    "schedule" TEXT,
    "status" TEXT NOT NULL,
    "lastAt" TIMESTAMP(3),
    "lastOkAt" TIMESTAMP(3),
    "lastError" TEXT,
    "size" BIGINT,
    "covers" JSONB,
    "serverId" TEXT,
    "projectId" TEXT,
    "projectManual" BOOLEAN NOT NULL DEFAULT false,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Backup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SqliteFile" (
    "id" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "volume" TEXT,
    "container" TEXT,
    "size" BIGINT NOT NULL,
    "modifiedAt" TIMESTAMP(3) NOT NULL,
    "coveredBy" TEXT,
    "ignoredAt" TIMESTAMP(3),
    "projectId" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SqliteFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Backup_projectId_idx" ON "Backup"("projectId");

-- CreateIndex
CREATE INDEX "Backup_serverId_idx" ON "Backup"("serverId");

-- CreateIndex
CREATE UNIQUE INDEX "Backup_connectionId_externalId_key" ON "Backup"("connectionId", "externalId");

-- CreateIndex
CREATE INDEX "SqliteFile_projectId_idx" ON "SqliteFile"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "SqliteFile_serverId_path_key" ON "SqliteFile"("serverId", "path");

-- AddForeignKey
ALTER TABLE "Backup" ADD CONSTRAINT "Backup_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "IntegrationConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Backup" ADD CONSTRAINT "Backup_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Backup" ADD CONSTRAINT "Backup_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SqliteFile" ADD CONSTRAINT "SqliteFile_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SqliteFile" ADD CONSTRAINT "SqliteFile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

