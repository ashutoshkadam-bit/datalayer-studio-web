// Excel export in the house format, and import of existing schema workbooks.
import ExcelJS from './exceljs-shim.js';
import { PARAMETERS } from './auto.js';
import { ECOM, pushCode, customDefinitions, normaliseEvent } from './rules.js';

const NAVY = 'FF1F3864', BLUE = 'FF2E75B6', GRID = 'FFBFBFBF';
const COLUMNS = [['Event Name', 26], ['Parameters Passed', 40], ['Sample Values', 34], ['Proposed DataLayer Code', 92],
  ['Trigger Conditions', 50], ['Implementation Notes', 60], ['Page URL', 46], ['Page Screenshot', 52]];
// The default layout is the five developer columns; the full layout adds samples, URL and screenshot.
const COMPACT = ['Event Name', 'Parameters Passed', 'Proposed DataLayer Code', 'Trigger Conditions', 'Implementation Notes'];
const columnsFor = (options) => (options.full ? COLUMNS : COLUMNS.filter(([h]) => COMPACT.includes(h)));
const thin = { style: 'thin', color: { argb: GRID } };
const border = { top: thin, left: thin, bottom: thin, right: thin };
const solid = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const clip = (s) => String(s ?? '').slice(0, 32000); // Excel's cell limit is 32,767

function paint(row, { font, fill }, count) {
  for (let c = 1; c <= count; c++) {
    const cell = row.getCell(c);
    cell.border = border;
    cell.font = { name: 'Arial', size: 10, ...font };
    cell.alignment = { wrapText: true, vertical: fill ? 'middle' : 'top', horizontal: 'left' };
    if (fill) cell.fill = solid(fill);
  }
}

const sheetName = (name, used) => {
  const base = (name.replace(/[\\/?*[\]:]/g, ' ').replace(/^'|'$/g, '').trim() || 'Schema').slice(0, 28);
  let n = base, i = 2;
  while (used.has(n.toLowerCase())) n = `${base} ${i++}`;
  used.add(n.toLowerCase());
  return n;
};

