import { check, pushCode, normaliseEvent, normalisePlan } from './rules.js';
import { autoEvents } from './auto.js';
import { api } from './api.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null));
  return n;
};
const say = (m) => { $('status').textContent = m; };
const act = (fn) => async (event) => { try { await fn(event); } catch (e) { say(e.message); } };

// The project is kept in IndexedDB because screenshots are too large for localStorage.
const store = await new Promise((resolve) => {
  const open = indexedDB.open('dlstudio', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('kv');
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => resolve(null);
});
const saved = store && await new Promise((resolve) => {
  const get = store.transaction('kv').objectStore('kv').get('state');
  get.onsuccess = () => resolve(get.result); get.onerror = () => resolve(null);
});
const state = saved ?? { project: '', pages: [], events: [] };
let timer;
const persist = () => { clearTimeout(timer); timer = setTimeout(() => store?.transaction('kv', 'readwrite').objectStore('kv').put(state, 'state'), 300); };
const newPage = (extra = {}) => ({ id: crypto.randomUUID(), url: '', screenshot: '', capture: null, notes: '', ...extra });
const options = () => ({ nestEcommerce: $('nest').checked, full: $('full').checked });

const readFile = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result); r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

// A tall screenshot becomes several readable tiles; `maxHeight` 0 returns one small preview.
async function tiles(dataUrl, maxHeight = 1600) {
  if (!dataUrl) return [];
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const draw = (top, height, width) => {
    const scale = width / img.width;
    const c = el('canvas', { width, height: Math.max(1, Math.round(height * scale)) });
    c.getContext('2d').drawImage(img, 0, top, img.width, height, 0, 0, width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  };
  if (!maxHeight) return [draw(0, Math.min(img.height, img.width * 2.2), Math.min(700, img.width))];
  const width = Math.min(1400, img.width), step = maxHeight * img.width / width, out = [];
  for (let top = 0; top < img.height && out.length < 20; top += step) out.push(draw(top, Math.min(step, img.height - top), width));
  return out;
}

function pageRow(page, i) {
  const bind = (tag, key, props) => {
    const n = el(tag, { ...props, value: page[key] });
    n.oninput = () => { page[key] = n.value; persist(); renderPageList(); };
    return n;
  };
  const file = el('input', { type: 'file', accept: 'image/*', ariaLabel: `Screenshot for page ${i + 1}` });
  file.onchange = act(async () => { page.screenshot = await readFile(file.files[0]); persist(); renderPages(); });
  const capture = el('textarea', { placeholder: 'Optional capture JSON', ariaLabel: 'Page capture', value: page.capture ? JSON.stringify(page.capture) : '' });
  capture.onchange = () => {
    try { page.capture = capture.value.trim() ? JSON.parse(capture.value) : null; page.url ||= page.capture?.url ?? ''; persist(); renderPages(); }
    catch { say('That capture is not valid JSON.'); }
  };
  const remove = el('button', { textContent: 'Remove', onclick: () => { state.pages.splice(i, 1); persist(); renderPages(); } });
  return el('tr', {},
    el('td', {}, bind('input', 'url', { placeholder: 'https://', ariaLabel: 'Website URL' })),
    el('td', {}, page.screenshot ? el('img', { src: page.screenshot, className: 'thumb', alt: `Screenshot of page ${i + 1}` }) : null, file),
    el('td', {}, capture),
    el('td', {}, bind('textarea', 'notes', { ariaLabel: 'Notes' })),
    el('td', {}, remove));
}
const renderPageList = () => {
  const at = $('manualPage').value;
  $('manualPage').replaceChildren(...state.pages.map((p, i) => el('option', { value: p.id, textContent: p.url || `Page ${i + 1}` })));
  if (state.pages.some((p) => p.id === at)) $('manualPage').value = at;
};
const renderPages = () => { $('pages').tBodies[0].replaceChildren(...state.pages.map(pageRow)); renderPageList(); };

const FIELD_COLUMNS = ['name', 'type', 'sample', 'code'];
function fieldTable(event, key, refresh) {
  const table = el('table', { className: 'fields' }, el('tr', {}, ...(key === 'items' ? ['Item field'] : ['Parameter']).concat('Type', 'Sample value', 'In code', '').map((h) => el('th', { textContent: h }))));
  event[key].forEach((p, i) => table.append(el('tr', {}, ...FIELD_COLUMNS.map((col) => {
    const input = col === 'type'
      ? el('select', {}, ...['string', 'number', 'boolean'].map((v) => el('option', { textContent: v })))
      : el('input', {});
    input.value = p[col]; input.ariaLabel = col;
    input.onchange = () => { p[col] = input.value; event.rawCode = ''; refresh(); };
    return el('td', {}, input);
  }), el('td', {}, el('button', { textContent: '×', ariaLabel: 'Delete', onclick: () => { event[key].splice(i, 1); event.rawCode = ''; refresh(); } })))));
  const add = el('button', { textContent: key === 'items' ? 'Add item field' : 'Add parameter',
    onclick: () => { event[key].push({ name: 'new_field', type: 'string', sample: '', code: '', required: false }); event.rawCode = ''; refresh(); } });
  return el('div', { className: 'scroll' }, table, add);
}

const open = new WeakSet();
function eventCard(e) {
  const card = el('article');
  const refresh = () => { persist(); card.replaceWith(eventCard(e)); renderSummary(); };
  card.className = e.off ? 'event off' : 'event';
  const input = (label, key, tag = 'input') => {
    const n = el(tag, { value: e[key] });
    n.onchange = () => { e[key] = n.value; if (key === 'name') e.rawCode = ''; refresh(); };
    return el('label', {}, label, n);
  };
  const toggle = (label, key, invert = false) => {
    const box = el('input', { type: 'checkbox', checked: invert ? !e[key] : e[key] });
    box.onchange = () => { e[key] = invert ? !box.checked : box.checked; refresh(); };
    return el('label', {}, box, ` ${label}`);
  };
  const details = el('details', { open: open.has(e) },
    el('summary', { textContent: `Parameters (${e.params.length}), items (${e.items.length}) and code` }),
    fieldTable(e, 'params', refresh), fieldTable(e, 'items', refresh),
    el('pre', { textContent: pushCode(e, options()) }));
  details.ontoggle = () => { if (details.open) open.add(e); else open.delete(e); };
  card.append(
    el('div', { className: 'row' }, toggle('Include', 'off', true), toggle('Key event', 'keyEvent'),
      el('button', { textContent: 'Delete', onclick: () => { state.events.splice(state.events.indexOf(e), 1); persist(); renderEvents(); } })),
    el('div', { className: 'grid' }, input('Event name', 'name'), input('Sheet', 'sheet'), input('Section', 'section'), input('Page URL', 'url')),
    el('div', { className: 'grid' }, input('Trigger conditions', 'trigger', 'textarea'), input('Implementation notes', 'notes', 'textarea')),
    details,
    ...check(e).map((i) => el('p', { className: i.bad ? 'issue bad' : 'issue', textContent: `${i.bad ? 'Fix' : 'Note'}: ${i.m}` })));
  return card;
}
function renderSummary() {
  const on = state.events.filter((e) => !e.off), issues = on.flatMap(check);
  $('summary').textContent = state.events.length
    ? `${on.length} events included, ${issues.filter((i) => i.bad).length} to fix, ${issues.filter((i) => !i.bad).length} notes.`
    : 'No events yet.';
}
const renderEvents = () => { $('events').replaceChildren(...state.events.map(eventCard)); renderSummary(); };

function addEvents(events, page) {
  let added = 0;
  // Claude's version of an event replaces the automatically detected one.
  if (page) state.events = state.events.filter((x) => !(x.auto && events.some((e) => e.name === x.name)));
  for (const e of events) {
    const same = state.events.find((x) => x.name === e.name && x.sheet === e.sheet && x.section === e.section);
    if (same) continue;
    state.events.push({ ...e, url: e.url || page?.url || '', pageId: page?.id ?? '' });
    added++;
  }
  persist(); renderEvents();
  return added;
}
const known = () => state.events.filter((e) => !e.auto).map((e) => `${e.name}(${e.params.map((p) => p.name).join(' ')})`);
const request = (page) => ({ page: { url: page.url, notes: page.notes, capture: page.capture }, useLibrary: $('useLibrary').checked, knownEvents: known() });

$('generate').onclick = act(async () => {
  const pages = state.pages.filter((p) => p.screenshot || p.capture);
  if (!pages.length) return say('Add a screenshot or capture first.');
  $('generate').disabled = true;
  try {
    for (const [i, page] of pages.entries()) {
      say(`Analysing page ${i + 1} of ${pages.length}. This can take a few minutes.`);
      const result = await api('generate', 'POST', { ...request(page), images: await tiles(page.screenshot) });
      const added = addEvents(result.events, page);
      say(`Added ${added} events, using ${result.examples} library examples.`);
    }
  } finally { $('generate').disabled = false; }
});

const manualPage = () => state.pages.find((p) => p.id === $('manualPage').value);
$('copyPrompt').onclick = act(async () => {
  const page = manualPage();
  if (!page) return say('Add a page first.');
  const { prompt, examples } = await api('prompt', 'POST', request(page));
  await navigator.clipboard.writeText(prompt);
  say(`Prompt copied, with ${examples} library examples. Attach the screenshots in claude.ai.`);
});
$('addReply').onclick = act(async () => {
  const plan = await api('parse', 'POST', { text: $('reply').value });
  say(`Added ${addEvents(plan.events, manualPage())} events.`);
  $('reply').value = '';
});

function download(name, blob) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const fileName = () => (state.project || 'datalayer').replace(/[^\w -]/g, '').trim() || 'datalayer';
$('xlsx').onclick = act(async () => {
  if (!state.events.some((e) => !e.off)) return say('There are no events to export.');
  say('Building the workbook.');
  const screenshots = {};
  for (const p of state.pages) if (p.screenshot) screenshots[p.id] = (await tiles(p.screenshot, 0))[0];
  const { base64 } = await api('export/xlsx', 'POST', { events: state.events, project: state.project, options: options(), screenshots, skipped: state.skipped });
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  download(`${fileName()} - DataLayer Schema.xlsx`, new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  say('Excel downloaded.');
});
$('gtm').onclick = act(async () => {
  if (!state.events.some((e) => !e.off)) return say('There are no events to export.');
  const { text } = await api('export/gtm', 'POST', { events: state.events, options: options() });
  download(`${fileName()} - GTM import.json`, new Blob([text], { type: 'application/json' }));
  say('In GTM use Admin, Import container, Merge. Then set the Measurement ID.');
});

async function renderLibrary() {
  const list = await api('library');
  $('library').replaceChildren(...list.map((l) => el('li', {}, `${l.name} (${l.events} events, ${l.source}) `,
    el('button', { textContent: 'Remove', onclick: act(async () => { await api('library', 'DELETE', { id: l.id }); await renderLibrary(); }) }))));
}
$('approve').onclick = act(async () => {
  const events = state.events.filter((e) => !e.off);
  if (!events.length) return say('There are no events to approve.');
  await api('library', 'POST', { name: state.project || 'Approved plan', events });
  await renderLibrary();
  say('Added to the library. New pages will learn from it.');
});
$('import').onchange = act(async () => {
  const results = [];
  for (const file of $('import').files) {
    try {
      const { count } = await api('import', 'POST', { name: file.name.replace(/\.xlsx$/i, ''), base64: (await readFile(file)).split(',')[1] });
      results.push(`${file.name}: ${count}`);
    } catch (e) { results.push(`${file.name}: ${e.message}`); }
  }
  $('import').value = '';
  await renderLibrary();
  say(`Imported. ${results.join('; ')}`);
});
$('saveRules').onclick = act(async () => { await api('rules', 'POST', { rules: $('rules').value }); say('Rules saved.'); });

$('addPage').onclick = () => { state.pages.push(newPage()); persist(); renderPages(); };
// Rebuilds the detected events from every captured page; hand-made and Claude events are kept.
function detect() {
  const captures = state.pages.filter((p) => p.capture).map((p) => ({ ...p.capture, url: p.url || p.capture.url, pageId: p.id }));
  const kept = state.events.filter((e) => !e.auto);
  const all = autoEvents(captures, { everything: $('everything').checked });
  state.skipped = all.skipped;
  const found = all.filter((e) => !kept.some((k) => k.name === e.name));
  state.events = [...kept, ...found];
  persist(); renderEvents();
  return found.length;
}
$('auto').onclick = act(async () => {
  if (!state.pages.some((p) => p.capture?.elements)) return say('Capture a page with the extension first. Screenshots alone need Claude.');
  const count = detect();
  say(`Detected ${count} events. ${(state.skipped ?? []).reduce((n, s) => n + s.count, 0)} minor elements left out; they are listed in the Excel.`);
});
let pulling = false;
async function pull(quiet) {
  if (pulling) return;
  pulling = true;
  try {
    const items = await api('inbox');
    for (const item of items) {
      state.pages = state.pages.filter((p) => p.url || p.screenshot || p.capture);
      state.pages.push(newPage({ url: item.url, capture: item.capture, screenshot: item.screenshot }));
      await api('inbox', 'DELETE', { id: item.id });
    }
    if (items.length) { persist(); renderPages(); say(`Added ${items.length} page(s) and detected ${detect()} events.`); }
    else if (!quiet) say('Nothing waiting from the extension.');
  } finally { pulling = false; }
}
$('pull').onclick = act(() => pull(false));
window.addEventListener('focus', act(() => pull(true)));
document.addEventListener('paste', act(async (e) => {
  const images = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
  for (const file of images) {
    const screenshot = await readFile(file);
    const empty = state.pages.find((p) => !p.screenshot);
    if (empty) empty.screenshot = screenshot; else state.pages.push(newPage({ screenshot }));
  }
  if (images.length) { persist(); renderPages(); }
}));
$('addEvent').onclick = () => { state.events.push(normaliseEvent({ name: 'new_event' })); persist(); renderEvents(); };
$('clear').onclick = () => { if (confirm('Remove all events from this project?')) { state.events = []; persist(); renderEvents(); } };
$('project').value = state.project;
$('project').oninput = () => { state.project = $('project').value; persist(); };
$('nest').onchange = renderEvents;
state.events = normalisePlan(state).events;

if (!state.pages.length) state.pages.push(newPage());
renderPages(); renderEvents();
act(async () => {
  if (!(await api('status')).ai) { $('manual').open = true; say(''); }
  $('rules').value = (await api('rules')).rules;
  await renderLibrary();
  await pull(true);
})();
