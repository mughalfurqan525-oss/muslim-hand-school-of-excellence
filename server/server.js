require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const nodemailer = require('nodemailer');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { db, seedAdmin } = require('./db');

const app = express();
const port = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';
const cookieSecure = process.env.COOKIE_SECURE === 'true' || isProduction;
const allowedCorsOrigins = new Set(
  (process.env.CORS_ALLOWED_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean)
);
const mailReady = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD && process.env.CONTACT_NOTIFICATION_EMAIL);
const mailer = mailReady ? nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT) || 587,
  secure: process.env.SMTP_SECURE === 'true',
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
}) : null;

app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

seedAdmin();

const SESSION_MS = 8 * 60 * 60 * 1000;
const publicCsrfTokens = new Map();
function sessionCookie(req) {
  const raw = req.headers.cookie || '';
  const match = raw.split(';').map(v => v.trim()).find(v => v.startsWith('mh_admin='));
  const token = match ? match.slice('mh_admin='.length) : '';
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function setSessionCookie(res, id) {
  const parts = [`mh_admin=${id}`, 'HttpOnly', 'SameSite=Strict', 'Path=/'];
  if (cookieSecure) parts.push('Secure');
  parts.push(`Max-Age=${Math.floor(SESSION_MS / 1000)}`);
  res.setHeader('Set-Cookie', parts.join('; '));
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `mh_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${cookieSecure ? '; Secure' : ''}`);
}
function requireAuth(req, res, next) {
  const id = sessionCookie(req);
  const session = id ? db.prepare(`SELECT s.token_hash,s.csrf_hash,s.expires_at,a.id,a.name,a.email,a.role
    FROM admin_sessions s JOIN admins a ON a.id=s.admin_id WHERE s.token_hash=?`).get(hash(id)) : null;
  if (!session || session.expires_at < Date.now()) {
    if (id) db.prepare('DELETE FROM admin_sessions WHERE token_hash=?').run(hash(id));
    return res.status(401).json({ message: 'Authentication required.' });
  }
  db.prepare('UPDATE admin_sessions SET expires_at=? WHERE token_hash=?').run(Date.now() + SESSION_MS, session.token_hash);
  req.session = session;
  req.admin = { id: session.id, name: session.name, email: session.email, role: session.role };
  next();
}
function requireCsrf(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const id = sessionCookie(req);
  const token = req.get('X-CSRF-Token');
  if (!id || !safeEqual(hash(token || ''), req.session?.csrf_hash || '')) {
    return res.status(403).json({ message: 'Invalid security token.' });
  }
  next();
}
function sameOrigin(req, res, next) {
  const origin = req.get('Origin');
  const isCorsAllowed = origin && allowedCorsOrigins.has(origin);
  if (origin) {
    let parsed;
    try { parsed = new URL(origin); } catch (_) {
      return res.status(403).json({ message: 'Request origin is not allowed.' });
    }
    const isSameOrigin = parsed.host === req.get('host') && parsed.protocol === `${req.protocol}:`;
    if (!isSameOrigin && !isCorsAllowed) {
      return res.status(403).json({ message: 'Request origin is not allowed.' });
    }
  }
  if (req.get('Sec-Fetch-Site') === 'cross-site' && !isCorsAllowed) {
    return res.status(403).json({ message: 'Cross-site requests are not allowed.' });
  }
  next();
}
function cors(req, res, next) {
  const origin = req.get('Origin');
  if (origin && allowedCorsOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.vary('Origin');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Accept, Content-Type, X-CSRF-Token');
      return res.sendStatus(204);
    }
  }
  next();
}
function sanitize(value, max = 300) {
  return typeof value === 'string' ? value.replace(/[<>]/g, '').trim().slice(0, max) : '';
}
function validEmail(value) {
  return !value || (typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
}
function validHttpUrl(value) {
  if (!value) return true;
  try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch (_) { return false; }
}
function cleanBody(body) {
  const output = {};
  for (const [key, value] of Object.entries(body || {})) {
    output[key] = typeof value === 'string' ? sanitize(value, 5000) : value;
  }
  return output;
}
function logActivity(action, details = '', adminEmail = '') {
  db.prepare('INSERT INTO activity_log (action,details,admin_email) VALUES (?,?,?)')
    .run(sanitize(action, 100), sanitize(details, 1000), sanitize(adminEmail, 254));
}

const publicLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
app.use('/api/', publicLimiter);
app.use('/api/', cors);
app.use('/api/', sameOrigin);

app.post('/api/admin/login', loginLimiter, (req, res) => {
  const email = sanitize(req.body.email, 254).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!email || password.length < 8) return res.status(400).json({ message: 'Enter a valid email and password.' });
  const admin = db.prepare('SELECT * FROM admins WHERE email = ?').get(email);
  if (!admin || !bcrypt.compareSync(password, admin.password_hash)) {
    return res.status(401).json({ message: 'Invalid email or password.' });
  }
  const id = crypto.randomBytes(32).toString('hex');
  const csrf = crypto.randomBytes(32).toString('hex');
  db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO admin_sessions (token_hash,admin_id,csrf_hash,expires_at) VALUES (?,?,?,?)')
    .run(hash(id), admin.id, hash(csrf), Date.now() + SESSION_MS);
  setSessionCookie(res, id);
  logActivity('admin_login', 'Administrator signed in', admin.email);
  res.json({ admin: { id: admin.id, name: admin.name, email: admin.email, role: admin.role }, csrfToken: csrf });
});
app.post('/api/admin/logout', requireAuth, requireCsrf, (req, res) => {
  const id = sessionCookie(req);
  db.prepare('DELETE FROM admin_sessions WHERE token_hash=?').run(hash(id));
  clearSessionCookie(res);
  logActivity('admin_logout', 'Administrator signed out', req.admin.email);
  res.json({ ok: true });
});
app.get('/api/admin/session', requireAuth, (req, res) => {
  const csrf = crypto.randomBytes(32).toString('hex');
  db.prepare('UPDATE admin_sessions SET csrf_hash=? WHERE token_hash=?')
    .run(hash(csrf), req.session.token_hash);
  res.json({ admin: req.admin, csrfToken: csrf });
});
app.post('/api/admin/password', requireAuth, requireCsrf, (req, res) => {
  const currentPassword = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';
  if (newPassword.length < 12 || newPassword.length > 200) {
    return res.status(400).json({ message: 'New password must be between 12 and 200 characters.' });
  }
  const admin = db.prepare('SELECT password_hash FROM admins WHERE id=?').get(req.admin.id);
  if (!admin || !bcrypt.compareSync(currentPassword, admin.password_hash)) {
    return res.status(401).json({ message: 'Current password is incorrect.' });
  }
  db.prepare('UPDATE admins SET password_hash=? WHERE id=?').run(bcrypt.hashSync(newPassword, 12), req.admin.id);
  db.prepare('DELETE FROM admin_sessions WHERE admin_id=? AND token_hash!=?').run(req.admin.id, req.session.token_hash);
  logActivity('admin_password_changed', 'Administrator password changed', req.admin.email);
  res.json({ ok: true });
});

