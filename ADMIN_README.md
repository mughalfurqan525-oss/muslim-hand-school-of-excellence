# Muslim Hands School Administration

The public website remains static HTML, CSS and JavaScript. Express serves its existing pages and exposes a SQLite-backed API. The separate administrator application lives in `admin/`.

## Local setup

1. Install Node.js LTS.
2. Copy `.env.example` to `.env`.
3. For a fresh database, set `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` with at least 12 characters. The first admin is created during server startup. For an existing database, use **School Settings → Change administrator password**.
4. Keep `COOKIE_SECURE=false` for local HTTP development; production mode always enables secure cookies.
5. Run `npm install`, then `npm start`.
6. Open `http://localhost:3000/admin/`; the public website is at `http://localhost:3000/`.

Database: `data/school.db`. Uploads are stored in `uploads/`, which is not served as a public static directory. Both paths are ignored by Git.
Set optional `DATABASE_PATH` or `UPLOADS_DIR` values in `.env` to use persistent storage outside the project directory. SQLite schema upgrades are tracked in `schema_migrations` and applied automatically at startup.

Run `npm test` to execute isolated API integration tests. Tests use temporary database and upload directories and do not touch the school database.

## Admin modules

The dashboard manages students, teachers and teacher profile photos, staff, student admissions, private teacher applications and documents, enquiries, events, announcements, gallery images, FAQs, selected page text and public school settings. Dashboard statistics use database counts; no student or staff data is seeded.

## API summary

Public:

- `POST /api/admissions`
- `POST /api/enquiries`
- `GET /api/teacher-applications/csrf`
- `POST /api/teacher-applications` (multipart upload)
- `GET /api/content/{announcements,events,teachers,faqs,gallery,settings}`
- `GET /api/content/pages/:slug`
- Public images: `GET /api/content/gallery/:id/image`, `/api/content/teachers/:id/photo`, `/api/content/events/:id/image`

Authenticated admin:

- `POST /api/admin/login`, `POST /api/admin/logout`, `GET /api/admin/session`
- `POST /api/admin/password`
- `GET /api/admin/stats`
- CRUD APIs under `/api/admin/{students,teachers,staff,events,announcements,faqs}`
- `GET /api/admin/{admissions,enquiries,teacher-applications,gallery,pages,settings}`
- Status, upload, update and delete routes are implemented for the relevant modules.

Admin sessions use an HttpOnly, SameSite=Strict cookie persisted in SQLite. Include the `X-CSRF-Token` returned by login/session on every state-changing admin API request. Same-origin request checks, request limits, Helmet headers, input checks and private document download routes are enabled. Cross-origin API access is disabled unless exact frontend origins are listed in `CORS_ALLOWED_ORIGINS` as a comma-separated allowlist; do not use `*` with credentials. Public teacher uploads are limited by size and detected file signatures; this is not a substitute for malware scanning.

## Contact email

Contact submissions are always saved to SQLite. To send an email alert, configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` and `CONTACT_NOTIFICATION_EMAIL` in `.env`. Never put SMTP credentials in frontend files.

## Production checklist

- Replace any old/default admin password in an existing database before accepting real data.
- Set `COOKIE_SECURE=true`, configure HTTPS, and set `TRUST_PROXY=true` only behind a trusted reverse proxy.
- Back up the SQLite database and uploads, set a retention policy, and use persistent disk storage (ephemeral hosting filesystems will lose data).
- Configure SMTP and test delivery.
- Add malware scanning and a school-approved privacy/data-retention policy before collecting applicant documents or student information.
- Do not treat the informational student/parent portal pages as a real portal; account access/results/fee payment are not implemented.

For deployment, use a Node host with persistent storage or a VPS with HTTPS and backups. On Render/Railway, attach a persistent disk and point the database/upload storage to it before production use.
