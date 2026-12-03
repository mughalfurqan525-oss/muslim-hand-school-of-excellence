const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');

const dataDir = path.join(__dirname, '..', 'data');
const databasePath = process.env.DATABASE_PATH
  ? path.resolve(process.env.DATABASE_PATH)
  : path.join(dataDir, 'school.db');
fs.mkdirSync(path.dirname(databasePath), { recursive: true });
const db = new Database(databasePath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
    csrf_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admission_number TEXT UNIQUE,
    full_name TEXT NOT NULL,
    guardian_name TEXT,
    email TEXT,
    phone TEXT,
    class_name TEXT,
    section TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS teachers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    subject TEXT,
    qualification TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    department TEXT,
    role TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS admissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    application_number TEXT UNIQUE NOT NULL,
    guardian_name TEXT NOT NULL,
    student_name TEXT NOT NULL,
    contact_number TEXT NOT NULL,
    email TEXT,
    class_applying TEXT,
    contact_method TEXT,
    message TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS teacher_applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    application_number TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    father_name TEXT,
    date_of_birth TEXT,
    gender TEXT,
    phone TEXT,
    whatsapp TEXT,
    email TEXT,
    home_address TEXT,
    qualification TEXT,
    degree_details TEXT,
    experience TEXT,
    previous_school TEXT,
    subject TEXT,
    classes_can_teach TEXT,
    motivation TEXT,
    cv_path TEXT,
    certificate_paths TEXT,
    photo_path TEXT,
    status TEXT NOT NULL DEFAULT 'submitted',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS enquiries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    subject TEXT,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    event_date TEXT NOT NULL,
    category TEXT,
    status TEXT NOT NULL DEFAULT 'upcoming',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS faqs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    display_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS gallery_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    alt_text TEXT NOT NULL,
    description TEXT,
    image_path TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    display_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS page_content (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    page_slug TEXT NOT NULL,
    content_key TEXT NOT NULL,
    content TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(page_slug, content_key)
  );
  CREATE TABLE IF NOT EXISTS activity_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    details TEXT,
    admin_email TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

function addColumnIfMissing(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(item => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

const migrations = [
  {
    version: 1,
    up() {
      addColumnIfMissing('teachers', 'photo_path', 'TEXT');
      addColumnIfMissing('teachers', 'photo_mime', 'TEXT');
      addColumnIfMissing('events', 'image_url', 'TEXT');
      addColumnIfMissing('events', 'image_path', 'TEXT');
      addColumnIfMissing('events', 'image_mime', 'TEXT');
      addColumnIfMissing('gallery_items', 'image_mime', 'TEXT');
      addColumnIfMissing('admissions', 'father_name', 'TEXT');
      addColumnIfMissing('admissions', 'address', 'TEXT');
      addColumnIfMissing('admissions', 'previous_school', 'TEXT');
    }
  },
  {
    version: 2,
    up() {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_admin_sessions_expiry ON admin_sessions(expires_at);
        CREATE INDEX IF NOT EXISTS idx_admissions_status_created ON admissions(status, created_at);
        CREATE INDEX IF NOT EXISTS idx_teacher_applications_status_created ON teacher_applications(status, created_at);
        CREATE INDEX IF NOT EXISTS idx_enquiries_status_created ON enquiries(status, created_at);
        CREATE INDEX IF NOT EXISTS idx_students_status_class ON students(status, class_name);
        CREATE INDEX IF NOT EXISTS idx_events_status_date ON events(status, event_date);
        CREATE INDEX IF NOT EXISTS idx_announcements_active ON announcements(active);
        CREATE INDEX IF NOT EXISTS idx_faqs_active_order ON faqs(active, display_order, id);
        CREATE INDEX IF NOT EXISTS idx_gallery_active_order ON gallery_items(active, display_order, id);
      `);
    }
  }
];

for (const migration of migrations) {
  const applied = db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get(migration.version);
  if (!applied) {
    db.transaction(() => {
      migration.up();
      db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(migration.version);
    })();
  }
}

function seedAdmin() {
  const email = (process.env.ADMIN_EMAIL || 'admin@muslimhands.edu').trim().toLowerCase();
  const adminCount = db.prepare('SELECT COUNT(*) AS count FROM admins').get().count;
  const existing = process.env.ADMIN_EMAIL
    ? db.prepare('SELECT id FROM admins WHERE email = ?').get(email)
    : null;
  if (existing || adminCount > 0) return;
  const password = process.env.ADMIN_PASSWORD;
  if (!process.env.ADMIN_EMAIL || !password || password.length < 12) {
    throw new Error('Set ADMIN_EMAIL and an ADMIN_PASSWORD of at least 12 characters in .env to create the first administrator.');
  }
  const passwordHash = bcrypt.hashSync(password, 12);
  db.prepare('INSERT INTO admins (name,email,password_hash,role) VALUES (?,?,?,?)')
    .run('Administrator', email, passwordHash, 'super_admin');
}

module.exports = { db, seedAdmin };
