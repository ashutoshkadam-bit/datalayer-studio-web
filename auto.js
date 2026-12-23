// Turns a page capture into a full tracking schema with fixed rules. No AI, no limit on events.
import { normaliseEvent } from './rules.js';

const GLOBAL = 'Navigation & Global', CONTENT = 'Page Interactions', FORMS = 'Forms & Leads', SHOP = 'Ecommerce Funnel';

export const slug = (s, max = 40) => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '_')
  .replace(/^[_\d]+/, '').slice(0, max).replace(/_+$/, '');

export function pageName(url) {
  try {
    const first = new URL(url).pathname.split('/').filter(Boolean)[0];
    return first ? first.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 28) : 'Homepage';
  } catch { return 'Schema'; }
}

const SOCIAL = /(^|\.)(facebook|instagram|twitter|x|linkedin|youtube|pinterest|threads|snapchat)\.(com|in)$|(^|\.)t\.me$/;
const ON_SUCCESS = 'Fire on the success response from the server, not on the button click.';
const NO_PII = 'Do not send any typed value that identifies a person.';

// Every custom parameter is shared between events, so a property stays far below its limits.
export const PARAMETERS = {
  page_type: 'Kind of page', category: 'Top-level menu or page section', category_2: 'Sub-menu, column or card group', category_3: 'Item clicked inside category_2',
  cta_text: 'Visible text of the element', cta_location: 'header, footer, body, banner or popup', link_url: 'Path the element leads to',
  content_title: 'Banner, card or question title', position: 'Position in its row or list', option_type: 'Filter, sort, tab or method group',
  option_value: 'Value the user picked', form_name: 'Which form'
};
// Buttons with clear business intent get their own event; other buttons share cta_click.
const INTENT = /download|brochure|calculat|eligib|check (price|availability)|quote|enquir|inquir|request|apply|demo|test ?(drive|ride)|schedule|appointment|subscribe|contact|call ?back|talk to|chat|locate|find (a )?(dealer|store|branch)|compare|customi[sz]e|\bemi\b|trial|donate|invest|get (the )?(offer|price|started)/;

const where = (el) => (el.region !== 'main' ? el.region : el.banner ? 'banner' : 'body');
const link = (el) => (el.href ? { link_url: el.href } : {});
const click = (el) => ({ category: el.heading || 'null', category_2: el.card || 'null', cta_text: el.label || 'icon', cta_location: where(el), ...link(el) });
const levels = (el) => {
  const path = [...(el.path ?? []), el.label || 'icon'];
  // Deeper menus keep the top level, the closest group and the item itself.
  const three = path.length > 3 ? [path[0], path.at(-2), path.at(-1)] : path;
  return { category: three[0], category_2: three[1] ?? 'null', category_3: three[2] ?? 'null', cta_location: where(el), ...link(el) };
};

