'use strict';

const KEYS = {
  AREAS: 'phi_areas_cache',
  EVENTS: 'phi_events_cache',
  VACCINES: 'phi_vaccines_cache',
  PENDING: 'phi_pending_queue',
  LAST_AREA: 'phi_last_area',
  PHI_RANGE: 'phi_range_last'
};

const EP = { AREAS: '/api/areas', EVENTS: '/api/events', VACCINES: '/api/vaccines' };
const DENGUE = 'Dengue / Larval Survey';
const AWARENESS = 'School / Awareness Program';
const FOOD = 'Food Hygiene Inspection';

const $ = (id) => document.getElementById(id);

/* ---------- helpers ---------- */

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Local (Sri Lanka) date, NOT UTC — toISOString() would give yesterday before 5:30 AM.
function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function localTime(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

function getLocal(key, fallback = []) {
  try {
    return JSON.parse(localStorage.getItem(key)) || fallback;
  } catch {
    return fallback;
  }
}

function setLocal(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    /* storage full or blocked — ignore */
  }
}

// Themed notification. Problems show in red and stay a little longer; tap it to dismiss.
const ERROR_TOAST = /^(not saved|could not|go online|no internet|not removed|.*\b(is required|must be)\b|add your gn)/i;
let toastTimer;
function showToast(msg) {
  const toast = $('toast');
  const isError = ERROR_TOAST.test(String(msg)) || /not removed|rejected|could not/i.test(String(msg));
  toast.textContent = msg;
  toast.classList.toggle('error', isError);
  toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), isError ? 5500 : 3500);
}

// Our own form check, so errors appear in the app's style instead of the browser's pop-up bubble.
function validateForm(form) {
  form.querySelectorAll('.invalid').forEach((x) => x.classList.remove('invalid'));
  for (const el of form.querySelectorAll('[required]')) {
    const value = String(el.value || '').trim();
    const min = el.getAttribute('min');
    const tooSmall = el.type === 'number' && value !== '' && min !== null && Number(value) < Number(min);
    if (value !== '' && !tooSmall) continue;

    const label = form.querySelector(`label[for="${el.id}"]`);
    const name = label ? label.textContent.replace('*', '').trim() : 'This field';
    const isArea = el.id === 'ev-area' || el.id === 'vac-area';
    showToast(isArea ? 'Add your GN Divisions in the Areas tab first.'
      : tooSmall ? `${name} must be ${min} or more.` : `${name} is required.`);

    (el.closest('.dd') || el).classList.add('invalid');
    (el._ddButton || el).focus();
    return false;
  }
  return true;
}

const isJson = (res) => (res.headers.get('content-type') || '').includes('json');

async function fetchList(url) {
  try {
    const res = await fetch(url);
    if (!res.ok || !isJson(res)) return null;
    const data = await res.json();
    return Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

// Returns { status: 'ok' | 'rejected' | 'retry', error? }
//  ok       -> saved on the server
//  rejected -> server says the data is invalid (retrying will never help)
//  retry    -> offline / server problem / login expired (keep it in the queue)
async function postJSON(endpoint, payload) {
  if (!navigator.onLine) return { status: 'retry' };
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const json = isJson(res);
    if (res.ok && json) return { status: 'ok' };
    if (json && res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 403) {
      const body = await res.json().catch(() => ({}));
      return { status: 'rejected', error: body.error || 'Invalid data' };
    }
    return { status: 'retry' };
  } catch {
    return { status: 'retry' };
  }
}

/* ---------- startup ---------- */

document.addEventListener('DOMContentLoaded', () => {
  const today = new Date();
  $('date-day').textContent = today.getDate();
  $('date-weekday').textContent = today.toLocaleDateString('en-GB', { weekday: 'long' });
  $('date-monthyear').textContent = today.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  fillMonthSelect();

  // a field stops being marked as an error as soon as it is touched
  const clearInvalid = (e) => {
    const box = e.target.closest && (e.target.closest('.dd') || e.target);
    if (box && box.classList) box.classList.remove('invalid');
  };
  document.addEventListener('input', clearInvalid);
  document.addEventListener('change', clearInvalid);

  initNavigation();
  initFormToggles();
  updateOnlineStatus();
  loadAreas();
  refreshAllData().then(() => syncPendingQueue(true));

  window.addEventListener('online', () => {
    updateOnlineStatus();
    syncPendingQueue(true);
  });
  window.addEventListener('offline', updateOnlineStatus);

  $('event-form').addEventListener('submit', handleEventSubmit);
  $('vaccine-form').addEventListener('submit', handleVaccineSubmit);
  $('area-form').addEventListener('submit', handleAreaSubmit);
  $('sync-now-btn').addEventListener('click', () => syncPendingQueue(false));
  $('summary-month').addEventListener('change', onMonthChange);
  $('ev-area').addEventListener('change', (e) => setLocal(KEYS.LAST_AREA, e.target.value));
  $('vac-area').addEventListener('change', (e) => setLocal(KEYS.LAST_AREA, e.target.value));
  $('areas-list').addEventListener('click', (e) => {
    const btn = e.target.closest('.remove-area');
    if (btn) removeArea(btn.dataset.id);
  });
  $('area-range').value = getLocal(KEYS.PHI_RANGE, '');

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
});

// Month picker: a themed dropdown of the last 3 years, newest first (replaces the browser's month picker).
function fillMonthSelect() {
  const now = new Date();
  const options = [];
  for (let i = 0; i < 36; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    options.push(`<option value="${value}">${esc(label)}</option>`);
  }
  $('summary-month').innerHTML = options.join('');
}

function initNavigation() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(btn.dataset.tab).classList.add('active');
      if (btn.dataset.tab === 'diary-tab') renderTodayDiary();
      if (btn.dataset.tab === 'summary-tab') renderMonthlySummary();
    });
  });
}

