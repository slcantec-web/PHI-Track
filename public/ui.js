'use strict';

/*
 * Themed replacements for browser UI, so nothing pops up in the phone's own style:
 *   - uiEnhanceSelect(select)  every <select> becomes a button that opens a bottom-sheet menu
 *   - uiConfirm({...})         a themed confirm dialog (returns a Promise<boolean>)
 * The real <select> stays in the page (hidden), so .value, 'change' events and form
 * reset keep working for the rest of the app. Self-contained: loaded before app.js.
 */

const UI_CHEVRON = '<svg class="dd-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>';
const UI_CHECK = '<svg class="dd-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>';
const UI_CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>';

let uiCounter = 0;
let uiLocks = 0;

// search that ignores case and the invisible joiner marks used in Sinhala
const uiNorm = (s) =>
  String(s || '').normalize('NFC').replace(/[\u200b-\u200f\u202a-\u202e]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// tiny DOM builder; text always goes in as textContent, never as HTML
function uiEl(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;                  // static strings only
    else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'role') node.setAttribute(k, v);
    else node[k] = v;
  }
  children.forEach((c) => c && node.append(c));
  return node;
}

/* ---------- layers (sheet + dialog) ---------- */

function uiMount(layer, onEscape) {
  document.body.appendChild(layer);
  if (uiLocks++ === 0) document.body.classList.add('no-scroll');

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onEscape();
    } else if (e.key === 'Tab') {
      const items = [...layer.querySelectorAll('button, input')].filter((x) => !x.disabled);
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      if (!items.includes(document.activeElement)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener('keydown', onKey, true);

  return () => {
    document.removeEventListener('keydown', onKey, true);
    layer.remove();
    if (--uiLocks === 0) document.body.classList.remove('no-scroll');
  };
}

/* ---------- confirm dialog ---------- */

function uiConfirm({ title = 'Are you sure?', message = '', confirmText = 'OK', cancelText = 'Cancel', danger = false } = {}) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const titleId = `dlg-title-${++uiCounter}`;

    const cancelBtn = uiEl('button', { type: 'button', className: 'secondary-btn', text: cancelText, 'data-cancel': '' });
    const okBtn = uiEl('button', { type: 'button', className: danger ? 'danger-btn' : 'primary-btn', text: confirmText, 'data-confirm': '' });
    const modal = uiEl('div', { className: 'modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
      uiEl('h3', { id: titleId, text: title }),
      message ? uiEl('p', { className: 'modal-text', text: message }) : null,
      uiEl('div', { className: 'modal-actions' }, cancelBtn, okBtn));
    const layer = uiEl('div', { className: 'layer layer-center' }, modal);

    const unmount = uiMount(layer, () => done(false));
    function done(result) {
      unmount();
      if (previous && previous.focus) previous.focus();
      resolve(result);
    }
    cancelBtn.addEventListener('click', () => done(false));
    okBtn.addEventListener('click', () => done(true));
    layer.addEventListener('click', (e) => { if (e.target === layer) done(false); });
    (danger ? cancelBtn : okBtn).focus();      // for a destructive action the safe choice is focused first
  });
}

/* ---------- dropdown menus ---------- */