// First matching rule wins. Returns [name, section, trigger, notes, params, extra], or { skip: reason }.
function classify(el, everything) {
  const text = el.label.toLowerCase(), all = `${text} ${el.hint}`;
  const to = (name, section, trigger, notes = '', params = click(el), extra = {}) => [name, section, trigger, notes, params, extra];
  const noise = (reason, fallback) => (everything ? fallback() : { skip: reason });
  const spot = { cta_location: where(el) };

  if (/cookie|consent|gdpr/.test(all)) return { skip: 'Cookie banner control: handled by your consent tool' };
  if (/back to top|scroll to top|skip to/.test(text)) return { skip: 'Page scrolling helper' };
  if (el.scheme === 'tel') return to('call_click', GLOBAL, 'User clicks a phone number.', 'Never send the number.', spot);
  if (el.scheme === 'mailto') return to('email_click', GLOBAL, 'User clicks an email link.', 'Never send the address.', spot);
  if (/(^|\.)(wa\.me|whatsapp\.com)$/.test(el.host) || /whatsapp/.test(all)) return to('whatsapp_click', GLOBAL, 'User clicks a WhatsApp link or button.', '', spot);
  if (/(play\.google|apps\.apple|itunes\.apple)\.com$/.test(el.host)) return to('app_download_click', GLOBAL, 'User clicks an app store badge.', '', { option_value: el.host.includes('google') ? 'google_play' : 'app_store', ...spot });
  if (/\.(pdf|docx?|xlsx?|zip|pptx?)$/i.test(el.href)) return to('document_download', CONTENT, 'User clicks a document download link.', 'Turn off file downloads in enhanced measurement to avoid double counting.');
  if (SOCIAL.test(el.host)) return to('social_click', GLOBAL, 'User clicks a social media link.', '', { option_value: el.host.split('.').slice(-2)[0], ...spot });
  if (/\blogo\b|brand-?logo|navbar-brand/.test(all) || (el.region === 'header' && el.href === '/' && el.media)) return to('logo_click', GLOBAL, 'User clicks the logo.', '', spot);
  if (/\bshare\b/.test(text)) return to('share', CONTENT, 'User clicks a share option.', 'GA4 recommended event.', { method: el.label, content_type: 'page', item_id: '{{content_id}}' });

  if (/add to (cart|bag|basket)/.test(text)) return to('add_to_cart', SHOP, 'Product is added to the cart successfully.', ON_SUCCESS, {}, { items: true });
  if (/wish ?list|save for later|add to fav/.test(all)) return to('add_to_wishlist', SHOP, 'Product is added to the wishlist successfully.', ON_SUCCESS, {}, { items: true });
  if (/remove/.test(text) && /cart|bag|basket/.test(all)) return to('remove_from_cart', SHOP, 'Product is removed from the cart.', ON_SUCCESS, {}, { items: true });
  if (/(view|go to|my) (cart|bag|basket)|^(cart|bag|basket)\b/.test(text)) return to('view_cart', SHOP, 'Cart page or cart drawer is shown.', '', {}, { items: true });
  if (/check ?out|buy now|book now|proceed to (buy|book|pay)/.test(text)) return to('begin_checkout', SHOP, 'User starts the checkout or booking flow.', 'Fire once per checkout attempt.', {}, { items: true });
  if (/pay now|place order|make payment/.test(text)) return to('add_payment_info', SHOP, 'User submits the chosen payment method.', 'Never send card or UPI details.', { payment_type: '{{card / upi / netbanking / wallet / cod}}' }, { items: true });
  if (/apply (coupon|promo|code)|apply$/.test(text) && /coupon|promo/.test(all)) return to('apply_coupon', SHOP, 'Coupon response is received.', 'Send both valid and invalid attempts.', { coupon: '{{coupon_code}}', option_value: '{{applied / invalid / expired}}' });

  if (/^(log ?in|sign ?in)\b|my account/.test(text)) return to('login_click', GLOBAL, 'User clicks the login entry point.', 'Send "login" only after authentication succeeds.', spot);
  if (/sign ?up|register|create (an )?account/.test(text)) return to('sign_up_start', GLOBAL, 'User opens registration.', 'Send "sign_up" only after the account is created.', spot);

  if (/hamburger|menu-?toggle|navbar-?toggler/.test(all) || /^(open )?menu$/.test(text)) return noise('Menu open or close', () => to('menu_open', GLOBAL, 'User opens the menu.', '', spot));
  if (/^(close|dismiss|×|✕|x)$/.test(text) || (el.region === 'popup' && /close/.test(el.hint))) return noise('Close button', () => to('popup_close', CONTENT, 'User closes a popup or drawer.'));
  if (/(^|\s)(prev|previous|next)\b|arrow|slick-dots|bullet/.test(all) && (el.banner || el.label.length < 9)) return noise('Carousel or list arrow', () => to('carousel_interaction', CONTENT, 'User moves a carousel.', 'Do not fire on automatic rotation.'));
  if (/breadcrumb/.test(el.hint)) return noise('Breadcrumb: page views already show this path', () => to('breadcrumb_click', GLOBAL, 'User clicks a breadcrumb.'));
  if (/pagination|load more|show more|view more/.test(all)) return noise('Pagination and load more', () => to('pagination_click', CONTENT, 'User loads more results or changes page.'));
  if (el.tag === 'video' || el.tag === 'audio') return noise('Media player: enhanced measurement covers embedded video', () => to('media_interaction', CONTENT, 'User plays or pauses media.'));

  const option = (name, trigger, notes, type, value) => to(name, CONTENT, trigger, notes, { category: el.heading || 'null', option_type: type, option_value: value });
  if (/sort/.test(all)) return option('sort_apply', 'User changes the sort order.', 'Send the option the user picked.', 'sort', el.tag === 'select' ? '{{selected_option}}' : el.label);
  if (el.filter) return option('filter_apply', 'User applies or removes a filter.', 'One event per change.', el.heading || '{{filter_group}}', el.label || '{{filter_value}}');
  if (el.role === 'tab') return option('tab_click', 'User switches a tab.', '', 'tab', el.label);
  if (el.faq || el.tag === 'summary') return to('faq_click', CONTENT, 'User expands a question or accordion.', 'Fire on open only, not on close.', { category: el.heading || 'null', content_title: el.label });
  if (el.tag === 'select' || /^(checkbox|radio|range)$/.test(el.type)) return noise('Form control: its value arrives with the form or result', () => option('option_select', 'User changes an option.', NO_PII, el.label || '{{field_name}}', '{{selected_value}}'));

  if (el.card && el.region === 'main') {
    if (el.price) return to('select_item', SHOP, 'User clicks a product or package card.', 'GA4 recommended event. Send the clicked item only, with its index.', { item_list_name: el.heading || '{{list_name}}' }, { items: true });
    return to('card_click', CONTENT, 'User clicks a content card or tile.', '', { category: el.heading || 'null', content_title: el.card, cta_text: el.label, position: '{{position}}', ...link(el) });
  }
  if (el.region === 'header') return to('header_nav', GLOBAL, 'User clicks an item in the header or its menus.', 'category to category_3 follow the menu levels. Send "null" for unused levels.', levels(el), { tree: true });
  if (el.region === 'footer') return to('footer_nav', GLOBAL, 'User clicks a footer link.', 'category is the footer column.', levels(el), { tree: true });
  if (el.region === 'nav') return to('side_nav_click', GLOBAL, 'User clicks a secondary navigation item.', '', levels(el), { tree: true });
  if (el.banner) return to('banner_click', CONTENT, 'User clicks a banner or slide.', '', { category: el.heading || 'null', content_title: el.heading || el.label, cta_text: el.label || 'image', position: '{{position}}', ...link(el) });

  // Remaining buttons and links.
  const isCta = el.tag !== 'a' || el.role === 'button' || /btn|button|cta/.test(el.hint);
  const own = slug(el.label, 34);
  if (own && el.label.split(' ').length <= 6 && (INTENT.test(text) || (everything && isCta))) {
    return to(`${own}_click`, CONTENT, `User clicks "${el.label}".`, 'High-intent action.', click(el));
  }
  if (!el.label) return noise('Icon without a label', () => to('cta_click', CONTENT, 'User clicks an icon.'));
  if (isCta) return to('cta_click', CONTENT, 'User clicks any other button.', 'One shared event: tell buttons apart with cta_text and category.');
  return noise('Plain text link inside page content', () => to(el.external ? 'outbound_link_click' : 'content_link_click', CONTENT, 'User clicks a text link.'));
}