app.post('/api/admissions', (req, res) => {
  const b = cleanBody(req.body);
  if (!b.guardianName || !b.studentName || !b.contactNumber) {
    return res.status(400).json({ message: 'Guardian name, student name and contact number are required.' });
  }
  if (!validEmail(b.email) || b.guardianName.length > 160 || b.studentName.length > 160 || b.contactNumber.length > 40 ||
      b.fatherName?.length > 160 || b.address?.length > 1000 || b.previousSchool?.length > 200) {
    return res.status(400).json({ message: 'One or more admission fields are invalid or too long.' });
  }
  const applicationNumber = `ADM-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const result = db.prepare(`INSERT INTO admissions
    (application_number,guardian_name,student_name,contact_number,email,class_applying,contact_method,message,father_name,address,previous_school)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(applicationNumber, b.guardianName, b.studentName, b.contactNumber, b.email || '', b.classApplying || '', b.contactMethod || '', b.message || '', b.fatherName || '', b.address || '', b.previousSchool || '');
  logActivity('admission_submitted', `Application ${applicationNumber}`);
  res.status(201).json({ id: result.lastInsertRowid, applicationNumber });
});

app.post('/api/enquiries', (req, res) => {
  const b = cleanBody(req.body);
  if (!b.name || !b.message) return res.status(400).json({ message: 'Name and message are required.' });
  if (!validEmail(b.email) || b.name.length > 160 || b.phone?.length > 40 || b.subject?.length > 200 || b.message.length > 5000) {
    return res.status(400).json({ message: 'One or more enquiry fields are invalid or too long.' });
  }
  const result = db.prepare(`INSERT INTO enquiries (name,email,phone,subject,message) VALUES (?,?,?,?,?)`)
    .run(b.name, b.email || '', b.phone || '', b.subject || '', b.message);
  logActivity('enquiry_submitted', `Enquiry #${result.lastInsertRowid}`);
  let notificationSent = false;
  if (mailer) {
    mailer.sendMail({
      from: process.env.SMTP_USER,
      to: process.env.CONTACT_NOTIFICATION_EMAIL,
      subject: `New school enquiry: ${b.subject || 'Website contact'}`,
      text: `Name: ${b.name}\nEmail: ${b.email || 'Not provided'}\nPhone: ${b.phone || 'Not provided'}\n\nMessage:\n${b.message}`
    }).then(() => {}).catch(error => {
      console.error('Contact notification email could not be sent.', error);
    });
    notificationSent = true;
  }
  res.status(201).json({ id: result.lastInsertRowid, notificationConfigured: notificationSent });
});

