// Treningslogg — felles modul (theme + utils + compute)
// Lastes som vanlig JS før mobile.jsx og desktop.jsx, så alle konstanter
// og hjelpefunksjoner er globalt tilgjengelige.

// ─── Daylight-tema ─────────────────────────────────────────────────
// Lys, avrundet, lavendel-aksent. Plus Jakarta Sans i stedet for monospace.
// (Tidligere het det "Steel" — mørkt og firkantet. Konstantnavnet STEEL_FONT
//  beholdes for å unngå widespread rename, men verdien er ny.)
const STEEL_FONT = "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif";

const M = {
  // Overflater
  bg:        '#F4F3FB',  // soft lavendel-bakgrunn
  card:      '#FFFFFF',  // hvite kort
  cardHi:    '#F8F7FC',  // hover/aktiv

  // Tekst
  ink:       '#232136',  // mørk lesetekst
  inkSoft:   '#54506A',  // sekundær tekst
  mid:       '#8A86A0',  // dempet
  dim:       '#B4B0C6',  // veldig dempet

  // Linjer / skiller
  rule:      '#ECEAF4',
  ruleHi:    '#DEDBEC',

  // Primær aksent (lavendel) + bakgrunn-tinter
  accent:    '#7B6EF6',
  accentBg:  'rgba(123,110,246,0.10)',
  accentSoft:'rgba(123,110,246,0.16)',
  accentInk: '#FFFFFF',  // tekst/ikoner oppå accent-bakgrunn

  // Semantisk palett
  accent2:   '#34B98C',  // mynte-grønn (success)
  greenBg:   'rgba(52,185,140,0.10)',
  coral:     '#F2825F',  // korall (advarsel)
  coralBg:   'rgba(242,130,95,0.10)',
  blue:      '#4F9BEA',  // himmelblå (info)
  blueBg:    'rgba(79,155,234,0.10)',
  purple:    '#B06FD6',  // lilla (junior/highlight)
  purpleBg:  'rgba(176,111,214,0.10)',
  gold:      '#D9A22E',  // okergul (taktisk grappling)
  goldBg:    'rgba(217,162,46,0.10)',
  rose:      '#D96BA0',  // rosa (BJJ damer)
  roseBg:    'rgba(217,107,160,0.10)',

  // Legacy-aliaser (eksisterende kode bruker disse navnene)
  amber:     '#F2825F',  // tag-warning farge — aliaset til coral
  copperHi:  '#B06FD6',  // junior-farge — aliaset til purple
  tabBg:     '#FFFFFF',

  // Skygger og runding
  shadow:    '0 2px 10px rgba(60,50,110,0.05)',
  shadowLg:  '0 8px 30px rgba(60,50,110,0.07), 0 2px 6px rgba(60,50,110,0.04)',
  radius:    14,
  radiusSm:  10,
  radiusLg:  20,
};

const M_GROUP = {
  'junior':         M.purple,    // lilla
  'gi':             M.accent2,   // mynte
  'nogi':           M.coral,     // korall
  'åpen matte':     M.blue,      // himmelblå
  'taktisk':        M.gold,      // okergul
  'damer':          M.rose,      // rosa
};

const M_TAG_COLOR = {
  position: M.accent2,
  action:   M.coral,
  'nivå':   M.accent,
  custom:   M.accent,
};

// ─── Periode-velger (delt mellom mobil og desktop) ─────────────────
const PERIOD_OPTIONS = [
  { id: '7d',     label: '7 d',     days: 7   },
  { id: '30d',    label: '30 d',    days: 30  },
  { id: '90d',    label: '90 d',    days: 90  },
  { id: 'sesong', label: 'sesong',  days: 180 },
];

// ─── Util ──────────────────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, '0');
const ymdM = (d) => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parseYmdM = (s) => { const [y,m,d] = s.split('-').map(Number); return new Date(y, m-1, d); };
const sameMonth = (a, b) => a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();

