// Website version: no server. The library and rules stay in this visitor's browser.
import { normalisePlan } from './rules.js';
import { buildPrompt, pickExamples, parseReply } from './prompt.js';
import { exportWorkbook, importWorkbook } from './excel.mjs';
import { gtmContainer } from './gtm.mjs';

const db = new Promise((resolve, reject) => {
  const open = indexedDB.open('dlstudio-library', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('plans', { keyPath: 'id' });
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});
const tx = async (mode, run) => {
  const store = (await db).transaction('plans', mode).objectStore('plans');
  return new Promise((resolve, reject) => { const r = run(store); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
};
const all = () => tx('readonly', (s) => s.getAll());
const save = (name, events, source) => tx('readwrite', (s) => s.put({ id: crypto.randomUUID(), name, source, events }));
const rules = () => localStorage.getItem('dl-rules') ?? '';
const toBase64 = (bytes) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

const routes = {
  'GET status': async () => ({ ai: false }),
  'GET inbox': async () => [],
  'GET library': async () => (await all()).map((l) => ({ id: l.id, name: l.name, source: l.source, events: l.events.length })),
  'POST library': async (input) => { await save(input.name || 'Approved plan', normalisePlan(input).events, 'approved'); return {}; },
  'DELETE library': async (input) => { await tx('readwrite', (s) => s.delete(input.id)); return {}; },
  'POST import': async (input) => {
    const events = await importWorkbook(Uint8Array.from(atob(input.base64), (c) => c.charCodeAt(0)));
    if (!events.length) throw new Error('No rows found. The sheet needs an "Event Name" column and dataLayer code.');
    await save(input.name, events, 'imported');
    return { count: events.length };
  },
  'GET rules': async () => ({ rules: rules() }),
  'POST rules': async (input) => { localStorage.setItem('dl-rules', input.rules); return {}; },
  'POST prompt': async (input) => {
    const page = input.page ?? {};
    const query = [page.url, page.capture?.title, ...(page.capture?.headings ?? []), page.notes].join(' ');
    const examples = pickExamples(input.useLibrary === false ? [] : await all(), query);
    return { examples: examples.length, prompt: buildPrompt({ page, notes: page.notes, rules: rules(), examples, knownEvents: input.knownEvents ?? [] }) };
  },
  'POST parse': async (input) => normalisePlan(parseReply(input.text)),
  'POST export/xlsx': async (input) => ({ base64: toBase64(await exportWorkbook(normalisePlan(input).events, input)) }),
  'POST export/gtm': async (input) => ({ text: gtmContainer(normalisePlan(input).events, input.options) })
};

export const api = async (path, method = 'GET', body) => routes[`${method} ${path}`](body);
