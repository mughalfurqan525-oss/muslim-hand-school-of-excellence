const state = { csrf: '', admin: null, editId: null, resource: null };
const loginView = document.querySelector('#login-view');
const dashboardView = document.querySelector('#dashboard-view');
const toast = document.querySelector('#toast');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char]));
}
function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), 2800);
}
async function api(path, options = {}) {
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  if (state.csrf && options.method && !['GET', 'HEAD'].includes(options.method)) {
    headers['X-CSRF-Token'] = state.csrf;
  }
  const response = await fetch(path, { credentials: 'include', ...options, headers });
  if (response.status === 401) {
    showLogin();
    throw new Error('Your session has expired. Please sign in again.');
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || 'The request could not be completed.');
  return payload;
}
function showLogin() {
  dashboardView.hidden = true;
  loginView.hidden = false;
  state.admin = null;
  state.csrf = '';
}
function showDashboard(admin, csrf) {
  state.admin = admin;
  state.csrf = csrf;
  loginView.hidden = true;
  dashboardView.hidden = false;
  document.querySelector('#admin-name').textContent = admin.name;
  document.querySelector('#admin-role').textContent = admin.role === 'super_admin' ? 'Super Admin' : 'Administrator';
  document.querySelector('#admin-avatar').textContent = admin.name.charAt(0).toUpperCase();
  loadOverview();
}

document.querySelector('#login-form').addEventListener('submit', async event => {
  event.preventEvent?.();
  event.preventDefault();
  const form = event.currentTarget;
  const error = document.querySelector('#login-error');
  const submit = form.querySelector('[type="submit"]');
  error.textContent = '';
  submit.disabled = true;
  try {
    const body = Object.fromEntries(new FormData(form).entries());
    const payload = await api('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    showDashboard(payload.admin, payload.csrfToken);
  } catch (err) {
    error.textContent = err.message;
  } finally {
    submit.disabled = false;
  }
});

document.querySelector('#logout-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await api('/api/admin/logout', { method: 'POST' });
    showLogin();
  } catch (err) {
    showToast(err.message);
  } finally {
    button.disabled = false;
  }
});

async function checkSession() {
  try {
    const payload = await api('/api/admin/session');
    showDashboard(payload.admin, payload.csrfToken);
  } catch (_) {
    showLogin();
  }
}

const pages = {
  overview: { title: 'Overview', subtitle: 'School administration summary' },
  students: { title: 'Students', subtitle: 'Manage student records and assignments' },
  admissions: { title: 'Admissions', subtitle: 'Review and process applications' },
  teachers: { title: 'Teachers', subtitle: 'Manage teaching staff profiles' },
  teacherApplications: { title: 'Teacher Applications', subtitle: 'Review recruitment applications' },
  staff: { title: 'Staff', subtitle: 'Manage non-teaching employees' },
  enquiries: { title: 'Enquiries', subtitle: 'Track visitor and family messages' },
  events: { title: 'Events', subtitle: 'Create and manage school activities' },
  gallery: { title: 'Gallery', subtitle: 'Manage public school photographs' },
  faqs: { title: 'FAQs', subtitle: 'Manage common questions and answers' },
  announcements: { title: 'Announcements', subtitle: 'Publish homepage and school notices' },
  pages: { title: 'Page Content', subtitle: 'Manage selected public page text' },
  settings: { title: 'School Settings', subtitle: 'Manage public contact details and notices' }
};

function switchView(name) {
  document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.view === name));
  document.querySelectorAll('.dashboard-view').forEach(view => view.classList.toggle('active', view.dataset.page === name));
  document.querySelector('#page-title').textContent = pages[name].title;
  document.querySelector('#page-subtitle').textContent = pages[name].subtitle;
  document.querySelector('#sidebar').classList.remove('open');
  document.querySelector('#menu-button').setAttribute('aria-expanded', 'false');
  if (name === 'overview') loadOverview();
  if (name === 'students') loadCrud('students');
  if (name === 'teachers') loadCrud('teachers');
  if (name === 'staff') loadCrud('staff');
  if (name === 'events') loadCrud('events');
  if (name === 'faqs') loadCrud('faqs');
  if (name === 'pages') loadCrud('pages');
  if (name === 'announcements') loadCrud('announcements');
  if (name === 'gallery') loadGallery();
  if (name === 'settings') loadSettings();
  if (name === 'admissions') loadAdmissions();
  if (name === 'teacherApplications') loadTeacherApplications();
  if (name === 'enquiries') loadEnquiries();
}

