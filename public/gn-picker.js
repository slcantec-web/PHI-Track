'use strict';

/*
 * Searchable GN Division picker (English + Sinhala).
 * Tick a division to add it. Untick one you already added to remove it
 * (not possible once it has entries). "Save changes" applies both.
 *
 * Uses helpers from app.js ($, esc, getLocal, setLocal, postJSON, deleteArea, showToast,
 * loadAreas, KEYS, EP). Data comes from /data/gn-list.json (built by tools/build_gn_list.py)
 * and is cached by the service worker, so searching works offline.
 */

const GN = {
  rows: [], districts: [], ds: [], failed: false,
  selected: new Set(),   // GN codes ticked to ADD
  removed: new Set()     // GN codes of already-added areas that were unticked, to REMOVE
};
const GN_MAX_SHOWN = 50;

// Matching ignores case, extra spaces and the invisible joiner marks used in Sinhala.
const gnNorm = (s) =>
  String(s || '')
    .normalize('NFC')
    .replace(/[\u200b-\u200f\u202a-\u202e]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

async function gnLoad() {
  try {
    const res = await fetch('/data/gn-list.json');
    if (!res.ok) throw new Error('bad response');
    const d = await res.json();

    const distById = new Map(d.districts.map((x) => [x.id, x]));
    const dsByKey = new Map(d.ds.map((x) => [`${x.d}:${x.id}`, x]));

    GN.districts = d.districts;
    GN.ds = d.ds;
    GN.rows = d.gn
      .map(([life, code, si, en, did, sid]) => ({
        life, code, si, en, did, sid,
        dist: distById.get(did),
        ds: dsByKey.get(`${did}:${sid}`),
        enN: gnNorm(en),
        siN: gnNorm(si),
        key: gnNorm(`${en} ${si} ${code} ${life}`)
      }))
      .sort((a, b) => a.en.localeCompare(b.en));
  } catch {
    GN.failed = true;
  }
}

function gnFillDistricts() {
  const sel = $('gn-district');
  const all = GN.districts.length > 1 ? '<option value="">All districts</option>' : '';
  sel.innerHTML = all + GN.districts
    .map((d) => `<option value="${esc(d.id)}">${esc(d.en)} · ${esc(d.si)}</option>`).join('');
  gnFillDs();
}

function gnFillDs() {
  const did = $('gn-district').value;
  const list = GN.ds
    .filter((x) => !did || String(x.d) === did)
    .sort((a, b) => a.en.localeCompare(b.en));
  $('gn-ds').innerHTML = '<option value="">All DS divisions</option>' +
    list.map((x) => `<option value="${esc(x.id)}">${esc(x.en)} · ${esc(x.si)}</option>`).join('');
}

function gnMatches() {
  const did = $('gn-district').value;
  const sid = $('gn-ds').value;
  const tokens = gnNorm($('gn-search').value).split(' ').filter(Boolean);

  let list = GN.rows;
  if (did) list = list.filter((r) => String(r.did) === did);
  if (sid) list = list.filter((r) => String(r.sid) === sid);
  if (tokens.length) {
    list = list.filter((r) => tokens.every((t) => r.key.includes(t)));
    // names that START with what was typed come first
    const t0 = tokens[0];
    const rank = (r) =>
      r.enN.startsWith(t0) || r.siN.startsWith(t0) ? 0
        : (` ${r.enN}`.includes(` ${t0}`) || ` ${r.siN}`.includes(` ${t0}`)) ? 1 : 2;
    list = list.map((r) => [rank(r), r]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }
  return list;
}

// GN code -> the saved area (id, record_count) for areas that are already added
function gnAddedMap() {
  const map = new Map();
  getLocal(KEYS.AREAS).forEach((a) => { if (a.gn_code) map.set(a.gn_code, a); });
  return map;
}

function gnUpdateAddButton() {
  const add = GN.selected.size;
  const rem = GN.removed.size;
  $('gn-add-btn').disabled = add + rem === 0;

  const parts = [];
  if (add) parts.push(`${add} to add`);
  if (rem) parts.push(`${rem} to remove`);
  $('gn-changes').textContent = parts.join(', ');
}

function gnRender() {
  const box = $('gn-results');
  if (GN.failed) {
    $('gn-count').textContent = '';
    box.innerHTML = '<li class="gn-item"><span class="gn-main">Could not load the GN list. Open the app once with internet, then try again.</span></li>';
    return;
  }
  if (GN.rows.length === 0) {
    $('gn-count').textContent = 'Loading list…';
    box.innerHTML = '';
    return;
  }

  const added = gnAddedMap();
  // forget choices that no longer make sense (e.g. after a save, or if another phone changed the list)
  GN.selected.forEach((life) => { if (added.has(life)) GN.selected.delete(life); });
  GN.removed.forEach((life) => { if (!added.has(life)) GN.removed.delete(life); });

  const matches = gnMatches();
  const shown = matches.slice(0, GN_MAX_SHOWN);
  $('gn-count').textContent = matches.length > GN_MAX_SHOWN
    ? `${matches.length} matches. Showing the first ${GN_MAX_SHOWN}, type more to narrow down.`
    : `${matches.length} match${matches.length === 1 ? '' : 'es'}`;

  box.innerHTML = shown.length
    ? shown.map((r) => {
        const area = added.get(r.life);
        let cls = '', checked = false, disabled = false, tag = '';
        if (area) {
          const locked = Number(area.record_count) > 0;
          const removing = GN.removed.has(r.life);
          checked = !removing;
          disabled = locked;
          cls = locked ? 'locked' : removing ? 'removing' : 'added';
          tag = locked ? '<span class="tag lock">In use</span>'
            : removing ? '<span class="tag warn">Will be removed</span>'
            : '<span class="tag">Added</span>';
        } else if (GN.selected.has(r.life)) {
          checked = true;
          cls = 'selected';
        }
        return `
        <li>
          <label class="gn-item ${cls}">
            <input type="checkbox" value="${esc(r.life)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} />
            <span class="gn-main">
              <strong>${esc(r.en)}</strong> <span class="si" lang="si">${esc(r.si)}</span>
              <small>${esc(r.ds ? r.ds.en : '')}, GN ${esc(r.code)}</small>
            </span>
            ${tag}
          </label>
        </li>`;
      }).join('')
    : '<li class="gn-item"><span class="gn-main">No match. Try another spelling, or clear the filters.</span></li>';

  gnUpdateAddButton();
}

// called by app.js whenever the saved area list changes
function refreshGnPicker() {
  if (GN.rows.length || GN.failed) gnRender();
}

async function gnSaveChanges() {
  if (GN.selected.size + GN.removed.size === 0) return;
  if (!navigator.onLine) {
    showToast('Go online to change your areas.');
    return;
  }

  const btn = $('gn-add-btn');
  btn.disabled = true;

  const phi = $('gn-phi-range').value.trim();
  const byLife = new Map(GN.rows.map((r) => [r.life, r]));
  const added = gnAddedMap();

  // 1. add
  const toAdd = [...GN.selected].map((life) => byLife.get(life)).filter(Boolean).map((r) => ({
    gn_code: r.life,
    gn_division: r.en,
    name_si: r.si,
    ds_division: r.ds ? r.ds.en : '',
    district: r.dist ? r.dist.en : '',
    phi_range: phi
  }));
  let addedCount = 0, problem = '';
  for (let i = 0; i < toAdd.length; i += 200) {            // the server takes up to 200 per request
    const batch = toAdd.slice(i, i + 200);
    const result = await postJSON(EP.AREAS, batch);
    if (result.status === 'ok') addedCount += batch.length;
    else { problem = result.status === 'rejected' ? result.error : 'Could not reach the server. Try again.'; break; }
  }

  // 2. remove (the server refuses any area that has entries)
  let removedCount = 0;
  const blocked = [];
  for (const life of [...GN.removed]) {
    const area = added.get(life);
    if (!area) continue;
    const result = await deleteArea(area.id);
    if (result.ok) removedCount++;
    else blocked.push(area.gn_division);
  }

  GN.selected.clear();
  GN.removed.clear();
  if (phi && addedCount) setLocal(KEYS.PHI_RANGE, phi);

  const done = [];
  if (addedCount) done.push(`${addedCount} added`);
  if (removedCount) done.push(`${removedCount} removed`);
  let msg = done.length ? `Saved: ${done.join(', ')}.` : '';
  if (blocked.length) msg += ` Not removed, already has entries: ${blocked.join(', ')}.`;
  if (problem) msg += ` ${problem}`;
  showToast(msg.trim() || 'No changes saved.');

  await loadAreas();               // refreshes the picker, the dropdowns and the assigned list
  gnUpdateAddButton();
}

document.addEventListener('DOMContentLoaded', async () => {
  $('gn-phi-range').value = getLocal(KEYS.PHI_RANGE, '');

  let timer;
  $('gn-search').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(gnRender, 120);
  });
  $('gn-district').addEventListener('change', () => { gnFillDs(); gnRender(); });
  $('gn-ds').addEventListener('change', gnRender);
  $('gn-add-btn').addEventListener('click', gnSaveChanges);

  $('gn-results').addEventListener('change', (e) => {
    const box = e.target.closest('input[type="checkbox"]');
    if (!box || box.disabled) return;
    const life = box.value;

    if (gnAddedMap().has(life)) {                 // an area that is already saved
      if (box.checked) GN.removed.delete(life); else GN.removed.add(life);
    } else if (box.checked) {
      GN.selected.add(life);
    } else {
      GN.selected.delete(life);
    }

    gnRender();
    const again = [...$('gn-results').querySelectorAll('input')].find((i) => i.value === life);
    if (again) again.focus({ preventScroll: true });
  });

  gnRender();            // shows "Loading list…"
  await gnLoad();
  if (!GN.failed) gnFillDistricts();
  gnRender();
});
