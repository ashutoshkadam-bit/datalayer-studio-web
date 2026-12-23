// Adds what the website needs in place of the server and extension: a bookmarklet and capture upload.
const $ = (id) => document.getElementById(id);
$('generate').hidden = true;
$('pull').hidden = true;
$('manual').open = true;
$('manual').querySelector('summary').textContent = 'Refine with Claude (copy and paste)';

const snippet = await (await fetch('capture.js')).text();
const code = `(async()=>{const c=${snippet.slice(snippet.indexOf('(() => {')).trim()};const t=JSON.stringify(c);` +
  `try{await navigator.clipboard.writeText(t);alert('Capture copied: '+c.elements.length+' elements. Paste it into the studio.')}` +
  `catch(e){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([t]));a.download='capture.json';a.click()}})()`;
$('bookmarklet').href = `javascript:${encodeURIComponent(code)}`;
$('bookmarklet').onclick = (e) => { e.preventDefault(); $('status').textContent = 'Drag this button to your bookmarks bar, then click it on the page you want to capture.'; };
$('copySnippet').onclick = async () => { await navigator.clipboard.writeText(snippet); $('status').textContent = 'Snippet copied. Paste it into the DevTools console of your page.'; };

// Paste a capture anywhere on the page to add it and detect its events.
function addCapture(text) {
  let capture;
  try { capture = JSON.parse(text); } catch { return false; }
  if (!Array.isArray(capture?.elements)) return false;
  let box = [...document.querySelectorAll('#pages textarea[aria-label="Page capture"]')].find((t) => !t.value);
  if (!box) { $('addPage').click(); box = [...document.querySelectorAll('#pages textarea[aria-label="Page capture"]')].at(-1); }
  box.value = text;
  box.dispatchEvent(new Event('change'));
  $('auto').click();
  return true;
}
document.addEventListener('paste', (e) => {
  if (e.target.matches('input, textarea')) return;
  if (addCapture(e.clipboardData.getData('text'))) e.preventDefault();
});
$('captureFile').onchange = async (e) => {
  for (const file of e.target.files) if (!addCapture(await file.text())) $('status').textContent = `${file.name} is not a page capture.`;
  e.target.value = '';
};