document.querySelectorAll('.nav-item').forEach(button => button.addEventListener('click', () => switchView(button.dataset.view)));
document.querySelector('#menu-button').addEventListener('click', () => {
  const sidebar = document.querySelector('#sidebar');
  const open = sidebar.classList.toggle('open');
  document.querySelector('#menu-button').setAttribute('aria-expanded', String(open));
});

async function loadOverview() {
  const container = document.querySelector('#view-overview');
  container.innerHTML = '<div class="panel-card">Loading overview…</div>';
  try {
    const data = await api('/api/admin/stats');
    const max = Math.max(...data.monthlyAdmissions.map(item => item.value), 1);
    container.innerHTML = `
      <div class="stats-grid">
        ${statCard('Total Students', data.students)}
        ${statCard('Total Teachers', data.teachers)}
        ${statCard('Total Staff', data.staff)}
        ${statCard('New Admissions', data.admissions)}
        ${statCard('Pending Applications', data.pendingAdmissions)}
        ${statCard('Teacher Pending', data.pendingApplications)}
        ${statCard('Total Enquiries', data.enquiries)}
      </div>
      <div class="overview-grid">
        <article class="panel-card"><h2>Admission Analytics</h2><div class="chart-bars">
          ${data.monthlyAdmissions.length ? data.monthlyAdmissions.map(item => `
            <div class="chart-bar" title="${escapeHtml(item.value)} admissions" style="block-size:${Math.max(8, item.value / max * 180)}px"><span>${escapeHtml(item.month.slice(5))}</span></div>
          `).join('') : '<p>No admission records yet.</p>'}
        </div></article>
        <article class="panel-card"><h2>Recent Activities</h2><div class="activity-list">
          ${data.recentActivities.length ? data.recentActivities.map(item => `
            <div class="activity-item"><i></i><div><strong>${escapeHtml(item.action.replaceAll('_', ' '))}</strong><small>${escapeHtml(item.details || '')}</small></div></div>
          `).join('') : '<p>No recent activity.</p>'}
        </div></article>
      </div>`;
  } catch (err) {
    container.innerHTML = `<div class="panel-card">${escapeHtml(err.message)}</div>`;
  }
}
function statCard(label, value) {
  return `<article class="stat-card accent"><small>${escapeHtml(label)}</small><strong>${Number(value) || 0}</strong></article>`;
}