// Uint8Array only, so this file also runs in a browser.
const u16 = (b, i) => (b[i] << 8) | b[i + 1];
function pngSize(buf) { return { width: u16(buf, 18), height: u16(buf, 22) }; }
function jpegSize(buf) {
  for (let i = 2; i < buf.length - 8;) {
    const marker = buf[i + 1], len = u16(buf, i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { height: u16(buf, i + 5), width: u16(buf, i + 7) };
    i += 2 + len;
  }
  return { width: 800, height: 600 };
}

export async function exportWorkbook(events, { project = '', options = {}, screenshots = {}, skipped = [] } = {}) {
  const wb = new ExcelJS.Workbook();
  const used = new Set(['conventions & ga4 setup']);
  const sheets = Map.groupBy(events.filter((e) => !e.off), (e) => e.sheet);

  const columns = columnsFor(options);
  for (const [title, rows] of sheets) {
    const ws = wb.addWorksheet(sheetName(title, used), { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = columns.map(([, width]) => ({ width }));
    const head = ws.addRow(columns.map(([h]) => h));
    paint(head, { font: { size: 11, bold: true, color: { argb: 'FFFFFFFF' } }, fill: NAVY }, columns.length);
    head.height = 30;
    const shown = new Set();
    for (const [section, list] of Map.groupBy(rows, (e) => e.section)) {
      if (section) {
        const band = ws.addRow([section.toUpperCase()]);
        paint(band, { font: { size: 11, bold: true, color: { argb: 'FFFFFFFF' } }, fill: BLUE }, columns.length);
        ws.mergeCells(band.number, 1, band.number, columns.length);
        band.height = 22;
      }
      for (const e of list) {
        const params = e.params.map((p) => p.name).concat(e.items.length ? ['items'] : []);
        const samples = e.params.map((p) => p.sample).concat(e.items.length ? ['[see code]'] : []);
        const code = pushCode(e, options);
        const cells = { 'Event Name': e.name, 'Parameters Passed': params.join('\n'), 'Sample Values': samples.join('\n'),
          'Proposed DataLayer Code': code, 'Trigger Conditions': e.trigger, 'Implementation Notes': e.notes, 'Page URL': e.url };
        const row = ws.addRow(columns.map(([h]) => clip(cells[h])));
        paint(row, {}, columns.length);
        row.getCell(1).font = { name: 'Arial', size: 10, bold: true };
        row.height = Math.min(409, Math.max(60, 13 * Math.max(code.split('\n').length, params.length) + 8));
        const shot = options.full && screenshots[e.pageId];
        const m = shot && !shown.has(e.pageId) && /^data:image\/(png|jpeg);base64,(.+)$/s.exec(shot);
        if (m) {
          shown.add(e.pageId); // one picture per page, on its first event
          const buffer = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
          const size = m[1] === 'png' ? pngSize(buffer) : jpegSize(buffer);
          row.height = Math.max(row.height, 260);
          const scale = Math.min(355 / size.width, (row.height * 1.33 - 8) / size.height);
          ws.addImage(wb.addImage({ base64: m[2], extension: m[1] }), {
            tl: { col: 7.02, row: row.number - 1 + 0.01 },
            ext: { width: size.width * scale, height: size.height * scale }, editAs: 'oneCell'
          });
        }
      }
    }
  }
  addConventions(wb, events.filter((e) => !e.off), project, options, skipped);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

function addConventions(wb, events, project, options, skipped) {
  const ws = wb.addWorksheet('Conventions & GA4 Setup');
  ws.columns = [{ width: 34 }, { width: 18 }, { width: 16 }, { width: 80 }];
  const band = (text, fill = BLUE, size = 11) => {
    const r = ws.addRow([text]);
    ws.mergeCells(r.number, 1, r.number, 4);
    r.getCell(1).font = { name: 'Arial', size, bold: true, color: { argb: 'FFFFFFFF' } };
    r.getCell(1).fill = solid(fill);
    r.height = 22;
  };
  const line = (...cells) => {
    const r = ws.addRow(cells.map(clip));
    if (cells.length === 1) ws.mergeCells(r.number, 1, r.number, 4);
    r.eachCell((c) => { c.font = { name: 'Arial', size: 10 }; c.alignment = { wrapText: true, vertical: 'top' }; c.border = border; });
    if (cells.length === 1) r.height = Math.max(15, Math.ceil(cells[0].length / 140) * 14);
  };
  band(`${project || 'Website'} - GA4 / GTM dataLayer Schema · Conventions`, NAVY, 14);
  band('1 · NAMING AND DATA RULES');
  ['Event and parameter names are lower snake_case, start with a letter and are at most 40 characters.',
    'Use a GA4 recommended event whenever one fits.',
    'Parameter values are cut off at 100 characters. An event carries at most 25 parameters on a standard property.',
    'Never send personal data (email, phone, name, address, PAN, Aadhaar), masked or not.',
    'Fire lead and purchase events on the API success response, not on the button click.',
    options.nestEcommerce === false ? 'Ecommerce fields are sent flat. GTM tags need each field mapped by hand.'
      : 'Ecommerce fields sit inside the ecommerce object. Push { ecommerce: null } before each ecommerce event.'
  ].forEach((t) => line(t));
  const defs = customDefinitions(events);
  const table = (title, rows, limit) => {
    band(`${title} (${rows.length} of ${limit} on a standard property)`);
    rows.forEach((p) => line(p.name, p.type, 'Event', PARAMETERS[p.name] ?? `Sample: ${p.sample}`));
  };
  table('2 · CUSTOM DIMENSIONS TO REGISTER', defs.dimensions, 50);
  table('3 · CUSTOM METRICS TO REGISTER', defs.metrics, 50);
  band('4 · KEY EVENTS');
  events.filter((e) => e.keyEvent).forEach((e) => line(e.name, ECOM.includes(e.name) ? 'Ecommerce' : 'Lead / action', '', e.trigger));
  band('5 · GTM SETUP');
  ['One Custom Event trigger and one GA4 Event tag per event.', 'Data Layer Variables use version 2. Import the GTM file from the tool, then set the Measurement ID.',
    'Test in GTM Preview and GA4 DebugView before publishing.'].forEach((t) => line(t));
  if (skipped.length) {
    band('6 · NOT TRACKED ON PURPOSE');
    skipped.forEach((s) => line(s.reason, String(s.count), '', s.examples));
  }
}

const cellText = (v) => {
  if (v == null) return '';
  if (typeof v !== 'object') return String(v);
  if (v.richText) return v.richText.map((r) => r.text).join('');
  if (v.error) return '';
  return String(v.result ?? v.text ?? '');
};

const HEADERS = [['sample', /sample/], ['params', /parameter/], ['name', /event.?name|^event$/], ['code', /data.?layer|code/],
  ['trigger', /trigger|when it fires/], ['notes', /note/], ['url', /page.?url|url/], ['section', /^section/]];

// Reads any workbook that has an "Event Name" column; other columns are matched by heading.
export async function importWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const events = [];
  wb.eachSheet((ws) => {
    let map = null, section = '';
    ws.eachRow((row) => {
      const values = [];
      row.eachCell({ includeEmpty: true }, (c, i) => { values[i] = cellText(c.isMerged && c.master !== c ? null : c.value).trim(); });
      if (!map) {
        const found = {};
        values.forEach((v, i) => {
          const h = HEADERS.find(([k, re]) => !(k in found) && v && v.length < 60 && re.test(v.toLowerCase()));
          if (h) found[h[0]] = i;
        });
        if ('name' in found) map = found;
        return;
      }
      const get = (k) => (map[k] ? values[map[k]] ?? '' : '');
      const code = get('code'), name = get('name');
      if (!name || !/push|logEvent/i.test(code)) {
        const only = values.filter(Boolean);
        if (only.length === 1) section = only[0].slice(0, 80);
        return;
      }
      const names = get('params').split('\n').map((s) => s.replace(/^\d+[.)]\s*/, '').trim()).filter((s) => /^\w+$/.test(s));
      const samples = get('sample').split('\n').map((s) => s.replace(/^\d+[.)]\s*/, '').trim());
      events.push(normaliseEvent({
        sheet: ws.name, section: get('section') || section, name: name.split('\n')[0].replace(/\s*\(.*$/, ''), trigger: get('trigger'),
        notes: get('notes'), url: get('url'), rawCode: code,
        params: names.map((n, i) => ({ name: n, sample: samples[i] ?? '' }))
      }));
    });
  });
  return events;
}