const uploadsDir = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(__dirname, '..', 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });
const upload = multer({
  dest: uploadsDir,
  limits: { fileSize: 5 * 1024 * 1024, files: 12 },
  fileFilter(req, file, cb) {
    const allowed = new Set([
      'application/pdf', 'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/jpeg', 'image/png', 'image/webp'
    ]);
    cb(allowed.has(file.mimetype) ? null : Object.assign(new Error('Unsupported file type.'), { status: 400 }), allowed.has(file.mimetype));
  }
});
const imageUpload = multer({
  dest: uploadsDir,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter(req, file, cb) {
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    cb(allowed.has(file.mimetype) ? null : Object.assign(new Error('Unsupported image type.'), { status: 400 }), allowed.has(file.mimetype));
  }
});
function fileMatchesMime(file) {
  const buffer = Buffer.alloc(12);
  const fd = fs.openSync(file.path, 'r');
  try { fs.readSync(fd, buffer, 0, buffer.length, 0); } finally { fs.closeSync(fd); }
  if (file.mimetype === 'image/jpeg') return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (file.mimetype === 'image/png') return buffer.toString('hex', 0, 8) === '89504e470d0a1a0a';
  if (file.mimetype === 'image/webp') return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  if (file.mimetype === 'application/pdf') return buffer.toString('ascii', 0, 5) === '%PDF-';
  if (file.mimetype === 'application/msword') return buffer.toString('hex', 0, 4) === 'd0cf11e0';
  if (file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    return buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  }
  return false;
}
function removeUploadedFiles(files) {
  for (const file of files || []) if (file?.path) fs.rmSync(file.path, { force: true });
}

app.get('/api/teacher-applications/csrf', (req, res) => {
  for (const [token, expiry] of publicCsrfTokens) if (expiry < Date.now()) publicCsrfTokens.delete(token);
  const csrfToken = crypto.randomBytes(32).toString('hex');
  publicCsrfTokens.set(hash(csrfToken), Date.now() + 10 * 60 * 1000);
  res.json({ csrfToken });
});
app.post('/api/teacher-applications', upload.fields([
  { name: 'cvResume', maxCount: 1 },
  { name: 'educationalCertificates', maxCount: 10 },
  { name: 'recentPhotograph', maxCount: 1 }
]), (req, res) => {
  const uploaded = Object.values(req.files || {}).flat();
  if (uploaded.some(file => !fileMatchesMime(file))) {
    removeUploadedFiles(uploaded);
    return res.status(400).json({ message: 'A file does not match its declared type.' });
  }
  const csrfToken = req.get('X-CSRF-Token') || '';
  const csrfExpiry = publicCsrfTokens.get(hash(csrfToken));
  publicCsrfTokens.delete(hash(csrfToken));
  if (!csrfExpiry || csrfExpiry < Date.now()) {
    removeUploadedFiles(uploaded);
    return res.status(403).json({ message: 'Your form security token expired. Refresh the form and try again.' });
  }
  const b = cleanBody(req.body);
  const required = ['fullName', 'fatherName', 'dateOfBirth', 'gender', 'phoneNumber', 'whatsAppNumber', 'email', 'homeAddress', 'educationalQualification', 'degreeCertificateDetails', 'teachingExperience', 'previousSchoolName', 'subjectSpecialization', 'classesCanTeach', 'motivation'];
  if (required.some(key => !b[key])) {
    removeUploadedFiles(uploaded);
    return res.status(400).json({ message: 'Complete all required fields.' });
  }
  if (!req.files?.cvResume?.[0] || !req.files?.educationalCertificates?.length || !req.files?.recentPhotograph?.[0]) {
    removeUploadedFiles(uploaded);
    return res.status(400).json({ message: 'CV, at least one educational certificate and a photograph are required.' });
  }
  if (!validEmail(b.email) || new Date(b.dateOfBirth) > new Date() || Number.isNaN(Date.parse(b.dateOfBirth))) {
    removeUploadedFiles(uploaded);
    return res.status(400).json({ message: 'Enter a valid email address and date of birth.' });
  }
  const applicationNumber = `TH-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  let result;
  try {
  result = db.prepare(`INSERT INTO teacher_applications
    (application_number,full_name,father_name,date_of_birth,gender,phone,whatsapp,email,home_address,qualification,degree_details,experience,previous_school,subject,classes_can_teach,motivation,cv_path,certificate_paths,photo_path)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    applicationNumber, b.fullName, b.fatherName, b.dateOfBirth, b.gender, b.phoneNumber, b.whatsAppNumber,
    b.email, b.homeAddress, b.educationalQualification, b.degreeCertificateDetails, b.teachingExperience,
    b.previousSchoolName, b.subjectSpecialization, b.classesCanTeach, b.motivation,
    req.files.cvResume[0].path,
    JSON.stringify((req.files.educationalCertificates || []).map(file => file.path)),
    req.files.recentPhotograph[0].path
  );
  } catch (error) {
    for (const files of Object.values(req.files || {})) {
      for (const file of files) fs.rmSync(file.path, { force: true });
    }
    throw error;
  }
  logActivity('teacher_application_submitted', `Application ${applicationNumber}`);
  res.status(201).json({ applicationId: applicationNumber, id: result.lastInsertRowid });
});

app.use('/api/admin', requireAuth, requireCsrf);

app.get('/api/admin/stats', (req, res) => {
  const count = table => db.prepare(`SELECT COUNT(*) AS value FROM ${table}`).get().value;
  const pendingAdmissions = db.prepare("SELECT COUNT(*) AS value FROM admissions WHERE status IN ('pending','submitted')").get().value;
  const pendingTeacherApplications = db.prepare("SELECT COUNT(*) AS value FROM teacher_applications WHERE status IN ('submitted','under_review')").get().value;
  const totalEnquiries = count('enquiries');
  const recentActivities = db.prepare('SELECT action,details,admin_email,created_at FROM activity_log ORDER BY id DESC LIMIT 8').all();
  const admissionsByStatus = db.prepare('SELECT status,COUNT(*) AS value FROM admissions GROUP BY status').all();
  const monthlyAdmissions = db.prepare(`SELECT substr(created_at,1,7) AS month, COUNT(*) AS value
    FROM admissions WHERE created_at >= date('now','-12 months') GROUP BY month ORDER BY month`).all();
  res.json({
    students: count('students'), teachers: count('teachers'), staff: count('staff'),
    admissions: count('admissions'), pendingAdmissions, pendingApplications: pendingTeacherApplications,
    enquiries: totalEnquiries, recentActivities, admissionsByStatus, monthlyAdmissions
  });
});

