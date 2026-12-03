/* Visninger for Innhold-fanen:
   - TemaUkekart:      kjernetemaer × uker/måneder — oppløsningen følger perioden
   - Ordsky:           egne tags og ord fra innholdsteksten
   - LoggingPerGruppe: andel økter med innhold, pr. gruppe
   Alt regnes fra øktene dashThemes allerede sender — ingen nye kall. */

const IG_VARSEL_DAGER = 28;      // over dette: oransje «⚑» (ikke trent på 4 uker)
const IG_ORD_MAKS = 40;          // ord i skyen
const IG_POS = ['guard', 'mount', 'sidekontroll', 'back', 'c2c', 'c2b', 'staende', 'turtle', 'beinlas'];
const IG_ACT = ['passing', 'escapes', 'submissions', 'takedowns', 'sweeps', 'pins', 'guard-retention', 'overganger', 'sparring'];
const IG_NIVA = ['basics', 'erfaren', 'mix', 'junior'];
const IG_ETIKETT = { c2c: 'C2C', c2b: 'C2B', staende: 'Stående', beinlas: 'Beinlås', 'guard-retention': 'Guard retention' };
const igEtikett = (k) => IG_ETIKETT[k] || (k.charAt(0).toUpperCase() + k.slice(1));
// Fire trinn i lavendel: ingen, 1, 2, 3+ økter samme uke.
const IG_TRINN = ['var(--bar-bg)', '#C9C3FB', '#9C91F8', '#6A5CE8'];

function igDagerSiden(iso) {
  if (!iso) return null;
  const d = new Date(iso + 'T00:00:00'), n = new Date(isoLokal(new Date()) + 'T00:00:00');
  return Math.max(0, Math.round((n - d) / 86400000));
}
function igSistTekst(dager) {
  if (dager == null) return 'aldri';
  if (dager === 0) return 'i dag';
  if (dager === 1) return 'i går';
  return `${dager} dager siden`;
}
// ISO-ukenummer for en mandag (YYYY-MM-DD).
function igUkenr(mandag) {
  const d = new Date(mandag + 'T00:00:00');
  d.setDate(d.getDate() + 3);
  const jan4 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - jan4) / 86400000 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
}

/* ---------- A: Temakart ---------- */
// Kartet følger periodevalget, fordi spørsmålet er forskjellig:
//   detalj  (4 uker / kort egen periode): «hva gjorde vi?» — én kolonne pr. uke,
//           med antall økter OG teknikkene som sto på øktene.
//   uker    (semester / egen periode opp til et halvår): «hvordan fordeler
//           semesteret seg?» — alle ukene i semesteret, også de som ikke har
//           vært ennå (stiplet), til planlegging.
//   mnd     (12 mnd / alt / lang egen periode): «hva er det store bildet?» —
//           én kolonne pr. måned, eller pr. kvartal når det blir over 18 mnd.
// okter = alle økter i valgt gruppe (hele historikken): «sist trent» ser så
// langt tilbake som det finnes data, uansett periode.
const igTemaer = (o) => (o && o.tags) || [];
const IG_MND = ['jan', 'feb', 'mar', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'des'];
const igDagerMellom = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);

function igKartModus(p, r) {
  if (p === '4u') return 'detalj';
  if (p === 'semester') return 'uker';
  if (p === 'egen' && r && r.fra) {
    const d = igDagerMellom(r.fra, r.til);
    return d <= 45 ? 'detalj' : d <= 190 ? 'uker' : 'mnd';
  }
  return 'mnd';
}
const IG_KART_TITTEL = { detalj: 'Temaer uke for uke', uker: 'Temaer gjennom perioden', mnd: 'Temaer måned for måned' };

