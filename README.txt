MUSLIM HANDS SCHOOL OF EXCELLENCE — WEBSITE & ADMIN BACKEND
==========================================================

PROJECT
- Public pages: static HTML, CSS and JavaScript; existing visual design is preserved.
- Backend: Node.js, Express and SQLite.
- Admin dashboard: separate application at /admin/.
- Backend/API setup and security details: see ADMIN_README.md.

RUN LOCALLY
1. Install Node.js LTS.
2. Copy .env.example to .env.
3. Configure ADMIN_EMAIL and a unique ADMIN_PASSWORD of at least 12 characters for a new database.
   Keep COOKIE_SECURE=false for local HTTP development; production mode always requires secure cookies.
4. Run `npm install`, then `npm start`.
5. Open http://localhost:3000/ for the website and http://localhost:3000/admin/ for administration.
6. Run `npm test` for isolated backend API integration tests.

BACKEND FEATURES
- Secure administrator sign-in, persistent HttpOnly sessions, CSRF checks and logout.
- Database management for students, teachers, staff, admissions, teacher applications, enquiries, events, announcements, gallery photos, FAQs, selected page text and school contact settings.
- Public admission and contact forms submit to the API and store submissions in SQLite.
- Teacher applications use a separate record type; uploaded candidate documents are not served from the public static site.
- Contact notification email can be enabled through private SMTP variables in .env.
- Homepage notices, events, teacher profiles, FAQs, gallery photos, contact information and selected page introductions can be managed through the dashboard.
- Dashboard numbers are generated from saved database records. No sample student/staff records are inserted.

IMPORTANT BEFORE PUBLIC DEPLOYMENT
- If this folder already contains a database, change the existing admin password in Admin Dashboard → School Settings before collecting real data.
- Configure HTTPS, COOKIE_SECURE=true and persistent disk storage for both data/ and uploads/.
- Configure and test SMTP if email notifications are required.
- Establish school-approved privacy, retention and backup practices. Add malware scanning before accepting candidate documents.
- Student and parent portal pages remain informational; student/parent accounts, results, fee payments and a production student information system are not implemented.
- Confirm school-specific phone, email, address, calendar, fees, classes and policies before publishing.
- Replace illustrative images with school-approved images and confirm consent/permissions.
- Some existing website statements are placeholders/draft copy and still require school verification.

The backend is for local development and should not be considered production-ready until the deployment checklist in ADMIN_README.md is completed.