const publicSettingKeys = new Set(['school_name', 'contact_phone', 'contact_email', 'school_address', 'office_hours', 'maps_embed_url', 'announcement_text']);
app.get('/api/content/settings', (req, res) => {
  const rows = db.prepare(`SELECT key,value FROM settings WHERE key IN (${[...publicSettingKeys].map(() => '?').join(',')})`)
    .all(...publicSettingKeys);
  res.json({ settings: Object.fromEntries(rows.map(row => [row.key, row.value])) });
});
app.get('/api/admin/settings', (req, res) => {
  const rows = db.prepare('SELECT key,value,updated_at FROM settings ORDER BY key').all();
  res.json({ settings: Object.fromEntries(rows.map(row => [row.key, { value: row.value, updatedAt: row.updated_at }])) });
});
app.put('/api/admin/settings', (req, res) => {
  const values = req.body?.settings;
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    return res.status(400).json({ message: 'Provide a settings object.' });
  }
  const update = db.prepare(`INSERT INTO settings (key,value,updated_at) VALUES (?,?,CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP`);
  const transaction = db.transaction(entries => {
    for (const [key, value] of entries) {
      if (!publicSettingKeys.has(key) || typeof value !== 'string' || value.length > 1000) {
        throw Object.assign(new Error(`Invalid setting: ${key}`), { status: 400 });
      }
      if (key === 'contact_email' && value && !validEmail(value)) {
        throw Object.assign(new Error('Enter a valid contact email address.'), { status: 400 });
      }
      if (key === 'maps_embed_url' && value) {
        let parsed;
        try { parsed = new URL(value); } catch (_) {}
        if (!parsed || parsed.protocol !== 'https:' || parsed.hostname !== 'www.google.com' || !parsed.pathname.startsWith('/maps/embed')) {
          throw Object.assign(new Error('The map URL must be a secure Google Maps embed URL.'), { status: 400 });
        }
      }
      update.run(key, sanitize(value, 1000));
    }
  });
  transaction(Object.entries(values));
  logActivity('site_settings_updated', 'Public school contact settings updated', req.admin.email);
  res.json({ ok: true });
});

app.get('/api/admin/pages', (req, res) => {
  res.json({ items: db.prepare('SELECT * FROM page_content ORDER BY page_slug,content_key').all() });
});
app.post('/api/admin/pages', (req, res) => {
  const b = cleanBody(req.body);
  if (!/^[a-z0-9-]{1,60}$/.test(b.page_slug || '') || !/^[a-z0-9_-]{1,80}$/.test(b.content_key || '') || !b.content) {
    return res.status(400).json({ message: 'Provide a valid page slug, content key and content.' });
  }
  const result = db.prepare(`INSERT INTO page_content (page_slug,content_key,content) VALUES (?,?,?)
    ON CONFLICT(page_slug,content_key) DO UPDATE SET content=excluded.content,updated_at=CURRENT_TIMESTAMP`)
    .run(b.page_slug, b.content_key, sanitize(b.content, 5000));
  logActivity('page_content_updated', `${b.page_slug}/${b.content_key}`, req.admin.email);
  res.status(201).json({ id: result.lastInsertRowid || 0 });
});
app.patch('/api/admin/pages/:id', (req, res) => {
  const id = Number(req.params.id);
  const b = cleanBody(req.body);
  if (!Number.isInteger(id) || id < 1 || !b.content) return res.status(400).json({ message: 'Provide a valid content record and text.' });
  const result = db.prepare('UPDATE page_content SET content=?,updated_at=CURRENT_TIMESTAMP WHERE id=?')
    .run(sanitize(b.content, 5000), id);
  if (!result.changes) return res.status(404).json({ message: 'Content record not found.' });
  logActivity('page_content_updated', `Page content #${id}`, req.admin.email);
  res.json({ ok: true });
});
app.delete('/api/admin/pages/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: 'Invalid content ID.' });
  const result = db.prepare('DELETE FROM page_content WHERE id=?').run(id);
  if (!result.changes) return res.status(404).json({ message: 'Content record not found.' });
  logActivity('page_content_deleted', `Page content #${id}`, req.admin.email);
  res.json({ ok: true });
});
app.get('/api/content/pages/:slug', (req, res) => {
  if (!/^[a-z0-9-]{1,60}$/.test(req.params.slug)) return res.status(400).json({ message: 'Invalid page slug.' });
  const rows = db.prepare('SELECT content_key,content FROM page_content WHERE page_slug=?').all(req.params.slug);
  res.json({ content: Object.fromEntries(rows.map(row => [row.content_key, row.content])) });
});

