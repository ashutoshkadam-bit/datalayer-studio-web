/* Page capture: run by the extension, or paste into the DevTools console.
   Lists every clickable element and form. No typed values, cookies or storage are read. */
(() => {
  const clean = (s) => String(s || '')
    .replace(/\s+/g, ' ').trim()
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/\+?\d[\d ()-]{7,}\d/g, '[number]')
    .replace(/^(hi|hello|welcome)[, ]+.+/i, '$1 [name]')
    .slice(0, 80);
  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && getComputedStyle(el).visibility !== 'hidden';

  // Includes open shadow roots, where many design systems keep their buttons.
  const nodes = [];
  const walk = (root) => root.querySelectorAll('*').forEach((el) => { nodes.push(el); if (el.shadowRoot) walk(el.shadowRoot); });
  walk(document.body);

  const up = (el, test) => {
    for (let n = el; n && n !== document.body; n = n.parentElement || n.getRootNode().host) if (test(n)) return n;
    return null;
  };
  const hint = (n) => `${n.tagName} ${n.getAttribute('role') || ''} ${typeof n.className === 'string' ? n.className : ''} ${n.id}`.toLowerCase();
  const inside = (el, re) => !!up(el, (n) => re.test(hint(n)));
  const region = (el) => {
    if (up(el, (n) => n.matches('dialog,[role="dialog"],[aria-modal="true"]') || /modal|popup|drawer|lightbox/.test(hint(n)))) return 'popup';
    if (up(el, (n) => n.matches('footer,[role="contentinfo"]') || /(^|[\s_-])footer/.test(hint(n)))) return 'footer';
    if (up(el, (n) => n.matches('header,[role="banner"]') || /(^|[\s_-])(header|navbar|topbar)/.test(hint(n)))) return 'header';
    if (up(el, (n) => n.matches('nav,aside,[role="navigation"]'))) return 'nav';
    return 'main';
  };
  const heading = (el) => {
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const h = n.querySelector('h1,h2,h3,h4');
      if (h && h !== el) return clean(h.textContent);
    }
    return '';
  };
  const menuPath = (el) => {
    const path = [];
    for (let li = el.closest('li')?.parentElement?.closest('li'); li; li = li.parentElement?.closest('li')) {
      const first = li.querySelector(':scope > a, :scope > button, :scope > span, :scope > div');
      if (first && !first.contains(el)) path.unshift(clean(first.textContent));
    }
    return path;
  };
  const labelOf = (el) => clean(el.getAttribute('aria-label') || el.innerText || (el.tagName === 'INPUT' ? el.value : '') ||
    el.querySelector('img')?.alt || el.getAttribute('title') || el.querySelector('svg title')?.textContent || el.textContent);

  const CLICKABLE = 'a[href],button,summary,select,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="switch"],[onclick],input[type="button"],input[type="submit"],input[type="checkbox"],input[type="radio"],input[type="range"],input[type="search"],video,audio';
  const found = new Set(nodes.filter((el) => el.matches(CLICKABLE)));
  // Cards and tiles that are clickable only through script show a pointer cursor.
  for (const el of nodes) {
    if (found.has(el) || !el.parentElement || !visible(el)) continue;
    if (getComputedStyle(el).cursor !== 'pointer' || getComputedStyle(el.parentElement).cursor === 'pointer') continue;
    if (el.matches('label') || el.closest(CLICKABLE) || el.querySelector(CLICKABLE)) continue;
    found.add(el);
  }

  const elements = [];
  for (const el of found) {
    const where = region(el);
    const shown = visible(el);
    // Closed menus and popups still need tracking; other hidden content does not.
    if (!shown && where === 'main') continue;
    let href = '', host = '', scheme = '';
    if (el.href && typeof el.href === 'string') {
      try {
        const u = new URL(el.href, location.href);
        scheme = u.protocol.replace(':', '');
        host = u.hostname;
        href = /^https?$/.test(scheme) ? u.pathname : '';
      } catch (e) { /* not a URL */ }
    }
    const card = up(el, (n) => /card|tile|product|package|listing|item-box|plan/.test(hint(n)) && !/^(ul|ol|nav|body)/.test(hint(n)));
    elements.push({
      tag: el.tagName.toLowerCase(), type: el.getAttribute('type') || '', role: el.getAttribute('role') || '',
      label: labelOf(el), href, host, scheme, external: !!host && host !== location.hostname, region: where, hidden: !shown,
      heading: where === 'main' || where === 'popup' ? heading(el) : '',
      menu: where === 'main' ? [] : menuPath(el),
      hint: clean(`${hint(el)} ${el.parentElement ? hint(el.parentElement) : ''} ${el.getAttribute('name') || ''}`),
      media: !!el.querySelector('img,svg,picture'),
      card: card ? clean(card.querySelector('h1,h2,h3,h4,h5,[class*="title"],[class*="name"]')?.textContent) || (card === el ? labelOf(el) : '') : '',
      price: !!card && /(₹|\$|€|£|Rs\.?\s?\d|INR)/.test(card.textContent),
      banner: inside(el, /hero|banner|carousel|slider|swiper|slick/),
      filter: inside(el, /filter|facet|refine/), expands: el.hasAttribute('aria-expanded') || el.tagName === 'SUMMARY',
      faq: inside(el, /faq|accordion/), formId: el.form ? String([...document.forms].indexOf(el.form)) : ''
    });
  }

  const forms = [...document.forms].map((f, i) => ({
    formId: String(i), id: clean(f.id || f.getAttribute('name')), action: (f.getAttribute('action') || '').split('?')[0].slice(0, 80),
    heading: heading(f) || clean(f.querySelector('h1,h2,h3,h4,legend')?.textContent), region: region(f), hint: clean(hint(f)),
    submit: clean([...f.querySelectorAll('button:not([type="button"]),input[type="submit"]')].map(labelOf).join(' ')),
    fields: [...f.elements].filter((e) => e.type !== 'hidden' && !/^(FIELDSET|BUTTON)$/.test(e.tagName) && !/submit|button/.test(e.type))
      .map((e) => ({ type: e.type, name: clean(e.name || e.id || e.placeholder) }))
  }));

  const products = [];
  document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
    try {
      const each = (n) => {
        if (Array.isArray(n)) return n.forEach(each);
        if (!n || typeof n !== 'object') return;
        if (n['@graph']) each(n['@graph']);
        if (/Product|ItemList/.test(String(n['@type']))) {
          const offer = [].concat(n.offers || [])[0] || {};
          products.push({ type: String(n['@type']), name: clean(n.name), sku: clean(n.sku), brand: clean(n.brand?.name || n.brand), price: offer.price ?? '', currency: offer.priceCurrency || '' });
        }
      };
      each(JSON.parse(s.textContent));
    } catch (e) { /* ignore malformed JSON-LD */ }
  });

  const capture = {
    url: location.origin + location.pathname, title: clean(document.title), lang: document.documentElement.lang || '',
    headings: [...new Set(nodes.filter((e) => /^H[1-3]$/.test(e.tagName) && visible(e)).map((e) => clean(e.innerText)))].filter(Boolean),
    elements, forms, structuredData: products.slice(0, 30),
    // Event and key names only, never values.
    existingDataLayer: [...new Set((Array.isArray(window.dataLayer) ? window.dataLayer : [])
      .filter((e) => e && typeof e.event === 'string')
      .map((e) => `${e.event} {${Object.keys(e).filter((k) => k !== 'event').join(',')}}`))]
  };

  try {
    copy(JSON.stringify(capture)); // DevTools console helper
    console.log(`Page capture copied: ${elements.length} clickable elements, ${forms.length} forms.`);
  } catch (e) { /* run by the extension */ }
  return capture;
})()