// Kolonnene: [{ fra, til, etikett, lang, fremtid }].
function igKolonner(modus, p, r, okter, idag) {
  let fra = r.fra;
  if (!fra) { (okter || []).forEach(o => { if (o.date && (!fra || o.date < fra)) fra = o.date; }); }
  if (!fra) fra = r.til;
  // Semester: hele semesteret ut, så ukene som gjenstår også vises.
  let til = r.til;
  if (p === 'semester') til = fra.slice(0, 4) + (fra.slice(5, 7) <= '06' ? '-06-30' : '-12-31');
  const ut = [];
  if (modus !== 'mnd') {
    for (let m = isoMandag(fra); m <= til; m = isoPluss(m, 7)) {
      ut.push({ fra: m, til: isoPluss(m, 6), etikett: String(igUkenr(m)), lang: 'uke ' + igUkenr(m), fremtid: m > idag });
    }
    return ut;
  }
  const mnd = [];
  for (let y = Number(fra.slice(0, 4)), m = Number(fra.slice(5, 7)); ; m++) {
    if (m > 12) { m = 1; y++; }
    const ym = y + '-' + String(m).padStart(2, '0');
    if (ym > til.slice(0, 7)) break;
    mnd.push({ y, m, ym });
  }
  const sisteDag = (y, m) => y + '-' + String(m).padStart(2, '0') + '-' + String(new Date(y, m, 0).getDate()).padStart(2, '0');
  if (mnd.length <= 18) {
    return mnd.map((x, i) => ({ fra: x.ym + '-01', til: sisteDag(x.y, x.m),
      etikett: IG_MND[x.m - 1] + (x.m === 1 || i === 0 ? ' ’' + String(x.y).slice(2) : ''), lang: IG_MND[x.m - 1] + ' ' + x.y, fremtid: false }));
  }
  const kv = {};
  mnd.forEach(x => {
    const k = Math.floor((x.m - 1) / 3);
    const id = x.y + 'K' + (k + 1);
    if (!kv[id]) { kv[id] = { fra: x.y + '-' + String(k * 3 + 1).padStart(2, '0') + '-01', til: sisteDag(x.y, k * 3 + 3),
      etikett: 'K' + (k + 1) + (k === 0 || !Object.keys(kv).length ? ' ’' + String(x.y).slice(2) : ''), lang: (k + 1) + '. kvartal ' + x.y, fremtid: false }; }
  });
  return Object.keys(kv).map(k => kv[k]);
}

