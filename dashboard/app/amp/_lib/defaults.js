// Starting catalog and demo partners. EVERY RATE HERE IS A MADE-UP PLACEHOLDER.
import { LDP_CALENDAR } from './calendar.js';
import { eddmSizeOk, LDP_SIZE, LDP_MIN } from './rules.js';

const $ = (d) => Math.round(d * 1e6);

const SIZES = [
  { id: LDP_SIZE, w: 8.375, h: 5.5 }, { id: '6.25x9', w: 9, h: 6.25 }, { id: '4x12', w: 12, h: 4 },
  { id: '6x10.5', w: 10.5, h: 6 }, { id: '6x11', w: 11, h: 6 }, { id: '6.25x11', w: 11, h: 6.25 },
  { id: '8.5x11', w: 11, h: 8.5 },
].map((s) => ({ ...s, t: 0.01, label: s.id.replace('x', ' × '), active: true }));

// First-tier selling price per piece, printing only.
const BASE = { [LDP_SIZE]: 0.12, '6.25x9': 0.135, '4x12': 0.14, '6x10.5': 0.145, '6x11': 0.15, '6.25x11': 0.155, '8.5x11': 0.19 };
const BREAKS = [1, 2500, 5000, 10000, 25000];
const STEP = [1, 0.95, 0.9, 0.84, 0.78];

function printTable(factor, filter) {
  const rates = {};
  for (const s of SIZES.filter(filter)) rates[s.id] = STEP.map((k) => Math.round(BASE[s.id] * k * factor * 1000) * 1000);
  return { breaks: [...BREAKS], rates };
}
const ldpTable = (...rates) => ({ breaks: [1, 25000, 50000], rates: { [LDP_SIZE]: rates.map($) } });
const layer = (factor, ldp) => ({
  EDDM: printTable(factor, eddmSizeOk), SATURATION: printTable(factor, () => true), LDP: ldpTable(...ldp),
});

export const DEFAULT_PLATFORM = {
  sample_pricing: true,
  google_maps_key: '',
  sizes: SIZES,
  minimums: { EDDM: 200, SATURATION: 200, LDP: LDP_MIN },
  lead_days: { EDDM: 10, SATURATION: 12 },
  cost: layer(0.67, [0.22, 0.212, 0.205]),
  floor: layer(0.834, [0.26, 0.25, 0.24]),
  postage: { EDDM: $(0.259), SATURATION: $(0.25) },
  list_fee: { cost: $(0.01), floor: $(0.02) },
  express: { cost: $(0.02), floor: $(0.03) },
  hold_minutes: 60,
  quote_days: 7,
  calendar: LDP_CALENDAR,
};

const ALL = SIZES.map((s) => s.id);

export const DEFAULT_PARTNERS = [
  {
    id: 'growmail', name: 'GrowMail', status: 'active',
    config: {
      products: {
        EDDM: { enabled: true, fulfillment: 'platform', enforce_floor: true },
        SATURATION: { enabled: true, fulfillment: 'platform', enforce_floor: true, list_download: false, list_mode: 'platform', allow_blend: true },
        LDP: { enabled: true, fulfillment: 'platform', enforce_floor: true, allow_blend: true },
      },
      sizes: ALL,
      sell: layer(1, [0.3, 0.289, 0.279]),
      postage: { EDDM: $(0.259), SATURATION: $(0.25) },
      list_fee: $(0.02), express: $(0.04), minimums: {},
      button: 'Continue to checkout',
      theme: { primary: '#273C75', accent: '#38BD23', route: '#6B7FB3', selected: '#38BD23', atz: '#273C75', ldp: '#F2A516', radius: 14 },
    },
  },
  {
    id: 'sunrise', name: 'Sunrise Print Co. (demo)', status: 'active',
    config: {
      products: {
        EDDM: { enabled: true, fulfillment: 'partner', enforce_floor: false },
        SATURATION: { enabled: true, fulfillment: 'partner', enforce_floor: false, list_download: true, list_mode: 'platform', allow_blend: true },
        LDP: { enabled: true, fulfillment: 'platform', enforce_floor: true, allow_blend: true },
      },
      sizes: [LDP_SIZE, '6.25x9', '6x11', '8.5x11'],
      sell: layer(0.8, [0.33, 0.315, 0.3]),
      postage: { EDDM: $(0.26), SATURATION: $(0.255) },
      list_fee: $(0.025), express: $(0.05), minimums: {},
      button: 'Send to Sunrise',
      // UPrinting's blue and green, sampled from their logo.
      theme: { primary: '#155C8F', accent: '#156324', route: '#8FB3CC', selected: '#2E8B40', atz: '#155C8F', ldp: '#156324', radius: 4 },
    },
  },
];