// Lager en tag-id av fri tekst: "Closed Guard" → "closed-guard", "Åpen matte" → "apen-matte"
// Samme tema skrevet på ulike måter → én skrivemåte. Speiler DASH_TAG_SAMME
// i apps-script/Code.gs (som er fasit — den rydder også ved lagring).
const TAG_SAMME = {
  'escape': 'escapes', 'takedown': 'takedowns', 'sweep': 'sweeps', 'submission': 'submissions',
  'pin': 'pins', 'pass': 'passing', 'guard-passing': 'passing',
  'side-control': 'sidekontroll', 'side-kontroll': 'sidekontroll', 'sidecontrol': 'sidekontroll',
  'back-control': 'back', 'rygg': 'back',
  'grunn': 'basics', 'basic': 'basics', 'fundamentals': 'basics', 'fundamental': 'basics', 'grunnleggende': 'basics',
  'standing': 'staende', 'staaende': 'staende', 'stande': 'staende',
  'leg-lock': 'beinlas', 'leg-locks': 'beinlas', 'leglock': 'beinlas', 'leglocks': 'beinlas', 'beinlaas': 'beinlas', 'leg-entanglement': 'beinlas',
  'retention': 'guard-retention', 'guardretention': 'guard-retention',
  'transition': 'overganger', 'transitions': 'overganger', 'overgang': 'overganger',
  'rolling': 'sparring', 'rulling': 'sparring',
  'halfguard': 'half-guard', 'closedguard': 'closed-guard', 'openguard': 'open-guard',
  'lasso-guard': 'lassoguard', 'sit-up-guard': 'situp-guard', 'situpguard': 'situp-guard',
  'single-leg-x': 'slx', 'leg-drag': 'legdrag', 'armdrag': 'arm-drag',
  'rnc': 'rear-naked-choke', 'triangle': 'triangel', 'arm-bar': 'armbar',
};
const slugifyTagRaa = (s) => String(s || '').trim().toLowerCase()
  .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/å/g, 'a')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const slugifyTag = (s) => { const x = slugifyTagRaa(s); return TAG_SAMME[x] || x; };

// Forslag mens treneren skriver en tag: kjente tags som inneholder det som er
// skrevet (de som begynner likt først). kandidater = [{ id, label }].
const tagForslag = (tekst, kandidater, valgte, maks = 8) => {
  const q = slugifyTagRaa(tekst);
  if (!q) return [];
  // Skriver man starten på en gammel skrivemåte («fundam…»), foreslås den nye.
  const kanon = new Set(Object.keys(TAG_SAMME).filter(k => k.indexOf(q) === 0).map(k => TAG_SAMME[k]));
  const sett = new Set();
  return (kandidater || [])
    .filter(k => { if (sett.has(k.id) || (valgte || []).includes(k.id)) return false; sett.add(k.id); return true; })
    .map(k => {
      const i = k.id.indexOf(q), j = slugifyTagRaa(k.label || '').indexOf(q);
      const treff = (i === 0 || j === 0) ? 0 : kanon.has(k.id) ? 1 : (i > 0 || j > 0) ? 2 : -1;
      return { k, treff };
    })
    .filter(x => x.treff >= 0).sort((a, b) => a.treff - b.treff).slice(0, maks).map(x => x.k);
};

// Telle tag-bruk på tvers av økter
const countTagUse = (sessions) => {
  const c = {};
  (sessions || []).forEach(s => (s.tags || []).forEach(t => { c[t] = (c[t] || 0) + 1; }));
  return c;
};

