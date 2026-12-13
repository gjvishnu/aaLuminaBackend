-- Store an uploaded resume PDF in the database, next to the existing resume link.
ALTER TABLE "StudentResume" ADD COLUMN "mimeType" VARCHAR(100),
ADD COLUMN "fileData" BYTEA;