function classifyForm(f) {
  const names = f.fields.map((x) => `${x.name} ${x.type}`).join(' ').toLowerCase();
  const all = `${f.id} ${f.action} ${f.heading} ${f.submit} ${f.hint}`.toLowerCase();
  const name = slug(f.id || f.heading || f.submit, 60) || `form_${Number(f.formId) + 1}`;
  const has = (re) => re.test(all) || re.test(names);
  if (/search/.test(all) || f.fields.some((x) => x.type === 'search')) return ['search', CONTENT, 'User submits a search.', 'GA4 recommended event. Remove personal data from the term.', { search_term: '{{search_term}}' }];
  if (/password/.test(names)) return /sign ?up|register|create/.test(all)
    ? ['sign_up', FORMS, 'Account is created successfully.', ON_SUCCESS, { method: '{{email / mobile / google}}' }]
    : ['login', FORMS, 'User is authenticated successfully.', ON_SUCCESS, { method: '{{password / otp / google}}' }];
  if (/subscri|newsletter/.test(all)) return ['newsletter_subscription', FORMS, 'Subscription is accepted.', ON_SUCCESS, { form_name: name, cta_location: f.region }];
  if (has(/\botp\b/)) return ['otp_verify', FORMS, 'OTP check returns a result.', 'Never send the OTP or mobile number.', { form_name: name, option_value: '{{success / failed}}' }];
  if (has(/shipping|pin ?code.*address|delivery address/) && /address/.test(names)) return ['add_shipping_info', SHOP, 'Delivery details are saved.', ON_SUCCESS, { shipping_tier: '{{shipping_tier}}' }];
  // The first three non-personal choices reuse category to category_3.
  const choices = f.fields.filter((x) => /select|radio/.test(x.type) && slug(x.name) && !/name|mail|phone|mobile|dob|gender|address|pin/.test(x.name.toLowerCase()));
  const picked = [...new Set(choices.map((x) => slug(x.name)))].slice(0, 3);
  const keys = ['category', 'category_2', 'category_3'];
  const mapping = picked.map((n, i) => `${keys[i]} = ${n}`).join(', ');
  return ['generate_lead', FORMS, 'Lead or enquiry form is submitted successfully.',
    `GA4 recommended event. ${ON_SUCCESS} ${NO_PII}${mapping ? ` In ${name}: ${mapping}.` : ''}`,
    { form_name: name, cta_location: f.region, ...Object.fromEntries(picked.map((n, i) => [keys[i], `{{${n}}}`])) }];
}