function TemaUkekart({ okter, r, p }) {
  const smal = useSmal();
  const [valgt, setValgt] = React.useState(null);   // { k, i }
  const idag = isoLokal(new Date());
  const rr = r || { fra: isoPluss(isoMandag(idag), -7 * 11), til: idag, navn: 'siste 12 uker' };
  const modus = igKartModus(p, rr);
  const kolonner = igKolonner(modus, p, rr, okter, idag);
  const N = kolonner.length;
  const alleTemaer = IG_POS.concat(IG_ACT);
  const hoved = new Set(alleTemaer), niva = new Set(IG_NIVA);
  const kolFor = (dato) => { for (let i = 0; i < N; i++) { if (dato >= kolonner[i].fra && dato <= kolonner[i].til) return i; } return -1; };
  const celler = {}, tekn = {}, sist = {}, sum = {};
  alleTemaer.forEach(k => { celler[k] = kolonner.map(() => 0); tekn[k] = kolonner.map(() => ({})); sum[k] = 0; });
  (okter || []).forEach(o => {
    if (!o.date) return;
    const tags = igTemaer(o);
    const iPerioden = (!rr.fra || o.date >= rr.fra) && o.date <= rr.til;
    const i = iPerioden ? kolFor(o.date) : -1;
    const egne = tags.filter(t => !hoved.has(t) && !niva.has(t));
    tags.forEach(t => {
      if (!celler[t]) return;
      if (!sist[t] || o.date > sist[t]) sist[t] = o.date;
      if (i < 0) return;
      celler[t][i]++; sum[t]++;
      egne.forEach(e => { tekn[t][i][e] = (tekn[t][i][e] || 0) + 1; });
    });
  });
  // Fargetrinn: faste (1, 2, 3+) når tallene er små, ellers tredeler av det høyeste.
  let maks = 0;
  alleTemaer.forEach(k => celler[k].forEach(n => { if (n > maks) maks = n; }));
  const fast = maks <= 3;
  const t1 = Math.ceil(maks / 3), t2 = Math.ceil(maks * 2 / 3);
  const trinn = n => (n === 0 ? 0 : fast ? Math.min(3, n) : n <= t1 ? 1 : n <= t2 ? 2 : 3);
  const forklaring = fast ? ['ingen', '1 økt', '2', '3+'] : ['ingen', `1–${t1}`, `${t1 + 1}–${t2}`, `${t2 + 1}–${maks}`];
  // Rekkefølge: kort periode → lengst siden øverst; ellers færrest økter øverst.
  const sorter = (keys) => keys.slice().sort((a, b) => {
    if (modus !== 'detalj' && sum[a] !== sum[b]) return sum[a] - sum[b];
    const da = igDagerSiden(sist[a]), db = igDagerSiden(sist[b]);
    return (db == null ? 1e9 : db) - (da == null ? 1e9 : da);
  });
  const detalj = modus === 'detalj' && !smal;
  const kol = smal ? '80px' : '120px';
  const hoyre = smal ? (modus === 'detalj' ? '104px' : '70px') : (modus === 'detalj' ? '130px' : '74px 118px');
  const mal = `${kol} repeat(${N}, minmax(0, 1fr)) ${hoyre}`;
  const gap = N > 30 ? 1 : 3;
  const hverN = Math.max(1, Math.ceil(N / (smal ? 6 : 26)));
  const rad = (k) => {
    const dager = igDagerSiden(sist[k]);
    const varsel = dager == null || dager > IG_VARSEL_DAGER;
    const sistTekst = (
      <span style={{ fontSize: 12, textAlign: 'right', whiteSpace: 'nowrap', paddingLeft: 6,
        color: varsel ? 'var(--coral-ink)' : 'var(--ink-soft)', fontWeight: varsel ? 700 : 500 }}
        title={sist[k] ? `Sist trent ${fmtDate(sist[k])}` : 'Ingen registrerte økter med dette temaet'}>
        {igSistTekst(dager)}{varsel ? ' ⚑' : ''}
      </span>
    );
    const antall = (
      <span className="tabular" style={{ fontSize: 12, textAlign: 'right', whiteSpace: 'nowrap', paddingLeft: 6,
        color: sum[k] === 0 ? 'var(--coral-ink)' : 'var(--ink)', fontWeight: 700 }}>
        {sum[k]} {sum[k] === 1 ? 'økt' : 'økter'}
      </span>
    );
    return (
      <div key={k} style={{ display: 'grid', gridTemplateColumns: mal, gap, alignItems: 'stretch', margin: '3px 0' }}>
        <span style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', alignSelf: 'center' }}>{igEtikett(k)}</span>
        {celler[k].map((n, i) => {
          const c = kolonner[i], tr = trinn(n);
          const navn = Object.keys(tekn[k][i]).sort((a, b) => tekn[k][i][b] - tekn[k][i][a]);
          return (
            <div key={i} title={`${igEtikett(k)} · ${c.lang}: ${c.fremtid ? 'ikke vært ennå' : n + (n === 1 ? ' økt' : ' økter')}${navn.length ? ' · ' + navn.join(', ') : ''}`}
              className={'ig-celle' + (n > 0 ? ' klikkbar' : '') + (c.fremtid ? ' fremtid' : '')} role={n > 0 ? 'button' : undefined}
              onClick={n > 0 ? () => setValgt({ k, i }) : undefined}
              style={{ minHeight: detalj ? 44 : (smal ? 18 : 22), borderRadius: N > 30 ? 2 : 5, minWidth: 0,
                background: c.fremtid ? 'transparent' : IG_TRINN[tr], color: tr === 3 ? '#fff' : 'var(--ink)',
                padding: detalj && n > 0 ? '5px 8px' : 0, overflow: 'hidden' }}>
              {detalj && n > 0 && (
                <>
                  <div style={{ fontSize: 12, fontWeight: 700 }}>{n} {n === 1 ? 'økt' : 'økter'}</div>
                  {navn.length > 0 && <div style={{ fontSize: 11, lineHeight: 1.35, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{navn.slice(0, 3).join(', ')}{navn.length > 3 ? ' …' : ''}</div>}
                </>
              )}
              {!detalj && modus === 'detalj' && n > 0 && <div style={{ fontSize: 11, fontWeight: 700, textAlign: 'center', lineHeight: '18px' }}>{n}</div>}
            </div>
          );
        })}
        {smal ? (modus === 'detalj' ? sistTekst : antall) : modus === 'detalj' ? sistTekst : <>{antall}{sistTekst}</>}
      </div>
    );
  };
  const gruppeH = (t) => (
    <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--muted)', fontWeight: 700, margin: '12px 0 4px' }}>{t}</div>
  );
  const vc = valgt ? kolonner[valgt.i] : null;
  const valgtOkter = vc ? (okter || []).filter(o => o.date >= vc.fra && o.date <= vc.til && (!rr.fra || o.date >= rr.fra) && o.date <= rr.til && igTemaer(o).indexOf(valgt.k) >= 0)
    .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')))
    .map(o => {
      const egne = igTemaer(o).filter(t => !hoved.has(t) && !niva.has(t));
      return { navn: `${DASH_GRUPPE_LABEL[o.group] || o.group || 'Økt'} — ${o.title || 'uten tittel'}`,
        sub: `${fmtDate(o.date)}${o.time ? ' · ' + o.time : ''}${o.trainer ? ' · ' + o.trainer : ''}${egne.length ? ' · ' + egne.join(', ') : ''}`,
        verdi: o.attendance != null ? `${o.attendance} oppmøtt` : '' };
    }) : [];
  // Konklusjon i tittelen: hva som ikke er trent i perioden, ellers hva det er minst av.
  const uten = alleTemaer.filter(k => !sum[k]);
  const minst = alleTemaer.slice().sort((a, b) => sum[a] - sum[b])[0];
  const tittel = uten.length === alleTemaer.length ? 'Ingen hovedemner er ført i perioden'
    : uten.length ? `Ikke trent i perioden: ${uten.slice(0, 5).map(igEtikett).join(', ').toLowerCase()}${uten.length > 5 ? ` og ${uten.length - 5} til` : ''}`
    : `Alle hovedemner er trent i perioden — minst av ${igEtikett(minst).toLowerCase()} (${sum[minst]} ${sum[minst] === 1 ? 'økt' : 'økter'})`;
  const harFremtid = kolonner.some(c => c.fremtid);
  return (
    <Tile title={tittel}>
      <div style={{ display: 'grid', gridTemplateColumns: mal, gap }}>
        <span />
        {kolonner.map((c, i) => (
          <span key={i} style={{ fontSize: 11, color: 'var(--muted)', textAlign: detalj ? 'left' : 'center', whiteSpace: 'nowrap', overflow: 'visible', minWidth: 0, paddingLeft: detalj ? 8 : 0 }}>
            {detalj ? `Uke ${c.etikett} · fra ${Number(c.fra.slice(8))}. ${IG_MND[Number(c.fra.slice(5, 7)) - 1]}` : ((N - 1 - i) % hverN === 0 ? c.etikett : '')}
          </span>
        ))}
        {smal ? <span style={{ fontSize: 11, color: 'var(--muted)', textAlign: 'right' }}>{modus === 'detalj' ? 'sist trent' : 'i perioden'}</span>
          : modus === 'detalj' ? <span style={{ fontSize: 11, color: 'var(--muted)', textAlign: 'right' }}>sist trent</span>
          : <><span style={{ fontSize: 11, color: 'var(--muted)', textAlign: 'right' }}>i perioden</span><span style={{ fontSize: 11, color: 'var(--muted)', textAlign: 'right' }}>sist trent</span></>}
      </div>
      {gruppeH('Posisjoner')}
      {sorter(IG_POS).map(rad)}
      {gruppeH('Handlinger')}
      {sorter(IG_ACT).map(rad)}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', fontSize: 11.5, color: 'var(--muted)', marginTop: 12, alignItems: 'center' }}>
        {forklaring.map((t, i) => (
          <span key={i}><i style={{ display: 'inline-block', width: 14, height: 12, borderRadius: 3, marginRight: 5, verticalAlign: -1, background: IG_TRINN[i] }} />{t}</span>
        ))}
        {harFremtid && <span><i className="ig-celle fremtid" style={{ display: 'inline-block', width: 14, height: 12, borderRadius: 3, marginRight: 5, verticalAlign: -1 }} />ikke vært ennå</span>}
        <span>· {modus === 'mnd' ? (N && kolonner[0].etikett.charAt(0) === 'K' ? 'kvartal øverst' : 'måned øverst') : 'ukenummer øverst'} · ⚑ = ikke trent på over {Math.round(IG_VARSEL_DAGER / 7)} uker · {modus === 'detalj' ? 'lengst siden øverst' : 'færrest økter øverst'}</span>
      </div>
      <div className="grav-hint">
        {modus === 'detalj' ? 'Rutene viser antall økter og teknikkene som sto på dem. Trykk på en rute for å se øktene.'
          : modus === 'uker' ? 'Hele perioden uke for uke — bruk hullene til å planlegge det som gjenstår. Trykk på en farget rute for å se øktene.'
          : 'Det store bildet. Trykk på en farget rute for å se øktene bak.'}
      </div>
      {valgt && vc && <GravListe tittel={`${igEtikett(valgt.k)} · ${vc.lang}`}
        under={`${valgtOkter.length} ${valgtOkter.length === 1 ? 'økt' : 'økter'} med dette temaet`}
        seksjoner={[{ navn: 'Økter', rader: valgtOkter }]} onClose={() => setValgt(null)} />}
    </Tile>
  );
}

/* ---------- Ordsky ---------- */
// Vanlige norske (og noen engelske) småord, pluss ord som står i nesten alle
// øktbeskrivelser og derfor ikke sier noe.
const IG_STOPP = new Set(('og i på til av for med som er det en et den de at har var fra om ikke ' +
  'men så vi du jeg han hun seg sin sitt sine meg deg oss dem der her når hva hvor hvordan ' +
  'kan skal vil må ble blir bli være vært også eller etter før over under mot ut inn opp ned ' +
  'litt mye mer mest noe noen alle hver hele andre annen først først deretter så samme ' +
  'dette disse denne slik bare igjen fikk fått får gjør gjøre gjorde godt god bra ' +
  'økt økta økter trening treningen trente kjørte kjører gjennomgang fokus teknikk teknikker ' +
  'runde runder min minutter del deler side sider dag uke etterpå drill drills setup entry entries ' +
  'the and from to of in on with for a an is was at by').split(/\s+/));

// BJJ-uttrykk på flere ord. Uten denne lista blir «ashi garami» til «ashi»
// og «garami», og «half guard» til «half» + «guard». Egne tags med bindestrek
// (closed-guard) legges til automatisk.
const IG_UTTRYKK = ['half guard', 'closed guard', 'open guard', 'butterfly guard', 'spider guard',
  'lasso guard', 'de la riva', 'reverse de la riva', 'x guard', 'single leg x', 'k guard', 'z guard',
  'deep half', 'leg drag', 'knee cut', 'knee slice', 'body lock', 'over under', 'double under',
  'ashi garami', 'heel hook', 'inside heel hook', 'straight ankle lock', 'toe hold', 'knee bar',
  'rear naked choke', 'rear naked', 'arm triangle', 'front headlock', 'snap down', 'arm drag',
  'single leg', 'double leg', 'back take', 'back control', 'seat belt', 'body triangle',
  'grip fighting', 'cross collar', 'bow and arrow', 'north south', 'knee on belly', 'technical mount',
  's mount', 'side control', 'guard retention', 'guard pass', 'leg lock', 'leg locks', '50 50'];
// Kjernetemaene i entall/flertall — står allerede i ukekartet.
const IG_KJERNEORD = new Set(IG_POS.concat(IG_ACT, IG_NIVA, ['sweep', 'pass', 'escape', 'submission', 'takedown', 'pin']));

function igOrd(okter) {
  const kjerne = new Set(IG_POS.concat(IG_ACT, IG_NIVA));
  const telling = {};   // ord → { n, tag }
  // Uttrykk = fast liste + alle egne tags med mellomrom/bindestrek. Lengste
  // først, så «reverse de la riva» vinner over «de la riva».
  const uttrykk = new Set(IG_UTTRYKK);
  (okter || []).forEach(o => (o.tags || []).forEach(t => {
    const k = String(t || '').toLowerCase().trim().replace(/-/g, ' ');
    if (k.indexOf(' ') > 0 && !kjerne.has(k)) uttrykk.add(k);
  }));
  const uttrykkListe = Array.from(uttrykk).sort((a, b) => b.length - a.length);
  (okter || []).forEach(o => {
    const sett = {};
    (o.tags || []).forEach(t => {
      const k = String(t || '').toLowerCase().trim();
      if (!k || kjerne.has(k)) return;
      const ord = k.replace(/-/g, ' ');
      if (sett[ord]) return;
      sett[ord] = 'tag';
    });
    // Bindestrek og skråstrek leses som mellomrom: «half-guard» = «half guard».
    let tekst = ' ' + String(o.content || '').toLowerCase().replace(/[-/]/g, ' ').replace(/\s+/g, ' ') + ' ';
    uttrykkListe.forEach(u => {
      const re = new RegExp('(^|[^a-zæøåäöü0-9])' + u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=[^a-zæøåäöü0-9]|$)', 'g');
      if (re.test(tekst)) {
        if (!sett[u]) sett[u] = 'tekst';
        tekst = tekst.replace(re, '$1 ');
      }
    });
    tekst.split(/[^a-zæøåäöü0-9]+/).forEach(ord => {
      if (ord.length < 3 || /^\d+$/.test(ord) || IG_STOPP.has(ord) || IG_KJERNEORD.has(ord) || sett[ord]) return;
      sett[ord] = 'tekst';
    });
    Object.keys(sett).forEach(ord => {
      const e = telling[ord] || (telling[ord] = { ord, n: 0, tag: false });
      e.n++;
      if (sett[ord] === 'tag') e.tag = true;
    });
  });
  return Object.keys(telling).map(k => telling[k])
    .sort((a, b) => b.n - a.n || a.ord.localeCompare(b.ord, 'nb')).slice(0, IG_ORD_MAKS);
}
// Fast «tilfeldig» rekkefølge — ser ut som en sky, men hopper ikke rundt
// hver gang siden tegnes på nytt.
function igHash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

function Ordsky({ okter, onVelg }) {
  const ord = igOrd(okter);
  const maks = Math.max(1, ...ord.map(o => o.n));
  const str = (n) => Math.round(12 + 20 * Math.sqrt((n - 1) / Math.max(1, maks - 1)));
  const visning = ord.slice().sort((a, b) => igHash(a.ord) - igHash(b.ord));
  return (
    <Tile title="Ordsky" corner="egne tags + innholdstekst">
      {ord.length === 0
        ? <div className="dim" style={{ fontSize: 12.5 }}>Ingen kommentarer eller egne tags i perioden.</div>
        : <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', alignItems: 'baseline', justifyContent: 'center', padding: '6px 4px' }}>
              {visning.map(o => (
                <button key={o.ord} type="button" onClick={() => onVelg && onVelg(o.ord)}
                  title={`${o.ord} · ${o.n} ${o.n === 1 ? 'økt' : 'økter'}${o.tag ? ' · egen tag' : ''} — klikk for å se øktene`}
                  style={{ appearance: 'none', border: 'none', background: 'transparent', cursor: 'pointer', padding: '2px 2px',
                    font: 'inherit', fontSize: str(o.n), lineHeight: 1.25, fontWeight: o.tag ? 700 : 500,
                    color: o.tag ? 'var(--accent-ink)' : 'var(--ink-soft)' }}>
                  {o.ord}
                </button>
              ))}
            </div>
            <div className="dim" style={{ fontSize: 11.5, marginTop: 8 }}>
              Større = flere økter. <strong style={{ color: 'var(--accent-ink)' }}>Lilla</strong> = egne tags, grå = ord fra innholdsteksten.
              Kjernetemaer og nivå er holdt utenfor. Klikk et ord for å søke i øktlista.
            </div>
          </>}
    </Tile>
  );
}

/* ---------- C: Logging pr. gruppe ---------- */
// Andel økter med innhold (tekst eller tags) i perioden. Åpen matte holdes
// utenfor: der er det ingen plan å logge.
function LoggingPerGruppe({ okter, harInnhold }) {
  const per = {};
  (okter || []).forEach(o => {
    const e = per[o.group] || (per[o.group] = { n: 0, med: 0 });
    e.n++; if (harInnhold(o)) e.med++;
  });
  const rader = DASH_GRUPPER.filter(g => g !== 'åpen matte' && per[g]).map(g => ({ g, ...per[g] }))
    .sort((a, b) => a.med / a.n - b.med / b.n);
  return (
    <Tile>
      {rader.length === 0
        ? <div className="dim" style={{ fontSize: 12.5 }}>Ingen økter i perioden.</div>
        : rader.map(r => {
            const andel = r.med / r.n;
            const lav = andel < 0.5;
            return (
              <div key={r.g} style={{ display: 'grid', gridTemplateColumns: '120px 1fr 110px', gap: 10, alignItems: 'center', margin: '7px 0', fontSize: 12.5 }}>
                <span>{DASH_GRUPPE_LABEL[r.g] || r.g}</span>
                <div style={{ height: 14, borderRadius: 7, background: 'var(--bar-bg)', overflow: 'hidden' }}>
                  <div style={{ width: (andel * 100) + '%', height: '100%', background: '#6A5CE8' }} />
                </div>
                <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <strong style={{ color: lav ? 'var(--coral-ink)' : 'var(--ink)' }}>{Math.round(andel * 100)} %</strong>
                  <span className="dim"> · {r.med}/{r.n}</span>
                </span>
              </div>
            );
          })}
      <div className="dim" style={{ fontSize: 11.5, marginTop: 8 }}>
        Lavest øverst. Under 50 % i oransje. Åpen matte er holdt utenfor.
        {per['åpen matte'] ? ` (${per['åpen matte'].n} økter i perioden.)` : ''}
        {per.ukjent ? <span style={{ color: 'var(--coral-ink)' }}> ⚠ {per.ukjent.n} økter har ukjent gruppe — rydd dem i kalenderen.</span> : null}
      </div>
    </Tile>
  );
}

// Sparringtid pr. gruppe: snitt minutter pr. økt, delt på posisjonssparring
// og fri sparring. Bare økter der treneren har ført sparringtid teller —
// «ikke ført» er noe annet enn «ingen sparring».
const IG_SPAR = [
  { key: 'posSparMin', navn: 'Posisjonssparring', farge: 'var(--accent)' },
  { key: 'friSparMin', navn: 'Fri sparring', farge: 'var(--blue)' },
];
function SparringPerGruppe({ okter }) {
  const fort = o => IG_SPAR.some(f => o[f.key] != null);
  const per = {};
  let instr = 0, medTid = 0;
  (okter || []).forEach(o => {
    if (o.group === 'åpen matte') return;
    instr++;
    if (!fort(o)) return;
    medTid++;
    const e = per[o.group] || (per[o.group] = { n: 0, posSparMin: 0, friSparMin: 0 });
    e.n++;
    IG_SPAR.forEach(f => { e[f.key] += Number(o[f.key]) || 0; });
  });
  const rader = DASH_GRUPPER.filter(g => per[g]).map(g => {
    const e = per[g];
    return { g, n: e.n, pos: e.posSparMin / e.n, fri: e.friSparMin / e.n, sum: (e.posSparMin + e.friSparMin) / e.n };
  }).sort((a, b) => b.sum - a.sum);
  const maks = Math.max(1, ...rader.map(r => r.sum));
  const min = v => Math.round(v);
  return (
    <Tile>
      {rader.length === 0 ? (
        <div className="dim" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
          Ingen økter har sparringtid i perioden. Velg minutter for posisjonssparring og fri sparring når du logger økta
          — i trener-appen eller i kalenderen her.
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 11.5, marginBottom: 8 }}>
            {IG_SPAR.map(f => (
              <span key={f.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: f.farge }} />{f.navn}
              </span>
            ))}
            <span className="dim">snitt minutter pr. økt</span>
          </div>
          {rader.map(r => (
            <div key={r.g} className="spar-rad" style={{ display: 'grid', gridTemplateColumns: '120px 1fr 150px', gap: 10, alignItems: 'center', margin: '7px 0', fontSize: 12.5 }}>
              <span>{DASH_GRUPPE_LABEL[r.g] || r.g}</span>
              <div style={{ height: 14, borderRadius: 7, background: 'var(--bar-bg)', overflow: 'hidden', display: 'flex', gap: r.pos > 0 && r.fri > 0 ? 2 : 0 }}>
                <div title={`Posisjonssparring: ${min(r.pos)} min`} style={{ width: (r.pos / maks * 100) + '%', background: IG_SPAR[0].farge }} />
                <div title={`Fri sparring: ${min(r.fri)} min`} style={{ width: (r.fri / maks * 100) + '%', background: IG_SPAR[1].farge }} />
              </div>
              <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                <strong>{min(r.pos)} + {min(r.fri)} min</strong>
                <span className="dim"> · {r.n} {r.n === 1 ? 'økt' : 'økter'}</span>
              </span>
            </div>
          ))}
        </>
      )}
      {instr > 0 && (
        <div className="dim" style={{ fontSize: 11.5, marginTop: 8 }}>
          Sparringtid er ført på {medTid} av {instr} økter med instruktør. Tallene er «posisjon + fri». Åpen matte er holdt utenfor.
        </div>
      )}
    </Tile>
  );
}