// Expander recurring planlegging til en liste av YYYY-MM-DD-datoer.
const expandRecurring = (startYmd, untilYmd, dayOfWeeks) => {
  if (!startYmd || !untilYmd || !dayOfWeeks?.length) return [];
  const start = parseYmdM(startYmd);
  const until = parseYmdM(untilYmd);
  if (until < start) return [];
  const dowSet = new Set(dayOfWeeks);
  const out = [];
  const cur = new Date(start);
  while (cur <= until) {
    if (dowSet.has(cur.getDay())) out.push(ymdM(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return out;
};

// «I dag» kan ikke være frosset: PWA-en blir gjerne stående åpen over
// midnatt. let + refreshNowClock() lar fokus-håndtereren rulle døgnet.
let NOW = new Date();
let TODAY_M = ymdM(NOW);
// Kalles ved fokus/synlighet. Returnerer true hvis døgnet har rullet.
const refreshNowClock = () => {
  const d = new Date();
  const rolled = ymdM(d) !== TODAY_M;
  NOW = d;
  TODAY_M = ymdM(d);
  return rolled;
};

// ISO-ukenummer (norsk standard: uke 1 = uka med årets første torsdag).
// Samme algoritme som fotball-appens weekKey, så ukenumre er like overalt.
const isoWeek = (date) => {
  const t = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  t.setDate(t.getDate() + 3 - ((t.getDay() + 6) % 7));
  const jan4 = new Date(t.getFullYear(), 0, 4);
  jan4.setDate(jan4.getDate() + 3 - ((jan4.getDay() + 6) % 7));
  return 1 + Math.round((t - jan4) / (7 * 86400000));
};

const NORWAY_MONTHS = ['januar','februar','mars','april','mai','juni','juli','august','september','oktober','november','desember'];
const NORWAY_DAYS_SHORT = ['søn','man','tir','ons','tor','fre','lør'];
const NORWAY_DAYS_LONG = ['søndag','mandag','tirsdag','onsdag','torsdag','fredag','lørdag'];
const NORWAY_DAYS_INITIAL = ['S','M','T','O','T','F','L'];

// ─── Compute: dashboard-aggregering ────────────────────────────────
// periodDays styrer alle "snitt i periode"-tall (puls, gruppe-trend, tema-balanse).
// Ukedag-statistikken er alltid på 90 dager (uavhengig av periode-velger).
const computeDashboard = (sessions, planned, attendance, periodDays = 30) => {
  const today = new Date();
  const cutoffCur  = new Date(today); cutoffCur.setDate(cutoffCur.getDate() - periodDays);
  const cutoffPrev = new Date(today); cutoffPrev.setDate(cutoffPrev.getDate() - periodDays * 2);
  const cutoff90   = new Date(today); cutoff90.setDate(cutoff90.getDate() - 90);
  const cyCur  = ymdM(cutoffCur);
  const cyPrev = ymdM(cutoffPrev);
  const cy90   = ymdM(cutoff90);
  const todayY = ymdM(today);

  const last = sessions.filter(s => s.date >= cyCur && s.date <= todayY);
  const prev = sessions.filter(s => s.date >= cyPrev && s.date < cyCur);
  const last90 = sessions.filter(s => s.date >= cy90 && s.date <= todayY);

  // Oppmøte: bruk attendance-feltet hvis satt, ellers attendance-rader
  const attMap = {};
  (attendance || []).forEach(a => {
    if (!a.sessionId) return;
    attMap[a.sessionId] = (attMap[a.sessionId] || 0) + 1;
  });
  const attCount = (s) => (s.attendance != null && s.attendance !== '' ? Number(s.attendance) : (attMap[s.id] || 0));
  const avgAtt = (arr) => arr.length ? arr.reduce((sum, s) => sum + attCount(s), 0) / arr.length : 0;

  const avgCur = avgAtt(last);
  const avgPrev = avgAtt(prev);
  const trendPct = avgPrev > 0 ? Math.round(((avgCur - avgPrev) / avgPrev) * 100) : 0;

  const plannedFuture = (planned || []).filter(p => p.date >= todayY);

  // Aktive medlemmer = unike navn med oppmøte i valgt periode.
  // Oppslag i stedet for .find() i løkke — attendance × sessions vokser fort.
  const sessionById = {};
  sessions.forEach(s => { sessionById[s.id] = s; });
  const activeSet = new Set();
  (attendance || []).forEach(a => {
    const s = sessionById[a.sessionId];
    if (s && s.date >= cyCur) activeSet.add(a.memberName);
  });

  // Per gruppe: snitt + trend (current vs prev av valgt periode)
  const groupStats = TL_DATA.groups.map(g => {
    const cur = last.filter(s => s.group === g);
    const prv = prev.filter(s => s.group === g);
    const ag = avgAtt(cur);
    const ap = avgAtt(prv);
    const trend = Math.round((ag - ap) * 10) / 10;
    return { g, sessions: cur.length, avg: ag, trend };
  }).filter(s => s.sessions > 0).sort((a, b) => b.avg - a.avg);

  // Tema-balanse: kun core-tags, i valgt periode
  const coreTags = TL_DATA.tags.filter(t => t.core);
  const tagCount = {};
  coreTags.forEach(t => { tagCount[t.id] = 0; });
  last.forEach(s => (s.tags || []).forEach(t => {
    if (tagCount[t] != null) tagCount[t]++;
  }));
  const tagLastDrilled = {};
  coreTags.forEach(t => {
    const sess = sessions.filter(s => (s.tags || []).includes(t.id))
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    tagLastDrilled[t.id] = sess?.date || null;
  });
  const maxTag = Math.max(1, ...Object.values(tagCount));
  const tagBalance = coreTags.map(t => ({
    id: t.id, label: t.label, kind: t.kind,
    count: tagCount[t.id], pct: tagCount[t.id] / maxTag,
    lastDrilled: tagLastDrilled[t.id],
  })).sort((a, b) => b.count - a.count);

  // Per ukedag: snitt 90d (uavhengig av periode-velger)
  const dowStats = [1, 2, 3, 4, 5, 6, 0].map(dow => {
    const matching = last90.filter(s => parseYmdM(s.date).getDay() === dow);
    return { dow, avg: avgAtt(matching), count: matching.length };
  });

  // Hull i planen: planlagte uten tittel
  const gaps = plannedFuture.filter(p => !p.title || !String(p.title).trim())
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);

  // Forslag: lavest core-tag i valgt periode
  const lowest = [...tagBalance].sort((a, b) => a.count - b.count)[0];
  let suggestion = null;
  if (lowest) {
    const daysSinceTag = lowest.lastDrilled
      ? Math.floor((today - parseYmdM(lowest.lastDrilled)) / 86400000)
      : null;
    suggestion = {
      tagId: lowest.id, tagLabel: lowest.label, tagKind: lowest.kind,
      count: lowest.count,
      reason: lowest.count === 0
        ? `${lowest.label} er ikke drillet siste ${periodDays} dager${daysSinceTag != null ? ` · sist for ${daysSinceTag} dager siden` : ''}`
        : `${lowest.label} er drillet ${lowest.count} ${lowest.count === 1 ? 'gang' : 'ganger'} siste ${periodDays} dager${daysSinceTag != null ? ` · sist ${daysSinceTag}d siden` : ''}`,
      group: groupStats[0]?.g || 'gi',
    };
  }

  return {
    summary: {
      avgAtt: Math.round(avgCur * 10) / 10,
      trendPct,
      sessionsLogged: last.length,
      sessionsPlanned: plannedFuture.length,
      activeMembers: activeSet.size,
      periodDays,
    },
    groupStats,
    tagBalance,
    dowStats,
    gaps,
    suggestion,
  };
};

// ─── Compute: per-medlem-statistikk med trend + sparkline + frafall ──
// Brukes av både mobil Folk-skjerm og desktop deltaker-liste.
const computeMemberStats = (attendance, sessionsById) => {
  const attendanceMap = {};
  (attendance || []).forEach(a => {
    if (!a.sessionId || !a.memberName) return;
    (attendanceMap[a.sessionId] || (attendanceMap[a.sessionId] = [])).push(a.memberName);
  });
  const memberSet = new Set();
  for (const names of Object.values(attendanceMap)) for (const n of names) memberSet.add(n);

  const cutoff30 = new Date(NOW); cutoff30.setDate(cutoff30.getDate() - 30);
  const cutoff60 = new Date(NOW); cutoff60.setDate(cutoff60.getDate() - 60);
  const cy30 = ymdM(cutoff30);
  const cy60 = ymdM(cutoff60);

  return [...memberSet].map(name => {
    const attended = [];
    for (const [sid, names] of Object.entries(attendanceMap)) {
      if (names.includes(name) && sessionsById[sid]) attended.push(sessionsById[sid]);
    }
    attended.sort((a, b) => b.date.localeCompare(a.date));
    const tagCounts = {};
    attended.forEach(s => (s.tags || []).forEach(t => { tagCounts[t] = (tagCounts[t] || 0) + 1; }));
    const top = Object.entries(tagCounts).sort((a,b) => b[1]-a[1]).slice(0, 3);
    const last30 = attended.filter(s => s.date >= cy30).length;
    const prev30 = attended.filter(s => s.date >= cy60 && s.date < cy30).length;
    const trend = last30 - prev30;
    const weekBuckets = [0, 0, 0, 0, 0, 0];
    attended.forEach(s => {
      const days = Math.floor((NOW - parseYmdM(s.date)) / 86400000);
      if (days < 0 || days >= 42) return;
      const idx = 5 - Math.floor(days / 7);
      if (idx >= 0 && idx < 6) weekBuckets[idx]++;
    });
    const daysSince = attended[0] ? Math.floor((NOW - parseYmdM(attended[0].date)) / 86400000) : 999;
    const status = daysSince <= 14 ? 'aktiv'
      : daysSince <= 28 ? 'stille'
      : daysSince <= 60 ? 'risiko'
      : 'frafall';
    return {
      name, total: attended.length, top,
      lastDate: attended[0]?.date,
      daysSince, status,
      last30, prev30, trend, weekBuckets,
      attended, tagCounts,
    };
  }).sort((a,b) => b.total - a.total);
};


// ─── Sparringtid ───────────────────────────────────────────────────
// Minutter posisjonssparring og fri sparring på en økt. Ett trykk velger,
// samme trykk igjen nullstiller. Tomt = ikke registrert, 0 = ingen sparring.
const SPARRING_MIN = [0, 5, 10, 15, 20, 30, 45];
const SPARRING_FELT = [
  { key: 'posSparMin', label: 'posisjonssparring', kort: 'pos.sparring' },
  { key: 'friSparMin', label: 'fri sparring', kort: 'fri sparring' },
];
// «15 min pos.sparring · 20 min fri sparring» — tom streng når ingenting er satt.
const sparringTekst = (o) => SPARRING_FELT
  .filter(f => o && o[f.key] != null && o[f.key] !== '')
  .map(f => (Number(o[f.key]) === 0 ? 'ingen ' + f.kort : o[f.key] + ' min ' + f.kort))
  .join(' · ');

function SparringTid({ T, verdier, onEndre }) {
  const h = React.createElement;
  const t = T || M;
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    SPARRING_FELT.map(f => h('div', { key: f.key },
      h('div', { style: { fontSize: 12, color: t.mid, marginBottom: 6 } }, f.label),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        SPARRING_MIN.map(m => {
          const valgt = verdier[f.key] === m;
          return h('button', {
            key: m, type: 'button',
            'aria-pressed': valgt,
            onClick: () => onEndre(f.key, valgt ? null : m),
            style: {
              minWidth: 44, minHeight: 40, padding: '0 10px',
              background: valgt ? t.ink : t.card, color: valgt ? '#fff' : t.ink,
              border: '1px solid ' + (valgt ? t.ink : t.rule), borderRadius: t.radiusSm || 0,
              fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer',
            },
          }, m === 0 ? 'ingen' : m + ' min');
        })
      )
    ))
  );
}
if (typeof window !== 'undefined') Object.assign(window, { SparringTid, sparringTekst, SPARRING_FELT, SPARRING_MIN, tagForslag, TAG_SAMME });
