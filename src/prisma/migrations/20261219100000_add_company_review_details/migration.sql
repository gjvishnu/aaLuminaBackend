-- CreateEnum
CREATE TYPE "ReviewDifficulty" AS ENUM ('EASY', 'MODERATE', 'HARD');

-- AlterTable
ALTER TABLE "CompanyReview" ADD COLUMN     "advice" VARCHAR(300),
ADD COLUMN     "difficulty" "ReviewDifficulty",
ADD COLUMN     "driveRoleId" UUID,
ADD COLUMN     "toughestRound" "SelectionProcess",
ALTER COLUMN "anonymous" SET DEFAULT false;

-- CreateIndex
CREATE INDEX "CompanyReview_driveRoleId_idx" ON "CompanyReview"("driveRoleId");

-- AddForeignKey
ALTER TABLE "CompanyReview" ADD CONSTRAINT "CompanyReview_driveRoleId_fkey" FOREIGN KEY ("driveRoleId") REFERENCES "DriveRole"("id") ON DELETE SET NULL ON UPDATE CASCADE;

