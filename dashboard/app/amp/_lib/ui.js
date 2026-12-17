// Small browser helpers shared by the AMP screens.
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
// White or near-black, whichever reads better. One of them always passes AA.
export const textOn = (hex) => (contrast(hex, '#FFFFFF') >= 4.5 ? '#FFFFFF' : '#10131A');

// Mix toward white so dark brand colors stay visible on the dark map.
const lighten = (hex, k) => `#${[1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16); return Math.round(v + (255 - v) * k).toString(16).padStart(2, '0'); }).join('')}`;
export const mapTheme = (t, dark) => (dark ? { ...t, shade: '#F4B860', atz: lighten(t.atz, 0.6), route: lighten(t.route, 0.25) } : { ...t, shade: '#7A3E9D' });

export const themeVars = (t) => ({
  '--primary': t.primary, '--on-primary': textOn(t.primary), '--accent': t.accent, '--on-accent': textOn(t.accent),
  '--route': t.route, '--selected': t.selected, '--atz': t.atz, '--ldp': t.ldp, '--on-ldp': textOn(t.ldp), '--radius': `${t.radius}px`,
});

export const money = (cents) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export const num = (n) => Math.round(n).toLocaleString('en-US');
export const rate = (micros) => `$${(micros / 1e6).toFixed(4).replace(/0$/, '')}`;
const D = (d) => new Date(`${d}T12:00:00Z`);
const f = (o) => (d) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...o }).format(D(d));
export const day = f({ month: 'short', day: 'numeric' });
export const longDay = f({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
export const plural = (n, word) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;

// Inside a reseller's frame, builder calls use the public API with the embed key.
let embedKey = null;
export const setEmbedKey = (key) => { embedKey = key; };

export async function api(path, body) {
  let res;
  const to = embedKey ? path.replace(/^builder\//, 'public/') : path;
  const headers = { ...(body && { 'Content-Type': 'application/json' }), ...(embedKey && { 'X-Amp-Key': embedKey }) };
  try {
    res = await fetch(`/amp/api/${to}`, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
  } catch { throw new Error("We couldn't reach the server. Check your connection and try again."); }
  if (res.redirected) throw new Error('You were signed out. Reload the page to sign in again.');
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Object.assign(new Error(data?.error || 'Something went wrong. Try again.'), data);
  return data;
}
