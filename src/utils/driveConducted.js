// A campus drive counts as conducted when it is ONGOING or COMPLETED, or when it is
// still UPCOMING but its drive date has passed (its status was simply not updated).
// DRAFT and CANCELLED drives are never conducted.

const startOfTodayUtc = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
};

export const isDriveConducted = (drive, today = startOfTodayUtc()) =>
  drive.status === 'ONGOING' ||
  drive.status === 'COMPLETED' ||
  (drive.status === 'UPCOMING' && drive.driveDate !== null && drive.driveDate < today);

// The same rule as a Prisma filter on CampusDrive.
export const conductedDriveWhere = (today = startOfTodayUtc()) => ({
  OR: [
    { status: { in: ['ONGOING', 'COMPLETED'] } },
    { status: 'UPCOMING', driveDate: { lt: today } },
  ],
});