function crudRoutes(resource, table, allowedFields) {
  app.get(`/api/admin/${resource}`, (req, res) => {
    const search = sanitize(req.query.search || '', 100);
    const status = sanitize(req.query.status || '', 100);
    let sql = `SELECT id,${Object.keys(allowedFields).join(',')},created_at FROM ${table}`;
    const conditions = [];
    const params = [];
    if (search) {
      const haystack = Object.keys(allowedFields).filter(key => allowedFields[key] === 'text').map(key => `COALESCE(${key}, '')`);
      if (haystack.length) {
        conditions.push(`(${haystack.map(field => `${field} LIKE ?`).join(' OR ')})`);
        haystack.forEach(() => params.push(`%${search}%`));
      }
    }
    if (status && Object.prototype.hasOwnProperty.call(allowedFields, 'status')) {
      conditions.push('status = ?');
      params.push(status);
    }
    if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
    sql += ' ORDER BY id DESC LIMIT 300';
    res.json({ items: db.prepare(sql).all(...params) });
  });
  app.post(`/api/admin/${resource}`, (req, res) => {
    const b = cleanBody(req.body);
    const fields = Object.keys(allowedFields).filter(key => b[key] !== undefined);
    if (!fields.length) return res.status(400).json({ message: 'No valid fields supplied.' });
    const required = {
      students: ['full_name'], teachers: ['full_name'], staff: ['full_name'],
      events: ['title', 'event_date'], announcements: ['title', 'content'], faqs: ['question', 'answer']
    }[resource] || [];
    if (required.some(key => !b[key] || (typeof b[key] === 'string' && !b[key].trim()))) {
      return res.status(400).json({ message: 'Complete all required fields.' });
    }
    if (b.email && !validEmail(b.email)) return res.status(400).json({ message: 'Enter a valid email address.' });
    if (b.event_date && !/^\d{4}-\d{2}-\d{2}$/.test(b.event_date)) return res.status(400).json({ message: 'Enter an event date in YYYY-MM-DD format.' });
    if (b.image_url && !validHttpUrl(b.image_url)) return res.status(400).json({ message: 'Event image must use a valid HTTP or HTTPS URL.' });
    const allowedStatuses = {
      students: ['active', 'inactive'], teachers: ['active', 'inactive'], staff: ['active', 'inactive'],
      events: ['upcoming', 'completed', 'cancelled']
    }[resource];
    if (allowedStatuses && b.status && !allowedStatuses.includes(b.status)) return res.status(400).json({ message: 'Invalid status.' });
    if (['announcements', 'faqs'].includes(resource) && b.active !== undefined && ![0, 1, '0', '1'].includes(b.active)) {
      return res.status(400).json({ message: 'Visibility must be active or inactive.' });
    }
    const result = db.prepare(`INSERT INTO ${table} (${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`)
      .run(...fields.map(key => b[key]));
    logActivity(`${resource}_created`, `${resource} #${result.lastInsertRowid}`, req.admin.email);
    res.status(201).json({ id: result.lastInsertRowid });
  });
  app.patch(`/api/admin/${resource}/:id`, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: 'Invalid ID.' });
    const b = cleanBody(req.body);
    const fields = Object.keys(allowedFields).filter(key => b[key] !== undefined);
    if (!fields.length) return res.status(400).json({ message: 'No valid fields supplied.' });
    if (b.email && !validEmail(b.email)) return res.status(400).json({ message: 'Enter a valid email address.' });
    if (b.event_date && !/^\d{4}-\d{2}-\d{2}$/.test(b.event_date)) return res.status(400).json({ message: 'Enter an event date in YYYY-MM-DD format.' });
    if (b.image_url && !validHttpUrl(b.image_url)) return res.status(400).json({ message: 'Event image must use a valid HTTP or HTTPS URL.' });
    const allowedStatuses = {
      students: ['active', 'inactive'], teachers: ['active', 'inactive'], staff: ['active', 'inactive'],
      events: ['upcoming', 'completed', 'cancelled']
    }[resource];
    if (allowedStatuses && b.status && !allowedStatuses.includes(b.status)) return res.status(400).json({ message: 'Invalid status.' });
    if (['announcements', 'faqs'].includes(resource) && b.active !== undefined && ![0, 1, '0', '1'].includes(b.active)) {
      return res.status(400).json({ message: 'Visibility must be active or inactive.' });
    }
    const result = db.prepare(`UPDATE ${table} SET ${fields.map(key => `${key} = ?`).join(',')} WHERE id = ?`)
      .run(...fields.map(key => b[key]), id);
    if (!result.changes) return res.status(404).json({ message: 'Record not found.' });
    logActivity(`${resource}_updated`, `${resource} #${id}`, req.admin.email);
    res.json({ ok: true });
  });
  app.delete(`/api/admin/${resource}/:id`, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: 'Invalid ID.' });
    const storedFile = resource === 'teachers'
      ? db.prepare('SELECT photo_path AS path FROM teachers WHERE id=?').get(id)
      : resource === 'events'
        ? db.prepare('SELECT image_path AS path FROM events WHERE id=?').get(id)
        : null;
    const result = db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    if (!result.changes) return res.status(404).json({ message: 'Record not found.' });
    if (storedFile?.path && fs.existsSync(storedFile.path)) fs.rmSync(storedFile.path, { force: true });
    logActivity(`${resource}_deleted`, `${resource} #${id}`, req.admin.email);
    res.json({ ok: true });
  });
}