const definitions = {
  students: {
    endpoint: 'students', title: 'Students',
    fields: [
      ['admission_number', 'Admission Number'], ['full_name', 'Full Name', 'text', true],
      ['guardian_name', 'Guardian Name'], ['email', 'Email', 'email'], ['phone', 'Phone', 'tel'],
      ['class_name', 'Class'], ['section', 'Section'],
      ['status', 'Status', 'select', false, [['active','Active'],['inactive','Inactive']]]
    ],
    columns: [['admission_number','Admission'],['full_name','Student'],['class_name','Class'],['section','Section'],['status','Status']]
  },
  teachers: {
    endpoint: 'teachers', title: 'Teachers',
    fields: [
      ['full_name','Full Name','text',true], ['email','Email','email'], ['phone','Phone','tel'],
      ['subject','Subject'], ['qualification','Qualification'],
      ['status','Status','select',false,[['active','Active'],['inactive','Inactive']]]
    ],
    columns: [['full_name','Name'],['subject','Subject'],['email','Email'],['phone','Phone'],['status','Status']]
  },
  staff: {
    endpoint: 'staff', title: 'Staff',
    fields: [
      ['full_name','Full Name','text',true], ['email','Email','email'], ['phone','Phone','tel'],
      ['department','Department'], ['role','Role'],
      ['status','Status','select',false,[['active','Active'],['inactive','Inactive']]]
    ],
    columns: [['full_name','Name'],['department','Department'],['role','Role'],['email','Email'],['status','Status']]
  },
  events: {
    endpoint: 'events', title: 'Events',
    fields: [
      ['title','Event Title','text',true], ['event_date','Event Date','date',true],
      ['category','Category'], ['image_url','Image URL'], ['description','Description','textarea'],
      ['status','Status','select',false,[['upcoming','Upcoming'],['completed','Completed'],['cancelled','Cancelled']]]
    ],
    columns: [['title','Title'],['event_date','Date'],['category','Category'],['status','Status']]
  },
  announcements: {
    endpoint: 'announcements', title: 'Announcements',
    fields: [
      ['title','Title','text',true], ['content','Content','textarea',true],
      ['active','Visibility','select',false,[['1','Active'],['0','Inactive']]]
    ],
    columns: [['title','Title'],['content','Content'],['active','Visibility']]
  },
  faqs: {
    endpoint: 'faqs', title: 'FAQs',
    fields: [
      ['question','Question','text',true], ['answer','Answer','textarea',true],
      ['display_order','Display order','number'], ['active','Visibility','select',false,[['1','Active'],['0','Inactive']]]
    ],
    columns: [['question','Question'],['answer','Answer'],['display_order','Order'],['active','Visibility']]
  },
  pages: {
    endpoint: 'pages', title: 'Page Content',
    fields: [
      ['page_slug','Page slug','text',true], ['content_key','Content key','text',true],
      ['content','Text content','textarea',true]
    ],
    columns: [['page_slug','Page'],['content_key','Content key'],['content','Content'],['updated_at','Updated']]
  }
};

async function loadCrud(resource) {
  const container = document.querySelector(`#view-${resource}`);
  const definition = definitions[resource];
  const contentHint = resource === 'pages'
    ? '<div class="panel-card" style="margin-bottom:14px">Use page slugs such as <code>home</code>, <code>about</code>, <code>admissions</code>, <code>academics</code>, <code>classes</code>, <code>events</code> or <code>contact</code>. Supported text keys: <code>heroIntro</code> on Home, or <code>intro</code> on the other listed pages. Content is plain text.</div>'
    : '';
  container.innerHTML = `<div class="page-toolbar"><h1>${definition.title}</h1><div class="toolbar-actions"><input class="search-box" type="search" placeholder="Search ${definition.title.toLowerCase()}…" aria-label="Search"><button class="primary-button" type="button" data-add="${resource}">+ Add ${definition.title.replace(/s$/, '')}</button></div></div>${contentHint}<div class="table-card"><table class="data-table"><thead><tr>${definition.columns.map(col => `<th>${col[1]}</th>`).join('')}<th>Actions</th></tr></thead><tbody><tr><td colspan="${definition.columns.length + 1}">Loading…</td></tr></tbody></table></div>`;
  container.querySelector('[data-add]').addEventListener('click', () => openRecordDialog(resource));
  const search = container.querySelector('.search-box');
  search.addEventListener('input', () => renderCrud(resource, search.value));
  renderCrud(resource);
}
async function renderCrud(resource, search = '') {
  const container = document.querySelector(`#view-${resource}`);
  const definition = definitions[resource];
  try {
    const payload = await api(`/api/admin/${definition.endpoint}?search=${encodeURIComponent(search)}`);
    const tbody = container.querySelector('tbody');
    tbody.innerHTML = payload.items.length ? payload.items.map(item => `
      <tr>${definition.columns.map(([key, label]) => `<td>${key === 'status' ? statusBadge(item[key]) : key === 'active' ? statusBadge(item[key] ? 'active' : 'inactive') : escapeHtml(item[key])}</td>`).join('')}
        <td><div class="row-actions">${resource === 'teachers' ? `<button type="button" data-photo="${item.id}">Photo</button>` : ''}<button type="button" data-edit="${item.id}">Edit</button><button type="button" data-delete="${item.id}">Delete</button></div></td>
      </tr>`).join('') : `<tr><td colspan="${definition.columns.length + 1}">No records found.</td></tr>`;
    tbody.querySelectorAll('[data-edit]').forEach(button => button.addEventListener('click', () => {
      const item = payload.items.find(row => row.id === Number(button.dataset.edit));
      openRecordDialog(resource, item);
    }));
    tbody.querySelectorAll('[data-delete]').forEach(button => button.addEventListener('click', async () => {
      if (!confirm('Delete this record? This action cannot be undone.')) return;
      try {
        await api(`/api/admin/${definition.endpoint}/${button.dataset.delete}`, { method: 'DELETE' });
        showToast('Record deleted.');
        renderCrud(resource, search);
      } catch (err) { showToast(err.message); }
    }));
    tbody.querySelectorAll('[data-photo]').forEach(button => button.addEventListener('click', () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/jpeg,image/png,image/webp';
      input.addEventListener('change', async () => {
        if (!input.files?.[0]) return;
        const body = new FormData();
        body.append('image', input.files[0]);
        try {
          await api(`/api/admin/teachers/${button.dataset.photo}/photo`, { method: 'POST', body });
          showToast('Teacher photo updated.');
          renderCrud(resource, search);
        } catch (err) { showToast(err.message); }
      }, { once: true });
      input.click();
    }));
  } catch (err) {
    showToast(err.message);
  }
}

