const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');

// ASSUMPTION: Portal account APIs are out of scope until the frontend has sign-in workflows.
const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'muslim-hands-backend-'));
process.env.DATABASE_PATH = path.join(testDirectory, 'school.db');
process.env.UPLOADS_DIR = path.join(testDirectory, 'uploads');
process.env.ADMIN_EMAIL = 'test-admin@example.com';
process.env.ADMIN_PASSWORD = 'test-admin-password-2026';
process.env.COOKIE_SECURE = 'false';
process.env.CORS_ALLOWED_ORIGINS = 'https://frontend.example';

const app = require('../server/server');
const { db } = require('../server/db');

let server;
let baseUrl;
let adminCookie;
let csrfToken;

async function request(pathname, { method = 'GET', body, authenticated = false, csrf = false, origin, extraHeaders = {} } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (authenticated && adminCookie) {
    headers.Cookie = adminCookie;
  }
  if (csrf && csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }
  if (origin) {
    headers.Origin = origin;
  }
  Object.assign(headers, extraHeaders);
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;
  return { response, payload };
}

describe('backend API', () => {
  before(async () => {
    server = app.listen(0);
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      });
    }
    db.close();
    fs.rmSync(testDirectory, { recursive: true, force: true });
  });

  it('runs schema migrations and protects administrator routes', async () => {
    assert.deepEqual(
      db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(row => row.version),
      [1, 2]
    );

    const unauthorized = await request('/api/admin/stats');
    assert.equal(unauthorized.response.status, 401);

    const login = await request('/api/admin/login', {
      method: 'POST',
      body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }
    });
    assert.equal(login.response.status, 200);
    assert.equal(login.payload.admin.email, process.env.ADMIN_EMAIL);
    assert.equal(typeof login.payload.csrfToken, 'string');
    assert.match(login.response.headers.get('set-cookie'), /HttpOnly/i);

    adminCookie = login.response.headers.get('set-cookie').split(';', 1)[0];
    csrfToken = login.payload.csrfToken;

    const csrfRejected = await request('/api/admin/students', {
      method: 'POST',
      body: { full_name: 'Should Not Be Stored' },
      authenticated: true
    });
    assert.equal(csrfRejected.response.status, 403);
  });

  it('allows only explicitly configured cross-origin API clients', async () => {
    const allowed = await request('/api/teacher-applications/csrf', {
      method: 'OPTIONS',
      origin: 'https://frontend.example',
      extraHeaders: {
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,x-csrf-token'
      }
    });
    assert.equal(allowed.response.status, 204);
    assert.equal(allowed.response.headers.get('access-control-allow-origin'), 'https://frontend.example');
    assert.equal(allowed.response.headers.get('access-control-allow-credentials'), 'true');

    const blocked = await request('/api/teacher-applications/csrf', {
      method: 'OPTIONS',
      origin: 'https://untrusted.example',
      extraHeaders: { 'Access-Control-Request-Method': 'POST' }
    });
    assert.equal(blocked.response.status, 403);
  });

  it('supports authenticated student CRUD with CSRF protection', async () => {
    const created = await request('/api/admin/students', {
      method: 'POST',
      body: { full_name: 'Test Student', class_name: 'Primary', status: 'active' },
      authenticated: true,
      csrf: true
    });
    assert.equal(created.response.status, 201);

    const listed = await request('/api/admin/students', { authenticated: true });
    assert.equal(listed.response.status, 200);
    assert.equal(listed.payload.items.length, 1);
    assert.equal(listed.payload.items[0].full_name, 'Test Student');

    const updated = await request(`/api/admin/students/${created.payload.id}`, {
      method: 'PATCH',
      body: { status: 'inactive' },
      authenticated: true,
      csrf: true
    });
    assert.equal(updated.response.status, 200);

    const deleted = await request(`/api/admin/students/${created.payload.id}`, {
      method: 'DELETE',
      authenticated: true,
      csrf: true
    });
    assert.equal(deleted.response.status, 200);

    const afterDelete = await request('/api/admin/students', { authenticated: true });
    assert.equal(afterDelete.payload.items.length, 0);
  });

  it('stores public admission enquiries and allows authorized review', async () => {
    const invalid = await request('/api/admissions', { method: 'POST', body: {} });
    assert.equal(invalid.response.status, 400);

    const submitted = await request('/api/admissions', {
      method: 'POST',
      body: {
        guardianName: 'Test Guardian',
        studentName: 'Test Applicant',
        contactNumber: '0000000000',
        email: 'guardian@example.com',
        classApplying: 'Primary'
      }
    });
    assert.equal(submitted.response.status, 201);
    assert.match(submitted.payload.applicationNumber, /^ADM-[A-F0-9]{10}$/);

    const applications = await request('/api/admin/admissions', { authenticated: true });
    assert.equal(applications.response.status, 200);
    assert.equal(applications.payload.items.length, 1);
    assert.equal(applications.payload.items[0].application_number, submitted.payload.applicationNumber);
  });

  it('stores teacher applications, enforces required files, and protects downloads', async () => {
    const fields = {
      fullName: 'Test Teacher',
      fatherName: 'Test Parent',
      dateOfBirth: '1990-01-01',
      gender: 'Prefer not to say',
      phoneNumber: '0000000000',
      whatsAppNumber: '0000000000',
      email: 'teacher@example.com',
      homeAddress: 'Test address',
      educationalQualification: 'Test qualification',
      degreeCertificateDetails: 'Test degree',
      teachingExperience: 'Test experience',
      previousSchoolName: 'Not applicable',
      subjectSpecialization: 'Science',
      classesCanTeach: 'Primary',
      motivation: 'Test motivation'
    };
    const getToken = async () => {
      const response = await fetch(`${baseUrl}/api/teacher-applications/csrf`);
      assert.equal(response.status, 200);
      return (await response.json()).csrfToken;
    };
    const createForm = includeCertificate => {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) form.append(key, value);
      form.append('cvResume', new Blob(['%PDF-test'], { type: 'application/pdf' }), 'resume.pdf');
      form.append('recentPhotograph', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0x00])], { type: 'image/jpeg' }), 'photo.jpg');
      if (includeCertificate) {
        form.append('educationalCertificates', new Blob(['%PDF-certificate'], { type: 'application/pdf' }), 'certificate.pdf');
      }
      return form;
    };

    const missingCertificate = await fetch(`${baseUrl}/api/teacher-applications`, {
      method: 'POST',
      headers: { 'X-CSRF-Token': await getToken() },
      body: createForm(false)
    });
    assert.equal(missingCertificate.status, 400);

    const submitted = await fetch(`${baseUrl}/api/teacher-applications`, {
      method: 'POST',
      headers: { 'X-CSRF-Token': await getToken() },
      body: createForm(true)
    });
    assert.equal(submitted.status, 201);
    const submission = await submitted.json();
    assert.match(submission.applicationId, /^TH-[A-F0-9]{10}$/);

    const applications = await request('/api/admin/teacher-applications', { authenticated: true });
    assert.equal(applications.response.status, 200);
    assert.equal(applications.payload.items.length, 1);
    const application = applications.payload.items[0];
    assert.equal(application.application_number, submission.applicationId);
    assert.equal(application.full_name, fields.fullName);
    assert.equal(application.certificate_count, 1);

    const document = await fetch(`${baseUrl}/api/admin/teacher-applications/${application.id}/documents/cv`, {
      headers: { Cookie: adminCookie }
    });
    assert.equal(document.status, 200);
    assert.match(document.headers.get('content-disposition'), /attachment/);
    await document.arrayBuffer();
  });

  it('requires CSRF for logout and revokes the administrator session', async () => {
    const rejected = await request('/api/admin/logout', {
      method: 'POST',
      authenticated: true
    });
    assert.equal(rejected.response.status, 403);

    const loggedOut = await request('/api/admin/logout', {
      method: 'POST',
      authenticated: true,
      csrf: true
    });
    assert.equal(loggedOut.response.status, 200);
    assert.match(loggedOut.response.headers.get('set-cookie'), /Max-Age=0/);

    const revoked = await request('/api/admin/stats', { authenticated: true });
    assert.equal(revoked.response.status, 401);
  });
});