crudRoutes('students', 'students', {
  admission_number: 'text', full_name: 'text', guardian_name: 'text', email: 'text',
  phone: 'text', class_name: 'text', section: 'text', status: 'text'
});
crudRoutes('teachers', 'teachers', {
  full_name: 'text', email: 'text', phone: 'text', subject: 'text', qualification: 'text', status: 'text'
});
app.post('/api/admin/teachers/:id/photo', imageUpload.single('image'), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1 || !req.file || !fileMatchesMime(req.file)) {
    if (req.file) fs.rmSync(req.file.path, { force: true });
    return res.status(400).json({ message: 'Select a valid JPEG, PNG or WebP photograph.' });
  }
  const teacher = db.prepare('SELECT photo_path FROM teachers WHERE id=?').get(id);
  if (!teacher) {
    fs.rmSync(req.file.path, { force: true });
    return res.status(404).json({ message: 'Teacher not found.' });
  }
  db.prepare('UPDATE teachers SET photo_path=?,photo_mime=? WHERE id=?').run(req.file.path, req.file.mimetype, id);
  if (teacher.photo_path && fs.existsSync(teacher.photo_path)) fs.rmSync(teacher.photo_path, { force: true });
  logActivity('teacher_photo_updated', `Teacher #${id}`, req.admin.email);
  res.json({ ok: true, photo: `/api/content/teachers/${id}/photo` });
});
crudRoutes('staff', 'staff', {
  full_name: 'text', email: 'text', phone: 'text', department: 'text', role: 'text', status: 'text'
});
crudRoutes('events', 'events', {
  title: 'text', description: 'text', event_date: 'text', category: 'text', image_url: 'text', status: 'text'
});
crudRoutes('announcements', 'announcements', {
  title: 'text', content: 'text', active: 'number'
});
crudRoutes('faqs', 'faqs', {
  question: 'text', answer: 'text', display_order: 'number', active: 'number'
});

app.get('/api/admin/admissions', (req, res) => {
  const search = sanitize(req.query.search || '', 100);
  const status = sanitize(req.query.status || '', 100);
  let sql = 'SELECT * FROM admissions';
  const conditions = [];
  const params = [];
  if (search) {
    conditions.push('(guardian_name LIKE ? OR student_name LIKE ? OR application_number LIKE ? OR contact_number LIKE ?)');
    params.push(...[1, 2, 3, 4].map(() => `%${search}%`));
  }
  if (status) { conditions.push('status = ?'); params.push(status); }
  if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
  sql += ' ORDER BY id DESC';
  res.json({ items: db.prepare(sql).all(...params) });
});
app.patch('/api/admin/admissions/:id/status', (req, res) => {
  const status = sanitize(req.body.status, 30);
  if (!['pending', 'approved', 'rejected', 'under_review'].includes(status)) return res.status(400).json({ message: 'Invalid status.' });
  const result = db.prepare('UPDATE admissions SET status = ? WHERE id = ?').run(status, Number(req.params.id));
  if (!result.changes) return res.status(404).json({ message: 'Application not found.' });
  logActivity('admission_status_changed', `Admission #${req.params.id} changed to ${status}`, req.admin.email);
  res.json({ ok: true });
});

app.get('/api/admin/enquiries', (req, res) => {
  const search = sanitize(req.query.search || '', 100);
  const status = sanitize(req.query.status || '', 100);
  let sql = 'SELECT * FROM enquiries';
  const conditions = [];
  const params = [];
  if (search) {
    conditions.push('(name LIKE ? OR email LIKE ? OR phone LIKE ? OR subject LIKE ? OR message LIKE ?)');
    params.push(...[1, 2, 3, 4, 5].map(() => `%${search}%`));
  }
  if (status) { conditions.push('status = ?'); params.push(status); }
  if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
  sql += ' ORDER BY id DESC';
  res.json({ items: db.prepare(sql).all(...params) });
});
app.delete('/api/admin/enquiries/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: 'Invalid enquiry ID.' });
  const result = db.prepare('DELETE FROM enquiries WHERE id=?').run(id);
  if (!result.changes) return res.status(404).json({ message: 'Enquiry not found.' });
  logActivity('enquiry_deleted', `Enquiry #${id}`, req.admin.email);
  res.json({ ok: true });
});
app.patch('/api/admin/enquiries/:id/status', (req, res) => {
  const status = sanitize(req.body.status, 30);
  if (!['pending', 'reviewed', 'resolved'].includes(status)) return res.status(400).json({ message: 'Invalid status.' });
  const result = db.prepare('UPDATE enquiries SET status = ? WHERE id = ?').run(status, Number(req.params.id));
  if (!result.changes) return res.status(404).json({ message: 'Enquiry not found.' });
  logActivity('enquiry_status_changed', `Enquiry #${req.params.id} changed to ${status}`, req.admin.email);
  res.json({ ok: true });
});