function openRecordDialog(resource, item = null) {
  const definition = definitions[resource];
  state.resource = resource;
  state.editId = item?.id || null;
  document.querySelector('#dialog-kicker').textContent = definition.title;
  document.querySelector('#dialog-title').textContent = item ? `Edit ${definition.title.replace(/s$/, '')}` : `Add ${definition.title.replace(/s$/, '')}`;
  document.querySelector('#dialog-save').textContent = item ? 'Save changes' : 'Save record';
  document.querySelector('#dialog-fields').innerHTML = definition.fields.map(([key, label, type = 'text', required = false, options]) => {
    const value = item?.[key] ?? '';
    const full = type === 'textarea' ? ' full' : '';
    if (type === 'select') {
      return `<div class="form-field${full}"><label for="field-${key}">${escapeHtml(label)}</label><select id="field-${key}" name="${key}" ${required ? 'required' : ''}>${options.map(([optionValue, optionLabel]) => `<option value="${escapeHtml(optionValue)}" ${String(value) === String(optionValue) ? 'selected' : ''}>${escapeHtml(optionLabel)}</option>`).join('')}</select></div>`;
    }
    if (type === 'textarea') {
      return `<div class="form-field full"><label for="field-${key}">${escapeHtml(label)}</label><textarea id="field-${key}" name="${key}" ${required ? 'required' : ''}>${escapeHtml(value)}</textarea></div>`;
    }
    return `<div class="form-field${full}"><label for="field-${key}">${escapeHtml(label)}</label><input id="field-${key}" name="${key}" type="${type}" value="${escapeHtml(value)}" ${required ? 'required' : ''} ${key === 'full_name' ? 'autofocus' : ''}></div>`;
  }).join('');
  document.querySelector('#record-dialog').showModal();
}

document.querySelector('#record-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (event.submitter?.value === 'cancel') {
    document.querySelector('#record-dialog').close();
    return;
  }
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const definition = definitions[state.resource];
  const body = Object.fromEntries(new FormData(form).entries());
  if (body.active !== undefined) body.active = Number(body.active);
  try {
    if (state.editId) {
      await api(`/api/admin/${definition.endpoint}/${state.editId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      showToast('Changes saved.');
    } else {
      await api(`/api/admin/${definition.endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      showToast('Record created.');
    }
    document.querySelector('#record-dialog').close();
    renderCrud(state.resource);
  } catch (err) {
    showToast(err.message);
  }
});

function statusBadge(status) {
  const safe = String(status || 'pending').replace(/[^a-z0-9_-]/gi, '');
  return `<span class="status-badge ${safe}">${escapeHtml(safe.replaceAll('_', ' '))}</span>`;
}

