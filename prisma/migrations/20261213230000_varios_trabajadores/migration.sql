-- Varios trabajadores, cada uno con su nombre y lo que sabe hacer. Los latidos guardados se rehacen solos en segundos.
DELETE FROM "WorkerBeat";
ALTER TABLE "WorkerBeat" DROP COLUMN "adminKey", ADD COLUMN "jobs" TEXT[], ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "WorkerJob" ADD COLUMN "worker" TEXT;
