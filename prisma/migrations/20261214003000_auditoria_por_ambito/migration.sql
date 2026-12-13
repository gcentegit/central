-- Las auditorías que ya hay salieron de carpetas locales: son del ámbito de desarrollo
ALTER TABLE "ProjectAdvisory" ADD COLUMN "scope" TEXT NOT NULL DEFAULT 'development';
ALTER TABLE "ProjectAdvisory" ALTER COLUMN "scope" DROP DEFAULT;
DROP INDEX "ProjectAdvisory_projectId_advisoryId_package_installed_key";
CREATE UNIQUE INDEX "ProjectAdvisory_projectId_scope_advisoryId_package_installe_key" ON "ProjectAdvisory"("projectId", "scope", "advisoryId", "package", "installed");

-- CreateTable
CREATE TABLE "ProjectAudit" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "auditedAt" TIMESTAMP(3),
    "attemptedAt" TIMESTAMP(3),
    "error" TEXT,
    "source" TEXT,

    CONSTRAINT "ProjectAudit_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProjectAudit_projectId_scope_key" ON "ProjectAudit"("projectId", "scope");
ALTER TABLE "ProjectAudit" ADD CONSTRAINT "ProjectAudit_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "ProjectAudit" ("id", "projectId", "scope", "auditedAt", "attemptedAt", "error")
SELECT gen_random_uuid()::text, "id", 'development', "auditedAt", "auditedAt", "auditError" FROM "Project" WHERE "auditedAt" IS NOT NULL OR "auditError" IS NOT NULL;
ALTER TABLE "Project" DROP COLUMN "auditedAt", DROP COLUMN "auditError";
