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

const base = (el) => ({ cta_text: el.label || el.card || 'icon', cta_location: el.region === 'main' ? slug(el.heading, 60) || 'body' : el.region });
const link = (el) => (el.href ? { destination_url: el.href } : {});

// First matching rule wins. Each returns [eventName, section, trigger, notes, params, extra].
function classify(el) {
  const text = el.label.toLowerCase(), all = `${text} ${el.hint}`;
  const p = base(el);
  const to = (name, section, trigger, notes = '', params = p, extra = {}) => [name, section, trigger, notes, params, extra];

  if (el.scheme === 'tel') return to('call_click', GLOBAL, 'User clicks a phone number.', 'Send a label for the number type, not the number.', { cta_location: p.cta_location });
  if (el.scheme === 'mailto') return to('email_click', GLOBAL, 'User clicks an email link.', 'Do not send the email address.', { cta_location: p.cta_location });
  if (/(^|\.)(wa\.me|whatsapp\.com)$/.test(el.host) || /whatsapp/.test(all)) return to('whatsapp_click', GLOBAL, 'User clicks a WhatsApp link or button.', '', { cta_location: p.cta_location });
  if (/(play\.google|apps\.apple|itunes\.apple)\.com$/.test(el.host)) return to('app_download_click', GLOBAL, 'User clicks an app store badge.', '', { app_store: el.host.includes('google') ? 'google_play' : 'app_store', cta_location: p.cta_location });
  if (/\.(pdf|docx?|xlsx?|zip|pptx?)$/i.test(el.href)) return to('document_download', CONTENT, 'User clicks a document download link.', 'Turn off file downloads in enhanced measurement to avoid double counting.', { file_name: el.href.split('/').pop(), ...p });
  if (SOCIAL.test(el.host)) return to('social_click', GLOBAL, 'User clicks a social media link.', '', { social_network: el.host.split('.').slice(-2)[0], cta_location: p.cta_location });
  if (/\blogo\b|brand-?logo|navbar-brand/.test(all) || (el.region === 'header' && el.href === '/' && el.media)) return to('logo_click', GLOBAL, 'User clicks the logo.', '', { cta_location: p.cta_location });
  if (/\bshare\b/.test(text)) return to('share', CONTENT, 'User clicks a share option.', 'GA4 recommended event.', { method: el.label, content_type: 'page', item_id: '{{content_id}}' });

  if (/add to (cart|bag|basket)/.test(text)) return to('add_to_cart', SHOP, 'Product is added to the cart successfully.', ON_SUCCESS, {}, { items: true });
  if (/wish ?list|save for later|add to fav/.test(all)) return to('add_to_wishlist', SHOP, 'Product is added to the wishlist successfully.', ON_SUCCESS, {}, { items: true });
  if (/remove/.test(text) && /cart|bag|basket/.test(all)) return to('remove_from_cart', SHOP, 'Product is removed from the cart.', ON_SUCCESS, {}, { items: true });
  if (/(view|go to|my) (cart|bag|basket)|^(cart|bag|basket)\b/.test(text)) return to('view_cart', SHOP, 'Cart page or cart drawer is shown.', '', {}, { items: true });
  if (/check ?out|buy now|book now|proceed to (buy|book|pay)/.test(text)) return to('begin_checkout', SHOP, 'User starts the checkout or booking flow.', 'Fire once per checkout attempt.', {}, { items: true });
  if (/pay now|place order|make payment/.test(text)) return to('add_payment_info', SHOP, 'User submits the chosen payment method.', 'Never send card or UPI details.', { payment_type: '{{card / upi / netbanking / wallet / cod}}' }, { items: true });
  if (/apply (coupon|promo|code)|apply$/.test(text) && /coupon|promo/.test(all)) return to('apply_coupon', SHOP, 'Coupon response is received.', 'Send both valid and invalid attempts.', { coupon: '{{coupon_code}}', coupon_status: '{{applied / invalid / expired}}' });

  if (/^(log ?in|sign ?in)\b|my account/.test(text)) return to('login_click', GLOBAL, 'User clicks the login entry point.', 'Send "login" only after authentication succeeds.');
  if (/sign ?up|register|create (an )?account/.test(text)) return to('sign_up_start', GLOBAL, 'User opens registration.', 'Send "sign_up" only after the account is created.');
  if (/hamburger|menu-?toggle|navbar-?toggler/.test(all) || /^(open )?menu$/.test(text)) return to('menu_open', GLOBAL, 'User opens the menu.', '', { cta_location: p.cta_location });
  if (/^(close|dismiss|×|✕|x)$/.test(text) || (el.region === 'popup' && /close/.test(el.hint))) return to('popup_close', CONTENT, 'User closes a popup or drawer.', '', { popup_name: slug(el.heading) || '{{popup_name}}' });
  if (/breadcrumb/.test(el.hint)) return to('breadcrumb_click', GLOBAL, 'User clicks a breadcrumb.', '', { ...p, ...link(el) });
  if (/pagination|load more|show more|view more/.test(all)) return to('pagination_click', CONTENT, 'User loads more results or changes page.', '', p);
  if (/sort/.test(all)) return to('sort_apply', CONTENT, 'User changes the sort order.', 'Send the option the user picked.', { sort_type: el.tag === 'select' ? '{{selected_option}}' : el.label });
  if (el.filter) return to('filter_apply', CONTENT, 'User applies or removes a filter.', 'One event per change. Send filter group and value.', { filter_type: slug(el.heading) || '{{filter_group}}', filter_value: el.label || '{{filter_value}}' });
  if (el.role === 'tab') return to('tab_click', CONTENT, 'User switches a tab.', '', { tab_name: el.label, cta_location: p.cta_location });
  if (el.faq || el.tag === 'summary') return to('faq_click', CONTENT, 'User expands a question or accordion.', 'Fire on open only, not on close.', { question: el.label, cta_location: p.cta_location });
  if (/(prev|next|arrow|dot|bullet)/.test(all) && el.banner) return to('carousel_interaction', CONTENT, 'User moves a carousel with arrows or dots.', 'Do not fire on automatic rotation.', { direction: el.label || '{{next / previous}}', cta_location: p.cta_location });
  if (el.tag === 'video' || el.tag === 'audio') return to('media_interaction', CONTENT, 'User plays or pauses media.', 'For embedded YouTube use enhanced measurement instead.', { media_action: '{{play / pause / complete}}', cta_location: p.cta_location });
  if (el.tag === 'select' || /^(checkbox|radio|range)$/.test(el.type)) return to('option_select', CONTENT, 'User changes an option.', NO_PII, { option_name: el.label || '{{field_name}}', option_value: '{{selected_value}}', cta_location: p.cta_location });

  if (el.card && el.region === 'main') {
    if (el.price) return to('select_item', SHOP, 'User clicks a product or package card.', 'GA4 recommended event. Send the clicked item only.', { item_list_name: slug(el.heading, 60) || '{{list_name}}' }, { items: true });
    return to('card_click', CONTENT, 'User clicks a content card or tile.', '', { card_title: el.card, cta_text: p.cta_text, cta_location: p.cta_location, ...link(el) });
  }
  const nav = () => {
    const path = [...el.menu, el.label || 'icon'];
    return { category: path[0], category_2: path[1] ?? 'null', category_3: path[2] ?? 'null', ...link(el) };
  };
  if (el.region === 'header') return to('header_nav', GLOBAL, 'User clicks an item in the header or its menus.', 'category to category_3 follow the menu levels. Send "null" for unused levels.', nav());
  if (el.region === 'footer') return to('footer_nav', GLOBAL, 'User clicks a footer link.', '', nav());
  if (el.region === 'nav') return to('side_nav_click', GLOBAL, 'User clicks a secondary navigation item.', '', nav());
  if (el.banner) return to('banner_click', CONTENT, 'User clicks a banner or slide.', 'Send the banner title and position.', { banner_name: el.label || slug(el.heading) || '{{banner_name}}', banner_position: '{{position}}', ...link(el) });
  if (el.region === 'popup') return to('popup_cta_click', CONTENT, 'User clicks a button inside a popup.', '', { popup_name: slug(el.heading) || '{{popup_name}}', cta_text: p.cta_text });

  // Anything left is a custom event: one per distinct call to action, a shared one for plain text links.
  const isCta = el.tag === 'button' || el.role === 'button' || /btn|button|cta/.test(el.hint) || el.tag !== 'a';
  const own = slug(el.label, 34);
  if (isCta && own && el.label.split(' ').length <= 6) {
    return to(`${own}_click`, CONTENT, `User clicks "${el.label}".`, 'Custom event for this call to action.', { ...p, ...link(el) });
  }
  if (isCta) return to('cta_click', CONTENT, 'User clicks a call to action without a short label.', '', { ...p, ...link(el) });
  return to(el.external ? 'outbound_link_click' : 'content_link_click', CONTENT, `User clicks ${el.external ? 'a link to another site' : 'an in-page text link'}.`,
    el.external ? 'Turn off outbound clicks in enhanced measurement to avoid double counting.' : '', { ...p, ...link(el) });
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
  if (/subscri|newsletter/.test(all)) return ['newsletter_subscription', FORMS, 'Subscription is accepted.', ON_SUCCESS, { cta_location: f.region }];
  if (has(/\botp\b/)) return ['otp_verify', FORMS, 'OTP check returns a result.', 'Never send the OTP or mobile number.', { otp_status: '{{success / failed}}', form_name: name }];
  if (has(/shipping|pin ?code.*address|delivery address/) && /address/.test(names)) return ['add_shipping_info', SHOP, 'Delivery details are saved.', ON_SUCCESS, { shipping_tier: '{{shipping_tier}}' }];
  const choices = Object.fromEntries(f.fields.filter((x) => /select|radio/.test(x.type) && slug(x.name) && !/name|mail|phone|mobile|dob|gender|address|pin/.test(x.name.toLowerCase()))
    .slice(0, 15).map((x) => [slug(x.name), `{{${slug(x.name)}}}`]));
  return ['generate_lead', FORMS, 'Lead or enquiry form is submitted successfully.', `GA4 recommended event. ${ON_SUCCESS} ${NO_PII}`, { form_name: name, lead_source: f.region, ...choices }];
}

