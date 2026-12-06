-- A drive role can now be open to several degrees.
ALTER TABLE "DriveRole" ADD COLUMN "degrees" TEXT[];

-- Keep each role's existing degree as the only item of its list.
UPDATE "DriveRole"
SET "degrees" = CASE
  WHEN "degree" IS NULL OR btrim("degree") = '' THEN ARRAY[]::TEXT[]
  ELSE ARRAY["degree"]
END;

ALTER TABLE "DriveRole" DROP COLUMN "degree";