function toggleEventFields() {
  const val = $('ev-type').value;
  $('dengue-fields').classList.toggle('hidden', val !== DENGUE);
  $('participants-field').classList.toggle('hidden', val !== AWARENESS);
}

function initFormToggles() {
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const isEvent = btn.dataset.mode === 'event';
      $('event-form').classList.toggle('hidden', !isEvent);
      $('vaccine-form').classList.toggle('hidden', isEvent);
    });
  });
  $('ev-type').addEventListener('change', toggleEventFields);
  toggleEventFields();
}

function updateOnlineStatus() {
  const badge = $('sync-status');
  if (navigator.onLine) {
    badge.textContent = 'Online';
    badge.className = 'badge online';
  } else {
    badge.textContent = 'Offline Mode';
    badge.className = 'badge offline';
  }
}

/* ---------- data access (server cache + offline queue) ---------- */

function pendingItems(endpoint) {
  return getLocal(KEYS.PENDING)
    .filter((q) => q.endpoint === endpoint)
    .map((q) => ({ ...q.payload, _pending: true }));
}

// Server records plus anything still waiting in the offline queue
// (skipping queue items the server already has, matched by client_id).
function withPending(cacheKey, endpoint) {
  const server = getLocal(cacheKey);
  const known = new Set(server.map((r) => r.client_id).filter(Boolean));
  const pending = pendingItems(endpoint).filter((p) => !known.has(p.client_id));
  return [...pending, ...server];
}

const getEvents = () => withPending(KEYS.EVENTS, EP.EVENTS);
const getVaccines = () => withPending(KEYS.VACCINES, EP.VACCINES);

function mergeById(cacheKey, incoming) {
  const ids = new Set(incoming.map((r) => r.id));
  const kept = getLocal(cacheKey).filter((r) => !ids.has(r.id));
  setLocal(cacheKey, [...incoming, ...kept]);
}

/* ---------- areas ---------- */

async function loadAreas() {
  renderAreas(getLocal(KEYS.AREAS));
  if (!navigator.onLine) return;
  const serverAreas = await fetchList(EP.AREAS);
  if (serverAreas) {
    setLocal(KEYS.AREAS, serverAreas);
    renderAreas(serverAreas);
  }
}

function areaLabel(a) {
  return a.name_si ? `${a.gn_division} · ${a.name_si}` : a.gn_division;
}