const KEY_EVENTS = new Set(['purchase', 'generate_lead', 'sign_up']);
const ITEM = ['item_id', 'item_name', 'item_brand', 'item_category', 'item_category2', 'item_variant', 'price', 'quantity', 'index'];

const pageType = (capture, url) => {
  let path = '/';
  try { path = new URL(url).pathname.toLowerCase(); } catch { /* keep the root */ }
  if (path === '/') return 'home';
  if (/cart|basket/.test(path)) return 'cart';
  if (/checkout|payment/.test(path)) return 'checkout';
  if (/thank|success|confirm/.test(path)) return 'confirmation';
  if ((capture.structuredData ?? []).some((d) => /Product/.test(d.type))) return 'product_detail';
  return slug(path.split('/').filter(Boolean)[0]) || 'other';
};

export function autoEvents(captures, { everything = false } = {}) {
  const events = new Map(), skipped = new Map();

  const add = (page, [name, section, trigger, notes, fields, extra = {}]) => {
    const params = { page_type: page.type, ...fields };
    const global = section === GLOBAL;
    const sheet = global ? 'Global' : page.sheet;
    const id = `${sheet}|${name}`;
    let e = events.get(id);
    if (!e) events.set(id, e = { sheet, section, name, trigger, notes: new Set(), url: new Set(), params: new Map(), count: 0, items: false, pageId: page.pageId, tree: new Set() });
    e.count++;
    if (notes) e.notes.add(notes);
    e.url.add(page.url);
    e.items ||= !!extra.items;
    if (extra.tree) e.tree.add([fields.category, fields.category_2, fields.category_3].filter((v) => v !== 'null').join(' > '));
    for (const [k, v] of Object.entries(params)) {
      if (!e.params.has(k)) e.params.set(k, new Set());
      e.params.get(k).add(String(v));
    }
  };

  for (const capture of captures) {
    if (!capture?.elements) continue;
    const page = { url: capture.url || '', sheet: pageName(capture.url), pageId: capture.pageId || '', type: pageType(capture, capture.url) };
    const formEvents = new Map((capture.forms ?? []).map((f) => [f.formId, classifyForm(f)]));
    formEvents.forEach((result) => add(page, result));
    const seen = new Set();
    for (const el of capture.elements) {
      // Controls inside a form are reported by the form's own event.
      if (el.formId && formEvents.has(el.formId)) continue;
      if (el.tag === 'input' && el.type === 'search') continue;
      const key = [el.tag, el.label, el.href, el.region, el.card, (el.path ?? []).join('>')].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const result = classify(el, everything);
      if (!result.skip) { add(page, result); continue; }
      if (!skipped.has(result.skip)) skipped.set(result.skip, new Set());
      skipped.get(result.skip).add(el.label || 'icon');
    }

    // Events the page itself implies, which have no element to click.
    const path = page.url.toLowerCase();
    const names = new Set([...events.values()].filter((e) => e.url.has(page.url)).map((e) => e.name));
    const shop = ['add_to_cart', 'select_item', 'view_cart', 'begin_checkout'].some((n) => names.has(n)) || (capture.structuredData ?? []).length > 0;
    const product = (capture.structuredData ?? []).some((d) => /Product/.test(d.type)) && !names.has('select_item') || names.has('add_to_cart') && !names.has('select_item');
    if (product) add(page, ['view_item', SHOP, 'Product detail page loads.', 'GA4 recommended event.', {}, { items: true }]);
    if (names.has('select_item')) add(page, ['view_item_list', SHOP, 'A product or package list is shown.', 'Fire again when the list changes (tab, filter, sort).', { item_list_name: '{{list_name}}' }, { items: true }]);
    if (/thank|success|confirm/.test(path)) add(page, shop
      ? ['purchase', SHOP, 'Order confirmation is shown.', 'Fire once per transaction_id, not again on reload.', { transaction_id: '{{order_id}}', tax: '{{tax}}', shipping: '{{shipping}}' }, { items: true }]
      : ['generate_lead', FORMS, 'Thank-you page loads after a lead.', 'Use this only if the form event is not already sent.', { form_name: '{{form_name}}' }]);
    else if (shop) for (const [name, trigger] of [['add_shipping_info', 'Delivery or traveller details are saved.'], ['add_payment_info', 'Payment method is submitted.'], ['purchase', 'Order or booking is confirmed.']]) {
      add(page, [name, SHOP, trigger, 'INFERRED: this step is not on the captured page. Confirm it in the live flow.', name === 'purchase' ? { transaction_id: '{{order_id}}' } : {}, { items: true }]);
    }
    if (/404|not found/i.test(`${capture.title} ${(capture.headings ?? []).join(' ')}`)) add(page, ['page_not_found', CONTENT, 'A 404 page loads.', '', { broken_url: '{{path}}' }]);
  }

  const order = [GLOBAL, CONTENT, FORMS, SHOP];
  const list = [...events.values()].sort((a, b) => a.sheet.localeCompare(b.sheet) || order.indexOf(a.section) - order.indexOf(b.section))
    .map((e) => {
      const money = e.items && e.name !== 'view_item_list' && e.name !== 'select_item';
      if (money) { e.params.set('currency', new Set(['INR'])); e.params.set('value', new Set(['{{value}}'])); }
      const params = [...e.params].map(([name, values]) => {
        const list = [...values];
        const code = list.length === 1 ? list[0] : `{{${list.slice(0, 30).join(' / ')}${list.length > 30 ? ' / ...' : ''}}}`;
        return { name, type: name === 'value' ? 'number' : 'string', sample: list[0].replace(/[{}]/g, ''), code, required: true };
      });
      const items = e.items ? ITEM.map((n) => ({ name: n, type: /price|quantity/.test(n) ? 'number' : 'string', sample: '', code: `{{${n}}}` })) : [];
      const notes = [...e.notes];
      if (e.count > 1) notes.push(`${e.count} elements share this event.`);
      // Shows the developer which value belongs under which category.
      if (e.tree.size) notes.push(`\nCategory map:\n${[...e.tree].slice(0, 150).join('\n')}`);
      return { ...normaliseEvent({ sheet: e.sheet, section: e.section, name: e.name, trigger: e.trigger, notes: notes.join(' '),
        url: [...e.url].join('\n'), params, items, keyEvent: KEY_EVENTS.has(e.name), pageId: e.pageId }), auto: true };
    });
  list.skipped = [...skipped].map(([reason, labels]) => ({ reason, examples: [...labels].slice(0, 15).join(', '), count: labels.size }));
  return list;
}