app.get('/api/admin/teacher-applications', (req, res) => {
  const search = sanitize(req.query.search || '', 100);
  const status = sanitize(req.query.status || '', 100);
  let sql = `SELECT id,application_number,full_name,father_name,date_of_birth,gender,phone,whatsapp,email,home_address,
    qualification,degree_details,experience,previous_school,subject,classes_can_teach,motivation,status,created_at,
    (CASE WHEN cv_path IS NOT NULL AND cv_path != '' THEN 1 ELSE 0 END) AS has_cv,
    (CASE WHEN photo_path IS NOT NULL AND photo_path != '' THEN 1 ELSE 0 END) AS has_photo,
    certificate_paths FROM teacher_applications`;
  const conditions = [];
  const params = [];
  if (search) {
    conditions.push('(full_name LIKE ? OR email LIKE ? OR subject LIKE ? OR application_number LIKE ?)');
    params.push(...[1, 2, 3, 4].map(() => `%${search}%`));
  }
  if (status) { conditions.push('status = ?'); params.push(status); }
  if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
  sql += ' ORDER BY id DESC';
  const items = db.prepare(sql).all(...params).map(item => {
    let certificateCount = 0;
    try { certificateCount = JSON.parse(item.certificate_paths || '[]').length; } catch (_) {}
    delete item.certificate_paths;
    return { ...item, certificate_count: certificateCount };
  });
  res.json({ items });
});
app.patch('/api/admin/teacher-applications/:id/status', (req, res) => {
  const status = sanitize(req.body.status, 30);
  if (!['submitted', 'under_review', 'shortlisted', 'interview', 'offer', 'rejected'].includes(status)) return res.status(400).json({ message: 'Invalid status.' });
  const result = db.prepare('UPDATE teacher_applications SET status = ? WHERE id = ?').run(status, Number(req.params.id));
  if (!result.changes) return res.status(404).json({ message: 'Application not found.' });
  logActivity('teacher_application_status_changed', `Teacher application #${req.params.id} changed to ${status}`, req.admin.email);
  res.json({ ok: true });
});
app.get('/api/admin/teacher-applications/:id/documents/:document', (req, res) => {
  const id = Number(req.params.id);
  const application = db.prepare('SELECT cv_path,certificate_paths,photo_path FROM teacher_applications WHERE id=?').get(id);
  if (!application) return res.status(404).json({ message: 'Application not found.' });
  let filePath;
  if (req.params.document === 'cv') filePath = application.cv_path;
  else if (req.params.document === 'photo') filePath = application.photo_path;
  else {
    const match = /^certificate-(\d{1,2})$/.exec(req.params.document);
    if (match) {
      try { filePath = JSON.parse(application.certificate_paths || '[]')[Number(match[1])]; } catch (_) {}
    }
  }
  if (!filePath || !fs.existsSync(filePath)) return res.status(404).json({ message: 'Document not found.' });
  res.setHeader('Cache-Control', 'no-store');
  res.download(path.resolve(filePath), `application-${id}-${req.params.document}`);
});