function renderAreas(areas) {
  const last = getLocal(KEYS.LAST_AREA, '');
  const options = areas.length
    ? areas.map((a) => `<option value="${esc(a.id)}">${esc(areaLabel(a))}${a.ds_division ? ' (' + esc(a.ds_division) + ')' : ''}</option>`).join('')
    : '<option value="">Add a GN Division in the Areas tab first</option>';

  for (const id of ['ev-area', 'vac-area']) {
    const sel = $(id);
    const current = sel.value;
    sel.innerHTML = options;
    const wanted = current || String(last);
    if (wanted && areas.some((a) => String(a.id) === String(wanted))) sel.value = wanted;
  }

  $('areas-list').innerHTML = areas.length
    ? areas.map((a) => {
        const sub = [a.ds_division, a.phi_range].filter(Boolean).join(', ');
        const inUse = Number(a.record_count) > 0;
        return `
        <li>
          <span>
            <strong>${esc(a.gn_division)}</strong>
            ${a.name_si ? `<span class="si" lang="si">${esc(a.name_si)}</span>` : ''}
            ${sub ? `<br><small class="hint">${esc(sub)}</small>` : ''}
          </span>
          ${inUse
            ? '<span class="tag lock">In use</span>'
            : `<button type="button" class="link-btn remove-area" data-id="${esc(a.id)}">Remove</button>`}
        </li>`;
      }).join('')
    : '<li><span>No areas added yet</span></li>';

  if (typeof refreshGnPicker === 'function') refreshGnPicker();
}

async function handleAreaSubmit(e) {
  e.preventDefault();
  if (!validateForm(e.target)) return;
  if (!navigator.onLine) {
    showToast('Go online to add a new area.');
    return;
  }
  const phiRange = $('area-range').value.trim();
  const payload = {
    gn_division: $('area-gn').value.trim(),
    name_si: $('area-si').value.trim(),
    phi_range: phiRange,
    target_population: Number($('area-pop').value || 0)
  };
  const result = await postJSON(EP.AREAS, payload);
  if (result.status === 'ok') {
    if (phiRange) setLocal(KEYS.PHI_RANGE, phiRange);
    e.target.reset();
    $('area-range').value = phiRange;
    showToast('Area added.');
    await loadAreas();
  } else if (result.status === 'rejected') {
    showToast(result.error);
  } else {
    showToast('Could not reach the server. Try again.');
  }
}