async function loadAdmissions() {
  const container = document.querySelector('#view-admissions');
  container.innerHTML = `<div class="page-toolbar"><h1>Admission Applications</h1><div class="toolbar-actions"><input class="search-box" type="search" placeholder="Search applications…" aria-label="Search"><select id="admission-status-filter" class="search-box" aria-label="Status"><option value="">All statuses</option><option value="pending">Pending</option><option value="under_review">Under review</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></div></div><div class="table-card"><table class="data-table"><thead><tr><th>Application</th><th>Student</th><th>Guardian</th><th>Contact</th><th>Class</th><th>Status</th><th>Action</th></tr></thead><tbody><tr><td colspan="7">Loading…</td></tr></tbody></table></div>`;
  const search = container.querySelector('[type="search"]');
  const filter = container.querySelector('#admission-status-filter');
  search.addEventListener('input', () => renderAdmissions(search.value, filter.value));
  filter.addEventListener('change', () => renderAdmissions(search.value, filter.value));
  renderAdmissions();
}
async function renderAdmissions(search = '', status = '') {
  const tbody = document.querySelector('#view-admissions tbody');
  try {
    const payload = await api(`/api/admin/admissions?search=${encodeURIComponent(search)}&status=${encodeURIComponent(status)}`);
    tbody.innerHTML = payload.items.length ? payload.items.map(item => `<tr>
      <td>${escapeHtml(item.application_number)}<small>${escapeHtml(item.created_at)}</small></td><td>${escapeHtml(item.student_name)}</td><td>${escapeHtml(item.guardian_name)}</td>
      <td>${escapeHtml(item.contact_number)}<br>${escapeHtml(item.email)}</td><td>${escapeHtml(item.class_applying)}</td><td>${statusBadge(item.status)}</td>
      <td><select data-admission-status="${item.id}" aria-label="Change admission status">${[['pending','Pending'],['under_review','Under review'],['approved','Approved'],['rejected','Rejected']].map(([value,label]) => `<option value="${value}" ${item.status === value ? 'selected' : ''}>${label}</option>`).join('')}</select></td>
    </tr>`).join('') : '<tr><td colspan="7">No admission applications found.</td></tr>';
    tbody.querySelectorAll('[data-admission-status]').forEach(select => select.addEventListener('change', async () => {
      try {
        await api(`/api/admin/admissions/${select.dataset.admissionStatus}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: select.value }) });
        showToast('Application status updated.');
        renderAdmissions(search, status);
      } catch (err) { showToast(err.message); }
    }));
  } catch (err) { tbody.innerHTML = `<tr><td colspan="7">${escapeHtml(err.message)}</td></tr>`; }
}

async function loadTeacherApplications() {
  const container = document.querySelector('#view-teacherApplications');
  container.innerHTML = `<div class="page-toolbar"><h1>Teacher Applications</h1><div class="toolbar-actions"><input class="search-box" type="search" placeholder="Search applicants…" aria-label="Search"><select id="teacher-status-filter" class="search-box" aria-label="Status"><option value="">All statuses</option><option value="submitted">Submitted</option><option value="under_review">Under review</option><option value="shortlisted">Shortlisted</option><option value="interview">Interview</option><option value="offer">Offer</option><option value="rejected">Rejected</option></select></div></div><div class="table-card"><table class="data-table"><thead><tr><th>Application</th><th>Applicant</th><th>Subject</th><th>Phone</th><th>Status</th><th>Action</th></tr></thead><tbody><tr><td colspan="6">Loading…</td></tr></tbody></table></div>`;
  const search = container.querySelector('[type="search"]');
  const filter = container.querySelector('#teacher-status-filter');
  search.addEventListener('input', () => renderTeacherApplications(search.value, filter.value));
  filter.addEventListener('change', () => renderTeacherApplications(search.value, filter.value));
  renderTeacherApplications();
}
async function renderTeacherApplications(search = '', status = '') {
  const tbody = document.querySelector('#view-teacherApplications tbody');
  try {
    const payload = await api(`/api/admin/teacher-applications?search=${encodeURIComponent(search)}&status=${encodeURIComponent(status)}`);
    tbody.innerHTML = payload.items.length ? payload.items.map(item => `<tr>
      <td>${escapeHtml(item.application_number)}<small>${escapeHtml(item.created_at)}</small></td><td>${escapeHtml(item.full_name)}<br><small>${escapeHtml(item.email)}</small></td>
      <td>${escapeHtml(item.subject)}</td><td>${escapeHtml(item.phone)}</td><td>${statusBadge(item.status)}</td>
      <td><div class="row-actions"><button type="button" data-details="${item.id}">Details</button><select data-teacher-status="${item.id}" aria-label="Change teacher application status">${[['submitted','Submitted'],['under_review','Under review'],['shortlisted','Shortlisted'],['interview','Interview'],['offer','Offer'],['rejected','Rejected']].map(([value,label]) => `<option value="${value}" ${item.status === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div></td>
    </tr>`).join('') : '<tr><td colspan="6">No teacher applications found.</td></tr>';
    tbody.querySelectorAll('[data-teacher-status]').forEach(select => select.addEventListener('change', async () => {
      try {
        await api(`/api/admin/teacher-applications/${select.dataset.teacherStatus}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: select.value }) });
        showToast('Teacher application status updated.');
        renderTeacherApplications(search, status);
      } catch (err) { showToast(err.message); }
    }));
    tbody.querySelectorAll('[data-details]').forEach(button => button.addEventListener('click', () => {
      const item = payload.items.find(row => row.id === Number(button.dataset.details));
      if (!item) return;
      const dialog = document.querySelector('#record-dialog');
      document.querySelector('#dialog-kicker').textContent = `Application ${item.application_number}`;
      document.querySelector('#dialog-title').textContent = item.full_name;
      document.querySelector('#dialog-fields').innerHTML = [
        ['Father name',item.father_name],['Date of birth',item.date_of_birth],['Gender',item.gender],
        ['Phone',item.phone],['WhatsApp',item.whatsapp],['Email',item.email],['Address',item.home_address],
        ['Qualification',item.qualification],['Degree details',item.degree_details],['Experience',item.experience],
        ['Previous school',item.previous_school],['Subject',item.subject],['Classes',item.classes_can_teach],
        ['Motivation',item.motivation]
      ].map(([label,value]) => `<div class="form-field full"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(value || '—')}</span></div>`).join('') +
        `<div class="form-field full"><strong>Documents</strong><span>${item.has_cv ? `<a href="/api/admin/teacher-applications/${item.id}/documents/cv">Download CV</a>` : ''} ${item.has_photo ? `<a href="/api/admin/teacher-applications/${item.id}/documents/photo">Download photo</a>` : ''} ${Array.from({length:item.certificate_count},(_,index) => `<a href="/api/admin/teacher-applications/${item.id}/documents/certificate-${index}">Certificate ${index+1}</a>`).join(' ') || 'No certificates attached.'}</span></div>`;
      document.querySelector('#dialog-save').hidden = true;
      document.querySelector('#record-dialog .dialog-actions .secondary-button').textContent = 'Close';
      dialog.showModal();
      dialog.addEventListener('close', () => {
        document.querySelector('#dialog-save').hidden = false;
        document.querySelector('#record-dialog .dialog-actions .secondary-button').textContent = 'Cancel';
      }, { once: true });
    }));
  } catch (err) { tbody.innerHTML = `<tr><td colspan="6">${escapeHtml(err.message)}</td></tr>`; }
}

async function loadEnquiries() {
  const container = document.querySelector('#view-enquiries');
  container.innerHTML = `<div class="page-toolbar"><h1>Enquiries</h1><div class="toolbar-actions"><input class="search-box" type="search" placeholder="Search enquiries…" aria-label="Search"><select id="enquiry-status-filter" class="search-box" aria-label="Status"><option value="">All statuses</option><option value="pending">Pending</option><option value="reviewed">Reviewed</option><option value="resolved">Resolved</option></select></div></div><div class="table-card"><table class="data-table"><thead><tr><th>Name</th><th>Contact</th><th>Subject</th><th>Message</th><th>Status</th><th>Action</th></tr></thead><tbody><tr><td colspan="6">Loading…</td></tr></tbody></table></div>`;
  const search = container.querySelector('[type="search"]');
  const filter = container.querySelector('#enquiry-status-filter');
  search.addEventListener('input', () => renderEnquiries(search.value, filter.value));
  filter.addEventListener('change', () => renderEnquiries(search.value, filter.value));
  renderEnquiries();
}
async function renderEnquiries(search = '', status = '') {
  const tbody = document.querySelector('#view-enquiries tbody');
  try {
    const payload = await api(`/api/admin/enquiries?search=${encodeURIComponent(search)}&status=${encodeURIComponent(status)}`);
    tbody.innerHTML = payload.items.length ? payload.items.map(item => `<tr>
      <td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.email)}<br>${escapeHtml(item.phone)}</td><td>${escapeHtml(item.subject)}</td>
      <td>${escapeHtml(item.message)}</td><td>${statusBadge(item.status)}</td>
      <td><div class="row-actions"><select data-enquiry-status="${item.id}" aria-label="Change enquiry status">${[['pending','Pending'],['reviewed','Reviewed'],['resolved','Resolved']].map(([value,label]) => `<option value="${value}" ${item.status === value ? 'selected' : ''}>${label}</option>`).join('')}</select><button type="button" data-delete-enquiry="${item.id}">Delete</button></div></td>
    </tr>`).join('') : '<tr><td colspan="6">No enquiries found.</td></tr>';
    tbody.querySelectorAll('[data-enquiry-status]').forEach(select => select.addEventListener('change', async () => {
      try {
        await api(`/api/admin/enquiries/${select.dataset.enquiryStatus}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: select.value }) });
        showToast('Enquiry status updated.');
        renderEnquiries(search, status);
      } catch (err) { showToast(err.message); }
    }));
    tbody.querySelectorAll('[data-delete-enquiry]').forEach(button => button.addEventListener('click', async () => {
      if (!confirm('Delete this enquiry? This action cannot be undone.')) return;
      try {
        await api(`/api/admin/enquiries/${button.dataset.deleteEnquiry}`, { method: 'DELETE' });
        showToast('Enquiry deleted.');
        renderEnquiries(search, status);
      } catch (err) { showToast(err.message); }
    }));
  } catch (err) { tbody.innerHTML = `<tr><td colspan="6">${escapeHtml(err.message)}</td></tr>`; }
}