const KEY_EVENTS = new Set(['purchase', 'generate_lead', 'sign_up']);
const ITEM = ['item_id', 'item_name', 'item_brand', 'item_category', 'price', 'quantity'];

export function autoEvents(captures) {
  const events = new Map();

  const add = (page, [name, section, trigger, notes, params, extra = {}]) => {
    const global = section === GLOBAL;
    const sheet = global ? 'Global' : page.sheet;
    const id = `${sheet}|${name}`;
    let e = events.get(id);
    if (!e) events.set(id, e = { sheet, section, name, trigger, notes: new Set(), url: new Set(), params: new Map(), count: 0, items: false, pageId: page.pageId });
    e.count++;
    if (notes) e.notes.add(notes);
    e.url.add(page.url);
    e.items ||= !!extra.items;
    for (const [k, v] of Object.entries(params)) {
      if (!e.params.has(k)) e.params.set(k, new Set());
      e.params.get(k).add(String(v));
    }
  };

  for (const capture of captures) {
    if (!capture?.elements) continue;
    const page = { url: capture.url || '', sheet: pageName(capture.url), pageId: capture.pageId || '' };
    const formEvents = new Map((capture.forms ?? []).map((f) => [f.formId, classifyForm(f)]));
    formEvents.forEach((result) => add(page, result));
    const seen = new Set();
    for (const el of capture.elements) {
      // Controls inside a form are reported by the form's own event.
      if (el.formId && formEvents.has(el.formId)) continue;
      if (el.tag === 'input' && el.type === 'search') continue;
      const key = [el.tag, el.label, el.href, el.region, el.card].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      add(page, classify(el));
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
  return [...events.values()].sort((a, b) => a.sheet.localeCompare(b.sheet) || order.indexOf(a.section) - order.indexOf(b.section))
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
      return { ...normaliseEvent({ sheet: e.sheet, section: e.section, name: e.name, trigger: e.trigger, notes: notes.join(' '),
        url: [...e.url].join('\n'), params, items, keyEvent: KEY_EVENTS.has(e.name), pageId: e.pageId }), auto: true };
    });
}
