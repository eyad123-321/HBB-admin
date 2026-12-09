(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const qa = (s, r = document) => Array.from(r.querySelectorAll(s));

  const API_BASE = (window.HBB_CONFIG && window.HBB_CONFIG.API_BASE ? window.HBB_CONFIG.API_BASE : '').replace(/\/$/, '');
  const TOKEN_KEY = 'hbb_admin_token';
  const state = { apps: [], filtered: [], selectedId: null, view: 'overview', loading: false };

  /* ---------- helpers ---------- */
  const token = () => sessionStorage.getItem(TOKEN_KEY) || '';
  const setToken = (t) => sessionStorage.setItem(TOKEN_KEY, t);
  const clearToken = () => sessionStorage.removeItem(TOKEN_KEY);
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }
  function fmtDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function short(text, n) {
    const s = String(text || '').trim();
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  function toast(msg, ms = 2600) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('is-visible'), ms);
  }

  function setApiStatus(ok, text) {
    const wrap = $('api-status');
    if (!wrap) return;
    const dot = wrap.querySelector('.status-dot');
    const label = wrap.querySelector('.status-text');
    if (dot) { dot.className = 'status-dot ' + (ok ? 'is-ok' : 'is-error'); }
    if (label) label.textContent = text;
  }

  function isAppsScript(base) {
    return /script\.google\.com\/macros\/s\//i.test(base || '') || /\/exec(\?|$)/i.test(base || '');
  }
  function actionFor(path, method) {
    const m = (method || 'GET').toUpperCase();
    if (path === '/api/health') return 'health';
    if (path === '/api/admin/login') return 'adminLogin';
    if (path === '/api/admin/logout') return 'adminLogout';
    if (path === '/api/admin/session') return 'adminSession';
    if (path === '/api/admin/applications' && m === 'GET') return 'listApplications';
    const m1 = path.match(/^\/api\/admin\/applications\/([^/]+)$/);
    if (m1) {
      if (m === 'GET') return 'getApplication';
      if (m === 'PATCH') return 'updateApplication';
      if (m === 'DELETE') return 'archiveApplication';
    }
    if (path === '/api/applications' && m === 'POST') return 'submitApplication';
    return null;
  }

  async function api(path, opts = {}) {
    const method = (opts.method || 'GET').toUpperCase();
    const t = token();
    if (isAppsScript(API_BASE)) {
      const action = actionFor(path, method);
      if (!action) throw new Error('Unknown API action for ' + path);
      let body = {};
      if (opts.body) { try { body = JSON.parse(opts.body); } catch { body = {}; } }
      // map id from path
      const m1 = path.match(/^\/api\/admin\/applications\/([^/]+)$/);
      if (m1) body.id = decodeURIComponent(m1[1]);
      // map query params from GET list
      if (action === 'listApplications' && path.includes('?')) {
        const u = new URL('http://x' + path);
        u.searchParams.forEach((v,k)=>{ body[k]=v; });
      }
      const payload = Object.assign({ action, token: t }, body);
      const res = await fetch(API_BASE, { method: 'POST', body: JSON.stringify(payload) });
      const data = await res.json().catch(() => ({}));
      if (data && (data.error === 'unauthorized' || data.error === 'session_expired')) {
        clearToken(); showLogin('Your session expired. Please sign in again.'); throw new Error('unauthorized');
      }
      if (data.ok === false) {
        const msg = (data && (data.details || data.error || data.message)) || ('Request failed');
        const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg)); err.data = data; err.status = res.status; throw err;
      }
      return data;
    }

    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (t) headers.Authorization = 'Bearer ' + t;
    const res = await fetch(API_BASE + path, Object.assign({}, opts, { headers }));
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      clearToken();
      showLogin('Your session expired. Please sign in again.');
      throw new Error('unauthorized');
    }
    if (!res.ok || data.ok === false) {
      const msg = (data && (data.details || data.error || data.message)) || ('Request failed (' + res.status + ')');
      const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
      err.data = data; err.status = res.status;
      throw err;
    }
    return data;
  }

  /* ---------- auth / view ---------- */
  const loginView = $('login-view');
  const appShell = $('app-shell');
  const loginForm = $('login-form');
  const loginError = $('login-error');
  const loginBtn = $('login-btn');

  function showLogin(message) {
    if (loginView) loginView.hidden = false;
    if (appShell) appShell.hidden = true;
    if (message && loginError) loginError.textContent = message;
  }
  function showApp() {
    if (loginView) loginView.hidden = true;
    if (appShell) appShell.hidden = false;
  }

  async function checkSession() {
    if (!token()) { showLogin(''); return false; }
    try {
      await api('/api/admin/session', { method: 'GET', headers: { 'Content-Type': 'application/json' } });
      showApp();
      return true;
    } catch (e) {
      if (e.message !== 'unauthorized') showLogin('Could not verify your session. Please sign in.');
      return false;
    }
  }

  if (loginForm) loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = $('admin-password');
    const password = pw ? pw.value : '';
    if (!password) { if (loginError) loginError.textContent = 'Please enter your password.'; return; }
    if (loginError) loginError.textContent = '';
    loginBtn.classList.add('is-loading'); loginBtn.disabled = true;
    try {
      const data = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password }) });
      setToken(data.token);
      pw.value = '';
      showApp();
      await loadApplications();
      toast('Signed in.');
    } catch (err) {
      if (loginError) loginError.textContent = err.message === 'invalid_credentials' ? 'Incorrect password.' : (err.message || 'Sign-in failed.');
    } finally {
      loginBtn.classList.remove('is-loading'); loginBtn.disabled = false;
    }
  });

  const togglePw = $('password-toggle');
  if (togglePw) togglePw.addEventListener('click', () => {
    const pw = $('admin-password');
    if (!pw) return;
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    togglePw.textContent = show ? 'Hide' : 'Show';
    togglePw.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });

  async function logout() {
    try { await api('/api/admin/logout', { method: 'POST', body: '{}' }); } catch (e) { /* ignore */ }
    clearToken();
    showLogin('');
    toast('Signed out.');
  }
  $('logout-btn')?.addEventListener('click', logout);

  /* ---------- navigation ---------- */
  const views = qa('.view');
  const navItems = qa('.nav-item[data-view]');
  const pageTitle = $('page-title');

  function goView(name) {
    state.view = name;
    views.forEach(v => v.classList.toggle('is-active', v.id === 'view-' + name));
    navItems.forEach(btn => {
      const active = btn.dataset.view === name;
      btn.classList.toggle('is-active', active);
      if (active) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    });
    if (pageTitle) pageTitle.textContent = name === 'applications' ? 'Applications' : 'Overview';
    const pageSub = $('page-subtitle');
    if (pageSub) pageSub.textContent = name === 'applications'
      ? 'Review, search, and manage every volunteer application.'
      : 'Manage volunteer applications and keep the HBB community moving forward.';
    closeSidebar();
  }
  navItems.forEach(btn => btn.addEventListener('click', () => goView(btn.dataset.view)));
  qa('[data-goto]').forEach(btn => btn.addEventListener('click', () => goView(btn.dataset.goto)));

  // mobile sidebar
  const sidebar = $('sidebar');
  const sidebarBackdrop = $('sidebar-backdrop');
  const mobileMenuBtn = $('mobile-menu-btn');
  function openSidebar() { sidebar?.classList.add('is-open'); sidebarBackdrop?.classList.add('is-open'); mobileMenuBtn?.setAttribute('aria-expanded', 'true'); }
  function closeSidebar() { sidebar?.classList.remove('is-open'); sidebarBackdrop?.classList.remove('is-open'); mobileMenuBtn?.setAttribute('aria-expanded', 'false'); }
  mobileMenuBtn?.addEventListener('click', () => sidebar?.classList.contains('is-open') ? closeSidebar() : openSidebar());
  sidebarBackdrop?.addEventListener('click', closeSidebar);

  /* ---------- data ---------- */
  function badge(status) {
    const s = ['new','pending','accepted','rejected'].includes(status) ? status : 'new';
    const label = s.charAt(0).toUpperCase() + s.slice(1);
    return '<span class="badge badge-' + s + '">' + label + '</span>';
  }

  function renderStats(stats) {
    const map = { total: 'stat-total', new: 'stat-new', pending: 'stat-pending', accepted: 'stat-accepted', rejected: 'stat-rejected' };
    Object.keys(map).forEach(k => { const el = $(map[k]); if (el) el.textContent = String((stats && stats[k]) || 0); });
    const navCount = $('nav-new-count');
    const n = (stats && stats.new) || 0;
    if (navCount) { navCount.textContent = String(n); navCount.setAttribute('data-empty', n ? 'false' : 'true'); }

    // status insight bars
    const total = (stats && stats.total) || 0;
    const keys = ['new','pending','accepted','rejected'];
    keys.forEach(k => {
      const val = (stats && stats[k]) || 0;
      const bar = $('bar-' + k);
      const label = $('bar-' + k + '-val');
      if (label) label.textContent = String(val);
      if (bar) bar.style.width = total > 0 ? Math.max((val / total) * 100, val > 0 ? 4 : 0) + '%' : '0%';
    });
    const note = $('insight-note');
    if (note) note.textContent = total > 0 ? `Based on ${total} application${total === 1 ? '' : 's'} in the live backend.` : 'No applications yet.';
  }

  function applyFilters() {
    const q = ($('search-input')?.value || '').trim().toLowerCase();
    const status = $('filter-status')?.value || '';
    const sort = $('filter-sort')?.value || 'newest';
    let list = state.apps.slice();
    if (status) list = list.filter(a => a.status === status);
    if (q) {
      list = list.filter(a => [a.fullName, a.email, a.country, a.skills, a.motivation, a.experienceLevel].join(' ').toLowerCase().includes(q));
    }
    list.sort((a, b) => {
      if (sort === 'oldest') return String(a.createdAt).localeCompare(String(b.createdAt));
      if (sort === 'name') return String(a.fullName || '').localeCompare(String(b.fullName || ''));
      return String(b.createdAt).localeCompare(String(a.createdAt));
    });
    state.filtered = list;
    renderTable();
  }

  function renderTable() {
    const tbody = $('apps-tbody');
    const count = $('table-count');
    if (count) count.textContent = state.filtered.length + ' application' + (state.filtered.length === 1 ? '' : 's');
    if (!tbody) return;
    if (!state.filtered.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">No applications found.</td></tr>';
      return;
    }
    tbody.innerHTML = state.filtered.map(a => `
      <tr>
        <td class="cell-name">${esc(a.fullName)}</td>
        <td class="cell-email">${esc(a.email)}</td>
        <td class="cell-skills">${esc(short(a.skills, 46))}</td>
        <td class="cell-muted">${esc(a.experienceLevel || '—')}</td>
        <td>${badge(a.status)}</td>
        <td class="cell-muted">${esc(fmtDate(a.createdAt))}</td>
        <td><button class="row-action" data-open="${esc(a.id)}">View</button></td>
      </tr>`).join('');
  }

  function renderRecent() {
    const tbody = $('recent-tbody');
    if (!tbody) return;
    const list = state.apps.slice().sort((a,b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 6);
    if (!list.length) { tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">No applications yet. When someone applies, they will appear here.</td></tr>'; return; }
    tbody.innerHTML = list.map(a => `
      <tr>
        <td class="cell-name">${esc(a.fullName)}</td>
        <td class="cell-skills">${esc(short(a.skills, 40))}</td>
        <td class="cell-muted">${esc(a.country || '—')}</td>
        <td>${badge(a.status)}</td>
        <td class="cell-muted">${esc(fmtDate(a.createdAt))}</td>
        <td><button class="row-action" data-open="${esc(a.id)}">View</button></td>
      </tr>`).join('');
  }

  async function loadApplications() {
    const refreshBtn = $('refresh-btn');
    refreshBtn?.classList.add('is-loading');
    try {
      const data = await api('/api/admin/applications', { method: 'GET' });
      state.apps = Array.isArray(data.applications) ? data.applications : [];
      renderStats(data.stats || {});
      renderRecent();
      applyFilters();
      setApiStatus(true, 'Connected');
      // if drawer open, refresh selected
      if (state.selectedId) {
        const fresh = state.apps.find(a => a.id === state.selectedId);
        if (fresh) fillDrawer(fresh); else closeDrawer();
      }
    } catch (err) {
      console.error(err);
      setApiStatus(false, 'Connection issue');
      if (err.message !== 'unauthorized') toast('Could not load applications. Check the backend connection.');
    } finally {
      refreshBtn?.classList.remove('is-loading');
    }
  }

  $('refresh-btn')?.addEventListener('click', loadApplications);
  $('search-input')?.addEventListener('input', applyFilters);
  $('filter-status')?.addEventListener('change', applyFilters);
  $('filter-sort')?.addEventListener('change', applyFilters);

  /* ---------- drawer ---------- */
  const drawer = $('drawer');
  const drawerBody = $('drawer-body');
  const drawerName = $('drawer-name');
  const drawerMeta = $('drawer-meta');
  const drawerStatus = $('drawer-status');
  const drawerNotes = $('drawer-notes');
  const saveHint = $('save-hint');

  function detail(label, value, full) {
    const v = String(value == null ? '' : value).trim();
    const safe = v ? esc(v) : '<span class="detail-value-muted">Not provided</span>';
    return `<div class="detail-block ${full ? 'detail-block-full' : ''}"><p class="detail-label">${esc(label)}</p><p class="detail-value">${safe}</p></div>`;
  }
  function detailLink(label, value) {
    const v = String(value == null ? '' : value).trim();
    let inner = '<span class="detail-value-muted">Not provided</span>';
    if (v) {
      try { const u = new URL(v); if (u.protocol === 'http:' || u.protocol === 'https:') inner = `<a href="${esc(u.href)}" target="_blank" rel="noopener noreferrer">${esc(u.href)}</a>`; else inner = esc(v); }
      catch { inner = esc(v); }
    }
    return `<div class="detail-block detail-block-full"><p class="detail-label">${esc(label)}</p><p class="detail-value">${inner}</p></div>`;
  }

  function fillDrawer(app) {
    if (drawerName) drawerName.textContent = app.fullName || 'Applicant';
    if (drawerMeta) drawerMeta.textContent = `Applied ${fmtDateTime(app.createdAt)} · ID ${String(app.id || '').slice(0,8).toUpperCase()}`;
    if (drawerStatus) drawerStatus.value = app.status || 'new';
    if (drawerNotes) drawerNotes.value = app.adminNotes || '';
    if (saveHint) { saveHint.textContent = ''; saveHint.className = 'save-hint'; }
    if (drawerBody) {
      drawerBody.innerHTML = `
        <div class="detail-grid">
          ${detail('Full name', app.fullName)}
          ${detail('Email', app.email)}
          ${detail('Age', app.age)}
          ${detail('Country / location', app.country)}
          ${detail('Experience level', app.experienceLevel)}
          ${detail('Status', (app.status || 'new').toUpperCase())}
          ${detail('Skills & interests', app.skills, true)}
          ${detail('Why they want to join', app.motivation, true)}
          ${detailLink('Portfolio / social link', app.portfolio)}
          ${detail('Submitted', fmtDateTime(app.createdAt))}
          ${detail('Last updated', fmtDateTime(app.updatedAt))}
        </div>`;
    }
  }

  function openDrawer(id) {
    const app = state.apps.find(a => a.id === id);
    if (!app) return;
    state.selectedId = id;
    fillDrawer(app);
    drawer?.classList.add('is-open');
    drawer?.setAttribute('aria-hidden', 'false');
    document.body.classList.add('drawer-open');
    $('drawer-close')?.focus({ preventScroll: true });
  }
  function closeDrawer() {
    state.selectedId = null;
    drawer?.classList.remove('is-open');
    drawer?.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('drawer-open');
  }
  $('drawer-close')?.addEventListener('click', closeDrawer);
  $('drawer-backdrop')?.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawer?.classList.contains('is-open')) closeDrawer(); });

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open]');
    if (btn) openDrawer(btn.getAttribute('data-open'));
  });

  async function saveStatus() {
    if (!state.selectedId) return;
    const status = drawerStatus?.value || 'new';
    const saveBtn = $('save-status-btn');
    saveBtn?.classList.add('is-loading'); if (saveBtn) saveBtn.disabled = true;
    try {
      const data = await api('/api/admin/applications/' + encodeURIComponent(state.selectedId), {
        method: 'PATCH', body: JSON.stringify({ status, adminNotes: drawerNotes?.value || '' })
      });
      updateLocal(data.application);
      if (saveHint) { saveHint.textContent = 'Saved.'; saveHint.className = 'save-hint is-ok'; }
      toast('Status updated.');
    } catch (err) {
      if (saveHint) { saveHint.textContent = err.message || 'Could not save.'; saveHint.className = 'save-hint is-error'; }
    } finally { saveBtn?.classList.remove('is-loading'); if (saveBtn) saveBtn.disabled = false; }
  }

  async function saveNotes() {
    if (!state.selectedId) return;
    const btn = $('save-notes-btn');
    btn?.classList.add('is-loading'); if (btn) btn.disabled = true;
    try {
      const data = await api('/api/admin/applications/' + encodeURIComponent(state.selectedId), {
        method: 'PATCH', body: JSON.stringify({ status: drawerStatus?.value || 'new', adminNotes: drawerNotes?.value || '' })
      });
      updateLocal(data.application);
      if (saveHint) { saveHint.textContent = 'Notes saved.'; saveHint.className = 'save-hint is-ok'; }
      toast('Notes saved.');
    } catch (err) {
      if (saveHint) { saveHint.textContent = err.message || 'Could not save notes.'; saveHint.className = 'save-hint is-error'; }
    } finally { btn?.classList.remove('is-loading'); if (btn) btn.disabled = false; }
  }

  function updateLocal(app) {
    if (!app) return;
    const i = state.apps.findIndex(a => a.id === app.id);
    if (i >= 0) state.apps[i] = app; else state.apps.push(app);
    renderStats(computeStats(state.apps));
    renderRecent();
    applyFilters();
    fillDrawer(app);
  }
  function computeStats(list) {
    return {
      total: list.length,
      new: list.filter(a => a.status === 'new').length,
      pending: list.filter(a => a.status === 'pending').length,
      accepted: list.filter(a => a.status === 'accepted').length,
      rejected: list.filter(a => a.status === 'rejected').length
    };
  }

  $('save-status-btn')?.addEventListener('click', saveStatus);
  $('save-notes-btn')?.addEventListener('click', saveNotes);

  $('delete-btn')?.addEventListener('click', async () => {
    if (!state.selectedId) return;
    const app = state.apps.find(a => a.id === state.selectedId);
    const name = app ? app.fullName : 'this application';
    if (!window.confirm(`Remove the application from "${name}" from the active list? (It will be archived as rejected for record safety.)`)) return;
    try {
      await api('/api/admin/applications/' + encodeURIComponent(state.selectedId), { method: 'DELETE' });
      state.apps = state.apps.filter(a => a.id !== state.selectedId);
      closeDrawer();
      renderStats(computeStats(state.apps));
      renderRecent();
      applyFilters();
      toast('Application archived (removed from active list).');
    } catch (err) {
      toast(err.message || 'Could not delete.');
    }
  });

  /* ---------- export ---------- */
  $('export-btn')?.addEventListener('click', async () => {
    try {
      const t = token();
      let res;
      if (isAppsScript(API_BASE)) {
        res = await fetch(API_BASE + '?action=exportCsv&token=' + encodeURIComponent(t));
      } else {
        res = await fetch(API_BASE + '/api/admin/export.csv', { headers: { Authorization: 'Bearer ' + t } });
      }
      if (res.status === 401) { clearToken(); showLogin('Session expired. Please sign in.'); return; }
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'hbb-applications.csv';
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
      toast('CSV exported.');
    } catch (err) {
      toast('Could not export CSV.');
    }
  });

  /* ---------- init ---------- */
  function setHeaderDate() {
    const el = $('header-date');
    if (!el) return;
    const d = new Date();
    el.textContent = d.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  }

  async function init() {
    setHeaderDate();
    // check API
    const banner = $('env-banner');
    try {
      let d;
      if (isAppsScript(API_BASE)) {
        const res = await fetch(API_BASE + '?action=health');
        d = await res.json();
      } else {
        const res = await fetch(API_BASE + '/api/health');
        d = await res.json();
      }
      const ok = !!d.ok;
      setApiStatus(ok, ok ? 'Connected' : 'API error');
      if (banner) {
        banner.className = 'env-banner' + (ok ? '' : ' is-error');
        banner.innerHTML = ok
          ? '<strong>Live backend mode.</strong> This dashboard shows real application data from the connected HBB backend. No demo records are shown.'
          : '<strong>Backend not connected.</strong> No data can be loaded. Configure the backend API_BASE (Apps Script /exec URL or Node backend) before using this dashboard. No demo records are shown.';
      }
    } catch (e) {
      setApiStatus(false, 'Offline');
      if (banner) { banner.className = 'env-banner is-error'; banner.innerHTML = '<strong>Backend not connected.</strong> No data can be loaded. Configure the backend API_BASE and deploy the backend. No demo records are shown.'; }
    }
    const ok = await checkSession();
    if (ok) await loadApplications();
  }

  init();
})();
