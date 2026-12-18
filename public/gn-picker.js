'use strict';

/*
 * Searchable GN Division picker (English + Sinhala).
 * Uses helpers from app.js ($, esc, getLocal, setLocal, postJSON, showToast, loadAreas, KEYS, EP).
 * Data comes from /data/gn-list.json (built by tools/build_gn_list.py) and is cached
 * by the service worker, so searching works offline.
 */

const GN = { rows: [], districts: [], ds: [], selected: new Set(), failed: false };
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
    list.map((x) => `<option value="${esc(x.id)}" data-d="${esc(x.d)}">${esc(x.en)} · ${esc(x.si)}</option>`).join('');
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

function gnUpdateAddButton() {
  const n = GN.selected.size;
  const btn = $('gn-add-btn');
  btn.disabled = n === 0;
  btn.textContent = n === 0 ? 'Add selected areas' : `Add ${n} selected area${n === 1 ? '' : 's'}`;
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

  const added = new Set(getLocal(KEYS.AREAS).map((a) => a.gn_code).filter(Boolean));
  GN.selected.forEach((life) => { if (added.has(life)) GN.selected.delete(life); });

  const matches = gnMatches();
  const shown = matches.slice(0, GN_MAX_SHOWN);
  $('gn-count').textContent = matches.length > GN_MAX_SHOWN
    ? `${matches.length} matches — showing the first ${GN_MAX_SHOWN}. Type more to narrow down.`
    : `${matches.length} match${matches.length === 1 ? '' : 'es'}`;

  box.innerHTML = shown.length
    ? shown.map((r) => {
        const isAdded = added.has(r.life);
        const isSel = GN.selected.has(r.life);
        return `
        <li>
          <label class="gn-item ${isAdded ? 'added' : isSel ? 'selected' : ''}">
            <input type="checkbox" value="${esc(r.life)}" ${isAdded || isSel ? 'checked' : ''} ${isAdded ? 'disabled' : ''} />
            <span class="gn-main">
              <strong>${esc(r.en)}</strong> <span class="si" lang="si">${esc(r.si)}</span>
              <small>${esc(r.ds ? r.ds.en : '')} · GN ${esc(r.code)}</small>
            </span>
            ${isAdded ? '<span class="tag">Added</span>' : ''}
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

async function gnAddSelected() {
  if (GN.selected.size === 0) return;
  if (!navigator.onLine) {
    showToast('Go online to add areas.');
    return;
  }

  const phi = $('gn-phi-range').value.trim();
  const byLife = new Map(GN.rows.map((r) => [r.life, r]));
  const payload = [...GN.selected].map((life) => byLife.get(life)).filter(Boolean).map((r) => ({
    gn_code: r.life,
    gn_division: r.en,
    name_si: r.si,
    ds_division: r.ds ? r.ds.en : '',
    district: r.dist ? r.dist.en : '',
    phi_range: phi
  }));

  const btn = $('gn-add-btn');
  btn.disabled = true;
  let failed = null;
  for (let i = 0; i < payload.length; i += 200) {       // the server takes up to 200 per request
    const result = await postJSON(EP.AREAS, payload.slice(i, i + 200));
    if (result.status !== 'ok') { failed = result; break; }
  }

  if (!failed) {
    if (phi) setLocal(KEYS.PHI_RANGE, phi);
    GN.selected.clear();
    showToast(`Added ${payload.length} area${payload.length === 1 ? '' : 's'}.`);
    await loadAreas();                    // re-renders the picker with "Added" tags
  } else {
    showToast(failed.status === 'rejected' ? failed.error : 'Could not reach the server. Try again.');
    await loadAreas();
  }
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
  $('gn-add-btn').addEventListener('click', gnAddSelected);

  $('gn-results').addEventListener('change', (e) => {
    const box = e.target.closest('input[type="checkbox"]');
    if (!box || box.disabled) return;
    if (box.checked) GN.selected.add(box.value); else GN.selected.delete(box.value);
    box.closest('.gn-item').classList.toggle('selected', box.checked);
    gnUpdateAddButton();
  });

  gnRender();            // shows "Loading list…"
  await gnLoad();
  if (!GN.failed) gnFillDistricts();
  gnRender();
});