app.get('/api/content/announcements', (req, res) => {
  res.json({ items: db.prepare('SELECT id,title,content,created_at FROM announcements WHERE active = 1 ORDER BY id DESC').all() });
});
app.get('/api/content/events', (req, res) => {
  res.json({ items: db.prepare("SELECT id,title,description,event_date,category,image_url,status FROM events WHERE status != 'cancelled' ORDER BY event_date ASC LIMIT 100").all() });
});
app.get('/api/content/teachers', (req, res) => {
  const items = db.prepare("SELECT id,full_name,subject,qualification,photo_path FROM teachers WHERE status='active' ORDER BY full_name").all()
    .map(item => ({ ...item, photo: item.photo_path ? `/api/content/teachers/${item.id}/photo` : null, photo_path: undefined }));
  res.json({ items });
});
app.get('/api/content/faqs', (req, res) => {
  res.json({ items: db.prepare('SELECT id,question,answer FROM faqs WHERE active=1 ORDER BY display_order,id').all() });
});
app.get('/api/content/gallery', (req, res) => {
  res.json({ items: db.prepare('SELECT id,title,alt_text,description,display_order FROM gallery_items WHERE active=1 ORDER BY display_order,id DESC').all() });
});
app.get('/api/content/gallery/:id/image', (req, res) => {
  const item = db.prepare('SELECT image_path,image_mime FROM gallery_items WHERE id=? AND active=1').get(Number(req.params.id));
  if (!item || !fs.existsSync(item.image_path)) return res.status(404).json({ message: 'Image not found.' });
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type(item.image_mime || 'application/octet-stream');
  res.sendFile(path.resolve(item.image_path));
});
app.get('/api/content/teachers/:id/photo', (req, res) => {
  const item = db.prepare("SELECT photo_path,photo_mime FROM teachers WHERE id=? AND status='active'").get(Number(req.params.id));
  if (!item?.photo_path || !fs.existsSync(item.photo_path)) return res.status(404).json({ message: 'Photo not found.' });
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type(item.photo_mime || 'application/octet-stream');
  res.sendFile(path.resolve(item.photo_path));
});
app.get('/api/content/events/:id/image', (req, res) => {
  const item = db.prepare('SELECT image_path,image_mime FROM events WHERE id=?').get(Number(req.params.id));
  if (!item?.image_path || !fs.existsSync(item.image_path)) return res.status(404).json({ message: 'Image not found.' });
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type(item.image_mime || 'application/octet-stream');
  res.sendFile(path.resolve(item.image_path));
});
app.get('/api/admin/gallery', (req, res) => {
  const items = db.prepare('SELECT id,title,alt_text,description,active,display_order,created_at FROM gallery_items ORDER BY display_order,id DESC').all()
    .map(item => ({ ...item, image: `/api/admin/gallery/${item.id}/image` }));
  res.json({ items });
});
app.get('/api/admin/gallery/:id/image', (req, res) => {
  const item = db.prepare('SELECT image_path,image_mime FROM gallery_items WHERE id=?').get(Number(req.params.id));
  if (!item || !fs.existsSync(item.image_path)) return res.status(404).json({ message: 'Image not found.' });
  res.setHeader('Cache-Control', 'private, no-store');
  res.type(item.image_mime || 'application/octet-stream');
  res.sendFile(path.resolve(item.image_path));
});
app.post('/api/admin/gallery', imageUpload.single('image'), (req, res) => {
  const b = cleanBody(req.body);
  if (!b.title || !b.alt_text || !req.file || !fileMatchesMime(req.file)) {
    if (req.file) fs.rmSync(req.file.path, { force: true });
    return res.status(400).json({ message: 'Title, accessible alt text and a valid JPEG, PNG or WebP image are required.' });
  }
  const result = db.prepare(`INSERT INTO gallery_items (title,alt_text,description,image_path,image_mime,active,display_order)
    VALUES (?,?,?,?,?,?,?)`).run(b.title, b.alt_text, b.description || '', req.file.path, req.file.mimetype, b.active === '0' ? 0 : 1, Number(b.display_order) || 0);
  logActivity('gallery_item_created', `Gallery item #${result.lastInsertRowid}`, req.admin.email);
  res.status(201).json({ id: result.lastInsertRowid });
});
app.patch('/api/admin/gallery/:id', (req, res) => {
  const id = Number(req.params.id);
  const b = cleanBody(req.body);
  const allowed = ['title', 'alt_text', 'description', 'active', 'display_order'];
  const fields = allowed.filter(key => b[key] !== undefined);
  if (!Number.isInteger(id) || id < 1 || !fields.length) return res.status(400).json({ message: 'Provide a valid image ID and fields.' });
  const values = fields.map(key => key === 'active' || key === 'display_order' ? Number(b[key]) : sanitize(b[key], 1000));
  const result = db.prepare(`UPDATE gallery_items SET ${fields.map(key => `${key}=?`).join(',')} WHERE id=?`).run(...values, id);
  if (!result.changes) return res.status(404).json({ message: 'Gallery item not found.' });
  logActivity('gallery_item_updated', `Gallery item #${id}`, req.admin.email);
  res.json({ ok: true });
});
app.delete('/api/admin/gallery/:id', (req, res) => {
  const id = Number(req.params.id);
  const item = db.prepare('SELECT image_path FROM gallery_items WHERE id=?').get(id);
  if (!item) return res.status(404).json({ message: 'Gallery item not found.' });
  db.prepare('DELETE FROM gallery_items WHERE id=?').run(id);
  if (item.image_path && fs.existsSync(item.image_path)) fs.rmSync(item.image_path, { force: true });
  logActivity('gallery_item_deleted', `Gallery item #${id}`, req.admin.email);
  res.json({ ok: true });
});

const projectRoot = path.join(__dirname, '..');
const publicPages = new Set([
  'about.html', 'academics.html', 'admission-form.html', 'admissions.html', 'classes.html',
  'contact.html', 'events.html', 'faqs.html', 'gallery.html', 'index.html', 'parent-portal.html',
  'principal.html', 'student-portal.html', 'teacher-application.html', 'teacher-careers.html', 'teachers.html'
]);
app.use('/admin', express.static(path.join(projectRoot, 'admin'), { index: 'index.html', dotfiles: 'deny' }));
app.use('/assets', express.static(path.join(projectRoot, 'assets'), { dotfiles: 'deny', fallthrough: true }));
app.use('/imag', express.static(path.join(projectRoot, 'imag'), { dotfiles: 'deny', fallthrough: true }));
app.get('/', (req, res) => res.sendFile(path.join(projectRoot, 'index.html')));
app.get('/teacher-applications-admin.html', (req, res) => res.redirect(302, '/admin/'));
app.use((req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method)) return next();
  const name = path.basename(req.path);
  if (req.path === `/${name}` && publicPages.has(name)) {
    return res.sendFile(path.join(projectRoot, name));
  }
  if (['/style.css', '/home.css', '/script.js'].includes(req.path)) {
    return res.sendFile(path.join(projectRoot, req.path.slice(1)));
  }
  next();
});

app.use((req, res) => res.status(404).json({ message: 'Not found.' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ message: err.code === 'LIMIT_FILE_SIZE' ? 'A file exceeds the 5 MB limit.' : 'An unexpected server error occurred.' });
});

if (require.main === module) {
  app.listen(port, () => {
    console.log(`Muslim Hands administration server running at http://localhost:${port}`);
    console.log(`Public website: http://localhost:${port}`);
    console.log(`Admin dashboard: http://localhost:${port}/admin/`);
  });
}

module.exports = app;