// Returns { ok: true } or { ok: false, error }. The server refuses when the area has entries.
async function deleteArea(id) {
  try {
    const res = await fetch(`${EP.AREAS}?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok && isJson(res)) return { ok: true };
    const body = isJson(res) ? await res.json().catch(() => ({})) : {};
    return { ok: false, error: body.error || 'Could not remove the area. Try again.' };
  } catch {
    return { ok: false, error: 'Could not reach the server. Try again.' };
  }
}

async function removeArea(id) {
  if (!navigator.onLine) {
    showToast('Go online to remove an area.');
    return;
  }
  const area = getLocal(KEYS.AREAS).find((a) => String(a.id) === String(id));
  const ok = await uiConfirm({
    title: `Remove ${area ? area.gn_division : 'this area'}?`,
    message: 'It will be taken off your assigned areas. You can add it again later.',
    confirmText: 'Remove',
    danger: true
  });
  if (!ok) return;
  const result = await deleteArea(id);
  showToast(result.ok ? 'Area removed.' : result.error);
  if (result.ok) await loadAreas();
}

/* ---------- saving records ---------- */

// Tries the server first; if that is not possible, the record waits in the
// offline queue and is sent automatically later. Returns true if the record is safe.
async function submitRecord(endpoint, payload) {
  payload.client_id = uid();
  const result = await postJSON(endpoint, payload);

  if (result.status === 'ok') {
    showToast('Saved to cloud!');
    await refreshAllData();
    return true;
  }
  if (result.status === 'rejected') {
    showToast('Not saved: ' + result.error);
    return false;
  }

  const queue = getLocal(KEYS.PENDING);
  queue.push({ endpoint, payload });
  setLocal(KEYS.PENDING, queue);
  showToast('Saved offline. Will sync when online.');
  renderTodayDiary();
  renderMonthlySummary();
  return true;
}

async function handleEventSubmit(e) {
  e.preventDefault();
  if (!validateForm(e.target)) return;
  const btn = e.submitter;
  if (btn) btn.disabled = true;

  const type = $('ev-type').value;
  const now = new Date();
  const payload = {
    event_date: localDate(now),
    event_time: localTime(now),
    area_id: Number($('ev-area').value),
    event_type: type,
    location_name: $('ev-location').value.trim(),
    houses_checked: type === DENGUE ? Number($('ev-checked').value || 0) : 0,
    positive_findings: type === DENGUE ? Number($('ev-positive').value || 0) : 0,
    participants_count: type === AWARENESS ? Number($('ev-participants').value || 0) : 0,
    action_status: $('ev-status').value,
    summary: $('ev-summary').value.trim()
  };

  const saved = await submitRecord(EP.EVENTS, payload);
  if (saved) {
    e.target.reset();
    toggleEventFields();
    renderAreas(getLocal(KEYS.AREAS));
  }
  if (btn) btn.disabled = false;
}

async function handleVaccineSubmit(e) {
  e.preventDefault();
  if (!validateForm(e.target)) return;
  const btn = e.submitter;
  if (btn) btn.disabled = true;

  const payload = {
    record_date: localDate(),
    area_id: Number($('vac-area').value),
    clinic_location: $('vac-location').value.trim(),
    vaccine_type: $('vac-type').value,
    batch_number: $('vac-batch').value.trim(),
    doses_given: Number($('vac-doses').value),
    wastage_count: Number($('vac-wastage').value || 0),
    logged_time: localTime()      // only used to order the diary while the entry is pending
  };

  const saved = await submitRecord(EP.VACCINES, payload);
  if (saved) {
    e.target.reset();
    renderAreas(getLocal(KEYS.AREAS));
  }
  if (btn) btn.disabled = false;
}

/* ---------- sync ---------- */

let syncing = false;

async function syncPendingQueue(silent = false) {
  if (syncing) return;
  const queue = getLocal(KEYS.PENDING);
  if (queue.length === 0) {
    if (!silent) showToast('Everything is already synced.');
    return;
  }
  if (!navigator.onLine) {
    if (!silent) showToast('No internet connection.');
    return;
  }

  syncing = true;
  const remaining = [];
  let dropped = 0;

  for (let i = 0; i < queue.length; i++) {
    const result = await postJSON(queue[i].endpoint, queue[i].payload);
    if (result.status === 'retry') {
      remaining.push(...queue.slice(i)); // still offline / login expired — keep the rest
      break;
    }
    if (result.status === 'rejected') dropped++;
  }

  // keep anything the user saved while this sync was running
  const sentIds = new Set(queue.map((q) => q.payload.client_id));
  const addedMeanwhile = getLocal(KEYS.PENDING).filter((q) => !sentIds.has(q.payload.client_id));
  setLocal(KEYS.PENDING, [...remaining, ...addedMeanwhile]);
  syncing = false;

  await refreshAllData();
  await loadAreas();

  if (remaining.length > 0) {
    if (!silent) showToast('Some records are still waiting. Check your connection or sign-in.');
  } else if (dropped > 0) {
    showToast(`Synced. ${dropped} record(s) were rejected by the server.`);
  } else {
    showToast('All offline records synced!');
  }
}

async function refreshAllData() {
  if (navigator.onLine) {
    const [events, vaccines] = await Promise.all([fetchList(EP.EVENTS), fetchList(EP.VACCINES)]);
    if (events) setLocal(KEYS.EVENTS, events);
    if (vaccines) setLocal(KEYS.VACCINES, vaccines);
  }
  renderTodayDiary();
  renderMonthlySummary();
}

// The default fetch covers the last ~100 days; older months are fetched on demand.
async function onMonthChange() {
  const month = $('summary-month').value;
  if (month && navigator.onLine) {
    const [events, vaccines] = await Promise.all([
      fetchList(`${EP.EVENTS}?month=${month}`),
      fetchList(`${EP.VACCINES}?month=${month}`)
    ]);
    if (events) mergeById(KEYS.EVENTS, events);
    if (vaccines) mergeById(KEYS.VACCINES, vaccines);
  }
  renderMonthlySummary();
}

/* ---------- views ---------- */

// The server stamps records in UTC ('YYYY-MM-DD HH:MM:SS'); show them in local time.
function createdTime(value) {
  if (!value) return '';
  const d = new Date(String(value).replace(' ', 'T') + 'Z');
  return isNaN(d) ? '' : localTime(d);
}

function renderTodayDiary() {
  const today = localDate();
  const areaMap = Object.fromEntries(getLocal(KEYS.AREAS).map((a) => [String(a.id), a.gn_division]));
  const areaName = (id) => areaMap[String(id)] || 'Area';
  const num = (v) => Number(v) || 0;

  $('pending-banner').classList.toggle('hidden', getLocal(KEYS.PENDING).length === 0);

  const entries = [
    ...getEvents().filter((e) => e.event_date === today).map((e) => {
      const figures = [];
      if (num(e.houses_checked)) figures.push(`${num(e.houses_checked)} houses checked`);
      if (num(e.positive_findings)) figures.push(`<span class="alert">${num(e.positive_findings)} positive</span>`);
      if (num(e.participants_count)) figures.push(`${num(e.participants_count)} participants`);
      return {
        time: e.event_time || createdTime(e.created_at),
        pending: e._pending,
        title: e.event_type,
        where: [areaName(e.area_id), e.location_name].filter(Boolean).join(', '),
        figures: figures.join(', '),      // built only from numbers and fixed text
        note: e.action_status
      };
    }),
    ...getVaccines().filter((v) => v.record_date === today).map((v) => {
      const figures = [`${num(v.doses_given)} doses given`];
      if (num(v.wastage_count)) figures.push(`${num(v.wastage_count)} wasted`);
      return {
        time: v.logged_time || createdTime(v.created_at),
        pending: v._pending,
        title: `Vaccine: ${v.vaccine_type}`,
        where: [areaName(v.area_id), v.clinic_location].filter(Boolean).join(', '),
        figures: figures.join(', '),
        note: v.batch_number ? `Batch ${v.batch_number}` : ''
      };
    })
  ].sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')));

  const list = $('diary-list');
  if (entries.length === 0) {
    list.innerHTML = '<li class="entry-empty">Nothing logged today yet. Use Log work to add your first entry.</li>';
    return;
  }

  list.innerHTML = entries.map((x) => `
    <li class="entry ${x.pending ? 'pending' : ''}">
      <time>${esc(x.time || '--:--')}</time>
      <div class="entry-body">
        <div class="entry-title">${esc(x.title)}</div>
        <div class="entry-where">${esc(x.where)}</div>
        ${x.figures ? `<div class="entry-figures">${x.figures}</div>` : ''}
        ${x.note ? `<div class="entry-note">${esc(x.note)}</div>` : ''}
        ${x.pending ? '<span class="stamp">Waiting to sync</span>' : '<span class="saved">Saved</span>'}
      </div>
    </li>`).join('');
}

function renderBreakdown(id, entries, empty) {
  $(id).innerHTML = entries.length
    ? entries.map(([label, value]) =>
        `<li><span>${esc(label)}</span><i class="leader" aria-hidden="true"></i><strong>${esc(value)}</strong></li>`).join('')
    : `<li><span>${esc(empty)}</span></li>`;
}

function renderMonthlySummary() {
  const month = $('summary-month').value;
  if (!month) return;

  const events = getEvents().filter((e) => e.event_date && e.event_date.startsWith(month));
  const vaccines = getVaccines().filter((v) => v.record_date && v.record_date.startsWith(month));
  const sum = (list, field) => list.reduce((total, r) => total + Number(r[field] || 0), 0);

  $('stat-houses').textContent = sum(events, 'houses_checked');
  $('stat-positive').textContent = sum(events, 'positive_findings');
  $('stat-doses').textContent = sum(vaccines, 'doses_given');
  $('stat-events').textContent = events.length;

  const vac = {};
  vaccines.forEach((v) => {
    vac[v.vaccine_type] = vac[v.vaccine_type] || { doses: 0, wastage: 0 };
    vac[v.vaccine_type].doses += Number(v.doses_given || 0);
    vac[v.vaccine_type].wastage += Number(v.wastage_count || 0);
  });
  renderBreakdown(
    'vaccine-breakdown',
    Object.entries(vac).map(([k, v]) => [k, `${v.doses} doses, ${v.wastage} wasted`]),
    'No vaccine entries this month'
  );

  const food = {};
  events.filter((e) => e.event_type === FOOD).forEach((e) => {
    const key = e.action_status || 'No status';
    food[key] = (food[key] || 0) + 1;
  });
  renderBreakdown(
    'food-breakdown',
    Object.entries(food).map(([k, v]) => [k, v]),
    'No food inspections this month'
  );

  const ev = {};
  events.forEach((e) => {
    ev[e.event_type] = (ev[e.event_type] || 0) + 1;
  });
  renderBreakdown(
    'event-breakdown',
    Object.entries(ev).map(([k, v]) => [k, `${v} ${v === 1 ? 'entry' : 'entries'}`]),
    'No field entries this month'
  );
}
