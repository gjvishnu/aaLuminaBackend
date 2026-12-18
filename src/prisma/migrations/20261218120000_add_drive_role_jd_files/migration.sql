-- CreateTable
CREATE TABLE "DriveRoleJdFile" (
    "id" UUID NOT NULL,
    "driveRoleId" UUID NOT NULL,
    "fileName" VARCHAR(255) NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "mimeType" VARCHAR(100) NOT NULL,
    "fileData" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DriveRoleJdFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DriveRoleJdFile_driveRoleId_key" ON "DriveRoleJdFile"("driveRoleId");

-- AddForeignKey
ALTER TABLE "DriveRoleJdFile" ADD CONSTRAINT "DriveRoleJdFile_driveRoleId_fkey" FOREIGN KEY ("driveRoleId") REFERENCES "DriveRole"("id") ON DELETE CASCADE ON UPDATE CASCADE;
