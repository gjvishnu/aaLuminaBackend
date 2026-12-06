// A campus drive counts as conducted when its status is ONGOING or COMPLETED. Only the
// status is used, so Reports, the Dashboard, Campus Drives and Track & Update Status all
// agree: a drive whose date has passed stays upcoming until its status is changed.

const CONDUCTED_STATUSES = ['ONGOING', 'COMPLETED'];

export const isDriveConducted = (drive) => CONDUCTED_STATUSES.includes(drive.status);

// The same rule as a Prisma filter on CampusDrive.
export const conductedDriveWhere = () => ({ status: { in: CONDUCTED_STATUSES } });
