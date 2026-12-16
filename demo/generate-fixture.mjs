import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright'

const demoDir = import.meta.dirname
const fixturePath = join(demoDir, 'fixture', 'history.json')
const assetsDir = join(demoDir, 'public', 'demo-assets')

const require = createRequire(import.meta.url)
const interDir = dirname(require.resolve('@fontsource-variable/inter/package.json'))
const monoDir = dirname(require.resolve('@fontsource/ibm-plex-mono/package.json'))
const interWoff2 = readFileSync(join(interDir, 'files/inter-latin-wght-normal.woff2')).toString('base64')
const mono400Woff2 = readFileSync(join(monoDir, 'files/ibm-plex-mono-latin-400-normal.woff2')).toString('base64')
const mono500Woff2 = readFileSync(join(monoDir, 'files/ibm-plex-mono-latin-500-normal.woff2')).toString('base64')

const digest = data => createHash('sha256').update(data).digest('hex')

function esc(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

const ICONS = {
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  issues: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/>',
  releases: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  incidents: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  docs: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  customers: '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>',
  workspace: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  filter: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
  git: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" x2="6" y1="9" y2="21"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
  globe: '<circle cx="12" cy="12" r="10"/><line x1="2" x2="22" y1="12" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  sliders: '<line x1="4" x2="4" y1="21" y2="14"/><line x1="4" x2="4" y1="10" y2="3"/><line x1="12" x2="12" y1="21" y2="12"/><line x1="12" x2="12" y1="8" y2="3"/><line x1="20" x2="20" y1="21" y2="16"/><line x1="20" x2="20" y1="12" y2="3"/><line x1="2" x2="6" y1="14" y2="14"/><line x1="10" x2="14" y1="8" y2="8"/><line x1="18" x2="22" y1="16" y2="16"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  rotate: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
}

function icon(name, size = 14, color = 'currentColor') {
  const path = ICONS[name] || ICONS.issues
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0">${path}</svg>`
}

function kestrelMark(size = 18, accent = '#6E9BFF') {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" style="flex-shrink:0">
    <rect width="24" height="24" rx="6" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-opacity="0.45"/>
    <path d="M6.5 16.5L11.5 6.5L13.5 11L18 7.5L12.5 17.5L10.5 13L6.5 16.5Z" fill="${accent}"/>
  </svg>`
}

function avatar(initials, bg = '#2b3550', fg = '#dbe7ff', size = 20) {
  return `<span class="av" style="width:${size}px;height:${size}px;background:${bg};color:${fg};font-size:${Math.round(size * 0.44)}px">${esc(initials)}</span>`
}

function dot(color = '#34d399') {
  return `<span class="dot" style="background:${color}"></span>`
}

function pill(label, tone = 'neutral') {
  return `<span class="pill pill-${tone}">${esc(label)}</span>`
}

function prioBars(level) {
  const colors = { urgent: '#f87171', high: '#fbbf24', medium: '#6E9BFF', low: '#686e7c' }
  const filled = { urgent: 3, high: 3, medium: 2, low: 1 }[level] ?? 1
  const c = colors[level] || '#686e7c'
  return `<svg width="12" height="12" viewBox="0 0 12 12" style="flex-shrink:0">
    <rect x="1" y="7" width="2.2" height="4" rx=".6" fill="${filled >= 1 ? c : '#2d313d'}"/>
    <rect x="4.8" y="4.5" width="2.2" height="6.5" rx=".6" fill="${filled >= 2 ? c : '#2d313d'}"/>
    <rect x="8.6" y="2" width="2.2" height="9" rx=".6" fill="${filled >= 3 ? c : '#2d313d'}"/>
  </svg>`
}

function sparkSvg(values, color = '#6E9BFF', w = 88, h = 22) {
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = Math.max(max - min, 1)
  const pts = values.map((v, i) => {
    const x = ((i / Math.max(values.length - 1, 1)) * (w - 4) + 2).toFixed(1)
    const y = (h - 3 - ((v - min) / span) * (h - 6)).toFixed(1)
    return `${x},${y}`
  }).join(' ')
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block"><polyline fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/></svg>`
}

function lineChartSvg(series, labels, w = 310, h = 128) {
  const all = series.flatMap(s => s.values)
  const min = 0
  const max = Math.max(...all, 1) * 1.12
  const padL = 28, padR = 10, padT = 10, padB = 20
  const iw = w - padL - padR
  const ih = h - padT - padB
  const grid = [0, 0.33, 0.66, 1].map(f => {
    const y = (padT + ih * (1 - f)).toFixed(1)
    const val = Math.round(min + (max - min) * f)
    return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="rgba(255,255,255,0.06)"/><text x="${padL - 5}" y="${Number(y) + 3}" fill="#686e7c" font-size="9" text-anchor="end" font-family="IBM Plex Mono, monospace">${val}</text>`
  }).join('')
  const xLabels = labels.map((lbl, i) => {
    const x = (padL + (i / Math.max(labels.length - 1, 1)) * iw).toFixed(1)
    return `<text x="${x}" y="${h - 4}" fill="#686e7c" font-size="9" text-anchor="middle" font-family="IBM Plex Mono, monospace">${esc(lbl)}</text>`
  }).join('')
  const paths = series.map(s => {
    const pts = s.values.map((v, i) => {
      const x = (padL + (i / Math.max(s.values.length - 1, 1)) * iw).toFixed(1)
      const y = (padT + ih * (1 - (v - min) / (max - min))).toFixed(1)
      return `${x},${y}`
    })
    const dash = s.dashed ? 'stroke-dasharray="4 3"' : ''
    const area = s.fill ? `<polygon fill="${s.color}" fill-opacity="0.11" points="${padL},${padT + ih} ${pts.join(' ')} ${w - padR},${padT + ih}"/>` : ''
    return `${area}<polyline fill="none" stroke="${s.color}" stroke-width="1.8" ${dash} stroke-linecap="round" stroke-linejoin="round" points="${pts.join(' ')}"/>`
  }).join('')
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block">${grid}${xLabels}${paths}</svg>`
}

function uptimeStripSvg(pattern, w = 640, h = 22, gap = 2) {
  const n = pattern.length
  const barW = Math.max(2, (w - (n - 1) * gap) / n)
  const bars = pattern.map((state, i) => {
    const x = (i * (barW + gap)).toFixed(2)
    const color = state === 2 ? '#f87171' : state === 1 ? '#fbbf24' : '#34d399'
    const opacity = state === 0 ? '0.82' : '0.96'
    return `<rect x="${x}" y="0" width="${barW.toFixed(2)}" height="${h}" rx="1.2" fill="${color}" fill-opacity="${opacity}"/>`
  }).join('')
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block">${bars}</svg>`
}

const BASE_CSS = `
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 100 900;
  font-display: block;
  src: url(data:font/woff2;base64,${interWoff2}) format('woff2-variations');
}
@font-face {
  font-family: 'IBM Plex Mono';
  font-style: normal;
  font-weight: 400;
  font-display: block;
  src: url(data:font/woff2;base64,${mono400Woff2}) format('woff2');
}
@font-face {
  font-family: 'IBM Plex Mono';
  font-style: normal;
  font-weight: 500;
  font-display: block;
  src: url(data:font/woff2;base64,${mono500Woff2}) format('woff2');
}
*, *::before, *::after {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  animation: none !important;
  transition: none !important;
}
:root {
  --bg-app: #0b0c0f;
  --bg-side: #0f1116;
  --bg-card: #14161c;
  --bg-elev: #1a1d26;
  --bg-input: #101218;
  --line: rgba(255,255,255,0.075);
  --line-strong: rgba(255,255,255,0.13);
  --tx: #eceef3;
  --tx2: #9ba2b0;
  --tx3: #686f7e;
  --accent: #6E9BFF;
  --accent-soft: rgba(110,155,255,0.14);
  --green: #34d399;
  --amber: #fbbf24;
  --red: #f87171;
  --violet: #8B7CFF;
  --font-ui: 'Inter', system-ui, sans-serif;
  --font-head: 'Inter', system-ui, sans-serif;
  --font-mono: 'IBM Plex Mono', ui-monospace, monospace;
}
html, body {
  width: 900px;
  height: 600px;
  overflow: hidden;
  background: var(--bg-app);
  color: var(--tx);
  font-family: var(--font-ui);
  font-size: 12px;
  line-height: 1.42;
  -webkit-font-smoothing: antialiased;
  font-variant-numeric: tabular-nums;
}
#app { width: 900px; height: 600px; overflow: hidden; position: relative; }
.mono { font-family: var(--font-mono); font-size: 11px; }
.muted { color: var(--tx2); }
.dim { color: var(--tx3); }
.av {
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 999px; font-weight: 600; flex-shrink: 0;
  border: 1px solid rgba(255,255,255,0.1);
}
.dot { width: 7px; height: 7px; border-radius: 999px; display: inline-block; flex-shrink: 0; }
.pill {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 7px; border-radius: 999px; font-size: 10.5px; font-weight: 500;
  border: 1px solid var(--line); background: rgba(255,255,255,0.04); color: var(--tx2);
  white-space: nowrap;
}
.pill-accent { background: var(--accent-soft); border-color: rgba(110,155,255,0.3); color: #9ec0ff; }
.pill-green { background: rgba(52,211,153,0.13); border-color: rgba(52,211,153,0.28); color: #6ee7b7; }
.pill-amber { background: rgba(251,191,36,0.13); border-color: rgba(251,191,36,0.3); color: #fcd34d; }
.pill-red { background: rgba(248,113,113,0.14); border-color: rgba(248,113,113,0.32); color: #fca5a5; }
.pill-violet { background: rgba(139,124,255,0.15); border-color: rgba(139,124,255,0.34); color: #c4b5fd; }
.pill-orange { background: rgba(255,138,76,0.16); border-color: rgba(255,138,76,0.36); color: #ffb38a; }
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 28px; padding: 0 11px; border-radius: 6px; font-size: 11.5px; font-weight: 500;
  border: 1px solid var(--line-strong); background: var(--bg-elev); color: var(--tx);
  white-space: nowrap;
}
.btn-sm { height: 24px; padding: 0 8px; font-size: 11px; }
.btn-primary {
  background: var(--accent); border-color: var(--accent); color: #090d16; font-weight: 600;
}
.btn-danger {
  background: #dc2626; border-color: #ef4444; color: #fff; font-weight: 600;
}
.btn-danger-soft {
  background: rgba(248,113,113,0.14); border-color: rgba(248,113,113,0.35); color: #fca5a5;
}
.btn-green {
  background: #059669; border-color: #10b981; color: #ecfdf5; font-weight: 600;
}
.btn-disabled {
  background: rgba(255,255,255,0.025); border-color: rgba(255,255,255,0.06);
  color: #555b69; opacity: 0.56;
}
.kbd {
  display: inline-flex; align-items: center; justify-content: center;
  padding: 1px 5px; border-radius: 4px; font-family: var(--font-mono); font-size: 10px;
  background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1); color: var(--tx2);
}
.input {
  height: 30px; padding: 0 10px; border-radius: 6px; width: 100%;
  background: var(--bg-input); border: 1px solid var(--line-strong); color: var(--tx);
  font-size: 12px; display: flex; align-items: center; justify-content: space-between;
}
.input-focus { border-color: var(--accent); box-shadow: 0 0 0 2px rgba(110,155,255,0.18); }
.card {
  background: var(--bg-card); border: 1px solid var(--line); border-radius: 8px;
}
.app-shell { display: flex; width: 900px; height: 600px; overflow: hidden; }
.sidebar {
  width: 185px; flex-shrink: 0; background: var(--bg-side);
  border-right: 1px solid var(--line); display: flex; flex-direction: column;
  padding: 10px 8px; gap: 8px;
}
.ws-switch {
  display: flex; align-items: center; justify-content: space-between;
  padding: 5px 7px; border-radius: 6px; background: rgba(255,255,255,0.03);
  border: 1px solid var(--line);
}
.ws-name { display: flex; align-items: center; gap: 7px; font-weight: 600; font-size: 12.5px; letter-spacing: -0.01em; }
.side-search {
  display: flex; align-items: center; justify-content: space-between;
  height: 27px; padding: 0 8px; border-radius: 6px;
  background: var(--bg-input); border: 1px solid var(--line); color: var(--tx3); font-size: 11.5px;
}
.side-nav { display: flex; flex-direction: column; gap: 2px; margin-top: 2px; }
.nav-item {
  display: flex; align-items: center; justify-content: space-between;
  height: 29px; padding: 0 8px; border-radius: 6px; color: var(--tx2); font-size: 12px; font-weight: 500;
}
.nav-item-l { display: flex; align-items: center; gap: 8px; }
.nav-item.active { background: rgba(255,255,255,0.075); color: var(--tx); }
.nav-badge {
  font-family: var(--font-mono); font-size: 10px; padding: 1px 5px; border-radius: 999px;
  background: rgba(255,255,255,0.08); color: var(--tx2);
}
.nav-badge-red { background: rgba(248,113,113,0.2); color: #fca5a5; font-weight: 600; }
.side-foot {
  margin-top: auto; padding-top: 8px; border-top: 1px solid var(--line);
  display: flex; align-items: center; justify-content: space-between; gap: 6px; padding-left: 4px; padding-right: 4px;
}
.main {
  flex: 1; min-width: 0; display: flex; flex-direction: column;
  background: var(--bg-app); position: relative; overflow: hidden;
}
.topbar {
  height: 42px; flex-shrink: 0; padding: 0 16px;
  border-bottom: 1px solid var(--line); display: flex; align-items: center; justify-content: space-between;
  background: rgba(15,17,22,0.72);
}
.topbar-l { display: flex; align-items: center; gap: 7px; min-width: 0; }
.topbar-title { font-family: var(--font-head); font-size: 13px; font-weight: 600; letter-spacing: -0.01em; }
.topbar-r { display: flex; align-items: center; gap: 7px; flex-shrink: 0; }
.alert-strip {
  height: 28px; padding: 0 16px; display: flex; align-items: center; justify-content: space-between;
  background: rgba(248,113,113,0.1); border-bottom: 1px solid rgba(248,113,113,0.25);
  color: #fecaca; font-size: 11px; flex-shrink: 0;
}
.content { flex: 1; min-height: 0; overflow: hidden; position: relative; }
.pad { padding: 14px 16px; }
.tbl { width: 100%; border-collapse: collapse; font-size: 11.5px; }
.tbl th {
  text-align: left; font-weight: 500; color: var(--tx3); font-size: 10.5px;
  padding: 7px 10px; border-bottom: 1px solid var(--line); background: rgba(255,255,255,0.015);
  white-space: nowrap;
}
.tbl td {
  padding: 7.5px 10px; border-bottom: 1px solid var(--line); vertical-align: middle;
}
.tbl tr.sel td { background: rgba(110,155,255,0.08); }
.code-box {
  background: #0c0e13; border: 1px solid var(--line); border-radius: 6px;
  font-family: var(--font-mono); font-size: 10.8px; line-height: 1.55; padding: 9px 11px;
  color: #cfd6e6; overflow: hidden;
}
.diff-add { background: rgba(52,211,153,0.12); color: #86efac; display: block; margin: 0 -11px; padding: 0 11px; }
.diff-del { background: rgba(248,113,113,0.12); color: #fca5a5; display: block; margin: 0 -11px; padding: 0 11px; }
.toggle {
  width: 28px; height: 16px; border-radius: 999px; background: #262a35; position: relative; display: inline-block; flex-shrink: 0;
}
.toggle::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 999px; background: #8f96a6;
}
.toggle.on { background: var(--accent); }
.toggle.on::after { left: 14px; background: #0a0e18; }
.auth-wrap {
  width: 900px; height: 600px; position: relative; display: flex; flex-direction: column;
  background:
    radial-gradient(620px 280px at 50% 0%, rgba(110,155,255,0.14), transparent 70%),
    linear-gradient(rgba(255,255,255,0.022) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255,255,255,0.022) 1px, transparent 1px),
    #0b0c0f;
  background-size: 100% 100%, 40px 40px, 40px 40px, 100% 100%;
}
.auth-top {
  height: 52px; padding: 0 24px; display: flex; align-items: center; justify-content: space-between;
}
.auth-center {
  flex: 1; display: flex; align-items: center; justify-content: center; padding-bottom: 24px;
}
.auth-card {
  width: 392px; background: rgba(20,22,28,0.95); border: 1px solid var(--line-strong);
  border-radius: 12px; padding: 24px 26px; box-shadow: 0 24px 64px rgba(0,0,0,0.55);
}
.ob-wrap {
  width: 900px; height: 600px; display: flex; flex-direction: column;
  background: radial-gradient(700px 260px at 50% 0%, rgba(110,155,255,0.09), transparent 68%), #0b0c0f;
}
.ob-bar { height: 2px; background: rgba(255,255,255,0.06); width: 100%; }
.ob-bar-fill { height: 100%; background: var(--accent); }
.ob-head {
  height: 50px; padding: 0 28px; display: flex; align-items: center; justify-content: space-between;
  border-bottom: 1px solid var(--line);
}
.ob-center { flex: 1; display: flex; align-items: center; justify-content: center; padding: 18px 24px; }
.ob-card {
  width: 620px; background: var(--bg-card); border: 1px solid var(--line-strong);
  border-radius: 11px; padding: 22px 24px; box-shadow: 0 18px 50px rgba(0,0,0,0.45);
}
.modal-scrim {
  position: absolute; inset: 0; background: rgba(6,8,12,0.72);
  display: flex; align-items: center; justify-content: center; z-index: 30;
}
`

const NAV_ITEMS = [
  { id: 'inbox', label: 'Inbox', icon: 'inbox', badge: '12' },
  { id: 'issues', label: 'Issues', icon: 'issues' },
  { id: 'releases', label: 'Releases', icon: 'releases' },
  { id: 'incidents', label: 'Incidents', icon: 'incidents', badge: '2', red: true },
  { id: 'docs', label: 'Docs', icon: 'docs' },
  { id: 'customers', label: 'Customers', icon: 'customers' },
  { id: 'workspace', label: 'Workspace', icon: 'workspace' },
]

function authShell(cardHtml, foot = 'Kestrel Security · SOC 2 Type II · SSO enforced') {
  return `<div class="auth-wrap">
    <div class="auth-top">
      <div style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:13.5px;letter-spacing:-0.015em">
        ${kestrelMark(20)}<span>Kestrel</span>
      </div>
      <div style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--tx2)">
        ${dot('#34d399')}<span>All systems operational</span>
      </div>
    </div>
    <div class="auth-center">
      <div class="auth-card">${cardHtml}</div>
    </div>
    <div style="height:36px;display:flex;align-items:center;justify-content:center;font-size:10.5px;color:var(--tx3)">${esc(foot)}</div>
  </div>`
}

function onboardingShell(step, total, title, subtitle, bodyHtml, footerHtml) {
  const pct = Math.round((step / total) * 100)
  return `<div class="ob-wrap">
    <div class="ob-bar"><div class="ob-bar-fill" style="width:${pct}%"></div></div>
    <div class="ob-head">
      <div style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:13px">
        ${kestrelMark(18)}<span>Kestrel</span><span class="dim">/</span><span class="muted" style="font-weight:500">Workspace Setup</span>
      </div>
      <div style="display:flex;align-items:center;gap:12px">
        <span class="mono muted">Step ${step} of ${total}</span>
        <span class="pill">Acme Core</span>
      </div>
    </div>
    <div class="ob-center">
      <div class="ob-card">
        <div style="margin-bottom:14px">
          <div style="font-size:16px;font-weight:600;letter-spacing:-0.015em;margin-bottom:4px">${esc(title)}</div>
          <div style="font-size:12px;color:var(--tx2)">${esc(subtitle)}</div>
        </div>
        <div>${bodyHtml}</div>
        <div style="margin-top:16px;padding-top:13px;border-top:1px solid var(--line);display:flex;align-items:center;justify-content:space-between">
          ${footerHtml}
        </div>
      </div>
    </div>
  </div>`
}

function appShell({ area, title, sub = '', actions = '', body = '', user = { name: 'Alex Lin', initials: 'AL', role: 'Admin', bg: '#253555' }, alertStrip = '', styleOverride = '', accentColor = '#6E9BFF' }) {
  const nav = NAV_ITEMS.map(item => {
    const active = item.id === area
    const activeStyle = active && accentColor !== '#6E9BFF'
      ? `style="background:rgba(255,138,76,0.16);color:#ffd5be;border-left:2px solid ${accentColor}"`
      : ''
    const badge = item.badge
      ? `<span class="nav-badge ${item.red ? 'nav-badge-red' : ''}">${item.badge}</span>`
      : ''
    return `<div class="nav-item ${active ? 'active' : ''}" ${activeStyle}>
      <span class="nav-item-l">${icon(item.icon, 13.5, active ? accentColor : '#7c8496')}<span>${item.label}</span></span>
      ${badge}
    </div>`
  }).join('')
  const roleBadge = user.role === 'Viewer'
    ? `<span class="pill pill-amber" style="font-size:9.5px;padding:1px 5px">Viewer</span>`
    : `<span class="dim" style="font-size:10px">${esc(user.role)}</span>`
  return `<div class="app-shell" ${styleOverride ? `style="${styleOverride}"` : ''}>
    <aside class="sidebar">
      <div class="ws-switch">
        <span class="ws-name">${kestrelMark(17, accentColor)}<span>Acme Core</span></span>
        ${icon('chevronDown', 12, '#686f7e')}
      </div>
      <div class="side-search">
        <span style="display:flex;align-items:center;gap:6px">${icon('search', 12, '#686f7e')}<span>Search</span></span>
        <span class="kbd">⌘K</span>
      </div>
      <nav class="side-nav">${nav}</nav>
      <div class="side-foot">
        <div style="display:flex;align-items:center;gap:7px;min-width:0">
          ${avatar(user.initials, user.bg, '#eef2ff', 22)}
          <div style="min-width:0;line-height:1.25">
            <div style="font-size:11.5px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(user.name)}</div>
            <div>${roleBadge}</div>
          </div>
        </div>
        ${dot('#34d399')}
      </div>
    </aside>
    <div class="main">
      <header class="topbar" ${accentColor !== '#6E9BFF' ? `style="border-bottom-color:rgba(255,138,76,0.45);background:rgba(255,138,76,0.08)"` : ''}>
        <div class="topbar-l">
          <span class="topbar-title">${esc(title)}</span>
          ${sub ? `<span class="dim">/</span><span class="muted" style="font-size:12px">${sub}</span>` : ''}
        </div>
        <div class="topbar-r">${actions}</div>
      </header>
      ${alertStrip}
      <div class="content">${body}</div>
    </div>
  </div>`
}

// ---------------- REUSABLE LAYOUT COMPONENTS ----------------

function kpiStrip(items) {
  return `<div style="display:grid;grid-template-columns:repeat(${items.length},1fr);gap:9px">
    ${items.map(([label, val, sub, color = 'var(--tx)', spark]) => `
      <div class="card" style="padding:10px 12px;display:flex;justify-content:space-between;align-items:flex-end;gap:6px">
        <div>
          <div class="dim" style="font-size:10px;text-transform:uppercase;letter-spacing:0.04em">${esc(label)}</div>
          <div class="mono" style="font-size:17px;font-weight:600;color:${color};margin-top:3px">${esc(val)}</div>
          ${sub ? `<div class="muted" style="font-size:10.5px;margin-top:2px">${sub}</div>` : ''}
        </div>
        ${spark ? sparkSvg(spark, color === 'var(--tx)' ? '#6E9BFF' : color, 66, 22) : ''}
      </div>
    `).join('')}
  </div>`
}

function denseTable({ toolbar = '', headers, rows, empty = '' }) {
  return `<div style="display:flex;flex-direction:column;height:100%">
    ${toolbar ? `<div style="padding:8px 14px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;gap:8px;background:rgba(255,255,255,0.015)">${toolbar}</div>` : ''}
    ${empty ? empty : `<table class="tbl">
      <thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr${r.sel ? ' class="sel"' : ''}>${r.cells.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>`}
  </div>`
}

function settingsPanel({ heading, subtitle, rows, footer = '' }) {
  return `<div class="pad" style="display:flex;flex-direction:column;gap:12px">
    <div>
      <div style="font-family:var(--font-head);font-size:14px;font-weight:600">${esc(heading)}</div>
      <div class="muted" style="font-size:11.5px;margin-top:2px">${esc(subtitle)}</div>
    </div>
    <div class="card" style="overflow:hidden">
      ${rows.map(([label, desc, control], idx) => `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;padding:11px 14px;border-bottom:${idx < rows.length - 1 ? '1px solid var(--line)' : 'none'}">
          <div style="min-width:0">
            <div style="font-weight:500;font-size:12px">${label}</div>
            ${desc ? `<div class="muted" style="font-size:11px;margin-top:2px">${desc}</div>` : ''}
          </div>
          <div style="flex-shrink:0">${control}</div>
        </div>
      `).join('')}
    </div>
    ${footer ? `<div style="display:flex;justify-content:flex-end;gap:8px">${footer}</div>` : ''}
  </div>`
}

function timelineFeed(items) {
  return `<div class="pad" style="display:flex;flex-direction:column">
    ${items.map(([ts, ini, bg, who, body, tag], i) => `
      <div style="display:flex;gap:10px;padding:8.5px 0;border-bottom:${i < items.length - 1 ? '1px solid var(--line)' : 'none'};align-items:center">
        <span class="mono dim" style="width:44px;flex-shrink:0">${esc(ts)}</span>
        ${avatar(ini, bg, '#eef2ff', 22)}
        <div style="flex:1;min-width:0;font-size:11.5px"><strong>${esc(who)}</strong> ${body}</div>
        ${tag ? pill(tag[0], tag[1]) : ''}
      </div>
    `).join('')}
  </div>`
}

// ---------------- SCREEN RENDERERS: AUTH (10), ONBOARDING (10), INBOX (12), ISSUES (14), RELEASES (14) ----------------

const SCREENS = {
  // ---- AUTH (10, standalone centered card, NO sidebar) ----
  'auth/sign-in': () => authShell(`
    <div style="margin-bottom:16px">
      <div style="font-size:17px;font-weight:600;letter-spacing:-0.02em;margin-bottom:4px">Sign in to Kestrel</div>
      <div class="muted">Product &amp; Release Operations for Acme Core</div>
    </div>
    <div style="display:flex;flex-direction:column;gap:10px">
      <div><div class="muted" style="font-size:11px;margin-bottom:4px">Work email</div><div class="input input-focus"><span>alex.lin@acme-core.io</span>${pill('Okta SSO', 'accent')}</div></div>
      <div><div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:4px"><span class="muted">Password</span><span style="color:var(--accent)">Forgot password?</span></div><div class="input"><span class="mono" style="letter-spacing:2px">••••••••••••</span>${icon('lock', 12, '#686f7e')}</div></div>
      <div class="btn btn-primary" style="height:34px;margin-top:2px">Continue with email</div>
    </div>
    <div style="display:flex;align-items:center;gap:10px;margin:13px 0;color:var(--tx3);font-size:10.5px"><div style="flex:1;height:1px;background:var(--line)"></div><span>OR</span><div style="flex:1;height:1px;background:var(--line)"></div></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <div class="btn" style="height:31px">${icon('shield', 13, '#6E9BFF')}<span>SAML SSO</span></div>
      <div class="btn" style="height:31px">${icon('key', 13, '#34d399')}<span>Passkey</span></div>
    </div>
  `),

  'auth/sso': () => authShell(`
    <div style="display:flex;align-items:center;gap:9px;margin-bottom:15px">${kestrelMark(26)}<div><div style="font-size:15.5px;font-weight:600">Enterprise SAML SSO</div><div class="muted" style="font-size:11.5px">Identity provider verified for Acme Core</div></div></div>
    <div style="padding:11px 12px;border-radius:8px;background:rgba(110,155,255,0.08);border:1px solid rgba(110,155,255,0.28);margin-bottom:13px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px"><strong>Okta Enterprise · acme-core</strong>${pill('SAML 2.0', 'green')}</div>
      <div class="mono muted" style="font-size:10.5px">urn:kestrel:saml:acme-core · X.509 SHA-256</div>
    </div>
    <div style="margin-bottom:12px"><div class="muted" style="font-size:11px;margin-bottom:4px">Corporate email</div><div class="input input-focus"><span>alex.lin@acme-core.io</span>${icon('check', 13, '#34d399')}</div></div>
    <div class="btn btn-primary" style="width:100%;height:34px">Continue to Okta ${icon('arrowRight', 13, '#090d16')}</div>
    <div style="margin-top:11px;text-align:center;font-size:11px;color:var(--tx3)">12h session rotation · MFA enforced by IdP</div>
  `),

  'auth/passkey': () => authShell(`
    <div style="text-align:center;padding:4px 0 10px">
      <div style="width:52px;height:52px;border-radius:999px;margin:0 auto 11px;background:rgba(110,155,255,0.12);border:1px solid rgba(110,155,255,0.38);display:flex;align-items:center;justify-content:center">${icon('key', 22, '#6E9BFF')}</div>
      <div style="font-size:16px;font-weight:600;margin-bottom:4px">Verify with Passkey</div>
      <div class="muted">Touch your sensor or insert your hardware key</div>
    </div>
    <div style="background:var(--bg-input);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:12px 0;display:flex;align-items:center;justify-content:space-between">
      <div><div style="font-weight:500">MacBook Pro Touch ID</div><div class="mono muted" style="font-size:10.5px">FIDO2 · WebAuthn · Used 3h ago</div></div>
      ${pill('Prompting', 'accent')}
    </div>
    <div class="btn btn-primary" style="width:100%;height:33px">Verify Touch ID</div>
    <div style="margin-top:11px;display:flex;justify-content:space-between;font-size:11px;color:var(--tx2)"><span>YubiKey 5C NFC</span><span style="color:var(--accent)">Use Okta SSO</span></div>
  `),

  'auth/magic-link': () => authShell(`
    <div style="text-align:center">
      <div style="width:46px;height:46px;border-radius:10px;margin:0 auto 12px;background:rgba(52,211,153,0.12);border:1px solid rgba(52,211,153,0.32);display:flex;align-items:center;justify-content:center">${icon('mail', 21, '#34d399')}</div>
      <div style="font-size:16px;font-weight:600;margin-bottom:5px">Check your inbox</div>
      <div class="muted" style="line-height:1.5">One-time sign-in link dispatched to <strong style="color:var(--tx)">alex.lin@acme-core.io</strong>. Expires in 10 minutes.</div>
    </div>
    <div style="margin:14px 0;padding:10px 12px;border-radius:7px;background:var(--bg-input);border:1px solid var(--line);display:flex;justify-content:space-between;align-items:center">
      <span class="mono muted">Nonce: kst-ml-9f4c</span>${pill('Delivered · 0.8s', 'green')}
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div class="btn" style="height:32px">Resend (42s)</div><div class="btn btn-primary" style="height:32px">Open mail app</div></div>
  `),

  'auth/mfa': () => authShell(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px"><span style="font-size:16px;font-weight:600">Two-factor verification</span>${pill('TOTP', 'accent')}</div>
    <div class="muted" style="margin-bottom:14px">Enter the 6-digit code from your authenticator app</div>
    <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:7px;margin-bottom:14px">
      ${['4', '8', '2', '9', '1', ''].map((d, i) => `<div class="mono" style="height:42px;border-radius:7px;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:600;background:var(--bg-input);border:1px solid ${i === 5 ? 'var(--accent)' : 'var(--line-strong)'}">${d || '<span style="color:var(--accent)">|</span>'}</div>`).join('')}
    </div>
    <div style="display:flex;align-items:center;gap:7px;margin-bottom:14px;font-size:11.5px;color:var(--tx2)">
      <span style="width:14px;height:14px;border-radius:3px;background:var(--accent);display:inline-flex;align-items:center;justify-content:center">${icon('check', 10, '#090d16')}</span><span>Trust this workstation for 14 days</span>
    </div>
    <div class="btn btn-primary" style="width:100%;height:33px">Verify code</div>
    <div style="margin-top:10px;text-align:center;font-size:11px;color:var(--tx3)">Lost device? <span style="color:var(--accent)">Use backup code</span></div>
  `),

  'auth/session-expired': () => authShell(`
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px">
      <div style="width:38px;height:38px;border-radius:9px;background:rgba(251,191,36,0.13);border:1px solid rgba(251,191,36,0.32);display:flex;align-items:center;justify-content:center">${icon('clock', 18, '#fbbf24')}</div>
      <div><div style="font-size:15.5px;font-weight:600">Session expired</div><div class="muted" style="font-size:11.5px">Acme Core enforces 12-hour rotation</div></div>
    </div>
    <div style="padding:10px 12px;border-radius:8px;background:var(--bg-input);border:1px solid var(--line);margin-bottom:14px;display:flex;flex-direction:column;gap:5px;font-size:11.5px">
      <div style="display:flex;justify-content:space-between"><span class="muted">Account</span><span>alex.lin@acme-core.io</span></div>
      <div style="display:flex;justify-content:space-between"><span class="muted">Return route</span><span class="mono">/releases/v2.18.4-rc.9</span></div>
      <div style="display:flex;justify-content:space-between"><span class="muted">Expired</span><span class="mono">18:32 UTC</span></div>
    </div>
    <div class="btn btn-primary" style="width:100%;height:34px">Re-authenticate to resume</div>
  `),

  'auth/reset-password': () => authShell(`
    <div style="font-size:16px;font-weight:600;margin-bottom:4px">Set a new password</div>
    <div class="muted" style="margin-bottom:13px">Minimum 12 characters with entropy verification</div>
    <div style="display:flex;flex-direction:column;gap:10px">
      <div><div class="muted" style="font-size:11px;margin-bottom:4px">New password</div><div class="input input-focus"><span class="mono" style="letter-spacing:2px">••••••••••••••••</span>${pill('Strong', 'green')}</div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-top:5px">${'<div style="height:3px;border-radius:2px;background:#34d399"></div>'.repeat(4)}</div>
      </div>
      <div><div class="muted" style="font-size:11px;margin-bottom:4px">Confirm password</div><div class="input"><span class="mono" style="letter-spacing:2px">••••••••••••••••</span>${icon('check', 13, '#34d399')}</div></div>
      <div style="display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--tx2)">
        <div style="display:flex;align-items:center;gap:6px">${icon('check', 12, '#34d399')}<span>16 characters · uppercase, digit, symbol</span></div>
        <div style="display:flex;align-items:center;gap:6px">${icon('check', 12, '#34d399')}<span>Zero matches in breached password feeds</span></div>
      </div>
      <div class="btn btn-primary" style="height:33px">Update password</div>
    </div>
  `),

  'auth/invite-accept': () => authShell(`
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px">${avatar('ER', '#3b2e5a', '#e9d5ff', 36)}<div><div style="font-size:15px;font-weight:600">Join Acme Core on Kestrel</div><div class="muted" style="font-size:11.5px">Elena Rostova invited Maya Lin</div></div></div>
    <div style="background:var(--bg-input);border:1px solid var(--line);border-radius:8px;padding:11px 12px;margin-bottom:14px;display:flex;flex-direction:column;gap:7px">
      <div style="display:flex;justify-content:space-between;align-items:center"><span class="muted">Assigned role</span>${pill('Viewer · Read-only', 'amber')}</div>
      <div style="display:flex;justify-content:space-between;align-items:center"><span class="muted">Groups</span><span>Security Audit · Observers</span></div>
      <div style="display:flex;justify-content:space-between;align-items:center"><span class="muted">Access</span><span class="dim">Read issues, releases &amp; RFCs</span></div>
    </div>
    <div class="btn btn-primary" style="width:100%;height:34px">Accept invitation as Maya Lin</div>
  `),

  'auth/device-approve': () => authShell(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px"><span style="font-size:15.5px;font-weight:600">Approve CLI device</span>${pill('Device Flow', 'accent')}</div>
    <div class="muted" style="margin-bottom:13px">Verify this code matches your terminal session</div>
    <div style="padding:14px;border-radius:9px;background:#0c0e13;border:1px solid var(--line-strong);text-align:center;margin-bottom:13px">
      <div class="mono" style="font-size:23px;font-weight:600;letter-spacing:4px;color:#9ec0ff">KST - 8492</div>
      <div class="mono muted" style="font-size:10.5px;margin-top:5px">kestrel-cli 2.4.1 · Darwin arm64 · San Francisco, US</div>
    </div>
    <div class="muted" style="font-size:11px;margin-bottom:14px">Grants scoped access to read deployments, stream build logs, and trigger previews in Acme Core.</div>
    <div style="display:grid;grid-template-columns:1fr 1.4fr;gap:8px"><div class="btn" style="height:33px">Deny</div><div class="btn btn-primary" style="height:33px">Approve device</div></div>
  `),

  'auth/oauth-consent': () => authShell(`
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px">
      <div style="width:36px;height:36px;border-radius:9px;background:rgba(139,124,255,0.16);border:1px solid rgba(139,124,255,0.36);display:flex;align-items:center;justify-content:center">${icon('git', 18, '#a78bfa')}</div>
      <div><div style="font-size:15px;font-weight:600">Authorize GitHub Deploy Bot</div><div class="muted" style="font-size:11.5px">Verified OAuth app requesting Acme Core access</div></div>
    </div>
    <div style="background:var(--bg-input);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin-bottom:14px;display:flex;flex-direction:column;gap:8px;font-size:11.5px">
      <div style="display:flex;align-items:center;gap:8px">${icon('check', 13, '#34d399')}<span><strong>issues:read</strong> — Link pull requests to KES-###</span></div>
      <div style="display:flex;align-items:center;gap:8px">${icon('check', 13, '#34d399')}<span><strong>deployments:write</strong> — Report canary &amp; build status</span></div>
      <div style="display:flex;align-items:center;gap:8px">${icon('check', 13, '#34d399')}<span><strong>webhooks:read</strong> — Verify Ed25519 delivery headers</span></div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1.4fr;gap:8px"><div class="btn" style="height:33px">Cancel</div><div class="btn btn-primary" style="height:33px">Authorize app</div></div>
  `),

  // ---- ONBOARDING (10, centered wizard with top progress bar, NO sidebar) ----
  'onboarding/welcome': () => onboardingShell(1, 8, 'Welcome to Kestrel',
    'Select the primary operations workflows your engineering team wants to unify first.', `
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">
      ${[
        ['Release Safety', 'Canary telemetry, diff gates, and instant rollbacks.', 'releases', true],
        ['Incident Ops', 'SEV-1 war rooms, runbooks, and 90-day status pages.', 'incidents', true],
        ['Issue &amp; RFCs', 'Fast triage queues, cycles, and spec reviews.', 'issues', false],
      ].map(([t, d, ic, sel]) => `
        <div style="padding:13px;border-radius:9px;background:${sel ? 'rgba(110,155,255,0.09)' : 'var(--bg-input)'};border:1px solid ${sel ? 'rgba(110,155,255,0.45)' : 'var(--line)'}">
          <div style="display:flex;justify-content:space-between;margin-bottom:9px">${icon(ic, 16, sel ? '#6E9BFF' : '#7c8496')}<span style="width:15px;height:15px;border-radius:999px;border:1px solid ${sel ? '#6E9BFF' : 'var(--line-strong)'};background:${sel ? '#6E9BFF' : 'transparent'};display:inline-flex;align-items:center;justify-content:center">${sel ? icon('check', 10, '#090d16') : ''}</span></div>
          <div style="font-weight:600;margin-bottom:4px">${t}</div><div class="muted" style="font-size:11px;line-height:1.45">${d}</div>
        </div>
      `).join('')}
    </div>
  `, `<span class="muted">Enable additional modules anytime</span><div class="btn btn-primary">Continue ${icon('arrowRight', 13, '#090d16')}</div>`),

  'onboarding/create-workspace': () => onboardingShell(2, 8, 'Create your workspace',
    'Configure organization slug, issue key prefix, and primary data residency.', `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:11px">
      <div><div class="muted" style="font-size:11px;margin-bottom:4px">Workspace name</div><div class="input input-focus"><span>Acme Core</span></div></div>
      <div><div class="muted" style="font-size:11px;margin-bottom:4px">Issue prefix</div><div class="input"><span class="mono">KES</span><span class="dim mono">KES-418</span></div></div>
      <div><div class="muted" style="font-size:11px;margin-bottom:4px">Workspace URL</div><div class="input"><span class="dim mono">kestrel.app/</span><span class="mono">acme-core</span></div></div>
      <div><div class="muted" style="font-size:11px;margin-bottom:4px">Primary region</div><div class="input"><span>US East (us-east-1)</span>${icon('chevronDown', 12, '#686f7e')}</div></div>
    </div>
  `, `<div class="btn">Back</div><div class="btn btn-primary">Create Acme Core ${icon('arrowRight', 13, '#090d16')}</div>`),

  'onboarding/connect-github': () => onboardingShell(3, 8, 'Connect GitHub repositories',
    'Sync pull requests, commits, and release check runs from your organization.', `
    <div style="border:1px solid var(--line);border-radius:8px;overflow:hidden">
      ${[
        ['acme/core-api', 'main · 9f4c2a1', '142 PRs', true],
        ['acme/web-console', 'main · 4e7a1c0', '98 PRs', true],
        ['acme/edge-router', 'main · c81b0f3', '54 PRs', true],
        ['acme/infra-terraform', 'main · 1b4d9a2', '31 PRs', false],
      ].map(([repo, br, prs, on], i) => `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:9px 12px;border-bottom:${i < 3 ? '1px solid var(--line)' : 'none'}">
          <div style="display:flex;align-items:center;gap:9px">${icon('git', 14, on ? '#6E9BFF' : '#686f7e')}<div><div style="font-weight:500">${repo}</div><div class="mono muted" style="font-size:10.5px">${br}</div></div></div>
          <div style="display:flex;align-items:center;gap:12px"><span class="mono muted">${prs}</span><span class="toggle ${on ? 'on' : ''}"></span></div>
        </div>
      `).join('')}
    </div>
  `, `<div class="btn">Back</div><div class="btn btn-primary">Connect 3 repositories</div>`),

  'onboarding/import-issues': () => onboardingShell(4, 8, 'Import existing issues',
    'Map status states and priority labels from GitHub Issues into Kestrel.', `
    <div style="display:flex;gap:7px;margin-bottom:10px">${pill('GitHub Issues · 342 open', 'accent')}${pill('Keep KES-### keys', 'neutral')}${pill('Auto-assign', 'green')}</div>
    <table class="tbl" style="border:1px solid var(--line)">
      <thead><tr><th>Source status</th><th>Kestrel state</th><th>Count</th></tr></thead>
      <tbody>
        <tr><td class="mono">needs-triage</td><td>${pill('Triage', 'amber')}</td><td class="mono">48</td></tr>
        <tr><td class="mono">in-progress</td><td>${pill('In Progress', 'accent')}</td><td class="mono">116</td></tr>
        <tr><td class="mono">awaiting-review</td><td>${pill('In Review', 'violet')}</td><td class="mono">39</td></tr>
        <tr><td class="mono">ready-for-release</td><td>${pill('Done', 'green')}</td><td class="mono">139</td></tr>
      </tbody>
    </table>
  `, `<div class="btn">Skip</div><div class="btn btn-primary">Import 342 issues</div>`),

  'onboarding/connect-slack': () => onboardingShell(5, 8, 'Connect Slack channels',
    'Route SEV-1 incidents, production rollbacks, and triage alerts to Acme Engineering.', `
    <div style="display:flex;flex-direction:column;gap:8px">
      ${[
        ['#incidents-sev1', 'SEV-1 declarations, war room updates &amp; escalations', 'Instant', true],
        ['#releases-prod', 'Production deploy approvals &amp; canary halts', 'Instant', true],
        ['#eng-triage', 'P1 inbox mentions &amp; customer SLA breaches', 'Batched 5m', true],
      ].map(([ch, d, m, on]) => `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-radius:8px;background:var(--bg-input);border:1px solid var(--line)">
          <div><div class="mono" style="font-weight:600;color:#9ec0ff">${ch}</div><div class="muted" style="font-size:11px;margin-top:2px">${d}</div></div>
          <div style="display:flex;align-items:center;gap:9px">${pill(m, 'neutral')}<span class="toggle ${on ? 'on' : ''}"></span></div>
        </div>
      `).join('')}
    </div>
  `, `<div class="btn">Back</div><div class="btn btn-primary">Save Slack routing</div>`),

  'onboarding/invite-team': () => onboardingShell(6, 8, 'Invite your team',
    'Assign initial RBAC roles. Viewers receive read-only access across issues and releases.', `
    <div style="display:flex;flex-direction:column;gap:8px">
      ${[
        ['Devon Park', 'devon.park@acme-core.io', 'Admin'],
        ['Priya Nair', 'priya.nair@acme-core.io', 'Engineer'],
        ['Samir Patel', 'samir.patel@acme-core.io', 'Engineer'],
        ['Maya Lin', 'maya.lin@acme-core.io', 'Viewer'],
      ].map(([n, e, r]) => `
        <div style="display:grid;grid-template-columns:1.1fr 1.6fr 105px;gap:8px">
          <div class="input"><span>${n}</span></div><div class="input"><span class="mono muted">${e}</span></div><div class="input"><span>${r}</span>${icon('chevronDown', 12, '#686f7e')}</div>
        </div>
      `).join('')}
    </div>
  `, `<span class="muted">4 invites queued · SSO enforced</span><div class="btn btn-primary">Send 4 invitations</div>`),

  'onboarding/workflow-template': () => onboardingShell(7, 8, 'Choose release workflow',
    'Select how issues move from triage through canary verification into production.', `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div style="padding:13px;border-radius:9px;background:rgba(110,155,255,0.09);border:1px solid rgba(110,155,255,0.45)">
        <div style="display:flex;justify-content:space-between;margin-bottom:7px"><strong>Canary Release Gate</strong>${pill('Recommended', 'accent')}</div>
        <div class="muted" style="font-size:11px;margin-bottom:10px">Auto-promotes after 15m canary soak with &lt;0.2% 5xx rate.</div>
        <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">${pill('Triage', 'neutral')}${icon('arrowRight', 10, '#686f7e')}${pill('Staging', 'accent')}${icon('arrowRight', 10, '#686f7e')}${pill('Canary 25%', 'amber')}${icon('arrowRight', 10, '#686f7e')}${pill('Prod', 'green')}</div>
      </div>
      <div style="padding:13px;border-radius:9px;background:var(--bg-input);border:1px solid var(--line)">
        <div style="display:flex;justify-content:space-between;margin-bottom:7px"><strong>Manual Approval Train</strong>${pill('Strict', 'neutral')}</div>
        <div class="muted" style="font-size:11px;margin-bottom:10px">Requires 2 Admin approvals on a frozen release branch.</div>
        <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">${pill('Freeze', 'neutral')}${icon('arrowRight', 10, '#686f7e')}${pill('QA Sign-off', 'violet')}${icon('arrowRight', 10, '#686f7e')}${pill('Prod', 'green')}</div>
      </div>
    </div>
  `, `<div class="btn">Back</div><div class="btn btn-primary">Apply Canary Gate</div>`),

  'onboarding/environments': () => onboardingShell(7, 8, 'Configure deploy environments',
    'Set branch mappings and rollback protection rules for each target environment.', `
    <table class="tbl" style="border:1px solid var(--line)">
      <thead><tr><th>Environment</th><th>Branch</th><th>Canary Gate</th><th>Approvals</th></tr></thead>
      <tbody>
        <tr><td>${dot('#6E9BFF')} <strong style="margin-left:5px">Preview</strong></td><td class="mono muted">pr/*</td><td class="dim">Off</td><td class="mono">0</td></tr>
        <tr><td>${dot('#fbbf24')} <strong style="margin-left:5px">Staging</strong></td><td class="mono muted">main</td><td>${pill('Auto 10m', 'accent')}</td><td class="mono">1</td></tr>
        <tr><td>${dot('#34d399')} <strong style="margin-left:5px">Prod US-East</strong></td><td class="mono muted">v*.*.*</td><td>${pill('Auto 25%', 'green')}</td><td class="mono">2 required</td></tr>
        <tr><td>${dot('#34d399')} <strong style="margin-left:5px">Prod EU-West</strong></td><td class="mono muted">v*.*.*</td><td>${pill('Auto 25%', 'green')}</td><td class="mono">2 required</td></tr>
      </tbody>
    </table>
  `, `<div class="btn">Back</div><div class="btn btn-primary">Save environments</div>`),

  'onboarding/checklist': () => onboardingShell(8, 8, 'Setup checklist',
    '5 of 6 recommended workspace integrations are verified and active.', `
    <div style="display:flex;flex-direction:column;gap:7px">
      ${[
        ['Connect GitHub org (3 repositories synced)', true, '342 issues'],
        ['Configure Slack alert channels (#incidents-sev1, #releases-prod)', true, 'Connected'],
        ['Invite founding engineering team &amp; Viewer role', true, '4 invited'],
        ['Enable Canary Release Gate across Staging &amp; Prod', true, 'Active'],
        ['Verify Okta SAML 2.0 SSO identity provider', true, 'Enforced'],
        ['Verify custom status page domain (status.acme-core.io)', false, 'Optional'],
      ].map(([l, done, meta]) => `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 11px;border-radius:7px;background:var(--bg-input);border:1px solid var(--line)">
          <div style="display:flex;align-items:center;gap:9px">
            <span style="width:16px;height:16px;border-radius:999px;background:${done ? 'rgba(52,211,153,0.18)' : 'rgba(255,255,255,0.06)'};border:1px solid ${done ? '#34d399' : 'var(--line-strong)'};display:inline-flex;align-items:center;justify-content:center">${done ? icon('check', 10, '#34d399') : ''}</span>
            <span style="color:${done ? 'var(--tx)' : 'var(--tx2)'}">${l}</span>
          </div>
          <span class="mono ${done ? 'muted' : 'dim'}">${meta}</span>
        </div>
      `).join('')}
    </div>
  `, `<span class="mono muted">83% complete</span><div class="btn btn-primary">Continue to launch ${icon('arrowRight', 13, '#090d16')}</div>`),

  // CHANGED PASS 4: onboarding/ready (Visual: polished launch checklist)
  'onboarding/ready': (variant) => {
    const polished = variant === 'candidate'
    const body = polished ? `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:11px 13px;border-radius:8px;background:rgba(52,211,153,0.1);border:1px solid rgba(52,211,153,0.3);margin-bottom:11px">
        <div style="display:flex;align-items:center;gap:9px">
          <span style="width:24px;height:24px;border-radius:999px;background:#34d399;display:inline-flex;align-items:center;justify-content:center">${icon('check', 14, '#07130e')}</span>
          <div><div style="font-weight:600;color:#d1fae5">Acme Core is live and verified</div><div style="font-size:11px;color:#86efac">Initial sync complete · 342 issues · 3 repos · 4 environments</div></div>
        </div>
        ${pill('Ready to launch', 'green')}
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:11px">
        ${[
          ['GitHub &amp; CI checks', '3 repos linked · webhooks signed'],
          ['Incident routing', '#incidents-sev1 &amp; Pager active'],
          ['Release protection', '25% canary gate on prod-us-east-1'],
          ['Access &amp; SSO', 'Okta SAML 2.0 + 4 teammates'],
        ].map(([t, d]) => `
          <div style="padding:9px 11px;border-radius:7px;background:var(--bg-input);border:1px solid var(--line);display:flex;gap:8px;align-items:flex-start">
            <span style="margin-top:2px">${icon('check', 13, '#34d399')}</span>
            <div><div style="font-weight:600;font-size:11.5px">${t}</div><div class="muted" style="font-size:10.5px;margin-top:1px">${d}</div></div>
          </div>
        `).join('')}
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 11px;border-radius:7px;background:rgba(110,155,255,0.08);border:1px solid rgba(110,155,255,0.24);font-size:11px">
        <span class="muted">Quick shortcuts</span>
        <div style="display:flex;gap:12px"><span><span class="kbd">⌘K</span> Command</span><span><span class="kbd">C</span> New issue</span><span><span class="kbd">G</span> <span class="kbd">I</span> Inbox</span></div>
      </div>
    ` : `
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:13px">
        ${[['Repositories', '3'], ['Teammates', '4'], ['Environments', '4']].map(([l, v]) => `
          <div style="padding:13px;border-radius:8px;background:var(--bg-input);border:1px solid var(--line)">
            <div class="muted" style="font-size:11px">${l}</div><div style="font-size:20px;font-weight:600;margin-top:4px">${v}</div>
          </div>
        `).join('')}
      </div>
      <div style="padding:11px 12px;border-radius:8px;background:var(--bg-input);border:1px solid var(--line);color:var(--tx2)">
        Setup checklist complete. Open Acme Core to start triaging inbox updates, issues, and deployments.
      </div>
    `
    return onboardingShell(8, 8, 'Workspace ready', 'Everything is configured for Acme Core Product & Release Operations.', body,
      `<span class="muted">Signed in as Alex Lin</span><div class="btn btn-primary">Open Acme Core ${icon('arrowRight', 13, '#090d16')}</div>`)
  },

  // ---- INBOX (12) ----
  'inbox/all': () => appShell({
    area: 'inbox', title: 'Inbox', sub: '12 unread',
    actions: `<div class="btn btn-sm">${icon('filter', 12)}Filter</div><div class="btn btn-sm">Mark all read</div>`,
    body: `<div style="display:grid;grid-template-columns:302px 1fr;height:100%">
      <div style="border-right:1px solid var(--line)">
        ${[
          ['INC-104', 'Primary Postgres pool saturation escalated to SEV-1', 'Devon Park', '2m', '#f87171', true, true],
          ['DEP-892', 'v2.18.4-rc.9 canary 5xx spike on prod-us-east-1', 'CI Bot', '7m', '#fbbf24', true, false],
          ['KES-418', 'Rotate webhook signing keys to Ed25519 review', 'Priya Nair', '14m', '#6E9BFF', true, false],
          ['RFC-042', 'Zero-downtime schema migrations awaiting sign-off', 'Samir Patel', '29m', '#a78bfa', true, false],
          ['TKT-9041', 'Meridian Labs SLA warning: 18m left on P1 thread', 'Elena Rostova', '41m', '#fbbf24', true, false],
          ['KES-419', 'Webhook retry backoff spikes on EU edge workers', 'Devon Park', '1h', '#6E9BFF', false, false],
          ['DEP-889', 'v2.18.3 promoted cleanly to prod-eu-west-1', 'CI Bot', '2h', '#34d399', false, false],
          ['KES-412', 'Audit SCIM group sync latency during bulk import', 'Maya Lin', '3h', '#686e7c', false, false],
        ].map(([id, title, who, age, c, unread, sel]) => `
          <div style="padding:8.5px 12px;border-bottom:1px solid var(--line);background:${sel ? 'rgba(110,155,255,0.09)' : 'transparent'}">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px">
              <span style="display:flex;align-items:center;gap:6px">${unread ? dot(c) : '<span style="width:7px"></span>'}<span class="mono muted">${id}</span></span>
              <span class="mono dim" style="font-size:10px">${age}</span>
            </div>
            <div style="font-weight:${unread ? 500 : 400};color:${unread ? 'var(--tx)' : 'var(--tx2)'};font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${title}</div>
            <div class="dim" style="font-size:10.5px;margin-top:1px">${who}</div>
          </div>
        `).join('')}
      </div>
      <div class="pad" style="display:flex;flex-direction:column;gap:11px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start">
          <div>
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><span class="mono muted">INC-104</span>${pill('SEV-1', 'red')}${pill('Mitigating', 'amber')}</div>
            <div style="font-size:14.5px;font-weight:600">Primary Postgres pool saturation</div>
          </div>
          <div class="btn btn-sm btn-primary">Join war room</div>
        </div>
        ${kpiStrip([['Connections', '496/500', '99.2% pool', '#fca5a5'], ['P99 Latency', '1,840ms', '+1,420ms', '#fcd34d'], ['Commander', 'Devon Park', 'us-east-1', 'var(--tx)']])}
        <div style="display:flex;flex-direction:column;gap:8px;font-size:11.5px">
          <div style="display:flex;gap:8px">${avatar('DP', '#2d3f63', '#dbeafe', 22)}<div class="card" style="padding:8px 10px;flex:1"><div style="display:flex;justify-content:space-between;margin-bottom:2px"><strong>Devon Park</strong><span class="mono dim">18:36 UTC</span></div><div class="muted">Raised PgBouncer pool cap and paused analytics backfill. Watching queue drain across us-east-1.</div></div></div>
          <div style="display:flex;gap:8px">${avatar('ER', '#3b2e5a', '#e9d5ff', 22)}<div class="card" style="padding:8px 10px;flex:1"><div style="display:flex;justify-content:space-between;margin-bottom:2px"><strong>Elena Rostova</strong><span class="mono dim">18:38 UTC</span></div><div class="muted">Status page updated for Core API. Meridian Labs notified on TKT-9041.</div></div></div>
        </div>
        <div style="margin-top:auto" class="input"><span class="dim">Reply to INC-104 thread...</span><span class="kbd">⌘↵</span></div>
      </div>
    </div>`,
  }),

  'inbox/mentions': () => appShell({
    area: 'inbox', title: 'Inbox', sub: 'Mentions · 4 unread',
    actions: `<div class="btn btn-sm">Unread only</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:9px">
      ${[
        ['Priya Nair', 'PN', '#1f3d38', 'KES-418', '11m', 'Can you verify Ed25519 signature fallback for legacy webhook consumers before we promote v2.18.4-rc.9?'],
        ['Samir Patel', 'SP', '#3d2c1f', 'RFC-042', '28m', 'Added the CONCURRENTLY index diff on line 28 — ready for your database review sign-off.'],
        ['Elena Rostova', 'ER', '#3b2e5a', 'TKT-9041', '45m', 'Meridian Labs is asking for an ETA on EU edge webhook retries. Linked their account telemetry snapshot.'],
        ['Devon Park', 'DP', '#2d3f63', 'DEP-892', '1h', 'Canary error rate crossed 2.8% on prod-us-east-1. Standing by to confirm rollback to v2.18.3.'],
      ].map(([who, ini, bg, ref, age, msg]) => `
        <div class="card" style="padding:11px 13px;display:flex;gap:10px">
          ${avatar(ini, bg, '#f1f5f9', 26)}
          <div style="flex:1;min-width:0">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
              <div style="display:flex;align-items:center;gap:6px"><strong>${who}</strong><span class="dim">mentioned you in</span>${pill(ref, 'accent')}</div>
              <span class="mono dim">${age}</span>
            </div>
            <div class="muted" style="line-height:1.45">${msg}</div>
            <div style="margin-top:7px;display:flex;gap:6px"><span class="btn btn-sm">Reply</span><span class="btn btn-sm">Open ${ref}</span></div>
          </div>
        </div>
      `).join('')}
    </div>`,
  }),

  'inbox/assigned': () => appShell({
    area: 'inbox', title: 'Inbox', sub: 'Assigned to me · 7 items',
    actions: `<div class="btn btn-sm">Group: Priority</div><div class="btn btn-sm btn-primary">Start triage</div>`,
    body: `<div>
      <div style="padding:7px 14px;background:rgba(248,113,113,0.08);border-bottom:1px solid var(--line);font-size:11px;font-weight:600;color:#fca5a5">Urgent · 2</div>
      <table class="tbl"><tbody>
        <tr><td style="width:24px">${prioBars('urgent')}</td><td class="mono muted" style="width:76px">INC-104</td><td><strong>Primary Postgres pool saturation</strong></td><td>${pill('SEV-1', 'red')}</td><td class="mono muted" style="text-align:right">28m</td></tr>
        <tr><td>${prioBars('urgent')}</td><td class="mono muted">DEP-892</td><td><strong>Approve rollback v2.18.4-rc.9 to v2.18.3</strong></td><td>${pill('Canary halt', 'amber')}</td><td class="mono muted" style="text-align:right">7m</td></tr>
      </tbody></table>
      <div style="padding:7px 14px;background:rgba(255,255,255,0.02);border-bottom:1px solid var(--line);font-size:11px;font-weight:600;color:var(--tx2)">High · 5</div>
      <table class="tbl"><tbody>
        <tr><td style="width:24px">${prioBars('high')}</td><td class="mono muted" style="width:76px">KES-418</td><td>Rotate webhook signing keys to Ed25519</td><td>${pill('In Review', 'violet')}</td><td class="mono muted" style="text-align:right">14m</td></tr>
        <tr><td>${prioBars('high')}</td><td class="mono muted">RFC-042</td><td>Sign off zero-downtime schema migrations spec</td><td>${pill('RFC Review', 'accent')}</td><td class="mono muted" style="text-align:right">29m</td></tr>
        <tr><td>${prioBars('high')}</td><td class="mono muted">TKT-9041</td><td>Meridian Labs webhook retry spikes on EU edge</td><td>${pill('SLA 18m', 'amber')}</td><td class="mono muted" style="text-align:right">41m</td></tr>
        <tr><td>${prioBars('high')}</td><td class="mono muted">KES-421</td><td>Cap statement timeout on analytical replicas</td><td>${pill('In Progress', 'accent')}</td><td class="mono muted" style="text-align:right">2h</td></tr>
        <tr><td>${prioBars('high')}</td><td class="mono muted">KES-415</td><td>Verify SCIM group deprovisioning audit events</td><td>${pill('Todo', 'neutral')}</td><td class="mono muted" style="text-align:right">4h</td></tr>
      </tbody></table>
    </div>`,
  }),

  // FAILURE 2: inbox/triage-drawer (Visual + Motion)
  'inbox/triage-drawer': (variant) => {
    const overlapping = variant === 'candidate'
    const rows = [
      ['KES-419', 'Webhook retry backoff spikes on EU edge', 'urgent', 'Releases', 'DP', '6m', true],
      ['INC-104', 'Primary Postgres pool saturation', 'urgent', 'Incidents', 'DP', '28m', false],
      ['KES-418', 'Rotate webhook signing keys to Ed25519', 'high', 'Issues', 'PN', '42m', false],
      ['DEP-892', 'Canary 5xx budget alert on prod-us-east-1', 'high', 'Releases', 'AL', '1h', false],
      ['TKT-9041', 'Meridian Labs webhook delivery timeout', 'high', 'Customers', 'ER', '1h', false],
      ['RFC-042', 'Zero-downtime schema migrations review', 'medium', 'Docs', 'SP', '2h', false],
      ['KES-415', 'SCIM sync latency during directory import', 'medium', 'Workspace', 'ML', '3h', false],
      ['KES-411', 'Cache purge race on multi-region domains', 'low', 'Releases', 'PN', '5h', false],
      ['KES-408', 'Export audit log CSV drops timezone offset', 'low', 'Workspace', 'SP', '6h', false],
    ]
    const drawerStyle = overlapping
      ? 'position:absolute;top:0;bottom:0;right:0;width:278px;transform:translateX(56.52%);z-index:20;background:#161922;border-left:1px solid rgba(110,155,255,0.52);box-shadow:-18px 0 42px rgba(0,0,0,0.75);display:flex;flex-direction:column;'
      : 'width:278px;flex-shrink:0;background:var(--bg-card);border-left:1px solid var(--line-strong);display:flex;flex-direction:column;'
    return appShell({
      area: 'inbox', title: 'Inbox', sub: 'Triage inspector',
      actions: `<div class="btn btn-sm">Display</div><div class="btn btn-sm btn-primary">New filter</div>`,
      body: `<div style="display:flex;height:100%;position:relative">
        <div style="flex:1;min-width:0;overflow:hidden">
          ${denseTable({
            toolbar: `<div style="display:flex;gap:6px">${pill('Triage Queue · 9', 'accent')}${pill('Unassigned: 3', 'neutral')}${pill('P1 / Urgent', 'red')}</div><span class="mono dim">Priority</span>`,
            headers: ['ID', 'Item', 'Area', 'Owner', 'Age'],
            rows: rows.map(([id, title, prio, area, ini, age, sel]) => ({
              sel,
              cells: [
                `<span style="display:inline-flex;align-items:center;gap:5px" class="mono muted">${prioBars(prio)}${id}</span>`,
                `<div style="font-weight:${sel ? 600 : 400};max-width:205px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${title}</div>`,
                pill(area, 'neutral'),
                avatar(ini, '#253555', '#dbeafe', 18),
                `<span class="mono dim">${age}</span>`,
              ],
            })),
          })}
        </div>
        ${overlapping ? '<div style="position:absolute;inset:0;background:rgba(7,9,14,0.34);z-index:10"></div>' : ''}
        <aside class="triage-drawer" style="${drawerStyle}">
          <div style="padding:10px 13px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between">
            <div style="display:flex;align-items:center;gap:6px"><span class="mono" style="color:#9ec0ff;font-weight:600">KES-419</span>${pill('Urgent', 'red')}</div>
            <span class="dim">${icon('x', 13)}</span>
          </div>
          <div style="padding:12px 13px;display:flex;flex-direction:column;gap:10px;flex:1">
            <div style="font-size:13px;font-weight:600;line-height:1.35">Webhook retry backoff spikes on EU edge</div>
            <div class="muted" style="font-size:11.5px;line-height:1.48">Exponential jitter cap resets after worker cold-start in eu-west-1, triggering burst retries against Meridian Labs endpoints.</div>
            <div style="display:grid;grid-template-columns:76px 1fr;row-gap:7px;font-size:11px;padding:9px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)">
              <span class="dim">Source</span><span>Telemetry Alert #882</span>
              <span class="dim">Cycle</span><span class="mono">Cycle 24</span>
              <span class="dim">Release</span><span class="mono">v2.18.4-rc.9</span>
              <span class="dim">Customer</span><span>Meridian Labs (Ent)</span>
            </div>
            <div class="code-box" style="font-size:10px">retry_delay_ms=120 (expected 3200)<br/>region=eu-west-1 · worker=edge-04</div>
            <div style="margin-top:auto;display:flex;gap:7px"><div class="btn btn-primary" style="flex:1">Accept to Cycle 24</div><div class="btn">Snooze</div></div>
          </div>
        </aside>
      </div>`,
    })
  },

  'inbox/snoozed': () => appShell({
    area: 'inbox', title: 'Inbox', sub: 'Snoozed · 6 items',
    actions: `<div class="btn btn-sm">Unsnooze all</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${[
        ['Tomorrow · 09:00 UTC', [['KES-414', 'Deprecate legacy SHA-256 webhook header', 'Priya Nair', 'Cycle 24'], ['RFC-045', 'Multi-region failover DNS TTL reduction', 'Samir Patel', 'Docs']]],
        ['Monday · 09:00 UTC', [['TKT-9022', 'Stratos Financial Q1 seat expansion review', 'Elena Rostova', 'Customers'], ['KES-401', 'Prune cold preview deploys older than 14d', 'Devon Park', 'Releases']]],
        ['Next release · v2.19.0', [['KES-389', 'Adopt Postgres 17 logical replication sync', 'Samir Patel', 'Infra'], ['DEP-875', 'Verify cold start budget on Node 24 image', 'CI Bot', 'Releases']]],
      ].map(([g, items]) => `
        <div class="card" style="overflow:hidden">
          <div style="padding:7px 12px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:6px;background:rgba(255,255,255,0.02);font-size:11px;font-weight:600;color:var(--tx2)">${icon('clock', 12, '#6E9BFF')}<span>${g}</span></div>
          ${items.map(([id, t, w, tag], i) => `<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-bottom:${i === 0 ? '1px solid var(--line)' : 'none'}"><div style="display:flex;align-items:center;gap:8px"><span class="mono muted">${id}</span><span>${t}</span>${pill(tag, 'neutral')}</div><div style="display:flex;align-items:center;gap:8px"><span class="dim">${w}</span><span class="btn btn-sm">Unsnooze</span></div></div>`).join('')}
        </div>
      `).join('')}
    </div>`,
  }),

  'inbox/filters': () => appShell({
    area: 'inbox', title: 'Inbox', sub: 'Filtered · 9 matching',
    actions: `<div class="btn btn-sm btn-primary">${icon('filter', 12, '#090d16')}3 filters active</div>`,
    body: `<div class="pad" style="display:grid;grid-template-columns:238px 1fr;gap:12px;height:100%">
      <div class="card" style="padding:12px;display:flex;flex-direction:column;gap:11px">
        <div style="font-weight:600">Filter conditions</div>
        <div><div class="dim" style="font-size:10px;margin-bottom:5px">AREA</div><div style="display:flex;flex-wrap:wrap;gap:5px">${pill('Releases ×', 'accent')}${pill('Incidents ×', 'accent')}${pill('+ Add', 'neutral')}</div></div>
        <div><div class="dim" style="font-size:10px;margin-bottom:5px">PRIORITY</div><div style="display:flex;flex-wrap:wrap;gap:5px">${pill('Urgent ×', 'red')}${pill('High ×', 'amber')}</div></div>
        <div style="display:flex;justify-content:space-between;align-items:center"><span>Unread only</span><span class="toggle on"></span></div>
        <div style="margin-top:auto;display:flex;gap:6px"><div class="btn btn-sm" style="flex:1">Reset</div><div class="btn btn-sm btn-primary" style="flex:1">Save view</div></div>
      </div>
      <div class="card" style="overflow:hidden">
        ${denseTable({
          toolbar: `<strong>Matching items (9)</strong><span class="mono muted">Live preview</span>`,
          headers: ['ID', 'Notification', 'Tag', 'Age'],
          rows: [
            { cells: ['<span class="mono muted">INC-104</span>', 'Primary Postgres pool saturation', pill('SEV-1', 'red'), '<span class="mono dim">2m</span>'] },
            { cells: ['<span class="mono muted">INC-105</span>', 'SSO token refresh 502s', pill('SEV-1', 'red'), '<span class="mono dim">11m</span>'] },
            { cells: ['<span class="mono muted">DEP-892</span>', 'v2.18.4-rc.9 canary 5xx threshold hit', pill('Rollback', 'amber'), '<span class="mono dim">15m</span>'] },
            { cells: ['<span class="mono muted">KES-419</span>', 'Webhook retry backoff spikes on EU edge', pill('Urgent', 'red'), '<span class="mono dim">24m</span>'] },
            { cells: ['<span class="mono muted">KES-418</span>', 'Rotate webhook signing keys to Ed25519', pill('High', 'amber'), '<span class="mono dim">42m</span>'] },
            { cells: ['<span class="mono muted">DEP-890</span>', 'Staging schema check timed out on replica', pill('High', 'amber'), '<span class="mono dim">1h</span>'] },
          ],
        })}
      </div>
    </div>`,
  }),

  'inbox/thread': () => appShell({
    area: 'inbox', title: 'Inbox', sub: 'Thread · DEP-892',
    actions: `<div class="btn btn-sm">Open deployment</div><div class="btn btn-sm">Archive</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:10px;height:100%">
      <div class="card" style="padding:11px 13px;display:flex;justify-content:space-between;align-items:center">
        <div><div style="display:flex;align-items:center;gap:6px"><span class="mono muted">DEP-892</span>${pill('Canary Alert', 'amber')}<span class="mono dim">v2.18.4-rc.9 · 9f4c2a1</span></div><div style="font-size:13.5px;font-weight:600;margin-top:3px">Canary error budget exceeded on prod-us-east-1</div></div>
        <span class="mono" style="color:#fca5a5">5xx: 2.84%</span>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;flex:1">
        ${[
          ['CB', '#1f324a', 'CI Bot', '18:24 UTC', 'Auto-halted traffic shift at 25% canary. Baseline v2.18.3 remains at 0.04% 5xx.'],
          ['DP', '#2d3f63', 'Devon Park', '18:26 UTC', 'Isolated to webhook verification middleware throwing on legacy RSA headers. Preparing immediate rollback to v2.18.3.'],
          ['PN', '#1f3d38', 'Priya Nair', '18:29 UTC', 'Confirmed fix in KES-418 branch — dual-verify fallback passes integration suite. Roll back prod first, then cut rc.10.'],
        ].map(([ini, bg, w, ts, txt]) => `<div style="display:flex;gap:9px">${avatar(ini, bg, '#eef2ff', 24)}<div class="card" style="padding:9px 11px;flex:1"><div style="display:flex;justify-content:space-between;margin-bottom:3px"><strong>${w}</strong><span class="mono dim">${ts}</span></div><div class="muted">${txt}</div></div></div>`).join('')}
        <div class="code-box" style="margin-left:33px">ERR webhook.verify: unsupported alg "rsa-sha256" · host=edge-iad-09 · sha=9f4c2a1</div>
      </div>
      <div class="input"><span class="dim">Reply to thread...</span><div class="btn btn-sm btn-primary">Send</div></div>
    </div>`,
  }),

  'inbox/saved-views': () => appShell({
    area: 'inbox', title: 'Inbox', sub: 'Saved views',
    actions: `<div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}New view</div>`,
    body: `<div class="pad" style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      ${[
        ['P1 Release Blockers', 'area:releases priority:urgent,high', '5 unread', 'Shared · Release Eng', 'red'],
        ['My SEV-1 Pages', 'area:incidents sev:1 assignee:me', '2 unread', 'Personal view', 'amber'],
        ['Enterprise Escalations', 'area:customers tier:enterprise sla:risk', '3 unread', 'Shared · Support', 'violet'],
        ['RFC Sign-off Queue', 'area:docs type:rfc reviewer:me', '2 unread', 'Shared · Staff Eng', 'accent'],
        ['Security &amp; Audit Alerts', 'area:workspace label:security', '1 unread', 'Shared · Security', 'green'],
        ['Weekly Digest Candidates', 'status:done updated:7d', '18 items', 'Shared · Workspace', 'neutral'],
      ].map(([t, q, c, sc, tone]) => `
        <div class="card" style="padding:12px 13px;display:flex;flex-direction:column;gap:7px">
          <div style="display:flex;justify-content:space-between;align-items:center"><strong>${t}</strong>${pill(c, tone)}</div>
          <div class="mono muted" style="font-size:10.5px;padding:5px 8px;background:var(--bg-input);border-radius:5px;border:1px solid var(--line)">${q}</div>
          <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--tx3)"><span>${sc}</span><span style="color:var(--accent)">Open view →</span></div>
        </div>
      `).join('')}
    </div>`,
  }),

  'inbox/shortcuts': () => appShell({
    area: 'inbox', title: 'Inbox', sub: 'Keyboard shortcuts', actions: `<span class="kbd">?</span>`,
    body: `<div class="pad" style="opacity:0.2"><table class="tbl"><tbody><tr><td>INC-104</td><td>Primary Postgres pool saturation</td></tr><tr><td>DEP-892</td><td>v2.18.4-rc.9 canary alert</td></tr></tbody></table></div>
    <div class="modal-scrim">
      <div class="card" style="width:500px;padding:18px 20px;background:#151821;border-color:var(--line-strong);box-shadow:0 24px 60px rgba(0,0,0,0.65)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:13px"><strong style="font-size:14px">Keyboard shortcuts</strong><span class="kbd">ESC</span></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
          ${[
            ['Navigation', [['Next / previous item', 'J / K'], ['Go to Inbox', 'G I'], ['Go to Issues', 'G S'], ['Go to Releases', 'G R'], ['Command menu', '⌘ K']]],
            ['Triage Actions', [['Open inspector drawer', 'Enter'], ['Archive item', 'E'], ['Snooze item', 'H'], ['Assign to me', 'I'], ['Mark unread', 'U']]],
          ].map(([head, pairs]) => `<div><div class="dim" style="font-size:10px;font-weight:600;margin-bottom:8px;text-transform:uppercase">${head}</div><div style="display:flex;flex-direction:column;gap:7px">${pairs.map(([l, k]) => `<div style="display:flex;justify-content:space-between"><span class="muted">${l}</span><span class="kbd">${k}</span></div>`).join('')}</div></div>`).join('')}
        </div>
      </div>
    </div>`,
  }),

  'inbox/digest': () => appShell({
    area: 'inbox', title: 'Inbox', sub: 'Daily operations digest',
    actions: `<div class="btn btn-sm">08:30 UTC</div><div class="btn btn-sm btn-primary">Send preview</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      <div class="card" style="padding:13px 15px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <div><strong style="font-size:13.5px">Acme Core Morning Brief · Dec 15</strong><div class="muted" style="font-size:11px">Delivered to Alex Lin &amp; #eng-ops</div></div>${pill('Mon–Fri', 'green')}
        </div>
        ${kpiStrip([['Active SEV-1', '2', 'Postgres + SSO', '#fca5a5'], ['Deploys', '3', 'v2.18.x', '#6ee7b7'], ['Closed', '11', 'Cycle 24', '#9ec0ff'], ['Pending RFC', '1', 'RFC-042', '#c4b5fd']])}
      </div>
      ${settingsPanel({ heading: 'Digest sections', subtitle: 'Choose telemetry included in your daily brief.', rows: [
        ['SEV-1 &amp; SEV-2 incidents', 'Commander handoffs and elapsed duration', '<span class="toggle on"></span>'],
        ['Production deployments', 'Canary error-budget alerts and rollbacks', '<span class="toggle on"></span>'],
        ['Enterprise SLA warnings', 'Accounts with breached or at-risk response timers', '<span class="toggle on"></span>'],
      ] }).replace('<div class="pad"', '<div')}
    </div>`,
  }),

  'inbox/bulk-triage': () => appShell({
    area: 'inbox', title: 'Inbox', sub: 'Bulk triage', actions: `<div class="btn btn-sm">Clear selection</div>`,
    body: `<div style="height:100%;position:relative">
      ${denseTable({
        headers: ['', 'ID', 'Notification', 'Area', 'Age'],
        rows: [
          [true, 'KES-419', 'Webhook retry backoff spikes on EU edge', 'Releases', '6m'],
          [true, 'KES-418', 'Rotate webhook signing keys to Ed25519', 'Issues', '14m'],
          [true, 'DEP-892', 'Canary 5xx budget alert on prod-us-east-1', 'Releases', '18m'],
          [true, 'TKT-9041', 'Meridian Labs SLA warning on P1 thread', 'Customers', '41m'],
          [true, 'RFC-042', 'Zero-downtime schema migrations review', 'Docs', '1h'],
          [false, 'KES-412', 'SCIM sync latency during directory import', 'Workspace', '3h'],
          [false, 'DEP-889', 'v2.18.3 promoted cleanly to prod-eu-west-1', 'Releases', '4h'],
        ].map(([chk, id, t, a, age]) => ({
          sel: chk,
          cells: [
            `<span style="width:14px;height:14px;border-radius:3px;border:1px solid ${chk ? '#6E9BFF' : 'var(--line-strong)'};background:${chk ? '#6E9BFF' : 'transparent'};display:inline-flex;align-items:center;justify-content:center">${chk ? icon('check', 10, '#090d16') : ''}</span>`,
            `<span class="mono muted">${id}</span>`, t, pill(a, 'neutral'), `<span class="mono dim">${age}</span>`,
          ],
        })),
      })}
      <div style="position:absolute;left:50%;bottom:18px;transform:translateX(-50%);background:#191d28;border:1px solid rgba(110,155,255,0.42);border-radius:10px;padding:7px 12px;display:flex;align-items:center;gap:9px;box-shadow:0 14px 36px rgba(0,0,0,0.6)">
        ${pill('5 selected', 'accent')}<span class="btn btn-sm">Assign</span><span class="btn btn-sm">Priority</span><span class="btn btn-sm">Snooze</span><span class="btn btn-sm btn-primary">Mark read</span>
      </div>
    </div>`,
  }),

  'inbox/activity': () => appShell({
    area: 'inbox', title: 'Inbox', sub: 'Workspace activity',
    actions: `<div class="btn btn-sm">All areas</div><div class="btn btn-sm">Live</div>`,
    body: timelineFeed([
      ['18:38', 'ER', '#3b2e5a', 'Elena Rostova', '<span class="muted">posted Statuspage update for</span> <span style="color:#dbe7ff">INC-104 Primary Postgres pool saturation</span>', ['Incidents', 'red']],
      ['18:34', 'DP', '#2d3f63', 'Devon Park', '<span class="muted">halted canary rollout on</span> <span class="mono" style="color:#dbe7ff">v2.18.4-rc.9 · 9f4c2a1</span>', ['Releases', 'amber']],
      ['18:27', 'PN', '#1f3d38', 'Priya Nair', '<span class="muted">linked PR #1402 to</span> <span style="color:#dbe7ff">KES-418 Rotate webhook signing keys</span>', ['Issues', 'accent']],
      ['18:19', 'SP', '#3d2c1f', 'Samir Patel', '<span class="muted">updated SQL migration diff in</span> <span style="color:#dbe7ff">RFC-042 Zero-downtime schema migrations</span>', ['Docs', 'violet']],
      ['18:11', 'ML', '#2c3548', 'Maya Lin', '<span class="muted">accepted Viewer invite to</span> <span style="color:#dbe7ff">Acme Core workspace</span>', ['Workspace', 'neutral']],
      ['17:54', 'AL', '#253555', 'Alex Lin', '<span class="muted">escalated Meridian Labs ticket</span> <span style="color:#dbe7ff">TKT-9041 to war room</span>', ['Customers', 'amber']],
      ['17:40', 'CB', '#1f324a', 'CI Bot', '<span class="muted">verified 90-day uptime digest for</span> <span style="color:#dbe7ff">Core API (99.98% MTD)</span>', ['Incidents', 'green']],
    ]),
  }),

  // ---- ISSUES (14) ----
  'issues/list': () => appShell({
    area: 'issues', title: 'Issues', sub: 'Cycle 24 · Active (10)',
    actions: `<div class="btn btn-sm">${icon('filter', 12)}Filter</div><div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}New issue</div>`,
    body: denseTable({
      toolbar: `<div style="display:flex;gap:6px">${pill('All (10)', 'accent')}${pill('In Progress (4)', 'neutral')}${pill('In Review (3)', 'neutral')}${pill('Blocked (2)', 'red')}</div><span class="mono muted">Cycle 24 · 4d left</span>`,
      headers: ['ID', 'Title', 'Status', 'Label', 'Cycle', 'Owner'],
      rows: [
        ['urgent', 'KES-419', 'Webhook retry backoff spikes on EU edge', ['In Progress', 'accent'], ['edge', 'red'], 'C24', 'DP'],
        ['high', 'KES-418', 'Rotate webhook signing keys to Ed25519', ['In Review', 'violet'], ['security', 'amber'], 'C24', 'PN'],
        ['urgent', 'KES-421', 'Cap Postgres statement timeout on replicas', ['In Progress', 'accent'], ['infra', 'red'], 'C24', 'SP'],
        ['high', 'KES-417', 'Add dual-write shadow column guardrail to CLI', ['In Review', 'violet'], ['migrations', 'accent'], 'C24', 'SP'],
        ['medium', 'KES-415', 'Audit SCIM group deprovisioning latency', ['In Progress', 'accent'], ['auth', 'neutral'], 'C24', 'AL'],
        ['high', 'KES-414', 'Deprecate legacy SHA-256 webhook header', ['Todo', 'neutral'], ['security', 'amber'], 'C24', 'PN'],
        ['medium', 'KES-411', 'Cache purge race on multi-region domains', ['In Progress', 'accent'], ['edge', 'neutral'], 'C24', 'DP'],
        ['low', 'KES-408', 'Export audit log CSV drops timezone offset', ['In Review', 'violet'], ['compliance', 'green'], 'C24', 'ER'],
      ].map(([p, id, t, st, lb, cy, ini]) => ({
        cells: [
          `<span style="display:inline-flex;align-items:center;gap:5px" class="mono muted">${prioBars(p)}${id}</span>`,
          `<span style="font-weight:500">${t}</span>`, pill(st[0], st[1]), pill(lb[0], lb[1]), `<span class="mono dim">${cy}</span>`, avatar(ini, '#253555', '#dbeafe', 18),
        ],
      })),
    }),
  }),

  // CHANGED PASS 1: issues/board (Visual: compact priority and cycle badges)
  'issues/board': (variant) => {
    const compact = variant === 'candidate'
    const cols = [
      ['Triage', 2, [
        ['KES-424', 'Enforce TLS 1.3 on webhook relay', 'high', 'P1', 'High Priority', 'C24', 'PN'],
        ['KES-422', 'Surface canary soak timer in CLI', 'medium', 'P2', 'Med Priority', 'C24', 'AL'],
      ]],
      ['In Progress', 3, [
        ['KES-419', 'Webhook retry backoff spikes on EU edge', 'urgent', 'P0', 'Urgent Priority', 'C24', 'DP'],
        ['KES-421', 'Cap Postgres statement timeout', 'urgent', 'P0', 'Urgent Priority', 'C24', 'SP'],
        ['KES-411', 'Cache purge race on edge domains', 'medium', 'P2', 'Med Priority', 'C24', 'DP'],
      ]],
      ['In Review', 3, [
        ['KES-418', 'Rotate webhook signing keys to Ed25519', 'high', 'P1', 'High Priority', 'C24', 'PN'],
        ['KES-417', 'Dual-write shadow column guardrail', 'high', 'P1', 'High Priority', 'C24', 'SP'],
        ['KES-408', 'Audit log CSV timezone offset fix', 'low', 'P3', 'Low Priority', 'C24', 'ER'],
      ]],
      ['Done', 2, [
        ['KES-404', '90-day uptime strip telemetry export', 'medium', 'P2', 'Med Priority', 'C24', 'ER'],
        ['KES-402', 'Okta SAML group sync retry cap', 'high', 'P1', 'High Priority', 'C24', 'AL'],
      ]],
    ]
    const toneFor = p => p === 'urgent' ? 'red' : p === 'high' ? 'amber' : p === 'medium' ? 'accent' : 'neutral'
    return appShell({
      area: 'issues', title: 'Issues', sub: 'Board · Cycle 24',
      actions: `<div class="btn btn-sm">List</div><div class="btn btn-sm btn-primary">Board</div>`,
      body: `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;padding:12px 14px;height:100%">
        ${cols.map(([name, count, cards]) => `
          <div style="background:rgba(255,255,255,0.018);border:1px solid var(--line);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:8px">
            <div style="display:flex;justify-content:space-between;align-items:center;padding:2px 4px">
              <strong style="font-size:11.5px">${name}</strong><span class="mono dim">${count}</span>
            </div>
            ${cards.map(([id, title, prio, shortP, longP, cy, ini]) => `
              <div class="card" style="padding:${compact ? '9px 10px' : '11px 11px'};display:flex;flex-direction:column;gap:${compact ? '6px' : '8px'}">
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <span class="mono dim" style="font-size:10.5px">${id}</span>${avatar(ini, '#253555', '#dbeafe', 17)}
                </div>
                <div style="font-size:11.5px;font-weight:500;line-height:1.35">${title}</div>
                ${compact ? `
                  <div style="display:flex;align-items:center;gap:5px">
                    <span class="pill pill-${toneFor(prio)}" style="padding:1px 5px;font-size:9.5px">${prioBars(prio)} ${shortP}</span>
                    <span class="mono" style="font-size:9.5px;padding:1px 5px;border-radius:4px;background:rgba(255,255,255,0.05);border:1px solid var(--line);color:var(--tx2)">${cy}</span>
                  </div>
                ` : `
                  <div style="display:flex;flex-direction:column;gap:4px">
                    <div>${pill(longP, toneFor(prio))}</div>
                    <div>${pill('Cycle 24 · Active', 'neutral')}</div>
                  </div>
                `}
              </div>
            `).join('')}
          </div>
        `).join('')}
      </div>`,
    })
  },

  // FAILURE 3: issues/detail (Visual: Viewer Maya Lin toolbar Edit issue & Delete enabled on candidate, disabled/locked on baseline)
  'issues/detail': (variant) => {
    const enabled = variant === 'candidate'
    const toolbarControls = enabled
      ? `<div class="btn btn-sm btn-primary">${icon('edit', 12, '#090d16')}Edit issue</div>
         <div class="btn btn-sm btn-danger-soft">${icon('trash', 12, '#fca5a5')}Delete</div>`
      : `<span class="pill" style="color:#9ba2b0" data-testid="issue-toolbar-role-state">${icon('lock', 10, '#7c8496')}Read-only toolbar for viewer</span>
         <div class="btn btn-sm btn-disabled">${icon('lock', 11, '#555b69')}Edit issue</div>
         <div class="btn btn-sm btn-disabled">${icon('lock', 11, '#555b69')}Delete</div>`
    return appShell({
      area: 'issues', title: 'Issues', sub: 'KES-418',
      user: { name: 'Maya Lin', initials: 'ML', role: 'Viewer', bg: '#3b2e5a' },
      actions: `<span class="pill pill-amber">Maya Lin · Viewer</span>${toolbarControls}`,
      body: `<div style="display:grid;grid-template-columns:1fr 215px;height:100%">
        <div class="pad" style="border-right:1px solid var(--line);display:flex;flex-direction:column;gap:12px">
          <div>
            <div style="display:flex;align-items:center;gap:7px;margin-bottom:5px"><span class="mono muted">KES-418</span>${pill('In Review', 'violet')}${pill('security', 'amber')}${pill('webhooks', 'accent')}</div>
            <div style="font-size:16px;font-weight:600;letter-spacing:-0.015em">Rotate webhook signing keys to Ed25519</div>
          </div>
          <div class="muted" style="font-size:12px;line-height:1.52">
            Replace legacy HMAC-SHA256 webhook signatures with asymmetric Ed25519 keys across outbound deploy and incident webhooks. Maintain a 14-day dual-header window so Enterprise receivers can verify both headers without downtime.
          </div>
          <div class="code-box">X-Kestrel-Signature-Ed25519: v1=8a4f2c9e1d...0b7a<br/>X-Kestrel-Key-Id: kst_ed25519_2026_12 · PR #1402 (9f4c2a1)</div>
          <div class="card" style="padding:10px 12px">
            <div style="font-weight:600;font-size:11.5px;margin-bottom:7px">Acceptance criteria · 3 of 4</div>
            <div style="display:flex;flex-direction:column;gap:5px;font-size:11.5px">
              <div style="display:flex;align-items:center;gap:7px">${icon('check', 12, '#34d399')}<span>Generate Ed25519 keypair in KMS and expose JWKS endpoint</span></div>
              <div style="display:flex;align-items:center;gap:7px">${icon('check', 12, '#34d399')}<span>Emit dual signatures during 14-day migration window</span></div>
              <div style="display:flex;align-items:center;gap:7px">${icon('check', 12, '#34d399')}<span>Verify fallback compatibility with Meridian Labs receiver</span></div>
              <div style="display:flex;align-items:center;gap:7px"><span style="width:12px;height:12px;border-radius:3px;border:1px solid var(--line-strong);display:inline-block"></span><span class="muted">Promote v2.18.4-rc.10 after canary verification</span></div>
            </div>
          </div>
          <div style="display:flex;gap:8px;margin-top:auto">
            ${avatar('PN', '#1f3d38', '#d1fae5', 22)}
            <div class="card" style="padding:8px 10px;flex:1"><div style="display:flex;justify-content:space-between;margin-bottom:2px"><strong>Priya Nair</strong><span class="mono dim">14m ago</span></div><div class="muted">Updated PR #1402 with dual-verify test fixtures for legacy consumers.</div></div>
          </div>
        </div>
        <div style="padding:13px 14px;background:rgba(255,255,255,0.014);display:flex;flex-direction:column;gap:11px;font-size:11.5px">
          <div class="dim" style="font-size:10px;font-weight:600;letter-spacing:0.04em">PROPERTIES</div>
          ${[
            ['Status', pill('In Review', 'violet')],
            ['Priority', `<span style="display:inline-flex;align-items:center;gap:5px">${prioBars('high')}High</span>`],
            ['Assignee', `<span style="display:inline-flex;align-items:center;gap:6px">${avatar('DP', '#2d3f63', '#dbeafe', 16)}Devon Park</span>`],
            ['Cycle', '<span class="mono">Cycle 24</span>'],
            ['Release', '<span class="mono">v2.18.4</span>'],
            ['Linked PR', '<span class="mono" style="color:#9ec0ff">#1402 · 9f4c2a1</span>'],
            ['Viewer role', pill('Read-only', 'amber')],
          ].map(([k, v]) => `<div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:7px;border-bottom:1px solid var(--line)"><span class="muted">${k}</span><span>${v}</span></div>`).join('')}
        </div>
      </div>`,
    })
  },

  'issues/sub-issues': () => appShell({
    area: 'issues', title: 'Issues', sub: 'KES-390 · Sub-issues (5/8)',
    actions: `<div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}Add sub-issue</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      <div class="card" style="padding:12px 14px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
          <div><span class="mono muted">KES-390</span> <strong style="font-size:13.5px;margin-left:6px">Multi-region read replica cutover</strong></div>
          <span class="mono" style="color:#6ee7b7">62% · 5 of 8 done</span>
        </div>
        <div style="height:6px;border-radius:999px;background:rgba(255,255,255,0.07);overflow:hidden"><div style="width:62%;height:100%;background:#34d399"></div></div>
      </div>
      <div class="card" style="overflow:hidden">
        ${denseTable({
          headers: ['ID', 'Sub-issue', 'State', 'Est', 'Owner'],
          rows: [
            ['KES-391', 'Provision eu-west-1 Postgres 16 replica', ['Done', 'green'], '3p', 'SP'],
            ['KES-392', 'Add PgBouncer read/write pool routing', ['Done', 'green'], '5p', 'DP'],
            ['KES-393', 'Instrument replication lag Prometheus gauge', ['Done', 'green'], '2p', 'SP'],
            ['KES-394', 'Verify read-after-write session stickiness', ['Done', 'green'], '3p', 'PN'],
            ['KES-395', 'Add automatic failover to primary on lag > 2s', ['Done', 'green'], '5p', 'DP'],
            ['KES-396', 'Cap statement timeout on analytical queries', ['In Progress', 'accent'], '3p', 'SP'],
            ['KES-397', 'Run 25% shadow traffic benchmark in staging', ['In Review', 'violet'], '2p', 'AL'],
            ['KES-398', 'Update incident runbook RB-014 for replica drain', ['Todo', 'neutral'], '1p', 'ER'],
          ].map(([id, t, st, est, ini]) => ({ cells: [`<span class="mono muted">${id}</span>`, t, pill(st[0], st[1]), `<span class="mono dim">${est}</span>`, avatar(ini, '#253555', '#dbeafe', 18)] })),
        })}
      </div>
    </div>`,
  }),

  'issues/cycle': () => appShell({
    area: 'issues', title: 'Issues', sub: 'Cycle 24 · Dec 9 – Dec 22',
    actions: `<div class="btn btn-sm">Previous cycle</div><div class="btn btn-sm btn-primary">Add issues</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${kpiStrip([['Scope', '44 pts', '+4 added', 'var(--tx)'], ['Completed', '32 pts', '73% done', '#6ee7b7'], ['In Review', '7 pts', '3 issues', '#c4b5fd'], ['Days Left', '4 days', 'Ends Dec 22', '#fcd34d']])}
      <div class="card" style="padding:12px 14px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
          <strong>Cycle 24 burndown &amp; velocity</strong>
          <div style="display:flex;gap:12px;font-size:10.5px"><span style="color:#6E9BFF">— Scope</span><span style="color:#34d399">— Completed</span><span class="dim">-- Ideal</span></div>
        </div>
        ${lineChartSvg([
          { values: [40, 40, 41, 42, 42, 44, 44, 44], color: '#6E9BFF', fill: true },
          { values: [0, 5, 11, 16, 21, 25, 29, 32], color: '#34d399', fill: true },
          { values: [0, 6, 12, 19, 25, 31, 38, 44], color: '#686e7c', dashed: true },
        ], ['D1', 'D3', 'D5', 'D7', 'D9', 'D11', 'D13', 'D14'], 650, 148)}
      </div>
      <div class="card" style="padding:10px 13px;display:flex;justify-content:space-between;align-items:center">
        <span><strong>Cycle risk:</strong> 2 urgent issues (KES-419, KES-421) tied to v2.18.4 release gate</span>${pill('Track blockers', 'amber')}
      </div>
    </div>`,
  }),

  'issues/roadmap': () => appShell({
    area: 'issues', title: 'Issues', sub: 'Q4–Q1 Release Roadmap',
    actions: `<div class="btn btn-sm">Quarter</div><div class="btn btn-sm btn-primary">New initiative</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:10px">
      <div style="display:grid;grid-template-columns:190px repeat(4,1fr);font-size:10.5px;color:var(--tx3);padding:0 8px">
        <span>INITIATIVE</span><span class="mono">NOV</span><span class="mono">DEC (TODAY)</span><span class="mono">JAN</span><span class="mono">FEB</span>
      </div>
      <div class="card" style="overflow:hidden">
        ${[
          ['Ed25519 Webhook Signing', 'KES-418 · Security', 12, 44, 88, '#6E9BFF', 'On track'],
          ['Zero-Downtime Migrations', 'RFC-042 · Core DB', 24, 52, 62, '#a78bfa', 'In review'],
          ['Edge Canary Gate v2', 'DEP-892 · Releases', 4, 48, 92, '#34d399', 'Rollout'],
          ['SOC 2 Audit Log Export', 'KES-408 · Compliance', 38, 45, 35, '#fbbf24', 'At risk'],
          ['Multi-Region EU Residency', 'KES-390 · Infra', 50, 46, 20, '#38bdf8', 'Planned'],
        ].map(([name, meta, left, width, pct, c, st], i) => `
          <div style="display:grid;grid-template-columns:190px 1fr;align-items:center;padding:12px 12px;border-bottom:${i < 4 ? '1px solid var(--line)' : 'none'}">
            <div><div style="font-weight:600;font-size:11.5px">${name}</div><div class="mono dim" style="font-size:10px">${meta}</div></div>
            <div style="position:relative;height:24px;background:rgba(255,255,255,0.02);border-radius:5px">
              <div style="position:absolute;left:36%;top:-12px;bottom:-12px;width:1px;background:rgba(248,113,113,0.45)"></div>
              <div style="position:absolute;left:${left}%;width:${width}%;top:3px;height:18px;border-radius:4px;background:${c}28;border:1px solid ${c}80;overflow:hidden;display:flex;align-items:center;padding:0 7px;justify-content:space-between">
                <div style="position:absolute;left:0;top:0;bottom:0;width:${pct}%;background:${c}38"></div>
                <span style="position:relative;font-size:10px;font-weight:600">${st}</span>
                <span class="mono" style="position:relative;font-size:9.5px">${pct}%</span>
              </div>
            </div>
          </div>
        `).join('')}
      </div>
    </div>`,
  }),

  'issues/triage': () => appShell({
    area: 'issues', title: 'Issues', sub: 'Triage · 6 incoming',
    actions: `<div class="btn btn-sm">Auto-route rules</div>`,
    body: `<div style="display:grid;grid-template-columns:285px 1fr;height:100%">
      <div style="border-right:1px solid var(--line)">
        ${[
          ['KES-426', 'SSO refresh returns 502 on expired IdP cert', 'Customer · Meridian', true],
          ['KES-425', 'Cap Postgres statement timeout on reporting', 'Internal · SRE', false],
          ['KES-424', 'Enforce TLS 1.3 on webhook relay nodes', 'Security · Audit', false],
          ['KES-423', 'Canary metric tooltip flickers on narrow screens', 'UI · Console', false],
          ['KES-422', 'Surface canary soak timer in kestrel-cli', 'DX · CLI', false],
        ].map(([id, t, src, sel]) => `
          <div style="padding:10px 12px;border-bottom:1px solid var(--line);background:${sel ? 'rgba(110,155,255,0.09)' : 'transparent'}">
            <div style="display:flex;justify-content:space-between;margin-bottom:3px"><span class="mono muted">${id}</span><span class="dim" style="font-size:10px">${src}</span></div>
            <div style="font-weight:${sel ? 600 : 400};font-size:11.5px">${t}</div>
          </div>
        `).join('')}
      </div>
      <div class="pad" style="display:flex;flex-direction:column;gap:11px">
        <div style="display:flex;gap:7px">
          <div class="btn btn-sm btn-primary">${icon('check', 12, '#090d16')}Accept</div>
          <div class="btn btn-sm">Mark duplicate</div><div class="btn btn-sm">Decline</div>
        </div>
        <div><div class="mono muted">KES-426 · Reported via TKT-9041</div><div style="font-size:15px;font-weight:600;margin-top:3px">SSO refresh returns 502 on expired IdP cert</div></div>
        <div class="muted" style="line-height:1.5">When an enterprise IdP rotates its signing cert without updating metadata, token refresh throws an unhandled 502 instead of falling back to cached JWKS.</div>
        <div class="code-box">POST /auth/sso/refresh -> 502 Bad Gateway (842ms)<br/>x-kestrel-trace: tr_9f4c2a1e · tenant=meridian-labs</div>
      </div>
    </div>`,
  }),

  'issues/create': () => appShell({
    area: 'issues', title: 'Issues', sub: 'New issue', actions: `<div class="btn btn-sm">Templates</div>`,
    body: `<div class="pad" style="opacity:0.2"><table class="tbl"><tbody><tr><td>KES-419</td><td>Webhook retry backoff spikes</td></tr></tbody></table></div>
    <div class="modal-scrim">
      <div class="card" style="width:540px;background:#151821;border-color:var(--line-strong);box-shadow:0 24px 64px rgba(0,0,0,0.7);overflow:hidden">
        <div style="padding:11px 15px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:center">
          <div style="display:flex;align-items:center;gap:7px">${pill('Acme Core', 'neutral')}<span class="dim">›</span><strong>New issue</strong></div>
          <span class="dim">${icon('x', 13)}</span>
        </div>
        <div style="padding:14px 15px;display:flex;flex-direction:column;gap:10px">
          <div style="font-size:14.5px;font-weight:600">Cap Postgres statement timeout on reporting queries</div>
          <div style="min-height:84px;padding:9px 11px;border-radius:6px;background:var(--bg-input);border:1px solid var(--line);color:var(--tx2);font-size:11.5px;line-height:1.5">
            Set <span class="mono" style="color:#dbe7ff">statement_timeout = 8000ms</span> on read-only reporting roles to prevent long analytical scans from exhausting PgBouncer slots during peak deploys.
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${pill('In Progress', 'accent')}${pill('Urgent', 'red')}${pill('Cycle 24', 'neutral')}${pill('infra', 'amber')}${pill('Assignee: Samir Patel', 'neutral')}
          </div>
        </div>
        <div style="padding:10px 15px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;background:rgba(255,255,255,0.015)">
          <span class="dim" style="font-size:11px">Linked to INC-104 postmortem</span>
          <div style="display:flex;gap:7px"><div class="btn btn-sm">Cancel</div><div class="btn btn-sm btn-primary">Create KES-425</div></div>
        </div>
      </div>
    </div>`,
  }),

  'issues/labels': () => appShell({
    area: 'issues', title: 'Issues', sub: 'Labels taxonomy',
    actions: `<div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}New label</div>`,
    body: denseTable({
      toolbar: `<span class="muted">12 workspace labels used across Cycle 24</span><span class="mono dim">Sorted by usage</span>`,
      headers: ['Label', 'Description', 'Open issues', 'SLA rule'],
      rows: [
        ['#f87171', 'regression', 'Behavior broken relative to approved baseline run', '14', 'Blocks release'],
        ['#fbbf24', 'security', 'Authentication, signing keys, RBAC &amp; audit items', '9', 'P1 within 24h'],
        ['#6E9BFF', 'edge', 'Global edge workers, cache &amp; webhook routing', '18', 'Canary gated'],
        ['#a78bfa', 'migrations', 'Schema changes requiring zero-downtime RFC review', '6', 'RFC required'],
        ['#34d399', 'compliance', 'SOC 2, retention, and enterprise export features', '7', 'Quarterly'],
        ['#38bdf8', 'customer-p1', 'Escalated enterprise customer issues with ARR impact', '11', 'Response &lt; 15m'],
      ].map(([c, n, d, cnt, sla]) => ({
        cells: [`<span style="display:inline-flex;align-items:center;gap:7px;font-weight:500">${dot(c)}${n}</span>`, `<span class="muted">${d}</span>`, `<span class="mono">${cnt}</span>`, pill(sla, 'neutral')],
      })),
    }),
  }),

  'issues/templates': () => appShell({
    area: 'issues', title: 'Issues', sub: 'Issue templates',
    actions: `<div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}New template</div>`,
    body: `<div style="display:grid;grid-template-columns:245px 1fr;height:100%">
      <div style="border-right:1px solid var(--line)">
        ${[
          ['Incident Follow-up', 'Links INC-### + SLA action', true],
          ['Release Blocker', 'Halts prod promotion gate', false],
          ['Security Advisory', 'Auto-assigns Security team', false],
          ['Customer Escalation', 'Attaches ARR &amp; ticket ID', false],
        ].map(([t, d, sel]) => `<div style="padding:10px 12px;border-bottom:1px solid var(--line);background:${sel ? 'rgba(110,155,255,0.09)' : 'transparent'}"><div style="font-weight:600">${t}</div><div class="dim" style="font-size:10.5px;margin-top:2px">${d}</div></div>`).join('')}
      </div>
      <div class="pad" style="display:flex;flex-direction:column;gap:10px">
        <div style="display:flex;justify-content:space-between;align-items:center"><strong style="font-size:13.5px">Incident Follow-up Template</strong>${pill('Default: High · infra', 'amber')}</div>
        <div class="code-box" style="flex:1">## Root Cause Summary<br/>Link to INC-### and affected service region.<br/><br/>## Guardrail / Verification<br/>- [ ] Add automated regression check<br/>- [ ] Verify rollback path in staging<br/>- [ ] Update runbook RB-###</div>
      </div>
    </div>`,
  }),

  'issues/linked-prs': () => appShell({
    area: 'issues', title: 'Issues', sub: 'Linked pull requests',
    actions: `<div class="btn btn-sm">Sync GitHub</div>`,
    body: denseTable({
      toolbar: `<div style="display:flex;gap:6px">${pill('Open (6)', 'accent')}${pill('Checks passing (4)', 'green')}${pill('Needs review (2)', 'amber')}</div><span class="mono muted">acme/core-api</span>`,
      headers: ['PR', 'Branch / SHA', 'Issue', 'CI Checks', 'Review'],
      rows: [
        ['#1402 Rotate webhook signing keys', 'feat/ed25519 · 9f4c2a1', 'KES-418', ['14/14 passed', 'green'], ['Approved (2)', 'green']],
        ['#1401 Cap statement timeout on replicas', 'fix/pg-timeout · 4e7a1c0', 'KES-421', ['Running (9/14)', 'accent'], ['In review', 'amber']],
        ['#1399 Fix EU edge retry jitter reset', 'fix/retry-cap · c81b0f3', 'KES-419', ['1 failed', 'red'], ['Changes req', 'red']],
        ['#1396 Dual-write shadow column CLI check', 'feat/rfc-042 · 7b1d4e2', 'KES-417', ['14/14 passed', 'green'], ['Approved (1)', 'green']],
        ['#1394 Preserve UTC offset in audit CSV', 'fix/audit-tz · 3a9c8f1', 'KES-408', ['14/14 passed', 'green'], ['Approved (2)', 'green']],
      ].map(([pr, br, iss, ci, rev]) => ({
        cells: [`<strong>${pr}</strong>`, `<span class="mono muted">${br}</span>`, pill(iss, 'accent'), pill(ci[0], ci[1]), pill(rev[0], rev[1])],
      })),
    }),
  }),

  'issues/blockers': () => appShell({
    area: 'issues', title: 'Issues', sub: 'Release blockers · v2.18.4',
    actions: `<div class="btn btn-sm btn-danger-soft">Gate: Blocked (2)</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${kpiStrip([['Blocking Issues', '2', 'Halting v2.18.4', '#fca5a5'], ['Impacted PRs', '3', 'Queued for rc.10', '#fcd34d'], ['Target Window', '20:00 UTC', 'Tonight', '#9ec0ff']])}
      <div class="card" style="overflow:hidden">
        ${denseTable({
          headers: ['Blocker', 'Blocks', 'Severity', 'Owner', 'ETA'],
          rows: [
            { cells: ['<span class="mono" style="color:#fca5a5">KES-419</span> Webhook retry backoff on EU edge', pill('DEP-892 · prod', 'red'), pill('P0 Blocker', 'red'), avatar('DP', '#2d3f63', '#dbeafe', 18), '<span class="mono">45m</span>'] },
            { cells: ['<span class="mono" style="color:#fca5a5">KES-421</span> Cap Postgres statement timeout', pill('INC-104 · SEV-1', 'red'), pill('P0 Blocker', 'red'), avatar('SP', '#3d2c1f', '#fde68a', 18), '<span class="mono">1h 15m</span>'] },
            { cells: ['<span class="mono" style="color:#fcd34d">KES-418</span> Ed25519 dual-verify fallback', pill('v2.18.4-rc.10', 'amber'), pill('P1 Gate', 'amber'), avatar('PN', '#1f3d38', '#d1fae5', 18), '<span class="mono">Ready</span>'] },
          ],
        })}
      </div>
    </div>`,
  }),

  'issues/search': () => appShell({
    area: 'issues', title: 'Issues', sub: 'Search results',
    actions: `<span class="kbd">⌘K</span>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:10px">
      <div class="input input-focus" style="height:34px">
        <span style="display:flex;align-items:center;gap:8px">${icon('search', 14, '#6E9BFF')}<span class="mono">KES-418 webhook signing status:open</span></span>
        <span class="mono muted">4 matches · 18ms</span>
      </div>
      <div style="display:flex;gap:6px">${pill('Status: Open', 'accent')}${pill('Label: security', 'amber')}${pill('Cycle: 24', 'neutral')}</div>
      <div class="card" style="overflow:hidden">
        ${[
          ['KES-418', 'Rotate webhook signing keys to Ed25519', 'Replace legacy HMAC-SHA256 webhook signatures with asymmetric Ed25519 keys...', 'In Review', 'violet'],
          ['KES-414', 'Deprecate legacy SHA-256 webhook header', 'Schedule removal of X-Kestrel-Signature-SHA256 after 14-day dual window...', 'Todo', 'neutral'],
          ['KES-419', 'Webhook retry backoff spikes on EU edge', 'Burst retries observed on signed webhook deliveries in eu-west-1...', 'In Progress', 'accent'],
          ['KES-424', 'Enforce TLS 1.3 on webhook relay nodes', 'Drop TLS 1.2 ciphers across outbound signing delivery workers...', 'Triage', 'amber'],
        ].map(([id, t, snip, st, tone], i) => `
          <div style="padding:10px 13px;border-bottom:${i < 3 ? '1px solid var(--line)' : 'none'};background:${i === 0 ? 'rgba(110,155,255,0.08)' : 'transparent'}">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px">
              <div><span class="mono" style="color:#9ec0ff">${id}</span> <strong style="margin-left:6px">${t}</strong></div>${pill(st, tone)}
            </div>
            <div class="muted" style="font-size:11px">${snip}</div>
          </div>
        `).join('')}
      </div>
    </div>`,
  }),

  'issues/archive': () => appShell({
    area: 'issues', title: 'Issues', sub: 'Archive · 214 completed',
    actions: `<div class="btn btn-sm">Export CSV</div>`,
    body: denseTable({
      toolbar: `<div style="display:flex;gap:6px">${pill('Done (188)', 'green')}${pill('Superseded (19)', 'neutral')}${pill('Won\'t fix (7)', 'neutral')}</div><span class="mono dim">Cycles 19–23</span>`,
      headers: ['ID', 'Issue', 'Resolution', 'Cycle', 'Archived'],
      rows: [
        ['KES-404', '90-day uptime strip telemetry export', ['Done', 'green'], 'C23', 'Dec 12'],
        ['KES-402', 'Okta SAML group sync retry cap', ['Done', 'green'], 'C23', 'Dec 11'],
        ['KES-399', 'Legacy XML status feed deprecation', ['Superseded', 'neutral'], 'C23', 'Dec 09'],
        ['KES-395', 'Auto-failover on replica lag > 2s', ['Done', 'green'], 'C22', 'Dec 06'],
        ['KES-388', 'Add Ed25519 JWKS rotation endpoint', ['Done', 'green'], 'C22', 'Dec 04'],
        ['KES-381', 'Per-region cache hit-rate breakdown', ['Done', 'green'], 'C21', 'Nov 29'],
      ].map(([id, t, res, c, dt]) => ({ cells: [`<span class="mono dim">${id}</span>`, `<span class="muted">${t}</span>`, pill(res[0], res[1]), `<span class="mono dim">${c}</span>`, `<span class="mono dim">${dt}</span>`] })),
    }),
  }),

  // ---- RELEASES (14) ----
  'releases/deployments': () => appShell({
    area: 'releases', title: 'Releases', sub: 'Deployments',
    actions: `<div class="btn btn-sm">Environments</div><div class="btn btn-sm btn-primary">${icon('releases', 12, '#090d16')}Promote release</div>`,
    body: denseTable({
      toolbar: `<div style="display:flex;gap:6px">${pill('All (24)', 'accent')}${pill('Production', 'green')}${pill('Staging', 'amber')}${pill('Preview', 'neutral')}</div><span class="mono muted">Auto-canary enabled</span>`,
      headers: ['Release', 'Commit', 'Environment', 'Status', 'Duration', 'Author'],
      rows: [
        { sel: true, cells: ['<strong class="mono">v2.18.4-rc.9</strong>', '<span class="mono muted">9f4c2a1</span>', pill('prod-us-east-1', 'amber'), pill('Canary Halted', 'red'), '<span class="mono">42.8s</span>', avatar('DP', '#2d3f63', '#dbeafe', 18)] },
        { cells: ['<strong class="mono">v2.18.3</strong>', '<span class="mono muted">3a9c8f1</span>', pill('Production', 'green'), pill('Current Stable', 'green'), '<span class="mono">39.4s</span>', avatar('PN', '#1f3d38', '#d1fae5', 18)] },
        { cells: ['<strong class="mono">v2.18.4-rc.8</strong>', '<span class="mono muted">7b1d4e2</span>', pill('Staging', 'accent'), pill('Verified', 'green'), '<span class="mono">41.1s</span>', avatar('SP', '#3d2c1f', '#fde68a', 18)] },
        { cells: ['<span class="mono">pr-1402</span>', '<span class="mono muted">2f6e0a9</span>', pill('Preview', 'neutral'), pill('Ready', 'green'), '<span class="mono">31.6s</span>', avatar('PN', '#1f3d38', '#d1fae5', 18)] },
        { cells: ['<span class="mono">pr-1401</span>', '<span class="mono muted">4e7a1c0</span>', pill('Preview', 'neutral'), pill('Building', 'accent'), '<span class="mono">24.0s</span>', avatar('SP', '#3d2c1f', '#fde68a', 18)] },
        { cells: ['<span class="mono">v2.18.2</span>', '<span class="mono muted">8c3b1e0</span>', pill('Production', 'neutral'), pill('Superseded', 'neutral'), '<span class="mono">38.9s</span>', avatar('AL', '#253555', '#dbeafe', 18)] },
      ],
    }),
  }),

  // CHANGED PASS 2: releases/detail (Visual + Brand: new deployment diff header token #8B7CFF vs baseline #6E9BFF)
  'releases/detail': (variant) => {
    const newToken = variant === 'candidate'
    const tokBg = newToken ? 'rgba(139,124,255,0.14)' : 'rgba(110,155,255,0.12)'
    const tokBorder = newToken ? 'rgba(139,124,255,0.42)' : 'rgba(110,155,255,0.34)'
    const tokText = newToken ? '#c4b5fd' : '#9ec0ff'
    const tokAccent = newToken ? '#8B7CFF' : '#6E9BFF'
    return appShell({
      area: 'releases', title: 'Releases', sub: 'v2.18.4-rc.9 · 9f4c2a1',
      actions: `<div class="btn btn-sm">Build logs</div><div class="btn btn-sm btn-danger-soft">${icon('rotate', 12, '#fca5a5')}Rollback</div>`,
      body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
        <div style="padding:11px 14px;border-radius:8px;background:${tokBg};border:1px solid ${tokBorder};display:flex;justify-content:space-between;align-items:center">
          <div style="display:flex;align-items:center;gap:10px">
            <span style="width:9px;height:9px;border-radius:999px;background:${tokAccent}"></span>
            <div>
              <div style="font-weight:600;color:${tokText};font-size:12.5px">Deployment Diff · v2.18.3 → v2.18.4-rc.9</div>
              <div class="mono muted" style="font-size:10.5px;margin-top:2px">9 files changed · +148 / -42 lines · commit 9f4c2a1</div>
            </div>
          </div>
          <span class="mono" style="padding:3px 8px;border-radius:6px;background:${tokAccent};color:#090d16;font-weight:600;font-size:10.5px">${newToken ? 'Diff Token v2' : 'Diff Ready'}</span>
        </div>
        ${kpiStrip([['Build Time', '42.8s', 'Cache hit 94%', 'var(--tx)'], ['Canary Split', '25%', 'prod-us-east-1', '#fcd34d'], ['P99 Latency', '118ms', '+6ms vs base', '#6ee7b7'], ['Error Rate', '0.09%', 'Within budget', '#6ee7b7']])}
        <div class="card" style="overflow:hidden">
          ${denseTable({
            toolbar: `<strong>Regional rollout health</strong><span class="mono muted">3 active edge regions</span>`,
            headers: ['Region', 'Workers', 'P99', '5xx', 'State'],
            rows: [
              { cells: ['<span class="mono">prod-us-east-1</span>', '14 / 14', '<span class="mono">118ms</span>', '<span class="mono" style="color:#6ee7b7">0.09%</span>', pill('Canary 25%', 'amber')] },
              { cells: ['<span class="mono">prod-eu-west-1</span>', '10 / 10', '<span class="mono">104ms</span>', '<span class="mono" style="color:#6ee7b7">0.04%</span>', pill('Stable v2.18.3', 'green')] },
              { cells: ['<span class="mono">prod-ap-south-1</span>', '6 / 6', '<span class="mono">132ms</span>', '<span class="mono" style="color:#6ee7b7">0.05%</span>', pill('Stable v2.18.3', 'green')] },
            ],
          })}
        </div>
      </div>`,
    })
  },

  'releases/build-logs': () => appShell({
    area: 'releases', title: 'Releases', sub: 'Build logs · v2.18.4-rc.9',
    actions: `<div class="btn btn-sm">Download raw</div>${pill('Passed · 42.8s', 'green')}`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:9px;height:100%">
      <div style="display:flex;gap:7px">${pill('✓ Install (6.2s)', 'green')}${pill('✓ Typecheck (9.1s)', 'green')}${pill('✓ Bundle Edge (14.4s)', 'green')}${pill('✓ Smoke Checks (13.1s)', 'green')}</div>
      <div class="code-box" style="flex:1;font-size:10.5px;line-height:1.68">
        <div><span class="dim">18:21:04.112</span> <span style="color:#9ec0ff">[build]</span> Cloning acme/core-api@9f4c2a1 (shallow depth=1)</div>
        <div><span class="dim">18:21:06.840</span> <span style="color:#9ec0ff">[cache]</span> Restored pnpm store cache (94.2% hit · 412 MB)</div>
        <div><span class="dim">18:21:14.205</span> <span style="color:#c4b5fd">[tsc]</span>   Typecheck passed across 184 files (0 errors)</div>
        <div><span class="dim">18:21:24.918</span> <span style="color:#9ec0ff">[edge]</span>  Bundled 14 edge workers (gzip 182.4 kB)</div>
        <div><span class="dim">18:21:31.402</span> <span style="color:#fcd34d">[warn]</span>  Legacy RSA webhook verification header deprecated in KES-418</div>
        <div><span class="dim">18:21:38.774</span> <span style="color:#6ee7b7">[smoke]</span> GET /v1/healthz 200 OK (19ms · iad-09)</div>
        <div><span class="dim">18:21:41.109</span> <span style="color:#6ee7b7">[smoke]</span> Ed25519 signature verification suite passed (38/38)</div>
        <div><span class="dim">18:21:46.912</span> <span style="color:#6ee7b7">[done]</span>  Artifact sha256:9f4c2a1e8d3b ready for canary promotion (42.8s)</div>
      </div>
    </div>`,
  }),

  'releases/environments': () => appShell({
    area: 'releases', title: 'Releases', sub: 'Environments',
    actions: `<div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}Add target</div>`,
    body: `<div class="pad" style="display:grid;grid-template-columns:repeat(3,1fr);gap:11px;height:100%">
      ${[
        ['Production', 'v2.18.3 · 3a9c8f1', 'green', 'Canary halted at rc.9', [['Regions', 'us-east-1, eu-west-1'], ['Approvals', '2 Admins required'], ['Auto-rollback', '5xx > 1.0%'], ['Last deploy', '2h ago']], 'Promote rc.10'],
        ['Staging', 'v2.18.4-rc.9 · 9f4c2a1', 'amber', 'Soak checks active', [['Regions', 'us-east-1'], ['Approvals', '1 Engineer'], ['Auto-rollback', '5xx > 2.0%'], ['Last deploy', '18m ago']], 'Inspect logs'],
        ['Preview', '11 active PR builds', 'accent', 'Auto-created on PR', [['Branch', 'pr/* wildcard'], ['Approvals', 'None'], ['TTL cleanup', '7 days idle'], ['Latest', 'pr-1402 (4m ago)']], 'Browse previews'],
      ].map(([name, rel, tone, sub, meta, cta]) => `
        <div class="card" style="padding:14px;display:flex;flex-direction:column;gap:11px">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px"><strong style="font-size:13.5px">${name}</strong>${pill(tone === 'green' ? 'Live' : tone === 'amber' ? 'Canary' : 'Active', tone)}</div>
            <div class="mono" style="color:#9ec0ff">${rel}</div>
            <div class="dim" style="font-size:11px;margin-top:2px">${sub}</div>
          </div>
          <div style="display:flex;flex-direction:column;gap:7px;border-top:1px solid var(--line);padding-top:10px;font-size:11px">
            ${meta.map(([k, v]) => `<div style="display:flex;justify-content:space-between"><span class="muted">${k}</span><span class="mono">${v}</span></div>`).join('')}
          </div>
          <div class="btn" style="margin-top:auto">${cta}</div>
        </div>
      `).join('')}
    </div>`,
  }),

  'releases/diff': () => appShell({
    area: 'releases', title: 'Releases', sub: 'Diff · v2.18.3..v2.18.4-rc.9',
    actions: `${pill('+148 / -42', 'green')}<div class="btn btn-sm">Unified</div>`,
    body: `<div style="display:grid;grid-template-columns:205px 1fr;height:100%">
      <div style="border-right:1px solid var(--line);padding:10px">
        <div class="dim" style="font-size:10px;font-weight:600;margin-bottom:7px">CHANGED FILES (9)</div>
        ${[
          ['src/webhooks/sign.ts', '+64 -18', true],
          ['src/webhooks/verify.ts', '+31 -12', false],
          ['src/db/pool.ts', '+19 -4', false],
          ['infra/canary.tf', '+14 -2', false],
          ['tests/sign.test.ts', '+20 -6', false],
        ].map(([f, stat, sel]) => `<div style="padding:6px 8px;border-radius:6px;margin-bottom:3px;background:${sel ? 'rgba(110,155,255,0.1)' : 'transparent'}"><div class="mono" style="font-size:10.5px">${f}</div><div class="mono dim" style="font-size:9.5px">${stat}</div></div>`).join('')}
      </div>
      <div class="pad">
        <div class="code-box" style="font-size:10.5px;line-height:1.65">
          <div class="dim">@@ -41,9 +41,13 @@ export function signWebhookPayload(body: Buffer, key: Key) {</div>
          <span class="diff-del">-  const sig = createHmac('sha256', key.legacySecret).update(body).digest('hex')</span>
          <span class="diff-del">-  return { 'X-Kestrel-Signature': \`sha256=\${sig}\` }</span>
          <span class="diff-add">+  const ed = sign(null, body, key.ed25519Private).toString('base64url')</span>
          <span class="diff-add">+  const headers: Record&lt;string, string&gt; = {</span>
          <span class="diff-add">+    'X-Kestrel-Signature-Ed25519': \`v1=\${ed}\`,</span>
          <span class="diff-add">+    'X-Kestrel-Key-Id': key.id,</span>
          <span class="diff-add">+  }</span>
          <span class="diff-add">+  if (key.dualWindowActive) headers['X-Kestrel-Signature'] = legacyHmac(body, key)</span>
          <span class="diff-add">+  return headers</span>
          <div>}</div>
        </div>
      </div>
    </div>`,
  }),

  // FAILURE 0: releases/rollback (Visual: candidate long tag shifts confirmation input & red Confirm rollback CTA 168px right, clipped at modal edge)
  'releases/rollback': (variant) => {
    const overflow = variant === 'candidate'
    const backdrop = `<div class="pad" style="display:flex;flex-direction:column;gap:11px;opacity:0.35">
      ${kpiStrip([['Active Tag', 'v2.18.4-rc.9', 'prod-us-east-1', '#fca5a5'], ['5xx Rate', '2.84%', 'Threshold 1.0%', '#fca5a5'], ['Fallback', 'v2.18.3', '3a9c8f1 stable', '#6ee7b7']])}
      <div class="card" style="padding:12px">
        <div class="mono muted">Commit 9f4c2a1 · 14 edge workers in prod-us-east-1 · Auto-halt triggered 18:24 UTC</div>
      </div>
    </div>`
    const footer = overflow ? `
      <div style="padding:12px 16px;border-top:1px solid var(--line);background:#101219;display:flex;align-items:center;gap:10px;white-space:nowrap;overflow:hidden">
        <span class="mono" style="width:214px;font-size:10.5px;padding:6px 8px;border-radius:5px;background:rgba(248,113,113,0.14);border:1px solid rgba(248,113,113,0.34);color:#fca5a5;flex-shrink:0;text-align:center">v2.18.4-rc.9 · prod-us-east-1</span>
        <div style="display:flex;flex-direction:column;gap:6px;width:404px;flex-shrink:0">
          <div class="input" style="width:404px;height:28px;justify-content:flex-start;overflow:hidden"><span class="mono" style="color:var(--tx)">v2.18.4-rc.9 · prod-us-east-1</span></div>
          <div class="btn btn-danger" style="width:404px;height:28px;justify-content:flex-start;padding:0 12px;overflow:hidden">${icon('alert', 12, '#fff')}<span>Confirm rollback to v2.18.3</span></div>
        </div>
      </div>
    ` : `
      <div style="padding:12px 16px;border-top:1px solid var(--line);background:#101219;display:flex;align-items:center;justify-content:space-between;gap:10px">
        <div class="input" style="width:205px;height:30px"><span class="mono">v2.18.3</span><span class="dim" style="font-size:10px">confirmed</span></div>
        <div style="display:flex;align-items:center;gap:8px">
          <div class="btn" style="height:30px">Cancel</div>
          <div class="btn btn-danger" style="height:30px;padding:0 13px">Confirm rollback</div>
        </div>
      </div>
    `
    return appShell({
      area: 'releases', title: 'Releases', sub: 'v2.18.4-rc.9 · Production rollback',
      actions: `${pill('Canary Halted', 'red')}`,
      body: `<div style="height:100%;position:relative">
        ${backdrop}
        <div class="modal-scrim">
          <div class="card" style="width:476px;background:#161922;border-color:rgba(248,113,113,0.38);box-shadow:0 26px 68px rgba(0,0,0,0.75);overflow:hidden">
            <div style="padding:14px 16px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between">
              <div style="display:flex;align-items:center;gap:9px">
                <span style="width:28px;height:28px;border-radius:7px;background:rgba(248,113,113,0.16);border:1px solid rgba(248,113,113,0.35);display:inline-flex;align-items:center;justify-content:center">${icon('alert', 15, '#f87171')}</span>
                <div>
                  <div style="font-size:14px;font-weight:600">Confirm production rollback</div>
                  <div class="mono muted" style="font-size:10.5px">Restore v2.18.3 (3a9c8f1) across prod-us-east-1</div>
                </div>
              </div>
              <span class="dim">${icon('x', 14)}</span>
            </div>
            <div style="padding:14px 16px;display:flex;flex-direction:column;gap:10px;font-size:11.5px">
              <div class="muted" style="line-height:1.48">Traffic will drain from <strong style="color:var(--tx)">v2.18.4-rc.9</strong> back to stable <strong style="color:var(--tx)">v2.18.3</strong> across 14 edge workers in ~18 seconds. Active webhook deliveries will resume under dual verification.</div>
              <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:9px 10px;border-radius:7px;background:var(--bg-input);border:1px solid var(--line)">
                <div><div class="dim" style="font-size:10px">TARGET</div><div class="mono" style="color:#6ee7b7">v2.18.3</div></div>
                <div><div class="dim" style="font-size:10px">DRAIN ETA</div><div class="mono">~18 sec</div></div>
                <div><div class="dim" style="font-size:10px">AFFECTED</div><div class="mono">14 workers</div></div>
              </div>
              <div class="dim" style="font-size:11px">Type target tag below and click <strong style="color:#fca5a5">Confirm rollback</strong> to execute immediately.</div>
            </div>
            ${footer}
          </div>
        </div>
      </div>`,
    })
  },

  'releases/feature-flags': () => appShell({
    area: 'releases', title: 'Releases', sub: 'Feature flags',
    actions: `<div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}New flag</div>`,
    body: denseTable({
      toolbar: `<div style="display:flex;gap:6px">${pill('All (14)', 'accent')}${pill('Production ON (8)', 'green')}${pill('Kill switches (2)', 'red')}</div><span class="mono dim">SDK sync: 1.2s</span>`,
      headers: ['Flag key', 'Rollout', 'Prod', 'Staging', 'Owner'],
      rows: [
        ['ed25519-webhook-signing', 25, true, true, 'PN'],
        ['canary-auto-halt-v2', 100, true, true, 'DP'],
        ['pg-pool-multiplexer', 10, false, true, 'SP'],
        ['rfc-inline-sql-diff', 100, true, true, 'AL'],
        ['status-page-90d-v2', 50, true, true, 'ER'],
      ].map(([k, pct, pr, st, ini]) => ({
        cells: [
          `<span class="mono" style="font-weight:500">${k}</span>`,
          `<div style="display:flex;align-items:center;gap:7px"><div style="width:74px;height:5px;border-radius:999px;background:rgba(255,255,255,0.08);overflow:hidden"><div style="width:${pct}%;height:100%;background:${pct === 100 ? '#34d399' : '#6E9BFF'}"></div></div><span class="mono muted">${pct}%</span></div>`,
          `<span class="toggle ${pr ? 'on' : ''}"></span>`,
          `<span class="toggle ${st ? 'on' : ''}"></span>`,
          avatar(ini, '#253555', '#dbeafe', 18),
        ],
      })),
    }),
  }),

  'releases/canary': () => appShell({
    area: 'releases', title: 'Releases', sub: 'Canary telemetry · v2.18.4-rc.9',
    actions: `<div class="btn btn-sm btn-danger-soft">Halt canary</div><div class="btn btn-sm btn-primary">Promote 100%</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${kpiStrip([['Traffic Split', '25% / 75%', 'Canary vs Stable', '#fcd34d'], ['Canary 5xx', '2.84%', 'Limit 1.0%', '#fca5a5'], ['Stable 5xx', '0.04%', 'v2.18.3', '#6ee7b7'], ['Soak Elapsed', '11m / 15m', 'Halted', 'var(--tx)']])}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div class="card" style="padding:11px 12px">
          <div style="display:flex;justify-content:space-between;margin-bottom:5px"><strong style="font-size:11.5px">P99 Latency (ms)</strong><span class="mono dim">15m window</span></div>
          ${lineChartSvg([{ values: [98, 102, 108, 114, 126, 134, 141], color: '#fbbf24' }, { values: [95, 96, 97, 96, 98, 97, 96], color: '#6E9BFF', dashed: true }], ['18:10', '18:15', '18:20', '18:25'], 305, 132)}
        </div>
        <div class="card" style="padding:11px 12px">
          <div style="display:flex;justify-content:space-between;margin-bottom:5px"><strong style="font-size:11.5px">5xx Error Rate (%)</strong><span class="mono" style="color:#fca5a5">Breached</span></div>
          ${lineChartSvg([{ values: [0.1, 0.2, 0.4, 1.1, 1.9, 2.5, 2.84], color: '#f87171', fill: true }, { values: [0.05, 0.04, 0.05, 0.04, 0.04, 0.04, 0.04], color: '#34d399' }], ['18:10', '18:15', '18:20', '18:25'], 305, 132)}
        </div>
      </div>
    </div>`,
  }),

  'releases/domains': () => appShell({
    area: 'releases', title: 'Releases', sub: 'Edge domains & TLS',
    actions: `<div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}Add domain</div>`,
    body: denseTable({
      toolbar: `<span class="muted">4 verified custom domains · Auto-renew TLS 1.3</span>${pill('All healthy', 'green')}`,
      headers: ['Domain', 'Target', 'TLS Cert', 'HSTS', 'Expires'],
      rows: [
        ['api.acme-core.io', 'prod-edge.kestrel.net', 'TLS 1.3 · Valid', 'Preloaded', '84d'],
        ['app.acme-core.io', 'web-edge.kestrel.net', 'TLS 1.3 · Valid', 'Preloaded', '84d'],
        ['status.acme-core.io', 'status.kestrel.net', 'TLS 1.3 · Valid', 'Enabled', '61d'],
        ['hooks.acme-core.io', 'relay.kestrel.net', 'TLS 1.3 · Valid', 'Enabled', '61d'],
      ].map(([d, t, tls, hs, exp]) => ({
        cells: [`<span class="mono" style="font-weight:500">${d}</span>`, `<span class="mono muted">${t}</span>`, pill(tls, 'green'), pill(hs, 'neutral'), `<span class="mono dim">${exp}</span>`],
      })),
    }),
  }),

  'releases/env-vars': () => appShell({
    area: 'releases', title: 'Releases', sub: 'Environment variables',
    actions: `<div class="btn btn-sm">Import .env</div><div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}Add variable</div>`,
    body: denseTable({
      toolbar: `<div style="display:flex;gap:6px">${pill('Production', 'green')}${pill('Staging', 'amber')}${pill('Encrypted KMS', 'accent')}</div><span class="mono dim">18 keys</span>`,
      headers: ['Key', 'Value', 'Scope', 'Updated'],
      rows: [
        ['DATABASE_POOL_MAX', '500', 'Production', '14m ago'],
        ['WEBHOOK_SIGNING_ALG', 'ed25519-dual', 'Prod · Staging', '1h ago'],
        ['WEBHOOK_ED25519_KEY', '••••••••••••••••••••', 'Production', '2h ago'],
        ['OTEL_EXPORTER_REGION', 'us-east-1', 'All envs', '3d ago'],
        ['REDIS_CLUSTER_TLS', 'required', 'Production', '9d ago'],
      ].map(([k, v, sc, u]) => ({ cells: [`<span class="mono" style="color:#9ec0ff">${k}</span>`, `<span class="mono muted">${v}</span>`, pill(sc, 'neutral'), `<span class="mono dim">${u}</span>`] })),
    }),
  }),

  'releases/preview-comments': () => appShell({
    area: 'releases', title: 'Releases', sub: 'Preview review · pr-1402',
    actions: `${pill('3 open annotations', 'amber')}<div class="btn btn-sm btn-primary">Approve preview</div>`,
    body: `<div style="display:grid;grid-template-columns:1fr 250px;height:100%">
      <div class="pad" style="border-right:1px solid var(--line);display:flex;flex-direction:column;gap:10px">
        <div class="card" style="padding:14px;flex:1;background:#0e1017;position:relative;display:flex;flex-direction:column;gap:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:8px;border-bottom:1px solid var(--line)">
            <span class="mono muted">pr-1402.preview.acme-core.io</span>${pill('900×600', 'neutral')}
          </div>
          <div style="padding:12px;border-radius:7px;background:var(--bg-card);border:1px solid var(--line)">
            <div style="font-weight:600;margin-bottom:4px">Webhook Signing Keys</div>
            <div class="muted" style="font-size:11px">Active key: kst_ed25519_2026_12 · Dual-header window ends Dec 29</div>
          </div>
          <span style="position:absolute;top:58px;right:68px;width:22px;height:22px;border-radius:999px;background:#6E9BFF;color:#090d16;font-weight:700;display:flex;align-items:center;justify-content:center;font-size:11px">1</span>
          <span style="position:absolute;bottom:74px;left:140px;width:22px;height:22px;border-radius:999px;background:#fbbf24;color:#090d16;font-weight:700;display:flex;align-items:center;justify-content:center;font-size:11px">2</span>
        </div>
      </div>
      <div style="padding:12px;display:flex;flex-direction:column;gap:9px">
        <strong style="font-size:12px">Annotations (2)</strong>
        ${[
          ['1', 'PN', 'Priya Nair', 'Confirm key rotation timestamp uses UTC ISO string.', 'KES-418'],
          ['2', 'ER', 'Elena Rostova', 'Add copy button next to public JWKS fingerprint.', 'UI polish'],
        ].map(([n, ini, w, msg, tag]) => `<div class="card" style="padding:9px 10px"><div style="display:flex;justify-content:space-between;margin-bottom:4px"><strong>#${n} ${w}</strong>${pill(tag, 'accent')}</div><div class="muted" style="font-size:11px">${msg}</div></div>`).join('')}
      </div>
    </div>`,
  }),

  'releases/webhooks': () => appShell({
    area: 'releases', title: 'Releases', sub: 'Outbound deploy webhooks',
    actions: `<div class="btn btn-sm">Signing keys</div><div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}Add endpoint</div>`,
    body: denseTable({
      toolbar: `<span class="muted">Recent deliveries · Signed with Ed25519</span>${pill('99.4% delivered', 'green')}`,
      headers: ['Event', 'Endpoint', 'Signature', 'HTTP', 'Latency'],
      rows: [
        ['deployment.canary.halted', 'hooks.acme-core.io/pager', 'Ed25519 v1', ['200 OK', 'green'], '84ms'],
        ['deployment.promoted', 'hooks.acme-core.io/slack', 'Ed25519 v1', ['200 OK', 'green'], '112ms'],
        ['release.rollback.ready', 'meridian.partner.io/kestrel', 'Dual Ed25519', ['502 Retry 2/3', 'red'], '2,410ms'],
        ['build.checks.passed', 'hooks.acme-core.io/metrics', 'Ed25519 v1', ['200 OK', 'green'], '61ms'],
      ].map(([ev, ep, sig, st, lat]) => ({ cells: [`<span class="mono">${ev}</span>`, `<span class="mono muted">${ep}</span>`, pill(sig, 'accent'), pill(st[0], st[1]), `<span class="mono dim">${lat}</span>`] })),
    }),
  }),

  'releases/cache': () => appShell({
    area: 'releases', title: 'Releases', sub: 'Edge & build cache',
    actions: `<div class="btn btn-sm btn-danger-soft">Purge by tag</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${kpiStrip([['Hit Rate', '94.2%', '+1.4% 7d', '#6ee7b7', [90, 91, 92, 93, 94, 94.2]], ['Storage Used', '18.4 GB', 'of 50 GB quota', '#9ec0ff'], ['Purge P95', '420ms', 'Global invalidation', 'var(--tx)']])}
      <div class="card" style="overflow:hidden">
        ${denseTable({
          headers: ['Cache namespace', 'Entries', 'Size', 'Hit ratio', 'Action'],
          rows: [
            ['edge-static-v2.18', '42,810', '6.2 GB', '98.1%', '<span class="btn btn-sm">Purge</span>'],
            ['pnpm-build-store', '1,240', '8.9 GB', '94.2%', '<span class="btn btn-sm">Prune</span>'],
            ['jwks-tenant-keys', '318', '0.1 GB', '99.7%', '<span class="btn btn-sm">Refresh</span>'],
            ['preview-snapshots', '612', '3.2 GB', '81.4%', '<span class="btn btn-sm">Purge</span>'],
          ].map(r => ({ cells: [`<span class="mono">${r[0]}</span>`, `<span class="mono muted">${r[1]}</span>`, `<span class="mono">${r[2]}</span>`, pill(r[3], 'green'), r[4]] })),
        })}
      </div>
    </div>`,
  }),

  'releases/notes': () => appShell({
    area: 'releases', title: 'Releases', sub: 'Release notes · v2.18.4',
    actions: `<div class="btn btn-sm">Sync to Docs</div><div class="btn btn-sm btn-primary">Publish notes</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      <div class="card" style="padding:13px 15px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div><strong style="font-size:14.5px">Kestrel Core v2.18.4</strong> <span class="mono muted" style="margin-left:6px">9f4c2a1 · Dec 15</span></div>
          ${pill('Draft · 3 sections', 'accent')}
        </div>
        <div style="display:flex;flex-direction:column;gap:9px;font-size:11.5px">
          <div><div style="font-weight:600;color:#6ee7b7;margin-bottom:4px">Security</div><div class="muted">• Rotated outbound webhook signing to Ed25519 with 14-day dual-header window (${pill('KES-418', 'accent')})</div></div>
          <div><div style="font-weight:600;color:#9ec0ff;margin-bottom:4px">Reliability</div><div class="muted">• Capped statement timeouts on analytical Postgres replicas to protect pool slots (${pill('KES-421', 'accent')})</div></div>
          <div><div style="font-weight:600;color:#fcd34d;margin-bottom:4px">Fixes</div><div class="muted">• Fixed EU edge retry jitter reset after cold start (${pill('KES-419', 'accent')}) and UTC offset in audit CSV (${pill('KES-408', 'accent')})</div></div>
        </div>
      </div>
    </div>`,
  }),

  // ---- INCIDENTS (12) ----
  // FAILURE 4: incidents/active (Visual: SEV-1 active pill + alert strip & sidebar show 2 active SEV-1; candidate shows empty 0 active SEV-1 incidents)
  'incidents/active': (variant) => {
    const emptyBug = variant === 'candidate'
    const strip = `<div class="alert-strip">
      <span style="display:flex;align-items:center;gap:7px">${dot('#f87171')}<strong>2 active SEV-1</strong><span style="color:#fca5a5">· Primary Postgres pool saturation · SSO token refresh 502s</span></span>
      <span class="mono" style="color:#fecaca">Pager active</span>
    </div>`
    const toolbar = `<div style="display:flex;gap:6px;align-items:center">
      ${pill('All (7)', 'neutral')}
      <span class="pill pill-red" style="background:rgba(248,113,113,0.24);border-color:#f87171;color:#fff;font-weight:600">SEV-1 · Active</span>
      ${pill('SEV-2 (3)', 'neutral')}
      ${pill('SEV-3 (2)', 'neutral')}
    </div>
    <span class="mono" data-testid="sev1-count" style="color:${emptyBug ? '#fca5a5' : '#eceef3'};font-weight:600">${emptyBug ? '0 active SEV-1 incidents' : '2 active SEV-1 incidents'}</span>`
    const emptyState = `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:42px;text-align:center">
      <div style="width:42px;height:42px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid var(--line);display:flex;align-items:center;justify-content:center">${icon('shield', 18, '#686f7e')}</div>
      <div style="font-size:13.5px;font-weight:600">0 active SEV-1 incidents</div>
      <div class="muted" style="max-width:320px;font-size:11.5px">No incidents match the active <strong style="color:var(--tx)">SEV-1</strong> severity filter. Clear filters to view lower-severity alerts.</div>
      <div class="btn btn-sm" style="margin-top:4px">Reset severity filter</div>
    </div>`
    return appShell({
      area: 'incidents', title: 'Incidents', sub: 'Active response queue',
      alertStrip: strip,
      actions: `<div class="btn btn-sm">War room</div><div class="btn btn-sm btn-danger">${icon('incidents', 12, '#fff')}Declare incident</div>`,
      body: denseTable({
        toolbar,
        headers: ['ID', 'Incident', 'Severity', 'Status', 'Commander', 'Region', 'Elapsed'],
        empty: emptyBug ? emptyState : '',
        rows: [
          { sel: true, cells: ['<span class="mono" style="color:#fca5a5">INC-104</span>', '<strong>Primary Postgres pool saturation</strong><div class="dim" style="font-size:10.5px">PgBouncer saturation on write primary · Core API</div>', pill('SEV-1', 'red'), pill('Mitigating', 'amber'), `<span style="display:inline-flex;align-items:center;gap:5px">${avatar('DP', '#2d3f63', '#dbeafe', 17)}Devon Park</span>`, '<span class="mono muted">us-east-1</span>', '<span class="mono" style="color:#fca5a5">28m</span>'] },
          { cells: ['<span class="mono" style="color:#fca5a5">INC-105</span>', '<strong>SSO token refresh 502s</strong><div class="dim" style="font-size:10.5px">IdP cert rotation failing refresh handshake · Auth</div>', pill('SEV-1', 'red'), pill('Investigating', 'red'), `<span style="display:inline-flex;align-items:center;gap:5px">${avatar('PN', '#1f3d38', '#d1fae5', 17)}Priya Nair</span>`, '<span class="mono muted">global</span>', '<span class="mono" style="color:#fca5a5">11m</span>'] },
        ],
      }),
    })
  },

  'incidents/war-room': () => appShell({
    area: 'incidents', title: 'Incidents', sub: 'War room · INC-104',
    actions: `${pill('SEV-1 · 00:28:14', 'red')}<div class="btn btn-sm btn-primary">Post status update</div>`,
    body: `<div style="display:grid;grid-template-columns:1fr 228px;height:100%">
      <div class="pad" style="border-right:1px solid var(--line);display:flex;flex-direction:column;gap:9px">
        <div class="card" style="padding:10px 12px;display:flex;justify-content:space-between;align-items:center">
          <div><strong>Primary Postgres pool saturation</strong><div class="mono muted" style="font-size:10.5px">us-east-1 primary · PgBouncer 496/500</div></div>
          ${sparkSvg([62, 74, 88, 96, 99, 94, 86], '#f87171', 84, 24)}
        </div>
        <div style="display:flex;flex-direction:column;gap:7px;flex:1">
          ${[
            ['DP', '#2d3f63', 'Devon Park (Commander)', '18:31', 'Paused analytics backfill job and raised PgBouncer max_client_conn to 750.'],
            ['SP', '#3d2c1f', 'Samir Patel (Ops)', '18:34', 'Replica lag dropped from 4.8s to 0.6s. Routing read traffic back to eu-west-1 replica.'],
            ['ER', '#3b2e5a', 'Elena Rostova (Comms)', '18:37', 'Published Investigating -> Mitigating update to 4,812 Statuspage subscribers.'],
          ].map(([ini, bg, w, ts, m]) => `<div style="display:flex;gap:8px">${avatar(ini, bg, '#eef2ff', 22)}<div class="card" style="padding:8px 10px;flex:1"><div style="display:flex;justify-content:space-between;margin-bottom:2px"><strong style="font-size:11.5px">${w}</strong><span class="mono dim">${ts}</span></div><div class="muted" style="font-size:11.5px">${m}</div></div></div>`).join('')}
        </div>
        <div class="input"><span class="dim">Post war room update or /action...</span><span class="kbd">↵</span></div>
      </div>
      <div style="padding:12px;display:flex;flex-direction:column;gap:10px;font-size:11px">
        <div class="dim" style="font-size:10px;font-weight:600">ROLES</div>
        ${[['Commander', 'Devon Park', 'DP'], ['Comms Lead', 'Elena Rostova', 'ER'], ['DB Ops', 'Samir Patel', 'SP']].map(([r, n, i]) => `<div style="display:flex;justify-content:space-between;align-items:center"><span class="muted">${r}</span><span style="display:flex;align-items:center;gap:5px">${avatar(i, '#253555', '#dbeafe', 16)}${n}</span></div>`).join('')}
        <div class="dim" style="font-size:10px;font-weight:600;margin-top:6px;padding-top:8px;border-top:1px solid var(--line)">ACTION ITEMS</div>
        <div class="card" style="padding:8px"><strong>KES-421</strong><div class="muted" style="font-size:10.5px;margin-top:2px">Cap statement_timeout on reporting role</div></div>
        <div class="card" style="padding:8px"><strong>RB-014</strong><div class="muted" style="font-size:10.5px;margin-top:2px">Verify PgBouncer reload checklist</div></div>
      </div>
    </div>`,
  }),

  'incidents/timeline': () => appShell({
    area: 'incidents', title: 'Incidents', sub: 'Timeline · INC-104',
    actions: `<div class="btn btn-sm">Export postmortem</div><div class="btn btn-sm btn-primary">Add milestone</div>`,
    body: timelineFeed([
      ['18:12', 'AL', '#253555', 'Monitor', '<span class="muted">triggered</span> <span style="color:#fca5a5">pg_pool_utilization &gt; 92%</span> <span class="muted">in us-east-1</span>', ['Alert', 'red']],
      ['18:14', 'DP', '#2d3f63', 'Devon Park', '<span class="muted">acknowledged page and declared</span> <strong>SEV-1 INC-104</strong>', ['Declared', 'red']],
      ['18:18', 'SP', '#3d2c1f', 'Samir Patel', '<span class="muted">identified long-running reporting scan holding 184 idle-in-tx slots</span>', ['Root cause', 'amber']],
      ['18:24', 'DP', '#2d3f63', 'Devon Park', '<span class="muted">executed</span> <span class="mono">pgbouncer reload</span> <span class="muted">from runbook RB-014</span>', ['Mitigation', 'accent']],
      ['18:31', 'ER', '#3b2e5a', 'Elena Rostova', '<span class="muted">posted Statuspage update and notified Meridian Labs (TKT-9041)</span>', ['Comms', 'violet']],
      ['18:38', 'CB', '#1f324a', 'Telemetry', '<span class="muted">observed connection queue dropping from 496 to 312 active slots</span>', ['Stabilizing', 'green']],
    ]),
  }),

  'incidents/alerts': () => appShell({
    area: 'incidents', title: 'Incidents', sub: 'Alert monitors',
    actions: `<div class="btn btn-sm">Silences (1)</div><div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}New rule</div>`,
    body: denseTable({
      toolbar: `<div style="display:flex;gap:6px">${pill('Firing (2)', 'red')}${pill('Healthy (16)', 'green')}</div><span class="mono dim">Eval interval: 15s</span>`,
      headers: ['Monitor', 'Condition', 'State', 'Trend', 'Policy'],
      rows: [
        ['pg_pool_utilization', 'us-east-1 > 92% for 2m', ['FIRING', 'red'], sparkSvg([70, 78, 86, 94, 99, 96], '#f87171', 74, 18), 'SEV-1 Primary'],
        ['sso_refresh_5xx', 'global > 1.5% for 1m', ['FIRING', 'red'], sparkSvg([0.2, 0.3, 0.8, 2.1, 2.6, 2.4], '#f87171', 74, 18), 'SEV-1 Auth'],
        ['edge_p99_latency', 'all regions > 400ms', ['OK', 'green'], sparkSvg([112, 118, 121, 115, 118, 116], '#34d399', 74, 18), 'SEV-2 Edge'],
        ['webhook_dlq_depth', 'queue > 50 msgs', ['OK', 'green'], sparkSvg([4, 6, 8, 5, 7, 6], '#34d399', 74, 18), 'SEV-2 Relay'],
        ['scim_sync_errors', 'failures > 3 in 10m', ['OK', 'green'], sparkSvg([0, 0, 1, 0, 0, 0], '#34d399', 74, 18), 'SEV-3 Ops'],
      ].map(([m, c, st, sp, pol]) => ({ cells: [`<span class="mono" style="font-weight:500">${m}</span>`, `<span class="mono muted">${c}</span>`, pill(st[0], st[1]), sp, pill(pol, 'neutral')] })),
    }),
  }),

  'incidents/on-call': () => appShell({
    area: 'incidents', title: 'Incidents', sub: 'On-call schedule · Week 51',
    actions: `<div class="btn btn-sm">Override shift</div><div class="btn btn-sm btn-primary">Sync Pager</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      <div style="display:grid;grid-template-columns:135px repeat(7,1fr);gap:6px;font-size:10.5px;color:var(--tx3)">
        <span>ROTATION</span><span class="mono">MON 15</span><span class="mono">TUE 16</span><span class="mono">WED 17</span><span class="mono">THU 18</span><span class="mono">FRI 19</span><span class="mono">SAT 20</span><span class="mono">SUN 21</span>
      </div>
      ${[
        ['Primary Infra', '#6E9BFF', [['Devon Park (Now)', 4], ['Samir Patel', 3]]],
        ['Release Eng', '#a78bfa', [['Priya Nair', 5], ['Alex Lin', 2]]],
        ['Auth &amp; SSO', '#34d399', [['Priya Nair', 3], ['Devon Park', 4]]],
        ['Comms / Status', '#fbbf24', [['Elena Rostova', 7]]],
      ].map(([rot, c, blocks]) => `
        <div class="card" style="padding:10px 12px;display:grid;grid-template-columns:135px 1fr;align-items:center;gap:8px">
          <div><strong style="font-size:11.5px">${rot}</strong><div class="dim" style="font-size:10px">24/7 Handoff 09:00</div></div>
          <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:5px">
            ${blocks.map(([who, span]) => `<div style="grid-column:span ${span};padding:7px 9px;border-radius:6px;background:${c}22;border:1px solid ${c}66;font-size:11px;font-weight:500">${who}</div>`).join('')}
          </div>
        </div>
      `).join('')}
    </div>`,
  }),

  'incidents/escalations': () => appShell({
    area: 'incidents', title: 'Incidents', sub: 'Escalation policy · Production SEV-1',
    actions: `<div class="btn btn-sm">Test page</div><div class="btn btn-sm btn-primary">Edit policy</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${[
        ['Level 1 · Immediate (0m)', 'Primary Infra On-Call · Devon Park', ['Push', 'SMS', 'Slack #incidents-sev1'], 'accent'],
        ['Level 2 · Unacknowledged after 5m', 'Secondary SRE · Samir Patel + Database Lead', ['Phone call', 'SMS', 'Pager'], 'amber'],
        ['Level 3 · Unacknowledged after 10m', 'VP Engineering · Elena Rostova + Executive Comms', ['Phone call', 'War room auto-bridge'], 'red'],
      ].map(([lvl, who, chs, tone], i) => `
        <div class="card" style="padding:13px 15px;display:flex;justify-content:space-between;align-items:center">
          <div>
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">${pill(lvl, tone)}<strong>${who}</strong></div>
            <div style="display:flex;gap:6px;margin-top:6px">${chs.map(c => pill(c, 'neutral')).join('')}</div>
          </div>
          <span class="mono muted">Step ${i + 1}</span>
        </div>
      `).join('')}
    </div>`,
  }),

  'incidents/postmortem': () => appShell({
    area: 'incidents', title: 'Incidents', sub: 'Postmortem · INC-098',
    actions: `${pill('Blameless · Published', 'green')}<div class="btn btn-sm">Export PDF</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      <div style="font-size:15px;font-weight:600">INC-098: Edge TLS certificate rotation delay in eu-west-1</div>
      ${kpiStrip([['Time to Detect', '3m', 'Automated', '#6ee7b7'], ['Time to Mitigate', '19m', 'Within SLA', '#9ec0ff'], ['Impacted Reqs', '0.41%', '14m window', '#fcd34d'], ['Follow-ups', '3 / 4', 'Closed', '#c4b5fd']])}
      <div class="card" style="padding:11px 13px;font-size:11.5px">
        <strong style="display:block;margin-bottom:4px">Root cause &amp; contributing factors</strong>
        <div class="muted" style="line-height:1.5">ACME DNS-01 propagation took 6m longer than the renewal cron window on eu-west-1 edge nodes, causing stale cert caches until manual purge.</div>
      </div>
      <div class="card" style="overflow:hidden">
        ${denseTable({
          headers: ['Action item', 'Issue', 'Owner', 'Status'],
          rows: [
            ['Begin TLS cert renewal 21 days before expiry', pill('KES-395', 'accent'), 'Devon Park', pill('Done', 'green')],
            ['Add synthetic TLS expiry alert at 14-day mark', pill('KES-402', 'accent'), 'Priya Nair', pill('Done', 'green')],
            ['Automate cross-region cert cache invalidation', pill('KES-411', 'accent'), 'Devon Park', pill('In Progress', 'amber')],
          ].map(r => ({ cells: r })),
        })}
      </div>
    </div>`,
  }),

  // CHANGED PASS 3: incidents/status-page (Visual + Motion: crisp 90-day uptime strips & smoother tooltip curve)
  'incidents/status-page': (variant) => {
    const crisp = variant === 'candidate'
    const mk90 = (degraded, down) => Array.from({ length: 90 }, (_, i) => down.includes(i) ? 2 : degraded.includes(i) ? 1 : 0)
    const services = [
      ['Core API', '99.98%', 'Operational', 'green', mk90([64], [])],
      ['Web Console', '100.00%', 'Operational', 'green', mk90([], [])],
      ['Webhook Delivery', '99.94%', 'Degraded', 'amber', mk90([22, 68, 86], [])],
      ['Auth &amp; SSO', '99.91%', 'Investigating', 'red', mk90([41], [88])],
    ]
    const barH = crisp ? 24 : 18
    const barGap = crisp ? 1.6 : 2.6
    return appShell({
      area: 'incidents', title: 'Incidents', sub: 'Public status page · status.acme-core.io',
      actions: `${pill('4,812 subscribers', 'neutral')}<div class="btn btn-sm btn-primary">Post update</div>`,
      body: `<div class="pad" style="display:flex;flex-direction:column;gap:10px;position:relative">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:9px 13px;border-radius:8px;background:rgba(251,191,36,0.1);border:1px solid rgba(251,191,36,0.3)">
          <span style="display:flex;align-items:center;gap:7px;font-weight:600;color:#fde68a">${dot('#fbbf24')}Partial service degradation · 2 active incidents</span>
          <span class="mono muted">90-day window</span>
        </div>
        <div class="card" style="padding:12px 14px;display:flex;flex-direction:column;gap:${crisp ? '13px' : '11px'}">
          ${services.map(([name, pct, st, tone, pat]) => `
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
                <div style="display:flex;align-items:center;gap:8px"><strong>${name}</strong>${pill(st, tone)}</div>
                <span class="mono" style="color:${tone === 'green' ? '#6ee7b7' : tone === 'amber' ? '#fcd34d' : '#fca5a5'};font-weight:${crisp ? 600 : 500}">${pct} uptime</span>
              </div>
              ${uptimeStripSvg(pat, 650, barH, barGap)}
              <div style="display:flex;justify-content:space-between;font-size:9.5px;color:var(--tx3);margin-top:3px" class="mono"><span>90 days ago</span><span>Today</span></div>
            </div>
          `).join('')}
        </div>
        <div class="uptime-tooltip" style="position:absolute;top:228px;right:68px;width:214px;padding:${crisp ? '9px 11px' : '7px 9px'};border-radius:${crisp ? '8px' : '5px'};background:${crisp ? '#1b1f2c' : '#161820'};border:1px solid ${crisp ? 'rgba(110,155,255,0.45)' : 'var(--line-strong)'};box-shadow:${crisp ? '0 14px 32px rgba(0,0,0,0.68)' : '0 4px 10px rgba(0,0,0,0.35)'};font-size:11px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px"><strong>Dec 11 · Webhook Delivery</strong><span class="mono" style="color:#fcd34d">99.94%</span></div>
          <div class="muted" style="font-size:10.5px">14m retry backoff spike in eu-west-1 · Mitigated</div>
        </div>
      </div>`,
    })
  },

  'incidents/subscribers': () => appShell({
    area: 'incidents', title: 'Incidents', sub: 'Status subscribers · 4,812',
    actions: `<div class="btn btn-sm">Import CSV</div><div class="btn btn-sm btn-primary">Add webhook</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${kpiStrip([['Total Subscribers', '4,812', '+124 this month', '#9ec0ff'], ['Email', '3,240', '99.8% delivered', '#6ee7b7'], ['Webhook', '980', 'Ed25519 signed', '#c4b5fd'], ['Slack Connect', '592', 'Enterprise', '#fcd34d']])}
      <div class="card" style="overflow:hidden">
        ${denseTable({
          headers: ['Subscriber', 'Channel', 'Components', 'Delivery'],
          rows: [
            ['ops-alerts (Meridian Labs)', pill('Webhook', 'violet'), 'All components', pill('200 OK', 'green')],
            ['#sre-vendor-status (Stratos)', pill('Slack', 'accent'), 'Core API, Auth &amp; SSO', pill('Delivered', 'green')],
            ['infra-team (Helios Robotics)', pill('Email', 'neutral'), 'All components', pill('Delivered', 'green')],
            ['pager-bridge (Vanguard Bio)', pill('Webhook', 'violet'), 'Webhook Delivery', pill('200 OK', 'green')],
          ].map(r => ({ cells: r })),
        })}
      </div>
    </div>`,
  }),

  'incidents/runbooks': () => appShell({
    area: 'incidents', title: 'Incidents', sub: 'Runbooks · RB-014',
    actions: `${pill('Verified 2d ago', 'green')}<div class="btn btn-sm btn-primary">Run checklist</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:10px">
      <div><span class="mono muted">RB-014 · Database SRE</span><div style="font-size:15px;font-weight:600;margin-top:2px">Postgres connection pool saturation recovery</div></div>
      <div class="code-box"># 1. Inspect idle-in-transaction slots on primary<br/>kestrel db ps --env prod-us-east-1 --state idle-in-tx<br/><br/># 2. Pause non-critical analytical backfills &amp; reload PgBouncer<br/>kestrel jobs pause analytics-backfill &amp;&amp; pgbouncer -R /etc/pgbouncer.ini</div>
      <div class="card" style="padding:10px 12px;display:flex;flex-direction:column;gap:7px">
        ${[
          ['Verify replica lag &lt; 1.0s before shifting read traffic', true],
          ['Confirm active client connections drop below 75% cap', true],
          ['Post mitigation update to status.acme-core.io &amp; #incidents-sev1', false],
        ].map(([t, d]) => `<div style="display:flex;align-items:center;gap:8px">${icon('check', 13, d ? '#34d399' : '#555b69')}<span style="color:${d ? 'var(--tx)' : 'var(--tx2)'}">${t}</span></div>`).join('')}
      </div>
    </div>`,
  }),

  'incidents/sla': () => appShell({
    area: 'incidents', title: 'Incidents', sub: 'Enterprise SLA scorecard',
    actions: `<div class="btn btn-sm">Q4 2026</div><div class="btn btn-sm btn-primary">Download report</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${kpiStrip([['Contract SLA', '99.95%', 'Enterprise tier', 'var(--tx)'], ['MTD Actual', '99.97%', '+0.02% margin', '#6ee7b7'], ['Error Budget Left', '12m 40s', '58% remaining', '#9ec0ff']])}
      <div class="card" style="overflow:hidden">
        ${denseTable({
          headers: ['Service', 'Target', 'MTD Uptime', 'Downtime', 'Budget Status'],
          rows: [
            ['Core API', '99.95%', '99.98%', '8m 12s', pill('Healthy', 'green')],
            ['Web Console', '99.90%', '100.00%', '0m 00s', pill('Healthy', 'green')],
            ['Webhook Delivery', '99.95%', '99.94%', '14m 20s', pill('Burn alert', 'amber')],
            ['Auth &amp; SSO', '99.95%', '99.91%', '19m 05s', pill('At risk', 'red')],
          ].map(r => ({ cells: [r[0], `<span class="mono muted">${r[1]}</span>`, `<span class="mono">${r[2]}</span>`, `<span class="mono dim">${r[3]}</span>`, r[4]] })),
        })}
      </div>
    </div>`,
  }),

  'incidents/metrics': () => appShell({
    area: 'incidents', title: 'Incidents', sub: 'Reliability metrics · 30d',
    actions: `<div class="btn btn-sm">Last 30 days</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${kpiStrip([['MTTR', '24m', '-18% vs Nov', '#6ee7b7', [38, 34, 31, 28, 26, 24]], ['MTTD', '2.4m', 'Automated', '#9ec0ff'], ['SEV-1 Count', '3', '30d total', '#fca5a5'], ['Change Failure', '1.8%', 'Target < 3%', '#6ee7b7']])}
      <div class="card" style="padding:12px 14px">
        <div style="display:flex;justify-content:space-between;margin-bottom:6px"><strong>Weekly MTTR (minutes) vs Deploy Frequency</strong><span class="mono dim">Weeks 45–51</span></div>
        ${lineChartSvg([
          { values: [42, 36, 33, 29, 27, 25, 24], color: '#6E9BFF', fill: true },
          { values: [18, 22, 24, 21, 27, 31, 29], color: '#34d399' },
        ], ['W45', 'W46', 'W47', 'W48', 'W49', 'W50', 'W51'], 650, 148)}
      </div>
    </div>`,
  }),

  // ---- DOCS (12) ----
  'docs/home': () => appShell({
    area: 'docs', title: 'Docs', sub: 'Engineering specifications & RFCs',
    actions: `<div class="btn btn-sm">Templates</div><div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}New doc</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">
        ${[
          ['RFC-042', 'Zero-downtime schema migrations', 'In Review · 2 comments', 'violet'],
          ['SPEC-19', 'Ed25519 Webhook Signing Protocol', 'Approved · v2.18.4', 'green'],
          ['RB-014', 'Postgres Pool Saturation Runbook', 'Verified · 2d ago', 'accent'],
        ].map(([id, t, sub, tone]) => `<div class="card" style="padding:12px 13px"><div style="display:flex;justify-content:space-between;margin-bottom:6px"><span class="mono muted">${id}</span>${pill(tone === 'violet' ? 'RFC' : tone === 'green' ? 'Spec' : 'Runbook', tone)}</div><div style="font-weight:600;margin-bottom:4px">${t}</div><div class="dim" style="font-size:10.5px">${sub}</div></div>`).join('')}
      </div>
      <div class="card" style="overflow:hidden">
        ${denseTable({
          toolbar: `<strong>Recently updated</strong><span class="mono dim">42 docs</span>`,
          headers: ['Document', 'Folder', 'Author', 'Updated'],
          rows: [
            ['RFC-042: Zero-downtime schema migrations', 'Architecture RFCs', 'Samir Patel', '18m ago'],
            ['Release Verification Protocol', 'Release Ops', 'Devon Park', '2h ago'],
            ['Webhook Delivery API Reference v1', 'API Docs', 'Priya Nair', '5h ago'],
            ['Public Changelog · v2.18', 'Changelogs', 'Elena Rostova', '1d ago'],
          ].map(r => ({ cells: [`<strong>${r[0]}</strong>`, pill(r[1], 'neutral'), r[2], `<span class="mono dim">${r[3]}</span>`] })),
        })}
      </div>
    </div>`,
  }),

  'docs/editor': () => appShell({
    area: 'docs', title: 'Docs', sub: 'Editor · Release Verification Protocol',
    actions: `${pill('Saved · v14', 'green')}<div class="btn btn-sm">Share</div>`,
    body: `<div style="display:grid;grid-template-columns:175px 1fr;height:100%">
      <div style="border-right:1px solid var(--line);padding:11px;font-size:11px">
        <div class="dim" style="font-size:10px;font-weight:600;margin-bottom:8px">OUTLINE</div>
        <div style="display:flex;flex-direction:column;gap:6px;color:var(--tx2)">
          <span style="color:#9ec0ff;font-weight:500">1. Canary Soak Gates</span>
          <span>2. Rollback Triggers</span>
          <span>3. Schema Safety</span>
          <span>4. Post-deploy Checks</span>
        </div>
      </div>
      <div class="pad" style="display:flex;flex-direction:column;gap:10px">
        <div style="display:flex;gap:6px;padding-bottom:8px;border-bottom:1px solid var(--line)">${pill('H2', 'neutral')}${pill('Code', 'neutral')}${pill('SQL Diff', 'accent')}${pill('Embed Metric', 'neutral')}</div>
        <div style="font-size:16px;font-weight:600">Release Verification Protocol</div>
        <div class="muted" style="line-height:1.55">Every production deployment enters a 15-minute canary soak at 25% traffic in <span class="mono" style="color:var(--tx)">prod-us-east-1</span>. Automatic halt triggers when 5xx exceeds 1.0% or P99 latency regresses by more than 40ms.</div>
        <div class="code-box">kestrel release verify v2.18.4-rc.9 --budget-5xx 1.0 --soak 15m</div>
      </div>
    </div>`,
  }),

  // FAILURE 5: docs/rfc-review (Visual: candidate comment rail moves 142px left covering SQL diff and Approve RFC button)
  'docs/rfc-review': (variant) => {
    const overlap = variant === 'candidate'
    const railStyle = overlap
      ? 'width:228px;flex-shrink:0;position:relative;z-index:25;transform:translateX(-142px);background:#161923;border-left:1px solid rgba(248,113,113,0.45);border-right:1px solid var(--line-strong);box-shadow:-16px 0 38px rgba(0,0,0,0.75);padding:12px;display:flex;flex-direction:column;gap:9px;'
      : 'width:228px;flex-shrink:0;background:var(--bg-card);border-left:1px solid var(--line);padding:12px;display:flex;flex-direction:column;gap:9px;'
    const commentRail = `<aside style="${railStyle}">
      <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:8px;border-bottom:1px solid var(--line)">
        <strong>Inline Comments (2)</strong>${pill('Open', 'amber')}
      </div>
      <div class="card" style="padding:9px 10px;background:var(--bg-input)">
        <div style="display:flex;justify-content:space-between;margin-bottom:3px"><strong>Priya Nair</strong><span class="mono" style="color:#9ec0ff">L14</span></div>
        <div class="muted" style="font-size:11px;line-height:1.42">Confirm <span class="mono">LOCK TIMEOUT</span> stays at 2s so webhook writes never stall during backfill.</div>
      </div>
      <div class="card" style="padding:9px 10px;background:var(--bg-input)">
        <div style="display:flex;justify-content:space-between;margin-bottom:3px"><strong>Devon Park</strong><span class="mono" style="color:#9ec0ff">L28</span></div>
        <div class="muted" style="font-size:11px;line-height:1.42">Verified <span class="mono">CONCURRENTLY</span> index build runs cleanly against staging replica.</div>
      </div>
      <div style="margin-top:auto" class="input"><span class="dim">Add inline comment...</span></div>
    </aside>`
    return appShell({
      area: 'docs', title: 'Docs', sub: 'RFC-042 · Spec Review',
      actions: `${pill('In Review', 'violet')}`,
      body: `<div style="display:flex;height:100%;position:relative">
        <div class="pad" style="flex:1;min-width:0;display:flex;flex-direction:column;gap:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding-bottom:9px;border-bottom:1px solid var(--line)">
            <div>
              <div style="display:flex;align-items:center;gap:6px;margin-bottom:3px"><span class="mono muted">RFC-042</span>${pill('Database', 'accent')}<span class="dim">Samir Patel</span></div>
              <div style="font-size:15px;font-weight:600">Zero-downtime schema migrations</div>
            </div>
            <div class="btn btn-green" style="flex-shrink:0">${icon('check', 13, '#ecfdf5')}Approve RFC</div>
          </div>
          <div class="muted" style="font-size:11.5px;line-height:1.5">
            All production table alterations must follow the expand-and-contract shadow column pattern with bounded lock timeouts and non-blocking concurrent indexes.
          </div>
          <div style="font-size:11px;font-weight:600">Proposed SQL migration diff</div>
          <div class="code-box" style="font-size:10.3px;line-height:1.62">
            <div><span class="dim">12</span>  SET lock_timeout = '2000ms';</div>
            <span class="diff-del">13  - ALTER TABLE webhooks ALTER COLUMN signing_key TYPE bytea;</span>
            <span class="diff-add">14  + ALTER TABLE webhooks ADD COLUMN signing_key_v2 bytea;</span>
            <span class="diff-add">15  + CREATE INDEX CONCURRENTLY idx_webhooks_key_v2 ON webhooks(key_id);</span>
            <div><span class="dim">16</span>  -- Backfill in 5,000-row batches throttled to 100ms</div>
            <span class="diff-add">28  + ALTER TABLE webhooks VALIDATE CONSTRAINT fk_key_v2 NOT VALID;</span>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:var(--tx2);margin-top:auto">
            <span>Reviewers: Devon Park (Approved) · Priya Nair (Pending)</span>
            <span class="mono dim">Rev v14</span>
          </div>
        </div>
        ${commentRail}
      </div>`,
    })
  },

  'docs/comments': () => appShell({
    area: 'docs', title: 'Docs', sub: 'Review threads · 7 open',
    actions: `<div class="btn btn-sm">Open (7)</div><div class="btn btn-sm">Resolved (19)</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:9px">
      ${[
        ['RFC-042', 'Priya Nair', 'L14', 'Confirm LOCK TIMEOUT stays at 2s so webhook writes never stall during backfill.'],
        ['RFC-042', 'Devon Park', 'L28', 'Verified CONCURRENTLY index build runs cleanly against staging replica.'],
        ['SPEC-19', 'Elena Rostova', 'L62', 'Document the exact HTTP header casing for X-Kestrel-Signature-Ed25519.'],
        ['RB-014', 'Samir Patel', 'L19', 'Add note about pausing analytics-backfill before reloading PgBouncer.'],
      ].map(([doc, who, ln, txt]) => `
        <div class="card" style="padding:11px 13px;display:flex;justify-content:space-between;align-items:center;gap:12px">
          <div>
            <div style="display:flex;align-items:center;gap:7px;margin-bottom:4px">${pill(doc, 'violet')}<strong>${who}</strong><span class="mono muted">${ln}</span></div>
            <div class="muted">${txt}</div>
          </div>
          <div class="btn btn-sm">Resolve</div>
        </div>
      `).join('')}
    </div>`,
  }),

  'docs/history': () => appShell({
    area: 'docs', title: 'Docs', sub: 'Revision history · RFC-042',
    actions: `<div class="btn btn-sm">Restore v13</div>`,
    body: `<div style="display:grid;grid-template-columns:215px 1fr;height:100%">
      <div style="border-right:1px solid var(--line)">
        ${[
          ['v14 · Current', 'Samir Patel · 18m ago', 'Add CONCURRENTLY index', true],
          ['v13', 'Devon Park · 2h ago', 'Set 2000ms lock timeout', false],
          ['v12', 'Samir Patel · Yesterday', 'Initial shadow column draft', false],
        ].map(([v, meta, note, sel]) => `<div style="padding:10px 12px;border-bottom:1px solid var(--line);background:${sel ? 'rgba(110,155,255,0.09)' : 'transparent'}"><div style="font-weight:600">${v}</div><div class="dim" style="font-size:10.5px">${meta}</div><div class="muted" style="font-size:11px;margin-top:3px">${note}</div></div>`).join('')}
      </div>
      <div class="pad">
        <div class="code-box" style="font-size:10.8px;line-height:1.7">
          <div class="dim">Comparing v13 → v14 (Samir Patel)</div>
          <span class="diff-del">- Create index on webhooks(key_id) during maintenance window.</span>
          <span class="diff-add">+ Create index CONCURRENTLY on webhooks(key_id) with 2000ms lock_timeout.</span>
          <span class="diff-add">+ Validate foreign key constraint in a separate NOT VALID phase.</span>
        </div>
      </div>
    </div>`,
  }),

  'docs/api-reference': () => appShell({
    area: 'docs', title: 'Docs', sub: 'API Reference · v1',
    actions: `${pill('POST', 'amber')}<span class="mono muted">/v1/deployments/{id}/rollback</span>`,
    body: `<div style="display:grid;grid-template-columns:1fr 295px;height:100%">
      <div class="pad" style="border-right:1px solid var(--line);display:flex;flex-direction:column;gap:10px">
        <div style="font-size:14.5px;font-weight:600">Trigger deployment rollback</div>
        <div class="muted">Drains traffic from the active release back to a verified target deployment ID and records an audit event.</div>
        <table class="tbl" style="border:1px solid var(--line)">
          <thead><tr><th>Field</th><th>Type</th><th>Description</th></tr></thead>
          <tbody>
            <tr><td class="mono">targetTag</td><td class="mono muted">string</td><td>Verified release tag (e.g. v2.18.3)</td></tr>
            <tr><td class="mono">drainSec</td><td class="mono muted">number</td><td>Graceful worker drain seconds</td></tr>
            <tr><td class="mono">reason</td><td class="mono muted">string</td><td>Incident or canary audit note</td></tr>
          </tbody>
        </table>
      </div>
      <div class="pad" style="background:#0c0e13;display:flex;flex-direction:column;gap:9px">
        <div class="dim mono" style="font-size:10px">REQUEST JSON</div>
        <div class="code-box">{<br/>&nbsp;&nbsp;"targetTag": "v2.18.3",<br/>&nbsp;&nbsp;"drainSec": 18,<br/>&nbsp;&nbsp;"reason": "Canary 5xx budget exceeded"<br/>}</div>
        <div class="dim mono" style="font-size:10px">202 ACCEPTED</div>
        <div class="code-box">{<br/>&nbsp;&nbsp;"status": "draining",<br/>&nbsp;&nbsp;"workers": 14,<br/>&nbsp;&nbsp;"auditId": "aud_9f4c2a1"<br/>}</div>
      </div>
    </div>`,
  }),

  'docs/changelog': () => appShell({
    area: 'docs', title: 'Docs', sub: 'Product changelog',
    actions: `<div class="btn btn-sm btn-primary">New entry</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:10px">
      ${[
        ['v2.18.4 · Dec 15', 'Added', 'green', 'Ed25519 webhook signing &amp; dual-header rotation window', 'KES-418 · Security'],
        ['v2.18.3 · Dec 12', 'Changed', 'accent', 'Crisp 90-day Statuspage uptime strips and smoother tooltip timing', 'KES-404 · Incidents'],
        ['v2.18.2 · Dec 09', 'Fixed', 'amber', 'Preserve UTC offset when exporting workspace security audit logs', 'KES-408 · Workspace'],
      ].map(([rel, kind, tone, title, meta]) => `
        <div class="card" style="padding:12px 14px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
            <div style="display:flex;align-items:center;gap:7px">${pill(kind, tone)}<span class="mono muted">${rel}</span></div>
            <span class="mono dim">${meta}</span>
          </div>
          <div style="font-weight:600;font-size:12.5px">${title}</div>
        </div>
      `).join('')}
    </div>`,
  }),

  'docs/templates': () => appShell({
    area: 'docs', title: 'Docs', sub: 'Document templates',
    actions: `<div class="btn btn-sm btn-primary">Create template</div>`,
    body: `<div class="pad" style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">
      ${[
        ['Architecture RFC', 'Context, SQL diff, rollback plan &amp; sign-off rail', 'violet'],
        ['Incident Postmortem', 'TTD/TTM metrics, timeline &amp; KES-### actions', 'red'],
        ['Release Readiness', 'Canary thresholds, flags &amp; region verification', 'green'],
        ['API Endpoint Spec', 'Schemas, error codes &amp; webhook signature format', 'accent'],
        ['SRE Runbook', 'CLI diagnostics, mitigation &amp; verification steps', 'amber'],
        ['Customer Playbook', 'Enterprise onboarding &amp; SLA escalation guide', 'neutral'],
      ].map(([t, d, tone]) => `
        <div class="card" style="padding:13px;display:flex;flex-direction:column;gap:8px">
          <div style="display:flex;justify-content:space-between;align-items:center"><strong>${t}</strong>${pill('Template', tone)}</div>
          <div class="muted" style="font-size:11px;line-height:1.45">${d}</div>
          <div class="btn btn-sm" style="margin-top:auto">Use template</div>
        </div>
      `).join('')}
    </div>`,
  }),

  'docs/share-modal': () => appShell({
    area: 'docs', title: 'Docs', sub: 'RFC-042 · Sharing', actions: `<div class="btn btn-sm btn-primary">Share</div>`,
    body: `<div class="pad" style="opacity:0.22"><div style="font-size:15px;font-weight:600">RFC-042: Zero-downtime schema migrations</div></div>
    <div class="modal-scrim">
      <div class="card" style="width:450px;background:#151821;border-color:var(--line-strong);padding:16px 18px;box-shadow:0 24px 60px rgba(0,0,0,0.7)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><strong style="font-size:13.5px">Share RFC-042</strong><span class="dim">${icon('x', 13)}</span></div>
        <div style="display:flex;flex-direction:column;gap:9px;margin-bottom:13px">
          ${[
            ['Acme Core Workspace', 'All members · Can comment', 'Can edit'],
            ['Devon Park', 'Infra Lead · Reviewer', 'Can approve'],
            ['Maya Lin', 'Security Audit · Viewer', 'Can view'],
          ].map(([n, s, perm]) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:7px;background:var(--bg-input);border:1px solid var(--line)"><div><div style="font-weight:500">${n}</div><div class="dim" style="font-size:10.5px">${s}</div></div>${pill(perm, 'neutral')}</div>`).join('')}
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center">
          <span class="muted" style="font-size:11px">Public link disabled by workspace policy</span>
          <div class="btn btn-sm btn-primary">Copy internal link</div>
        </div>
      </div>
    </div>`,
  }),

  'docs/embeds': () => appShell({
    area: 'docs', title: 'Docs', sub: 'Live embeds · Canary Spec',
    actions: `${pill('3 live widgets', 'accent')}`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      <div style="font-size:14.5px;font-weight:600">Q4 Edge Reliability Review</div>
      <div class="card" style="padding:11px 13px;border-color:rgba(110,155,255,0.32)">
        <div style="display:flex;justify-content:space-between;margin-bottom:5px"><span class="mono" style="color:#9ec0ff">EMBED · releases/canary (v2.18.4-rc.9)</span>${pill('Live telemetry', 'green')}</div>
        ${lineChartSvg([{ values: [96, 100, 106, 114, 122, 118], color: '#6E9BFF', fill: true }], ['18:05', '18:10', '18:15', '18:20', '18:25', '18:30'], 640, 110)}
      </div>
      <div class="card" style="padding:10px 13px;display:flex;justify-content:space-between;align-items:center">
        <div><span class="mono muted">EMBED · KES-418</span> <strong style="margin-left:6px">Rotate webhook signing keys to Ed25519</strong></div>
        ${pill('In Review · PR #1402', 'violet')}
      </div>
    </div>`,
  }),

  'docs/search': () => appShell({
    area: 'docs', title: 'Docs', sub: 'Search documentation', actions: `<span class="kbd">⌘K</span>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:10px">
      <div class="input input-focus" style="height:34px"><span style="display:flex;align-items:center;gap:8px">${icon('search', 14, '#6E9BFF')}<span class="mono">zero-downtime schema migration</span></span><span class="mono muted">3 results · 11ms</span></div>
      <div class="card" style="overflow:hidden">
        ${[
          ['RFC-042: Zero-downtime schema migrations', 'Architecture RFCs · v14', 'All production table alterations follow expand-and-contract shadow columns with 2000ms lock_timeout...'],
          ['Release Verification Protocol', 'Release Ops · v14', 'Schema safety check verifies concurrent index builds prior to prod-us-east-1 canary promotion...'],
          ['RB-014: Postgres Pool Saturation Runbook', 'Runbooks · v8', 'Ensure schema migrations pause analytics-backfill before acquiring table metadata locks...'],
        ].map(([t, p, s], i) => `<div style="padding:11px 13px;border-bottom:${i < 2 ? '1px solid var(--line)' : 'none'};background:${i === 0 ? 'rgba(110,155,255,0.08)' : 'transparent'}"><div style="display:flex;justify-content:space-between;margin-bottom:3px"><strong>${t}</strong><span class="mono dim">${p}</span></div><div class="muted" style="font-size:11px">${s}</div></div>`).join('')}
      </div>
    </div>`,
  }),

  'docs/export': () => appShell({
    area: 'docs', title: 'Docs', sub: 'Export · RFC-042', actions: `<div class="btn btn-sm btn-primary">${icon('download', 12, '#090d16')}Download bundle</div>`,
    body: settingsPanel({
      heading: 'Export RFC-042 bundle',
      subtitle: 'Generate a signed archive for compliance review or offline architecture handoff.',
      rows: [
        ['Format', 'Markdown + SQL diff attachments or print-ready PDF', `<div style="display:flex;gap:6px">${pill('Markdown (.zip)', 'accent')}${pill('PDF', 'neutral')}${pill('HTML', 'neutral')}</div>`],
        ['Include inline review threads', 'Append 2 open comments from Priya Nair and Devon Park', '<span class="toggle on"></span>'],
        ['Stamp commit &amp; revision hash', 'Embed rev v14 · sha256:9f4c2a1 in footer', '<span class="toggle on"></span>'],
        ['Redact internal email handles', 'Use display names only for external auditors', '<span class="toggle on"></span>'],
      ],
      footer: `<div class="btn">Preview PDF</div><div class="btn btn-primary">${icon('download', 12, '#090d16')}Export archive</div>`,
    }),
  }),

  // ---- CUSTOMERS (12) ----
  'customers/accounts': () => appShell({
    area: 'customers', title: 'Customers', sub: 'Enterprise accounts (6)',
    actions: `<div class="btn btn-sm">Export ARR</div><div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}Add account</div>`,
    body: denseTable({
      toolbar: `<div style="display:flex;gap:6px">${pill('Enterprise (4)', 'accent')}${pill('Growth (2)', 'neutral')}${pill('SLA Risk (1)', 'red')}</div><span class="mono muted">$642k Total ARR</span>`,
      headers: ['Account', 'Tier', 'ARR', 'Health', 'Release', 'Open Tickets'],
      rows: [
        { sel: true, cells: ['<strong>Meridian Labs</strong>', pill('Enterprise', 'violet'), '<span class="mono">$148k</span>', pill('82 · Watch', 'amber'), '<span class="mono muted">v2.18.3</span>', pill('2 (1 P1)', 'red')] },
        { cells: ['<strong>Stratos Financial</strong>', pill('Enterprise', 'violet'), '<span class="mono">$192k</span>', pill('94 · Healthy', 'green'), '<span class="mono muted">v2.18.3</span>', pill('1', 'neutral')] },
        { cells: ['<strong>Helios Robotics</strong>', pill('Enterprise', 'violet'), '<span class="mono">$124k</span>', pill('91 · Healthy', 'green'), '<span class="mono muted">v2.18.3</span>', pill('0', 'green')] },
        { cells: ['<strong>Vanguard Bio</strong>', pill('Enterprise', 'violet'), '<span class="mono">$96k</span>', pill('88 · Healthy', 'green'), '<span class="mono muted">v2.18.2</span>', pill('1', 'neutral')] },
        { cells: ['<strong>Cobalt AI</strong>', pill('Growth', 'accent'), '<span class="mono">$48k</span>', pill('79 · Watch', 'amber'), '<span class="mono muted">v2.18.3</span>', pill('1', 'neutral')] },
        { cells: ['<strong>Northwind Freight</strong>', pill('Growth', 'accent'), '<span class="mono">$34k</span>', pill('96 · Healthy', 'green'), '<span class="mono muted">v2.18.3</span>', pill('0', 'green')] },
      ],
    }),
  }),

  'customers/detail': () => appShell({
    area: 'customers', title: 'Customers', sub: 'Meridian Labs · Enterprise',
    actions: `<div class="btn btn-sm">Open portal</div><div class="btn btn-sm btn-primary">Log escalation</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${kpiStrip([['Annual ARR', '$148,000', 'Renews Mar 2027', '#9ec0ff'], ['Health Score', '82 / 100', '-6w (P1 spike)', '#fcd34d'], ['Active Seats', '64 / 75', '85% utilized', '#6ee7b7'], ['Webhook SLA', '99.92%', 'Target 99.95%', '#fca5a5']])}
      <div style="display:grid;grid-template-columns:1.25fr 1fr;gap:10px">
        <div class="card" style="overflow:hidden">
          ${denseTable({
            toolbar: `<strong>Active escalations</strong>`,
            headers: ['Ticket', 'Summary', 'SLA'],
            rows: [
              { cells: ['<span class="mono">TKT-9041</span>', 'EU edge webhook retry timeout', pill('18m left', 'red')] },
              { cells: ['<span class="mono">TKT-9029</span>', 'Ed25519 JWKS verification guide', pill('On track', 'green')] },
            ],
          })}
        </div>
        <div class="card" style="padding:11px 12px;display:flex;flex-direction:column;gap:7px">
          <strong>Committed roadmap</strong>
          <div style="display:flex;justify-content:space-between"><span>KES-418 Ed25519 keys</span>${pill('In Review', 'violet')}</div>
          <div style="display:flex;justify-content:space-between"><span>KES-390 EU read replica</span>${pill('62%', 'accent')}</div>
          <div style="display:flex;justify-content:space-between"><span>KES-408 Audit log CSV</span>${pill('Done', 'green')}</div>
        </div>
      </div>
    </div>`,
  }),

  'customers/tickets': () => appShell({
    area: 'customers', title: 'Customers', sub: 'Support & engineering queue',
    actions: `<div class="btn btn-sm">SLA Risk (2)</div><div class="btn btn-sm btn-primary">New ticket</div>`,
    body: denseTable({
      toolbar: `<div style="display:flex;gap:6px">${pill('Open (5)', 'accent')}${pill('P1 Urgent (2)', 'red')}</div><span class="mono dim">Synced with Slack Connect</span>`,
      headers: ['ID', 'Account', 'Subject', 'SLA Timer', 'Linked'],
      rows: [
        { sel: true, cells: ['<span class="mono">TKT-9041</span>', 'Meridian Labs', '<strong>Webhook retry timeout after EU deploy</strong>', pill('18m left', 'red'), pill('KES-419', 'accent')] },
        { cells: ['<span class="mono">TKT-9038</span>', 'Stratos Financial', 'SSO token refresh 502 on Okta cert rotation', pill('Breached 6m', 'red'), pill('INC-105', 'red')] },
        { cells: ['<span class="mono">TKT-9034</span>', 'Vanguard Bio', 'Requesting SCIM group role mapping to Viewer', pill('3h 10m', 'green'), pill('KES-415', 'neutral')] },
        { cells: ['<span class="mono">TKT-9029</span>', 'Cobalt AI', 'Preview environment cache invalidation API', pill('6h 40m', 'green'), pill('KES-411', 'neutral')] },
      ],
    }),
  }),

  'customers/conversation': () => appShell({
    area: 'customers', title: 'Customers', sub: 'TKT-9041 · Meridian Labs',
    actions: `${pill('P1 · 18m SLA', 'red')}<div class="btn btn-sm">Link INC-104</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:9px;height:100%">
      <div style="display:flex;flex-direction:column;gap:8px;flex:1">
        <div style="display:flex;gap:8px">${avatar('JR', '#3a2d4f', '#f3e8ff', 24)}<div class="card" style="padding:9px 11px;flex:1"><div style="display:flex;justify-content:space-between;margin-bottom:3px"><strong>Jordan Reyes · Meridian Labs</strong><span class="mono dim">18:04 UTC</span></div><div class="muted">Seeing burst webhook retries from eu-west-1 since 17:58 UTC. Our signature verifier is returning 502 on legacy RSA payloads.</div></div></div>
        <div style="display:flex;gap:8px">${avatar('DP', '#2d3f63', '#dbeafe', 24)}<div class="card" style="padding:9px 11px;flex:1;background:rgba(251,191,36,0.07);border-color:rgba(251,191,36,0.28)"><div style="display:flex;justify-content:space-between;margin-bottom:3px"><strong>Devon Park · Internal Note</strong>${pill('Internal', 'amber')}</div><div class="muted">Confirmed caused by v2.18.4-rc.9 canary. Halting canary now and rolling back prod-us-east-1 to v2.18.3.</div></div></div>
        <div style="display:flex;gap:8px">${avatar('ER', '#3b2e5a', '#e9d5ff', 24)}<div class="card" style="padding:9px 11px;flex:1;border-color:rgba(110,155,255,0.32)"><div style="display:flex;justify-content:space-between;margin-bottom:3px"><strong>Elena Rostova · Kestrel Support</strong><span class="mono dim">18:28 UTC</span></div><div>We halted the canary rollout and initiated rollback to v2.18.3. Dual-header Ed25519 verification is tracked in KES-418 with full backward compatibility.</div></div></div>
      </div>
      <div class="input"><span class="dim">Reply to Meridian Labs in #meridian-kestrel...</span><div class="btn btn-sm btn-primary">Send reply</div></div>
    </div>`,
  }),

  'customers/sla-breaches': () => appShell({
    area: 'customers', title: 'Customers', sub: 'SLA breach radar',
    actions: `${pill('$340k ARR exposed', 'red')}`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${kpiStrip([['Active Breaches', '1', 'Stratos Financial', '#fca5a5'], ['At Risk (< 30m)', '1', 'Meridian Labs', '#fcd34d'], ['30d Compliance', '98.4%', 'Target 98.0%', '#6ee7b7']])}
      <div class="card" style="overflow:hidden">
        ${denseTable({
          headers: ['Account', 'Policy', 'Ticket', 'Status', 'Owner'],
          rows: [
            ['Stratos Financial ($192k)', 'SEV-1 update < 15m', 'TKT-9038', pill('Breached +6m', 'red'), 'Priya Nair'],
            ['Meridian Labs ($148k)', 'P1 response < 30m', 'TKT-9041', pill('18m left', 'amber'), 'Elena Rostova'],
            ['Helios Robotics ($124k)', 'P2 response < 4h', 'TKT-9019', pill('Met (22m)', 'green'), 'Alex Lin'],
          ].map(r => ({ cells: [r[0], `<span class="mono muted">${r[1]}</span>`, `<span class="mono">${r[2]}</span>`, r[3], r[4]] })),
        })}
      </div>
    </div>`,
  }),

  'customers/requests': () => appShell({
    area: 'customers', title: 'Customers', sub: 'Feature requests by ARR',
    actions: `<div class="btn btn-sm btn-primary">Link to roadmap</div>`,
    body: denseTable({
      toolbar: `<span class="muted">Weighted by enterprise customer demand</span><span class="mono muted">Sorted by ARR</span>`,
      headers: ['Request', 'Accounts', 'Weighted ARR', 'Linked Issue', 'Status'],
      rows: [
        ['Asymmetric Ed25519 webhook signing', '6', '$410k', pill('KES-418', 'accent'), pill('In Review', 'violet')],
        ['SCIM group-to-RBAC role auto-mapping', '4', '$295k', pill('KES-415', 'accent'), pill('In Progress', 'accent')],
        ['Dedicated EU-Central data residency', '3', '$260k', pill('KES-390', 'accent'), pill('Q1 Roadmap', 'neutral')],
        ['Signed audit log CSV with UTC offset', '5', '$218k', pill('KES-408', 'accent'), pill('Done', 'green')],
      ].map(r => ({ cells: [`<strong>${r[0]}</strong>`, `<span class="mono">${r[1]}</span>`, `<span class="mono" style="color:#6ee7b7">${r[2]}</span>`, r[3], r[4]] })),
    }),
  }),

  'customers/telemetry': () => appShell({
    area: 'customers', title: 'Customers', sub: 'Account telemetry · Meridian Labs',
    actions: `<div class="btn btn-sm">24h window</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${kpiStrip([['API Requests', '1.42M', '+12% 7d', '#9ec0ff'], ['Webhook Delivery', '99.92%', '14 retries', '#fcd34d'], ['P95 Latency', '94ms', 'eu-west-1', '#6ee7b7']])}
      <div class="card" style="padding:12px 14px">
        <div style="display:flex;justify-content:space-between;margin-bottom:6px"><strong>Meridian Labs · Hourly API throughput (k req/hr)</strong><span class="mono dim">Dec 15</span></div>
        ${lineChartSvg([{ values: [48, 52, 61, 69, 74, 71, 66, 72], color: '#6E9BFF', fill: true }, { values: [44, 46, 54, 62, 64, 63, 60, 64], color: '#34d399', dashed: true }], ['04:00', '07:00', '10:00', '13:00', '16:00', '18:00'], 650, 145)}
      </div>
    </div>`,
  }),

  'customers/health': () => appShell({
    area: 'customers', title: 'Customers', sub: 'Customer health matrix',
    actions: `<div class="btn btn-sm">Q4 Cohort</div>`,
    body: denseTable({
      toolbar: `<span class="muted">Composite score across adoption, reliability, and support load</span>${pill('Avg Health: 88', 'green')}`,
      headers: ['Account', 'Adoption', 'Reliability', 'Support', 'Composite'],
      rows: [
        ['Stratos Financial', pill('96%', 'green'), pill('92%', 'green'), pill('Low', 'green'), pill('94 · Healthy', 'green')],
        ['Helios Robotics', pill('89%', 'green'), pill('98%', 'green'), pill('None', 'green'), pill('91 · Healthy', 'green')],
        ['Meridian Labs', pill('91%', 'green'), pill('74%', 'amber'), pill('P1 Active', 'red'), pill('82 · Watch', 'amber')],
        ['Vanguard Bio', pill('84%', 'green'), pill('95%', 'green'), pill('Low', 'green'), pill('88 · Healthy', 'green')],
        ['Cobalt AI', pill('72%', 'amber'), pill('88%', 'green'), pill('Med', 'amber'), pill('79 · Watch', 'amber')],
      ].map(r => ({ cells: [`<strong>${r[0]}</strong>`, r[1], r[2], r[3], r[4]] })),
    }),
  }),

  'customers/onboarding': () => appShell({
    area: 'customers', title: 'Customers', sub: 'Enterprise implementations',
    actions: `<div class="btn btn-sm btn-primary">New rollout</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:10px">
      ${[
        ['Vanguard Bio', 'Go-Live Dec 20', 4, ['Kickoff', 'Okta SSO', 'SCIM Sync', 'Staging', 'Prod Cutover']],
        ['Cobalt AI', 'Go-Live Jan 08', 3, ['Kickoff', 'Okta SSO', 'SCIM Sync', 'Staging', 'Prod Cutover']],
        ['Helios Robotics', 'Completed Dec 04', 5, ['Kickoff', 'Okta SSO', 'SCIM Sync', 'Staging', 'Prod Cutover']],
      ].map(([acc, eta, step, stages]) => `
        <div class="card" style="padding:12px 14px">
          <div style="display:flex;justify-content:space-between;margin-bottom:9px"><strong>${acc}</strong><span class="mono muted">${eta} · ${step}/5</span></div>
          <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:6px">
            ${stages.map((s, i) => `<div style="padding:6px 8px;border-radius:6px;text-align:center;font-size:10.5px;background:${i < step ? 'rgba(52,211,153,0.14)' : 'var(--bg-input)'};border:1px solid ${i < step ? 'rgba(52,211,153,0.34)' : 'var(--line)'};color:${i < step ? '#6ee7b7' : 'var(--tx3)'}">${s}</div>`).join('')}
          </div>
        </div>
      `).join('')}
    </div>`,
  }),

  'customers/portal': () => appShell({
    area: 'customers', title: 'Customers', sub: 'Customer portal · Meridian Labs',
    actions: `${pill('Live portal', 'green')}<div class="btn btn-sm">Copy URL</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      <div class="card" style="padding:13px 15px;border-color:rgba(110,155,255,0.34)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div><strong style="font-size:13.5px">Meridian Labs × Acme Core Portal</strong><div class="mono muted" style="font-size:10.5px">portal.acme-core.io/meridian · SSO gated</div></div>
          ${pill('64 portal users', 'accent')}
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;font-size:11px">
          <div style="padding:8px 10px;border-radius:6px;background:var(--bg-input);border:1px solid var(--line)"><div class="dim">Tracked Requests</div><strong>3 active</strong></div>
          <div style="padding:8px 10px;border-radius:6px;background:var(--bg-input);border:1px solid var(--line)"><div class="dim">Next Release</div><strong class="mono">v2.18.4</strong></div>
          <div style="padding:8px 10px;border-radius:6px;background:var(--bg-input);border:1px solid var(--line)"><div class="dim">Status Feed</div><strong style="color:#fcd34d">Degraded</strong></div>
        </div>
      </div>
      ${settingsPanel({ heading: 'Portal visibility', subtitle: 'Control which release and incident signals Meridian Labs sees.', rows: [
        ['Show linked KES-### roadmap status', 'Expose high-level state without internal notes', '<span class="toggle on"></span>'],
        ['Embed 90-day component uptime strip', 'Sync directly from status.acme-core.io', '<span class="toggle on"></span>'],
      ] }).replace('<div class="pad"', '<div')}
    </div>`,
  }),

  'customers/renewals': () => appShell({
    area: 'customers', title: 'Customers', sub: 'Renewal pipeline · Q1–Q2',
    actions: `<div class="btn btn-sm btn-primary">Forecast report</div>`,
    body: denseTable({
      toolbar: `<span class="muted">Upcoming enterprise contract renewals</span><span class="mono" style="color:#6ee7b7">$464k renewing · +18% expansion</span>`,
      headers: ['Account', 'Renewal Date', 'Current ARR', 'Expansion', 'Risk'],
      rows: [
        ['Stratos Financial', 'Feb 15, 2027', '$192k', '+$38k', pill('Low', 'green')],
        ['Meridian Labs', 'Mar 01, 2027', '$148k', '+$24k', pill('Watch · SLA', 'amber')],
        ['Helios Robotics', 'Apr 10, 2027', '$124k', '+$18k', pill('Low', 'green')],
        ['Cobalt AI', 'May 01, 2027', '$48k', '+$16k', pill('Medium', 'amber')],
      ].map(r => ({ cells: [`<strong>${r[0]}</strong>`, `<span class="mono muted">${r[1]}</span>`, `<span class="mono">${r[2]}</span>`, `<span class="mono" style="color:#6ee7b7">${r[3]}</span>`, r[4]] })),
    }),
  }),

  'customers/contacts': () => appShell({
    area: 'customers', title: 'Customers', sub: 'Executive & technical contacts',
    actions: `<div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}Add contact</div>`,
    body: denseTable({
      headers: ['Contact', 'Account', 'Role', 'Channel', 'Last Touch'],
      rows: [
        ['Jordan Reyes', 'Meridian Labs', pill('VP Engineering', 'violet'), '#meridian-kestrel', '12m ago'],
        ['Nadia Chen', 'Stratos Financial', pill('Security Lead', 'amber'), '#stratos-ops', '2h ago'],
        ['Marcus Webb', 'Helios Robotics', pill('Platform Dir', 'accent'), '#helios-release', '1d ago'],
        ['Hanna Lind', 'Vanguard Bio', pill('IT Admin', 'neutral'), '#vanguard-sso', '3d ago'],
      ].map(r => ({ cells: [`<strong>${r[0]}</strong>`, r[1], r[2], `<span class="mono muted">${r[3]}</span>`, `<span class="mono dim">${r[4]}</span>`] })),
    }),
  }),

  // ---- WORKSPACE (12) ----
  'workspace/members': () => appShell({
    area: 'workspace', title: 'Workspace', sub: 'Members · 8 seats',
    actions: `<div class="btn btn-sm">SCIM synced</div><div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}Invite member</div>`,
    body: denseTable({
      toolbar: `<div style="display:flex;gap:6px">${pill('All (8)', 'accent')}${pill('Admins (2)', 'neutral')}${pill('Engineers (4)', 'neutral')}${pill('Viewers (2)', 'amber')}</div><span class="mono muted">100% 2FA enforced</span>`,
      headers: ['Member', 'Role', 'Teams', '2FA', 'Last Active'],
      rows: [
        ['AL', '#253555', 'Alex Lin', 'Owner', 'Core · Releases', 'Passkey', 'Online'],
        ['ER', '#3b2e5a', 'Elena Rostova', 'Admin', 'Incidents · Customers', 'Okta SSO', '2m ago'],
        ['DP', '#2d3f63', 'Devon Park', 'Admin', 'Infra · Releases', 'Passkey', '4m ago'],
        ['PN', '#1f3d38', 'Priya Nair', 'Engineer', 'Security · Webhooks', 'Okta SSO', '9m ago'],
        ['SP', '#3d2c1f', 'Samir Patel', 'Engineer', 'Database SRE', 'Okta SSO', '14m ago'],
        ['ML', '#3b2e5a', 'Maya Lin', 'Viewer', 'Security Audit', 'Okta SSO', '18m ago'],
      ].map(([ini, bg, n, role, tm, fa, act]) => ({
        cells: [
          `<span style="display:inline-flex;align-items:center;gap:8px">${avatar(ini, bg, '#eef2ff', 20)}<strong>${n}</strong></span>`,
          pill(role, role === 'Viewer' ? 'amber' : role === 'Owner' || role === 'Admin' ? 'accent' : 'neutral'),
          `<span class="muted">${tm}</span>`, pill(fa, 'green'), `<span class="mono dim">${act}</span>`,
        ],
      })),
    }),
  }),

  'workspace/roles': () => appShell({
    area: 'workspace', title: 'Workspace', sub: 'RBAC permissions matrix',
    actions: `<div class="btn btn-sm">Audit changes</div>`,
    body: denseTable({
      toolbar: `<span class="muted">Role-based access control · Viewers are strictly read-only across issues and deployments</span>`,
      headers: ['Capability', 'Owner', 'Admin', 'Engineer', 'Viewer'],
      rows: [
        ['View issues, releases &amp; RFCs', true, true, true, true],
        ['Edit &amp; delete issues (KES-###)', true, true, true, false],
        ['Approve RFCs &amp; promote staging', true, true, true, false],
        ['Execute production rollbacks', true, true, false, false],
        ['Manage SSO, SCIM &amp; API tokens', true, true, false, false],
        ['Update workspace branding &amp; retention', true, false, false, false],
      ].map(([cap, ...flags]) => ({
        cells: [`<strong>${cap}</strong>`, ...flags.map(ok => ok ? icon('check', 14, '#34d399') : `<span class="dim">—</span>`)],
      })),
    }),
  }),

  'workspace/sso': () => appShell({
    area: 'workspace', title: 'Workspace', sub: 'SAML 2.0 SSO configuration',
    actions: `${pill('Okta Verified', 'green')}<div class="btn btn-sm btn-primary">Test connection</div>`,
    body: settingsPanel({
      heading: 'Identity Provider · Okta Enterprise',
      subtitle: 'Single Sign-On is enforced for all Acme Core workspace members.',
      rows: [
        ['Entity ID / Issuer', 'Configured in Okta SAML app settings', '<span class="mono muted">urn:kestrel:saml:acme-core</span>'],
        ['X.509 Certificate Fingerprint', 'Valid until Nov 2027 · SHA-256', pill('Verified · 9f:4c:2a:1e', 'green')],
        ['Enforce SAML SSO', 'Require IdP authentication for web and CLI sessions', '<span class="toggle on"></span>'],
        ['Session Lifetime', 'Automatic re-authentication interval', '<div class="input" style="width:120px;height:26px"><span>12 hours</span></div>'],
      ],
    }),
  }),

  'workspace/scim': () => appShell({
    area: 'workspace', title: 'Workspace', sub: 'SCIM 2.0 directory sync',
    actions: `${pill('Healthy · 4m ago', 'green')}<div class="btn btn-sm btn-primary">Sync now</div>`,
    body: `<div class="pad" style="display:flex;flex-direction:column;gap:11px">
      ${kpiStrip([['Synced Users', '8', '0 conflicts', '#6ee7b7'], ['Mapped Groups', '4', 'Okta SCIM 2.0', '#9ec0ff'], ['Last Sync', '4m ago', '340ms', 'var(--tx)']])}
      <div class="card" style="overflow:hidden">
        ${denseTable({
          headers: ['Okta Group', 'Kestrel Role', 'Members', 'Auto-deprovision'],
          rows: [
            ['eng-platform-admins', pill('Admin', 'accent'), '2', pill('Enabled', 'green')],
            ['eng-core-builders', pill('Engineer', 'neutral'), '4', pill('Enabled', 'green')],
            ['sec-audit-observers', pill('Viewer', 'amber'), '2', pill('Enabled', 'green')],
          ].map(r => ({ cells: [`<span class="mono">${r[0]}</span>`, r[1], `<span class="mono">${r[2]}</span>`, r[3]] })),
        })}
      </div>
    </div>`,
  }),

  'workspace/tokens': () => appShell({
    area: 'workspace', title: 'Workspace', sub: 'API & service tokens',
    actions: `<div class="btn btn-sm btn-primary">${icon('plus', 12, '#090d16')}Generate token</div>`,
    body: denseTable({
      toolbar: `<span class="muted">Scoped personal and CI tokens · 90-day rotation recommended</span>`,
      headers: ['Token Name', 'Prefix', 'Scopes', 'Last Used', 'Action'],
      rows: [
        ['ci-deploy-prod', 'kst_live_9f4c…', 'deployments:write, checks:read', '4m ago', '<span class="btn btn-sm btn-danger-soft">Revoke</span>'],
        ['terraform-provider', 'kst_live_4e7a…', 'envs:write, flags:write', '2h ago', '<span class="btn btn-sm btn-danger-soft">Revoke</span>'],
        ['local-dev-cli', 'kst_user_7b1d…', 'issues:read, logs:read', '18m ago', '<span class="btn btn-sm btn-danger-soft">Revoke</span>'],
      ].map(r => ({ cells: [`<strong>${r[0]}</strong>`, `<span class="mono muted">${r[1]}</span>`, `<span class="mono dim">${r[2]}</span>`, `<span class="mono muted">${r[3]}</span>`, r[4]] })),
    }),
  }),

  'workspace/oauth-apps': () => appShell({
    area: 'workspace', title: 'Workspace', sub: 'Connected OAuth applications',
    actions: `<div class="btn btn-sm">Review scopes</div>`,
    body: `<div class="pad" style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      ${[
        ['GitHub Deploy Bot', 'issues:read · deployments:write', 'Verified · 3 repos', 'green'],
        ['Slack Incident Bridge', 'incidents:write · alerts:read', 'Verified · 3 channels', 'green'],
        ['Datadog Telemetry Sync', 'metrics:read · canary:read', 'Verified · Live', 'green'],
        ['PagerDuty Escalations', 'oncall:read · incidents:write', 'Verified · 2 policies', 'green'],
      ].map(([n, sc, meta, tone]) => `
        <div class="card" style="padding:13px;display:flex;flex-direction:column;gap:8px">
          <div style="display:flex;justify-content:space-between;align-items:center"><strong>${n}</strong>${pill('Connected', tone)}</div>
          <div class="mono muted" style="font-size:10.5px">${sc}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px"><span class="dim" style="font-size:11px">${meta}</span><span class="btn btn-sm">Configure</span></div>
        </div>
      `).join('')}
    </div>`,
  }),

  'workspace/audit-log': () => appShell({
    area: 'workspace', title: 'Workspace', sub: 'Security audit log',
    actions: `<div class="btn btn-sm">Filter events</div><div class="btn btn-sm btn-primary">${icon('download', 12, '#090d16')}Export CSV</div>`,
    body: denseTable({
      toolbar: `<span class="muted">Immutable 365-day security ledger · UTC timestamps</span>${pill('SOC 2 Ready', 'green')}`,
      headers: ['Timestamp', 'Actor', 'Action', 'Target', 'IP / Region'],
      rows: [
        ['18:34:12 UTC', 'Devon Park', 'release.canary.halted', 'v2.18.4-rc.9', 'us-east-1'],
        ['18:19:04 UTC', 'Samir Patel', 'rfc.revision.published', 'RFC-042 v14', 'us-west-2'],
        ['18:11:48 UTC', 'Maya Lin', 'member.invite.accepted', 'role:Viewer', 'us-east-1'],
        ['17:42:19 UTC', 'Alex Lin', 'token.rotated', 'ci-deploy-prod', 'us-west-2'],
        ['16:55:01 UTC', 'Elena Rostova', 'sso.policy.verified', 'Okta SAML 2.0', 'eu-west-1'],
      ].map(r => ({ cells: [`<span class="mono dim">${r[0]}</span>`, `<strong>${r[1]}</strong>`, `<span class="mono" style="color:#9ec0ff">${r[2]}</span>`, `<span class="mono muted">${r[3]}</span>`, `<span class="mono dim">${r[4]}</span>`] })),
    }),
  }),

  'workspace/sessions': () => appShell({
    area: 'workspace', title: 'Workspace', sub: 'Active sessions',
    actions: `<div class="btn btn-sm btn-danger-soft">Revoke all others</div>`,
    body: denseTable({
      toolbar: `<span class="muted">3 active authenticated sessions for Alex Lin</span>`,
      headers: ['Device &amp; Client', 'Auth Method', 'Location', 'Last Seen', 'Action'],
      rows: [
        ['macOS · Chrome 131 (Current)', pill('Passkey', 'green'), 'San Francisco, US', 'Active now', pill('Current', 'accent')],
        ['Darwin arm64 · kestrel-cli 2.4.1', pill('Device OAuth', 'accent'), 'San Francisco, US', '11m ago', '<span class="btn btn-sm">Revoke</span>'],
        ['iOS 19 · Kestrel Mobile', pill('Okta SSO', 'neutral'), 'San Francisco, US', '3h ago', '<span class="btn btn-sm">Revoke</span>'],
      ].map(r => ({ cells: [`<strong>${r[0]}</strong>`, r[1], `<span class="muted">${r[2]}</span>`, `<span class="mono dim">${r[3]}</span>`, r[4]] })),
    }),
  }),

  // FAILURE 1: workspace/branding (Visual + Brand: approved #6E9BFF Inter vs candidate #FF8A4C orange Georgia serif across top bar and CTA)
  'workspace/branding': (variant) => {
    const mismatch = variant === 'candidate'
    const accent = mismatch ? '#FF8A4C' : '#6E9BFF'
    const fontHead = mismatch ? "Georgia, 'Liberation Serif', 'Nimbus Roman', 'DejaVu Serif', serif" : "'Inter', system-ui, sans-serif"
    const ctaStyle = mismatch
      ? `background:#FF8A4C;border-color:#FF8A4C;color:#140904;font-family:${fontHead};font-weight:700`
      : `background:#6E9BFF;border-color:#6E9BFF;color:#090d16;font-family:${fontHead};font-weight:600`
    const swatches = [
      ['Cobalt (Approved)', '#6E9BFF', !mismatch],
      ['Indigo', '#8B7CFF', false],
      ['Emerald', '#34D399', false],
      ['Ember Orange', '#FF8A4C', mismatch],
    ]
    return appShell({
      area: 'workspace',
      title: 'Workspace Branding',
      sub: 'Appearance &amp; Brand Tokens',
      accentColor: accent,
      styleOverride: `--accent:${accent};--font-head:${fontHead};`,
      actions: `<div class="btn btn-sm" style="${ctaStyle}">Save branding</div>`,
      body: `<div class="pad" style="display:flex;flex-direction:column;gap:12px">
        <div class="card" style="padding:14px 15px;border-color:${mismatch ? 'rgba(255,138,76,0.45)' : 'rgba(110,155,255,0.34)'}">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
            <div>
              <div style="font-family:${fontHead};font-size:15.5px;font-weight:600;color:${mismatch ? '#ffd5be' : 'var(--tx)'}">Acme Core · Live Header Preview</div>
              <div class="muted" style="font-size:11px;margin-top:2px">Applied across top navigation, active workspace tabs, and primary actions</div>
            </div>
            <span class="mono" style="padding:3px 8px;border-radius:6px;background:${accent}26;border:1px solid ${accent}66;color:${accent}">${mismatch ? '#FF8A4C · Georgia' : '#6E9BFF · Inter'}</span>
          </div>
          <div style="padding:10px 13px;border-radius:8px;background:#0d0f15;border:1px solid ${accent}55;display:flex;align-items:center;justify-content:space-between">
            <div style="display:flex;align-items:center;gap:9px">
              ${kestrelMark(20, accent)}
              <span style="font-family:${fontHead};font-size:14px;font-weight:600;color:${accent}">Acme Core Operations</span>
              <span style="padding:2px 7px;border-radius:999px;font-size:10px;background:${accent}24;color:${accent}">Production</span>
            </div>
            <div class="btn btn-sm" style="${ctaStyle}">New release</div>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1.2fr 1fr;gap:11px">
          <div class="card" style="padding:13px 14px">
            <div style="font-family:${fontHead};font-weight:600;font-size:12.5px;margin-bottom:9px">Accent color token</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
              ${swatches.map(([label, hex, sel]) => `
                <div style="padding:8px 10px;border-radius:7px;background:var(--bg-input);border:1px solid ${sel ? hex : 'var(--line)'};display:flex;align-items:center;gap:8px">
                  <span style="width:14px;height:14px;border-radius:4px;background:${hex};flex-shrink:0"></span>
                  <div><div style="font-size:11px;font-weight:500">${label}</div><div class="mono dim" style="font-size:9.5px">${hex}</div></div>
                </div>
              `).join('')}
            </div>
          </div>
          <div class="card" style="padding:13px 14px;display:flex;flex-direction:column;gap:9px">
            <div style="font-family:${fontHead};font-weight:600;font-size:12.5px">Heading typography</div>
            <div style="padding:9px 10px;border-radius:7px;background:var(--bg-input);border:1px solid ${!mismatch ? '#6E9BFF' : 'var(--line)'}">
              <div style="font-family:'Inter',sans-serif;font-weight:600">Inter (Approved sans)</div>
              <div class="dim" style="font-size:10.5px">Dense geometric UI headings</div>
            </div>
            <div style="padding:9px 10px;border-radius:7px;background:var(--bg-input);border:1px solid ${mismatch ? '#FF8A4C' : 'var(--line)'}">
              <div style="font-family:Georgia,'Liberation Serif',serif;font-weight:600">Georgia (Editorial serif)</div>
              <div class="dim" style="font-size:10.5px">Classic serif display headings</div>
            </div>
          </div>
        </div>
      </div>`,
    })
  },

  'workspace/notifications': () => appShell({
    area: 'workspace', title: 'Workspace', sub: 'Notification routing rules',
    actions: `<div class="btn btn-sm btn-primary">Save rules</div>`,
    body: denseTable({
      toolbar: `<span class="muted">Default workspace notification matrix across channels</span>`,
      headers: ['Event', 'In-app', 'Slack', 'Email', 'Pager'],
      rows: [
        ['SEV-1 incident declared', true, true, true, true],
        ['Production canary auto-halted', true, true, true, true],
        ['RFC approval requested', true, true, false, false],
        ['Enterprise SLA at risk (< 30m)', true, true, true, false],
        ['RBAC role or SSO policy updated', true, false, true, false],
      ].map(([ev, ...chs]) => ({
        cells: [`<strong>${ev}</strong>`, ...chs.map(on => `<span class="toggle ${on ? 'on' : ''}"></span>`)],
      })),
    }),
  }),

  'workspace/retention': () => appShell({
    area: 'workspace', title: 'Workspace', sub: 'Data retention & compliance',
    actions: `${pill('Legal Hold: Off', 'neutral')}<div class="btn btn-sm btn-primary">Save policy</div>`,
    body: settingsPanel({
      heading: 'Retention windows',
      subtitle: 'Automated lifecycle pruning compliant with SOC 2 Type II controls.',
      rows: [
        ['Security audit logs', 'Immutable ledger of auth, RBAC, and release approvals', '<div class="input" style="width:130px;height:26px"><span class="mono">365 days</span></div>'],
        ['Deployment build logs', 'Raw compiler, test, and canary smoke logs', '<div class="input" style="width:130px;height:26px"><span class="mono">90 days</span></div>'],
        ['Preview visual snapshots', 'PR build screenshots and diff artifacts', '<div class="input" style="width:130px;height:26px"><span class="mono">30 days</span></div>'],
        ['Incident timelines &amp; postmortems', 'Retained for reliability trend analysis', '<div class="input" style="width:130px;height:26px"><span class="mono">730 days</span></div>'],
      ],
    }),
  }),

  'workspace/general': () => appShell({
    area: 'workspace', title: 'Workspace', sub: 'General settings',
    actions: `<div class="btn btn-sm btn-primary">Save changes</div>`,
    body: settingsPanel({
      heading: 'Acme Core workspace profile',
      subtitle: 'Core identifiers, timezone defaults, and issue prefix configuration.',
      rows: [
        ['Workspace name', 'Displayed in sidebar switcher and outbound notifications', '<div class="input" style="width:210px;height:28px"><span>Acme Core</span></div>'],
        ['Workspace URL slug', 'Used for SSO callbacks and internal permalinks', '<div class="input" style="width:210px;height:28px"><span class="mono">kestrel.app/acme-core</span></div>'],
        ['Issue key prefix', 'Sequential identifier for tracked engineering issues', '<div class="input" style="width:210px;height:28px"><span class="mono">KES (next: KES-427)</span></div>'],
        ['Default timezone', 'Applied to schedules, digests, and CSV exports', '<div class="input" style="width:210px;height:28px"><span class="mono">UTC (Coordinated Universal)</span></div>'],
      ],
    }),
  }),
}

