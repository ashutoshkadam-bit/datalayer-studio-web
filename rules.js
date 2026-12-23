// Schema model, GA4 checks and code generation. Shared by the browser and the server.
export const ECOM = ['view_item_list','select_item','view_item','add_to_cart','remove_from_cart','view_cart','add_to_wishlist','begin_checkout','add_shipping_info','add_payment_info','purchase','refund','view_promotion','select_promotion'];
export const RECOMMENDED = [...ECOM,'login','sign_up','generate_lead','search','share','select_content','earn_virtual_currency','spend_virtual_currency','join_group','level_up','level_start','level_end','post_score','tutorial_begin','tutorial_complete','unlock_achievement','qualify_lead','close_convert_lead','disqualify_lead','working_lead','close_unconvert_lead'];
const AUTO = ['page_view','scroll','click','view_search_results','video_start','video_progress','video_complete','file_download','form_start','form_submit'];
const RESERVED = ['ad_activeview','ad_click','ad_exposure','ad_impression','ad_query','ad_reward','adunit_exposure','app_clear_data','app_exception','app_install','app_remove','app_update','error','first_open','first_visit','in_app_purchase','notification_dismiss','notification_foreground','notification_open','notification_receive','os_update','session_start','user_engagement'];
const RESERVED_PARAMS = ['cid','customer_id','customerid','dclid','gclid','session_id','sessionid','sfmc_id','sid','srsltid','uid','user_id','userid'];
export const STANDARD_PARAMS = ['currency','value','transaction_id','coupon','shipping','tax','items','item_list_id','item_list_name','promotion_id','promotion_name','creative_name','creative_slot','shipping_tier','payment_type','search_term','method','content_type','content_id','item_id','lead_source','lead_status','group_id','score','level','success','virtual_currency_name','customer_type','page_location','page_title','page_referrer'];
const PII = /(e_?mail|phone|mobile|first_?name|last_?name|full_?name|customer_?name|address|post_?code|zip_?code|date_?of_?birth|(^|_)dob($|_)|passw|card_?number|(^|_)pan($|_)|aadhaar|passport|ip_address)/i;
const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

const list = (x) => Array.isArray(x) ? x.filter((v) => v != null) : [];
const str = (x) => typeof x === 'string' ? x : x == null ? '' : String(x);
const obj = (x) => x && typeof x === 'object' && !Array.isArray(x);

function field(p) {
  return { name: str(p.name), type: ['string','number','boolean'].includes(p.type) ? p.type : 'string',
    sample: str(p.sample), code: str(p.code), required: !!p.required };
}

export function normaliseEvent(e) {
  return {
    sheet: str(e.sheet) || 'Schema', section: str(e.section), name: str(e.name).trim(),
    trigger: str(e.trigger), notes: str(e.notes), url: str(e.url), pageId: str(e.pageId), off: !!e.off,
    keyEvent: !!e.keyEvent,
    params: list(e.params).filter((p) => obj(p) && p.name && p.name !== 'items').map(field),
    items: list(e.items).filter((p) => obj(p) && p.name).map(field),
    rawCode: str(e.rawCode), auto: !!e.auto
  };
}

export const normalisePlan = (raw) => ({ events: list(raw?.events).filter((e) => obj(e) && e.name).map(normaliseEvent) });

export function check(e) {
  const out = [], bad = (m) => out.push({ bad: true, m }), warn = (m) => out.push({ bad: false, m });
  if (!NAME.test(e.name)) bad('Event name must start with a letter and use only letters, numbers and underscores.');
  if (e.name.length > 40) bad('Event name is longer than 40 characters.');
  if (RESERVED.includes(e.name) || /^(_|firebase_|ga_|google_|gtag)/.test(e.name)) bad('Event name is reserved by Google.');
  if (e.name !== e.name.toLowerCase()) warn('Use lower snake_case. Names are case-sensitive.');
  if (AUTO.includes(e.name)) warn('Enhanced measurement can already send this. Avoid counting it twice.');
  if (e.params.length > 25) bad('More than 25 parameters (standard property limit).');
  for (const p of e.params) {
    if (!NAME.test(p.name) || p.name.length > 40 || /^(_|firebase_|ga_|google_|gtag)/.test(p.name)) bad(`Parameter "${p.name}" is not a valid GA4 name.`);
    if (RESERVED_PARAMS.includes(p.name)) warn(`"${p.name}" is a reserved GA4 parameter name. Do not register it as a custom dimension.`);
    if (PII.test(p.name)) bad(`Parameter "${p.name}" looks like personal data, masked or not. Remove it from GA4.`);
    if (p.sample.length > 100 && !/^page_/.test(p.name)) warn(`"${p.name}" sample is over 100 characters and would be cut off.`);
  }
  const has = (n) => e.params.some((p) => p.name === n);
  if (has('value') && !has('currency')) bad('Send currency whenever you send value.');
  if (ECOM.includes(e.name)) {
    if (!['view_promotion','select_promotion','refund'].includes(e.name) && !e.items.length) bad('Ecommerce event needs an items array.');
    if (e.items.length && !e.items.some((i) => i.name === 'item_id' || i.name === 'item_name')) bad('Items need item_id or item_name.');
    if (['purchase','refund'].includes(e.name) && !has('transaction_id')) bad(`${e.name} needs transaction_id.`);
    if (e.name === 'purchase' && !(has('value') && has('currency'))) bad('purchase needs value and currency.');
  }
  return out;
}

const literal = (p) => {
  if (p.type !== 'string' && /^(-?(0|[1-9]\d*)(\.\d+)?|true|false)$/.test(p.code)) return p.code;
  return JSON.stringify(p.code || `{{${p.name}}}`);
};
const key = (k) => /^[A-Za-z_]\w*$/.test(k) ? k : JSON.stringify(k);

// Imported rows keep their original code; edited or generated rows are rebuilt.
export function pushCode(e, { nestEcommerce = true } = {}) {
  if (e.rawCode) return e.rawCode;
  const nest = nestEcommerce && ECOM.includes(e.name);
  const pad = nest ? '    ' : '  ';
  const ecomKeys = ['currency','value','transaction_id','coupon','shipping','tax','item_list_id','item_list_name','shipping_tier','payment_type','promotion_id','promotion_name','creative_name','creative_slot'];
  const inside = nest ? e.params.filter((p) => ecomKeys.includes(p.name)) : e.params;
  const outside = nest ? e.params.filter((p) => !ecomKeys.includes(p.name)) : [];
  const lines = inside.map((p) => `${pad}${key(p.name)}: ${literal(p)}`);
  if (e.items.length) lines.push(`${pad}items: [{\n${e.items.map((p) => `${pad}  ${key(p.name)}: ${literal(p)}`).join(',\n')}\n${pad}}]`);
  const top = [`  event: ${JSON.stringify(e.name)}`, ...outside.map((p) => `  ${key(p.name)}: ${literal(p)}`)];
  if (nest) top.push(`  ecommerce: {\n${lines.join(',\n')}\n  }`); else top.push(...lines);
  return (nest ? 'dataLayer.push({ ecommerce: null });\n' : '') + `dataLayer.push({\n${top.join(',\n')}\n});`;
}

export function customDefinitions(events) {
  const map = new Map();
  events.forEach((e) => e.params.forEach((p) => {
    if (!STANDARD_PARAMS.includes(p.name) && !RESERVED_PARAMS.includes(p.name)) map.set(p.name, p);
  }));
  const all = [...map.values()];
  return { dimensions: all.filter((p) => p.type !== 'number'), metrics: all.filter((p) => p.type === 'number') };
}