function uiEnhanceSelect(select) {
  if (select.dataset.dd) return;
  select.dataset.dd = '1';

  const wrap = uiEl('div', { className: 'dd' });
  select.parentNode.insertBefore(wrap, select);

  const btn = uiEl('button', { type: 'button', className: 'dd-btn', id: `${select.id || 'dd' + ++uiCounter}-btn` });
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  const text = uiEl('span', { className: 'dd-text' });
  btn.append(text);
  btn.insertAdjacentHTML('beforeend', UI_CHEVRON);
  wrap.append(btn, select);

  select.classList.add('dd-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');

  const label = select.id ? document.querySelector(`label[for="${select.id}"]`) : null;
  if (label) {
    label.id = label.id || `${select.id}-label`;
    btn.setAttribute('aria-labelledby', `${label.id} ${btn.id}`);
    label.addEventListener('click', (e) => { e.preventDefault(); btn.focus(); });
  }
  const title = () => (label ? label.textContent.replace('*', '').trim() : select.getAttribute('aria-label') || 'Choose');

  const sync = () => {
    const o = select.options[select.selectedIndex];
    text.textContent = o ? o.textContent : '';
    btn.disabled = select.disabled;
  };
  select._ddSync = sync;
  select._ddButton = btn;

  // keep the button in step with the real <select> however it is changed
  new MutationObserver(sync).observe(select, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled'] });
  select.addEventListener('change', sync);
  const valueProp = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  Object.defineProperty(select, 'value', {
    configurable: true,
    get() { return valueProp.get.call(this); },
    set(v) { valueProp.set.call(this, v); sync(); }
  });

  btn.addEventListener('click', () => uiOpenSheet(select, btn, title()));
  sync();
}

function uiOpenSheet(select, btn, title) {
  const opts = [...select.options];
  const searchable = opts.length > 8;

  const closeBtn = uiEl('button', { type: 'button', className: 'sheet-close', html: UI_CLOSE, 'aria-label': 'Close' });
  const search = searchable
    ? uiEl('input', { type: 'search', className: 'dd-search', placeholder: 'Search', autocomplete: 'off', 'aria-label': `Search ${title}` })
    : null;
  const list = uiEl('ul', { className: 'dd-list', role: 'listbox' });
  const sheet = uiEl('div', { className: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    uiEl('div', { className: 'sheet-head' }, uiEl('h3', { text: title }), closeBtn),
    search, list);
  const layer = uiEl('div', { className: 'layer' }, sheet);

  const unmount = uiMount(layer, () => finish());
  btn.setAttribute('aria-expanded', 'true');
  function finish() {
    unmount();
    btn.setAttribute('aria-expanded', 'false');
    btn.focus();
  }

  function render(filter = '') {
    const q = uiNorm(filter);
    list.textContent = '';
    let shown = 0;
    opts.forEach((o, i) => {
      if (q && !uiNorm(o.textContent).includes(q)) return;
      const selected = i === select.selectedIndex;
      const li = uiEl('li', {
        className: `dd-opt${selected ? ' selected' : ''}${o.disabled ? ' disabled' : ''}`,
        role: 'option', tabIndex: -1, 'aria-selected': String(selected), 'data-i': String(i)
      }, uiEl('span', { className: 'dd-opt-text', text: o.textContent }));
      if (selected) li.insertAdjacentHTML('beforeend', UI_CHECK);
      list.append(li);
      shown++;
    });
    if (!shown) list.append(uiEl('li', { className: 'dd-empty', text: 'No match' }));
  }

  function choose(i) {
    select.selectedIndex = i;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    select._ddSync();
    finish();
  }

  list.addEventListener('click', (e) => {
    const li = e.target.closest('.dd-opt');
    if (li && !li.classList.contains('disabled')) choose(Number(li.dataset.i));
  });
  list.addEventListener('keydown', (e) => {
    const items = [...list.querySelectorAll('.dd-opt')];
    const at = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); (items[at + 1] || items[0]).focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); (items[at - 1] || items[items.length - 1]).focus(); }
    else if (e.key === 'Home') { e.preventDefault(); items[0] && items[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); items.length && items[items.length - 1].focus(); }
    else if ((e.key === 'Enter' || e.key === ' ') && at >= 0) { e.preventDefault(); items[at].click(); }
  });
  if (search) {
    search.addEventListener('input', () => render(search.value));
    search.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); const f = list.querySelector('.dd-opt'); if (f) f.focus(); }
    });
  }
  closeBtn.addEventListener('click', finish);
  layer.addEventListener('click', (e) => { if (e.target === layer) finish(); });

  render();
  const current = list.querySelector('.selected') || list.querySelector('.dd-opt');
  if (current) {
    current.focus({ preventScroll: true });
    if (current.scrollIntoView) current.scrollIntoView({ block: 'center' });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('select').forEach(uiEnhanceSelect);
});

// form.reset() changes a select without any event, so refresh the buttons afterwards
document.addEventListener('reset', () => {
  setTimeout(() => document.querySelectorAll('select.dd-native').forEach((s) => s._ddSync && s._ddSync()), 0);
}, true);
