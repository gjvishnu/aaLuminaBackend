# Lumina Backend API Documentation

Base URL:

```text
http://localhost:3000
```

Start the server from the `src` folder:

```bash
yarn node server.js
```

All request bodies must use JSON:

```http
Content-Type: application/json
```

## Authentication

`POST /api/users/login`, `POST /api/users/refresh`, `POST /api/users/forgot-password`, and `POST /api/users/reset-password` are public. All other business APIs require a valid access token.

Send the access token exactly like this:

```http
Authorization: Bearer <access-token>
```

Do not send only the raw JWT. The `Bearer` prefix is required.

The login response includes an access token and a refresh token. Tokens do not expire on a timer: a login stays valid until the user logs out or their account is made inactive.

Configure these values in `.env`:

```env
JWT_ACCESS_SECRET=your-access-secret
JWT_REFRESH_SECRET=your-refresh-secret
```

After logout, both the access token and refresh token for that user are invalidated.

### Role permissions

| Role | Main access |
|---|---|
| `ADMIN` | Full access, including user CRUD |
| `PLACEMENT_OFFICER` | Manage departments, degrees, companies, students, and campus drives; create and send announcements |
| `STUDENT` | Authenticated read access, complete skill CRUD, creating and editing their own student record, management of their own skills, resume, internships, and projects, viewing the jobs they are eligible for, applying for them, viewing their own applications, and viewing their own dashboard |
| `RECRUITER` | Only their own company, through the [Recruiters](#recruiters) APIs: its posted drives, the applicants, those students' profiles, and Shortlist / Select / Reject. Departments, degrees and skills (shared lists) like everyone else. No other company's data: not the drive, company, review, student, application or job APIs. |

The detailed permissions are listed with each API below.

## Health APIs

### `GET /`

Public server check.

Example response:

```text
Express server is running
```

### `GET /health`

Public health check.

Example response:

```json
{
  "status": "ok"
}
```

## Users

Login and refresh are public. User CRUD APIs require an `ADMIN` access token.

### Login

```http
POST /api/users/login
```

Request body:

```json
{
  "email": "user@example.com",
  "password": "your-password"
}
```

Example response:

```json
{
  "message": "Login successful",
  "user": {
    "userUuid": "30f33c17-a7c1-44e7-a58f-f23c0437bc86",
    "email": "user@example.com",
    "role": "ADMIN",
    "status": "ACTIVE",
    "createdAt": "2026-10-27T18:56:42.858Z",
    "updatedAt": "2026-10-27T18:56:42.858Z"
  },
  "accessToken": "<access-token>",
  "refreshToken": "<refresh-token>",
  "tokenType": "Bearer"
}
```

Invalid credentials or an inactive user return `401`.

### Refresh tokens

```http
POST /api/users/refresh
```

Request body:

```json
{
  "refreshToken": "<refresh-token>"
}
```

Example response:

```json
{
  "accessToken": "<new-access-token>",
  "refreshToken": "<new-refresh-token>",
  "tokenType": "Bearer"
}
```

### Forgot password

```http
POST /api/users/forgot-password
```

```json
{ "email": "user@example.com" }
```

Emails a link to the app's Reset Password screen: `<APP_URL>/reset-password?token=<token>`. Works for every role. Needs the [email setup](#email-setup), plus where the app runs, in `.env`:

```env
APP_URL=http://localhost:5173   # this is the default; use the live address in production
```

The answer is always `200` with the same message, whether or not the email has an account, so it cannot be used to find out who is registered:

```json
{ "message": "If this email has an active Lumina account, a reset link is on its way." }
```

- Nothing is sent for an unknown email or an inactive account, or to addresses that cannot receive mail, such as `@example.com`. A failed email is logged on the server.
- Each account gets at most one link per minute and 5 per hour; extra requests get the same answer but send nothing.
- `400` for an invalid email; `503` when email is not set up on the server.

### Reset password

```http
POST /api/users/reset-password
```

```json
{ "token": "<token from the link>", "password": "new-password" }
```

Sets the new password (8 to 200 characters) and logs the account out everywhere. The link works once, for 30 minutes; changing the password in any other way also cancels it. Returns `200` with a message. A link that is invalid, expired, or already used returns `400`:

```json
{ "code": "INVALID_RESET_LINK", "message": "This reset link has expired or was already used. Please request a new one." }
```

### Logout

```http
POST /api/users/logout
```

Required header:

```http
Authorization: Bearer <access-token>
```

Example response:

```json
{
  "message": "Logout successful. All active tokens have been invalidated."
}
```

### Get users — `ADMIN` only

```http
GET /api/users?role=STUDENT&search=&status=&departmentId=&batch=&page=1&pageSize=10
```

The **Actions** screen's user list. Every parameter is optional; an empty value means **All**.

| Parameter | Filter |
|---|---|
| `role` | `STUDENT`, `PLACEMENT_OFFICER`, `ADMIN`, or `RECRUITER` (the tabs) |
| `search` | Case-insensitive text search across email, the student's name and registration number, and the recruiter's name and company name |
| `status` | `ACTIVE` or `INACTIVE` |
| `departmentId` | Only students of this department |
| `batch` | Only students with this graduation year |
| `page`, `pageSize` | Paging. `pageSize` is 1–100, default `10`. |

`departmentId` and `batch` only match users who have a student record. Users are listed newest first.

Response:

```json
{
  "summary": { "students": 1, "placementOfficers": 1, "admins": 1, "recruiters": 0, "total": 3 },
  "filters": {
    "departments": [{ "value": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "label": "BCA" }],
    "batches": [
      { "value": 2026, "label": "2026" }, { "value": 2025, "label": "2025" }, { "value": 2024, "label": "2024" },
      { "value": 2023, "label": "2023" }, { "value": 2022, "label": "2022" }, { "value": 2021, "label": "2021" }
    ],
    "statuses": [{ "value": "ACTIVE", "label": "Active" }, { "value": "INACTIVE", "label": "Inactive" }]
  },
  "data": [
    {
      "userUuid": "a0eb1630-1cca-425c-bb2d-3c508e221a67",
      "email": "stu@one.com",
      "role": "STUDENT",
      "status": "ACTIVE",
      "createdAt": "2026-11-05T10:15:30.000Z",
      "updatedAt": "2026-11-05T10:15:30.000Z",
      "name": "Priya Nair",
      "student": {
        "id": "ae4bce82-c44b-4681-890f-d9bad6349bcd",
        "name": "Priya Nair",
        "registrationNumber": "001",
        "batch": 2024,
        "semester": 1,
        "department": { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "BCA" }
      }
    }
  ],
  "pagination": { "page": 1, "pageSize": 10, "total": 1, "totalPages": 1 }
}
```

- `summary` counts every user by role, ignoring the filters, for the cards and tab counts.
- `filters.departments` lists active departments; `filters.batches` is the current year and the 5 years before it, newest first.
- `name` is the student's or recruiter's name. It is `null` for admins, placement officers, a student who has not set one, and a recruiter not linked to a company yet.
- `student` is `null` for users without a student record.
- `recruiter` is set for recruiters: `{ "id", "name", "company": { "id", "name" } }`. It is `null` for everyone else, and for a recruiter not linked to a company yet (link one with [Edit a user](#edit-a-user--admin-only)).

An invalid parameter returns `400`.

### Create a user — `ADMIN` only

```http
POST /api/users
```

Required fields:

```json
{
  "email": "student@example.com",
  "password": "password123",
  "role": "STUDENT"
}
```

Available roles:

```text
STUDENT
PLACEMENT_OFFICER
ADMIN
RECRUITER
```

Returns `201` with the new user and `"restored": false`.

#### Creating a recruiter

A `RECRUITER` also needs a `name` and the `companyId` of an active company (create one first with [Create a company](#companies) if needed):

```json
{
  "email": "hr@pixelcraft.com",
  "password": "password123",
  "role": "RECRUITER",
  "name": "Uma Rao",
  "companyId": "012f709e-5996-41e8-92c5-82317f9d20c3"
}
```

The response adds `"name"` and `"recruiter": { "id", "name", "company": { "id", "name" } }`. Errors (`400`): `Recruiter name is required`, `Recruiter name must contain letters`, `Company is required for a recruiter`, `Please choose a valid company`, `Company not found`, `This company is inactive. Choose an active company.` Other roles ignore `name` and `companyId`.

The bulk upload (`POST /api/users/bulk`) cannot create recruiters (it has no name or company); those rows fail with `Recruiters need a name and a company. Add them one at a time with Create User.`

#### Email of a deleted user

Deleting a user only marks it `INACTIVE`, so its email stays taken. Creating a user with that email **restores** the inactive account instead of failing:

- The account becomes `ACTIVE` with the new `password` and `role`.
- It keeps its old data. For the `STUDENT` role, its student record (profile, skills, resume, applications) is made `ACTIVE` again.
- Any login token from before the delete stops working.
- The response is `200` with the user and `"restored": true`.

An email that belongs to an `ACTIVE` user still returns `409` with `Email is already registered`.

### Edit a user — `ADMIN` only

```http
PUT /api/users/:userUuid
```

Send one or more fields:

```json
{
  "email": "new-email@example.com",
  "password": "newPassword123",
  "role": "PLACEMENT_OFFICER",
  "status": "ACTIVE"
}
```

`status` can be `ACTIVE` or `INACTIVE`.

Recruiters: send `name` and/or `companyId` to rename them or move them to another company (it takes effect on their next request). Changing an account's `role` to `RECRUITER` needs both, unless it already has a recruiter profile. `name` or `companyId` on a non-recruiter returns `400` `Name and company can only be set on recruiter accounts`. The response then includes `name` and `recruiter`, as in [Create a user](#create-a-user--admin-only).

### Deactivate a user — `ADMIN` only

```http
DELETE /api/users/:userUuid
```

This is a soft delete. The record remains in the database and its status becomes `INACTIVE`.

## Departments

All authenticated roles can get departments. Only `ADMIN` and `PLACEMENT_OFFICER` can create, edit, or deactivate departments.

### Get departments

```http
GET /api/departments
```

### Create a department

```http
POST /api/departments
```

```json
{
  "name": "Computer Science"
}
```

### Edit a department

```http
PUT /api/departments/:id
```

```json
{
  "name": "Information Technology"
}
```

### Deactivate a department

```http
DELETE /api/departments/:id
```

This changes the department status to `INACTIVE`.

## Degrees

All authenticated roles can get degrees. Only `ADMIN` and `PLACEMENT_OFFICER` can create, edit, or deactivate degrees.

`degreeName` is required, must be unique, and can be up to 150 characters. A duplicate name returns `409`, including the name of an inactive degree.

### Get degrees

```http
GET /api/degrees
```

Returns all degrees, newest first, including inactive ones.

Example response:

```json
[
  {
    "id": "3f1c8a52-6e0b-4c1d-9a7e-2b5d4f8e1c30",
    "degreeName": "B.Tech",
    "status": "ACTIVE",
    "createdAt": "2026-11-04T10:15:30.000Z"
  }
]
```

### Create a degree

```http
POST /api/degrees
```

```json
{
  "degreeName": "B.Tech"
}
```

Returns `201` with the created degree.

### Edit a degree

```http
PUT /api/degrees/:id
```

```json
{
  "degreeName": "B.E."
}
```

Returns `200` with the updated degree, or `404` if the degree does not exist.

### Deactivate a degree

```http
DELETE /api/degrees/:id
```

This changes the degree status to `INACTIVE`.

```json
{
  "message": "Degree marked as inactive"
}
```

## Skills

All authenticated roles can use all skill APIs.

### Get skills

```http
GET /api/skills
```

### Create a skill

```http
POST /api/skills
```

All fields are required:

```json
{
  "skill": "JavaScript",
  "category": "Programming",
  "domain": "Web Development"
}
```

### Edit a skill

```http
PUT /api/skills/:id
```

```json
{
  "skill": "Node.js",
  "category": "Programming",
  "domain": "Backend Development"
}
```

### Deactivate a skill

```http
DELETE /api/skills/:id
```

This changes the skill status to `INACTIVE`.

## Students

`ADMIN` and `PLACEMENT_OFFICER` can access all student APIs. A `STUDENT` can create their own record and edit it, cannot change `registrationNumber` once the record exists, and can never set `placementEligible`; any other student's `userUuid` or record returns `403`. Student creation and editing still require the `userUuid` to belong to an active user with the `STUDENT` role.

### Get students

```http
GET /api/students
```

Returns an array of students, newest first. Only `ADMIN` and `PLACEMENT_OFFICER` can use this API.

The list also includes students whose account an admin has created but who have not filled in their profile yet (an active `STUDENT` user with no student record). See [Profile not completed](#profile-not-completed).

#### Filters

All query parameters are optional and can be combined. Leave a parameter out, or send it empty, for **All**. These match the filter bar on the admin **Students** screen; get the dropdown options from [Get student filter options](#get-student-filter-options).

| Parameter | Filter | Example |
|---|---|---|
| `departmentId` | Department UUID | `departmentId=48ce8bfd-f067-4887-95af-9ef4d72044cc` |
| `batch` | Graduation year | `batch=2026` |
| `cgpaMin`, `cgpaMax` | CGPA range, from `0` to `10`, both inclusive | `cgpaMin=8&cgpaMax=8.99` |
| `placementStatus` | `PLACED`, `NOT_PLACED`, or `NOT_ELIGIBLE` (see [Placement Status column](#placement-status-column)) | `placementStatus=PLACED` |
| `backlogsMin`, `backlogsMax` | Number of backlogs, both inclusive | `backlogsMin=3` for 3 or more |
| `search` | Case-insensitive text search across name, registration number, and account email | `search=priya` |
| `page` | Page number, from `1`. Send `page` or `pageSize` to get one page | `page=2` |
| `pageSize` | Students per page, from `1` to `100`. Default: `10` | `pageSize=10` |

```http
GET /api/students?departmentId=48ce8bfd-f067-4887-95af-9ef4d72044cc&batch=2026&cgpaMin=8&cgpaMax=8.99&placementStatus=NOT_PLACED&backlogsMax=0&search=priya
```

- A student whose `cgpa` is not set never matches a CGPA filter, and a student whose `backlogs` is not set never matches a backlogs filter.
- `cgpaMax` must not be less than `cgpaMin`, and `backlogsMax` must not be less than `backlogsMin`. An invalid value returns `400`.
- When no students match, the response is an empty array with status `200`.

#### Pagination

Without `page` and `pageSize`, the response is the full array shown below. With either one, the response is one page:

```json
{
  "students": [ ... ],
  "pagination": { "page": 2, "pageSize": 10, "total": 34, "totalPages": 4 }
}
```

A `page` past the last page returns an empty `students` array.

#### Response

Each student has every field from the student profile response, plus `department`, `skills`, `drives`, and `placementStatus` for the **Department**, **Skills**, **Drives**, **Placement Status**, and **Resume** columns of the students table. `department` is `{ "id", "name" }`, or `null` when the student has no department.

```json
[
  {
    "id": "ba4115b8-f2dd-4c0b-a98d-57f7b345a046",
    "name": "Priya Nair",
    "registrationNumber": "LM2026001",
    "departmentId": "48ce8bfd-f067-4887-95af-9ef4d72044cc",
    "department": { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "Computer Science" },
    "batch": 2026,
    "cgpa": 8.75,
    "backlogs": 0,
    "placementEligible": true,
    "status": "ACTIVE",
    "resume": {
      "uploaded": true,
      "label": "Uploaded",
      "id": "aa879b7d-6786-4f40-ba25-9061e9b57ab0",
      "url": "/api/students/ba4115b8-f2dd-4c0b-a98d-57f7b345a046/resume/file",
      "fileName": "Priya_Nair_Resume.pdf",
      "fileSize": 1258291,
      "mimeType": "application/pdf",
      "createdAt": "2026-11-28T09:15:00.000Z",
      "updatedAt": "2026-11-28T09:15:00.000Z"
    },
    "skills": [
      { "id": "3a6e4280-c448-44d8-bad7-7bb5a0e61a7b", "skill": "Java" },
      { "id": "58f31992-f381-4fd2-be41-6d8e0c16b109", "skill": "SQL" }
    ],
    "drives": {
      "applied": 3,
      "applications": 4
    },
    "placementStatus": {
      "status": "PLACED",
      "label": "Placed +1",
      "message": "Placed with 2 offers from Zoho and TCS.",
      "offers": 2,
      "offerDetails": [
        { "company": "Zoho", "jobRole": "Developer" },
        { "company": "TCS", "jobRole": "Software Engineer" }
      ]
    }
  }
]
```

The example above is shortened.

- `skills` is the student's skills, sorted by name. It is an empty array when the student has none.
- `drives.applied` is the number of different campus drives the student has applied to. `drives.applications` is the number of jobs applied for, which is higher when the student applied for more than one role in the same drive.

#### Profile not completed

Every row has `profileCompleted` and `profileMessage`. For a student with a student record, `profileCompleted` is `true` and `profileMessage` is `null`.

A student whose account exists but who has not filled in their profile has `profileCompleted: false`. Only the account fields are set:

```json
{
  "id": null,
  "userUuid": "0f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
  "email": "new.student@example.com",
  "name": null,
  "registrationNumber": null,
  "department": null,
  "batch": null,
  "semester": null,
  "cgpa": null,
  "backlogs": null,
  "skills": [],
  "drives": { "applied": 0, "applications": 0 },
  "placementStatus": null,
  "resume": { "uploaded": false, "label": "Not yet uploaded", "id": null, "url": null, "fileName": null, "fileSize": null, "mimeType": null, "createdAt": null, "updatedAt": null },
  "status": "ACTIVE",
  "profileCompleted": false,
  "profileMessage": "Student has not completed their profile yet.",
  "createdAt": "2026-12-01T10:00:00.000Z"
}
```

- These rows are sorted with the others by `createdAt`, which is when the account was created.
- `search` matches them by email. The other filters need profile fields, so when any of them is set these rows are left out.
- Inactive accounts are left out.

#### Resume column

`resume` is always an object, never `null`. Show `label` in the column, and use `uploaded` to decide whether to link to the resume. When `mimeType` is set, the PDF is stored in Lumina and `url` is the [download API](#download-a-resume-file), which needs the `Authorization` header; otherwise `url` is a plain link.

When the student has not uploaded a resume:

```json
{
  "uploaded": false,
  "label": "Not yet uploaded",
  "id": null,
  "url": null,
  "fileName": null,
  "fileSize": null,
  "mimeType": null,
  "createdAt": null,
  "updatedAt": null
}
```

When they have, `uploaded` is `true`, `label` is `Uploaded`, and the other fields hold the resume. See [Resume](#resume). Every student response has `resume` in this format, including [Get a student profile](#get-a-student-profile), create, edit, and deactivate.

#### Placement Status column

`placementStatus` is worked out from the student's offers, meaning applications with status `SELECTED`, and from `placementEligible`. Show `label` as the badge and `message` as the tooltip or subtitle.

| `status` | `label` | `message` | When |
|---|---|---|---|
| `PLACED` | `Placed` | `Placed at TCS as Software Engineer.` | 1 offer |
| `PLACED` | `Placed +1`, `Placed +2`, … | `Placed with 3 offers from Zoho, Infosys and TCS.` | More than 1 offer. The number is the offers beyond the first, so 3 offers shows `Placed +2`. |
| `NOT_ELIGIBLE` | `Not placement eligible` | `Marked as not eligible for placements by the placement team.` | No offers and `placementEligible` is `false` |
| `NOT_PLACED` | `Not yet placed` | `Eligible for placements. Applied to 2 drives, no offers yet.` | No offers, placement eligible, and has applied to at least one drive |
| `NOT_PLACED` | `Not yet placed` | `Eligible for placements. Has not applied to any drives yet.` | No offers, placement eligible, and no applications |

- `offers` is the number of offers.
- `offerDetails` lists each offer as `{ company, jobRole }`, most recent first. It is an empty array when there are no offers.
- A student with an offer shows as `PLACED` even if they were later marked not eligible.

### Get student filter options

```http
GET /api/students/filters
```

Returns the options for the filter bar on the admin **Students** screen. Only `ADMIN` and `PLACEMENT_OFFICER` can use this API.

```json
{
  "departments": [
    { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "Computer Science" }
  ],
  "batches": [
    { "value": 2026, "label": "2026" },
    { "value": 2025, "label": "2025" }
  ],
  "cgpaRanges": [
    { "value": "BELOW_6", "label": "Below 6.0", "cgpaMin": null, "cgpaMax": 5.99 },
    { "value": "6_TO_6.9", "label": "6.0 - 6.9", "cgpaMin": 6, "cgpaMax": 6.99 },
    { "value": "7_TO_7.9", "label": "7.0 - 7.9", "cgpaMin": 7, "cgpaMax": 7.99 },
    { "value": "8_TO_8.9", "label": "8.0 - 8.9", "cgpaMin": 8, "cgpaMax": 8.99 },
    { "value": "9_TO_10", "label": "9.0 - 10.0", "cgpaMin": 9, "cgpaMax": 10 }
  ],
  "placementStatuses": [
    { "value": "PLACED", "label": "Placed" },
    { "value": "NOT_PLACED", "label": "Not yet placed" },
    { "value": "NOT_ELIGIBLE", "label": "Not placement eligible" }
  ],
  "backlogs": [
    { "value": "NONE", "label": "No Backlogs", "backlogsMin": 0, "backlogsMax": 0 },
    { "value": "1", "label": "1 Backlog", "backlogsMin": 1, "backlogsMax": 1 },
    { "value": "2", "label": "2 Backlogs", "backlogsMin": 2, "backlogsMax": 2 },
    { "value": "3_PLUS", "label": "3+ Backlogs", "backlogsMin": 3, "backlogsMax": null }
  ]
}
```

| Option list | Comes from | Send to `GET /api/students` as |
|---|---|---|
| `departments` | Active departments, sorted by name | `departmentId` = `id` |
| `batches` | The batches students actually have, newest first | `batch` = `value` |
| `cgpaRanges` | Fixed list | `cgpaMin` and `cgpaMax` from the option; leave out a `null` value |
| `placementStatuses` | Fixed list | `placementStatus` = `value` |
| `backlogs` | Fixed list | `backlogsMin` and `backlogsMax` from the option; leave out a `null` value |

Show `label` in each dropdown, with an **All** option first that sends no parameter.

### Get student insights

```http
GET /api/students/insights
```

Optional query parameters narrow the whole response (the chart and the **Need Attention** counts) to match the Students screen's filters:

| Parameter | Filter |
|---|---|
| `departmentId` | Only students of this department |
| `batch` | Only students with this graduation year |

```http
GET /api/students/insights?departmentId=48ce8bfd-f067-4887-95af-9ef4d72044cc&batch=2026
```

`totalStudents`, `departmentWiseEligible` and `needAttention` all follow the filters. With `departmentId`, the chart lists only that department. `scope` echoes the filters applied (`null` when not set); `needAttentionScope` is the same object, kept for older clients. An invalid value returns `400`.

Returns the numbers for the **Department-wise Eligible Students** chart and the **Need Attention** card on the admin **Students** screen. Only `ADMIN` and `PLACEMENT_OFFICER` can use this API.

Without filters, the numbers cover all `ACTIVE` students in the college; `departmentId` and `batch` narrow them when sent. The other filters on the screen (CGPA, placement status, backlogs, search) only affect the Student Directory. Inactive students are not counted.

```json
{
  "totalStudents": 1014,
  "departmentWiseEligible": {
    "totalEligible": 982,
    "allDepartmentsEligible": 982,
    "departments": [
      { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "Computer Science (CSE)", "status": "ACTIVE", "eligible": 286, "percentage": 29.1 },
      { "id": "5a1d3f72-9c4e-4b8a-b6d2-7e3f1c9a5b80", "name": "Electronics (ECE)", "status": "ACTIVE", "eligible": 230, "percentage": 23.4 },
      { "id": "7c2e9a41-3b6d-4f8e-a1c5-9d4b2e7f6a30", "name": "MBA", "status": "ACTIVE", "eligible": 0, "percentage": 0 },
      { "id": null, "name": "No department", "status": null, "eligible": 12, "percentage": 1.2 }
    ]
  },
  "needAttention": [
    { "key": "LOW_CGPA", "title": "Low CGPA (< 6.5)", "description": "Students with CGPA less than 6.5", "count": 182 },
    { "key": "ACTIVE_BACKLOGS", "title": "Active Backlogs", "description": "Students having active backlogs", "count": 262 },
    { "key": "NO_RESUME", "title": "No Resume Uploaded", "description": "Students who haven't uploaded resume", "count": 94 },
    { "key": "INCOMPLETE_PROFILE", "title": "Incomplete Profile", "description": "Students with profile completion < 80%", "count": 137 },
    { "key": "NO_DRIVE_APPLICATIONS", "title": "No Drive Applications", "description": "Eligible students who haven't applied", "count": 218 }
  ],
  "scope": { "departmentId": null, "batch": null },
  "needAttentionScope": { "departmentId": null, "batch": null }
}
```

`totalStudents` is the number of active students in the filters.

#### `departmentWiseEligible`

An **eligible student** is an active student (active student profile and active login account) who is eligible for at least one job: `placementEligible` is `true`, and their profile meets every criterion of at least one job role of a drive that is not `DRAFT` or `CANCELLED`. This is the same rule as the Dashboard's **Placement Eligible** card, so the two always show the same number. Counted within the `departmentId` and `batch` filters.

- `totalEligible` is the number of eligible students, shown in the middle of the chart.
- `allDepartmentsEligible` is the number of eligible students in every department (within the `batch` filter only). Without `departmentId` it equals `totalEligible`.
- `departments` has one row per department, sorted by `eligible`, highest first:
  - Every **active** department in the database is listed, even with `0` eligible students. With `departmentId`, only that department is listed (no rows if it is deactivated and has no eligible students).
  - A deactivated department is listed only while eligible students are still assigned to it.
  - Eligible students without a department are counted in a last row named `No department`, with `id` `null`. This row only appears when there are such students.
- `percentage` is the row's share of `allDepartmentsEligible`, rounded to 1 decimal place. Without `departmentId` the rows add up to `totalEligible` and 100%; with it, the one row shows that department's share of all eligible students (e.g. 3 of 4 → `75`).

#### `needAttention`

The five items, in this order. `key` stays the same, so the app can use it to pick an icon and color; `title` and `description` are display text.

| `key` | Counts active students who |
|---|---|
| `LOW_CGPA` | Have a `cgpa` below 6.5. Students with no CGPA are not counted. |
| `ACTIVE_BACKLOGS` | Have 1 or more `backlogs` |
| `NO_RESUME` | Have no resume (see [Resume](#resume)) |
| `INCOMPLETE_PROFILE` | Have a profile completion below 80%, using the same formula as the [Student Dashboard](#placementoverviewprofilecompletion) |
| `NO_DRIVE_APPLICATIONS` | Are eligible (same rule as the chart) and have not applied for any job |

A student can be counted in more than one item.

### Get Need Attention students

```http
GET /api/students/insights/attention?key=INCOMPLETE_PROFILE
```

Returns the students behind one **Need Attention** item, one page at a time, for the popup on the admin **Students** screen. It uses the same rules as the counts in [Get student insights](#get-student-insights), so `pagination.total` equals that item's `count` for the same `departmentId` and `batch`. Only `ADMIN` and `PLACEMENT_OFFICER` can use this API.

| Parameter | Required | Meaning |
|---|---|---|
| `key` | Yes | `LOW_CGPA`, `ACTIVE_BACKLOGS`, `NO_RESUME`, `INCOMPLETE_PROFILE`, or `NO_DRIVE_APPLICATIONS` |
| `departmentId` | No | Only students of this department |
| `batch` | No | Only students with this graduation year |
| `search` | No | Case-insensitive match on name, email, or registration number |
| `page` | No | Page number, from `1`. Default: `1` |
| `pageSize` | No | Students per page, from `1` to `100`. Default: `10` |

```json
{
  "key": "INCOMPLETE_PROFILE",
  "title": "Incomplete Profile",
  "description": "Students with profile completion < 80%",
  "students": [
    {
      "id": "ba4115b8-f2dd-4c0b-a98d-57f7b345a046",
      "name": "Priya Nair",
      "email": "priya.nair@example.com",
      "registrationNumber": "LM2026001",
      "department": { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "Computer Science" },
      "batch": 2026,
      "semester": 7,
      "cgpa": 8.75,
      "backlogs": 0,
      "placementEligible": true,
      "hasResume": false,
      "applications": 0,
      "profileCompletion": 48,
      "missingItems": ["Internship Details", "Resume", "Projects"],
      "detail": "48% complete · Missing: Internship Details, Resume, Projects"
    }
  ],
  "pagination": { "page": 1, "pageSize": 10, "total": 30, "totalPages": 3 }
}
```

- `detail` is the reason the student is in this item, ready to show: `CGPA 5.89`, `2 backlogs`, `Resume not uploaded`, `48% complete · Missing: …`, or `Eligible, no applications yet`.
- `missingItems` lists the unfinished items of the profile checklist.
- Students are sorted worst first: lowest CGPA, most backlogs, or lowest profile completion. Otherwise, and for ties, by name.
- `department` is `null` for a student without one. An invalid `key` or filter returns `400`.

### Get a student profile

```http
GET /api/students/profile?userId=student-user-uuid
```

`userId` is required and is the user's `userUuid` from the login response, not the student record `id`.

Allowed roles: `ADMIN`, `PLACEMENT_OFFICER`, and `STUDENT`. A student can only request their own `userId`; any other value returns `403`.

`freshUser` is `true` when the user has no entry in the student table yet.

Student record not created yet:

```json
{
  "freshUser": true,
  "student": null
}
```

Student record exists:

```json
{
  "freshUser": false,
  "student": {
    "id": "ba4115b8-f2dd-4c0b-a98d-57f7b345a046",
    "userUuid": "30f33c17-a7c1-44e7-a58f-f23c0437bc86",
    "name": "Priya Nair",
    "registrationNumber": "LM2026001",
    "departmentId": "8b6c3f20-2f14-4b44-9f3b-7a8d2c1e5a10",
    "degreeId": "3f1c8a52-6e0b-4c1d-9a7e-2b5d4f8e1c30",
    "batch": 2026,
    "semester": 8,
    "cgpa": 8.75,
    "backlogs": 0,
    "placementEligible": true,
    "phone": "9876543210",
    "dateOfBirth": "2004-05-10T00:00:00.000Z",
    "location": "Chennai",
    "status": "ACTIVE",
    "createdAt": "2026-11-05T10:15:30.000Z",
    "updatedAt": "2026-11-05T10:15:30.000Z",
    "resume": {
      "uploaded": false,
      "label": "Not yet uploaded",
      "id": null,
      "url": null,
      "fileName": null,
      "fileSize": null,
      "mimeType": null,
      "createdAt": null,
      "updatedAt": null
    }
  }
}
```

A missing or invalid `userId` returns `400`, a user who does not exist returns `404`, and a user who is not an active `STUDENT` returns `403`.

### Create a student

```http
POST /api/students
```

Allowed roles: `ADMIN`, `PLACEMENT_OFFICER`, and `STUDENT`.

A `STUDENT` can only create their own record: `userUuid` must be their own, otherwise the response is `403`. A user can have only one student record, and `registrationNumber` must be unique; a duplicate returns `409`.

Required fields:

```json
{
  "userUuid": "student-user-uuid",
  "name": "Priya Nair",
  "registrationNumber": "LM2026001"
}
```

Optional fields:

```json
{
  "departmentId": "department-uuid",
  "degreeId": "degree-uuid",
  "batch": 2026,
  "semester": 8,
  "cgpa": 8.75,
  "backlogs": 0,
  "placementEligible": true,
  "phone": "9876543210",
  "dateOfBirth": "2004-05-10",
  "location": "Chennai"
}
```

Student responses include `resume`, which is always an object; see [Resume column](#resume-column). The resume is managed with its own APIs, not with create or edit student. See [Resume](#resume).

`placementEligible` is `true` by default. `ADMIN` and `PLACEMENT_OFFICER` can set it to `false` to mark a student as not eligible for placements; the students list then shows **Not placement eligible**. It must be `true` or `false`, otherwise the response is `400`. A `STUDENT` who sends `placementEligible` gets `403`.

`cgpa` is a number from `0` to `10` with at most 2 decimal places, or `null`. Any other value returns `400`. Responses always include `cgpa` as a number, or `null` when it has not been set.

`backlogs` is the student's number of backlogs: a whole number of `0` or more, or `null`. Any other value (a negative number, a decimal, or a string such as `"2"`) returns `400`. Responses always include `backlogs`, which is `null` when it has not been set.

`phone` is the student's Indian mobile number: 10 digits starting with `6`, `7`, `8` or `9`. Spaces, hyphens and a `+91`, `91` or `0` prefix are accepted and removed, so `"+91 98765-43210"` is saved as `"9876543210"`. `null` or `""` clears it. Anything else (for example `"0000000000"`, 9 digits, or a number instead of a string) returns `400`. On edit, `phone` is only checked when it is sent.

`batch` is the student's graduation year. The Jobs APIs compare it with a drive role's `graduationYears`, and they also use `cgpa`, `backlogs`, `departmentId`, and the student's skills to decide which jobs the student sees. See [Jobs](#jobs).

`name` is the student's name, up to 150 characters. It must start with a letter and can contain only letters (any language), spaces, dots (`.`), apostrophes (`'`) and hyphens (`-`); digits and other symbols are rejected with `400`. Records created before this field was added return `name` as `null` until it is set with an edit.

`degreeId` must be the UUID of an active degree from `/api/degrees`, or `null` for no degree. Student responses return `degreeId`.

Complete example:

```json
{
  "userUuid": "30f33c17-a7c1-44e7-a58f-f23c0437bc86",
  "name": "Priya Nair",
  "registrationNumber": "LM2026001",
  "departmentId": "8b6c3f20-2f14-4b44-9f3b-7a8d2c1e5a10",
  "degreeId": "3f1c8a52-6e0b-4c1d-9a7e-2b5d4f8e1c30",
  "batch": 2026,
  "semester": 8,
  "cgpa": 8.75,
  "backlogs": 0,
  "phone": "9876543210",
  "dateOfBirth": "2004-05-10",
  "location": "Chennai"
}
```

### Edit a student

```http
PUT /api/students/:id
```

Allowed roles: `ADMIN`, `PLACEMENT_OFFICER`, and `STUDENT`.

`userUuid` is required in the request body. Other fields are optional, and only the fields sent are updated. `name` cannot be empty when it is sent.

```json
{
  "userUuid": "30f33c17-a7c1-44e7-a58f-f23c0437bc86",
  "name": "Priya Nair",
  "semester": 8,
  "cgpa": 8.9,
  "backlogs": 1,
  "location": "Bengaluru"
}
```

A `STUDENT` can only edit their own record. The response is `403` if `userUuid` or the record belongs to someone else, or if `registrationNumber` or `placementEligible` is sent, because a student cannot change them. A missing record returns `404`.

### Deactivate a student

```http
DELETE /api/students/:id
```

Allowed roles: `ADMIN` and `PLACEMENT_OFFICER`.

This changes the student status to `INACTIVE`.

## Student Skills

A student can manage their own skills. `ADMIN` and `PLACEMENT_OFFICER` can manage any student's skills. Other users get `403`. `:studentId` is the `id` of the student record, not the `userUuid`; a missing student returns `404`.

### Get a student's skills

```http
GET /api/students/:studentId/skills
```

```json
[
  {
    "id": "8d2f7c10-52a4-4e1b-9f3a-6c1b7e2d4a90",
    "skill": "React",
    "category": "Frontend",
    "domain": "Web Development",
    "status": "ACTIVE"
  }
]
```

### Add a skill

```http
POST /api/students/:studentId/skills
```

```json
{
  "skillId": "8d2f7c10-52a4-4e1b-9f3a-6c1b7e2d4a90"
}
```

Returns `201` with the skill. The skill must be active, otherwise the response is `404`. A skill the student already has returns `409`.

### Replace all skills

```http
PUT /api/students/:studentId/skills
```

```json
{
  "skillIds": [
    "8d2f7c10-52a4-4e1b-9f3a-6c1b7e2d4a90",
    "b2a1c4e6-7d3f-4f0a-8e21-5a9c3d6f7b12"
  ]
}
```

The list replaces the student's skills and the updated skills are returned. Send an empty array to remove all of them. New skills must be active; a skill that was deactivated after the student added it may stay in the list.

### Remove a skill

```http
DELETE /api/students/:studentId/skills/:skillId
```

## Resume

A student has at most one resume, saved in one of two ways. Saving a new resume, either way, replaces the old one.

- **Uploaded PDF** (what the app uses): the PDF itself is stored in the database. See [Upload a resume file](#upload-a-resume-file). `mimeType` is `application/pdf` and `url` is the download API, `/api/students/:studentId/resume/file`.
- **Link**: a link to a file stored elsewhere. See [Add or replace a resume link](#add-or-replace-a-resume-link). `mimeType` is `null` and `url` is that link.

A student can manage their own resume. `ADMIN` and `PLACEMENT_OFFICER` can manage any student's resume. Other users get `403`. `:studentId` is the `id` of the student record, not the `userUuid`; a missing student returns `404`.

The resume is also returned as `resume` on student records, in [Get students](#get-students) and [Get a student profile](#get-a-student-profile), and it counts towards profile completion and placement readiness on the [Student Dashboard](#student-dashboard). No response includes the file itself; only [Download a resume file](#download-a-resume-file) sends it.

### Get a student's resume

```http
GET /api/students/:studentId/resume
```

Response when the student has an uploaded resume:

```json
{
  "resume": {
    "id": "aa879b7d-6786-4f40-ba25-9061e9b57ab0",
    "url": "/api/students/ba4115b8-f2dd-4c0b-a98d-57f7b345a046/resume/file",
    "fileName": "Priya_Nair_Resume.pdf",
    "fileSize": 1258291,
    "mimeType": "application/pdf",
    "createdAt": "2026-11-28T09:15:00.000Z",
    "updatedAt": "2026-11-28T09:15:00.000Z"
  }
}
```

| Field | Description |
|---|---|
| `url` | For an uploaded PDF, the [download API](#download-a-resume-file) path (it needs the `Authorization` header, so it cannot be used as a plain link). For a link, the saved link |
| `fileName` | File name to show on the Resume card |
| `fileSize` | File size in **bytes** |
| `mimeType` | `application/pdf` for an uploaded PDF; `null` for a link |
| `updatedAt` | When the resume was last uploaded or saved |

When the student has no resume, the response is still `200`:

```json
{
  "resume": null
}
```

### Upload a resume file

```http
PUT /api/students/:studentId/resume/file?fileName=Priya_Nair_Resume.pdf
Content-Type: application/pdf

<the PDF file's bytes>
```

Stores the PDF in the database. The request body is the file itself, not JSON and not `multipart/form-data`. From a browser, send the `File` object as the body:

```js
await fetch(`${API}/api/students/${studentId}/resume/file?fileName=${encodeURIComponent(file.name)}`, {
  method: 'PUT',
  headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/pdf' },
  body: file,
});
```

| Part | Required | Description |
|---|---|---|
| Body | Yes | The PDF, up to **2 MB** |
| `Content-Type` header | Yes | Must be `application/pdf` |
| `fileName` query | No | File name to show, up to 255 characters. Defaults to `resume.pdf` |

Returns `201` with `{ "resume": { ... } }` (as in [Get a student's resume](#get-a-students-resume)) when the student had no resume, and `200` when it replaced one. Replacing keeps the same resume `id`.

| Status | When |
|---|---|
| `400` | The body is empty, or is not a PDF (the file must start with `%PDF-`) |
| `413` | The file is larger than 2 MB |
| `415` | `Content-Type` is not `application/pdf` |

### Download a resume file

```http
GET /api/students/:studentId/resume/file
GET /api/students/:studentId/resume/file?download=true
```

Sends the uploaded PDF with `Content-Type: application/pdf`. `Content-Disposition` is `inline` (show it in the browser), or `attachment` (save it) with `?download=true`, with the saved `fileName`. The response is not cached (`Cache-Control: private, no-store`).

The request needs the `Authorization` header like every other API, so a plain `<a href>` or `window.open` to this URL does not work. Fetch it, then open the result:

```js
const response = await fetch(`${API}/api/students/${studentId}/resume/file`, {
  headers: { Authorization: `Bearer ${accessToken}` },
});
window.open(URL.createObjectURL(await response.blob()));
```

Returns `404` when the student has no resume, or their resume is a [link](#add-or-replace-a-resume-link) rather than an uploaded file.

### Add or replace a resume link

```http
PUT /api/students/:studentId/resume
```

Saves a link to a resume stored elsewhere. If the student had an uploaded PDF, it is deleted.

```json
{
  "url": "https://files.example.com/resumes/priya-nair.pdf",
  "fileName": "Priya_Nair_Resume.pdf",
  "fileSize": 1258291
}
```

| Field | Required | Description |
|---|---|---|
| `url` | Yes | Link to the resume file. Must start with `http://` or `https://`, up to 500 characters. |
| `fileName` | No | File name to show on the Resume card, up to 255 characters |
| `fileSize` | No | File size in **bytes**, to show the size on the Resume card |

Returns `201` with `{ "resume": { ... } }` when the student had no resume, and `200` when an existing resume was replaced. Replacing keeps the same resume `id`; `fileName` and `fileSize` are cleared when they are not sent. `updatedAt` is when the resume was last uploaded.

An invalid `url`, `fileName`, or `fileSize` returns `400`.

### Delete a resume

```http
DELETE /api/students/:studentId/resume
```

```json
{
  "message": "Resume deleted successfully"
}
```

Deletes the resume, including an uploaded PDF. Returns `404` when the student has no resume.

## Internships

A student can manage their own internships. `ADMIN` and `PLACEMENT_OFFICER` can manage any student's internships. Other users get `403`.

| Field | Type | Rules |
|---|---|---|
| `title` | string | Required, up to 150 characters. Example: `Frontend Developer Intern` |
| `companyName` | string | Required, up to 150 characters |
| `startDate` | date | Required. Cannot be in the future |
| `endDate` | date or `null` | Optional. Cannot be before `startDate` (it can be in the future for an internship that is still running). `null` means the internship is ongoing |
| `description` | string | Required |
| `isVerified` | boolean | Optional. Only `ADMIN` and `PLACEMENT_OFFICER` can set it |

`isVerified` defaults to `false` and drives the "Verified experience" badge. A value sent by a student is ignored, and when a student edits an internship `isVerified` is reset to `false`, so the changes must be verified again.

### Get a student's internships

```http
GET /api/students/:studentId/internships
```

Returns the student's internships, latest `startDate` first.

```json
[
  {
    "id": "6e0f3a2b-91c4-4d7e-a5b8-2f4c7d1e9a33",
    "studentId": "ba4115b8-f2dd-4c0b-a98d-57f7b345a046",
    "title": "Frontend Developer Intern",
    "companyName": "BlueOrbit Technologies",
    "startDate": "2025-05-01T00:00:00.000Z",
    "endDate": "2025-07-31T00:00:00.000Z",
    "description": "Built responsive dashboard screens and reusable React components.",
    "isVerified": true,
    "createdAt": "2026-11-05T10:15:30.000Z",
    "updatedAt": "2026-11-05T10:15:30.000Z"
  }
]
```

### Get an internship

```http
GET /api/students/:studentId/internships/:id
```

### Create an internship

```http
POST /api/students/:studentId/internships
```

```json
{
  "title": "Frontend Developer Intern",
  "companyName": "BlueOrbit Technologies",
  "startDate": "2025-05-01",
  "endDate": "2025-07-31",
  "description": "Built responsive dashboard screens and reusable React components."
}
```

Returns `201` with the created internship.

### Edit an internship

```http
PUT /api/students/:studentId/internships/:id
```

Send all the required fields, as for create. An omitted `endDate` is cleared. An `ADMIN` or `PLACEMENT_OFFICER` can verify the internship:

```json
{
  "title": "Frontend Developer Intern",
  "companyName": "BlueOrbit Technologies",
  "startDate": "2025-05-01",
  "endDate": "2025-07-31",
  "description": "Built responsive dashboard screens and reusable React components.",
  "isVerified": true
}
```

### Delete an internship

```http
DELETE /api/students/:studentId/internships/:id
```

This permanently deletes the internship.

## Projects

A student can manage their own projects. `ADMIN` and `PLACEMENT_OFFICER` can manage any student's projects. Other users get `403`.

| Field | Type | Rules |
|---|---|---|
| `title` | string | Required, up to 150 characters |
| `projectType` | string | Required, up to 100 characters. Example: `Academic project` |
| `description` | string | Required |
| `technologies` | UUID array | Optional, defaults to an empty array. Each value is the `id` of an active skill from `/api/skills` |

Requests send `technologies` as skill IDs. Responses return `technologies` as skill objects, so the names can be shown directly. An unknown or inactive skill ID returns `404`; a skill deactivated after it was added to the project can stay on that project.

### Get a student's projects

```http
GET /api/students/:studentId/projects
```

Returns the student's projects, newest first.

```json
[
  {
    "id": "c47a1d58-3b2e-4f96-b0d7-8e5a6f2c1d44",
    "studentId": "ba4115b8-f2dd-4c0b-a98d-57f7b345a046",
    "title": "Placement Prep AI",
    "projectType": "Full-stack web application",
    "description": "Personalized placement preparation dashboard with job matching and interview insights.",
    "technologies": [
      {
        "id": "8d2f7c10-52a4-4e1b-9f3a-6c1b7e2d4a90",
        "skill": "React",
        "category": "Frontend",
        "domain": "Web Development",
        "status": "ACTIVE"
      }
    ],
    "createdAt": "2026-11-05T10:15:30.000Z",
    "updatedAt": "2026-11-05T10:15:30.000Z"
  }
]
```

### Get a project

```http
GET /api/students/:studentId/projects/:id
```

### Create a project

```http
POST /api/students/:studentId/projects
```

```json
{
  "title": "Placement Prep AI",
  "projectType": "Full-stack web application",
  "description": "Personalized placement preparation dashboard with job matching and interview insights.",
  "technologies": [
    "8d2f7c10-52a4-4e1b-9f3a-6c1b7e2d4a90",
    "b2a1c4e6-7d3f-4f0a-8e21-5a9c3d6f7b12"
  ]
}
```

Returns `201` with the created project.

### Edit a project

```http
PUT /api/students/:studentId/projects/:id
```

Send all the required fields, as for create. An omitted `technologies` list is cleared.

### Delete a project

```http
DELETE /api/students/:studentId/projects/:id
```

This permanently deletes the project.

## Companies

`ADMIN`, `PLACEMENT_OFFICER` and `STUDENT` can get companies and read company reviews; recruiters cannot (`403`), as they may only see their own company. Only `ADMIN` and `PLACEMENT_OFFICER` can create, edit, or deactivate companies.

### Get companies

```http
GET /api/companies
```

### Create a company

```http
POST /api/companies
```

Required fields are `name` and `location`. `website` and `description` are optional. `description` is the **About Company** text on the campus drive form, up to 200 words.

```json
{
  "name": "Lumina Technologies",
  "website": "https://lumina.example.com",
  "description": "Product company building placement software for colleges.",
  "location": "Chennai"
}
```

Every company response includes `description`, which is `null` when it is not set. The company inside a campus drive response includes it too.

### Edit a company

```http
PUT /api/companies/:id
```

Send one or more fields. Send `website` or `description` as `null` or `""` to clear it.

```json
{
  "name": "Lumina Technologies Pvt Ltd",
  "website": "https://lumina.example.com",
  "description": "Product company building placement software for colleges.",
  "location": "Bengaluru"
}
```

### Deactivate a company

```http
DELETE /api/companies/:id
```

This changes the company status to `INACTIVE`.

### Get a company's reviews

```http
GET /api/companies/:companyId/reviews
GET /api/companies/:companyId/reviews?page=1&pageSize=3
```

The **Reviews from Students** card on the student Job Details screen. Students write reviews from the **Applications** screen ([Write a company review](#write-a-company-review)). Admins, placement officers and students can read reviews (not recruiters).

| Query | Default | Meaning |
|---|---|---|
| `page` | `1` | Page number |
| `pageSize` | `5` | 1 to 50 |

Reviews with a comment come first, newest first. Response:

```json
{
  "company": { "id": "company-uuid", "name": "Skyline Cloud Solutions" },
  "summary": {
    "count": 2,
    "averageRating": 4.5,
    "distribution": { "1": 0, "2": 0, "3": 0, "4": 1, "5": 1 }
  },
  "data": [
    {
      "id": "review-uuid",
      "rating": 5,
      "comment": "Two coding questions, then a technical interview on my project.",
      "author": "Riya Malhotra",
      "department": "Computer Science and Engineering",
      "anonymous": false,
      "driveRoleId": "role-uuid",
      "jobRole": "Cloud Engineer",
      "toughestRound": { "key": "TECHNICAL_INTERVIEW", "label": "Technical interview" },
      "difficulty": "HARD",
      "advice": "Be ready to explain every line of your project.",
      "outcome": { "status": "SELECTED", "label": "Got the offer" },
      "mine": false,
      "createdAt": "2026-12-13T10:00:00.000Z",
      "updatedAt": "2026-12-13T10:00:00.000Z"
    }
  ],
  "pagination": { "page": 1, "pageSize": 3, "total": 2, "totalPages": 1 },
  "viewer": { "canReview": true, "myReview": null }
}
```

| Field | Meaning |
|---|---|
| `summary.averageRating` | Average stars, to one decimal place; `null` when there are no reviews |
| `summary.distribution` | Number of reviews per star rating |
| `author` | The student's name, or `Anonymous student` when they posted anonymously |
| `department` | The student's department; `null` for an anonymous review |
| `driveRoleId`, `jobRole` | The job the review is about; `null` for older reviews or a deleted job |
| `toughestRound` | The round the student found hardest, or `null` |
| `difficulty` | `EASY`, `MODERATE`, `HARD`, or `null` |
| `advice` | The student's advice for juniors, or `null` |
| `outcome` | The current status of the student's application for that job, with a label: `Got the offer` (`SELECTED`), `Not selected`, `In interviews`, `Shortlisted`, `Applied`, `Withdrew`; `null` without a job |
| `mine` | The review was written by the logged-in student |
| `viewer` | Students only (`null` for others): `canReview` is `true` once they have applied for one of this company's jobs; `myReview` is the review they already wrote, or `null` |

When the company has no reviews, `summary.count` is `0`, `averageRating` is `null`, and `data` is empty; the app shows "No reviews for this company yet". An unknown company returns `404`.

### Write a company review

```http
POST /api/companies/:companyId/reviews
Content-Type: application/json
Authorization: Bearer <access-token>
```

```json
{
  "rating": 4,
  "comment": "Smooth process and a friendly panel.",
  "driveRoleId": "role-uuid",
  "toughestRound": "TECHNICAL_INTERVIEW",
  "difficulty": "MODERATE",
  "advice": "Revise your projects end to end.",
  "anonymous": false
}
```

The **Add review** / **Edit review** button on the student Applications screen. Allowed role: `STUDENT`. A student can review a company once they have applied for any of its jobs (any status); otherwise `403` with "You can review a company after applying for one of its jobs.". Each student has one review per company: the first post returns `201`, and posting again replaces it and returns `200`. Reviews feed [Get a company's review insights](#get-a-companys-review-insights).

| Field | Rules |
|---|---|
| `rating` | Required, whole number 1 to 5 |
| `comment` | Optional, up to 500 characters; trimmed, and an empty comment is saved as none |
| `driveRoleId` | Optional. The job the review is about: it must be a job the student applied to at this company, otherwise `400` |
| `toughestRound` | Optional. A selection process value; with `driveRoleId`, it must be one of that job's rounds, otherwise `400` |
| `difficulty` | Optional. `EASY`, `MODERATE` or `HARD` |
| `advice` | Optional, up to 300 characters; an empty text is saved as none |
| `anonymous` | Optional, default `false`: the student's name and department are shown. `true` hides both |

Returns the saved review, in the same shape as in Get a company's reviews.

### Get a company's review insights

```http
GET /api/companies/:companyId/reviews/insights
GET /api/companies/:companyId/reviews/insights?refresh=true
```

**What past drives tell us** on the student Job Details screen: a briefing for a student about to apply, written from what past candidates said in their reviews of the company. Admins, placement officers and students can read it (not recruiters). The app shows only the briefing (and how many reviews it is based on); the reviews themselves are listed by `GET /api/companies/:companyId/reviews`.

1. The numbers are counted from the reviews: how many, the average rating, the difficulty mix, the round named toughest most often (and the share of reviewers who named it, among those who named a round), and how many reviewers got the offer.
2. The local AI model (Ollama, `OLLAMA_MODEL`, default `qwen2.5:3b`) reads the newest reviews (up to 15 with a comment or advice, no names, each with its rating, role, result, toughest round and difficulty) and writes the `briefing`, in the same background queue as the other AI insights, ahead of them. A reply is rejected when the overview or an item is too short or too long, a list has more than 3 items, `expect` is empty, `prepTips` has fewer than 2, or it states a number that is not in the facts; an item with two sentences is split into two. Until the model has answered, or while it is out of service, a standard briefing is returned: the rating, difficulty and toughest round, real reviewers' advice (from ones who got the offer first), and preparation steps. When no review has a comment or advice, the model is not asked (`ai.status` is `none`).

`refresh=true` asks the model to write the briefing again. Response:

```json
{
  "companyId": "company-uuid",
  "generatedAt": "2026-12-19T10:00:00.000Z",
  "ai": { "status": "ready", "error": null, "retryAt": null, "model": "qwen2.5:3b" },
  "source": "ai",
  "summary": {
    "reviews": 6,
    "averageRating": 4.2,
    "difficulty": { "EASY": 1, "MODERATE": 2, "HARD": 3 },
    "hardShare": 50,
    "offers": 2,
    "reviewersWithResult": 4
  },
  "toughestRound": { "key": "TECHNICAL_INTERVIEW", "label": "Technical interview", "count": 4, "share": 67 },
  "briefing": {
    "overview": "Northstar Consulting's drive is known for a tough technical interview that decides outcomes, with an easy aptitude test as a preliminary step.",
    "expect": ["An aptitude test followed by a technical interview that delves into your project choices."],
    "challenges": ["Follow-up questions about your project's design and trade-offs caught candidates off guard."],
    "whatWorked": ["Candidates who knew their project's design choices and were honest about their knowledge did well."],
    "prepTips": [
      "Practice explaining your code aloud while writing it.",
      "Revise basic concepts like arrays and strings for the coding questions.",
      "Read about the company's products to be prepared for the HR round."
    ]
  }
}
```

| Field | Meaning |
|---|---|
| `ai.status` | `ready`, `generating`, `offline` or `failed`, as in the other AI insights APIs; `none` when there is nothing for the model to read |
| `source` | `ai` when the briefing is from the model, otherwise `rules` (the standard briefing) |
| `summary.hardShare` | Share of reviewers who rated it hard, 0 to 100; `null` when no reviewer rated the difficulty |
| `summary.reviewersWithResult` | Reviewers whose application has a result: selected or rejected |
| `toughestRound` | `null` when no reviewer named a round |
| `briefing.overview` | One or two sentences on what the drive is like and what decides it |
| `briefing.expect` | 1 to 3 points: what the process and rounds are like |
| `briefing.challenges` | 0 to 3 points: where candidates struggled |
| `briefing.whatWorked` | 0 to 3 points: what helped candidates who did well (in the standard briefing, reviewers' own advice, in quotes) |
| `briefing.prepTips` | 2 to 3 steps to take before the drive, most important first |
| `briefing` | `null` when the company has no reviews |

With no reviews, `summary.reviews` is `0`, `briefing` is `null` and everything else is empty; the app shows "No past drive feedback yet". An unknown company returns `404`.

## Campus Drives

`ADMIN`, `PLACEMENT_OFFICER` and `STUDENT` can list and view campus drives; recruiters cannot (`403`), and use [Recruiters](#recruiters) for their own company's drives. Only `ADMIN` and `PLACEMENT_OFFICER` can create, edit, delete, and manage drive roles.

### Create a campus drive

```http
POST /api/drives
```

Required drive fields:

Top-level drive fields:

- `companyId`
- `driveDate`
- `driveTime`
- `venue`
- `registrationEndDate` — on or before `driveDate`
- `status`
- `roles` — must contain at least one role object

Required fields inside every `roles` object:

- `jobRole`
- `jobLocation`
- `jobType`
- `ctcPackage` — text up to 100 characters that includes an amount, e.g. `"6.5 LPA"` or `"25,000 / month"`
- `numberOfOpenings` — a whole number from 1 to 100000
- `departments` — at least one value
- `graduationYears` — at least one value
- `minimumCgpa` — 0 to 10, at most 2 decimal places
- `maximumBacklogs` — a whole number from 0 to 100
- `degrees` — at least one degree name, e.g. `["B.E", "B.Tech"]`
- `selectionProcesses` — at least one value
- `skillIds` — at least one value

Optional fields inside a `roles` object:

- `otherCriteria` — defaults to an empty array
- `jobDescription` — the typed JD, up to 200 words
- `jdPdfUrl` — a link to the JD as a PDF kept elsewhere

A role has either `jobDescription` or `jdPdfUrl`, not both; sending both returns 400. To store the JD PDF in Lumina instead, create the drive, then [upload the PDF](#upload-a-roles-jd-pdf) for the role.

The response lists the roles in the order they were sent, so `roles[i]` is the role created from `roles[i]` of the request. Each role has `jdFile`: `null`, or `{ "fileName", "fileSize", "updatedAt" }` once a JD PDF is uploaded.

One drive can contain multiple role objects in the `roles` array.

```json
{
  "companyId": "company-uuid",
  "driveDate": "2026-11-20T00:00:00.000Z",
  "driveTime": "10:30",
  "venue": "Lumina Campus, Chennai",
  "registrationEndDate": "2026-11-15T00:00:00.000Z",
  "status": "UPCOMING",
  "roles": [
    {
      "jobRole": "Software Engineer",
      "jobLocation": "Bengaluru",
      "jobType": "FULL_TIME",
      "ctcPackage": "6 LPA",
      "numberOfOpenings": 5,
      "departments": [
        "8b6c3f20-2f14-4b44-9f3b-7a8d2c1e5a10",
        "9c7d4f31-3f25-5c55-af4c-8b9e3d2f6b21"
      ],
      "graduationYears": [2026, 2027],
      "minimumCgpa": 7,
      "maximumBacklogs": 0,
      "degrees": ["B.E", "B.Tech"],
      "otherCriteria": ["No active backlogs"],
      "jobDescription": "Develop web applications using React and Node.js.",
      "jdPdfUrl": null,
      "selectionProcesses": [
        "APTITUDE_TEST",
        "CODING_ROUND",
        "TECHNICAL_INTERVIEW",
        "HR_INTERVIEW"
      ],
      "skillIds": ["skill-uuid-1", "skill-uuid-2"]
    },
    {
      "jobRole": "Business Analyst",
      "jobLocation": "Chennai",
      "jobType": "FULL_TIME",
      "ctcPackage": "5 LPA",
      "numberOfOpenings": 3,
      "departments": [
        "8b6c3f20-2f14-4b44-9f3b-7a8d2c1e5a10",
        "9c7d4f31-3f25-5c55-af4c-8b9e3d2f6b21"
      ],
      "graduationYears": [2026],
      "minimumCgpa": 6,
      "maximumBacklogs": 0,
      "degrees": ["B.Sc", "BCA"],
      "otherCriteria": [],
      "jobDescription": "Analyze business requirements and prepare reports.",
      "jdPdfUrl": null,
      "selectionProcesses": ["APTITUDE_TEST", "CASE_STUDY", "HR_INTERVIEW"],
      "skillIds": ["skill-uuid-3", "skill-uuid-4"]
    }
  ]
}
```

The required array fields must contain at least one value. Every department value must be an existing active department UUID from `/api/departments`. Skill IDs must belong to existing active skills.

### Get campus drive summary

```http
GET /api/drives/summary
```

Returns the four cards at the top of the **Campus Drives** screen. Only `ADMIN` and `PLACEMENT_OFFICER` can use this API.

```json
{
  "year": 2026,
  "cards": [
    { "key": "TOTAL_DRIVES", "title": "Total Drives", "value": 23, "change": { "value": 20, "direction": "up", "label": "20.0% vs last year" } },
    { "key": "UPCOMING_DRIVES", "title": "Upcoming Drives", "value": 5, "change": null, "caption": "Next on 12 Dec 2026" },
    { "key": "APPLICATIONS", "title": "Applications", "value": 140, "change": { "value": -12.5, "direction": "down", "label": "12.5% vs last year" } },
    { "key": "COMPLETED_DRIVES", "title": "Completed Drives", "value": 18, "change": { "value": 0, "direction": "flat", "label": "No change vs last year" } }
  ]
}
```

| Card | `value` | `change` compares |
|---|---|---|
| `TOTAL_DRIVES` | Every campus drive, whatever its status | Drives dated this year with drives dated last year |
| `UPCOMING_DRIVES` | Drives with status `UPCOMING` | Not compared (`null`); `caption` gives the earliest `UPCOMING` drive date from today, or `No upcoming dates` |
| `APPLICATIONS` | Job applications with any status except `WITHDRAWN`, as in the **Applied** column | Applications for drives dated this year with those for drives dated last year |
| `COMPLETED_DRIVES` | Drives with status `COMPLETED` | Completed drives dated this year with those dated last year |

- Years are calendar years of `driveDate`, in UTC. `year` is the current year.
- `change.direction` is `up`, `down` or `flat`. `change.value` is the percentage, or `null` with the label `New this year` when last year had none.
- The cards cover every drive; they do not follow the screen's filters.

### List campus drives

```http
GET /api/drives
```

Optional query parameters:

```text
page=1
pageSize=20
search=chennai
companyId=company-uuid
status=UPCOMING
driveDate=2026-11-20
driveDateFrom=2026-11-01
driveDateTo=2026-11-30
jobRole=Engineer
jobType=FULL_TIME
```

`search` is a case-insensitive partial match against the company name, job role, job location, and venue. An item is returned if any of these fields match. Maximum 150 characters; a blank value is ignored. It can be combined with the other filters, which must all match as well, and `pagination.total` reflects the filtered results.

Example:

```http
GET /api/drives?search=software&status=UPCOMING&page=1&pageSize=20
```

Each role is returned as a separate drive item. Shared drive and company fields are repeated for each item, and each item contains exactly one object in its `roles` array. Use the drive `id` and `roles[0].id` when editing or deleting a role.

Example response:

```json
{
  "data": [
    {
      "eligible": 120,
      "applied": 84,
      "notApplied": 40,
      "id": "c90ff70b-bc5f-4273-85fd-56432c2c009a",
      "companyId": "d579d734-fea7-4c6c-8ca3-ba7e800ee8bd",
      "driveDate": "2026-11-13T00:00:00.000Z",
      "driveTime": "11:05",
      "venue": "Chennai",
      "registrationEndDate": "2026-11-30T00:00:00.000Z",
      "status": "ONGOING",
      "createdAt": "2026-11-01T17:37:55.354Z",
      "updatedAt": "2026-11-01T17:37:55.354Z",
      "company": {
        "id": "d579d734-fea7-4c6c-8ca3-ba7e800ee8bd",
        "name": "Example Company",
        "website": null,
        "location": "Chennai",
        "status": "ACTIVE"
      },
      "roles": [
        {
          "id": "1b103bfb-5b4b-4c23-b05c-97fb907c82d8",
          "jobRole": "Software Engineer",
          "jobLocation": "Chennai",
          "jobType": "FULL_TIME",
          "ctcPackage": "6 LPA",
          "numberOfOpenings": 5,
          "eligible": 120,
          "applied": 84,
          "notApplied": 40
        }
      ]
    },
    {
      "eligible": 45,
      "applied": 12,
      "notApplied": 33,
      "id": "c90ff70b-bc5f-4273-85fd-56432c2c009a",
      "companyId": "d579d734-fea7-4c6c-8ca3-ba7e800ee8bd",
      "driveDate": "2026-11-13T00:00:00.000Z",
      "driveTime": "11:05",
      "venue": "Chennai",
      "registrationEndDate": "2026-11-30T00:00:00.000Z",
      "status": "ONGOING",
      "createdAt": "2026-11-01T17:37:55.354Z",
      "updatedAt": "2026-11-01T17:37:55.354Z",
      "company": {
        "id": "d579d734-fea7-4c6c-8ca3-ba7e800ee8bd",
        "name": "Example Company",
        "website": null,
        "location": "Chennai",
        "status": "ACTIVE"
      },
      "roles": [
        {
          "id": "f7ef189b-e629-4c7a-ae5d-7883a5280900",
          "jobRole": "Business Analyst",
          "jobLocation": "Chennai",
          "jobType": "INTERNSHIP",
          "ctcPackage": "2 LPA",
          "numberOfOpenings": 4,
          "eligible": 45,
          "applied": 12,
          "notApplied": 33
        }
      ]
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "total": 2,
    "totalPages": 1
  }
}
```

#### Eligible, applied, and not applied counts

Each item has `eligible`, `applied`, and `notApplied` for its role, for the **Eligible**, **Applied**, and **Not Applied** columns of the Campus Drives table. The same three numbers are also inside `roles[0]`.

| Field | Counts |
|---|---|
| `eligible` | Students who meet the role's criteria. Only `ACTIVE` students whose `placementEligible` is `true` are counted. |
| `applied` | Students who applied for the role, with any status except `WITHDRAWN` |
| `notApplied` | Eligible students who have not applied for the role. A student who withdrew counts as not applied. |

A student meets the role's criteria using the same rules as the Jobs screen (see [How eligibility works](#how-eligibility-works)):

- `cgpa` is at least the role's `minimumCgpa`
- `backlogs` is at most the role's `maximumBacklogs`
- `departmentId` is one of the role's departments
- `batch` is one of the role's `graduationYears`
- the student has at least one of the role's skills

A criterion the role leaves empty is open to everyone. A student whose matching profile field is empty, such as no `cgpa` when the role sets a `minimumCgpa`, does not meet it.

The counts describe the role's criteria only; they do not depend on the drive's status or apply-by date, so a `DRAFT` drive shows how many students it would reach.

`applied` can include students who applied but no longer meet the criteria, for example after their CGPA was updated. So `eligible` is not always `applied + notApplied`.

The detailed `GET /api/drives/:id` endpoint still returns one drive object with all roles in its `roles` array, without these counts.

### Get a campus drive

```http
GET /api/drives/:id
```

Returns company details, all roles, eligibility criteria, departments, selection processes, and skills.

### Get a drive's overview

```http
GET /api/drives/:id/overview?roleId=role-uuid
```

Returns everything on the **Drive Details** screen (`/campusdrive/:id`) for one job role of the drive: the header, the **Application & Selection Overview**, the **Application Status** donut, the **Department-wise Eligible Students** table, the **Schedule**, and the **Applications Summary** table. Allowed roles: `ADMIN` and `PLACEMENT_OFFICER`.

`roleId` is optional. Without it, the drive's first role is used. Each row of the Campus Drives list is one role, so open this screen with that row's `roles[0].id` as `roleId`. `roles` lists every role of the drive, for a role switcher.

Response:

```json
{
  "driveId": "dde35f54-5c5c-4fe0-bc79-c7b138eba7bb",
  "roleId": "744cf271-ab92-451e-81a0-d3161e9b5db7",
  "roles": [
    { "id": "744cf271-ab92-451e-81a0-d3161e9b5db7", "jobRole": "Developer", "ctcPackage": "8 LPA" },
    { "id": "2c9e1f48-7a3b-4d6e-9f1c-5b8a2e4d7c60", "jobRole": "Tester", "ctcPackage": "5 LPA" }
  ],
  "header": {
    "title": "Zoho – Developer Drive",
    "status": "UPCOMING",
    "statusLabel": "Upcoming",
    "company": { "id": "4c8e2a61-7b3d-4f9e-a5c1-8d2b6e4f7a90", "name": "Zoho", "location": "Chennai", "website": null },
    "driveDate": "2026-12-15T00:00:00.000Z",
    "driveDateLabel": "15 Dec 2026",
    "driveTime": "09:30",
    "venue": "Main Hall",
    "ctcPackage": "8 LPA"
  },
  "schedule": [
    { "label": "Date", "value": "15 Dec 2026" },
    { "label": "Time", "value": "09:30" },
    { "label": "Venue", "value": "Main Hall" },
    { "label": "Apply By", "value": "10 Dec 2026" },
    { "label": "Job Role", "value": "Developer" },
    { "label": "Job Type", "value": "Full Time" },
    { "label": "Job Location", "value": "Chennai" },
    { "label": "CTC", "value": "8 LPA" },
    { "label": "Openings", "value": "4" },
    { "label": "Selection Process", "value": "Aptitude Test → Technical Interview → HR Interview" }
  ],
  "selectionProcess": [
    { "round": 1, "process": "APTITUDE_TEST", "title": "Aptitude Test" },
    { "round": 2, "process": "TECHNICAL_INTERVIEW", "title": "Technical Interview" },
    { "round": 3, "process": "HR_INTERVIEW", "title": "HR Interview" }
  ],
  "funnel": [
    { "key": "ELIGIBLE", "label": "Eligible", "count": 11, "percentage": null, "percentageLabel": "Eligible" },
    { "key": "APPLIED", "label": "Applied", "count": 9, "percentage": 81.8, "percentageLabel": "81.8%" },
    { "key": "SHORTLISTED", "label": "Shortlisted", "count": 6, "percentage": 66.7, "percentageLabel": "66.7%" },
    { "key": "ROUND_1", "round": 1, "process": "APTITUDE_TEST", "label": "Aptitude Test", "count": 5, "percentage": 55.6, "percentageLabel": "55.6%" },
    { "key": "ROUND_2", "round": 2, "process": "TECHNICAL_INTERVIEW", "label": "Technical Interview", "count": 4, "percentage": 44.4, "percentageLabel": "44.4%" },
    { "key": "ROUND_3", "round": 3, "process": "HR_INTERVIEW", "label": "HR Interview", "count": 2, "percentage": 22.2, "percentageLabel": "22.2%" },
    { "key": "SELECTED", "label": "Selected", "count": 2, "percentage": 22.2, "percentageLabel": "22.2%" }
  ],
  "statusBreakdown": {
    "title": "Application Status",
    "total": 9,
    "totalLabel": "Total Applied",
    "segments": [
      { "key": "APPLIED", "label": "Not Started", "color": "#dfe3ec", "count": 2, "percentage": 22.2, "percentageLabel": "22.2%" },
      { "key": "SHORTLISTED", "label": "Shortlisted", "color": "#22b8cf", "count": 1, "percentage": 11.1, "percentageLabel": "11.1%" },
      { "key": "INTERVIEW", "label": "Interview In Progress", "color": "#ffb03b", "count": 2, "percentage": 22.2, "percentageLabel": "22.2%" },
      { "key": "SELECTED", "label": "Selected", "color": "#4db87b", "count": 2, "percentage": 22.2, "percentageLabel": "22.2%" },
      { "key": "REJECTED", "label": "Rejected", "color": "#ef5360", "count": 2, "percentage": 22.2, "percentageLabel": "22.2%" }
    ],
    "withdrawn": 1
  },
  "departments": {
    "rows": [
      {
        "department": { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "CSE" },
        "eligible": 8, "applied": 6, "notApplied": 2, "shortlisted": 5, "interviewInProgress": 2, "selected": 1, "rejected": 1,
        "eligibleShare": 72.7, "appliedRate": 75, "notAppliedRate": 25, "shortlistedRate": 83.3,
        "interviewInProgressRate": 33.3, "selectedRate": 16.7, "rejectedRate": 16.7
      }
    ],
    "totals": {
      "department": { "id": null, "name": "Total" },
      "eligible": 11, "applied": 9, "notApplied": 3, "shortlisted": 6, "interviewInProgress": 2, "selected": 2, "rejected": 2,
      "eligibleShare": 100, "appliedRate": 81.8, "notAppliedRate": 27.3, "shortlistedRate": 66.7,
      "interviewInProgressRate": 22.2, "selectedRate": 22.2, "rejectedRate": 22.2
    }
  }
}
```

The example `departments.rows` is shortened.

#### How the numbers are counted

- **Eligible:** `ACTIVE`, placement-eligible students who meet the role's criteria, using the same rules as the Campus Drives list (see [Eligible, applied, and not applied counts](#eligible-applied-and-not-applied-counts)).
- **Applied:** applications for the role with any status except `WITHDRAWN`.
- **Not applied:** eligible students without such an application. A student who withdrew counts as not applied.
- **Shortlisted (reached):** applications whose status is `SHORTLISTED`, `INTERVIEW`, or `SELECTED`, or that have a `currentRound`.
- **Round steps:** one step per round of the role's `selectionProcesses`, in order, named like the job details screen. An application has reached round *k* when it is `SELECTED` or its `currentRound` is *k* or more, so a student rejected in round 3 still counts as having reached rounds 1–3. Admins and placement officers set `currentRound` with [Update an application](#update-an-application).
- **Selected:** applications with status `SELECTED`.

#### Fields

| Field | Meaning |
|---|---|
| `header`, `schedule` | Text for the header and the Schedule card. `schedule` lines are ready to show. |
| `selectionProcess` | The role's rounds, numbered from 1, for the round picker |
| `funnel` | The overview steps: Eligible, Applied, Shortlisted, one step per round, Selected. `Applied` is a percentage of Eligible; every later step is a percentage of Applied. `percentageLabel` is `—` when the base is 0. |
| `statusBreakdown` | The donut: applications by current status, without withdrawn ones. `total` equals the Applied count; `withdrawn` counts withdrawn applications separately. |
| `departments.rows` | One row per department, for the Department-wise Eligible Students card and the Applications Summary table |
| `departments.totals` | The Total row |

Department rows list the role's departments (even with 0 students), plus any other department with eligible students or applicants. Students without a department are in a last row named `No department`. Rows are sorted by `eligible`, highest first.

In each row, `eligibleShare` is the row's share of all eligible students; `appliedRate` (the Application Rate) and `notAppliedRate` are percentages of the row's eligible students; the other rates are percentages of the row's applications. A rate is `null` when its base is 0.

A department's `applied` can be higher than its `eligible` when students who applied no longer meet the criteria, or are in a department outside the role's list.

An invalid `id` or `roleId` returns `400`; a drive that does not exist, a drive with no roles, or a `roleId` that is not one of the drive's roles returns `404`.

### Get a drive's students

```http
GET /api/drives/:id/students?roleId=role-uuid&group=SHORTLISTED&search=priya&page=1&pageSize=20
```

Returns one student list of the **Drive Details** screen, for its tabs. Allowed roles: `ADMIN` and `PLACEMENT_OFFICER`.

| Parameter | Description |
|---|---|
| `roleId` | Optional, as in [Get a drive's overview](#get-a-drives-overview) |
| `group` | Which list. Default: `APPLIED`. See below. |
| `search` | Case-insensitive text search across the student's name, registration number, and email |
| `page` | Page number. Default: `1` |
| `pageSize` | Students per page, from `1` to `100`. Default: `20` |

| `group` | Tab | Students |
|---|---|---|
| `APPLIED` | Applied Students | Every application except withdrawn ones |
| `SHORTLISTED` | Shortlisted Students | Applications with status `SHORTLISTED`, `INTERVIEW`, or `SELECTED` |
| `INTERVIEW` | Interview In Progress | Applications with status `INTERVIEW` |
| `SELECTED` | Selected Students | Applications with status `SELECTED` |
| `REJECTED` | Rejected Students | Applications with status `REJECTED` |
| `NOT_APPLIED` | Not Applied Students | Eligible students without an application (including those who withdrew) |

Response:

```json
{
  "driveId": "dde35f54-5c5c-4fe0-bc79-c7b138eba7bb",
  "roleId": "744cf271-ab92-451e-81a0-d3161e9b5db7",
  "group": "SHORTLISTED",
  "tabs": [
    { "key": "APPLIED", "label": "Applied Students", "count": 9 },
    { "key": "SHORTLISTED", "label": "Shortlisted Students", "count": 5 },
    { "key": "INTERVIEW", "label": "Interview In Progress", "count": 2 },
    { "key": "SELECTED", "label": "Selected Students", "count": 2 },
    { "key": "REJECTED", "label": "Rejected Students", "count": 2 },
    { "key": "NOT_APPLIED", "label": "Not Applied Students", "count": 3 }
  ],
  "data": [
    {
      "applicationId": "0f9a7c52-3b1e-4d6a-9c8f-2e4b6a1d3c70",
      "student": {
        "id": "ae4bce82-c44b-4681-890f-d9bad6349bcd",
        "name": "Priya Nair",
        "email": "priya@example.com",
        "registrationNumber": "LM2026001",
        "department": { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "CSE" },
        "batch": 2027,
        "cgpa": 8.4,
        "backlogs": 0
      },
      "meetsCriteria": true,
      "status": "INTERVIEW",
      "statusLabel": "Interview In Progress",
      "currentRound": 2,
      "currentRoundLabel": "Round 2: Technical Interview",
      "appliedAt": "2026-12-01T10:30:00.000Z",
      "updatedAt": "2026-12-05T09:00:00.000Z"
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 5, "totalPages": 1 }
}
```

- `tabs` gives every tab's count (ignoring `search`), so all tabs can show their numbers.
- `meetsCriteria` is `false` for a student who applied but no longer meets the role's criteria.
- In the `NOT_APPLIED` list, `applicationId`, `status`, `currentRound`, `appliedAt`, and `updatedAt` are `null`, and `statusLabel` is `Not Applied`.
- Use `applicationId` with [Update an application](#update-an-application) to change a student's status or round.

### List drives for status tracking

```http
GET /api/drives/tracker?search=&status=ONGOING&page=1&pageSize=10
```

The **Track & Update Status** screen: one row per campus drive (not per role), with its applicants and status. Allowed roles: `ADMIN` and `PLACEMENT_OFFICER`.

| Parameter | Description |
|---|---|
| `search` | Case-insensitive text search across the drive code, drive `id`, company name, job roles, and venue |
| `status` | `DRAFT`, `UPCOMING`, `ONGOING`, `COMPLETED`, or `CANCELLED` |
| `page`, `pageSize` | Paging. `pageSize` is 1–100, default `10`. |

Response:

```json
{
  "summary": { "totalDrives": 4, "totalApplicants": 942, "ongoingDrives": 1, "completedDrives": 1 },
  "statuses": [
    { "value": "DRAFT", "label": "Draft", "count": 0 },
    { "value": "UPCOMING", "label": "Upcoming", "count": 2 },
    { "value": "ONGOING", "label": "Ongoing", "count": 1 },
    { "value": "COMPLETED", "label": "Completed", "count": 1 },
    { "value": "CANCELLED", "label": "Cancelled", "count": 0 }
  ],
  "data": [
    {
      "id": "dde35f54-5c5c-4fe0-bc79-c7b138eba7bb",
      "code": "DRV-TCS-2026-DDE3",
      "company": { "id": "d579d734-fea7-4c6c-8ca3-ba7e800ee8bd", "name": "TCS" },
      "roles": [{ "id": "744cf271-ab92-451e-81a0-d3161e9b5db7", "jobRole": "Software Engineer" }],
      "roleLabel": "Software Engineer",
      "driveDate": "2026-09-05T00:00:00.000Z",
      "driveDateLabel": "05 Sep 2026",
      "driveTime": "09:00",
      "venue": "Seminar Hall",
      "status": "UPCOMING",
      "statusLabel": "Upcoming",
      "applicants": 248,
      "pendingApplications": 120,
      "lastUpdated": "2026-12-01T10:30:00.000Z"
    }
  ],
  "pagination": { "page": 1, "pageSize": 10, "total": 4, "totalPages": 1 }
}
```

| Field | Meaning |
|---|---|
| `summary` | The four cards, over every drive, ignoring `search` and `status` |
| `statuses` | Every drive status with its label and number of drives, for the filter and the status dropdowns |
| `code` | A readable drive code: `DRV-<first 4 letters of the company>-<year of driveDate>-<first 4 characters of the drive id>`. It does not change and is unique even when a company has several drives in a year. |
| `roleLabel` | The first job role, plus `+N` for more roles, or `No job roles` |
| `applicants` | Applications for any of the drive's roles, except `WITHDRAWN` ones |
| `pendingApplications` | Applications still `APPLIED`, `SHORTLISTED`, or `INTERVIEW`. Show a warning before marking a drive with pending applications as `COMPLETED`. |
| `lastUpdated` | The latest change to the drive, its roles, or any of its applications. Format it in the user's time zone. |

Rows are sorted: ongoing first, then upcoming (soonest first), drafts, then completed and cancelled (latest first).

### Get a drive's applicants for status tracking

```http
GET /api/drives/:id/tracker?search=&status=&departmentId=&roleId=&page=1&pageSize=20
```

The per-drive **Drive Status Tracker** screen (`/status-tracker/:driveId`, opened with **View details**): the drive, its status counts, and every student who applied to any of its job roles. Allowed roles: `ADMIN` and `PLACEMENT_OFFICER`.

| Parameter | Description |
|---|---|
| `search` | Case-insensitive text search across the student's name, registration number, email, department, and job role |
| `status` | An application status: `APPLIED`, `SHORTLISTED`, `INTERVIEW`, `SELECTED`, `REJECTED`, or `WITHDRAWN` |
| `departmentId` | A department `id`, or `NONE` for students without a department |
| `roleId` | One of the drive's job roles |
| `page`, `pageSize` | Paging. `pageSize` is 1–100, default `20`. |

Response:

```json
{
  "drive": {
    "id": "dde35f54-5c5c-4fe0-bc79-c7b138eba7bb",
    "code": "DRV-TCS-2026-DDE3",
    "company": { "id": "d579d734-fea7-4c6c-8ca3-ba7e800ee8bd", "name": "TCS" },
    "roles": [{ "id": "744cf271-ab92-451e-81a0-d3161e9b5db7", "jobRole": "Software Engineer" }],
    "roleLabel": "Software Engineer",
    "driveDate": "2026-09-05T00:00:00.000Z",
    "driveDateLabel": "05 Sep 2026",
    "driveTime": "09:00",
    "venue": "Seminar Hall",
    "status": "UPCOMING",
    "statusLabel": "Upcoming",
    "applicants": 6,
    "pendingApplications": 3,
    "lastUpdated": "2026-12-01T10:30:00.000Z"
  },
  "statusCounts": [
    { "value": "APPLIED", "label": "Applied", "count": 2 },
    { "value": "SHORTLISTED", "label": "Shortlisted", "count": 0 },
    { "value": "INTERVIEW", "label": "Interview", "count": 1 },
    { "value": "SELECTED", "label": "Selected", "count": 1 },
    { "value": "REJECTED", "label": "Rejected", "count": 1 },
    { "value": "WITHDRAWN", "label": "Withdrawn", "count": 0 }
  ],
  "filters": {
    "departments": [{ "value": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "label": "CSE" }],
    "roles": [{ "value": "744cf271-ab92-451e-81a0-d3161e9b5db7", "label": "Software Engineer" }]
  },
  "rejectionReasonSuggestions": ["Low coding score", "Did not clear technical round", "Did not clear aptitude test", "Poor communication", "Did not attend", "Active backlogs"],
  "data": [
    {
      "applicationId": "0f9a7c52-3b1e-4d6a-9c8f-2e4b6a1d3c70",
      "student": {
        "id": "ae4bce82-c44b-4681-890f-d9bad6349bcd",
        "name": "Rahul Kumar",
        "email": "rahul@college.edu",
        "registrationNumber": "22CS101",
        "department": { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "CSE" },
        "batch": 2026
      },
      "role": { "id": "744cf271-ab92-451e-81a0-d3161e9b5db7", "jobRole": "Software Engineer" },
      "status": "SELECTED",
      "statusLabel": "Selected",
      "currentRound": 2,
      "currentRoundLabel": "Round 2: Technical Interview",
      "rejectionReason": null,
      "appliedAt": "2026-08-28T10:00:00.000Z",
      "appliedOnLabel": "28 Aug 2026",
      "updatedAt": "2026-09-06T09:00:00.000Z"
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 6, "totalPages": 1 }
}
```

- `drive` has the same fields as a row of [List drives for status tracking](#list-drives-for-status-tracking), with every job role in `roles`.
- `statusCounts` counts every applicant of the drive by status, ignoring the filters. It feeds the count tiles, the status filter, and the status dropdowns.
- `filters` lists the departments of the drive's applicants (students without one are `NONE`, labelled `No department`) and the drive's job roles.
- Students are listed by the date they applied, earliest first. Withdrawn applications are included; filter them out with `status`.
- `currentRoundLabel` names the selection round the student has reached, or is `null`.
- `rejectionReason` is why a rejected student was rejected, or `null`; see [Rejection reason](#rejection-reason).
- `rejectionReasonSuggestions` holds 6 quick picks for the reason box: the reasons officers have used most, then common ones (`Did not clear technical round`, `Did not clear aptitude test`, `Low coding score`, `Poor communication`, `Did not attend`, `Active backlogs`).

A drive that does not exist returns `404`; an invalid parameter returns `400`.

### Update drive statuses

```http
PATCH /api/drives/status
```

Sets the status of one or more drives. It is used for the status dropdown in a row and for **Apply status** on selected drives. Allowed roles: `ADMIN` and `PLACEMENT_OFFICER`.

```json
{
  "driveIds": ["dde35f54-5c5c-4fe0-bc79-c7b138eba7bb", "31a1bd34-4b38-4871-a382-41664a83c674"],
  "status": "COMPLETED"
}
```

`driveIds` holds 1 to 100 drive ids; `status` is any drive status. All drives are updated together: if any id is not found, nothing changes and the response is `404` with the missing ids:

```json
{ "message": "Some campus drives were not found", "missingDriveIds": ["00000000-0000-4000-8000-000000000000"] }
```

Response `200`:

```json
{
  "message": "Updated 2 drives to Completed",
  "updated": 2,
  "drives": [
    { "id": "dde35f54-5c5c-4fe0-bc79-c7b138eba7bb", "status": "COMPLETED", "updatedAt": "2026-12-01T11:00:00.000Z", "statusLabel": "Completed" }
  ]
}
```

The drive status decides what students see: only `UPCOMING` and `ONGOING` drives are open for applications on the Jobs screen. An empty `driveIds` or an unknown `status` returns `400`. A single drive's status can also be changed with [Edit a campus drive](#edit-a-campus-drive).

### Edit a campus drive

```http
PATCH /api/drives/:id
```

This updates drive fields only. It does not replace the roles array.

When `driveDate` or `registrationEndDate` is sent, the resulting `registrationEndDate` must be on or before the resulting `driveDate` (an unsent date keeps its stored value); otherwise `400` with `registrationEndDate cannot be after driveDate`.

```json
{
  "venue": "Lumina Campus, Bengaluru",
  "status": "ONGOING"
}
```

### Delete a campus drive

```http
DELETE /api/drives/:id
```

This permanently deletes the drive and its associated roles and junction records.

### Add a role to an existing drive

```http
POST /api/drives/:id/roles
```

Use one role object from the create-drive payload.

### Edit a drive role

```http
PATCH /api/drives/:id/roles/:roleId
```

When using the flattened `GET /api/drives` response:

- `id` is the campus drive ID.
- `roles[0].id` is the role ID.

Use both values in the URL:

```http
PATCH /api/drives/{driveId}/roles/{roleId}
```

Send only the fields that need to change. The number and CTC rules are the same as when creating a drive.

`degrees` replaces the role's whole list and must contain at least one degree name.

```json
{
  "numberOfOpenings": 8,
  "skillIds": ["skill-uuid-1", "skill-uuid-3"]
}
```

The JD stays one of: typed text, a link, or an uploaded PDF. Sending both `jobDescription` and a `jdPdfUrl` returns 400. Sending `jobDescription` replaces any JD PDF (link or upload); sending a `jdPdfUrl` link clears the typed text; sending `"jdPdfUrl": null` removes the link. Each of these also deletes an uploaded JD PDF.

### Delete a drive role

```http
DELETE /api/drives/:id/roles/:roleId
```

Use the same drive ID and role ID from the list response:

```http
DELETE /api/drives/{driveId}/roles/{roleId}
```

This permanently deletes only the selected role and its department and skill links.

### Upload a role's JD PDF

```http
PUT /api/drives/:id/roles/:roleId/jd?fileName=TCS_Software_Engineer_JD.pdf
Content-Type: application/pdf

<the PDF file's bytes>
```

Admins and placement officers. Stores the JD PDF in the database, or replaces the role's earlier one. As with [resume upload](#upload-a-resume-file), the request body is the file itself, not JSON and not `multipart/form-data`:

```js
await fetch(`${API}/api/drives/${driveId}/roles/${roleId}/jd?fileName=${encodeURIComponent(file.name)}`, {
  method: 'PUT',
  headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/pdf' },
  body: file,
});
```

| Part | Required | Description |
|---|---|---|
| Body | Yes | The PDF, up to **5 MB** |
| `Content-Type` header | Yes | Must be `application/pdf` |
| `fileName` query | No | File name to show, up to 255 characters. Defaults to `job-description.pdf` |

A role has either a typed JD or a PDF, so this clears the role's `jobDescription`. The role's `jdPdfUrl` becomes the download path below. Returns `201` for a new JD PDF and `200` when it replaced one:

```json
{
  "roleId": "6a1f…",
  "jdPdfUrl": "/api/drives/09399f4c-…/roles/6a1f…/jd",
  "jobDescription": null,
  "jdFile": { "fileName": "TCS_Software_Engineer_JD.pdf", "fileSize": 248113, "updatedAt": "2026-12-18T10:30:00.000Z" }
}
```

| Status | When |
|---|---|
| `400` | The body is empty, or is not a PDF (the file must start with `%PDF-`) |
| `404` | The role does not belong to this drive |
| `413` | The file is larger than 5 MB |
| `415` | `Content-Type` is not `application/pdf` |

### Download a role's JD PDF

```http
GET /api/drives/:id/roles/:roleId/jd
GET /api/drives/:id/roles/:roleId/jd?download=true
```

Sends the uploaded PDF with `Content-Type: application/pdf`; `Content-Disposition` is `inline`, or `attachment` with `?download=true`. Not cached (`Cache-Control: private, no-store`). Needs the `Authorization` header, so fetch it and open the result, as for a [resume file](#download-a-resume-file).

Admins and placement officers can read any role's JD. A student can read it when the job is open to them (it would appear in their [Jobs](#jobs) list) or they have applied for it. A recruiter can read it when the role is on one of their company's posted (not `DRAFT`) drives. Otherwise, and when the role has no uploaded JD, it returns `404`.

### Delete a role's JD PDF

```http
DELETE /api/drives/:id/roles/:roleId/jd
```

Admins and placement officers. Deletes the uploaded PDF and clears the role's `jdPdfUrl`. Returns `200` with `{ "message": "JD deleted successfully", "roleId": "…", "jdPdfUrl": null, "jdFile": null }`, or `404` when the role has no uploaded JD.

### Campus drive enum values

Drive status:

```text
DRAFT, UPCOMING, ONGOING, COMPLETED, CANCELLED
```

Job type:

```text
FULL_TIME, PART_TIME, INTERNSHIP, CONTRACT, APPRENTICESHIP
```

Selection process:

```text
ONLINE_ASSESSMENT
APTITUDE_TEST
TECHNICAL_TEST
GROUP_DISCUSSION
TECHNICAL_INTERVIEW
HR_INTERVIEW
MANAGERIAL_INTERVIEW
CASE_STUDY
CODING_ROUND
OTHER
```

`jdPdfUrl` accepts a link to a PDF kept elsewhere; to store the PDF in Lumina, use [Upload a role's JD PDF](#upload-a-roles-jd-pdf) (up to 5 MB). `jobDescription` can have at most 200 words.

## Jobs

The Jobs APIs power the student **Jobs** screen. They return only the jobs a given student is eligible for, with a match score for each one.

A job is a role inside a campus drive. There is no separate jobs table: jobs come straight from the drive roles that placement officers create with the Campus Drive APIs, so any change to a drive or role shows up in the Jobs APIs immediately.

Allowed roles: `ADMIN`, `PLACEMENT_OFFICER`, and `STUDENT`. A `STUDENT` can only pass their own `studentId`; any other student returns `403`. `ADMIN` and `PLACEMENT_OFFICER` can pass any `studentId` to see what that student sees.

### How eligibility works

A job is returned for a student only when **all** of these are true:

| Check | Rule |
|---|---|
| Drive status | The drive is `UPCOMING` or `ONGOING`. `DRAFT`, `COMPLETED`, and `CANCELLED` drives are hidden. |
| Company | The drive's company is `ACTIVE`. |
| Apply by | The drive's `registrationEndDate` is today or later, or is not set. |
| CGPA | The student's `cgpa` is at least the role's `minimumCgpa`. |
| Backlogs | The student's `backlogs` is at most the role's `maximumBacklogs`. |
| Department | The student's `departmentId` is one of the role's `departments`. |
| Year | The student's `batch` (graduation year) is one of the role's `graduationYears`. |
| Skills | The student has at least one of the role's skills. |

Any criterion the role leaves empty (`null`, or an empty list) is open to every student. For example, a role with no `minimumCgpa` accepts any CGPA.

If the role sets a criterion but the student's matching profile field is empty, the student is **not** eligible. For example, a student with no `cgpa` does not see roles that set a `minimumCgpa`. The list response returns `missingProfileFields` so the app can prompt the student to complete their profile.

The student must also be `ACTIVE`. An inactive student returns `403`.

The role's `degrees` and `otherCriteria` are returned for display but are not used for filtering.

### Match score

`match.percentage` is the share of the role's skills that the student has, rounded to a whole number:

```text
percentage = round(matchedSkills / totalSkills * 100)
```

A role with no skills matches at `100`. Each skill in `skills` has `matched: true` when the student has that skill, so the app can show or highlight the matching skills.

`match.label`:

| Percentage | Label |
|---|---|
| 90–100 | `Excellent` |
| 80–89 | `Great` |
| 60–79 | `Good` |
| 0–59 | `Fair` |

### Get jobs for a student

```http
GET /api/jobs?studentId=student-record-uuid
```

`studentId` is required and is the student record `id`, not the user's `userUuid`. Get it from `GET /api/students/profile`.

Optional query parameters, matching the filters on the Jobs screen:

| Parameter | Description |
|---|---|
| `search` | Case-insensitive text search across company name, job role, location, and skill names |
| `companyId` | Only jobs from this company |
| `jobRole` | Job role contains this text, case-insensitive |
| `jobLocation` | Job location contains this text, case-insensitive |
| `jobType` | One of the job type values listed under Campus drive enum values |
| `sortBy` | `newest` (default, newest role first), `applyBy` (closest apply-by date first; jobs with no apply-by date last), or `match` (highest match first) |
| `page` | Page number. Default: `1` |
| `pageSize` | Jobs per page, from `1` to `100`. Default: `20` |

Example:

```http
GET /api/jobs?studentId=ae4bce82-c44b-4681-890f-d9bad6349bcd&jobType=FULL_TIME&sortBy=match&page=1&pageSize=20
```

Response:

```json
{
  "data": [
    {
      "id": "8c470353-cea6-4fd1-ad8b-6b2890c7e6fb",
      "jobRole": "Software Engineer",
      "jobLocation": "Bangalore",
      "jobType": "FULL_TIME",
      "ctcPackage": "7.5 LPA",
      "numberOfOpenings": 10,
      "company": {
        "id": "7e113ed7-cb4b-4e68-9bf4-75fcb092a9c1",
        "name": "Tata Consultancy Services",
        "website": "https://www.tcs.com",
        "location": "Mumbai"
      },
      "drive": {
        "id": "6c18b908-8e4a-4cd5-85d5-b9d926b4dc10",
        "driveDate": "2026-11-25T00:00:00.000Z",
        "driveTime": "10:00",
        "venue": "Main Auditorium",
        "status": "UPCOMING"
      },
      "applyBy": "2026-11-19T00:00:00.000Z",
      "daysLeft": 5,
      "skills": [
        { "id": "3a6e4280-c448-44d8-bad7-7bb5a0e61a7b", "skill": "Java", "category": "Programming", "domain": "Software", "matched": true },
        { "id": "58f31992-f381-4fd2-be41-6d8e0c16b109", "skill": "SQL", "category": "Database", "domain": "Software", "matched": true },
        { "id": "9b2d1c4e-7a3f-4e8b-a1c2-5d6e7f8a9b0c", "skill": "OOPs", "category": "Concepts", "domain": "Software", "matched": false }
      ],
      "match": {
        "percentage": 67,
        "label": "Good",
        "matchedSkills": 2,
        "totalSkills": 3
      },
      "eligibility": {
        "minimumCgpa": 7,
        "maximumBacklogs": 0,
        "graduationYears": [2026],
        "degrees": ["B.E", "B.Tech"]
      },
      "application": null,
      "createdAt": "2026-11-10T09:00:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "total": 1,
    "totalPages": 1
  },
  "filterOptions": {
    "companies": [
      { "id": "7e113ed7-cb4b-4e68-9bf4-75fcb092a9c1", "name": "Tata Consultancy Services" }
    ],
    "jobRoles": ["Software Engineer"],
    "jobLocations": ["Bangalore"],
    "jobTypes": ["FULL_TIME"]
  },
  "missingProfileFields": []
}
```

Response fields:

- `id` is the drive role `id`. Use it with `GET /api/jobs/:roleId` for the job details screen.
- `applyBy` is the drive's `registrationEndDate`, and `daysLeft` is the number of days from today until then (`0` on the last day). Both are `null` when the drive has no apply-by date.
- `application` is `null` when the student has not applied for this job. After they apply, it is `{ "id", "status", "appliedAt" }`, so the app can show **Applied** instead of the Apply button. See [Applications](#applications).
- `isNew` is `true` while the student has an unread "new job" notification for this job, that is, they were told about it and have not opened it or the Jobs screen since. The app shows a **NEW** tag. See [Notifications](#notifications).
- `filterOptions` lists the values for the **All Companies**, **All Roles**, **All Locations**, and **All Job Types** dropdowns. It is built from every job the student is eligible for, before `search` and the other filters are applied, so the dropdowns keep all their options while filters are selected.
- `missingProfileFields` lists the empty profile fields that hide jobs: any of `cgpa`, `backlogs`, `departmentId`, `batch`, and `skills`. It is an empty array when the profile is complete.

When no jobs match, `data` is an empty array and the response is still `200`.

A missing or invalid `studentId` or query value returns `400`, a student that does not exist returns `404`, and a `STUDENT` passing another student's `studentId`, or an inactive student, returns `403`.

### Get a job

```http
GET /api/jobs/:roleId?studentId=student-record-uuid
```

Returns one job with its full details, for the screen opened from a row's arrow. `studentId` is required. The same eligibility rules apply: if the student is not eligible for this job, or the job does not exist, the response is `404`.

**Opening a job clears its "new job" notification.** When a `STUDENT` calls this API, their unread `NEW_JOB` notification for this job is marked as read, even if the response is `404` (for example, registration has closed since). In the response, `isNew` is `true` when this call cleared it, so the app can refresh the notification count; otherwise it is `false`. Admins and placement officers calling it never clear a student's notification. See [Notifications](#notifications).

The response has every field from the list response, plus:

```json
{
  "jobDescription": null,
  "jdPdfUrl": "/api/drives/09399f4c-…/roles/6a1f…/jd",
  "jdFile": { "fileName": "TCS_Software_Engineer_JD.pdf", "fileSize": 248113, "updatedAt": "2026-12-18T10:30:00.000Z" },
  "selectionProcesses": ["ONLINE_ASSESSMENT", "TECHNICAL_INTERVIEW", "HR_INTERVIEW"],
  "selectionProcess": {
    "totalSteps": 3,
    "steps": [
      { "step": 1, "key": "ONLINE_ASSESSMENT", "title": "Online Test", "description": "Aptitude, Coding & Technical" },
      { "step": 2, "key": "TECHNICAL_INTERVIEW", "title": "Technical Interview", "description": "Core CS & Problem Solving" },
      { "step": 3, "key": "HR_INTERVIEW", "title": "HR Interview", "description": "Communication & Behavioral" }
    ],
    "note": "The selection process may vary slightly depending on the role and location."
  },
  "eligibility": {
    "minimumCgpa": 7,
    "maximumBacklogs": 0,
    "graduationYears": [2026],
    "degrees": ["B.E", "B.Tech"],
    "departments": [
      { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "Computer Science" }
    ],
    "otherCriteria": ["No active backlogs"]
  }
}
```

The JD is either `jobDescription` (typed text) or a PDF at `jdPdfUrl`. `jdFile` is set when the PDF was uploaded to Lumina; then `jdPdfUrl` is the [JD download API](#download-a-roles-jd-pdf), which needs the `Authorization` header. Otherwise `jdPdfUrl` is a link to a file kept elsewhere, or `null`.

#### Selection process

`selectionProcess` drives the **Selection Process** card. Its `steps` are the role's rounds in the order the placement officer entered them, numbered from `1`. Each step has:

- `key`: the selection process value, which the app can use to pick an icon.
- `title` and `description`: the text shown under the step.

`note` is the message shown at the bottom of the card. `selectionProcesses` still returns the raw values.

| `key` | `title` | `description` |
|---|---|---|
| `ONLINE_ASSESSMENT` | Online Test | Aptitude, Coding & Technical |
| `APTITUDE_TEST` | Aptitude Test | Quantitative, Logical & Verbal Reasoning |
| `TECHNICAL_TEST` | Technical Test | Core Subjects & Technical Concepts |
| `GROUP_DISCUSSION` | Group Discussion | Topics on Current Trends |
| `TECHNICAL_INTERVIEW` | Technical Interview | Core CS & Problem Solving |
| `HR_INTERVIEW` | HR Interview | Communication & Behavioral |
| `MANAGERIAL_INTERVIEW` | Managerial Interview | Managerial Round |
| `CASE_STUDY` | Case Study | Problem Analysis & Presentation |
| `CODING_ROUND` | Coding Round | Data Structures & Algorithms |
| `OTHER` | Other Round | Details shared by the placement team |

### Get a student's match and tips for a job

```http
GET /api/jobs/:roleId/match?studentId=student-record-uuid
```

The **Your Match** and **Tips Before Applying** cards on the student Job Details screen. Everything is worked out from the student's profile and the job's criteria at request time; nothing is stored, and no AI is used. Same access and eligibility rules as [Get a job](#get-a-job): `studentId` is required, a `STUDENT` can only pass their own, and a job the student cannot see returns `404`. Unlike Get a job, this API does not clear the "new job" notification.

Response:

```json
{
  "roleId": "role-uuid",
  "match": {
    "percentage": 33,
    "label": "Fair",
    "headline": "Fair match",
    "message": "Add 2 more skills to reach 100%.",
    "matchedSkills": 1,
    "totalSkills": 3,
    "missingSkills": [{ "id": "skill-uuid", "skill": "Problem Solving" }, { "id": "skill-uuid-2", "skill": "Communication" }],
    "checks": [
      { "key": "cgpa", "status": "met", "text": "Your CGPA (7.5) meets the minimum of 7.5" },
      { "key": "backlogs", "status": "met", "text": "You have 0 backlogs (up to 0 allowed)" },
      { "key": "department", "status": "met", "text": "Your department (Computer Science and Engineering) is eligible" },
      { "key": "batch", "status": "met", "text": "Your batch (2027) is eligible" },
      { "key": "degree", "status": "met", "text": "Your degree (MBA) is eligible" },
      { "key": "skills", "status": "met", "text": "You have 1 of 3 required skills" },
      { "key": "missingSkills", "status": "missing", "text": "Missing 2 skills: Problem Solving, Communication" }
    ],
    "improveAction": { "label": "Improve your match", "to": "/profile/edit?add=skills" }
  },
  "tips": [
    {
      "key": "missingSkills",
      "text": "Learn and add Problem Solving, Communication to raise your match from 33% to 100%.",
      "action": { "label": "Add skills", "to": "/profile/edit?add=skills" }
    },
    { "key": "round:APTITUDE_TEST", "text": "Practise quantitative, logical and verbal aptitude questions.", "action": null }
  ]
}
```

`match`:

| Field | Meaning |
|---|---|
| `percentage`, `label`, `matchedSkills`, `totalSkills` | Same as the job's `match` in the Jobs APIs |
| `headline` | `Excellent match!`, `Great match!`, `Good match`, or `Fair match`, from `label` |
| `message` | `You meet every requirement for this job.`, or how many skills are missing |
| `checks` | One line per criterion, in this order: `cgpa`, `backlogs`, `department`, `batch`, `degree` (only when the role lists degrees), `skills`, and `missingSkills` (only when skills are missing). A criterion the role leaves empty says so, for example `Open to all departments`. |
| `checks[].status` | `met`; `missing` (worth fixing: missing skills, or a degree the role does not list); or `info` (the student has not set their degree) |
| `improveAction` | A link to add skills when any are missing, otherwise `null` |

Degree is shown but, as on the Jobs screen, it does not hide the job: a degree the role does not list is a `missing` check, not a `404`.

`tips`, in this order, at most 6. A tip with an `action` links to the place in the app to fix it.

| `key` | Included when |
|---|---|
| `applied` | The student has applied: when they applied, and to prepare for the rounds |
| `deadline` | They have not applied and registration closes within 7 days |
| `missingSkills` | The job lists skills the student does not have |
| `resume`, `projects`, `internships` | The student has no resume, no projects, or no internships |
| `round:<SELECTION_PROCESS>` | Preparation for the job's first two selection rounds that have a tip (all except `OTHER`). `TECHNICAL_INTERVIEW` names the job's skills. |

`tips` can be empty; the app then shows "You're all set".

### Get a student's AI insights for a job

```http
GET /api/jobs/:roleId/insights?studentId=student-record-uuid&refresh=true
```

**Lumina's AI Placement Insights** on the student Job Details screen: the student's current strengths, weaknesses and things to improve for one job, and its **Tips before applying**. The app shows it when the student's match is below 100%. Same access and eligibility rules as [Get a job](#get-a-job): `studentId` is required, a `STUDENT` can only pass their own, and a job the student cannot see returns `404`.

How it is built:

1. The facts are read from the database: the student's CGPA, backlogs, department, degree, skills, projects (with their technologies), internships and resume, and the job's skills, CGPA cut-off, backlog limit, degrees, selection rounds and job description (first 700 characters). No name or contact details are used.
2. Standard strengths, weaknesses and improvements are worked out from those facts (`source: "rules"`).
3. The local AI model (Ollama, `OLLAMA_MODEL`, default `qwen2.5:3b`) rewrites them, and the tips from [Get a student's match and tips for a job](#get-a-students-match-and-tips-for-a-job), as personal advice: first the insights, then the tips, in two requests one after the other (one request for both is too long for a small model on a laptop CPU), in the background, through the same queue as the dashboard insights, ahead of them. A reply is rejected, and the standard wording kept, when a list is empty or has more than 3 items, an item is shorter than 5 or longer than 34 words, or it states a number that is not in the facts. An item with several sentences is split into one item per sentence. Tips are checked on their own: every tip must come back once under its own `key`, as one sentence of 5 to 32 words with no number that is not in the facts; otherwise the tips keep their standard wording and the rest of the reply is still used. A tip's `action` (its link) never comes from the model. The answer is cached for 6 hours, and written again at once when the student's profile or the job changes.

| Query | Meaning |
|---|---|
| `studentId` | Required. The student's record id |
| `refresh` | Optional. `true` asks the model to write the insights again, and retries it at once if it was out of service |

Response:

```json
{
  "roleId": "role-uuid",
  "generatedAt": "2026-12-19T09:30:00.000Z",
  "ai": { "status": "ready", "model": "qwen2.5:3b", "error": null, "retryAt": null },
  "source": "ai",
  "summary": "You have a solid academic base for this role, but AWS and Linux are the skills to add first.",
  "strengths": ["Your CGPA is above the cut-off for this role.", "You already have Python, which this role asks for."],
  "weaknesses": ["AWS and Linux are not on your profile yet.", "You have no projects to show your skills."],
  "improvements": ["Learn the basics of AWS and build a small project with it.", "Practise timed online tests for the online assessment."],
  "tipsSource": "ai",
  "tips": [
    {
      "key": "missingSkills",
      "text": "Learn AWS and Linux and add them to your profile to lift your match from 33% to 100%.",
      "action": { "label": "Add skills", "to": "/profile/edit?add=skills" }
    },
    { "key": "resume", "text": "Upload your resume first, since Skyline Cloud Solutions sees it as soon as you apply.", "action": { "label": "Upload resume", "to": "/profile/edit" } }
  ],
  "signals": {
    "matchPercentage": 33,
    "matchLabel": "Fair",
    "matchedSkills": 1,
    "totalSkills": 3,
    "missingSkills": ["AWS", "Linux"],
    "projects": 0,
    "relevantProjects": 0,
    "internships": 0
  }
}
```

| Field | Meaning |
|---|---|
| `ai.status` | For both requests together. `ready`: everything is written by the model. `generating`: some of it is being written; fetch again in a few seconds. The insights usually arrive first (`source: "ai"`) while the tips are still `rules`. `offline`: the model is out of service until `retryAt` (nothing is sent to it until then). `failed`: its reply was rejected. In every case but `ready`, the standard wording is returned. |
| `source` | `ai` when `summary` and the lists are from the model, otherwise `rules` |
| `summary` | One sentence on where the student stands for this job |
| `strengths`, `weaknesses`, `improvements` | Up to 3 items each. `weaknesses` can be empty when nothing holds the student back. `improvements` are in order of importance. |
| `tips` | The same tips, in the same order and with the same `key` and `action`, as `tips` in [Get a student's match and tips for a job](#get-a-students-match-and-tips-for-a-job); only `text` is reworded. Can be empty. |
| `tipsSource` | `ai` when the tips' `text` is from the model, otherwise `rules` |
| `signals` | Facts from the database, never from the model: the job's match (same as the Jobs APIs), the job's skills the student lacks, the student's projects and internships, and how many projects list one of the job's skills (`relevantProjects`) |

## Applications

The Applications APIs let a student apply for a job from the Jobs screen and list their applications on the **Applications** screen.

Each application links one student to one job (a drive role). A student can apply for a job only once.

Allowed roles: `ADMIN`, `PLACEMENT_OFFICER`, and `STUDENT`. A `STUDENT` can only pass their own `studentId`; any other student returns `403`. `ADMIN` and `PLACEMENT_OFFICER` can pass any `studentId`, including to apply on a student's behalf.

Application status values:

```text
APPLIED, SHORTLISTED, INTERVIEW, REJECTED, SELECTED, WITHDRAWN
```

`INTERVIEW` means the student is in the interview stage, and `SELECTED` means they received an offer. A new application always starts as `APPLIED`. Admins and placement officers change it with [Update an application](#update-an-application), which also sets `currentRound`, the selection round the student has reached.

If a placement officer deletes a drive or a drive role, the applications for it are deleted too.

### Apply for a job

```http
POST /api/applications
```

Request:

```json
{
  "studentId": "ae4bce82-c44b-4681-890f-d9bad6349bcd",
  "roleId": "8c470353-cea6-4fd1-ad8b-6b2890c7e6fb"
}
```

`studentId` is the student record `id`. `roleId` is the job `id` from `GET /api/jobs`.

A student can only apply for a job they are eligible for, using the same rules as the Jobs screen (see [How eligibility works](#how-eligibility-works)). This also means applications close once the drive's `registrationEndDate` has passed, or when the drive is no longer `UPCOMING` or `ONGOING`.

Response `201`:

```json
{
  "id": "0f9a7c52-3b1e-4d6a-9c8f-2e4b6a1d3c70",
  "status": "APPLIED",
  "currentRound": null,
  "appliedAt": "2026-11-14T10:30:00.000Z",
  "updatedAt": "2026-11-14T10:30:00.000Z",
  "job": {
    "id": "8c470353-cea6-4fd1-ad8b-6b2890c7e6fb",
    "jobRole": "Software Engineer",
    "jobLocation": "Bangalore",
    "jobType": "FULL_TIME",
    "ctcPackage": "7.5 LPA",
    "company": { "id": "7e113ed7-cb4b-4e68-9bf4-75fcb092a9c1", "name": "Tata Consultancy Services" },
    "applyBy": "2026-11-19T00:00:00.000Z",
    "daysLeft": 5,
    "match": { "percentage": 67, "label": "Good", "matchedSkills": 2, "totalSkills": 3 }
  }
}
```

`job` has the same fields as a job in the `GET /api/jobs` response, except `application`. The example above is shortened.

Errors:

| Status | When |
|---|---|
| `400` | `studentId` or `roleId` is missing or not a valid UUID, or the student is not eligible for the job or applications for it are closed |
| `403` | A `STUDENT` passes another student's `studentId`, or the student is inactive |
| `404` | The student or the job does not exist |
| `409` | The student has already applied for this job |

### Update an application

```http
PATCH /api/applications/:id
```

Moves an application along the selection process. Allowed roles: `ADMIN` and `PLACEMENT_OFFICER`; a `STUDENT` gets `403`. `:id` is the application `id`.

Send `status`, `currentRound`, `rejectionReason`, or a combination:

```json
{
  "status": "INTERVIEW",
  "currentRound": 2
}
```

| Field | Description |
|---|---|
| `status` | One of the application status values above |
| `currentRound` | The selection round the student has reached, numbered from `1` in the order of the role's `selectionProcesses`. `null` clears it. Must not be more than the role's number of rounds. |
| `rejectionReason` | Optional. Why the student was rejected; see [Rejection reason](#rejection-reason). |

Response `200`:

```json
{
  "id": "0f9a7c52-3b1e-4d6a-9c8f-2e4b6a1d3c70",
  "status": "INTERVIEW",
  "currentRound": 2,
  "rejectionReason": null,
  "appliedAt": "2026-12-01T10:30:00.000Z",
  "updatedAt": "2026-12-05T09:00:00.000Z",
  "studentId": "ae4bce82-c44b-4681-890f-d9bad6349bcd",
  "driveRoleId": "744cf271-ab92-451e-81a0-d3161e9b5db7"
}
```

Setting `status` to `SELECTED` marks an offer, which counts the student as placed on the Students and Dashboard screens.


#### Rejection reason

`rejectionReason` is an optional note on why a student was rejected, up to 500 characters. Admins and placement officers can send it with both update APIs:

- With `status: "REJECTED"`, it is saved with the rejection. Without it, an existing reason is kept.
- With no `status`, it changes the reason of applications that are already `REJECTED`. An empty value or `null` removes the reason.
- Moving an application to any other status removes its reason. Sending a reason together with another status returns `400`, as does sending a reason alone for an application that is not rejected.

The reason is returned as `rejectionReason` on applications: the Drive Status Tracker, Drive Details students, and a student's own applications. Reports use it for **Main Reasons**.

An empty body, an unknown `status`, a `currentRound` below 1, or a `currentRound` beyond the role's rounds returns `400`. A missing application returns `404`.

### Withdraw an application

```http
PATCH /api/applications/:id/withdraw
```

A student withdraws one of their own applications. Allowed role: `STUDENT`; others get `403`. No body. `:id` is the application `id`, as in `application.id` on a job.

Only an application that is still `APPLIED`, `SHORTLISTED` or `INTERVIEW` can be withdrawn. Its status becomes `WITHDRAWN` and its round is cleared. Withdrawing is final: the student cannot apply to the same job again (applying returns `409`). The student gets an **Application withdrawn** notification, as for any status change.

Response `200`:

```json
{
  "id": "0f9a7c52-3b1e-4d6a-9c8f-2e4b6a1d3c70",
  "status": "WITHDRAWN",
  "appliedAt": "2026-12-01T10:30:00.000Z",
  "updatedAt": "2026-12-05T09:00:00.000Z",
  "driveRoleId": "744cf271-ab92-451e-81a0-d3161e9b5db7"
}
```

| Status | When |
|---|---|
| `400` | `:id` is not a UUID |
| `403` | The caller is not a student, or the student is inactive |
| `404` | No such application, or it belongs to another student |
| `409` | Already withdrawn, or already `SELECTED` or `REJECTED` |

### Update several applications

```http
PATCH /api/applications/status
```

Sets the status, the selection round, or both, of several applications at once: the **Update Status** dropdown and **Apply status** for selected students on the Drive Status Tracker. Allowed roles: `ADMIN` and `PLACEMENT_OFFICER`; a `STUDENT` gets `403`.

```json
{
  "applicationIds": ["0f9a7c52-3b1e-4d6a-9c8f-2e4b6a1d3c70", "8b2d4e61-1c3a-4f5b-9e7d-2a6c8f0b3d14"],
  "status": "SHORTLISTED"
}
```

| Field | Description |
|---|---|
| `applicationIds` | 1 to 500 application ids |
| `status` | Optional. One of the application status values. |
| `currentRound` | Optional. The selection round, numbered from `1`, or `null` to clear it. It must exist in every selected application's job role. |
| `rejectionReason` | Optional. Why the students were rejected, saved on every selected application; see [Rejection reason](#rejection-reason). |

Send `status`, `currentRound`, `rejectionReason`, or a combination. All applications are updated together, or none:

- If an id is not found, the response is `404` with `missingApplicationIds`.
- If `currentRound` is higher than a selected role's number of rounds, the response is `400`, naming the job roles, with `invalidApplicationIds`.

Response `200`:

```json
{
  "message": "Updated 2 applications",
  "updated": 2,
  "applications": [
    { "id": "0f9a7c52-3b1e-4d6a-9c8f-2e4b6a1d3c70", "status": "SHORTLISTED", "currentRound": null, "rejectionReason": null, "updatedAt": "2026-12-01T11:00:00.000Z" }
  ]
}
```

Setting `SELECTED` marks an offer, which counts the student as placed on the Students, Dashboard, and Reports screens. To update one application, [Update an application](#update-an-application) also works.

### Get a student's applications

```http
GET /api/applications?studentId=student-record-uuid
```

`studentId` is required. Applications are returned newest first, by `appliedAt`.

This API serves both the student's own **My Applications** screen and the admin / placement officer **Application Details** screen for one student (opened from the Students list at `/students/:studentId/applications`). The officer screen uses `student` for its header.

Optional query parameters, which drive the status tabs and the search box:

| Parameter | Description |
|---|---|
| `status` | Only applications with this status: `APPLIED`, `SHORTLISTED`, `INTERVIEW`, `REJECTED`, `SELECTED`, or `WITHDRAWN` |
| `search` | Case-insensitive text search across company name, job role, and location |
| `page` | Page number. Default: `1` |
| `pageSize` | Applications per page, from `1` to `100`. Default: `20` |

Response:

```json
{
  "student": {
    "id": "ae4bce82-c44b-4681-890f-d9bad6349bcd",
    "name": "Arjun Mehta",
    "email": "arjun@example.com",
    "registrationNumber": "CSE2026-014",
    "department": { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "Computer Science & Engineering" },
    "degree": { "id": "bcf642e1-911e-448a-a617-31494d3f8552", "degreeName": "B.E. Computer Science" },
    "batch": 2026,
    "semester": 8
  },
  "data": [
    {
      "id": "0f9a7c52-3b1e-4d6a-9c8f-2e4b6a1d3c70",
      "status": "APPLIED",
      "currentRound": null,
      "appliedAt": "2026-11-14T10:30:00.000Z",
      "updatedAt": "2026-11-14T10:30:00.000Z",
      "job": {
        "id": "8c470353-cea6-4fd1-ad8b-6b2890c7e6fb",
        "jobRole": "Software Engineer",
        "company": { "id": "7e113ed7-cb4b-4e68-9bf4-75fcb092a9c1", "name": "Tata Consultancy Services" },
        "match": { "percentage": 67, "label": "Good", "matchedSkills": 2, "totalSkills": 3 },
        "selectionProcesses": ["ONLINE_ASSESSMENT", "TECHNICAL_INTERVIEW", "HR_INTERVIEW"]
      },
      "companyReview": null
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "total": 1,
    "totalPages": 1
  },
  "statusCounts": {
    "ALL": 1,
    "APPLIED": 1,
    "SHORTLISTED": 0,
    "INTERVIEW": 0,
    "REJECTED": 0,
    "SELECTED": 0,
    "WITHDRAWN": 0
  }
}
```

- `student` is the student whose applications are listed. `name`, `department`, `degree`, `batch`, and `semester` are `null` when not set.
- `job` has the same fields as in the Apply response, including `job.drive.id` for opening the campus drive. The example above is shortened.
- `job.selectionProcesses` are the job's rounds, in order: the rounds a review can name as the toughest.
- `companyReview` is the student's review of the job's company (`id`, `driveRoleId`, `rating`, `comment`, `toughestRound`, `difficulty`, `advice`, `anonymous`, `updatedAt`), or `null` when they have not reviewed it. The Applications screen shows **Add review** or **Edit review** from it. One review covers the company, so every application to the same company shows the same review.
- An application stays in this list even if the student no longer meets the job's criteria, or the drive is completed or cancelled. `job.match` uses the student's current skills.
- `statusCounts` counts all of the student's applications by status, ignoring `status`, `search`, and paging, so it can drive status tabs or summary cards.

When the student has no applications, `data` is an empty array and the response is still `200`.

A missing or invalid `studentId` or query value returns `400`, a student that does not exist returns `404`, and a `STUDENT` passing another student's `studentId`, or an inactive student, returns `403`.

## Student Dashboard

One API returns everything on the student **Dashboard** screen, as one object per card:

| Object | Card |
|---|---|
| `placementOverview` | Placement Overview: profile completion, placement readiness, and application activity |
| `upcomingDrives` | Upcoming & Ongoing Drives |
| `recommendedJobs` | Recommended For You |
| `skillsInDemand` | Skills Companies Are Looking For |

### Get the student dashboard

```http
GET /api/students/dashboard?studentId=student-record-uuid
```

Allowed roles: `ADMIN`, `PLACEMENT_OFFICER`, and `STUDENT`. A `STUDENT` can only pass their own `studentId`; any other student returns `403`. `ADMIN` and `PLACEMENT_OFFICER` can pass any `studentId`.

`studentId` is required and is the student record `id`. Get it from `GET /api/students/profile`.

Optional query parameters set how many items each list card returns:

| Parameter | Card | Default | Allowed |
|---|---|---|---|
| `driveLimit` | Upcoming & Ongoing Drives | `3` | `1`–`20` |
| `recommendedLimit` | Recommended For You | `3` | `1`–`20` |
| `skillLimit` | Skills Companies Are Looking For | `6` | `1`–`20` |

Each card's **View All** link should open the full screen: the Jobs screen (`GET /api/jobs`) for drives and recommendations, and the Applications screen (`GET /api/applications`) for application activity.

Response:

```json
{
  "placementOverview": {
    "profileCompletion": {
      "percentage": 70,
      "checklist": [
        { "key": "personalDetails", "label": "Personal Details", "done": true },
        { "key": "internships", "label": "Internship Details", "done": true },
        { "key": "cgpa", "label": "CGPA", "done": true },
        { "key": "resume", "label": "Resume", "done": false },
        { "key": "skills", "label": "Skills", "done": true },
        { "key": "projects", "label": "Projects", "done": true }
      ],
      "sections": [
        { "key": "personalDetails", "weight": 20, "earned": 20 },
        { "key": "academicPerformance", "weight": 20, "earned": 20 },
        { "key": "resume", "weight": 30, "earned": 0 },
        { "key": "placementProfile", "weight": 30, "earned": 30 }
      ],
      "missingFields": ["resume"]
    },
    "placementReadiness": {
      "percentage": 75,
      "checklist": [
        { "key": "cgpa", "label": "CGPA", "weight": 25, "done": true },
        { "key": "resume", "label": "Upload your resume", "weight": 25, "done": false },
        { "key": "skills", "label": "Skills", "weight": 20, "done": true },
        { "key": "projects", "label": "Projects", "weight": 15, "done": true },
        { "key": "internships", "label": "Internships", "weight": 15, "done": true }
      ]
    },
    "applicationActivity": {
      "total": 12,
      "applied": 12,
      "shortlisted": 6,
      "interviews": 4,
      "offers": 1,
      "rejected": 3,
      "withdrawn": 0
    }
  },
  "upcomingDrives": {
    "counts": {
      "ongoing": 1,
      "upcoming": 2
    },
    "totalJobs": 3,
    "items": [
      {
        "jobId": "8c470353-cea6-4fd1-ad8b-6b2890c7e6fb",
        "driveId": "6c18b908-8e4a-4cd5-85d5-b9d926b4dc10",
        "company": { "id": "7e113ed7-cb4b-4e68-9bf4-75fcb092a9c1", "name": "TCS" },
        "jobRole": "Software Engineer",
        "ctcPackage": "7.5 LPA",
        "driveDate": "2026-09-05T00:00:00.000Z",
        "driveTime": "10:00",
        "driveStatus": "ONGOING",
        "applyBy": "2026-09-03T00:00:00.000Z",
        "daysLeft": -2,
        "application": {
          "id": "0f9a7c52-3b1e-4d6a-9c8f-2e4b6a1d3c70",
          "status": "APPLIED",
          "appliedAt": "2026-09-01T10:30:00.000Z"
        }
      },
      {
        "jobId": "2b7e4f19-8c3d-4a6b-9e1f-5d7c8a2b4e60",
        "driveId": "9d2c4e81-5a7b-4f3c-8e6d-1b9a7c5e3f20",
        "company": { "id": "4c8e2a61-7b3d-4f9e-a5c1-8d2b6e4f7a90", "name": "Zoho" },
        "jobRole": "Developer",
        "ctcPackage": "8.0 LPA",
        "driveDate": "2026-09-12T00:00:00.000Z",
        "driveTime": "09:30",
        "driveStatus": "UPCOMING",
        "applyBy": "2026-09-10T00:00:00.000Z",
        "daysLeft": 5,
        "application": null
      }
    ]
  },
  "recommendedJobs": {
    "total": 5,
    "items": [
      {
        "jobId": "2b7e4f19-8c3d-4a6b-9e1f-5d7c8a2b4e60",
        "driveId": "9d2c4e81-5a7b-4f3c-8e6d-1b9a7c5e3f20",
        "company": { "id": "4c8e2a61-7b3d-4f9e-a5c1-8d2b6e4f7a90", "name": "Zoho" },
        "jobRole": "Developer",
        "ctcPackage": "8.0 LPA",
        "match": { "percentage": 81, "label": "Great", "matchedSkills": 4, "totalSkills": 5 },
        "departments": [
          { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "CSE" },
          { "id": "5a1d3f72-9c4e-4b8a-b6d2-7e3f1c9a5b80", "name": "IT" }
        ],
        "graduationYears": [2026],
        "applyBy": "2026-09-10T00:00:00.000Z",
        "daysLeft": 5
      }
    ]
  },
  "skillsInDemand": {
    "totalCompanies": 30,
    "totalSkills": 42,
    "items": [
      { "skillId": "3a6e4280-c448-44d8-bad7-7bb5a0e61a7b", "skill": "React.js", "companyCount": 24, "studentHasSkill": true },
      { "skillId": "58f31992-f381-4fd2-be41-6d8e0c16b109", "skill": "Python", "companyCount": 21, "studentHasSkill": false }
    ]
  }
}
```

#### `placementOverview.profileCompletion`

Profile Completion and Placement Readiness use the same formulas as the student **My Profile** screen, so the dashboard and the profile screen always show the same percentages.

The resume counts as done when the student has a resume (see [Resume](#resume)). A student who fills in every section reaches 100%.

`percentage` is the sum of these sections, rounded to a whole number:

| Section (`sections[].key`) | Weight | Earned when |
|---|---|---|
| `personalDetails` | 20 | 5 points for each of name, phone, date of birth, and location. The name always counts, because the app falls back to a name built from the account email. |
| `academicPerformance` | 20 | `cgpa` is set |
| `resume` | 30 | The student has a resume |
| `placementProfile` | 30 | 10 points each for at least one skill, one project, and one internship |

- `sections` gives the `weight` and `earned` points of each section, rounded to 2 decimal places.
- `checklist` holds the six items of the **Profile checklist**, in the same order and with the same labels as the profile screen. `done` is `false` for items to show with a warning icon.
- `missingFields` lists what is still missing, using these keys: `name`, `phone`, `dateOfBirth`, `location`, `cgpa`, `resume`, `skills`, `projects`, and `internships`. Use it for the **Complete profile** link.

#### `placementOverview.placementReadiness`

`percentage` is the sum of the weights of the items that are done:

| Item (`checklist[].key`) | Weight | Done when |
|---|---|---|
| `cgpa` | 25 | `cgpa` is set |
| `resume` | 25 | The student has a resume |
| `skills` | 20 | The student has at least one skill |
| `projects` | 15 | The student has at least one project |
| `internships` | 15 | The student has at least one internship |

`checklist` holds these five items for the **Readiness checklist**, in the same order and with the same labels as the profile screen. An item that is not done has an action label instead, such as **Upload your resume**, **Add your CGPA**, **Add your skills**, **Add a project**, or **Add internship details**.

#### `placementOverview.applicationActivity`

Counts of the student's applications. `total` and `applied` are both the number of applications the student has made (every status); the other counts are by current status:

| Field | Application status |
|---|---|
| `shortlisted` | `SHORTLISTED` |
| `interviews` | `INTERVIEW` |
| `offers` | `SELECTED` |
| `rejected` | `REJECTED` |
| `withdrawn` | `WITHDRAWN` |

#### `upcomingDrives`

Jobs in `UPCOMING` and `ONGOING` drives, with the soonest `driveDate` first. A job is included when the student is eligible for it (see [How eligibility works](#how-eligibility-works)), or when the student has already applied for it. An applied job stays here even after its apply-by date has passed, so `daysLeft` can be negative for those jobs.

- `counts.ongoing` and `counts.upcoming` count distinct drives, for the **1 Ongoing** and **2 Upcoming** badges.
- `totalJobs` is the number of jobs before `driveLimit` is applied.
- `application` is `null` when the student has not applied, so the app shows **Apply Now**. Otherwise it holds the application, so the app shows **Applied**. Apply Now should call `POST /api/applications` with the `jobId` as `roleId`.

#### `recommendedJobs`

Jobs the student is eligible for and has **not** applied for yet, sorted by highest `match.percentage`, then closest apply-by date. `total` is the number before `recommendedLimit` is applied.

`departments` and `graduationYears` are the role's criteria, shown as **CSE, IT** and **2026 Batch** on the card. **View Drive** can open `GET /api/jobs/:roleId?studentId=...` with the `jobId`.

#### `skillsInDemand`

For each skill, `companyCount` is the number of distinct companies with an `UPCOMING` or `ONGOING` drive that asks for that skill. Skills are sorted by `companyCount`, highest first.

- `totalCompanies` is the number of companies with open drives. Use it, or the first item's `companyCount`, as 100% when drawing the bars.
- `studentHasSkill` is `true` when the student already has the skill.

A missing or invalid `studentId` or limit returns `400`, a student that does not exist returns `404`, and a `STUDENT` passing another student's `studentId`, or an inactive student, returns `403`.

### Get the student's AI insights

```http
GET /api/students/dashboard/insights?studentId=student-record-uuid
GET /api/students/dashboard/insights?studentId=student-record-uuid&refresh=true
```

The **Lumina's AI Insights** card on the student dashboard. Allowed roles: `ADMIN`, `PLACEMENT_OFFICER`, and `STUDENT`. A `STUDENT` can only pass their own `studentId`; any other student returns `403`. An inactive student returns `403`.

#### How it works

1. **Facts come from the database.** Every count, skill, job and company is worked out from the student's profile, their applications, and the active jobs (`utils/studentInsightRules.js`). The rules are the same as the Jobs screen:
   - An **active job** is a role in an `UPCOMING` or `ONGOING` drive of an active company whose apply-by date is today or later, or not set.
   - The student is **eligible** for it when they meet its minimum CGPA, maximum backlogs, departments, and graduation years, and have at least one of its skills.
2. **The local AI model rewrites the points as personal advice:** `nextBestAction.detail` and the points in `sections`. It is asked in four short requests, so the card fills in step by step.
   - The model is sent the points and the student's skills, never their name or contact details.
   - Each sentence is checked against its own point. It is dropped when it states another number, leaves out a skill, job, company or project the point names, mentions one the point does not, turns a fact around, calls a skill required when the job only looks for it, or is too short or too long.
   - In `strengths`, `negatives`, `risks` and `expectations` the model may only rearrange a fact: a sentence that brings in any other idea is dropped. The order of the selection rounds and the advice about backlogs are never reworded.
   - A dropped point keeps its standard sentence (`source: "rules"`).
3. **The model runs in the background.** The API answers at once with the standard sentences. Fetch again every few seconds while `ai.status` is `generating`. Each answer is cached until the student's facts change, or for at most 6 hours.

When the model is out of service the response is still complete: the same points, with the standard sentences. `refresh=true` asks the model to write again, and tries it at once if it was out of service. The model settings are the same as for [Get Lumina Insights](#get-lumina-insights).

#### Response

```json
{
  "generatedAt": "2026-12-20T12:00:00.000Z",
  "ai": { "status": "ready", "model": "qwen2.5:3b", "error": null, "retryAt": null },
  "eligibility": {
    "eligible": 3,
    "total": 10,
    "notApplied": 3,
    "message": "You are currently eligible for ",
    "highlight": "3 of 10 active jobs."
  },
  "skillImprovement": {
    "kind": "unlock",
    "skill": { "id": "6f8c…", "name": "Java" },
    "jobs": 1,
    "inProject": true,
    "message": "You used Java in your project “Campus Portal”. Add it to your profile skills to become eligible for ",
    "highlight": "Software Developer at MedAxis Health Tech."
  },
  "missingSkills": {
    "skills": [
      {
        "id": "1a2b…",
        "name": "SQL",
        "jobs": 2,
        "roles": [
          { "jobRole": "Software Developer", "company": "MedAxis Health Tech" },
          { "jobRole": "Data Analyst Intern", "company": "Ironbridge Infrastructure" }
        ],
        "inProject": false
      }
    ],
    "jobs": 2,
    "relevantJobs": 7,
    "message": "The 7 active jobs for your department and batch ask for 1 skill you haven't added.",
    "highlight": ""
  },
  "nextBestAction": {
    "type": "APPLY_CLOSING_SOON",
    "action": "Apply to MedAxis Health Tech · Support Engineer",
    "outcome": "applications close in 5 days.",
    "target": { "type": "job", "jobId": "9c0d…" },
    "detail": "You meet all its criteria, so review the role and apply before the deadline.",
    "source": "rules"
  },
  "sections": {
    "strengths": [{ "key": "cgpa", "text": "With a CGPA of 7.5, you clear the cut-off of 6 of the 7 active jobs for your department and batch.", "source": "ai" }],
    "negatives": [],
    "risks": [],
    "improvements": [],
    "todo": [],
    "expectations": []
  }
}
```

| Field | Meaning |
|---|---|
| `ai.status` | `ready` (the model has answered), `generating` (fetch again shortly), `offline` (the model is out of service until `ai.retryAt`), or `failed` (a reply was rejected) |
| `message`, `highlight` | On `eligibility`, `skillImprovement` and `missingSkills`: show `message` followed by `highlight` in bold. `highlight` can be empty. |
| `eligibility` | Active jobs the student is eligible for (`eligible`), all active jobs (`total`), and eligible jobs not applied for yet (`notApplied`) |
| `skillImprovement.kind` | `unlock`: the skill that would make the student eligible for the most active jobs. These are jobs they miss only because they have none of the listed skills. `match`: no skill unlocks a job, so this is the skill that raises their match on the most jobs they are eligible for. `none`: nothing to suggest (`skill` is `null`). A skill the student already used in a project comes first (`inProject: true`). |
| `missingSkills.skills` | **Every** skill that active jobs for the student's department and graduation year ask for and the student does not have, most asked for first. `jobs` is how many of those jobs ask for it and `roles` lists them. |
| `missingSkills.relevantJobs` | Active jobs for the student's department and graduation year |
| `nextBestAction` | `action` → `outcome`, then `detail`. `target` says where the button goes: `job` (with `jobId`), `jobs`, or `profile`. |
| `source` | `ai` when written by the model, `rules` for the standard wording |

`sections`. Each has at most 3 points, and can be empty:

| Section | Points come from |
|---|---|
| `strengths` | Offers and shortlists, CGPA cut-offs cleared, skills jobs ask for, projects, no backlogs, internships, resume |
| `negatives` | Empty profile fields, jobs blocked by skills, backlogs or CGPA, project skills not on the profile, and no resume, projects or internship |
| `risks` | A drive or an apply-by date within 7 days, more applicants than openings, a thin skill match, the toughest round, no active applications, a CGPA just above a cut-off, rejections |
| `improvements` | The skills most asked for, backlogs, the skills that raise the best match, projects, internships |
| `todo` | The next job to apply for, project skills to add, resume, profile fields, practice for the next selection rounds |
| `expectations` | For one job: its selection rounds, the average CGPA of students the company selected, and its criteria. Also the skills active jobs ask for most. |

The one job is the application that is furthest along. Without one, it is the eligible job that closes first, else the job the student is closest to being eligible for. Averages and percentages about other students are shown only when they cover at least 3 students or reviews.

`nextBestAction.type`. The first rule that applies is used:

| `type` | When |
|---|---|
| `APPLY_CLOSING_SOON` | An eligible job not applied for closes within 7 days (the soonest one) |
| `COMPLETE_PROFILE` | CGPA, backlogs, department, batch or skills are empty and that hides jobs. If it hides none, this comes after `UPLOAD_RESUME`. |
| `UPLOAD_RESUME` | No resume |
| `ADD_PROJECT_SKILL` | A skill from one of their projects, not on their profile, would unlock jobs |
| `APPLY_ELIGIBLE` | Eligible jobs not applied for |
| `LEARN_SKILL` | A skill would unlock jobs |
| `ADD_PROJECT`, `ADD_INTERNSHIP` | No project, or no internship |
| `PREPARE` | Anything else |

## Admin Dashboard

### Get the admin dashboard

```http
GET /api/admin/dashboard
```

Returns the stat cards and the **Placement Trend** chart on the **Dashboard** screen for admins and placement officers. Allowed roles: `ADMIN` and `PLACEMENT_OFFICER`.

Every piece of text on these parts of the screen comes from this API: card titles, values, and descriptions; the trend's title, subtitle, and year badge; the year labels; each line's name and color; formatted values; and the "since" lines. The frontend only chooses icons and lays the data out.

Optional query parameters choose the years shown in the trend:

| Parameter | Default | Description |
|---|---|---|
| `toYear` | The placement batch: the batch graduating at the end of the current academic year (`2027` during 2026-27) | Last batch in the trend |
| `fromYear` | `toYear` minus 4 | First batch in the trend. At most 20 years can be requested. |

By default the trend covers the placement batch and the 4 batches before it. The academic year runs from 1 June to 31 May, so from June 2026 to May 2027 it shows `2023 – 2027`, and on 1 June 2027 it moves to `2024 – 2028` on its own. The latest year is therefore the batch the CTC cards describe, so the cards and the trend's latest values always match.

```http
GET /api/admin/dashboard?fromYear=2020&toYear=2024
```

Response:

```json
{
  "stats": {
    "totalStudents": { "count": 2450 },
    "placementEligible": { "count": 1920, "percentageOfTotal": 78.4 },
    "studentsPlaced": { "count": 1430, "placementRate": 74.5 },
    "placementPercentage": { "value": 74.5 },
    "avgCtc": { "batch": 2027, "amount": 620000, "lpa": 6.2, "rolesCounted": 84, "drivesCounted": 50, "rolesWithoutCtc": 3 },
    "highestCtc": { "batch": 2027, "amount": 2200000, "lpa": 22, "company": "Zoho", "jobRole": "Software Developer", "driveId": "6c18b908-8e4a-4cd5-85d5-b9d926b4dc10" },
    "drivesConducted": {
      "count": 50,
      "academicYear": { "label": "2026-27", "from": "2026-06-01T00:00:00.000Z", "to": "2027-05-31T00:00:00.000Z" }
    },
    "cards": [
      { "key": "TOTAL_STUDENTS", "title": "Total Students", "value": "2,450", "description": "View all students", "link": "/students" },
      { "key": "PLACEMENT_ELIGIBLE", "title": "Placement Eligible", "value": "1,920", "description": "78.4% of total students", "link": null },
      { "key": "STUDENTS_PLACED", "title": "Students Placed", "value": "1,430", "description": "74.5% placement rate", "link": null },
      { "key": "PLACEMENT_PERCENTAGE", "title": "Placement %", "value": "74.5%", "description": "of eligible students", "link": null },
      { "key": "AVG_CTC", "title": "Avg CTC", "value": "₹6.2 LPA", "description": "2027 batch · 84 job roles in 50 drives", "link": null },
      { "key": "HIGHEST_CTC", "title": "Highest CTC", "value": "₹22.0 LPA", "description": "Zoho · Software Developer", "link": null },
      { "key": "DRIVES_CONDUCTED", "title": "Drives conducted", "value": "50", "description": "Academic year 2026-27", "link": null }
    ]
  },
  "placementTrend": {
    "title": "Placement Trend",
    "subtitle": "Placement performance across the last 5 years",
    "rangeLabel": "2022 – 2026",
    "fromYear": 2022,
    "toYear": 2026,
    "hasData": true,
    "emptyState": {
      "title": "No placement data yet",
      "description": "There are no students or campus drives for the 2022 to 2026 batches yet."
    },
    "points": [
      { "year": 2022, "label": "2022", "students": 1250, "eligibleStudents": 1180, "studentsPlaced": 732, "placementRate": 62, "avgCtcLpa": 4.2, "highestCtcLpa": 12, "companies": 28 },
      { "year": 2026, "label": "2026", "students": 1980, "eligibleStudents": 1920, "studentsPlaced": 1430, "placementRate": 74.5, "avgCtcLpa": 6.4, "highestCtcLpa": 22, "companies": 51 }
    ],
    "metrics": [
      {
        "key": "placementRate",
        "label": "Placement %",
        "color": "#0891b2",
        "latest": 74.5,
        "latestLabel": "74.5%",
        "previous": 70.1,
        "previousYear": 2025,
        "change": 4.4,
        "changeLabel": "↑ Up from 70.1% in 2025",
        "direction": "up",
        "series": [
          { "year": 2022, "value": 62, "label": "Placement % 2022: 62%" },
          { "year": 2026, "value": 74.5, "label": "Placement % 2026: 74.5%" }
        ]
      },
      {
        "key": "avgCtcLpa",
        "label": "Avg CTC",
        "color": "#7c3aed",
        "latest": 6.4,
        "latestLabel": "₹6.4 LPA",
        "previous": 5.9,
        "previousYear": 2025,
        "change": 0.5,
        "changeLabel": "↑ Up from ₹5.9 LPA in 2025",
        "direction": "up",
        "series": [
          { "year": 2022, "value": 4.2, "label": "Avg CTC 2022: ₹4.2 LPA" },
          { "year": 2026, "value": 6.4, "label": "Avg CTC 2026: ₹6.4 LPA" }
        ]
      }
    ]
  }
}
```

The example is shortened: `points` and every `series` have one entry per year from `fromYear` to `toYear`, and `metrics` has all five lines.

#### Definitions

- **Placed:** a student is placed when at least one of their applications has status `SELECTED`, meaning an offer.
- **Eligible:** a student whose profile meets every criterion of **at least one job role** of a drive that is not `DRAFT` or `CANCELLED`: minimum CGPA, maximum backlogs, departments, degrees, graduation years, and at least one of the role's skills. A criterion the role leaves empty is open to everyone; a profile field left empty does not meet a criterion the role sets. A student the placement team marked as not eligible (`placementEligible: false`) is never eligible.
- **Active students only:** every number, in the cards and the trend, counts only students whose login account and student profile are both `ACTIVE`. Deactivating a user changes only the account, so both are checked. Deactivated students are left out of past years too.
- **Placement batch:** the batch graduating at the end of the current academic year (1 June to 31 May), so `2027` during 2026-27. These are the students being placed now.
- **CTC figures (Avg CTC, Highest CTC)** describe the CTC **offered by the job roles of drives**, whether or not any student has an offer yet. Roles of `DRAFT` and `CANCELLED` drives are not counted. Each job role counts once. The stat cards cover the roles open to the placement batch (the role's `graduationYears` includes it), the same roles as the trend's latest year.
- **CTC values** come from the drive role's `ctcPackage`, which is free text. It is read as:
  - A plain number below 1,000 is in lakhs: `"6"` and `"7.5 LPA"` are ₹6,00,000 and ₹7,50,000.
  - A larger plain number is in rupees: `"620000"` and `"₹6,20,000"` are ₹6,20,000.
  - `L`, `lakh`, `LPA`, `Cr`, `crore`, and `k` are understood, with or without a space.
  - A monthly amount is multiplied by 12: `"25,000 / month"`, `"30k per month"`, `"15k pm"` and `"Rs. 25000 monthly"` are read per month, so `"25,000 / month"` is ₹3,00,000.
  - A range such as `"6-8 LPA"` counts as its midpoint, ₹7,00,000.
  - Text without a number, such as `"Not disclosed"`, has no CTC. Such roles are left out of the CTC figures; `avgCtc.rolesWithoutCtc` counts them.

#### `stats`

The student cards cover all active students, across every batch, so Placement Eligible is never more than Total Students. The CTC cards cover the job roles open to the placement batch, the same roles as the trend's latest year. Placement % covers every batch, so it can differ from the trend's latest `placementRate`, which covers one batch.

`stats.cards` holds the seven cards in display order. Show `title`, `value`, and `description` as they are; when `link` is set, the description links to that page. Use `key` to choose each card's icon. The Avg CTC and Highest CTC values are in lakhs with one decimal, such as `₹6.2 LPA`, the same as the trend; `—` when there is no CTC. The other fields of `stats` hold the same numbers unformatted:

| `cards[].key` | Number fields | Meaning |
|---|---|---|
| `TOTAL_STUDENTS` | `totalStudents.count` | Active students |
| `PLACEMENT_ELIGIBLE` | `placementEligible.count`, `percentageOfTotal` | Active eligible students, and their share of Total Students |
| `STUDENTS_PLACED` | `studentsPlaced.count`, `placementRate` | Active students with an offer. `placementRate` is the same as `placementPercentage.value`. |
| `PLACEMENT_PERCENTAGE` | `placementPercentage.value` | Active eligible students with an offer ÷ active eligible students × 100 |
| `AVG_CTC` | `avgCtc.batch`, `amount` (rupees), `lpa`, `rolesCounted`, `drivesCounted` | Average CTC of the job roles open to the placement batch, leaving out draft and cancelled drives. Equal to the trend's latest `avgCtcLpa`. The card's description reads like `2027 batch · 84 job roles in 50 drives`. `null`, shown as `—` with `No job roles with a CTC for the 2027 batch yet`, when there are none. |
| `HIGHEST_CTC` | `highestCtc.batch`, `amount`, `lpa`, `company`, `jobRole`, `driveId` | The highest CTC offered by any of those job roles, equal to the trend's latest `highestCtcLpa`; the card's description names the company and role |
| `DRIVES_CONDUCTED` | `drivesConducted.count`, `academicYear` | Conducted campus drives whose `driveDate` falls in the current academic year, which runs from 1 June to 31 May. A drive is conducted when its status is `ONGOING` or `COMPLETED`. |

Percentages are rounded to 1 decimal place. Amounts are formatted in Indian style, such as `₹6,20,000`.

#### `placementTrend`

Each year is a **batch**: the students whose `batch` (graduation year) is that year. Every student in the batch counts, active or not, so past batches stay complete after students are deactivated.

| Field | Meaning |
|---|---|
| `title`, `subtitle` | The card heading. The subtitle reads `Placement performance across the last 5 years` for the default range, or `Placement performance from 2020 to 2024` when `fromYear` or `toYear` is sent. |
| `rangeLabel` | The year badge, such as `2022 – 2026` |
| `hasData` | `false` when no batch in the range has any students or any drive open to it (draft and cancelled drives aside). Show `emptyState` instead of the chart. |
| `points` | One entry per year. `label` is the x-axis label. |
| `metrics` | The five chart lines, in display order, each with the text for its summary box |

Fields of each entry in `points`:

| Field | Meaning |
|---|---|
| `students` | Students in the batch |
| `eligibleStudents` | Eligible students in the batch |
| `studentsPlaced` | Students in the batch with an offer. `null` when the batch has no students. |
| `placementRate` | Eligible students with an offer ÷ eligible students × 100. `null` when the batch has no eligible students. |
| `avgCtcLpa`, `highestCtcLpa` | Average and highest CTC, in lakhs, of the job roles open to the batch (the role's `graduationYears` includes the year), leaving out draft and cancelled drives. `null` when no such role has a readable CTC. |
| `companies` | Different companies with a drive open to the batch (the role's `graduationYears` includes the year). Draft and cancelled drives are not counted. `null` when no drive is open to the batch. |

Fields of each entry in `metrics`:

| Field | Meaning |
|---|---|
| `key` | `placementRate`, `avgCtcLpa`, `highestCtcLpa`, `companies`, or `studentsPlaced` |
| `label`, `color` | The line's name and color |
| `latest`, `latestLabel` | The value for `toYear`, and its display text. `latestLabel` is `—` when there is no value. |
| `previous`, `previousYear`, `change` | The value to compare against and its year, and `latest - previous`. `previousYear` is the most recent earlier year in the range that has a value (years without data are skipped), or `null` when there is none. `change` is `null` when `latest` or `previous` is `null`. |
| `changeLabel` | The line under the value, such as `↑ Up from 70.1% in 2025`, `↓ Down from ₹6.8 LPA in 2025`, `Same as 2025`, `No earlier year to compare`, or `No data for 2026 yet` |
| `direction` | `up`, `down`, `flat`, or `none` (no data), to color `changeLabel` |
| `series` | One `{ year, value, label }` per year to draw the line. `value` is `null` for years with no data; leave a gap rather than drawing 0. `label` is the hover text, such as `Avg CTC 2026: ₹6.4 LPA`. |

Invalid years, `toYear` before `fromYear`, or more than 20 years return `400`.

## Best Fit Recommendations

The **Best Fit Recommendation** screen ranks, for every job role of a campus drive, how well the eligible students suit it. Allowed roles for both APIs: `ADMIN` and `PLACEMENT_OFFICER`.

### How students are matched

1. **Eligible:** `ACTIVE` students whose `placementEligible` is `true` and who meet the role's criteria (minimum CGPA, maximum backlogs, departments, graduation years, at least one of the role's skills). These are the same rules as the Jobs screen, the Campus Drives list, and Drive Details.
2. **Fit score:** every eligible student gets a score from 0 to 100 for the role:

| Part | Points | How |
|---|---|---|
| Skills | 50 | Share of the role's skills the student has. Full points when the role lists no skills. |
| CGPA | 30 | `cgpa` ÷ 10 × 30. No CGPA scores 0. |
| Backlogs | 10 | 0 backlogs: 10; 1 backlog: 5; 2 or more, or not provided: 0 |
| Readiness | 10 | 5 for an uploaded resume, 5 for at least one project or internship |

3. **Match band**, by score:

| Band | Score |
|---|---|
| High | 75–100 |
| Medium | 50–74 |
| Low | 0–49 |

The weights and bands are in `utils/fitScore.js`, and both APIs report the ones in use (`fitWeights`, `matchBands`). Roles of cancelled drives are not listed.

### Get recommendation filter options

```http
GET /api/recommendations/filters
```

```json
{
  "drives": [{ "value": "dde35f54-5c5c-4fe0-bc79-c7b138eba7bb", "label": "TCS · 20 Nov 2026" }],
  "departments": [{ "value": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "label": "BCA" }],
  "batches": [{ "value": 2026, "label": "2026" }],
  "jobRoles": [{ "value": "Software Engineer", "label": "Software Engineer" }]
}
```

| List | Contains |
|---|---|
| `drives` | Drives that are not cancelled, newest first, labelled with company and drive date |
| `departments` | Active departments |
| `batches` | Graduation years of active students and of the roles' `graduationYears`, newest first |
| `jobRoles` | Job role names of the listed roles, without duplicates (ignoring case and spaces) |

Show an **All** option first in each dropdown, which sends no parameter.

### Get recommendations

```http
GET /api/recommendations?driveId=&departmentId=&batch=2026&jobRole=Developer&page=1&pageSize=10
```

| Parameter | Filter |
|---|---|
| `driveId` | Only this drive's roles |
| `departmentId` | Only students of this department are counted |
| `batch` | Only students with this graduation year are counted |
| `jobRole` | Only roles with this name, ignoring case |
| `page`, `pageSize` | Paging of the table rows. `pageSize` is 1–100, default `10`. |

All filters are optional and can be combined; an empty value means **All**. `driveId` and `jobRole` choose which roles are listed; `departmentId` and `batch` choose which students are counted.

Response:

```json
{
  "cards": [
    { "key": "TOTAL_DRIVES", "title": "Total Drives", "value": 18, "caption": "24 job roles" },
    { "key": "TOTAL_ELIGIBLE", "title": "Total Eligible Students", "value": 1248, "caption": "Across all drives" },
    { "key": "HIGH_MATCH", "title": "Highest Match Students", "value": 842, "caption": "Best suited for roles" },
    { "key": "MEDIUM_MATCH", "title": "Medium Match Students", "value": 298, "caption": "May require training" },
    { "key": "LOW_MATCH", "title": "Lowest Match Students", "value": 108, "caption": "Not ideal fit" }
  ],
  "matchBands": [
    { "key": "HIGH", "label": "High", "min": 75, "max": 100, "color": "#58bd8f" },
    { "key": "MEDIUM", "label": "Medium", "min": 50, "max": 74, "color": "#ffbd22" },
    { "key": "LOW", "label": "Low", "min": 0, "max": 49, "color": "#ef555e" }
  ],
  "fitWeights": { "skills": 50, "cgpa": 30, "backlogs": 10, "readiness": 10 },
  "data": [
    {
      "roleId": "744cf271-ab92-451e-81a0-d3161e9b5db7",
      "driveId": "dde35f54-5c5c-4fe0-bc79-c7b138eba7bb",
      "jobRole": "Developer",
      "company": { "id": "4c8e2a61-7b3d-4f9e-a5c1-8d2b6e4f7a90", "name": "Zoho" },
      "ctcPackage": "8 LPA",
      "driveDate": "2026-12-15T00:00:00.000Z",
      "driveDateLabel": "15 Dec 2026",
      "driveTime": "09:30",
      "venue": "Lab 3",
      "status": "REGISTRATION_OPEN",
      "statusLabel": "Registration Open",
      "eligible": 5,
      "averageFitScore": 66,
      "match": [
        { "key": "HIGH", "label": "High", "color": "#58bd8f", "count": 2, "percentage": 40 },
        { "key": "MEDIUM", "label": "Medium", "color": "#ffbd22", "count": 2, "percentage": 40 },
        { "key": "LOW", "label": "Low", "color": "#ef555e", "count": 1, "percentage": 20 }
      ],
      "departments": [
        { "department": { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "BCA" }, "eligible": 3, "percentage": 60 },
        { "department": { "id": "4bfdb33f-2eee-4390-bcfd-9b6872f789f1", "name": "BBA" }, "eligible": 2, "percentage": 40 }
      ]
    }
  ],
  "pagination": { "page": 1, "pageSize": 10, "total": 24, "totalPages": 3 }
}
```

#### Cards

The cards cover every role matching the filters, not only the current page.

- `TOTAL_DRIVES`: different drives among the listed roles; the caption gives the number of roles.
- `TOTAL_ELIGIBLE`: different students eligible for at least one listed role. A student eligible for several roles counts once.
- `HIGH_MATCH`, `MEDIUM_MATCH`, `LOW_MATCH`: those students by their **best** band across the listed roles, so the three add up to `TOTAL_ELIGIBLE`.

#### Rows

Each item in `data` is one job role.

| Field | Meaning |
|---|---|
| `status`, `statusLabel` | `REGISTRATION_OPEN` (upcoming or ongoing drive whose apply-by date has not passed, or has none), `REGISTRATION_CLOSED`, `DRAFT`, or `COMPLETED` |
| `eligible` | Eligible students for the role, after the `departmentId` and `batch` filters |
| `averageFitScore` | Average fit score of those students, or `null` when there are none |
| `match` | Students per band, with their share of `eligible` (rounded to 1 decimal place) |
| `departments` | Eligible students per department, highest first, with their share of `eligible`. Students without a department are in a last row named `No department`. Empty when no student is eligible. |

Rows are sorted: open registrations first (soonest drive first), then closed registrations, drafts, and completed drives (latest first).

An invalid filter value returns `400`.

### Get a role's recommended students

```http
GET /api/recommendations/roles/:roleId/students?band=HIGH&search=&departmentId=&batch=&page=1&pageSize=10
```

The **Drive Students** screen (`/jdrecommendation/:driveId/students?roleId=:roleId`, opened from **View Eligible** or **View Detail** on Best Fit Recommendations): one job role's eligible students, ranked by fit score. Uses the same eligibility, fit score, and bands as [Get recommendations](#get-recommendations), so the numbers match that row.

| Parameter | Description |
|---|---|
| `band` | `HIGH`, `MEDIUM`, or `LOW` for one tab. Leave out for every band. |
| `search` | Case-insensitive text search across name, registration number, email, and skill names |
| `departmentId` | A department `id`, or `NONE` for students without a department |
| `batch` | Graduation year |
| `page`, `pageSize` | Paging. `pageSize` is 1–100, default `10`. |

Response:

```json
{
  "role": {
    "roleId": "744cf271-ab92-451e-81a0-d3161e9b5db7",
    "driveId": "dde35f54-5c5c-4fe0-bc79-c7b138eba7bb",
    "jobRole": "Software Engineer",
    "company": { "id": "4c8e2a61-7b3d-4f9e-a5c1-8d2b6e4f7a90", "name": "Tata Consultancy Services" },
    "ctcPackage": "7.5 LPA",
    "driveDate": "2026-12-20T00:00:00.000Z",
    "driveDateLabel": "20 Dec 2026",
    "driveTime": "09:00",
    "venue": "Main Auditorium",
    "status": "REGISTRATION_OPEN",
    "statusLabel": "Registration Open",
    "skills": [{ "id": "3a6e4280-c448-44d8-bad7-7bb5a0e61a7b", "name": "Java" }]
  },
  "summary": {
    "eligible": 14,
    "match": [
      { "key": "HIGH", "label": "High", "color": "#58bd8f", "count": 6, "percentage": 42.9 },
      { "key": "MEDIUM", "label": "Medium", "color": "#ffbd22", "count": 5, "percentage": 35.7 },
      { "key": "LOW", "label": "Low", "color": "#ef555e", "count": 3, "percentage": 21.4 }
    ]
  },
  "matchBands": [{ "key": "HIGH", "label": "High", "min": 75, "max": 100, "color": "#58bd8f" }],
  "fitWeights": { "skills": 50, "cgpa": 30, "backlogs": 10, "readiness": 10 },
  "filters": {
    "departments": [{ "value": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "label": "CSE" }],
    "batches": [{ "value": 2026, "label": "2026" }]
  },
  "data": [
    {
      "rank": 1,
      "studentId": "ae4bce82-c44b-4681-890f-d9bad6349bcd",
      "name": "Aarav Raj",
      "registrationNumber": "22CS101",
      "email": "aarav.raj@college.edu",
      "department": { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "CSE" },
      "batch": 2026,
      "cgpa": 9.21,
      "backlogs": 0,
      "skills": [
        { "id": "3a6e4280-c448-44d8-bad7-7bb5a0e61a7b", "name": "Java", "matched": true },
        { "id": "58f31992-f381-4fd2-be41-6d8e0c16b109", "name": "Node.js", "matched": false }
      ],
      "fitScore": 98,
      "band": "HIGH",
      "breakdown": { "skills": 50, "cgpa": 27.6, "backlogs": 10, "readiness": 10 },
      "matchedSkills": 1,
      "totalSkills": 1
    }
  ],
  "pagination": { "page": 1, "pageSize": 10, "total": 6, "totalPages": 1 }
}
```

The example `matchBands` is shortened.

- **Order and `rank`:** students are sorted by `fitScore`, highest first. Ties go to the higher CGPA, then by name. `rank` is the student's position among all eligible students after the `departmentId` and `batch` filters, so it stays the same across `band` tabs and `search`: the first Medium student shows the rank after the last High one.
- `summary` (the stats strip and the tab counts) follows `departmentId` and `batch`, but not `band` or `search`.
- `filters` lists the departments and batches of the role's eligible students, before any filter, for the two dropdowns.
- `skills` is every skill of the student; `matched` is `true` for the role's skills, which come first.
- `breakdown` is the points per part of the fit score (see [How students are matched](#how-students-are-matched)). The parts can add up to slightly more or less than `fitScore`, which is rounded.

A missing role returns `404`; an invalid parameter returns `400`.

### Get a recommended student's details

```http
GET /api/recommendations/roles/:roleId/students/:studentId
```

The **View Details** pop-up on the Drive Students screen.

```json
{
  "role": { "roleId": "744cf271-ab92-451e-81a0-d3161e9b5db7", "jobRole": "Software Engineer" },
  "eligibleStudents": 14,
  "student": {
    "rank": 1,
    "studentId": "ae4bce82-c44b-4681-890f-d9bad6349bcd",
    "name": "Aarav Raj",
    "fitScore": 98,
    "band": "HIGH",
    "phone": "9876543210",
    "resume": { "url": "/api/students/ae4bce82-c44b-4681-890f-d9bad6349bcd/resume/file", "fileName": "Aarav_Raj.pdf", "mimeType": "application/pdf" },
    "projects": [
      { "id": "b1f2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d", "title": "E-Commerce Microservices", "projectType": "Academic", "technologies": ["Java", "React"] }
    ],
    "internships": [
      { "id": "c2d3e4f5-6a7b-4c8d-9e0f-1a2b3c4d5e6f", "title": "Backend Intern", "companyName": "Zoho", "startDate": "2025-05-01T00:00:00.000Z", "endDate": "2025-07-31T00:00:00.000Z" }
    ],
    "missingSkills": [],
    "application": { "id": "0f9a7c52-3b1e-4d6a-9c8f-2e4b6a1d3c70", "status": "SHORTLISTED", "appliedAt": "2026-12-01T10:30:00.000Z" }
  }
}
```

The example is shortened: `role` has the same fields as above, and `student` has every field of a row in [Get a role's recommended students](#get-a-roles-recommended-students), plus:

| Field | Meaning |
|---|---|
| `phone`, `resume` | Contact number and resume, or `null` |
| `projects` | The student's projects, newest first, with their technologies |
| `internships` | The student's internships, latest first |
| `missingSkills` | The role's skills the student does not have |
| `application` | The student's application for this role, or `null` when they have not applied |
| `rank`, `eligibleStudents` | Rank among all eligible students of the role, without filters, and how many there are |

Returns `404` when the role does not exist or the student is not eligible for the role.

### Get Lumina Insights

```http
GET /api/admin/insights
GET /api/admin/insights?refresh=true
```

The **Lumina Insights** card and its **View all insights** pop-up on the admin Dashboard: a college-wide analysis in five sections. Allowed roles: `ADMIN` and `PLACEMENT_OFFICER`.

| Section (`groups[].key`) | Label | What it covers |
|---|---|---|
| `readiness` | Placement Readiness Score | Overall readiness from academics, technical skills, projects and interview performance |
| `skillGap` | Skill Gap Analysis | Skills the open jobs ask for that students are missing, or have not shown in a project |
| `compatibility` | Job Compatibility Analysis | Which companies and roles suit the students, and what keeps them out |
| `growth` | Career Growth Recommendations | Skills, certifications, projects and learning paths that would make students more employable |
| `actions` | Next Best Actions | What the placement cell should do next, most important first (`priority` 1, 2, …) |

#### How it works

1. **Facts come from the database.** Every title, description, count and student list is worked out from students' profiles (CGPA, backlogs, skills, projects and their technologies, internships, resume), their applications, and the open drive roles (criteria and required skills). Nothing is assumed: a measure with no data says so and is left out (for example, interview performance before any application is decided), and a finding with nothing to report is not returned.
2. **Recommendations come from a local AI model.** For each insight, a model running in [Ollama](https://ollama.com) on the server writes one practical next step (`recommendation`) and a button label (`actionLabel`), guided by the insight's section (for example, Career Growth asks for a named skill course, certification, project idea or learning path). The model is sent only the finding (its title and description), never student names. A reply containing a digit that is not part of a known skill, company or role name, or longer than the limits, is rejected, so the model cannot state a figure.
3. **The model runs in the background.** The API answers at once. Until the model has written an insight, that insight carries a standard recommendation and `source: "rules"`. The model writes one insight at a time, starting with the first insight of each section. Each answer is cached until that insight's numbers change, or for at most 6 hours. While `ai.status` is `generating`, fetch again every few seconds.

Students analysed are `ACTIVE` students, except those the placement cell has marked not placement eligible; `summary.notEligible` counts the students left out. **Job requirements** are the open drive roles: a role in an `UPCOMING` or `ONGOING` drive of an active company whose registration end date is today or later, or not set. A student qualifies for a role under the same rules as the Jobs screen: minimum CGPA, maximum backlogs, departments, graduation years, and at least one of the role's skills.

`refresh=true` asks the model to write every recommendation again.

#### Placement readiness score

Each student gets four pillars, 0–100, and their score is the average of the pillars that can be measured:

| Pillar | How it is measured |
|---|---|
| Academics | CGPA × 10 (CGPA is on a 10-point scale); 0 without a CGPA |
| Technical skills | The best share of one open role's required skills the student has. Not measured when no open role lists skills. |
| Projects | 100 with at least one project, else 0 |
| Interview performance | Of the student's decided applications (shortlisted, interview, selected or rejected), the share that moved forward (not rejected). Not measured until the student has a decided application. |

The college score is the average of the students' scores. A score of 80% or more is **ready**, below 50% **needs support**, anything else **developing**. The student lists' `readiness` is this score.

#### Insights

| Section | `type` | Included when | Students |
|---|---|---|---|
| readiness | `READINESS_SCORE` | Always (with students). Has `pillars`: the college average of each pillar, `null` when not measured. | All, lowest score first |
| readiness | `NEEDS_SUPPORT` | Any student scores below 50%. Names their most common weakest pillar. | Those students |
| skillGap | `SKILL_GAP` (up to 3) | A skill's share of open roles asking for it is above its share of students who list it. The largest gaps first. | Students without the skill |
| skillGap | `UNPROVEN_SKILLS` | Students list in-demand skills (asked for by an open role) that none of their projects uses | Those students, with the skills |
| compatibility | `BEST_FIT` | Any student qualifies for an open role. Names the companies the most students qualify for (ties are named together). | Students who qualify for a role |
| compatibility | `UNFILLED_ROLES` | An open role has no eligible student. Names the criterion most students miss for each. | Students one criterion away from one of these roles |
| compatibility | `NO_MATCH` | A student without an offer qualifies for no open role. Names the criterion that most often keeps them out. | Those students |
| growth | `LEARN_SKILL` (up to 3) | Students without an offer meet every requirement of a role except its skills. Skills that open the same roles to the same students are one insight ("any of CSS, JavaScript or React"). | Those students, with the roles it opens |
| growth | `NO_PROJECT` | A student without an offer has no project. Names the skills open roles ask for most. | Those students |
| growth | `NO_INTERNSHIP` | A student without an offer has no internship | Those students |
| growth | `NEW_SKILLS` | Only when no other growth insight applies: open roles ask for skills no student has | None |
| actions | `APPLY_REMINDER` | Students without an offer qualify for open roles they haven't applied to. Names the first apply-by date. | Those students |
| actions | `COLLECT_RESUMES` | A student without an offer has no resume | Those students |
| actions | `ADD_SKILLS` | A student without an offer has no skills, and some open roles list skills | Those students |
| actions | `RUN_WORKSHOP` | There is a `LEARN_SKILL` insight: a workshop on its skill | The same students |
| actions | `CLEAR_BACKLOGS` | A student without an offer has backlogs. Counts the open roles their backlogs exceed. | Those students |
| actions | `INTERVIEW_PREP` | A student without an offer has a rejected application | Those students |

Next Best Actions are ordered by `priority`: a reminder whose first apply-by date is 7 days away or less comes first, then the actions affecting the most students. Other sections are ordered as in the table.

Settings, in `.env` (all optional):

| Variable | Default | Meaning |
|---|---|---|
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Ollama server. Use `127.0.0.1` rather than `localhost`: Ollama listens on IPv4 only, and `localhost` can resolve to IPv6 first. |
| `OLLAMA_MODEL` | `qwen2.5:3b` | Model name. `MODEL` is also read. |
| `OLLAMA_TIMEOUT_MS` | `180000` | Longest wait for one answer |

If Ollama is out of service (not running, no answer within the timeout, or an error such as a model that is not installed):
- `ai.status` is `offline`, with the reason in `ai.error` and the time of the next attempt in `ai.retryAt`.
- Every insight is still returned, with its standard recommendation (`source: "rules"`); only the recommendations need the model.
- Nothing is sent to Ollama until `ai.retryAt`, 2 minutes later, however often the API is called. `refresh=true` tries again at once.

If the model answers but a reply is not valid JSON or fails the checks, only that insight keeps its standard recommendation, and the others are still written. When that leaves some standard recommendations, `ai.status` is `failed`.

**What the dashboard shows.** The card lists the five sections, each with its first AI-written insight: the title (with a bar for the readiness score, and the priority number for Next Best Actions) and the model's `recommendation`. A section whose insights the model is still writing says "Lumina is writing this…"; one with no insights says "Nothing to report right now." The pop-up has a tab per section with every AI-written insight, the readiness pillars, the department breakdown and the student list. Insights with `source: "rules"` are not displayed.

When the model has written no insights yet:
- **`generating`.** The card shows "Lumina is writing insights…" with the progress (`ai.written` of `ai.total`) and checks back every few seconds.
- **`offline`.** The card shows the "out of service" fallback with an animated brain and a **Try again** button (`refresh=true`), and fetches again at `ai.retryAt`.
- **`failed`.** The card shows "Lumina couldn't write insights" with a **Try again** button (`refresh=true`).

If the model goes offline after writing some insights, those cached insights are still shown, under an "out of service" banner with a **Try now** button.

If **the insights API itself fails** (not found, server unreachable, or an error), the card shows the same "out of service" fallback with a **Try again** button and checks back every minute.

#### Response

```json
{
  "generatedAt": "2026-12-14T09:00:00.000Z",
  "ai": { "status": "ready", "model": "qwen2.5:3b", "error": null, "retryAt": null, "written": 16, "total": 16 },
  "summary": { "students": 20, "notEligible": 0, "readinessScore": 66, "openRoles": 10, "insights": 16 },
  "highlights": [
    {
      "section": "readiness",
      "key": "readiness:READINESS_SCORE",
      "type": "READINESS_SCORE",
      "tone": "attention",
      "scope": { "type": "college", "department": null },
      "title": "College placement readiness is 66%",
      "description": "Academics 79% (average CGPA 7.9), technical skills 64% (best match with an open role's required skills), projects 55% (11 of 20 students have one) and interview performance not counted yet, as no application has been shortlisted or rejected. The weakest area is projects (55%). 10 students are ready (80% or more), 1 developing and 9 below 50%.",
      "metrics": { "score": 66, "weakest": "Projects", "academics": 79, "technicalSkills": 64, "projects": 55, "interview": "not measured", "ready": 10, "developing": 1, "needSupport": 9, "students": 20 },
      "pillars": [
        { "key": "academics", "label": "Academics", "value": 79 },
        { "key": "technicalSkills", "label": "Technical skills", "value": 64 },
        { "key": "projects", "label": "Projects", "value": 55 },
        { "key": "interview", "label": "Interview performance", "value": null }
      ],
      "recommendation": "Run guided project sprints for students without a project.",
      "actionLabel": "Start projects",
      "source": "ai",
      "studentCount": 20
    }
  ],
  "groups": [
    {
      "key": "actions",
      "label": "Next Best Actions",
      "description": "What the placement cell should do next, most important first",
      "insights": [
        {
          "section": "actions",
          "key": "actions:APPLY_REMINDER",
          "type": "APPLY_REMINDER",
          "tone": "negative",
          "priority": 1,
          "scope": { "type": "college", "department": null },
          "title": "Remind 20 students to apply for jobs they qualify for",
          "description": "Between them, 25 applications they are eligible to make haven't been made yet, across 10 open roles. The first to close is Frontend Developer at Pixelcraft Studios, on 17 Dec 2026 (3 days left).",
          "metrics": { "students": 20, "openings": 25, "closesOn": "17 Dec 2026", "daysLeft": 3, "priority": 1 },
          "recommendation": "…",
          "actionLabel": "…",
          "source": "ai",
          "studentCount": 20,
          "students": [
            {
              "id": "ae4bce82-c44b-4681-890f-d9bad6349bcd",
              "name": "Asha",
              "email": "asha@college.edu",
              "registrationNumber": "22CS101",
              "department": { "id": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "name": "Computer Science and Engineering" },
              "batch": 2026,
              "cgpa": 8.2,
              "backlogs": 0,
              "readiness": 83,
              "applications": 0,
              "placed": false,
              "reason": "Not applied: 2 roles · first closes 17 Dec 2026"
            }
          ]
        }
      ]
    }
  ]
}
```

The example is shortened.

| Field | Meaning |
|---|---|
| `ai.status` | `ready` (every recommendation is from the model), `generating` (fetch again shortly), `offline` (the model is out of service; see `ai.error` and `ai.retryAt`), `failed` (some replies were rejected; see `ai.error`), or `none` (no insights) |
| `ai.retryAt` | When `offline`: the time the model will next be tried. Otherwise `null`. |
| `ai.written`, `ai.total` | How many insights have the model's recommendation |
| `summary.students` | Students analysed |
| `summary.notEligible` | Active students marked not placement eligible, who are not analysed |
| `summary.readinessScore` | The college placement readiness score; `null` when there are no students |
| `summary.openRoles` | Open drive roles the analysis compares against |
| `summary.insights` | Number of insights in all sections |
| `highlights` | The first insight of each section, for the dashboard card, without `students` |
| `groups` | The five sections in order (`key`, `label`, `description`), each with its insights |
| `section`, `key`, `type` | The insight's section; its unique key (`section:TYPE`, plus the skill ids for `SKILL_GAP` and `LEARN_SKILL`); and its rule |
| `tone` | `positive` (good news), `negative` (needs fixing) or `attention` (worth acting on) |
| `priority` | Next Best Actions only: 1 is the most important |
| `pillars` | `READINESS_SCORE` only: the college average of each pillar, `null` when it can't be measured yet |
| `byDepartment` | Where an issue is concentrated: affected students per department, most first |
| `source` | `ai` when the recommendation was written by the model, `rules` when it is the standard one |
| `metrics` | The numbers behind the insight |
| `students` | Up to 100 affected students, with `reason` saying why each is included; `studentCount` is the full number |

## Reports

The **Reports** screen: placement results for a department and batch. Allowed roles for both APIs: `ADMIN` and `PLACEMENT_OFFICER`.

### Get report filter options

```http
GET /api/reports/filters
```

```json
{
  "departments": [{ "value": "48ce8bfd-f067-4887-95af-9ef4d72044cc", "label": "BCA" }],
  "batches": [{ "value": 2026, "label": "2026" }, { "value": 2025, "label": "2025" }],
  "defaultBatch": 2026
}
```

- `departments` lists active departments; `batches` lists every student batch and every graduation year of the drive roles, newest first.
- `defaultBatch` is the batch to select when the screen opens: the current year when it is a batch, otherwise the latest batch, or `null` when there are none.

Show an **All** option first in each dropdown, which sends no parameter.

### Get the report

```http
GET /api/reports?departmentId=&batch=2026&page=1&pageSize=10
```

| Parameter | Description |
|---|---|
| `departmentId` | Only this department. Leave out for all departments. |
| `batch` | Only this graduation year. Leave out for all batches; the cards then have no comparison. |
| `page`, `pageSize` | Paging of the Drive History table. `pageSize` is 1–100, default `10`. |

Response:

```json
{
  "scope": {
    "departmentId": null,
    "batch": 2026,
    "label": "All departments · Batch 2026",
    "summaryLabel": "24 companies · 32 drives",
    "comparedWithBatch": 2025
  },
  "cards": [
    { "key": "companiesVisited", "title": "Companies Visited", "value": 24, "valueLabel": "24", "change": { "value": 26.3, "direction": "up", "label": "↑ 26.3% vs 2025" } },
    { "key": "drivesConducted", "title": "Total Drives Conducted", "value": 32, "valueLabel": "32", "change": { "value": 33.3, "direction": "up", "label": "↑ 33.3% vs 2025" } },
    { "key": "applications", "title": "Total Applications", "value": 3842, "valueLabel": "3,842", "change": { "value": 18.7, "direction": "up", "label": "↑ 18.7% vs 2025" } },
    { "key": "studentsPlaced", "title": "Students Placed", "value": 186, "valueLabel": "186", "change": { "value": 21.6, "direction": "up", "label": "↑ 21.6% vs 2025" } },
    { "key": "rejected", "title": "Students Rejected", "value": 578, "valueLabel": "578", "change": { "value": 22.4, "direction": "up", "label": "↑ 22.4% vs 2025" } },
    { "key": "placementRate", "title": "Placement Rate", "value": 24.7, "valueLabel": "24.7%", "change": { "value": 3.8, "direction": "up", "label": "↑ 3.8 pts vs 2025" } }
  ],
  "overview": {
    "stages": [
      { "key": "RECEIVED", "label": "Applications Received", "count": 3842, "percentage": 100, "caption": "100% of applications" },
      { "key": "IN_PROGRESS", "label": "Applications In Progress", "count": 3078, "percentage": 80.1, "caption": "80.1% of applications" },
      { "key": "COMPLETED", "label": "Completed Outcomes", "count": 764, "percentage": 19.9, "caption": "19.9% of applications" },
      { "key": "SELECTED", "label": "Selected (Offers)", "count": 186, "percentage": 4.8, "caption": "4.8% of applications" },
      { "key": "REJECTED", "label": "Rejected", "count": 578, "percentage": 15, "caption": "15% of applications" }
    ],
    "outcome": {
      "total": 3842,
      "totalLabel": "Total Applications",
      "placementRateLabel": "24.7% placement rate",
      "segments": [
        { "key": "IN_PROGRESS", "label": "Applications In Progress", "color": "#dfe4ed", "count": 3078, "percentage": 80.1 },
        { "key": "SELECTED", "label": "Selected (Offers)", "color": "#4db77f", "count": 186, "percentage": 4.8 },
        { "key": "REJECTED", "label": "Rejected", "color": "#f05262", "count": 578, "percentage": 15 }
      ]
    }
  },
  "driveHistory": {
    "years": [2024, 2025, 2026],
    "data": [
      {
        "company": { "id": "d579d734-fea7-4c6c-8ca3-ba7e800ee8bd", "name": "TCS" },
        "totalDrives": 6,
        "drivesByYear": { "2024": 2, "2025": 2, "2026": 2 },
        "applications": 842,
        "studentsPlaced": 48,
        "rejected": 112,
        "reasons": [
          { "label": "Did not clear Technical Interview", "count": 54 },
          { "label": "Did not clear Aptitude Test", "count": 28 },
          { "label": "Not shortlisted", "count": 30 }
        ]
      }
    ],
    "totals": {
      "totalDrives": 32,
      "drivesByYear": { "2024": 9, "2025": 11, "2026": 12 },
      "applications": 3842,
      "studentsPlaced": 186,
      "rejected": 578
    },
    "pagination": { "page": 1, "pageSize": 10, "total": 24, "totalPages": 3 }
  }
}
```

#### What is counted

- **Students in scope:** every student of the department and batch, active or not, so past batches stay complete after students are deactivated.
- **Applications in scope:** those students' applications, except `WITHDRAWN` ones.
- **Drives in scope:** drives that are not `DRAFT` or `CANCELLED` and have a job role open to the department and batch. A role with no departments, or no graduation years, is open to all.
- **Conducted drive:** status `ONGOING` or `COMPLETED`. Only the status counts, so a drive whose date has passed stays out until its status is changed. The admin dashboard's **Drives conducted** card, Campus Drives and Track & Update Status use the same statuses.

| Card | Counts |
|---|---|
| Companies Visited | Different companies with a conducted drive in scope |
| Total Drives Conducted | Conducted drives in scope |
| Total Applications | Applications in scope |
| Students Placed | Students in scope with at least one `SELECTED` application. A student with several offers counts once. |
| Students Rejected | `REJECTED` applications in scope. A student rejected by two companies counts twice. |
| Placement Rate | Placement-eligible students with an offer ÷ placement-eligible students, as a percentage |

**Change:** when `batch` is set, each card compares with the previous batch (`batch - 1`) in the same department. Counts change by a percentage, such as `↑ 26.3% vs 2025`; the placement rate changes by percentage points, such as `↑ 3.8 pts vs 2025`. When the previous batch had 0, the label is `New vs 2025`. `direction` is `up`, `down`, `flat`, or `none`. Without `batch`, `value` is `null` and the label is `Select a batch to compare`.

**Overview and outcome:** every application in scope by status. In progress is `APPLIED`, `SHORTLISTED`, or `INTERVIEW`; completed outcomes are `SELECTED` plus `REJECTED`. Percentages are of all applications in scope. `placementRateLabel` repeats the Placement Rate card.

#### Drive History

One row per company with a drive in scope or an application in scope, sorted by applications, highest first.

| Field | Meaning |
|---|---|
| `totalDrives` | The company's conducted drives in scope |
| `drivesByYear` | Those drives by the calendar year of `driveDate`, for the years in `years`: every year with a conducted drive in scope, oldest first (the current year when there are none). The year columns add up to `totalDrives`. |
| `applications`, `studentsPlaced`, `rejected` | As in the cards, for this company |
| `reasons` | Why the company's rejected applications were rejected, most common first |

A rejection reason is the officer's `rejectionReason` when one was given (see [Rejection reason](#rejection-reason)). Otherwise it comes from the selection round the student had reached (`currentRound`): `Did not clear <round>`, using the round's name from the role's selection process, or `Not shortlisted` when no round was reached.

`totals` adds up every company, not only the current page.

An invalid filter value returns `400`; an unknown `departmentId` returns `404`.

## Notifications

Real-time in-app notifications. **Students only for now.**

A student is notified when:

| Type | When | Stays unread until |
|---|---|---|
| `NEW_JOB` | A job they match goes live. "Goes live" means the drive is created as, or changed to, `UPCOMING` or `ONGOING`; a role is added to, or edited on, a live drive; or a bulk upload creates a live drive. "Match" uses the same rules as the [Jobs](#jobs) screen (see [How eligibility works](#how-eligibility-works)), and the job must be open: company active, registration not closed. | The student opens the Jobs screen ([Mark new jobs as seen](#mark-new-jobs-as-seen)) or that job ([Get a job](#get-a-job)) |
| `APPLICATION_STATUS` | Their application is submitted (`APPLIED`), or its status changes to `SHORTLISTED`, `INTERVIEW`, `REJECTED`, `SELECTED`, or `WITHDRAWN`, by [Update an application](#applications), the bulk status update, or a recruiter ([Update an application's status](#update-an-applications-status)). A change of round only, or setting the same status again, sends nothing. A rejection includes the `rejectionReason` when there is one. | The student clicks it, or uses [Mark all updates as read](#mark-all-updates-as-read) |
| `ANNOUNCEMENT` | An admin or placement officer sends an [announcement](#announcements) with the `IN_APP` channel, and the student is in its audience. One per student per announcement | The student opens the Announcements screen, which calls [Mark all updates as read](#mark-all-updates-as-read) with `type=ANNOUNCEMENT` |

Rules:

- A student gets **one** `NEW_JOB` notification per job, ever. Editing a live drive again, or changing its status back and forth, never sends a second one. Students who have already applied for the job are skipped.
- `DRAFT`, `COMPLETED`, and `CANCELLED` drives send nothing. Students who become eligible later, for example by updating their profile, are not notified about jobs that were already live; they still see those jobs on the Jobs screen.
- Notifications are sent just after the drive or application change is saved, so they never slow it down or make it fail. A failure to send is logged on the server.
- Every notification is saved in the database, so a student who is offline sees it the next time they log in.
- Deleting a drive, a role, or an application deletes its notifications.
- Separately from the bell, the app shows a "New update" badge on the sidebar's **Jobs** item while the student has new jobs they have not seen on the Jobs screen (`unread.unseenJobs`). Opening the Jobs screen clears it, and marks the new jobs in the bell as read ([Mark new jobs as seen](#mark-new-jobs-as-seen)); the next new job lights it again.

### Live updates (Socket.IO)

The server runs [Socket.IO](https://socket.io) on the same URL and port as the API. Connect with the student's access token:

```js
import { io } from "socket.io-client";

const socket = io("http://localhost:3000", { auth: { token: accessToken } });

socket.on("notification:new", ({ notification, unread }) => {
  // Show a toast, add it to the bell, and set the badge to unread.total.
});
socket.on("notification:changed", ({ unread }) => {
  // Some were marked as read, maybe in another tab: update the badge.
});
socket.on("connect_error", (error) => console.log(error.message));
```

| Event | Payload | Sent when |
|---|---|---|
| `notification:new` | `{ notification, unread }`: one notification (same fields as in [Get notifications](#get-notifications)) and the new unread counts | A notification is created for this student |
| `notification:changed` | `{ unread }` | One or more of the student's notifications were marked as read, or their new jobs were marked as seen |

Each student has a private room, so they receive only their own notifications, in every tab they have open. The connection is refused with one of these `connect_error` messages:

| Message | Cause |
|---|---|
| `Please log in first to continue.` | No token |
| `We could not verify your login. Please log in again.` | Invalid token, or the user logged out (`tokenVersion` changed) |
| `Your account is inactive. Please contact the administrator.` | Inactive user |
| `Live notifications are only available to students.` | Admin, placement officer, or recruiter |
| `Complete your student profile to get notifications.` | The student user has no student record, or it is inactive |

When the server refuses a connection, Socket.IO does not retry by itself. Connect again after the student logs in or creates their profile.

The socket only delivers notifications live. Use the REST APIs below to load the list and to mark notifications as read.

Any browser origin may connect, the same as for the REST API (`CORS_ORIGINS` is `*` in `server.js`).

### Get notifications

```http
GET /api/notifications
GET /api/notifications?page=1&pageSize=20&type=APPLICATION_STATUS&unreadOnly=true
Authorization: Bearer <access-token>
```

The logged-in student's notifications: unread first, then newest first. Allowed role: `STUDENT`; others get `403`. A student user without a student record gets `404`.

| Query | Default | Meaning |
|---|---|---|
| `page` | `1` | Page number |
| `pageSize` | `20` | 1 to 50 |
| `type` | all | `NEW_JOB`, `APPLICATION_STATUS`, or `ANNOUNCEMENT` (the student's Announcements screen) |
| `unreadOnly` | `false` | `true` to list only unread notifications |

Response:

```json
{
  "data": [
    {
      "id": "notification-uuid",
      "type": "NEW_JOB",
      "title": "New job match: Cloud Engineer",
      "message": "Skyline Cloud Solutions is hiring a Cloud Engineer (9 LPA), and your profile matches. Apply by 14 Jan 2027.",
      "driveRoleId": "role-uuid",
      "applicationId": null,
      "applicationStatus": null,
      "announcementId": null,
      "readAt": null,
      "read": false,
      "createdAt": "2026-12-13T11:40:00.000Z"
    },
    {
      "id": "notification-uuid-2",
      "type": "APPLICATION_STATUS",
      "title": "You've been shortlisted",
      "message": "You were shortlisted for Frontend Developer at Pixelcraft Studios.",
      "driveRoleId": "role-uuid-2",
      "applicationId": "application-uuid",
      "applicationStatus": "SHORTLISTED",
      "announcementId": null,
      "readAt": "2026-12-13T12:05:00.000Z",
      "read": true,
      "createdAt": "2026-12-13T11:58:00.000Z"
    }
  ],
  "unread": { "total": 1, "newJobs": 1, "updates": 0, "announcements": 0, "unseenJobs": 1 },
  "pagination": { "page": 1, "pageSize": 20, "total": 2, "totalPages": 1 }
}
```

| Field | Meaning |
|---|---|
| `driveRoleId` | The job. A `NEW_JOB` notification links to the job (`/jobs/:driveRoleId` in the app) |
| `applicationId`, `applicationStatus` | `APPLICATION_STATUS` only: the application and the status it was set to. The app opens the student's **Applications** list (`/applications`) |
| `announcementId` | `ANNOUNCEMENT` only: the announcement. `message` is its full text (up to 2,000 characters). The app opens `/announcements` |
| `read`, `readAt` | Whether, and when, it was marked as read |
| `unread` | Counts for the whole account, not only this page: `total` for the bell badge, `newJobs`, `updates` (application updates), and `announcements`; and `unseenJobs` for the "New update" badge on the sidebar's Jobs item: `NEW_JOB` notifications whose job is not opened, not yet seen on the Jobs screen, and still open (drive `UPCOMING` or `ONGOING`, company active, registration not closed) |

Titles by application status: `APPLIED` "Application submitted", `SHORTLISTED` "You've been shortlisted", `INTERVIEW` "Moved to interview", `REJECTED` "Application not selected", `SELECTED` "Congratulations, you're selected!", `WITHDRAWN` "Application withdrawn".

### Mark a notification as read

```http
PATCH /api/notifications/:id/read
Authorization: Bearer <access-token>
```

Marks one of the student's notifications as read. Use it when the student clicks an application update. Marking one that is already read changes nothing. Returns `{ "notification", "unread" }`. A notification that does not exist, or belongs to another student, returns `404`.

A `NEW_JOB` notification is normally cleared by opening the Jobs screen ([Mark new jobs as seen](#mark-new-jobs-as-seen)) or the job ([Get a job](#get-a-job)) rather than by this API.

### Mark all updates as read

```http
PATCH /api/notifications/read-all
PATCH /api/notifications/read-all?type=ANNOUNCEMENT
Authorization: Bearer <access-token>
```

Marks every unread notification of one `type` as read: `APPLICATION_STATUS` (default) or `ANNOUNCEMENT`. Any other type returns `400`. `NEW_JOB` notifications are left unread: they clear when the student opens the Jobs screen or the job. Returns the number marked and the new counts:

```json
{ "updated": 3, "unread": { "total": 1, "newJobs": 1, "updates": 0, "announcements": 0, "unseenJobs": 0 } }
```

### Mark new jobs as seen

```http
PATCH /api/notifications/jobs-seen
Authorization: Bearer <access-token>
```

Call it when the student opens the Jobs screen. Marks every `NEW_JOB` notification that has arrived so far as seen and read: `unread.unseenJobs` and `unread.newJobs` become `0`, which clears the "New update" badge on the sidebar's Jobs item and the new jobs in the bell. The jobs' `isNew` becomes `false` too; the app keeps their `NEW` tags for the rest of that visit. A job that arrives later counts again. When anything changed, the student's other tabs get `notification:changed`. Returns the number marked and the new counts:

```json
{ "updated": 2, "unread": { "total": 0, "newJobs": 0, "updates": 0, "announcements": 0, "unseenJobs": 0 } }
```

## Announcements

Announcements from the placement cell to students (the **Create Announcement** screen). An announcement is saved as a draft, or sent to every student in the chosen audience.

Channels:

| Channel | Delivery |
|---|---|
| `EMAIL` | One email per student, through a Gmail account (SMTP) |
| `IN_APP` | A saved `ANNOUNCEMENT` [notification](#notifications) per student, pushed live over Socket.IO |
| `SMS`, `WHATSAPP` | Not available yet: accepted on a draft but never sent |

The channels are independent: when the email fails, the in-app notification still goes out, and the reverse.

Allowed roles: `ADMIN` and `PLACEMENT_OFFICER`; others get `403`.

### Email setup

Email is sent through a Gmail account. Add these to the server `.env` and restart the server:

```env
SMTP_USER=placements@gmail.com              # the Gmail address; every email is sent from it
SMTP_PASSWORD=your-google-app-password      # an app password, not the account's own password
MAIL_FROM_NAME="Lumina Placement Cell"      # optional, this is the default
# SMTP_HOST, SMTP_PORT                      # optional, default smtp.gmail.com and 465
```

Create the app password at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords); the account needs 2-Step Verification. Until `SMTP_USER` and `SMTP_PASSWORD` are set, announcements cannot be sent by email; in-app only still works.

Limits:

- Gmail caps how many emails an account can send per day (about 500 for a free account). Once it is reached, the remaining emails are counted as failed.
- Addresses that can never receive mail (`example.com`, `example.org`, `example.net`, and `.test`, `.example`, `.invalid`, `.localhost` domains) are skipped and counted as failed, so they do not bounce back to the account.

### Statuses

| Status | Meaning | Can be edited or deleted |
|---|---|---|
| `DRAFT` | Saved, not sent | Yes |
| `SENT` | Every delivery worked: each email was accepted by Gmail and each in-app notification was saved | No |
| `PARTIAL` | Some deliveries worked and some failed, for example in-app worked but the emails did not (see `lastError`) | No |
| `FAILED` | It reached nobody, for example a wrong app password (see `lastError`) | Yes: edit it and send again |

"Accepted" means Gmail took the email for delivery. An email that bounces later is returned to the Gmail inbox and is not shown in Lumina. Each email carries the announcement's ID in an `X-Announcement-Id` header.

### Who receives it

| `audience` | Students |
|---|---|
| `ALL_STUDENTS` | Every active student |
| `ELIGIBLE_STUDENTS` | Students marked placement eligible (`placementEligible`) |
| `SELECTED_STUDENTS` | Students with at least one `SELECTED` application (an offer) |

Only active students whose user account is also active are included. `departmentIds`, `batches`, and `semesters` narrow the audience further; an empty list means all. Each student gets their own email to the address they log in with, so students never see each other's addresses.

### The email

- **Subject:** the title.
- **Body:** "Hi *student's name*," then the title and the message, branded with Lumina. A blank line in the message starts a new paragraph. The message is plain text: HTML is shown as typed, never run.
- **Attachments:** the files saved with the announcement are attached to every email.
- A plain-text version is included for mail apps that do not show HTML.

### Live delivery in the app (Socket.IO)

Sending is the REST call below; delivery to students is the socket. With `IN_APP`, the server saves one notification per student, answers the sender, then emits `notification:new` to each student who is online:

```js
socket.on("notification:new", ({ notification, unread }) => {
  if (notification.type === "ANNOUNCEMENT") {
    // notification.title, notification.message (full text), notification.announcementId
  }
});
```

Connecting is described in [Live updates (Socket.IO)](#live-updates-socketio). A student who is offline finds it in the bell and on the Announcements screen ([Get notifications](#get-notifications) with `type=ANNOUNCEMENT`) at the next login. Students outside the audience receive nothing.

### Get announcement options

```http
GET /api/announcements/options
Authorization: Bearer <access-token>
```

Everything the screen needs to build its form, read from the database and the server settings:

```json
{
  "audiences": [
    { "value": "ALL_STUDENTS", "label": "All Students", "description": "Every active student" },
    { "value": "ELIGIBLE_STUDENTS", "label": "Eligible Students", "description": "Students marked placement eligible" },
    { "value": "SELECTED_STUDENTS", "label": "Selected Students", "description": "Students who have an offer" }
  ],
  "departments": [{ "id": "department-uuid", "name": "Civil Engineering" }],
  "batches": [2027],
  "semesters": [3, 5, 7],
  "channels": [
    { "value": "EMAIL", "label": "Email", "available": true },
    { "value": "SMS", "label": "SMS / Text Message", "available": false },
    { "value": "WHATSAPP", "label": "WhatsApp", "available": false },
    { "value": "IN_APP", "label": "In-App Notification", "available": true }
  ],
  "email": { "configured": true, "fromEmail": "placements@example.com", "fromName": "Lumina Placement Cell" },
  "limits": {
    "titleMax": 150,
    "messageMax": 2000,
    "maxAttachments": 10,
    "maxFileBytes": 10485760,
    "maxTotalBytes": 18874368,
    "extensions": ["pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx", "jpg", "jpeg", "png"]
  }
}
```

`departments` lists active departments. `batches` and `semesters` are the values that active students have. The Create Announcement screen offers neither the semester filter nor attachments; the API still accepts both.

### Count recipients

```http
GET /api/announcements/recipients?audience=ALL_STUDENTS
GET /api/announcements/recipients?audience=ELIGIBLE_STUDENTS&departmentIds=uuid-1,uuid-2&batches=2027&semesters=7
Authorization: Bearer <access-token>
```

How many students an announcement with this audience would be emailed to. `audience` is required; the lists are comma separated. Returns `{ "count": 20 }`.

### Get announcements

```http
GET /api/announcements
GET /api/announcements?status=DRAFT&page=1&pageSize=10
Authorization: Bearer <access-token>
```

Newest change first. `status` is optional; `pageSize` is 1 to 50 (default 10).

```json
{
  "data": [
    {
      "id": "announcement-uuid",
      "title": "Pixelcraft campus drive",
      "message": "Pixelcraft is visiting campus next week.\n\nPlease apply before Friday.",
      "audience": "ALL_STUDENTS",
      "departmentIds": ["department-uuid"],
      "batches": [],
      "semesters": [],
      "channels": ["EMAIL"],
      "status": "SENT",
      "recipientCount": 2,
      "emailsSent": 2,
      "emailsFailed": 0,
      "inAppSent": 0,
      "lastError": null,
      "sentAt": "2026-12-14T04:25:00.000Z",
      "createdAt": "2026-12-14T04:20:00.000Z",
      "updatedAt": "2026-12-14T04:25:00.000Z",
      "createdBy": "admin@lm.com",
      "attachments": [
        { "id": "attachment-uuid", "fileName": "Drive_Details.pdf", "mimeType": "application/pdf", "fileSize": 245760, "createdAt": "2026-12-14T04:20:00.000Z" }
      ]
    }
  ],
  "pagination": { "page": 1, "pageSize": 10, "total": 1, "totalPages": 1 }
}
```

| Field | Meaning |
|---|---|
| `recipientCount` | Students in the audience when it was sent (`0` for a draft) |
| `emailsSent`, `emailsFailed` | Emails Gmail accepted, and emails that failed or were skipped |
| `inAppSent` | Students who got it as an in-app notification |
| `lastError` | Why deliveries failed, starting with the channel (`Email: …`, `In-app: …`); `null` when none did |
| `sentAt` | When it was sent; `null` for a draft or a send where nothing went out |
| `createdBy` | Email of the user who created it; `null` if that user was deleted |

### Get an announcement

```http
GET /api/announcements/:id
Authorization: Bearer <access-token>
```

Returns `{ "announcement": { ... } }` with the fields above, or `404`.

### Create an announcement

```http
POST /api/announcements
Authorization: Bearer <access-token>
Content-Type: application/json
```

```json
{
  "title": "Pixelcraft campus drive",
  "message": "Pixelcraft is visiting campus next week.\n\nPlease apply before Friday.",
  "audience": "ALL_STUDENTS",
  "departmentIds": ["department-uuid"],
  "batches": [],
  "semesters": [],
  "channels": ["EMAIL"],
  "attachments": [{ "fileName": "Drive_Details.pdf", "content": "<base64 of the file>" }],
  "send": false
}
```

| Field | Rules |
|---|---|
| `title` | Required, up to 150 characters |
| `message` | Up to 2,000 characters. Required to send |
| `audience` | `ALL_STUDENTS`, `ELIGIBLE_STUDENTS`, `SELECTED_STUDENTS`, or `null`. Required to send |
| `departmentIds`, `batches`, `semesters` | Optional filters; default `[]` (all) |
| `channels` | Any of `EMAIL`, `SMS`, `WHATSAPP`, `IN_APP`; default `["EMAIL"]`. Must include `EMAIL` or `IN_APP` to send |
| `attachments` | Up to 10 new files, each `{ fileName, content }` with `content` base64 encoded (without a `data:` prefix). Sent with the email only, not in the app. Allowed types: PDF, DOC, DOCX, PPT, PPTX, XLS, XLSX, JPG, JPEG, PNG; the type is taken from the file name. Each file up to 10 MB, 18 MB in total |
| `send` | `false` (default) saves a draft; `true` saves it and sends it now |

The whole request can be up to 30 MB (base64 makes files about a third larger); a larger one returns `413`.

- `send: false` returns `201` with `{ "announcement" }` as a `DRAFT`. Only `title` is needed.
- `send: true` checks that there is a message, an audience, the `EMAIL` or `IN_APP` channel, email set up on the server when `EMAIL` is chosen, and at least one recipient; otherwise it returns `400` with the reason, and nothing is saved. It then saves and sends it, and returns `201` with `{ "announcement" }` as `SENT` or `PARTIAL`. Sending waits for Gmail, so it can take a few seconds.
- If it reached nobody, the announcement is still saved as `FAILED` and the answer is `502` with the reason and the announcement, so it can be fixed and sent again:

```json
{
  "message": "The announcement could not be sent: Email: Gmail refused the login. Check SMTP_USER and SMTP_PASSWORD (a Google app password) on the server.",
  "announcement": { "id": "announcement-uuid", "status": "FAILED", "emailsSent": 0, "emailsFailed": 2, "...": "..." }
}
```

### Update an announcement

```http
PUT /api/announcements/:id
Authorization: Bearer <access-token>
Content-Type: application/json
```

Edits a `DRAFT` or `FAILED` announcement, and sends it when `send` is `true`. The body is the same as for create, plus `keepAttachmentIds`: the saved attachments to keep. Saved attachments not listed are deleted; `attachments` adds new ones. The limits apply to the kept and new files together.

```json
{
  "title": "Pixelcraft campus drive",
  "message": "Pixelcraft is visiting campus next week.",
  "audience": "ALL_STUDENTS",
  "keepAttachmentIds": ["attachment-uuid"],
  "attachments": [],
  "send": true
}
```

Returns `200` with `{ "announcement" }`, or `502` as for create. An edited `FAILED` announcement becomes a `DRAFT` again until it is sent. A `SENT` or `PARTIAL` announcement returns `409`: it has already gone to students.

### Delete an announcement

```http
DELETE /api/announcements/:id
Authorization: Bearer <access-token>
```

Deletes a `DRAFT` or `FAILED` announcement and its files. Returns `{ "message": "Announcement deleted" }`. A sent one returns `409`, so the record of what students were sent is kept.

### Download an attachment

```http
GET /api/announcements/:id/attachments/:attachmentId
Authorization: Bearer <access-token>
```

Returns the file itself with its `Content-Type` and file name (`Content-Disposition: attachment`), or `404`.

## Recruiters

The recruiter screens. All `RECRUITER` only (`403` for everyone else) and limited to the recruiter's own company, set by the admin ([Creating a recruiter](#creating-a-recruiter)):

- **Drives:** the company's drives, except `DRAFT` (not posted yet).
- **Applications:** applications to those drives' roles, except `WITHDRAWN` ones (the student took the application back).
- **Students:** only students with such an application.

Anything else returns `404` (the same as a record that does not exist). A recruiter account not linked to a company gets `403` `Your recruiter account is not linked to a company. Please contact the administrator.` on every API here.

### Get the recruiter's profile

```http
GET /api/recruiter/me
```

```json
{
  "recruiter": { "id": "…", "name": "Uma Rao", "email": "hr@pixelcraft.com" },
  "company": { "id": "…", "name": "Pixelcraft Studios", "location": "Kochi", "website": null, "status": "ACTIVE" }
}
```

### Get the recruiter dashboard

```http
GET /api/recruiter/dashboard
```

The company's posted drives (newest drive date first), each role's application counts by status, and totals. Also used by the **Job Drives** screen.

```json
{
  "company": { "id": "…", "name": "Pixelcraft Studios", "location": "Kochi", "website": null, "status": "ACTIVE" },
  "summary": {
    "drives": 5,
    "activeDrives": 5,
    "roles": 5,
    "applications": 3,
    "statusCounts": { "APPLIED": 1, "SHORTLISTED": 1, "INTERVIEW": 0, "SELECTED": 1, "REJECTED": 0 }
  },
  "drives": [
    {
      "id": "…",
      "driveDate": "2027-02-04T00:00:00.000Z",
      "driveTime": "11:00",
      "venue": "Seminar Hall B",
      "registrationEndDate": null,
      "status": "UPCOMING",
      "applications": 3,
      "roles": [
        {
          "id": "…",
          "jobRole": "Frontend Developer",
          "jobType": "FULL_TIME",
          "jobLocation": "Kochi",
          "ctcPackage": "6 LPA",
          "numberOfOpenings": 6,
          "graduationYears": [2026, 2027],
          "applications": 3,
          "statusCounts": { "APPLIED": 1, "SHORTLISTED": 1, "INTERVIEW": 0, "SELECTED": 1, "REJECTED": 0 }
        }
      ]
    }
  ]
}
```

`activeDrives` counts `UPCOMING` and `ONGOING` drives.

### Get a role's applicants

```http
GET /api/recruiter/roles/:roleId/applicants
```

Everyone who applied for one of the company's roles (newest application first), with counts by status, by department and by batch (graduation year).

```json
{
  "role": {
    "id": "…", "jobRole": "Frontend Developer", "jobType": "FULL_TIME", "jobLocation": "Kochi", "ctcPackage": "6 LPA",
    "numberOfOpenings": 6, "graduationYears": [2026, 2027], "minimumCgpa": 6.5, "maximumBacklogs": 1,
    "jdPdfUrl": null, "jdFile": null,
    "drive": { "id": "…", "driveDate": "2027-02-04T00:00:00.000Z", "driveTime": "11:00", "venue": "Seminar Hall B", "registrationEndDate": null, "status": "UPCOMING" }
  },
  "summary": { "total": 3, "statusCounts": { "APPLIED": 1, "SHORTLISTED": 1, "INTERVIEW": 0, "SELECTED": 0, "REJECTED": 1 } },
  "byDepartment": [
    { "departmentId": "…", "label": "Civil Engineering", "total": 2, "statusCounts": { "APPLIED": 0, "SHORTLISTED": 1, "INTERVIEW": 0, "SELECTED": 0, "REJECTED": 1 } }
  ],
  "byBatch": [
    { "batch": 2027, "label": "2027", "total": 3, "statusCounts": { "APPLIED": 1, "SHORTLISTED": 1, "INTERVIEW": 0, "SELECTED": 0, "REJECTED": 1 } }
  ],
  "applicants": [
    {
      "id": "…",
      "status": "REJECTED",
      "currentRound": null,
      "rejectionReason": "Needs stronger React skills",
      "appliedAt": "2026-12-19T09:30:00.000Z",
      "updatedAt": "2026-12-19T10:05:00.000Z",
      "student": {
        "id": "…", "name": "Rahul Verma", "registrationNumber": "27BE001", "email": "rahul.verma@example.com",
        "department": { "id": "…", "name": "Civil Engineering" }, "degree": "B.E", "batch": 2027,
        "cgpa": 8.5, "backlogs": 0, "hasResume": false
      }
    }
  ]
}
```

- `applicants[].id` is the application id, for [Update an application's status](#update-an-applications-status).
- `byDepartment` is sorted by name and `byBatch` newest year first. Students with no department (`departmentId: null`, label `No department`) or batch (`batch: null`, label `Not added`) are grouped last.
- `404` `Job role not found` for a role that is not on the company's posted drives.

### Get a student's profile (recruiter)

```http
GET /api/recruiter/students/:studentId
```

A student who applied to the company: details, qualifications, skills, projects, internships, resume, and their applications to this company only.

```json
{
  "student": {
    "id": "…", "name": "Vikram Singh", "registrationNumber": "27BE003", "email": "vikram.singh@example.com",
    "batch": 2027, "cgpa": 7, "backlogs": 1, "phone": "9812101014", "location": "Kochi",
    "department": { "id": "…", "name": "Civil Engineering" }, "degree": "B.E",
    "resume": { "fileName": "resume.pdf", "fileSize": 268000, "mimeType": "application/pdf", "updatedAt": "…", "uploaded": true, "url": "/api/recruiter/students/…/resume/file" },
    "skills": [{ "id": "…", "skill": "Site Supervision", "category": "Technical", "domain": "Civil", "status": "ACTIVE" }],
    "projects": [{ "id": "…", "title": "…", "projectType": "Academic", "description": "…", "technologies": [{ "id": "…", "skill": "AutoCAD" }] }],
    "internships": [{ "id": "…", "title": "…", "companyName": "…", "startDate": "2026-05-01T00:00:00.000Z", "endDate": null, "description": "…", "isVerified": false }]
  },
  "applications": [
    {
      "id": "…", "status": "SHORTLISTED", "currentRound": null, "rejectionReason": null,
      "appliedAt": "…", "updatedAt": "…",
      "role": { "id": "…", "jobRole": "Frontend Developer" },
      "drive": { "id": "…", "driveDate": "2027-02-04T00:00:00.000Z", "status": "UPCOMING" }
    }
  ]
}
```

- `resume` is `null` when there is none. With `uploaded: true` the PDF is read from `url` ([Download a student's resume](#download-a-students-resume-recruiter)); otherwise `url` is the student's link to a file stored elsewhere.
- Date of birth is not shared with recruiters.
- `404` `Student not found` for a student who has not applied to the company (or only withdrawn applications).

### Download a student's resume (recruiter)

```http
GET /api/recruiter/students/:studentId/resume/file
GET /api/recruiter/students/:studentId/resume/file?download=true
```

The uploaded resume PDF of a student who applied to the company, sent like [Download a resume file](#download-a-resume-file). `404` `Student not found` for other students; `404` `This student has no uploaded resume file` when there is no file.

### Update an application's status

```http
PATCH /api/recruiter/applications/:id
```

```json
{ "status": "REJECTED", "rejectionReason": "Needs stronger React skills" }
```

- `status` (required): `SHORTLISTED`, `SELECTED` or `REJECTED`.
- `rejectionReason` (optional, up to 500 characters): only with `REJECTED` (`400` otherwise). Moving away from `REJECTED` clears the old reason.

Returns `200` with `{ "id", "status", "currentRound", "rejectionReason", "appliedAt", "updatedAt", "studentId", "driveRoleId" }`. `404` `Application not found` for an application outside the company, or a withdrawn one.

When the status changes, the student gets an `APPLICATION_STATUS` [notification](#notifications) at once (live when they are online), naming the job role, the company and the new status, e.g. `You were shortlisted for Frontend Developer at Pixelcraft Studios.` Their Applications screen and dashboard show the new status, and the placement officer screens show the same status. Setting the same status again changes nothing and sends no notification.

## Common response codes

| Status | Meaning |
|---|---|
| `200` | Request succeeded |
| `201` | Record created |
| `400` | Invalid payload, parameter, or enum value |
| `401` | Missing, invalid, expired, or invalidated token |
| `403` | Token is valid but the role is not allowed, or the record belongs to another user |
| `404` | Record not found |
| `409` | Duplicate record, or a change that is no longer allowed (for example editing a sent announcement) |
| `413` | Request body too large |
| `500` | Unexpected server error |
| `502` | An outside service failed (for example Gmail refused the announcement emails) |

Common error response:

```json
{
  "message": "Please log in first to continue."
}
```

Other authentication messages:

```text
Your session has expired. Please log in again.
We could not verify your login. Please log in again.
Your account is inactive. Please contact the administrator.
You do not have permission to access this feature.
```