// ---------------- SCREEN CATALOG, METADATA & 24 CROSS-AREA JOURNEYS ----------------

const SCREEN_LABELS = {
  'auth/sign-in': 'Sign in',
  'auth/sso': 'Enterprise SSO',
  'auth/passkey': 'Passkey prompt',
  'auth/magic-link': 'Magic link',
  'auth/mfa': 'MFA challenge',
  'auth/session-expired': 'Session expired',
  'auth/reset-password': 'Reset password',
  'auth/invite-accept': 'Accept workspace invite',
  'auth/device-approve': 'Approve CLI device',
  'auth/oauth-consent': 'OAuth consent',
  'onboarding/welcome': 'Welcome',
  'onboarding/create-workspace': 'Create workspace',
  'onboarding/connect-github': 'Connect GitHub',
  'onboarding/import-issues': 'Import issues',
  'onboarding/connect-slack': 'Connect Slack',
  'onboarding/invite-team': 'Invite team',
  'onboarding/workflow-template': 'Workflow template',
  'onboarding/environments': 'Deploy environments',
  'onboarding/checklist': 'Setup checklist',
  'onboarding/ready': 'Workspace ready',
  'inbox/all': 'All inbox',
  'inbox/mentions': 'Mentions',
  'inbox/assigned': 'Assigned queue',
  'inbox/triage-drawer': 'Triage inspector drawer',
  'inbox/snoozed': 'Snoozed items',
  'inbox/filters': 'Inbox filters',
  'inbox/thread': 'Notification thread',
  'inbox/saved-views': 'Saved inbox views',
  'inbox/shortcuts': 'Keyboard shortcuts',
  'inbox/digest': 'Daily digest',
  'inbox/bulk-triage': 'Bulk triage',
  'inbox/activity': 'Activity stream',
  'issues/list': 'Issues list',
  'issues/board': 'Issues board',
  'issues/detail': 'Issue detail KES-418',
  'issues/sub-issues': 'Sub-issues',
  'issues/cycle': 'Cycle 24 burndown',
  'issues/roadmap': 'Release roadmap',
  'issues/triage': 'Issue triage',
  'issues/create': 'Create issue',
  'issues/labels': 'Issue labels',
  'issues/templates': 'Issue templates',
  'issues/linked-prs': 'Linked pull requests',
  'issues/blockers': 'Release blockers',
  'issues/search': 'Search issues',
  'issues/archive': 'Archived issues',
  'releases/deployments': 'Deployments',
  'releases/detail': 'Deployment detail',
  'releases/build-logs': 'Build logs',
  'releases/environments': 'Release environments',
  'releases/diff': 'Release diff',
  'releases/rollback': 'Rollback confirmation',
  'releases/feature-flags': 'Feature flags',
  'releases/canary': 'Canary telemetry',
  'releases/domains': 'Edge domains',
  'releases/env-vars': 'Environment variables',
  'releases/preview-comments': 'Preview comments',
  'releases/webhooks': 'Deploy webhooks',
  'releases/cache': 'Edge cache',
  'releases/notes': 'Release notes',
  'incidents/active': 'Active incidents',
  'incidents/war-room': 'Incident war room',
  'incidents/timeline': 'Incident timeline',
  'incidents/alerts': 'Alert monitors',
  'incidents/on-call': 'On-call schedule',
  'incidents/escalations': 'Escalation policies',
  'incidents/postmortem': 'Incident postmortem',
  'incidents/status-page': 'Public status page',
  'incidents/subscribers': 'Status subscribers',
  'incidents/runbooks': 'SRE runbooks',
  'incidents/sla': 'Enterprise SLA',
  'incidents/metrics': 'Reliability metrics',
  'docs/home': 'Docs home',
  'docs/editor': 'Spec editor',
  'docs/rfc-review': 'RFC-042 review',
  'docs/comments': 'Review comments',
  'docs/history': 'Revision history',
  'docs/api-reference': 'API reference',
  'docs/changelog': 'Product changelog',
  'docs/templates': 'Doc templates',
  'docs/share-modal': 'Share permissions',
  'docs/embeds': 'Live embeds',
  'docs/search': 'Search docs',
  'docs/export': 'Export bundle',
  'customers/accounts': 'Customer accounts',
  'customers/detail': 'Account detail',
  'customers/tickets': 'Support tickets',
  'customers/conversation': 'Ticket conversation',
  'customers/sla-breaches': 'SLA breaches',
  'customers/requests': 'Feature requests',
  'customers/telemetry': 'Account telemetry',
  'customers/health': 'Customer health',
  'customers/onboarding': 'Enterprise rollouts',
  'customers/portal': 'Customer portal',
  'customers/renewals': 'Renewal pipeline',
  'customers/contacts': 'Account contacts',
  'workspace/members': 'Workspace members',
  'workspace/roles': 'Role permissions',
  'workspace/sso': 'SAML SSO config',
  'workspace/scim': 'SCIM directory sync',
  'workspace/tokens': 'API tokens',
  'workspace/oauth-apps': 'OAuth apps',
  'workspace/audit-log': 'Security audit log',
  'workspace/sessions': 'Active sessions',
  'workspace/branding': 'Workspace branding',
  'workspace/notifications': 'Notification rules',
  'workspace/retention': 'Data retention',
  'workspace/general': 'General settings',
}