async function loadGallery() {
  const container = document.querySelector('#view-gallery');
  container.innerHTML = `<div class="page-toolbar"><h1>Gallery</h1></div>
    <form id="gallery-upload-form" class="panel-card form-grid" enctype="multipart/form-data">
      <div class="field"><label for="gallery-title">Title</label><input id="gallery-title" name="title" required maxlength="160"></div>
      <div class="field"><label for="gallery-alt">Image description (alt text)</label><input id="gallery-alt" name="alt_text" required maxlength="300"></div>
      <div class="field full"><label for="gallery-description">Caption</label><textarea id="gallery-description" name="description" maxlength="1000"></textarea></div>
      <div class="field full"><label for="gallery-image">Image (JPEG, PNG or WebP; max 5 MB)</label><input id="gallery-image" name="image" type="file" accept="image/jpeg,image/png,image/webp" required></div>
      <div class="field full"><button class="primary-button" type="submit">Upload to Gallery</button><span class="form-error" aria-live="polite"></span></div>
    </form>
    <div id="gallery-items" class="table-card" style="margin-top:16px"><table class="data-table"><thead><tr><th>Photo</th><th>Title</th><th>Alt text</th><th>Visibility</th><th>Actions</th></tr></thead><tbody><tr><td colspan="5">Loading…</td></tr></tbody></table></div>`;
  const form = container.querySelector('#gallery-upload-form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const file = form.elements.image.files[0];
    if (!file || file.size > 5 * 1024 * 1024) {
      form.querySelector('.form-error').textContent = 'Select an image no larger than 5 MB.';
      return;
    }
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await api('/api/admin/gallery', { method: 'POST', body: new FormData(form) });
      form.reset();
      form.querySelector('.form-error').textContent = '';
      showToast('Image uploaded.');
      renderGallery();
    } catch (err) { form.querySelector('.form-error').textContent = err.message; }
    finally { button.disabled = false; }
  });
  renderGallery();
}
async function renderGallery() {
  const tbody = document.querySelector('#gallery-items tbody');
  try {
    const payload = await api('/api/admin/gallery');
    tbody.innerHTML = payload.items.length ? payload.items.map(item => `<tr>
      <td><img src="${escapeHtml(item.image)}" alt="" width="68" height="48" style="object-fit:cover"></td>
      <td>${escapeHtml(item.title)}</td><td>${escapeHtml(item.alt_text)}</td><td>${statusBadge(item.active ? 'active' : 'inactive')}</td>
      <td><div class="row-actions"><button type="button" data-toggle-gallery="${item.id}" data-active="${item.active ? 0 : 1}">${item.active ? 'Hide' : 'Publish'}</button><button type="button" data-delete-gallery="${item.id}">Delete</button></div></td>
    </tr>`).join('') : '<tr><td colspan="5">No gallery photos have been added.</td></tr>';
    tbody.querySelectorAll('[data-toggle-gallery]').forEach(button => button.addEventListener('click', async () => {
      try { await api(`/api/admin/gallery/${button.dataset.toggleGallery}`, { method: 'PATCH', headers: {'Content-Type':'application/json'}, body: JSON.stringify({active:Number(button.dataset.active)}) }); renderGallery(); }
      catch (err) { showToast(err.message); }
    }));
    tbody.querySelectorAll('[data-delete-gallery]').forEach(button => button.addEventListener('click', async () => {
      if (!confirm('Delete this photo permanently?')) return;
      try { await api(`/api/admin/gallery/${button.dataset.deleteGallery}`, { method: 'DELETE' }); showToast('Photo deleted.'); renderGallery(); }
      catch (err) { showToast(err.message); }
    }));
  } catch (err) { tbody.innerHTML = `<tr><td colspan="5">${escapeHtml(err.message)}</td></tr>`; }
}

