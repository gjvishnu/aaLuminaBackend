-- CreateTable
CREATE TABLE "StudentResume" (
    "id" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "url" VARCHAR(500) NOT NULL,
    "fileName" VARCHAR(255),
    "fileSize" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentResume_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StudentResume_studentId_key" ON "StudentResume"("studentId");

-- AddForeignKey
ALTER TABLE "StudentResume" ADD CONSTRAINT "StudentResume_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Move resume links saved on the student record into the new table.
INSERT INTO "StudentResume" ("id", "studentId", "url", "updatedAt")
SELECT gen_random_uuid(), "id", "resumeUrl", CURRENT_TIMESTAMP
FROM "Student"
WHERE "resumeUrl" IS NOT NULL;

-- AlterTable
ALTER TABLE "Student" DROP COLUMN "resumeUrl";