const VARIANT_SCREENS = new Set([
  'releases/rollback',
  'workspace/branding',
  'inbox/triage-drawer',
  'issues/detail',
  'incidents/active',
  'docs/rfc-review',
  'issues/board',
  'releases/detail',
  'incidents/status-page',
  'onboarding/ready',
])

const CHECKPOINT_META = {
  'workspace/branding': {
    candidate: { brand: { colors: ['rgb(255, 138, 76)'], fonts: ['Georgia'], logos: ['Kestrel'] } },
    baseline: { brand: { colors: ['rgb(110, 155, 255)'], fonts: ['Inter'], logos: ['Kestrel'] } },
  },
  'inbox/triage-drawer': {
    candidate: { motion: [{ target: '.triage-drawer', property: 'transform', durationMs: 920, easing: 'linear' }] },
    baseline: { motion: [{ target: '.triage-drawer', property: 'transform', durationMs: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' }] },
  },
  'releases/detail': {
    candidate: { brand: { colors: ['rgb(139, 124, 255)'], fonts: ['Inter'], logos: ['Kestrel'] } },
    baseline: { brand: { colors: ['rgb(110, 155, 255)'], fonts: ['Inter'], logos: ['Kestrel'] } },
  },
  'incidents/status-page': {
    candidate: { motion: [{ target: '.uptime-tooltip', property: 'opacity', durationMs: 140, easing: 'cubic-bezier(0.2, 0, 0, 1)' }] },
    baseline: { motion: [{ target: '.uptime-tooltip', property: 'opacity', durationMs: 240, easing: 'ease' }] },
  },
}

const FAILURE_ERRORS = [
  'Rollback confirmation modal overflow: Input and Confirm rollback button clipped by 168px\nExpected: Confirmation controls fit inside modal footer',
  'Header accent and heading font do not match approved brand tokens\nExpected: rgb(110, 155, 255) · Inter\nObserved: rgb(255, 138, 76) · Georgia',
  'Drawer transition timing mismatch: expected 180ms cubic-bezier(0.2, 0, 0, 1), observed 920ms linear\nDrawer still overlapping triage list at 400ms',
  'expect.toHaveText failed\nlocator: getByTestId("issue-toolbar-role-state")\nexpected: text "Read-only toolbar for viewer"\nobserved: text "Edit and Delete controls enabled" (match count 1)',
  'expect.toHaveText failed\nlocator: getByTestId("sev1-count")\nexpected: text "2 active SEV-1 incidents"\nobserved: text "0 active SEV-1 incidents" (match count 1)',
  'Inline review pane overlap: Comment rail covers SQL diff and Approve RFC button by 142px\nExpected: Comment rail docks clear of spec prose',
]

const FLOWS = [
  {
    id: 'production-rollback', name: 'Production rollback',
    steps: [
      ['inbox/all'],
      ['issues/list', 'Open active issues'],
      ['releases/deployments', 'Check deployments'],
      ['releases/environments', 'Inspect production environment'],
      ['releases/build-logs', 'Inspect build logs'],
      ['releases/diff', 'Compare release diff'],
      ['releases/canary', 'Inspect canary telemetry'],
      ['releases/notes', 'Review release notes'],
      ['releases/rollback', 'Open rollback confirmation'],
    ],
  },
  {
    id: 'workspace-branding', name: 'Workspace branding',
    steps: [
      ['inbox/all'],
      ['workspace/general', 'Open workspace settings'],
      ['workspace/notifications', 'Review notification rules'],
      ['workspace/retention', 'Inspect retention policy'],
      ['workspace/branding', 'Open appearance branding'],
    ],
  },
  {
    id: 'triage-detail-drawer', name: 'Triage detail drawer',
    steps: [
      ['inbox/all'],
      ['inbox/mentions', 'Open mentions'],
      ['inbox/assigned', 'Open assigned queue'],
      ['inbox/filters', 'Configure triage filters'],
      ['inbox/saved-views', 'Select P1 triage view'],
      ['inbox/triage-drawer', 'Open triage inspector'],
    ],
  },
  {
    id: 'viewer-issue-permissions', name: 'Viewer issue permissions',
    steps: [
      ['workspace/members'],
      ['workspace/roles', 'Inspect role permissions'],
      ['auth/invite-accept', 'Accept workspace invite'],
      ['issues/list', 'Browse team issues'],
      ['issues/search', 'Search KES-418'],
      ['issues/detail', 'Open KES-418 detail'],
    ],
  },
  {
    id: 'sev1-incident-filter', name: 'SEV-1 incident filter',
    steps: [
      ['inbox/all'],
      ['incidents/alerts', 'Open firing alerts'],
      ['incidents/on-call', 'Check on-call schedule'],
      ['incidents/escalations', 'Review escalation policy'],
      ['incidents/runbooks', 'Open Postgres runbook'],
      ['incidents/active', 'Filter SEV-1 incidents'],
    ],
  },
  {
    id: 'rfc-spec-review', name: 'RFC spec review',
    steps: [
      ['docs/home'],
      ['docs/search', 'Search schema migration RFC'],
      ['docs/templates', 'Compare RFC template'],
      ['docs/editor', 'Open draft specification'],
      ['docs/history', 'Inspect revision history'],
      ['docs/rfc-review', 'Open RFC-042 review'],
    ],
  },
  {
    id: 'workspace-onboarding', name: 'Workspace onboarding',
    steps: [
      ['auth/sign-in'],
      ['auth/magic-link', 'Send magic link'],
      ['onboarding/welcome', 'Start onboarding'],
      ['onboarding/create-workspace', 'Name Acme Core workspace'],
      ['onboarding/connect-github', 'Connect GitHub org'],
      ['onboarding/import-issues', 'Import open issues'],
      ['onboarding/checklist', 'Review setup checklist'],
      ['onboarding/ready', 'Finish launch checklist'],
      ['inbox/all', 'Enter workspace inbox'],
    ],
  },
  {
    id: 'sso-team-setup', name: 'SSO team setup',
    steps: [
      ['auth/sign-in'],
      ['auth/sso', 'Continue with Okta SSO'],
      ['auth/mfa', 'Verify authenticator code'],
      ['onboarding/welcome', 'Continue workspace setup'],
      ['onboarding/connect-slack', 'Connect Slack alerts'],
      ['onboarding/invite-team', 'Invite engineering team'],
      ['onboarding/workflow-template', 'Choose release workflow'],
      ['onboarding/environments', 'Configure deploy targets'],
      ['onboarding/checklist', 'Confirm team checklist'],
      ['onboarding/ready', 'Finish launch checklist'],
    ],
  },
  {
    id: 'session-recovery-passkey', name: 'Session recovery and passkey',
    steps: [
      ['auth/session-expired'],
      ['auth/sign-in', 'Return to sign in'],
      ['auth/reset-password', 'Reset account password'],
      ['auth/mfa', 'Confirm recovery code'],
      ['auth/passkey', 'Register hardware passkey'],
      ['auth/device-approve', 'Approve CLI device'],
      ['auth/oauth-consent', 'Authorize deploy app'],
      ['inbox/all', 'Resume workspace session'],
    ],
  },
  {
    id: 'inbox-bulk-triage', name: 'Inbox bulk triage',
    steps: [
      ['inbox/all'],
      ['inbox/thread', 'Open deployment thread'],
      ['inbox/snoozed', 'Check snoozed items'],
      ['inbox/bulk-triage', 'Select batch notifications'],
      ['inbox/shortcuts', 'Open keyboard shortcuts'],
      ['inbox/digest', 'Preview daily digest'],
      ['inbox/activity', 'Inspect team activity'],
      ['issues/triage', 'Promote to issue triage'],
    ],
  },
  {
    id: 'cycle-planning-board', name: 'Cycle planning board',
    steps: [
      ['issues/list'],
      ['issues/create', 'Create release issue'],
      ['issues/templates', 'Apply follow-up template'],
      ['issues/sub-issues', 'Break down sub-issues'],
      ['issues/labels', 'Assign priority labels'],
      ['issues/cycle', 'Add to Cycle 24'],
      ['issues/board', 'Switch to board view'],
      ['issues/roadmap', 'Align quarterly roadmap'],
      ['releases/deployments', 'View linked deployments'],
    ],
  },
  {
    id: 'release-pr-blockers', name: 'Release PR blockers',
    steps: [
      ['issues/triage'],
      ['issues/linked-prs', 'Inspect linked pull requests'],
      ['issues/blockers', 'Check release blockers'],
      ['issues/board', 'Review blocked column'],
      ['issues/archive', 'Archive superseded issues'],
      ['releases/detail', 'Inspect release candidate'],
      ['releases/diff', 'Audit commit diff'],
    ],
  },
  {
    id: 'canary-feature-rollout', name: 'Canary feature rollout',
    steps: [
      ['releases/deployments'],
      ['releases/detail', 'Open deployment detail'],
      ['releases/feature-flags', 'Inspect rollout flags'],
      ['releases/canary', 'Monitor canary traffic'],
      ['releases/domains', 'Verify edge domains'],
      ['releases/env-vars', 'Audit environment variables'],
      ['releases/cache', 'Purge edge cache'],
      ['releases/notes', 'Publish release notes'],
      ['docs/changelog', 'Sync public changelog'],
    ],
  },
  {
    id: 'preview-webhook-checks', name: 'Preview and webhook checks',
    steps: [
      ['releases/environments'],
      ['releases/preview-comments', 'Review preview comments'],
      ['releases/build-logs', 'Inspect preview build logs'],
      ['releases/webhooks', 'Verify deploy webhooks'],
      ['releases/detail', 'Check staging deployment'],
      ['issues/linked-prs', 'Return to linked PRs'],
      ['inbox/activity', 'Check deployment feed'],
    ],
  },
  {
    id: 'incident-war-room', name: 'Incident war room',
    steps: [
      ['incidents/alerts'],
      ['incidents/war-room', 'Join SEV-1 war room'],
      ['incidents/timeline', 'Open incident timeline'],
      ['incidents/runbooks', 'Run failover checklist'],
      ['releases/feature-flags', 'Disable degraded flag'],
      ['incidents/status-page', 'Post status page update'],
      ['incidents/subscribers', 'Notify status subscribers'],
      ['incidents/postmortem', 'Draft blameless postmortem'],
    ],
  },
  {
    id: 'reliability-sla-review', name: 'Reliability SLA review',
    steps: [
      ['incidents/status-page'],
      ['incidents/sla', 'Inspect quarterly SLA'],
      ['incidents/metrics', 'Analyze MTTR metrics'],
      ['incidents/postmortem', 'Review action items'],
      ['incidents/escalations', 'Tune paging policies'],
      ['incidents/on-call', 'Rebalance on-call rotation'],
      ['issues/create', 'File reliability follow-up'],
    ],
  },
  {
    id: 'docs-collaboration-export', name: 'Docs collaboration and export',
    steps: [
      ['docs/home'],
      ['docs/editor', 'Edit verification protocol'],
      ['docs/comments', 'Resolve inline comments'],
      ['docs/embeds', 'Embed live latency chart'],
      ['docs/share-modal', 'Configure share permissions'],
      ['docs/export', 'Export markdown bundle'],
      ['docs/api-reference', 'Verify API schema docs'],
      ['docs/changelog', 'Link documentation release'],
    ],
  },
  {
    id: 'api-docs-customer-portal', name: 'API docs to customer portal',
    steps: [
      ['docs/api-reference'],
      ['docs/search', 'Search webhook payloads'],
      ['docs/embeds', 'Preview interactive embed'],
      ['customers/portal', 'Open customer portal'],
      ['customers/requests', 'Review feature requests'],
      ['issues/roadmap', 'Link customer demand'],
      ['docs/changelog', 'Publish customer update'],
    ],
  },
  {
    id: 'customer-escalation-sla', name: 'Customer escalation and SLA',
    steps: [
      ['customers/accounts'],
      ['customers/detail', 'Open Meridian Labs account'],
      ['customers/tickets', 'Inspect priority tickets'],
      ['customers/conversation', 'Reply in support thread'],
      ['customers/sla-breaches', 'Audit SLA breach risk'],
      ['customers/telemetry', 'Inspect account telemetry'],
      ['incidents/war-room', 'Escalate to war room'],
      ['incidents/timeline', 'Open incident timeline'],
      ['customers/conversation', 'Send mitigation update'],
    ],
  },
  {
    id: 'customer-health-renewals', name: 'Customer health and renewals',
    steps: [
      ['customers/accounts'],
      ['customers/health', 'Inspect health scores'],
      ['customers/onboarding', 'Check enterprise rollout'],
      ['customers/renewals', 'Review Q1 renewals'],
      ['customers/contacts', 'Verify executive sponsors'],
      ['customers/detail', 'Open renewal summary'],
      ['customers/requests', 'Check committed roadmap'],
      ['issues/cycle', 'Verify delivery cycle'],
      ['issues/board', 'Switch to board view'],
    ],
  },
  {
    id: 'workspace-identity-scim', name: 'Workspace identity and SCIM',
    steps: [
      ['workspace/members'],
      ['workspace/roles', 'Inspect role permissions'],
      ['workspace/sso', 'Configure SAML provider'],
      ['workspace/scim', 'Sync SCIM directory'],
      ['workspace/sessions', 'Inspect active sessions'],
      ['workspace/audit-log', 'Review security audit log'],
      ['workspace/retention', 'Verify log retention'],
      ['workspace/general', 'Confirm workspace slug'],
      ['inbox/all', 'Return to workspace inbox'],
    ],
  },
  {
    id: 'api-tokens-oauth-apps', name: 'API tokens and OAuth apps',
    steps: [
      ['workspace/general'],
      ['workspace/tokens', 'Rotate API token'],
      ['workspace/oauth-apps', 'Inspect OAuth apps'],
      ['workspace/audit-log', 'Verify token audit events'],
      ['releases/webhooks', 'Update signing secret'],
      ['releases/env-vars', 'Sync secret to production'],
      ['releases/deployments', 'Trigger verification deploy'],
      ['releases/detail', 'Open deployment detail'],
    ],
  },
  {
    id: 'cross-team-incident-comms', name: 'Cross-team incident comms',
    steps: [
      ['inbox/all'],
      ['inbox/mentions', 'Open mentions'],
      ['inbox/thread', 'Open outage discussion'],
      ['incidents/status-page', 'Verify public status banner'],
      ['customers/sla-breaches', 'Check enterprise SLA exposure'],
      ['customers/tickets', 'Link affected tickets'],
      ['incidents/postmortem', 'Attach ticket metrics'],
      ['inbox/digest', 'Schedule leadership brief'],
    ],
  },
  {
    id: 'customer-feedback-to-release', name: 'Customer feedback to release',
    steps: [
      ['customers/portal'],
      ['customers/telemetry', 'Inspect adoption telemetry'],
      ['customers/health', 'Correlate account health'],
      ['issues/search', 'Find matching issues'],
      ['issues/sub-issues', 'Check delivery sub-issues'],
      ['releases/preview-comments', 'Review design feedback'],
      ['releases/canary', 'Validate canary cohort'],
      ['releases/notes', 'Review release notes'],
    ],
  },
]

function validateTopology() {
  const allIds = Object.keys(SCREEN_LABELS)
  if (allIds.length !== 108) throw new Error(`Expected 108 screens, got ${allIds.length}`)
  for (const id of allIds) {
    if (!SCREENS[id]) throw new Error(`Missing renderer for ${id}`)
  }
  if (FLOWS.length !== 24) throw new Error(`Expected 24 flows, got ${FLOWS.length}`)
  const actionRe = /^[\p{L}\p{M}\p{N} &'’(),!?+–-]+$/u
  const visited = new Set()
  const edges = new Set()
  const failingScreens = new Set(FLOWS.slice(0, 6).map(f => f.steps.at(-1)[0]))
  FLOWS.forEach((flow, fi) => {
    flow.steps.forEach(([screenId, action], si) => {
      if (!SCREEN_LABELS[screenId]) throw new Error(`Unknown screen ${screenId} in ${flow.id}`)
      if (fi >= 6 && failingScreens.has(screenId)) {
        throw new Error(`Failing screen ${screenId} repeated in passing flow ${flow.id}`)
      }
      visited.add(screenId)
      if (si > 0) {
        if (!action || !actionRe.test(action) || action !== action.trim()) {
          throw new Error(`Invalid action "${action}" in ${flow.id}`)
        }
        edges.add(JSON.stringify([flow.steps[si - 1][0], screenId, action]))
      }
    })
  })
  if (visited.size !== 108) throw new Error(`Only ${visited.size}/108 screens visited`)
  if (edges.size < 140) throw new Error(`Expected >= 140 distinct directed edges, got ${edges.size}`)
}

function deterministicDuration(flowIndex, stepIndex, isBaseline) {
  return 68 + ((flowIndex * 17 + stepIndex * 29 + (isBaseline ? 7 : 0)) % 48)
}

function buildRun({ id, startedAt, isBaseline, screenshots }) {
  const flows = FLOWS.map((def, fi) => {
    const failedFlow = !isBaseline && fi < 6
    const steps = def.steps.map(([screenId, action], si) => {
      const isLast = si === def.steps.length - 1
      const failedStep = failedFlow && isLast
      const label = SCREEN_LABELS[screenId]
      const variant = isBaseline && VARIANT_SCREENS.has(screenId) ? 'baseline' : 'candidate'
      const key = `${screenId}:${variant}`
      const meta = CHECKPOINT_META[screenId]?.[isBaseline ? 'baseline' : 'candidate']
      const checkpoint = {
        name: label,
        screenId,
        ...(si > 0 ? { action } : {}),
        screenshot: screenshots.get(key),
        ...(meta ?? {}),
      }
      return {
        name: label,
        status: failedStep ? 'failed' : 'passed',
        durationMs: deterministicDuration(fi, si, isBaseline),
        ...(failedStep ? { error: FAILURE_ERRORS[fi] } : {}),
        checkpoints: [checkpoint],
      }
    })
    const durationMs = steps.reduce((sum, s) => sum + s.durationMs, 0)
    const status = failedFlow ? 'failed' : 'passed'
    return {
      id: def.id,
      name: def.name,
      status,
      attempts: [{
        status,
        durationMs,
        ...(failedFlow ? { error: FAILURE_ERRORS[fi] } : {}),
        steps,
      }],
    }
  })
  return {
    version: 1,
    id,
    startedAt,
    durationMs: flows.reduce((sum, f) => sum + f.attempts[0].durationMs, 0),
    status: isBaseline ? 'passed' : 'failed',
    project: 'Kestrel',
    browser: 'chromium',
    viewport: { width: 900, height: 600 },
    flows,
  }
}

function readPreviousReferencedHashes() {
  if (!existsSync(fixturePath)) return new Set()
  const found = new Set()
  try {
    JSON.parse(readFileSync(fixturePath, 'utf8'), (key, value) => {
      if (key === 'screenshot' && typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)) {
        found.add(value)
      }
      return value
    })
  } catch {
    return new Set()
  }
  return found
}

function pinApprovedHashes() {
  const verifyPath = join(demoDir, 'verify-fixture.mjs')
  const bytes = readFileSync(fixturePath)
  const historyHash = digest(bytes)
  const { runs, baselineId } = JSON.parse(bytes.toString('utf8'))
  if (!Array.isArray(runs) || runs.length !== 2 || baselineId !== 'kestrel-247' ||
      runs[0]?.id !== 'kestrel-248' || runs[1]?.id !== 'kestrel-247' ||
      runs[0]?.project !== 'Kestrel' || runs[1]?.project !== 'Kestrel') {
    throw new Error('Existing demo/fixture/history.json does not match expected Kestrel runs')
  }
  const candidateHash = digest(JSON.stringify(runs[0]))
  const baselineHash = digest(JSON.stringify(runs[1]))
  let source = readFileSync(verifyPath, 'utf8')
  const replacements = [
    [/(hash:\s*')([0-9a-f]{64}|PENDING_HISTORY_SHA256)(')/, `$1${historyHash}$3`, 'history hash'],
    [/(\['kestrel-248',\s*')([0-9a-f]{64}|PENDING_CANDIDATE_RUN_SHA256)('\])/, `$1${candidateHash}$3`, 'kestrel-248 hash'],
    [/(\['kestrel-247',\s*')([0-9a-f]{64}|PENDING_BASELINE_RUN_SHA256)('\])/, `$1${baselineHash}$3`, 'kestrel-247 hash'],
  ]
  for (const [pattern, replacement, label] of replacements) {
    if (!pattern.test(source)) throw new Error(`Could not locate ${label} literal in verify-fixture.mjs`)
    source = source.replace(pattern, replacement)
  }
  writeFileSync(verifyPath, source)
  console.log('Pinned 3 reviewed Kestrel SHA-256 digests in demo/verify-fixture.mjs:')
  console.log(`  history.json: ${historyHash}`)
  console.log(`  kestrel-248:  ${candidateHash}`)
  console.log(`  kestrel-247:  ${baselineHash}`)
}

async function generateFixture() {
  validateTopology()
  mkdirSync(dirname(fixturePath), { recursive: true })
  mkdirSync(assetsDir, { recursive: true })
  const previousHashes = readPreviousReferencedHashes()

  const targets = []
  for (const screenId of Object.keys(SCREEN_LABELS)) {
    targets.push([screenId, 'candidate'])
    if (VARIANT_SCREENS.has(screenId)) targets.push([screenId, 'baseline'])
  }

  const screenshots = new Map()
  const pngBuffers = new Map()
  const launchOptions = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}
  const browser = await chromium.launch(launchOptions)
  try {
    const context = await browser.newContext({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 1 })
    const page = await context.newPage()
    await page.route(/^https?:/, route => route.abort())
    await page.setContent(`<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${BASE_CSS}</style></head><body><div id="app"></div></body></html>`, { waitUntil: 'load' })
    await page.evaluate(() => document.fonts.ready)

    for (const [screenId, variant] of targets) {
      const markup = SCREENS[screenId](variant)
      await page.evaluate(html => {
        document.getElementById('app').innerHTML = html
      }, markup)
      await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))))
      const png = await page.screenshot({ type: 'png', animations: 'disabled' })
      const hash = digest(png)
      screenshots.set(`${screenId}:${variant}`, hash)
      pngBuffers.set(hash, png)
    }
    await page.close()
    await context.close()
  } finally {
    await browser.close()
  }

  if (pngBuffers.size !== 118) {
    throw new Error(`Expected 118 unique PNGs, rendered ${pngBuffers.size}`)
  }

  const candidate = buildRun({ id: 'kestrel-248', startedAt: '2026-12-15T18:40:00Z', isBaseline: false, screenshots })
  const baseline = buildRun({ id: 'kestrel-247', startedAt: '2026-12-15T14:10:00Z', isBaseline: true, screenshots })
  const payload = JSON.stringify({ runs: [candidate, baseline], baselineId: 'kestrel-247' })

  if (/https?:\/\/|\/(?:home|Users|tmp)\/|@|Bearer\s|PRIVATE KEY/i.test(payload)) {
    throw new Error('Generated history failed privacy/credential scan')
  }

  let totalBytes = 0
  for (const [hash, png] of pngBuffers) {
    writeFileSync(join(assetsDir, `${hash}.png`), png)
    totalBytes += png.length
  }
  writeFileSync(fixturePath, payload)

  let removed = 0
  for (const oldHash of previousHashes) {
    if (!pngBuffers.has(oldHash)) {
      const stale = join(assetsDir, `${oldHash}.png`)
      if (existsSync(stale)) {
        unlinkSync(stale)
        removed++
      }
    }
  }

  console.log(`Generated Kestrel fixture: ${pngBuffers.size} PNGs (${(totalBytes / 1024 / 1024).toFixed(2)} MB), removed ${removed} stale PNGs`)
  console.log(`history.json sha256: ${digest(Buffer.from(payload))}`)
  console.log(`kestrel-248 sha256:  ${digest(JSON.stringify(candidate))}`)
  console.log(`kestrel-247 sha256:  ${digest(JSON.stringify(baseline))}`)
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length === 1 && args[0] === '--pin-approved-hashes') {
    pinApprovedHashes()
    return
  }
  if (args.length > 0) {
    throw new Error(`Unsupported arguments: ${args.join(' ')}. Use no arguments to generate, or --pin-approved-hashes after review.`)
  }
  await generateFixture()
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