// Hva trenes sammen: teknikk-tags (kimura, lassoguard …) hører ikke fast til
// ett hovedemne. Her vises hvor ofte de står på samme økt som et hovedemne —
// sett fra hovedemnet («passing: legdrag 6») eller fra teknikken
// («lassoguard: guard 4 av 4»). Trykk på en kobling → øktene bak.
function TemaKoblinger({ okter }) {
  const [vis, setVis] = React.useState('emne');
  const [valgt, setValgt] = React.useState(null);   // { a, b }
  const hovedSett = new Set(IG_POS.concat(IG_ACT)), nivaSett = new Set(IG_NIVA);
  const emne = {}, tekn = {};   // emne[h] = { n, med:{t:n} } · tekn[t] = { n, med:{h:n} }
  (okter || []).forEach(o => {
    const tags = Array.from(new Set(o.tags || []));
    const hoved = tags.filter(t => hovedSett.has(t));
    const egne = tags.filter(t => !hovedSett.has(t) && !nivaSett.has(t));
    hoved.forEach(h => { (emne[h] || (emne[h] = { n: 0, med: {} })).n++; });
    egne.forEach(t => {
      const e = tekn[t] || (tekn[t] = { n: 0, med: {} });
      e.n++;
      hoved.forEach(h => { e.med[h] = (e.med[h] || 0) + 1; emne[h].med[t] = (emne[h].med[t] || 0) + 1; });
    });
  });
  const liste = (m) => Object.keys(m).map(k => ({ k, n: m[k] })).sort((a, b) => b.n - a.n || a.k.localeCompare(b.k));
  const rader = vis === 'emne'
    ? IG_POS.concat(IG_ACT).filter(h => emne[h] && Object.keys(emne[h].med).length)
        .map(h => ({ k: h, navn: igEtikett(h), n: emne[h].n, med: liste(emne[h].med) }))
        .sort((a, b) => b.med[0].n - a.med[0].n)
    : liste(Object.keys(tekn).reduce((o, t) => { o[t] = tekn[t].n; return o; }, {}))
        .map(x => ({ k: x.k, navn: x.k, n: x.n, med: liste(tekn[x.k].med) }));
  // Sterkeste kobling til tittelen.
  let topp = null;
  Object.keys(tekn).forEach(t => Object.keys(tekn[t].med).forEach(h => {
    if (!topp || tekn[t].med[h] > topp.n) topp = { t, h, n: tekn[t].med[h] };
  }));
  const navnAv = k => (hovedSett.has(k) ? igEtikett(k) : k);
  const gravRader = valgt ? (okter || []).filter(o => (o.tags || []).indexOf(valgt.a) >= 0 && (!valgt.b || (o.tags || []).indexOf(valgt.b) >= 0))
    .map(o => ({ navn: `${DASH_GRUPPE_LABEL[o.group] || o.group || 'Økt'} — ${o.title || 'uten tittel'}`,
      sub: `${fmtDate(o.date)}${o.time ? ' · ' + o.time : ''}${o.trainer ? ' · ' + o.trainer : ''}`,
      verdi: o.attendance != null ? `${o.attendance} oppmøtt` : '' })) : [];
  const harNoe = Object.keys(tekn).length > 0;
  return (
    <Tile title={topp ? `Oftest sammen: ${igEtikett(topp.h).toLowerCase()} + ${topp.t} (${topp.n} ${topp.n === 1 ? 'økt' : 'økter'})` : undefined}>
      {!harNoe ? (
        <div className="dim" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
          Ingen teknikker er skrevet som egne tags i perioden. Skriver treneren f.eks. «lassoguard» sammen med hovedemnet
          «passing», vises koblingen her.
        </div>
      ) : (
        <>
          <div className="seg" style={{ marginBottom: 10 }}>
            <button type="button" className={vis === 'emne' ? 'on' : ''} onClick={() => setVis('emne')}>Pr. hovedemne</button>
            <button type="button" className={vis === 'tekn' ? 'on' : ''} onClick={() => setVis('tekn')}>Pr. teknikk</button>
          </div>
          {rader.map(r => (
            <div key={r.k} className="tekn-rad" style={{ display: 'grid', gridTemplateColumns: '170px 1fr', gap: 10, alignItems: 'baseline', padding: '8px 0', borderTop: '1px solid var(--line)' }}>
              <span style={{ fontSize: 12.5 }}>
                <button type="button" className="lenke-knapp" style={{ fontWeight: 700, color: 'var(--ink)' }} onClick={() => setValgt({ a: r.k })}>{r.navn}</button>
                <span className="dim tabular"> · {r.n} {r.n === 1 ? 'økt' : 'økter'}</span>
              </span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {r.med.length === 0 && <span className="dim" style={{ fontSize: 12 }}>ikke sammen med noe hovedemne</span>}
                {r.med.map(x => (
                  <button key={x.k} type="button" className="chip tekn-chip" onClick={() => setValgt({ a: r.k, b: x.k })}>
                    {navnAv(x.k).toLowerCase()} <span className="dim tabular" style={{ marginLeft: 4 }}>{x.n}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div className="grav-hint">
            {vis === 'emne'
              ? 'Tallet er antall økter der teknikken står sammen med hovedemnet. Trykk for å se øktene.'
              : 'Tallet er antall økter der hovedemnet står sammen med teknikken. Trykk for å se øktene.'}
          </div>
        </>
      )}
      {valgt && <GravListe tittel={valgt.b ? `${navnAv(valgt.a)} + ${navnAv(valgt.b)}` : navnAv(valgt.a)}
        under={`${gravRader.length} ${gravRader.length === 1 ? 'økt' : 'økter'} i perioden`}
        seksjoner={[{ navn: 'Økter', rader: gravRader }]} onClose={() => setValgt(null)} />}
    </Tile>
  );
}

Object.assign(window, { igKartModus, IG_KART_TITTEL, TemaKoblinger, igTemaer, SparringPerGruppe, TemaUkekart, Ordsky, LoggingPerGruppe, IG_POS, IG_ACT, IG_NIVA, igEtikett, igOrd });
