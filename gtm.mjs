// Builds a GTM container import file: variables, custom event triggers and GA4 event tags.
import { ECOM, STANDARD_PARAMS } from './rules.js';

const t = (key, value) => ({ type: 'TEMPLATE', key, value: String(value) });
const b = (key, value) => ({ type: 'BOOLEAN', key, value: String(value) });

export function gtmContainer(events, { nestEcommerce = true } = {}) {
  const ids = { accountId: '0', containerId: '0' };
  const variables = new Map(), triggers = [], tags = [];
  let next = 1;
  const variable = (path) => {
    const name = `DLV - ${path}`;
    if (!variables.has(name)) variables.set(name, { ...ids, variableId: String(next++), name, type: 'v',
      parameter: [{ type: 'INTEGER', key: 'dataLayerVersion', value: '2' }, b('setDefaultValue', false), t('name', path)] });
    return `{{${name}}}`;
  };
  const measurement = { ...ids, variableId: String(next++), name: 'CONST - GA4 Measurement ID', type: 'c', parameter: [t('value', 'G-XXXXXXXXXX')] };
  variables.set(measurement.name, measurement);

  const unique = new Map();
  for (const e of events.filter((x) => !x.off)) {
    const u = unique.get(e.name) ?? { name: e.name, params: new Map(), items: false };
    e.params.forEach((p) => u.params.set(p.name, p));
    u.items ||= e.items.length > 0;
    unique.set(e.name, u);
  }
  for (const e of unique.values()) {
    const triggerId = String(next++);
    triggers.push({ ...ids, triggerId, name: `CE - ${e.name}`, type: 'CUSTOM_EVENT',
      customEventFilter: [{ type: 'EQUALS', parameter: [t('arg0', '{{_event}}'), t('arg1', e.name)] }] });
    const ecommerce = nestEcommerce && ECOM.includes(e.name);
    const params = [...e.params.keys()].filter((n) => !(ecommerce && STANDARD_PARAMS.includes(n)));
    if (!ecommerce && e.items) params.push('items');
    const parameter = [t('eventName', e.name), t('measurementIdOverride', `{{${measurement.name}}}`), b('sendEcommerceData', ecommerce)];
    if (ecommerce) parameter.push(t('getEcommerceDataFrom', 'dataLayer'));
    if (params.length) parameter.push({ type: 'LIST', key: 'eventSettingsTable',
      list: params.map((n) => ({ type: 'MAP', map: [t('parameter', n), t('parameterValue', variable(n))] })) });
    tags.push({ ...ids, tagId: String(next++), name: `GA4 - ${e.name}`, type: 'gaawe', parameter,
      firingTriggerId: [triggerId], tagFiringOption: 'ONCE_PER_EVENT' });
  }
  return JSON.stringify({ exportFormatVersion: 2, containerVersion: {
    ...ids, container: { ...ids, name: 'DataLayer Studio import', publicId: 'GTM-XXXXXXX', usageContext: ['WEB'] },
    tag: tags, trigger: triggers, variable: [...variables.values()] } }, null, 2);
}