async function loadSettings() {
  const keys = [
    ['school_name','School name'],['contact_phone','Telephone'],['contact_email','Email'],
    ['school_address','Address'],['office_hours','Office hours'],
    ['maps_embed_url','Google Maps embed URL'],['announcement_text','Homepage announcement']
  ];
  const container = document.querySelector('#view-settings');
  container.innerHTML = `<div class="page-toolbar"><h1>School Settings</h1></div><form id="settings-form" class="panel-card form-grid">${keys.map(([key,label]) =>
    `<div class="field${key === 'school_address' || key === 'maps_embed_url' || key === 'announcement_text' ? ' full' : ''}"><label for="setting-${key}">${label}</label><input id="setting-${key}" name="${key}" maxlength="1000"></div>`
  ).join('')}<div class="field full"><button class="primary-button" type="submit">Save Settings</button><span class="form-error" role="status" aria-live="polite"></span></div></form>
  <form id="password-form" class="panel-card form-grid" style="margin-top:16px"><div class="field full"><h2>Change administrator password</h2><p>Use a unique password with at least 12 characters.</p></div>
    <div class="field"><label for="current-password">Current password</label><input id="current-password" name="currentPassword" type="password" autocomplete="current-password" required></div>
    <div class="field"><label for="new-password">New password</label><input id="new-password" name="newPassword" type="password" autocomplete="new-password" minlength="12" required></div>
    <div class="field full"><button class="primary-button" type="submit">Change Password</button><span class="form-error" role="status" aria-live="polite"></span></div></form>`;
  const form = container.querySelector('#settings-form');
  try {
    const result = await api('/api/admin/settings');
    for (const [key] of keys) form.elements.namedItem(key).value = result.settings[key]?.value || '';
  } catch (err) { form.querySelector('.form-error').textContent = err.message; }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const settings = Object.fromEntries(new FormData(form).entries());
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await api('/api/admin/settings', { method: 'PUT', headers: {'Content-Type':'application/json'}, body: JSON.stringify({settings}) });
      form.querySelector('.form-error').textContent = '';
      showToast('School settings saved.');
    } catch (err) { form.querySelector('.form-error').textContent = err.message; }
    finally { button.disabled = false; }
  });
  const passwordForm = container.querySelector('#password-form');
  passwordForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!passwordForm.reportValidity()) return;
    const button = passwordForm.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const body = Object.fromEntries(new FormData(passwordForm).entries());
      await api('/api/admin/password', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
      passwordForm.reset();
      passwordForm.querySelector('.form-error').textContent = '';
      showToast('Administrator password changed.');
    } catch (err) { passwordForm.querySelector('.form-error').textContent = err.message; }
    finally { button.disabled = false; }
  });
}

checkSession();
