/* Daylight dashboard — light, soft, rounded */
const { useState, useEffect } = React;

function hexA(hex, a) {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0,2),16), g = parseInt(h.slice(2,4),16), b = parseInt(h.slice(4,6),16);
  return `rgba(${r},${g},${b},${a})`;
}

// Faner etter BRUK, ikke etter datadomene. Oversikt + Oppmøte + Kohort &
// Churn svarte alle på «hvordan går det over tid» og er slått sammen til
// Trender; Medlemsstatistikk er blitt en sammenfoldbar seksjon i Medlemmer;
// alt som handler om selve datagrunnlaget ligger i Data.
const TABS = [
  { id: 'idag', label: 'I dag' },
  { id: 'trender', label: 'Trender' },
  { id: 'register', label: 'Medlemmer' },
  { id: 'kalender', label: 'Kalender' },
  { id: 'innhold', label: 'Innhold' },
  { id: 'okonomi', label: 'Økonomi' },
  { id: 'data', label: 'Data' },
];
// Gamle lenker skal fortsatt lande riktig sted.
const TAB_ALIAS = { oversikt:'trender', oppmote:'trender', churn:'trender', statistikk:'register' };
// Bunnmenyen på mobil: fire faste + «Mer» for resten.
const MOBIL_FANER = ['idag', 'trender', 'register', 'kalender'];

const COLORS = ['#7B6EF6','#34B98C','#F2825F','#4F9BEA','#B06FD6','#A6A3BD'];

// Fallback-terskler. Hentes fra api.js når den er fersk, men rett etter en
// deploy kan nettleseren sitte med en eldre cachet api.js enn jsx-ene
// (script-tag og Babel-fetch caches ulikt — samme felle som loadVipps i
// Økonomi-fanen har en vakt mot). Uten tallene her ble terskler undefined og
// Innstillinger krasjet på første felt. Verdiene speiler SETTING_DEFAULTS i
// api.js og DASH_SETTING_DEFAULTS i Code.gs.
const TERSKEL_FALLBACK = (typeof DASH_API !== 'undefined' && DASH_API.SETTING_DEFAULTS)
  || Object.assign({ stilleUker: 3, introUker: 2, fallendeMinPrev4: 3 }, GRAD_TERSKEL_STANDARD);

// Fanen ligger i location.hash (#idag, #oversikt …), så en lenke eller en
// oppfriskning lander på samme fane — og tilbake/frem i nettleseren bytter
// fane i stedet for å forlate dashboardet. Ukjent hash → «I dag».
const TAB_IDS = TABS.map(t => t.id);
// Hashen bærer både fane og fanens parametre: #trender?p=semester&c=ifjor&g=gi.
// Da kan en visning deles som lenke og gjenskapes nøyaktig.
function hashDeler(){
  const raw = String(location.hash || '').replace(/^#/, '');
  const i = raw.indexOf('?');
  const id = (i < 0 ? raw : raw.slice(0, i)).toLowerCase();
  const q = {};
  if(i >= 0) raw.slice(i + 1).split('&').forEach(par => {
    const j = par.indexOf('=');
    if(j > 0) q[decodeURIComponent(par.slice(0, j))] = decodeURIComponent(par.slice(j + 1));
  });
  return { id, q };
}
function tabFromHash(){
  const { id } = hashDeler();
  if(TAB_IDS.indexOf(id) >= 0) return id;
  if(TAB_ALIAS[id]) return TAB_ALIAS[id];
  return 'idag';
}
function qsAv(q){
  return Object.keys(q).filter(k => q[k] != null && q[k] !== '')
    .map(k => encodeURIComponent(k) + '=' + encodeURIComponent(q[k])).join('&');
}

// «Min gruppe» mellom besøk. localStorage kan være sperret (privat modus) —
// da husker vi bare innenfor besøket, via hashen.
const GRUPPE_NOKKEL = 'dash.gruppe';
function lagretGruppe(){
  try {
    const g = localStorage.getItem(GRUPPE_NOKKEL);
    return g && DASH_GRUPPER.indexOf(g) >= 0 ? { g } : {};
  } catch (_e) { return {}; }
}
function lagreGruppe(g){
  try {
    if (g && g !== 'alle') localStorage.setItem(GRUPPE_NOKKEL, g);
    else localStorage.removeItem(GRUPPE_NOKKEL);
  } catch (_e) { /* sperret lagring: valget lever i hashen */ }
}

// Inneværende år. Var hardkodet til '2026' på fire steder, som ville begynt å
// vise «+0 i 2026» så snart kalenderen rullet videre.
const AAR_NA = String(new Date().getFullYear());
// Årsaksene i vekst-grafen: fra første år vi har tall for, til i dag.
function aarSerie(kpis){
  const ys = Object.keys({ ...(kpis.signupsPerYear||{}), ...(kpis.deactPerYear||{}) })
    .filter(y => /^\d{4}$/.test(y)).map(Number);
  const slutt = Number(AAR_NA);
  const start = ys.length ? Math.max(Math.min(...ys), slutt-6) : slutt-6;
  const out=[]; for(let y=start; y<=slutt; y++) out.push(String(y));
  return out;
}

function fmtDateTime(v){
  if(!v) return '—';
  const d = new Date(v);
  if(isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString('nb-NO',{day:'numeric',month:'short',year:'numeric'})
    + ', ' + d.toLocaleTimeString('nb-NO',{hour:'2-digit',minute:'2-digit'});
}

// Ferskhet pr. datakilde. Tidligere ble NYESTE av alle importer brukt, slik at
// en fersk økonomiimport gjorde merket grønt selv om medlemslista var måneder
// gammel — altså akkurat den situasjonen merket skal advare om. Nå styrer den
// ELDSTE kilden fargen, og hver kilde vises for seg.
// Grønn ≤7 dager, gul 8–21, rød >21.
const FRESH_KILDER = [
  { key:'rosterImportedAt',     navn:'Medlemmer' },
  { key:'attendanceImportedAt', navn:'Oppmøte'   },
  { key:'okonomiImportedAt',    navn:'Økonomi', styre:true },
  { key:'vippsImportedAt',      navn:'Vipps',   styre:true },
];
function freshLevel(days){ return days==null ? 'old' : days<=7 ? 'fresh' : days<=21 ? 'stale' : 'old'; }
function freshnessSources(meta, isStyre){
  return FRESH_KILDER.filter(k => !k.styre || isStyre).map(k => {
    const t = meta && meta[k.key] ? new Date(meta[k.key]).getTime() : NaN;
    const ts = isNaN(t) ? null : t;
    const days = ts==null ? null : Math.floor((Date.now()-ts)/86400000);
    return { navn:k.navn, ts, days, level:freshLevel(days) };
  });
}
// Eldste kilde som faktisk er importert — den avgjør fargen. En kilde som
// aldri er importert (typisk Vipps) drar ikke merket i rødt av seg selv;
// den står som «aldri» i tooltipen i stedet.
function freshnessInfo(meta, live, kpis, isStyre){
  const kilder = freshnessSources(meta, isStyre);
  const brukt = kilder.filter(k => k.ts != null);
  if(!brukt.length){
    // Ingen import kjørt: fall tilbake på siste loggede økt i trener-appen.
    const t = live && /^\d{4}-\d{2}-\d{2}$/.test(live.maxDate) ? new Date(live.maxDate).getTime() : NaN;
    if(isNaN(t)) return { ts:null, days:null, level:'old', navn:null, kilder, nyeste:null };
    const days = Math.floor((Date.now()-t)/86400000);
    return { ts:t, days, level:freshLevel(days), navn:'Loggede økter', kilder, nyeste:t };
  }
  const eldst = brukt.reduce((a,b)=> b.ts < a.ts ? b : a);
  const nyeste = Math.max(...brukt.map(k=>k.ts));
  return { ts:eldst.ts, days:eldst.days, level:eldst.level, navn:eldst.navn, kilder, nyeste };
}
// Perioden dashboardet faktisk dekker. Var hardkodet «jan 2023 → apr 2026».
function dataPeriode(kpis, live){
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const d = Object.keys((kpis && kpis.dailyAttendance) || {}).filter(k=>ISO.test(k)).sort();
  const forste = d[0];
  let siste = d[d.length-1];
  if(live && ISO.test(live.maxDate||'') && (!siste || live.maxDate > siste)) siste = live.maxDate;
  if(!forste || !siste) return '';
  const lbl = s => MND_NO[parseInt(s.slice(5,7),10)-1] + ' ' + s.slice(0,4);
  return lbl(forste) + ' → ' + lbl(siste);
}
// ISO-ukenummer for en mandagsdato — brukes i graf-etikettene.
function isoUkenr(d){
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const nyttaar = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - nyttaar) / 86400000 + 1) / 7);
}
// «uke 12 · mar 24» — kort nok for x-aksen, presis nok i tooltipen.
function ukeEtikett(iso){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return String(iso);
  const d = new Date(iso + 'T00:00:00');
  if(isNaN(d.getTime())) return String(iso);
  return 'uke ' + isoUkenr(d) + ' · ' + MND_NO[d.getMonth()] + ' ' + String(d.getFullYear()).slice(2);
}
function fmtDayMonth(ts){ return new Date(ts).toLocaleDateString('nb-NO',{day:'numeric',month:'numeric'}); }

// ── Live oppmøte: flett trener-appens loggede økter med historisk grunnlag ──
function histMaxWeek(kpis){
  const ks = Object.keys((kpis && kpis.weeklyAttendance) || {});
  if(!ks.length) return '';
  ks.sort();
  return ks[ks.length - 1];
}
// Første uke der oppmøtet kommer fra Sheets — og dermed er fullstendig: alle
// som deltok, også juniorer og de som senere har sluttet, og med gruppe og
// kategori. Det historiske grunnlaget før det kommer fra Spond-eksporter som
// bare tok med dem som var medlemmer da eksporten ble tatt (og uten gruppe),
// så en periode før denne datoen er ikke sammenlignbar.
function sheetsFullstendigFra(kpis){
  const m = histMaxWeek(kpis);
  if(!m) return '';
  const d = new Date(m + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
}
// Live check-ins ETTER det historiske grunnlaget (unngår dobbelttelling).
function liveSince(kpis, live){
  if(!live || !live.weekly) return { total: 0, weekly: {} };
  const cut = histMaxWeek(kpis);
  const weekly = {}; let total = 0;
  Object.keys(live.weekly).forEach(wk => { if(wk > cut){ weekly[wk] = live.weekly[wk]; total += live.weekly[wk]; } });
  return { total, weekly };
}
// Økter logget ETTER det historiske grunnlaget. Samme kutt som liveSince, men
// på øktnivå: uten dette sto «Økter holdt» fast på 994 uansett hvor mye som
// ble logget eller importert i etterkant.
function liveSessionsSince(kpis, live){
  if(!live || !live.sessionWeekly) return 0;
  const cut = histMaxWeek(kpis);
  return Object.keys(live.sessionWeekly).reduce((s,wk)=> wk > cut ? s + live.sessionWeekly[wk] : s, 0);
}
// Snitt deltagere pr. økt pr. gruppe, kun for uker etter det historiske
// grunnlaget. Holdes adskilt fra den historiske klassepopulariteten: Spond-
// eksporten er gruppert på klassenavn, trener-appen på gruppe — å slå dem
// sammen ville gitt tall som ikke betyr det samme.
function liveGruppeStats(kpis, live){
  if(!live || !live.gruppeWeekly) return [];
  const cut = histMaxWeek(kpis);
  return Object.keys(live.gruppeWeekly).map(grp => {
    const uker = live.gruppeWeekly[grp];
    let okter=0, oppmote=0;
    Object.keys(uker).forEach(wk => { if(wk > cut){ okter += uker[wk].okter; oppmote += uker[wk].oppmote; } });
    return { navn: grp, okter, oppmote, snitt: okter ? oppmote/okter : 0 };
  }).filter(g => g.okter > 0).sort((a,b) => b.snitt - a.snitt);
}
// Historisk ukestrend + live-uker, sortert — for «Klubbens puls».
function blendedWeeklyEntries(kpis, live){
  const out = { ...((kpis && kpis.weeklyAttendance) || {}) };
  const ls = liveSince(kpis, live).weekly;
  Object.keys(ls).forEach(wk => { out[wk] = (out[wk] || 0) + ls[wk]; });
  return Object.entries(out).sort((a,b) => a[0].localeCompare(b[0]));
}

// Slå sammen historiske KPI-er (oppmøte/historikk fra dash_historikk, tidligere kpis.json) med live
// medlems-aggregater regnet fra registeret. Øyeblikksbilde-feltene
// (antall, kategori, kjønn, belte, alder, pris/MRR) overstyres med live-data
// så de stemmer med registeret; oppmøte- og historikkfelt beholdes statiske.
//
// Kategori regnes om fra medlemstypen her, ikke bare ved import: da slår
// rettelser i deriveKategoriImp inn med én gang, uten at hele medlemsfila
// må lastes opp på nytt først.
function mergeLiveKpis(kpis, members, departed){
  if(!kpis) return null;
  if(!members || !members.length) return kpis;
  // Parkerte medlemskap («Ikke aktiv») ligger med i Spond-eksporten, men skal
  // ikke telle som aktive — verken i antall, fordelinger eller MRR.
  const aktive = members.filter(m => !isInactiveTypeImp(m.medlemstype));
  if(!aktive.length) return kpis;
  // Kategori, kjønn, belte og alder: samme utregning som Fordelinger i
  // Medlemmer bruker på det filtrerte utvalget (medlemsFordeling).
  const { byKategori, byKjonn, byBelt, byAgeBucket } = medlemsFordeling(aktive);
  const byPostnr={};
  const pricing={};
  const cohort={};                 // innmeldingsår → antall som fortsatt trener
  let mrr=0, tenureSum=0, tenureN=0;
  const naa=Date.now();
  aktive.forEach(m=>{
    if(m.postnr) byPostnr[m.postnr]=(byPostnr[m.postnr]||0)+1; // barn er maskert → kun voksne
    const type=m.medlemstype||'Ukjent';
    const p=pricing[type]||(pricing[type]={count:0, monthly:m.prisMnd||0, mrr:0});
    p.count++; if(m.prisMnd) p.monthly=m.prisMnd; p.mrr+=(m.prisMnd||0);
    mrr+=(m.prisMnd||0);
    const innm=m.innmeldingsdato && new Date(m.innmeldingsdato);
    if(innm && !isNaN(innm.getTime())){
      cohort[String(m.innmeldingsdato).slice(0,4)] = (cohort[String(m.innmeldingsdato).slice(0,4)]||0)+1;
      tenureSum += (naa-innm.getTime())/86400000; tenureN++;
    }
  });
  // Registeret inneholder bare NÅVÆRENDE medlemmer. Det kan derfor aldri si
  // hvor mange som meldte seg inn et gitt år — bare hvor mange av dem som
  // fortsatt trener (= kohorten). Der kohorten er større enn det statiske
  // grunnlaget løfter vi innmeldingstallet opp til kohorten: det er et gulv vi
  // vet er sant, og det retter særlig inneværende år, som grunnlaget ble
  // frosset midt inne i. Tidligere år beholder sitt historiske tall.
  // Innmeldinger pr. år = nåværende + de som har sluttet siden sporingen
  // startet (innmeldinger()). Fortsatt et gulv for år før sporingen.
  // Med importerte utmeldinger (departed.spond) er grunnlaget komplett, og
  // innmeldinger pr. år regnes helt herfra — én pr. person. Uten dem løftes
  // det statiske tallet bare der vi vet det er for lavt.
  const innPerAar={};
  // Introdeltakere som sluttet uten å bli medlem, er verken «nye» eller
  // «sluttet» her (Code.gs holder dem utenfor avgang pr. år) — ellers ville
  // hvert introkull blåst opp begge søylene og retention.
  const iRegNa={}; (members||[]).forEach(m=>{ iRegNa[m.id]=true; });
  innmeldinger(members, departed).forEach(m=>{
    if(!iRegNa[m.id] && m.kategori==='Introkurs') return;
    const y=m.innmeldingsdato.slice(0,4); innPerAar[y]=(innPerAar[y]||0)+1;
  });
  const spond=!!(departed && departed.spond);
  const signups= spond ? innPerAar : {...(kpis.signupsPerYear||{})};
  if(!spond) Object.keys(innPerAar).forEach(y=>{ if(innPerAar[y] > (signups[y]||0)) signups[y]=innPerAar[y]; });
  // Avgang: det historiske grunnlaget stopper der kpis.json ble laget (april 2026). Alt som er
  // registrert i dash_departed etter det legges oppå. Radene er nøklet på
  // medlems-id, så en ny import teller ikke de samme personene på nytt.
  // Med importerte utmeldinger erstatter de det statiske grunnlaget (som
  // talte medlemskap, ikke personer, og tok med dem som er tilbake).
  const dPer=(departed && departed.perYear) || {};
  const deact= spond ? {...dPer} : {...(kpis.deactPerYear||{})};
  if(!spond) Object.keys(dPer).forEach(y=>{ deact[y]=(deact[y]||0)+dPer[y]; });
  const deaktivertTot= spond ? departed.total : (kpis.totals.deactivated||0)+((departed && departed.total)||0);
  return {
    ...kpis,
    byKategori, byKjonn, byBelt, byAgeBucket, byPostnr,
    pricingBreakdown: pricing,
    cohortByYear: cohort,
    signupsPerYear: signups,
    deactPerYear: deact,
    totals: { ...kpis.totals, activeMembers: aktive.length, mrr, arr: mrr*12,
      deactivated: deaktivertTot,
      avgTenureDaysActive: tenureN ? Math.round(tenureSum/tenureN) : kpis.totals.avgTenureDaysActive },
  };
}

function App() {
  const [tab, setTab] = useState(tabFromHash);
  // Fanens parametre (Trender: periode, sammenligning, gruppe) bor i hashen,
  // ikke i state alene — da kan en visning deles som lenke.
  // Gruppevalget («min gruppe») huskes også mellom besøk, i nettleseren.
  // Står det en gruppe i lenka, vinner den.
  const [hashQ, setHashQ] = useState(() => ({ ...lagretGruppe(), ...hashDeler().q }));
  const [merAapen, setMerAapen] = useState(false);
  const [statusAapen, setStatusAapen] = useState(false);
  // Forklaringen til et merke i topplinja (ferskhet, terskler …). Lå i
  // «hold musa over»-tekst, som ikke finnes på mobil — nå vises den ved trykk.
  const [merkeTips, setMerkeTips] = useState(null);
  const visTips = (id, tekst) => setMerkeTips(t => (t && t.id === id ? null : { id, tekst }));
  // Medlemsprofilen bodde i «I dag»-fanen. Nå ligger den her, slik at ethvert
  // medlemsnavn i dashboardet kan åpne den samme profilen (se MemberOpenCtx).
  const [profilId, setProfilId] = useState(null);
  // Umatchede oppmøterader sier lite alene — 40 rader kan være to personer.
  // Antall NAVN er det man faktisk skal rydde i, og det er samme kilde som
  // avstemmingen bruker.
  const [umatchedeNavn, setUmatchedeNavn] = useState(null);
  // Historiske tall og snapshots følger åpningssvaret (ett kall, se
  // MembersProvider) — de hadde hvert sitt kall før.
  const { members, meta, access, okonomi, live, departed, settings, events, actions, kategoriBytter,
    historikk: staticKpis, snapshots, fersk, loadError } = useMembers();
  // Tersklene kommer fra dash_settings. Svarer ikke Sheets (gammel backend,
  // manglende ark, nettfeil) faller vi tilbake på standardverdiene og sier
  // fra i topplinja — tallene i «I dag» skal aldri være et mysterium.
  const terskler = (settings && settings.values) || TERSKEL_FALLBACK;
  const standardTerskler = !(settings && settings.values);
  const kpisFeil = staticKpis && staticKpis._feil;
  const kpis = React.useMemo(() => mergeLiveKpis(kpisFeil ? null : staticKpis, members, departed), [staticKpis, kpisFeil, members, departed]);
  const charts = deriveCharts(kpis);
  const isStyre = !!(access && access.isStyre);
  // «oppdatert» i overskriften = sist noe faktisk kom inn (nyeste kilde).
  // Ferskhets-merket bruker den ELDSTE — det er to ulike spørsmål.
  const lastUpdated = (() => { const f = freshnessInfo(meta, live, kpis, isStyre); return f.nyeste != null ? f.nyeste : (meta && (meta.rosterImportedAt || meta.okonomiImportedAt)) || null; })();
  const periode = dataPeriode(kpis, live);

  // Tilbake/frem i nettleseren bytter fane og gjenskaper parametrene.
  useEffect(() => {
    const onHash = () => { setTab(tabFromHash()); setHashQ({ ...lagretGruppe(), ...hashDeler().q }); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Esc lukker det øverste vinduet (dialog eller medlemsprofil) — samme som
  // å klikke på bakgrunnen. Den innerste ligger sist i dokumentet.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      const lag = document.querySelectorAll('.modal-backdrop, .slideover-backdrop');
      if (lag.length) { lag[lag.length - 1].click(); return; }
      setMerAapen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Lasteskjermen i index.html (#__tl_boot) står til appen har tegnet seg —
  // enten skjelettet under eller det ferdige dashboardet.
  useEffect(() => {
    const boot = document.getElementById('__tl_boot');
    if (boot) boot.remove();
  }, []);

  // Bare styre — lista inneholder rå oppmøte-navn (også barns), og de skal
  // ikke hentes til en nettleser som ikke får se dem.
  // Tallet følger nå med åpningssvaret (live.unmatchedNavn). Det egne kallet
  // under er bare reserve mot en eldre Code.gs uten feltet.
  const navnFraLive = live && typeof live.unmatchedNavn === 'number' ? live.unmatchedNavn : null;
  useEffect(() => {
    if (!isStyre) { setUmatchedeNavn(null); return undefined; }
    if (navnFraLive != null) { setUmatchedeNavn(navnFraLive); return undefined; }
    if (!live) return undefined;
    let levende = true;
    Promise.resolve().then(() => actions.unmatchedAttendance())
      .then(l => { if (levende) setUmatchedeNavn(Array.isArray(l) ? l.length : null); })
      .catch(() => { if (levende) setUmatchedeNavn(null); });
    return () => { levende = false; };
  }, [isStyre, navnFraLive, !!live]);


  const byIdMedlem = {}; (members || []).forEach(m => { byIdMedlem[m.id] = m; });
  const memberOpen = {
    open: (id) => { if (byIdMedlem[id]) setProfilId(id); },
    kan: (id) => !!byIdMedlem[id],
  };
  const profilMedlem = profilId ? byIdMedlem[profilId] : null;
  // Filteret (periode, sammenligning, gruppe) følger med når man bytter fane.
  // Før ble det nullstilt, så en juniortrener måtte velge gruppe på nytt på
  // hver eneste fane.
  const velgFane = (id) => {
    setTab(id); setMerAapen(false);
    const qs = qsAv(hashQ);
    location.hash = '#' + id + (qs ? '?' + qs : '');
  };
  // Endrer én parameter i gjeldende fane og skriver hele settet til hashen.
  const endreQ = (key, verdi) => {
    const ny = { ...hashQ, [key]: verdi };
    setHashQ(ny);
    if (key === 'g') lagreGruppe(verdi);
    const qs = qsAv(ny);
    location.hash = '#' + tab + (qs ? '?' + qs : '');
  };

  if (!kpis) return kpisFeil
    ? <div style={{padding:40, maxWidth:560, lineHeight:1.6}}>
        <strong>Kunne ikke hente de historiske tallene.</strong>
        <div className="dim" style={{fontSize:13, marginTop:6}}>{kpisFeil}. Sjekk at Code.gs er oppdatert i Apps Script, og last siden på nytt.</div>
        <button className="btn primary sm" style={{marginTop:12}} onClick={()=>location.reload()}>Last på nytt</button>
      </div>
    : <Skjelett/>;
  // Identitetsbro: umatchede oppmøter er én rot bak feil i leaderboard, oppmøte
  // OG konvertering. Gjør den til en tydelig inngang, ikke en boks nederst.
  const unmatched = (live && live.unmatched) ? live.unmatched : 0;
  const gotoReconcile = () => {
    // Avstemmingen ligger under Import i Data-fanen — ikke under
    // Innstillinger, som er det Data åpner på.
    const ny = { ...hashQ, s: 'import' };
    setTab('data'); setMerAapen(false); setHashQ(ny);
    location.hash = '#data?' + qsAv(ny);
    setTimeout(() => { const el = document.getElementById('avstemming'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 120);
  };
  const visibleTabs = TABS.filter(x => x.id !== 'okonomi' || isStyre);
  // Ikke-styre skal aldri ende på økonomi-fanen.
  const effTab = (tab === 'okonomi' && !isStyre) ? 'trender' : tab;
  const tabLabel = (TABS.find(x=>x.id===effTab) || TABS[0]).label;
  return (
    <MemberOpenCtx.Provider value={memberOpen}>
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-badge">BJJ</div>
          <div>
            <div className="brand-title">bodø jiu jitsu</div>
            <div className="brand-meta">klubbpanel · sia 2016</div>
          </div>
        </div>
        <div className="nav">
          {visibleTabs.map(x => (
            <button key={x.id} className={effTab===x.id?'active':''} onClick={()=>velgFane(x.id)}>
              <span className="dot"/>{x.label}
              {x.id==='data' && isStyre && umatchedeNavn>0 && (
                <span className="nav-merke" title={`${umatchedeNavn} umatchede navn venter på kobling`}>{umatchedeNavn}</span>
              )}
            </button>
          ))}
        </div>
        <div className="live">
          <span className="pulse"/><strong>{kpis.totals.activeMembers}</strong> aktive medlemmer
          {/* Alle fire kildene listes, også de som aldri er importert — det er
              nettopp de som gjør at tall i dashboardet står stille. */}
          {(() => {
            const kilder = freshnessSources(meta, isStyre);
            if(!kilder.some(k => k.ts != null))
              return <div className="muted" style={{marginTop:8, fontSize:11}}>Ingen import kjørt ennå</div>;
            const ekstra = { Medlemmer: meta.rosterCount && `${meta.rosterCount} medl.`,
                             Økonomi: meta.okonomiMonths && `${meta.okonomiMonths} mnd` };
            return (
              <div style={{marginTop:8, fontSize:11, lineHeight:1.5}}>
                {kilder.map(k => (
                  <div key={k.navn} style={k.level==='old' ? {color:'var(--coral-ink)'} : null}>
                    {k.navn}: {k.ts==null ? 'aldri' : fmtDateTime(k.ts)}
                    {k.ts!=null && ekstra[k.navn] ? ` · ${ekstra[k.navn]}` : ''}
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      </aside>
      <main className="main">
        <div className="topbar">
          <div className="topbar-tittel">
            <div className="crumbs">dashboard / <span className="cur">{tabLabel}</span></div>
            <h1 className="h1">{tabLabel} <small>oppdatert {fmtDateTime(lastUpdated)}</small></h1>
          </div>
          <div className="topbar-pills">
            <MedlemSok members={members} onVelg={memberOpen.open}/>
            {/* Mobil: statusmerkene ligger bak denne knappen, så førsteskjermen går til innholdet. */}
            <button type="button" className="btn ghost sm status-knapp" aria-expanded={statusAapen}
              aria-label="Status og verktøy" onClick={()=>setStatusAapen(v=>!v)}>
              ⋯{isStyre && unmatched>0 && <span className="status-prikk"/>}
            </button>
            <div className={'topbar-status' + (statusAapen ? ' aapen' : '')}>
            <span className="pill kun-mobil">oppdatert {fmtDateTime(lastUpdated)}</span>
            {isStyre && unmatched>0 && (
              <button className="pill" onClick={gotoReconcile}
                title={'Oppmøte-navn som ikke er koblet til medlemsregisteret. '
                  + (umatchedeNavn != null ? umatchedeNavn + ' navn står bak ' : '')
                  + unmatched + ' oppmøterader. Klikk for å koble dem.'}
                style={{border:'none', cursor:'pointer', font:'inherit'}}>
                <span className="sw" style={{background:'var(--muted)'}}/>
                {umatchedeNavn != null ? `${umatchedeNavn} navn · ` : ''}{fmtN(unmatched)} oppmøter umatchet
              </button>
            )}
            {(() => {
              const f = freshnessInfo(meta, live, kpis, isStyre);
              const color = f.level==='fresh' ? 'var(--green)' : f.level==='stale' ? 'var(--amber)' : 'var(--coral)';
              // Teksten i merket trenger mørkere variant — de lyse er for prikken og kanten.
              const tekstFarge = f.level==='fresh' ? 'var(--green-ink)' : f.level==='stale' ? 'var(--accent-ink)' : 'var(--coral-ink)';
              const txt = f.ts==null
                ? 'Ingen import ennå'
                : `Eldste: ${f.navn} · ${f.days} ${f.days===1?'dag':'dager'} siden`;
              const weight = f.level==='old' ? 700 : 600;
              // Periode og check-ins sto som egne merker i topplinja. De sier noe
              // om det samme datagrunnlaget, så de bor i denne tooltipen nå.
              const tip = 'Ferskhet pr. datakilde — merket følger den eldste. Grønn ≤7 dager, gul 8–21, rød >21.\n'
                + f.kilder.map(k => `${k.navn}: ${k.ts==null ? 'aldri importert' : fmtDayMonth(k.ts)+' · '+k.days+' dager siden'}`).join('\n')
                + (periode ? `\n\nPeriode: ${periode}` : '')
                + `\nOppmøter: ${fmtN(kpis.totals.totalCheckins + liveSince(kpis, live).total)}`;
              return (
                <button type="button" className="pill pill-knapp" title={tip} aria-expanded={!!(merkeTips && merkeTips.id==='fersk')}
                  onClick={()=>visTips('fersk', tip)} style={{borderColor:color, color:tekstFarge, fontWeight:weight}}>
                  <span className="sw" style={{background:color}}/>{txt}
                </button>
              );
            })()}
            {/* Tallene på skjermen er husket fra forrige lasting i denne fanen. */}
            {!fersk && (
              <span className="pill" role="status" style={{color:'var(--muted)'}}
                title={loadError
                  ? 'Fikk ikke hentet ferske tall: ' + loadError + '. Viser tallene fra forrige lasting.'
                  : 'Viser tallene fra forrige lasting mens de ferske hentes.'}>
                <span className={'sw' + (loadError ? '' : ' blinker')} style={{background: loadError ? 'var(--coral)' : 'var(--muted)'}}/>
                {loadError ? 'ikke oppdatert' : 'oppdaterer …'}
              </span>
            )}
            {standardTerskler && (
              <button type="button" className="pill pill-knapp" style={{color:'var(--muted)'}}
                onClick={()=>visTips('terskler', 'Fikk ikke lest tersklene fra Sheets (dash_settings). «I dag»-listene bruker standardverdiene så lenge.')}
                title="Fikk ikke lest tersklene fra Sheets (dash_settings). «I dag»-listene bruker standardverdiene så lenge.">
                <span className="sw" style={{background:'var(--muted)'}}/>bruker standardterskler
              </button>
            )}
            {/* Én inngang for alt: årsrapport og månedsrapport er nå
                forhåndsvalg i rapportbyggeren, ikke to faste knapper. */}
            <DataKnapp members={members} live={live} departed={departed} meta={meta}
              okonomi={okonomi} kpis={kpis} isStyre={isStyre} terskler={terskler}/>
            <button className="btn ghost sm" aria-label="Innstillinger" onClick={()=>{ const ny = { ...hashQ, s: 'innstillinger' }; setTab('data'); setHashQ(ny); location.hash = '#data?' + qsAv(ny); }}
              title="Innstillinger — terskler, snapshots og hendelser ligger i Data-fanen">⚙</button>
            </div>
          </div>
        </div>
        {merkeTips && (
          <div className="merke-tips" role="note">
            <span>{merkeTips.tekst}</span>
            <button type="button" className="btn ghost xs" aria-label="Lukk forklaring" onClick={()=>setMerkeTips(null)}>✕</button>
          </div>
        )}
        {effTab==='idag' && <Today members={members} live={live} thresholds={terskler} q={hashQ} onEndreQ={endreQ}/>}
        {effTab==='trender' && <Trender kpis={kpis} charts={charts} live={live} members={members} kategoriBytter={kategoriBytter}
          events={events} snapshots={snapshots} departed={departed}
          q={hashQ} onEndreQ={endreQ}/>}
        {effTab==='register' && <Register kpis={kpis} q={hashQ} onEndreQ={endreQ}/>}
        {effTab==='kalender' && <Kalender q={hashQ} onEndreQ={endreQ}/>}
        {effTab==='innhold' && <Innhold q={hashQ} onEndreQ={endreQ}/>}
        {effTab==='okonomi' && isStyre && <Okonomi kpis={kpis} charts={charts}/>}
        {effTab==='data' && <DataFane kpis={kpis} charts={charts} live={live} meta={meta} isStyre={isStyre}
          terskler={terskler} brukerStandard={standardTerskler} q={hashQ} onEndreQ={endreQ}
          checkins={kpis.totals.totalCheckins + liveSince(kpis, live).total}
          okter={kpis.totals.sessionsTracked + liveSessionsSince(kpis, live)}/>}
      </main>
      {profilMedlem && <MemberProfile member={profilMedlem} onClose={()=>setProfilId(null)}/>}
      <BunnMeny tabs={visibleTabs} aktiv={effTab} onVelg={velgFane}
        merAapen={merAapen} onMer={()=>setMerAapen(v=>!v)}/>
    </div>
    </MemberOpenCtx.Provider>
  );
}

// Medlemssøk i topplinja — finn en person fra hvilken som helst fane og åpne
// profilen. Før fantes søk bare under Medlemmer. Barn står som «Fornavn E.»
// (maskert), og er søkbare slik.
const SOK_MAKS = 8;
function MedlemSok({ members, onVelg }) {
  const [q, setQ] = useState('');
  const [aapen, setAapen] = useState(false);
  const [valgt, setValgt] = useState(0);
  const s = q.trim().toLowerCase();
  const treff = React.useMemo(() => {
    if (!s || !members) return [];
    const ut = [], inni = [];
    for (const m of members) {
      const navn = String(m.navn || '').toLowerCase();
      // Treff på starten av et navneledd først («an» → Anders før Johan).
      if (navn.split(/\s+/).some(d => d.startsWith(s)) || navn.startsWith(s)) ut.push(m);
      else if (navn.includes(s) || String(m.epost || '').toLowerCase().includes(s)) inni.push(m);
    }
    const etterNavn = (a, b) => String(a.navn).localeCompare(String(b.navn), 'nb');
    return ut.sort(etterNavn).concat(inni.sort(etterNavn)).slice(0, SOK_MAKS);
  }, [s, members]);
  if (!members || !members.length) return null;
  const velg = (m) => { if (!m) return; setQ(''); setAapen(false); onVelg(m.id); };
  const tast = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setValgt(v => Math.min(treff.length - 1, v + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setValgt(v => Math.max(0, v - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); velg(treff[valgt]); }
    else if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); }
  };
  return (
    <div className="msok">
      <span className="mag" aria-hidden="true">⌕</span>
      <input type="search" value={q} placeholder="Finn medlem …" aria-label="Finn medlem"
        role="combobox" aria-expanded={aapen && !!s} aria-controls="msok-liste" aria-autocomplete="list"
        onChange={e => { setQ(e.target.value); setValgt(0); setAapen(true); }}
        onFocus={() => setAapen(true)}
        // Forsinket, så et klikk på et treff rekker å registreres først.
        onBlur={() => setTimeout(() => setAapen(false), 150)}
        onKeyDown={tast}/>
      {aapen && s && (
        <div className="msok-liste" id="msok-liste" role="listbox">
          {treff.length === 0 && <div className="msok-tom">Ingen treff på «{q.trim()}»</div>}
          {treff.map((m, i) => (
            <button type="button" key={m.id} role="option" aria-selected={i === valgt}
              className={i === valgt ? 'on' : ''} onMouseEnter={() => setValgt(i)}
              onMouseDown={e => e.preventDefault()} onClick={() => velg(m)}>
              <strong>{m.navn}</strong>
              <span>{m.kategori}{m.grading && m.grading.current ? ' · ' + m.grading.current.belt : ''}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Lasteskjerm: rammen med grå plassholdere, så siden ikke er tom mens
// tallene hentes. Samme oppsett som den statiske i index.html (#__tl_boot),
// slik at overgangen fra «koden lastes» til «tallene hentes» ikke synes.
function Skjelett() {
  return (
    <div className="app" aria-busy="true">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-badge">BJJ</div>
          <div>
            <div className="brand-title">bodø jiu jitsu</div>
            <div className="brand-meta">klubbpanel · sia 2016</div>
          </div>
        </div>
        <div className="nav">
          {TABS.slice(0, 5).map(x => <button key={x.id} disabled><span className="dot"/>{x.label}</button>)}
        </div>
      </aside>
      <main className="main">
        <div className="topbar"><div>
          <div className="crumbs">dashboard</div>
          <h1 className="h1">Henter tall …</h1>
        </div></div>
        <div className="grid-4">{[0,1,2,3].map(i => <div key={i} className="skj" style={{height:124}}/>)}</div>
        <div className="skj" style={{height:260, marginTop:30}}/>
        <div className="skj" style={{height:180, marginTop:16}}/>
      </main>
    </div>
  );
}

// Tegnforklaring for hendelsesmarkørene. Vises bare når det faktisk ligger
// hendelser i grafen — en tom forklaring er bare støy.
function HendelseTegnforklaring({ events }) {
  const typer = [];
  (events || []).forEach(e => { if (typer.indexOf(e.type) === -1) typer.push(e.type); });
  if (!typer.length) return null;
  return (
    <div style={{display:'flex', gap:12, flexWrap:'wrap', marginTop:10, fontSize:11,
      color:'var(--muted)', textTransform:'uppercase', letterSpacing:'.1em'}}>
      {typer.map(t => (
        <span key={t}>
          <span style={{display:'inline-block', width:2, height:9, marginRight:5,
            verticalAlign:'-1px', background: HENDELSE_FARGE[t] || HENDELSE_FARGE.annet}}/>{t}
        </span>
      ))}
    </div>
  );
}

// status: 'handling' (oransje — noe bør gjøres) eller 'bra' (grønt).
// Uten status er kortet nøytralt. Farge skal bety noe, ikke pynte.
// onKlikk: kortet blir en knapp (f.eks. åpner lista bak tallet).
function KPI({ label, value, unit, delta, deltaClass, status, onKlikk }) {
  return (
    <div className={'kpi-tile' + (status ? ' ' + status : '') + (onKlikk ? ' klikkbar' : '')}
      role={onKlikk ? 'button' : undefined} tabIndex={onKlikk ? 0 : undefined}
      onClick={onKlikk || undefined} onKeyDown={onKlikk ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onKlikk(); } } : undefined}>
      <div className="label">{label}</div>
      <div className="value">{value}{unit && <span className="unit">{unit}</span>}</div>
      {delta && <div className={'delta '+(deltaClass||'')}>{delta}</div>}
    </div>
  );
}

// title: helst det grafen FORTELLER («999 oppmøter — 4 % færre enn …»), ikke
// en gjentakelse av overskriften over. Uten title og corner: ingen topplinje.
function Tile({ title, corner, children, style }) {
  return (
    <div className="tile" style={style}>
      {(title || corner) && (
        <div className="tile-header">
          <div className="tile-title">{title}</div>
          {corner && <div className="tile-corner">{corner}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

// Delt «mest dedikerte»-tabell — brukes av Oversikt (topp 5) og Oppmøte
// (topp 10, med 2./3.-merker). Én kilde for kolonner, tomtilstand og
// umatchet-advarselen, så de to visningene ikke driver fra hverandre.
function LeaderboardTable({ live, rows: egneRader, limit, medals = false, emptyHint, unmatchedHint, forrigeNavn }) {
  // `rows` (valgfritt): ferdig filtrerte rader { id, navn, deltatt, sist, forrige }.
  // Uten dem brukes hele oppmøtehistorikken fra backend.
  const rows = egneRader || (live && live.leaderboard) || [];
  const visForrige = !!forrigeNavn;
  return (
    <>
      {rows.length > 0 ? (
        <table className="t">
          <thead><tr><th>#</th><th>Navn</th><th className="num">Oppmøter</th>
            {visForrige && <th className="num" title={forrigeNavn}>Endring</th>}
            <th className="num">Sist sett</th></tr></thead>
          <tbody>
            {rows.slice(0, limit).map((m, i) => (
              <tr key={m.id || m.navn}>
                <td className="dim tabular">{String(i + 1).padStart(2, '0')}</td>
                <td>
                  <MemberLink id={m.id}><strong>{m.navn}</strong></MemberLink>
                  {i === 0 && <span className="tag amber" style={{marginLeft:8}}>leder</span>}
                  {medals && i === 1 && <span className="tag green" style={{marginLeft:8}}>2.</span>}
                  {medals && i === 2 && <span className="tag coral" style={{marginLeft:8}}>3.</span>}
                </td>
                <td className="num" style={{color:'var(--amber)', fontWeight:700}}>{m.deltatt}</td>
                {visForrige && <td className="num" title={`${m.forrige} i ${forrigeNavn}`}><TrendDelta now={m.deltatt} prev={m.forrige}/></td>}
                <td className="num dim">{fmtDate(m.sist)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="dim" style={{fontSize:12}}>Ingen oppmøte-data ennå — {emptyHint}</div>
      )}
      {live && live.unmatched > 0 && (
        <div className="dim" style={{fontSize:11, marginTop:10, color:'var(--coral-ink)'}}>
          ⚠ {live.unmatched} oppmøter er ikke koblet til medlemmer ennå — listen kan være ufullstendig. {unmatchedHint}
        </div>
      )}
    </>
  );
}

function Avstemming() {
  const { members, actions, live } = useMembers();
  const [unmatched, setUnmatched] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState('');
  const [picks, setPicks] = React.useState({});
  const [importOpen, setImportOpen] = React.useState(false);
  const [cleanupOpen, setCleanupOpen] = React.useState(false);

  const sortedMembers = React.useMemo(
    () => (members || []).slice().sort((a, b) => String(a.navn).localeCompare(String(b.navn), 'no')),
    [members]);

  function load() {
    setBusy(true); setMsg('');
    actions.unmatchedAttendance()
      .then(list => setUnmatched(list || []))
      .catch(e => setMsg('Kunne ikke hente: ' + e.message))
      .then(() => setBusy(false));
  }
  function reconcile() {
    setBusy(true); setMsg('');
    actions.reconcileAttendance()
      .then(r => { setMsg(`Avstemt: ${r.matched} koblet · ${r.unmatched} gjenstår av ${r.total}.`); return actions.unmatchedAttendance(); })
      .then(list => setUnmatched(list || []))
      .catch(e => setMsg('Feil: ' + e.message))
      .then(() => setBusy(false));
  }
  function assign(name) {
    const memberId = picks[name];
    if (!memberId) return;
    setBusy(true);
    actions.assignMember(name, memberId)
      .then(() => { setUnmatched(u => (u || []).filter(x => x.name !== name)); setMsg(`«${name}» koblet.`); })
      .catch(e => setMsg('Feil: ' + e.message))
      .then(() => setBusy(false));
  }
  function ignore(name) {
    setBusy(true);
    actions.ignoreName(name, true)
      .then(() => { setUnmatched(u => (u || []).filter(x => x.name !== name)); setMsg(`«${name}» merket som tidligere medlem.`); })
      .catch(e => setMsg('Feil: ' + e.message))
      .then(() => setBusy(false));
  }

  const liveUnmatched = live && live.unmatched ? live.unmatched : 0;
  return (
    <>
      <div id="avstemming" className="section-h" style={{scrollMarginTop:80}}>Oppmøte-avstemming<span className="meta">styre · knytt oppmøte til medlemsregisteret</span></div>
      <Tile title="Identitetsbro" corner="avstemming">
        <div className="dim" style={{fontSize:12, lineHeight:1.6, marginBottom:12}}>
          Ukentlig oppmøte matches mot medlemmer på navn. Navn som ikke treffer kobles her én gang (huskes som alias) — eller merkes «Sluttet» hvis det er et tidligere medlem, så forsvinner det fra lista.
          {liveUnmatched>0 && <> <strong style={{color:'var(--coral-ink)'}}>{liveUnmatched} oppmøter</strong> mangler kobling akkurat nå.</>}
        </div>
        <div style={{display:'flex', gap:8, marginBottom:12, flexWrap:'wrap'}}>
          <button className="btn primary" disabled={busy} onClick={()=>setImportOpen(true)}>⤓ Importer ukesoppmøte</button>
          <button className="btn outline" disabled={busy} onClick={reconcile}>Kjør avstemming</button>
          <button className="btn ghost" disabled={busy} onClick={load}>Vis umatchede</button>
          <button className="btn ghost" disabled={busy} onClick={()=>setCleanupOpen(true)}
            title="Slett økter oppmøte-importen har opprettet i et datointervall — for å rydde etter en feilimport">Rydd opp i importerte økter…</button>
        </div>
        {msg && <div className="dim" style={{fontSize:12, marginBottom:10}}>{msg}</div>}
        {unmatched && unmatched.length === 0 && <div className="dim" style={{fontSize:12}}>Ingen umatchede navn 🎉</div>}
        {unmatched && unmatched.length > 0 && (
          <table className="t">
            <thead><tr><th>Oppmøte-navn</th><th className="num">Antall</th><th>Koble til medlem</th><th/></tr></thead>
            <tbody>
              {unmatched.map(u => (
                <tr key={u.name}>
                  <td><strong>{u.name}</strong></td>
                  <td className="num dim">{u.count}</td>
                  <td>
                    <select value={picks[u.name] || ''} onChange={e => setPicks(p => ({ ...p, [u.name]: e.target.value }))} style={{maxWidth:220}}>
                      <option value="">— velg medlem —</option>
                      {sortedMembers.map(m => <option key={m.id} value={m.id}>{m.navn}</option>)}
                    </select>
                  </td>
                  <td style={{display:'flex',gap:6}}>
                    <button className="btn ghost" disabled={busy || !picks[u.name]} onClick={() => assign(u.name)}>Koble</button>
                    <button className="btn ghost" disabled={busy} title="Skjul — tidligere medlem som har sluttet" onClick={() => ignore(u.name)}>Sluttet</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Tile>
      {importOpen && <AttendanceImportModal onClose={()=>setImportOpen(false)}/>}
      {cleanupOpen && <CleanupModal onClose={()=>setCleanupOpen(false)} onDone={load}/>}
    </>
  );
}

// Tema-balanse: hva trenes det på? Fordeling av loggede økter på grupper og
// kjernetemaer (posisjon + handling), med søkelys på hva som er underdekket
// siste 90 dager. Kjernetaksonomien speiler trener-appens tags.
const CORE_POS = ['guard','mount','sidekontroll','back','c2c','c2b','staende','turtle','beinlas'];
const CORE_ACT = ['passing','escapes','submissions','takedowns','sweeps','pins','guard-retention','overganger','sparring'];
// Etikettene ligger i dashboard-shared.jsx (DASH_GRUPPE_LABEL) — Innhold-fanen
// hadde sin egen kopi av de samme seks gruppene.
const GROUP_LABEL = DASH_GRUPPE_LABEL;

// Innhold følger det felles filteret: periode (fram til i dag) og gruppe
// styrer kortene, temabalansen og øktlista. «Sist trent» pr. tema ser
// alltid på hele historikken for gruppen — det er den som sier hvor lenge
// siden et tema faktisk ble trent.
function Innhold({ q, onEndreQ }){
  const { actions, trenere } = useMembers();
  const [rask, setRask] = useState(false);   // hurtigutfylling bak «Uten innhold»
  // Forrige svar vises med en gang (ingen «Laster …» ved fanebytte); det
  // ferske hentes uansett og erstatter det.
  const [data, setData] = useState(() => (DASH_API.sist ? DASH_API.sist('themes') : null));
  const [err, setErr] = useState('');
  // Søket i øktlista styres herfra, så et klikk i ordskyen kan fylle det.
  const [sok, setSok] = useState('');
  const listeRef = React.useRef(null);
  const velgOrd = (ord) => {
    setSok(ord);
    if (listeRef.current) listeRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  React.useEffect(() => { actions.fetchThemes().then(setData).catch(e => setErr(e.message || 'feil')); }, []);
  const p = (q && q.p) || '4u';
  const gruppe = (q && q.g) || 'alle';

  if (err && !data) return <div className="dim" style={{padding:20}}>Kunne ikke laste tema-balanse: {err}</div>;
  if (!data) return <div className="dim" style={{padding:20}}>Laster tema-balanse…</div>;
  const stripe = onEndreQ && <Kontrollstripe q={{ p, g: gruppe, fra: (q || {}).fra, til: (q || {}).til }} onEndre={onEndreQ} vis={['p','g']} />;
  if (!data.okter) return (
    <div>{stripe}<Tile title="Innhold">
      <div className="dim" style={{fontSize:12}}>Innhold-fanen krever oppdatert Code.gs-backend (dashThemes sender med øktene).</div>
    </Tile></div>
  );

  const r = periodeTilIdag(p, null, q);
  const iGruppe = data.okter.filter(o => gruppe === 'alle' || o.group === gruppe);
  const okter = iGruppe.filter(o => (!r.fra || o.date >= r.fra) && o.date <= r.til);
  // Åpen matte har ingen instruktør — ikke noe innhold å føre. Holdes utenfor
  // «med/uten innhold» (samme regel som Logging pr. gruppe og rapporten).
  const medInstruktor = okter.filter(o => o.group !== 'åpen matte');
  const medInnhold = medInstruktor.filter(oktHarInnhold);
  // Antall økter pr. tema i perioden (til «Underdekket»). «Sist trent» og
  // ukerytmen regnes i TemaUkekart (innhold-grafer.jsx).
  const antall = {};
  okter.forEach(o => igTemaer(o).forEach(t => { antall[t] = (antall[t] || 0) + 1; }));
  const underdekket = CORE_POS.concat(CORE_ACT).filter(k => !(antall[k] > 0));
  // Logging pr. gruppe ser på alle grupper i perioden (uavhengig av gruppevalget).
  const alleIPerioden = data.okter.filter(o => (!r.fra || o.date >= r.fra) && o.date <= r.til);
  const gNavn = gruppeNavnAv(gruppe);

  return (
    <div>
      {stripe}
      <div className="dim skjul-mobil" style={{fontSize:11.5, margin:'2px 2px 14px', lineHeight:1.6}}>
        Viser <strong>{r.navn}</strong>{r.fra ? ` (${r.fra} → ${r.til})` : ''} for {gNavn}. Perioden går fram til i dag.
      </div>
      <div className="grid-4">
        <KPI label="Økter" value={fmtN(okter.length)} delta={`loggede + importerte · ${gNavn}`}/>
        <KPI label="Med innhold" value={fmtN(medInnhold.length)}
          delta={medInstruktor.length ? `av ${fmtN(medInstruktor.length)} med instruktør · ${fmtPct(medInnhold.length/medInstruktor.length)}` : 'innholdstekst eller temaer'}/>
        <KPI label="Uten innhold" value={fmtN(medInstruktor.length - medInnhold.length)} delta={medInstruktor.length - medInnhold.length > 0 ? 'trykk for å fylle ut · åpen matte ikke med' : 'åpen matte ikke med'} status={medInstruktor.length - medInnhold.length > 0 ? 'handling' : null}
          onKlikk={medInstruktor.length - medInnhold.length > 0 ? () => setRask(true) : null}/>
        <KPI label="Underdekket" value={fmtN(underdekket.length)} delta={`av ${CORE_POS.length + CORE_ACT.length} kjernetemaer · ingen økter i perioden`} status={underdekket.length > 0 ? 'handling' : null}/>
      </div>

      {rask && <RaskUtfylling tittel={`Uten innhold · ${r.navn}`} under={gNavn}
        okter={medInstruktor.filter(o => !oktHarInnhold(o)).slice().sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')))}
        trainers={trenere || []} kjenteTags={(data.tags || []).map(t => t.tag)}
        onClose={() => { setRask(false); actions.fetchThemes().then(setData).catch(() => {}); }}/>}

      <div className="section-h">Temaer uke for uke<span className="meta">kjernetemaer · siste 12 uker · {gNavn} · lengst siden øverst</span></div>
      <TemaUkekart okter={iGruppe}/>

      <div className="section-h">Kommentarer og egne tags<span className="meta">{r.navn} · {gNavn}</span></div>
      <Ordsky okter={okter} onVelg={velgOrd}/>

      <div className="section-h">Hva trenes sammen<span className="meta">hovedemner og teknikker på samme økt · {r.navn} · {gNavn}</span></div>
      <TemaKoblinger okter={okter}/>

      <div className="section-h">Sparringtid<span className="meta">{r.navn} · alle grupper</span></div>
      <SparringPerGruppe okter={alleIPerioden}/>

      <div className="section-h">Logging pr. gruppe<span className="meta">{r.navn} · alle grupper</span></div>
      <LoggingPerGruppe okter={alleIPerioden} harInnhold={oktHarInnhold}/>

      <div className="section-h" ref={listeRef} style={{scrollMarginTop:16}}>Registrerte økter<span className="meta">{r.navn} · {gNavn}</span></div>
      <OktOversikt okter={okter} totalt={data.okter.length} sok={sok} onSok={setSok}/>
    </div>
  );
}

// Oversikt over registrerte økter: periode, økttype (gruppe), fritekstsøk og
// valgfri inndeling pr. økttype. Gruppen er allerede normalisert i Code.gs
// (dashNormGroup_), så det finnes ingen egen gruppelogikk her.
const OKT_SIDE = 40;
// «Registrert innhold» = trenerens innholdstekst eller temaer. Tittel alene
// teller ikke her: importerte økter får klassenavnet fra Spond som tittel.
const oktHarInnhold = o => !!(String(o.content || '').trim() || (o.tags && o.tags.length));

function OktRad({ o }){
  const [apen, setApen] = useState(false);
  const farge = DASH_GRUPPE_FARGE[o.group] || DASH_GRUPPE_FARGE.ukjent;
  const spar = calSparringTekst(o);
  const harDetaljer = !!(o.content || (o.tags && o.tags.length) || spar);
  return (
    <div onClick={() => harDetaljer && setApen(a => !a)}
      style={{padding:'10px 0', borderTop:'1px solid var(--border)', cursor: harDetaljer ? 'pointer' : 'default'}}>
      <div style={{display:'flex', justifyContent:'space-between', gap:10, alignItems:'baseline', flexWrap:'wrap'}}>
        <span style={{fontSize:13, fontWeight:600, minWidth:0}}>
          <span className="tag" style={{marginRight:8, background:farge, color:'#fff'}}>{GROUP_LABEL[o.group] || o.group}</span>
          {o.title || <span className="dim" style={{fontWeight:400}}>uten tittel</span>}
        </span>
        <span className="dim tabular" style={{fontSize:11.5, whiteSpace:'nowrap'}}>
          {fmtDate(o.date)}{o.time ? ` · ${o.time}` : ''}{o.trainer ? ` · ${o.trainer}` : ''}
          {o.attendance != null ? ` · ${o.attendance} oppmøtt` : ''}
        </span>
      </div>
      {o.group === 'ukjent' && o.rawGroup && <div className="dim" style={{fontSize:11, marginTop:3}}>Registrert gruppe: «{o.rawGroup}»</div>}
      {apen && o.content && <div className="dim" style={{fontSize:12, marginTop:6, lineHeight:1.5, whiteSpace:'pre-wrap'}}>{o.content}</div>}
      {apen && spar && <div className="dim" style={{fontSize:12, marginTop:6}}>{spar}</div>}
      {apen && o.tags && o.tags.length > 0 && (
        <div style={{display:'flex', gap:4, flexWrap:'wrap', marginTop:6}}>{o.tags.map(t => <span key={t} className="tag" style={{fontSize:11}}>{calTagNavn(t)}</span>)}</div>
      )}
    </div>
  );
}

// Periode og gruppe kommer fra det felles filteret (Innhold sender ferdig
// filtrerte økter). Her velges bare økttype, søk og innhold.
function OktOversikt({ okter, totalt, sok: sokUte, onSok }){
  const [type, setType] = useState('alle');
  const [sokInne, setSokInne] = useState('');
  // Innhold-fanen styrer søket (ordskyen fyller det); ellers eget søk.
  const sok = onSok ? (sokUte || '') : sokInne;
  const setSok = onSok || setSokInne;
  const [perType, setPerType] = useState(false);
  const [kunInnhold, setKunInnhold] = useState(false);
  const [antall, setAntall] = useState(OKT_SIDE);

  if (!okter) return (
    <Tile title="Økter">
      <div className="dim" style={{fontSize:12}}>Øktlisten krever oppdatert Code.gs-backend (dashThemes sender med øktene).</div>
    </Tile>
  );

  const iPeriode = okter.filter(o => !kunInnhold || oktHarInnhold(o));
  const q = sok.trim().toLowerCase();
  const treff = q ? iPeriode.filter(o =>
    [o.title, o.content, o.trainer, (o.tags || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0) : iPeriode;

  // Tellinger pr. økttype for valgt periode + søk (før typefilteret).
  const perGruppe = {};
  treff.forEach(o => { (perGruppe[o.group] || (perGruppe[o.group] = [])).push(o); });
  const typer = DASH_GRUPPER.filter(g => perGruppe[g]).concat(perGruppe.ukjent ? ['ukjent'] : []);
  const valgte = type === 'alle' ? treff : (perGruppe[type] || []);

  const snitt = (liste) => {
    const m = liste.filter(o => o.attendance != null);
    return m.length ? (m.reduce((s, o) => s + Number(o.attendance), 0) / m.length).toFixed(1) : '—';
  };

  return (
    <Tile title="Økter" corner={`${fmtN(valgte.length)} av ${fmtN(totalt || okter.length)}`}>
      <div className="chips" style={{marginBottom:10}}>
        <button className={'chip' + (type === 'alle' ? ' active' : '')} onClick={() => { setType('alle'); setAntall(OKT_SIDE); }}>Alle · {treff.length}</button>
        {typer.map(g => (
          <button key={g} className={'chip' + (type === g ? ' active' : '')} onClick={() => { setType(g); setAntall(OKT_SIDE); }}>
            {GROUP_LABEL[g] || g} · {(perGruppe[g] || []).length}
          </button>
        ))}
      </div>
      <div style={{display:'flex', gap:10, alignItems:'center', flexWrap:'wrap', marginBottom:12}}>
        <input type="search" value={sok} onChange={e => { setSok(e.target.value); setAntall(OKT_SIDE); }}
          placeholder="Søk i tittel, innhold, trener, temaer…"
          style={{flex:'1 1 220px', padding:'8px 12px', borderRadius:10, border:'1px solid var(--border)', background:'var(--card)', color:'var(--ink)', font:'inherit', fontSize:13}}/>
        <label style={{display:'flex', gap:6, alignItems:'center', fontSize:12.5, cursor:'pointer'}}>
          <input type="checkbox" checked={perType} onChange={e => setPerType(e.target.checked)}/> Del inn pr. økttype
        </label>
        <label style={{display:'flex', gap:6, alignItems:'center', fontSize:12.5, cursor:'pointer'}}>
          <input type="checkbox" checked={kunInnhold} onChange={e => { setKunInnhold(e.target.checked); setAntall(OKT_SIDE); }}/> Kun med registrert innhold
        </label>
      </div>

      {perType && type === 'alle' && treff.length > 0 && (
        <table className="t" style={{marginBottom:14}}>
          <thead><tr><th>Økttype</th><th className="num">Økter</th><th className="num">Med innhold</th><th className="num">Snitt oppmøte</th><th className="num">Siste økt</th></tr></thead>
          <tbody>
            {typer.filter(g => perGruppe[g]).map(g => {
              const l = perGruppe[g];
              return (
                <tr key={g} style={{cursor:'pointer'}} onClick={() => setType(g)}>
                  <td><span style={{display:'inline-block', width:8, height:8, borderRadius:2, marginRight:8, background:DASH_GRUPPE_FARGE[g]}}/>{GROUP_LABEL[g] || g}</td>
                  <td className="num">{l.length}</td>
                  <td className="num">{l.filter(oktHarInnhold).length}</td>
                  <td className="num">{snitt(l)}</td>
                  <td className="num dim">{fmtDate(l[0].date)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {valgte.length === 0 && <div className="dim" style={{fontSize:12}}>Ingen økter i utvalget.</div>}

      {perType ? (
        typer.filter(g => (type === 'alle' || g === type) && perGruppe[g]).map(g => (
          <div key={g} style={{marginTop:14}}>
            <div style={{fontSize:12, fontWeight:700, textTransform:'uppercase', letterSpacing:'.1em', color:DASH_GRUPPE_FARGE[g], marginBottom:4}}>
              {GROUP_LABEL[g] || g} <span className="dim" style={{fontWeight:500}}>· {perGruppe[g].length} {perGruppe[g].length === 1 ? 'økt' : 'økter'} · snitt {snitt(perGruppe[g])} oppmøtt</span>
            </div>
            {perGruppe[g].slice(0, antall).map(o => <OktRad key={o.id} o={o}/>)}
            {perGruppe[g].length > antall && <div className="dim" style={{fontSize:11, paddingTop:6}}>+{perGruppe[g].length - antall} flere</div>}
          </div>
        ))
      ) : (
        valgte.slice(0, antall).map(o => <OktRad key={o.id} o={o}/>)
      )}

      {(perType ? typer.some(g => (perGruppe[g] || []).length > antall) : valgte.length > antall) && (
        <button className="btn outline sm" style={{marginTop:12}} onClick={() => setAntall(n => n + OKT_SIDE)}>Vis flere</button>
      )}
    </Tile>
  );
}

// ── Trend-hjelpere: uke-serier pr. kategori / medlem (filtrert i trends-app) ──
// «I dag»-fanen regner fallende oppmøte med memberTrendRows() i
// dashboard-shared.jsx (alltid siste 26 uker, uavhengig av Trender-filteret).
function TrendDelta({ now, prev }){
  const d = now - prev;
  const col = d>0?'var(--green)':d<0?'var(--coral)':'var(--muted)';
  return <span style={{color:col, fontWeight:700, fontSize:12}}>{d>0?`▲ +${d}`:d<0?`▼ ${d}`:'— 0'}</span>;
}

// Endring for én serie: mot sammenligningsperioden når den finnes, ellers
// siste 4 mot forrige 4 uker innenfor perioden («Alt» har ingen forrige).
function trendEndring(obj, series, r, rc) {
  if (rc) return { na: sumIPeriode(obj, r), for: sumIPeriode(obj, rc) };
  return { na: sum4(series, 0), for: sum4(series, 4) };
}
const endringTekst = (rc) => (rc ? `${rc.navn}` : 'forrige 4 uker');

// Trend pr. medlemskategori: små ukesserier for perioden og gruppen som er
// valgt øverst i Trender. `kat` = { kategori: { mandag: n } }, eller null når
// backend er for gammel til å kunne filtrere på gruppe.
function TrendPerGruppe({ kat, uker, vis, r, rc, rcUfullstendig, fullFra, onVelgKat }){
  const groups = React.useMemo(()=>{
    if(!kat) return [];
    return Object.keys(kat).map(k=>{
      const series = uker.map(w=>kat[k][w]||0);
      const e = trendEndring(kat[k], series, r, rc);
      return { kat: k, series, visSerie: vis.uker.map(w=>kat[k][w]||0), total: series.reduce((s,v)=>s+v,0), na: e.na, for: e.for };
    }).filter(g=>g.total>0 || g.for>0).sort((a,b)=>b.total-a.total);
  }, [kat, uker, vis, r, rc]);
  if(!groups.length) return (
    <Tile>
      <div className="dim" style={{fontSize:12}}>{kat
        ? 'Ingen register-koblede oppmøter i perioden for dette utvalget.'
        : 'Gruppefilteret krever oppdatert Code.gs-backend (ny versjon i Apps Script).'}</div>
    </Tile>
  );
  return (
    <div className="grid-3">
      {groups.map(g=>{
        return (
          <Tile key={g.kat} title={g.kat.toLowerCase()} corner={`${fmtN(g.total)} oppmøter`}>
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'baseline', marginBottom:8, fontSize:12}}>
              <span className="dim">{rc ? 'perioden' : 'siste 4 uker'}: <strong style={{color:'var(--ink)'}}>{g.na}</strong> · {rcUfullstendig
                ? <>ingen data for {rc.navn}</>
                : <>{endringTekst(rc)}: {g.for}</>}</span>
              {!rcUfullstendig && <TrendDelta now={g.na} prev={g.for}/>}
            </div>
            <Spark data={g.visSerie} height={64} color="var(--accent)" fill="var(--accent-soft)"
              tvingSoyler={!!vis.toner} toner={vis.toner}
              labelAccessor={(d,i)=>ukeEtikett(vis.uker[i])}/>
            {onVelgKat && <div style={{marginTop:10}}><button type="button" className="lenke-knapp" onClick={()=>onVelgKat(g.kat)}>Se medlemmene</button></div>}
          </Tile>
        );
      })}
      {rcUfullstendig && (
        <div className="dim" style={{fontSize:11.5, lineHeight:1.6, gridColumn:'1 / -1'}}>
          Oppmøte pr. medlemskategori finnes fra {fmtDate(fullFra)}. Før det har vi bare Spond-eksporter uten kategori, så {rc.navn} kan ikke sammenlignes.
        </div>
      )}
    </div>
  );
}

// Trend pr. medlem: velg medlem → ukesserie for perioden, pluss størst
// endring opp/ned mot sammenligningsperioden. `mu` = { memberId: { mandag: n } }.
function TrendPerMedlem({ mu, members, uker, vis, r, rc }){
  const rows = React.useMemo(()=>{
    if(!mu) return [];
    const byId = {}; (members||[]).forEach(m=>{ byId[m.id]=m; });
    return Object.keys(mu).filter(id=>byId[id]).map(id=>{
      const series = uker.map(w=>mu[id][w]||0);
      const e = trendEndring(mu[id], series, r, rc);
      return { id, navn: byId[id].navn, kategori: byId[id].kategori || '', series,
        total: series.reduce((s,v)=>s+v,0), na: e.na, for: e.for };
    }).filter(x=>x.total>0 || x.for>0).sort((a,b)=>b.total-a.total);
  }, [mu, members, uker, r, rc]);
  const [selId, setSelId] = useState('');
  const [alle, setAlle] = useState(false);
  if(!rows.length) return (
    <Tile>
      <div className="dim" style={{fontSize:12}}>{mu
        ? 'Ingen register-koblede oppmøter i perioden for dette utvalget.'
        : 'Gruppefilteret krever oppdatert Code.gs-backend (ny versjon i Apps Script).'}</div>
    </Tile>
  );
  const sel = rows.find(x=>x.id===selId) || rows[0];
  const oppAlle = rows.filter(x=>x.na>x.for).sort((a,b)=>(b.na-b.for)-(a.na-a.for));
  const nedAlle = rows.filter(x=>x.na<x.for).sort((a,b)=>(a.na-a.for)-(b.na-b.for));
  const opp = alle ? oppAlle : oppAlle.slice(0,5);
  const ned = alle ? nedAlle : nedAlle.slice(0,5);
  const hjorne = rc ? `perioden vs ${rc.navn}` : 'siste 4 uker vs forrige 4';
  const moverRow = (x) => (
    <div key={x.id} style={{display:'flex', justifyContent:'space-between', alignItems:'baseline', gap:8, padding:'6px 0', borderBottom:'1px solid var(--border)', fontSize:12.5, cursor:'pointer'}}
      onClick={()=>setSelId(x.id)} title="Vis trend for medlemmet">
      <span style={{minWidth:0, overflowWrap:'anywhere'}}><MemberLink id={x.id}><strong>{x.navn}</strong></MemberLink>{x.kategori && <span className="dim" style={{marginLeft:6, fontSize:11}}>{x.kategori}</span>}</span>
      <span style={{whiteSpace:'nowrap', flex:'none'}}><span className="dim" style={{marginRight:8}}>{x.for} → {x.na}</span><TrendDelta now={x.na} prev={x.for}/></span>
    </div>
  );
  return (
    <>
      <Tile>
        <div style={{display:'flex', gap:14, alignItems:'center', marginBottom:12, flexWrap:'wrap'}}>
          <select value={sel.id} onChange={e=>setSelId(e.target.value)}
            style={{padding:'8px 12px', borderRadius:10, border:'1px solid var(--border)', background:'var(--card)', color:'var(--ink)', font:'inherit', fontSize:13}}>
            {rows.map(x=><option key={x.id} value={x.id}>{x.navn} · {x.total} oppmøter</option>)}
          </select>
          <MemberLink id={sel.id} style={{fontSize:12.5, fontWeight:700}}>{sel.navn}</MemberLink>
          <span className="dim" style={{fontSize:12}}>{rc ? 'perioden' : 'siste 4 uker'}: <strong style={{color:'var(--ink)'}}>{sel.na}</strong> · {endringTekst(rc)}: {sel.for}</span>
          <TrendDelta now={sel.na} prev={sel.for}/>
        </div>
        <Spark data={vis.uker.map(w=>mu[sel.id][w]||0)} height={110} color="var(--accent)" fill="var(--accent-soft)"
          tvingSoyler={!!vis.toner} toner={vis.toner} verdier
          labelAccessor={(d,i)=>ukeEtikett(vis.uker[i])} showAxis/>
      </Tile>
      {(opp.length>0 || ned.length>0) && (
        <div className="grid-2 tr-movers" style={{marginTop:16}}>
          <Tile title="Størst fremgang" corner={hjorne}>
            {opp.length ? opp.map(moverRow) : <div className="dim" style={{fontSize:12}}>Ingen med fremgang i perioden.</div>}
          </Tile>
          <Tile title="Størst nedgang" corner={hjorne}>
            {ned.length ? ned.map(moverRow) : <div className="dim" style={{fontSize:12}}>Ingen med nedgang i perioden.</div>}
          </Tile>
          {(oppAlle.length>5 || nedAlle.length>5) && (
            <div style={{gridColumn:'1 / -1'}}>
              <button type="button" className="lenke-knapp" onClick={()=>setAlle(v=>!v)}>
                {alle ? 'Vis bare de fem største' : `Vis alle (${oppAlle.length} opp · ${nedAlle.length} ned)`}</button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

// «Om dataene» — erstatter den gamle datafoten som sto under hver fane med
// faste filnavn og eventtall fra en engangsopptelling. Her vises bare verdier
// som faktisk regnes ut av dataene, ett sted, sammenfoldet.
function OmDataene({ kpis, live, meta, isStyre, checkins, okter, apen }) {
  const periode = dataPeriode(kpis, live);
  const kilder = freshnessSources(meta, isStyre);
  return (
    <details className="omdata" open={apen}>
      <summary>Om dataene</summary>
      <div className="omdata-body">
        <div>
          <div className="h">Grunnlag</div>
          <ul>
            <li>Periode: {periode || 'ingen datoer i grunnlaget ennå'}</li>
            <li>Oppmøter i hele grunnlaget: {fmtN(checkins)}</li>
            <li>Økter i hele grunnlaget: {fmtN(okter)} <span className="dim">(Spond-historikk + nyere økter i Sheets)</span></li>
            <li>Snitt pr. økt: {okter ? (checkins/okter).toFixed(1) : '—'} deltagere</li>
          </ul>
        </div>
        <div>
          <div className="h">Ferskhet pr. kilde</div>
          <ul>
            {kilder.map(k => (
              <li key={k.navn} style={k.ts!=null && k.level==='old' ? {color:'var(--coral-ink)'} : null}>
                {k.navn}: {k.ts==null ? 'aldri importert' : `${fmtDateTime(k.ts)} · ${k.days} ${k.days===1?'dag':'dager'} siden`}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="h">Forbehold</div>
          <ul>
            <li>Historisk oppmøte er gruppert på klassenavn (Spond), live på gruppe — de vises hver for seg.</li>
            <li>Live-tall telles først etter det historiske grunnlaget{histMaxWeek(kpis) ? ` (uke fra ${histMaxWeek(kpis)})` : ''}, så ingenting telles to ganger.</li>
            {live && live.unmatched>0 && <li>{fmtN(live.unmatched)} oppmøter er ikke koblet til registeret — per-medlem-tall kan være ufullstendige.</li>}
          </ul>
        </div>
      </div>
    </details>
  );
}

// Bunnmeny for mobil. Sidefeltet er skjult under 760 px (se index.html), og
// fire faner + «Mer» dekker det man faktisk bytter mellom på telefon.
// Enkle strekikoner til bunnmenyen (24×24, arver tekstfargen).
const MENY_IKON = {
  idag: <><circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.2l2.4 2.4 4.6-5"/></>,
  trender: <><path d="M4 18.5h16"/><path d="M5.5 15l4-4.5 3.5 3 5.5-7"/></>,
  register: <><circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19c.6-3.2 2.7-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="17" cy="9.5" r="2.4"/><path d="M16.5 14.2c2.2.2 3.6 1.7 4 4.3"/></>,
  kalender: <><rect x="4" y="5.5" width="16" height="14" rx="3"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/></>,
  mer: <><circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/></>,
};
function MenyIkon({ id }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{MENY_IKON[id] || MENY_IKON.mer}</svg>
  );
}

// Mobilmenyen: en flytende linje over hjem-streken. Den trekker seg unna når
// man ruller nedover (mer plass til innholdet) og kommer tilbake straks man
// ruller opp eller når bunnen.
function BunnMeny({ tabs, aktiv, onVelg, merAapen, onMer }) {
  const faste = MOBIL_FANER.map(id => tabs.find(t => t.id === id)).filter(Boolean);
  const resten = tabs.filter(t => MOBIL_FANER.indexOf(t.id) === -1);
  const iMer = resten.some(t => t.id === aktiv);
  const [skjult, setSkjult] = useState(false);
  useEffect(() => {
    let forrige = window.scrollY;
    const paaRull = () => {
      const y = window.scrollY;
      const bunn = y + window.innerHeight >= document.documentElement.scrollHeight - 40;
      if (y < 80 || bunn || y < forrige - 6) setSkjult(false);
      else if (y > forrige + 6) setSkjult(true);
      forrige = y;
    };
    window.addEventListener('scroll', paaRull, { passive: true });
    return () => window.removeEventListener('scroll', paaRull);
  }, []);
  useEffect(() => { setSkjult(false); }, [aktiv]);
  return (
    <>
      {merAapen && (
        <div className="mer-ark" onClick={onMer}>
          <div className="mer-liste" onClick={e => e.stopPropagation()}>
            {resten.map(t => (
              <button key={t.id} className={aktiv === t.id ? 'active' : ''} onClick={() => onVelg(t.id)}>{t.label}</button>
            ))}
          </div>
        </div>
      )}
      <nav className={'bunnmeny' + (skjult && !merAapen ? ' skjult' : '')} aria-label="Faner">
        {faste.map(t => (
          <button key={t.id} className={aktiv === t.id ? 'active' : ''} aria-current={aktiv === t.id ? 'page' : undefined}
            onClick={() => onVelg(t.id)}><MenyIkon id={t.id}/><span>{t.label}</span></button>
        ))}
        <button className={iMer || merAapen ? 'active' : ''} aria-expanded={merAapen} onClick={onMer}><MenyIkon id="mer"/><span>Mer</span></button>
      </nav>
    </>
  );
}

// Fordelinger — var en egen fane («Medlemsstatistikk»). Tallene beskriver
// registeret, så de hører hjemme over registeret, sammenfoldet: de fleste
// åpner Medlemmer for å finne én person, ikke for å se en kjønnsfordeling.
// `members` er UTVALGET (søk, kategori, belte, gruppe i Medlemmer-fanen), så
// fordelingene følger filteret. «Vekst over år» bygger på inn-/utmeldinger
// og gjelder alltid hele klubben.
function Fordelinger({ kpis, members, filtrert }) {
  // Samme aktiv-definisjon som mergeLiveKpis: «Ikke aktiv» er en parkert
  // medlemskapstype i Spond, og telles ikke i fordelingene.
  const liste = members || [];
  const aktiveU = liste.filter(m => !isInactiveTypeImp(m.medlemstype));
  const alle = liste.length;
  const parkert = alle - aktiveU.length;
  const fd = medlemsFordeling(aktiveU);
  const kvinner = fd.byKjonn.Kvinne || 0, menn = fd.byKjonn.Mann || 0;
  return (
    <details className="fordelinger">
      <summary>Fordelinger <span className="dim">· belte, alder, kjønn, medlemstype{filtrert ? ` · ${aktiveU.length} aktive i utvalget` : ''}</span></summary>
      <div className="grid-4" style={{marginTop:16}}>
        <KPI label={filtrert ? 'I utvalget' : 'I registeret'} value={alle}
          delta={`${fmtN(aktiveU.length)} aktive · ${fmtN(parkert)} parkert`}/>
        <KPI label="Junior + Knøtte" value={(fd.byKategori['Junior']||0)+(fd.byKategori['Knøtte']||0)} delta="9–14 år"/>
        <KPI label="Voksen + Student" value={(fd.byKategori['Voksen']||0)+(fd.byKategori['Student']||0)} delta="16+ år"/>
        <KPI label="Kvinneandel" value={menn+kvinner ? fmtPct(kvinner/(menn+kvinner)) : '—'} delta={`${kvinner} av ${menn+kvinner}`}/>
      </div>

      <div className="grid-3">
        <Tile title="Medlemstype">
          <div style={{display:'flex', gap:14, alignItems:'center', marginTop:6, flexWrap:'wrap'}}>
            <Donut data={Object.entries(fd.byKategori).map(([k,v])=>({label:k, value:v}))}
              colors={COLORS} centerValue={aktiveU.length} centerLabel="aktive"/>
            <div style={{flex:1, minWidth:130, fontSize:11}}>
              {Object.entries(fd.byKategori).map(([k,v],i) => (
                <div key={k} style={{display:'flex', justifyContent:'space-between', padding:'3px 0'}}>
                  <span><span style={{display:'inline-block',width:8,height:8,marginRight:6,background:COLORS[i%COLORS.length]}}/>{k}</span>
                  <span className="tabular">{v}</span>
                </div>
              ))}
            </div>
          </div>
        </Tile>
        <Tile title="Aldersfordeling">
          <HBar data={Object.entries(fd.byAgeBucket).map(([k,v])=>({label:k, value:v}))} color="#5A8DB0" height={18}/>
        </Tile>
        <Tile title="Kjønn">
          <div style={{display:'flex', gap:14, alignItems:'center', flexWrap:'wrap'}}>
            <Donut data={Object.entries(fd.byKjonn).map(([k,v])=>({label:k, value:v}))}
              colors={['#4F9BEA','#F2825F','#C0BED2']}
              centerValue={menn+kvinner ? fmtPct(menn/(menn+kvinner)) : '—'} centerLabel="menn"/>
            <div style={{flex:1, minWidth:120, fontSize:11}}>
              {Object.entries(fd.byKjonn).map(([k,v],i)=>(
                <div key={k} style={{padding:'3px 0', display:'flex', justifyContent:'space-between'}}>
                  <span><span style={{display:'inline-block',width:8,height:8,marginRight:6,background:['#4F9BEA','#F2825F','#C0BED2'][i%3]}}/>{k}</span>
                  <span className="tabular">{v}</span>
                </div>
              ))}
            </div>
          </div>
        </Tile>
      </div>

      <div className="grid-2-1">
        <Tile title="Belter — fordeling">
          {(() => {
            const rader = [
              {n:'Hvit', c:fd.byBelt['Hvit']||0, color:'#EFEDF8'},
              {n:'Grå/Hvit', c:fd.byBelt['Grå/Hvit']||0, color:'#9290A6'},
              {n:'Blå', c:(fd.byBelt['Blå']||0)+(fd.byBelt['Blått']||0), color:'#4F9BEA'},
              {n:'Lilla', c:fd.byBelt['Lilla']||0, color:'#B06FD6'},
              {n:'Brun', c:fd.byBelt['Brun']||0, color:'#B07A4A'},
              {n:'Sort', c:fd.byBelt['Sort']||0, color:'#2B2A3C'},
            ];
            const max = Math.max(1, ...rader.map(b=>b.c));
            const sum = Object.values(fd.byBelt||{}).reduce((a,b)=>a+b,0);
            const hvit = fd.byBelt['Hvit']||0;
            return (
              <>
                <div style={{display:'flex', flexDirection:'column', gap:6, marginTop:8}}>
                  {rader.map((b,i)=>(
                    <div key={i} className="bar-row">
                      <div className="name">
                        <span style={{width:10,height:10,background:b.color, border:'1px solid var(--border-strong)'}}/>
                        <span style={{textTransform:'uppercase',fontSize:11,letterSpacing:'.14em'}}>{b.n}</span>
                        <div className="meter"><div style={{width:(b.c/max)*100+'%', background:b.color}}/></div>
                      </div>
                      <span className="tabular" style={{textAlign:'right'}}>{b.c}</span>
                    </div>
                  ))}
                </div>
                <div className="dim" style={{fontSize:11, marginTop:14, lineHeight:1.6}}>
                  {sum
                    ? <>{fmtPct(hvit/sum)} av {sum} graderte medlemmer står fortsatt på hvitt belte — {sum-hvit} har farget belte.</>
                    : 'Ingen graderinger registrert ennå.'}
                </div>
              </>
            );
          })()}
        </Tile>
        <Tile title="Vekst over år" corner="hele klubben">
          <div style={{display:'flex', alignItems:'flex-end', gap:6, height: 180, padding: '8px 0'}}>
            {aarSerie(kpis).map(y=>{
              const sUp = kpis.signupsPerYear[y]||0;
              const c = kpis.deactPerYear[y]||0;
              const max = Math.max(1, ...Object.values(kpis.signupsPerYear));
              return (
                <div key={y} style={{flex:1, display:'flex', flexDirection:'column', alignItems:'center', gap:4}}>
                  <div className="dim" style={{fontSize:11}}>+{sUp}/-{c}</div>
                  <div style={{position:'relative', width:'100%', height: 130, display:'flex', flexDirection:'column', justifyContent:'flex-end'}}>
                    <div style={{height:(sUp/max)*130, background:'var(--amber)'}}/>
                    <div style={{height:(c/max)*130, background:'var(--coral)', opacity:.7}}/>
                  </div>
                  <div style={{fontSize:11, fontWeight:700}}>{y}</div>
                </div>
              );
            })}
          </div>
          <div style={{display:'flex', gap:12, fontSize:11, color:'var(--text-mut)', textTransform:'uppercase', letterSpacing:'.14em', marginTop:8}}>
            <span><span style={{display:'inline-block',width:8,height:8,background:'var(--amber)',marginRight:5}}/>nye</span>
            <span><span style={{display:'inline-block',width:8,height:8,background:'var(--coral)',marginRight:5}}/>sluttet</span>
          </div>
        </Tile>
      </div>
    </details>
  );
}

// Kohort-retention + avgang. Var egen fane («Kohort & Churn»); hører hjemme
// i Trender, som er stedet man spør «hvordan går det over tid».
function KohortSeksjon({ kpis, charts, departed }) {
  const t = kpis.totals;
  return (
    <>
      {(() => {
        const cs = charts.cohorts.filter(c => c.signups > 0);
        // Inneværende år: registeret viser bare dem som fortsatt trener, så
        // året står alltid på 100 %. Det tegnes dempet og uten prosent.
        const ferdige = cs.filter(c => String(c.year) !== String(AAR_NA));
        const ifjor = ferdige.length ? ferdige[ferdige.length - 1] : null;
        const eldst = ferdige.length > 1 ? ferdige[0] : null;
        return (
          <Tile title={ifjor
            ? `Av ${ifjor.signups} som meldte seg inn i ${ifjor.year}, trener ${ifjor.stillActive} fortsatt (${fmtPct(ifjor.retention)})`
            : 'Ingen hele innmeldingsår i grunnlaget ennå'}>
            <CohortBar cohorts={charts.cohorts} color1="#34B98C" color2="rgba(242,130,95,.35)" iAar={AAR_NA}/>
            <div className="graf-forklaring" style={{marginTop:14}}>
              <span><i className="gf-boks" style={{background:'#34B98C'}}/>trener fortsatt</span>
              <span><i className="gf-boks" style={{background:'rgba(242,130,95,.35)'}}/>har sluttet</span>
              <span>tallene over søylene: fortsatt aktive / innmeldte det året</span>
            </div>
            <OmTallene>
              {eldst && <>Av {eldst.signups} personer som meldte seg inn i {eldst.year} trener {eldst.stillActive} fortsatt ({fmtPct(eldst.retention)}). </>}
              Inneværende år er dempet: registeret viser bare dem som fortsatt trener, så året kan aldri få under 100 %.
            </OmTallene>
          </Tile>
        );
      })()}

      <div className="grid-3" style={{marginTop:16}}>
        <KPI label="Sluttet totalt" value={t.deactivated} delta={departed && departed.spond ? `personer · ${departed.holdtUtenfor||0} tilbake holdt utenfor` : departed && departed.total>0 ? `historisk + ${departed.total} sporet` : 'historisk grunnlag'} deltaClass="down"/>
        <KPI label="De som sluttet ble i snitt" value={(t.avgTenureDaysChurned/30).toFixed(1).replace('.', ',')} unit=" mnd"/>
        <KPI label="Dagens aktive har vært med i snitt" value={(t.avgTenureDaysActive/365).toFixed(1).replace('.', ',')} unit=" år" deltaClass="up"/>
      </div>

      <div className="section-h">Sluttet pr. år</div>
      <Tile title={(() => {
        const e = Object.entries(kpis.deactPerYear).filter(x => x[0] !== String(AAR_NA)).sort((x, y) => y[1] - x[1])[0];
        const iaar = kpis.deactPerYear[AAR_NA];
        return e ? `Flest sluttet i ${e[0]} (${fmtN(e[1])})${iaar != null ? ` — hittil i ${AAR_NA}: ${fmtN(iaar)}` : ''}` : null;
      })()}>
        <HBar data={Object.entries(kpis.deactPerYear).sort((a,b)=>a[0].localeCompare(b[0])).map(([k,v])=>({label: k === String(AAR_NA) ? k + ' (hittil)' : k, value:v}))} color="var(--coral)" height={22}/>
        <OmTallene>
          {departed && departed.spond
            ? <>Avgang kommer fra Spond-eksporten av tidligere medlemmer (Data → Tidligere medlemmer), én gang pr. person. Den som er medlem i dag, telles ikke som sluttet. Nye avganger mellom eksportene fanges av medlemsimporten.</>
            : departed && departed.fra
            ? <>Fra {fmtDate(departed.fra)} registreres avgang automatisk: hver medlemsimport noterer hvem som er falt ut siden forrige gang. Årene før det kommer fra det historiske grunnlaget.</>
            : <>Avgang før i dag kommer fra det historiske grunnlaget. Fra nå av noterer hver medlemsimport hvem som er falt ut siden forrige import.</>}
          {departed && departed.introTotal > 0 && <> Avsluttede introkurs der deltakeren ikke ble medlem, telles ikke som avgang ({departed.introTotal} i alt) — se konverteringen.</>}
        </OmTallene>
      </Tile>
    </>
  );
}

// Funnel for dem som meldte seg inn i valgt periode — samme tall som kortene
// «Nye medlemmer» og «Intro → fast» øverst (innmeldtStatus i trends-app.jsx).
// Den gamle funnelen leste «fast medlem nå» fra det frosne grunnlaget, der
// tallet var 0, og sto derfor som «Ikke beregnet» uansett hva som ble gjort.
function Funnel({ na, forrige, r, rc, konv }) {
  const andel = t => (t && t.av >= INTRO_MIN_FOR_PROSENT ? t.fast / t.av : null);
  if (!na) return (
    <Tile>
      <div className="dim" style={{fontSize:12}}>Ingen innmeldinger i perioden.</div>
    </Tile>
  );
  const pst = andel(na), pstFor = andel(forrige);
  const ute = na.borte + na.parkert;
  const trinn = [
    { lbl:'Innmeldt i perioden', v: na.av, sub:'første innmelding · én pr. person' },
    { lbl:'Fortsatt på introkurs', v: na.intro, sub:'ikke avgjort ennå', farge:'var(--amber)' },
    { lbl:'Fast medlem nå', v: na.fast, farge:'var(--green)',
      sub: pst != null ? `${Math.round(pst*100)} % av de innmeldte` : `for få til å regne prosent (< ${INTRO_MIN_FOR_PROSENT})` },
    { lbl:'Sluttet igjen', v: ute, farge:'var(--coral)',
      sub: na.parkert ? `${na.borte} ute av registeret · ${na.parkert} parkert` : 'ikke lenger i registeret' },
  ];
  return (
    <Tile title={`Av ${fmtN(na.av)} som meldte seg inn ${r.navn}, er ${fmtN(na.fast)} faste medlemmer nå${pst != null ? ` (${Math.round(pst*100)} %)` : ''}`}>
      <div style={{display:'flex', gap:24, padding:'10px 0', alignItems:'flex-start', flexWrap:'wrap'}}>
        {trinn.map(t => (
          <div key={t.lbl} style={{flex:1, minWidth:130}}>
            <div className="muted" style={{fontSize:12, fontWeight:600}}>{t.lbl}</div>
            <div style={{fontSize:36, fontWeight:700, color: t.farge || 'var(--ink)'}}>{fmtN(t.v)}</div>
            <div className="dim" style={{fontSize:11}}>{t.sub}</div>
          </div>
        ))}
      </div>
      {konv && (
        <div style={{padding:'12px 0', borderTop:'1px solid var(--border)', marginTop:8, fontSize:12.5, lineHeight:1.6}}>
          <strong>Introkurs avsluttet i perioden:</strong>{' '}
          {konv.andel != null
            ? <><strong style={{color:'var(--green-ink)'}}>{konv.videre}</strong> gikk videre til medlemskap, {konv.ikkeVidere} gjorde det ikke — <strong>{Math.round(konv.andel*100)} %</strong>.</>
            : konv.start ? 'ingen avsluttet introkurs i perioden.' : 'telles fra neste medlemsimport.'}
          {konv.start && konv.start > (r.fra || '') && <span className="dim"> Spores fra {fmtDate(konv.start)}.</span>}
        </div>
      )}
      <OmTallene>
        {rc && (forrige
          ? <>Til sammenligning: av {forrige.av} innmeldte i {rc.navn} er {forrige.fast} faste nå{pstFor != null ? ` (${Math.round(pstFor*100)} %)` : ''}. Et eldre kull har hatt lengre tid på å bestemme seg, så tallene er ikke helt like å lese. </>
          : <>Ingen innmeldinger i {rc.navn} å sammenligne med. </>)}
        Tallene følger alle som meldte seg inn i perioden — også dem som meldte seg rett inn som medlem — så «fast medlem nå» er ikke det samme som overgangen fra introkurs.
        Den står i linja over: hver medlemsimport lagrer hvem som går fra introkurs til medlemskap, og hvem som slutter som introdeltaker.
      </OmTallene>
    </Tile>
  );
}

// Søylegrafene vokser mot høyre. Uten dette starter de på 2021 og man må
// dra for å finne inneværende måned — som er den man alltid vil se først.
function useHoyreScroll(deps) {
  const ref = React.useRef(null);
  React.useEffect(() => {
    if (ref.current) ref.current.scrollLeft = ref.current.scrollWidth;
  }, deps);
  return ref;
}

function Okonomi({ kpis, charts }) {
  const t = kpis.totals;
  const { okonomi, okonomiActions } = useMembers();
  const [impOpen, setImpOpen] = useState(false);
  // ÉN periodevelger for hele fanen. Før hadde «Samlet inntekt» og
  // «Inntektstrend» hver sin, og de kunne stå på ulike perioder samtidig —
  // to grafer over samme tall som ikke var sammenlignbare.
  const [samletMnd, setSamletMnd] = useState(24);
  // Vipps-utsalg (merch) — lastes separat via samme styre-skjermede rute.
  const [vipps, setVipps] = useState(() => (DASH_API.sist ? DASH_API.sist('vipps') : null));
  const [vImpOpen, setVImpOpen] = useState(false);
  const [vStream, setVStream] = useState('butikk');
  const [okMnd, setOkMnd] = useState(null);   // måneden som er åpnet (ÅÅÅÅ-MM)
  const loadVipps = React.useCallback(() => {
    // Feature-detect: rett etter en deploy kan nettleseren sitte med en eldre
    // cachet api.js enn jsx-ene (script-tag vs. Babel-fetch caches ulikt).
    // Uten denne vakta krasjer hele fanen på DASH_API.fetchVipps is not a function.
    if (typeof DASH_API.fetchVipps !== 'function') { setVipps({ months: [], products: [] }); return; }
    DASH_API.fetchVipps().then(setVipps).catch(()=>setVipps(v => v || { months: [], products: [] }));
  }, []);
  useEffect(() => { loadVipps(); }, [loadVipps]);
  const ok = okonomi;
  const latestKey = ok && ok.keys.length ? ok.keys[ok.keys.length-1] : null;
  const latest = latestKey ? ok.months[latestKey] : null;
  // Netto pr. aktivt medlem: siste HELE måned (inneværende er halvferdig og
  // ville sett ut som et fall hver eneste måned).
  const forrigeYm = (() => {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  })();
  const sisteHele = ok && ok.months[forrigeYm] ? ok.months[forrigeYm] : null;
  const aktive = kpis.totals.activeMembers;
  // Refene lages her, i komponentkroppen: inni IIFE-ene under ligger de bak
  // tidlige return-er, og en hook som noen ganger kalles og noen ganger ikke
  // er en sikker vei til «Rendered more hooks than during the previous render».
  const samletRef = useHoyreScroll([samletMnd, ok && ok.keys.length, vipps && vipps.months.length]);
  const vippsRef = useHoyreScroll([vStream, samletMnd, vipps && vipps.months.length]);
  // Periodevalget gjelder HELE fanen: samlet inntekt, Vipps-kortene og
  // Vipps-grafen. Før fulgte Vipps-kortene kalenderåret og grafen hele
  // historikken, uansett hva som var valgt øverst.
  const naaYm = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })();
  const fraYm = samletMnd === 'all' ? '' : (() => {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - samletMnd + 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  })();
  const iOkPeriode = ym => (!fraYm || ym >= fraYm) && ym <= naaYm;
  const okPerLabel = samletMnd === 'all' ? 'hele perioden' : `siste ${samletMnd} mnd`;
  return (
    <div>
      <div className="kstripe">
        <div className="kstripe-felt">
          <span className="kstripe-lbl">Periode · gjelder hele fanen</span>
          <span className="chips">
            {[['6','6 mnd'],['12','12 mnd'],['24','24 mnd'],['all','Alt']].map(([v,l])=>(
              <button key={v} className={'chip'+(String(samletMnd)===v?' active':'')}
                onClick={()=>setSamletMnd(v==='all'?'all':Number(v))}>{l}</button>
            ))}
          </span>
        </div>
      </div>
      {(() => {
        // Samlet inntekt: kontingent (Spond) + varesalg (Vipps butikk + diverse).
        // Diverse regnes med i totalen — det er varesalg tilbake i tid (før butikken).
        const vm = (vipps && vipps.months) || [];
        const okM = (ok && ok.months) || {};
        const byYm = {};
        Object.keys(okM).forEach(k => { (byYm[k] = byYm[k] || { kont:0, but:0, div:0 }).kont += okM[k].netto || 0; });
        vm.forEach(m => {
          const b = byYm[m.month] = byYm[m.month] || { kont:0, but:0, div:0 };
          if (m.stream === 'butikk') b.but += m.netto; else b.div += m.netto;
        });
        const keys = Object.keys(byYm).sort();
        if (!keys.length) return null;
        // Kalendermåneder i perioden — samme utsnitt som Vipps-delen under.
        const shown = keys.filter(iOkPeriode);
        const totOf = k => byYm[k].kont + byYm[k].but + byYm[k].div;
        // Måneder før kontingenten ble importert har bare varesalg og ser ut
        // som et krakk i grafen. De holdes utenfor søylene (men ikke summene).
        const forsteKont = shown.find(k => byYm[k].kont > 0);
        const iGraf = forsteKont ? shown.filter(k => k >= forsteKont) : shown;
        const utelatt = shown.length - iGraf.length;
        const maxT = Math.max(1, ...iGraf.map(totOf));
        const kortMnd = k => MND_NO[parseInt(k.slice(5,7),10)-1] + ' ’' + k.slice(2,4);
        const tusen = v => fmtN(Math.round(v/1000)) + 'k';
        const hoy = iGraf.slice().sort((a,b)=>totOf(b)-totOf(a))[0];
        const lav = iGraf.slice().sort((a,b)=>totOf(a)-totOf(b))[0];
        // KPI-ene følger valgt periode (chips), ikke kalenderåret.
        const sumP = f => shown.reduce((s,k)=>s+byYm[k][f],0);
        const kontP = sumP('kont'), butP = sumP('but'), divP = sumP('div');
        const totP = kontP + butP + divP;
        const perLabel = samletMnd === 'all' ? 'hele perioden' : `siste ${samletMnd} mnd`;
        // Varesalg = 0 kan bety tre forskjellige ting, og de skal ikke se like
        // ut. Enten er ingenting importert, eller så ligger de importerte
        // månedene utenfor den valgte perioden, eller så er det faktisk null
        // salg. Bare det siste er et ekte nulltall.
        const vareInfo = (() => {
          const iPerioden = butP + divP;
          if (iPerioden > 0) return { harTall: true, tekst: '', kort: '' };
          if (!vipps) return { harTall: false, kort: 'laster …', tekst: '' };
          if (!vm.length) return {
            harTall: false, kort: 'ingen Vipps-import ennå',
            tekst: 'Ingen Vipps-data er importert. Last ned oppgjørsrapport (.csv) fra portal.vipps.no og bruk «Importer Vipps» nedenfor.',
          };
          const vMaaneder = vm.map(m => m.month).sort();
          const vNetto = vm.reduce((a, m) => a + m.netto, 0);
          const utenfor = vMaaneder[vMaaneder.length - 1] < shown[0];
          if (utenfor) return {
            harTall: false, kort: `data fram til ${monthLabel(vMaaneder[vMaaneder.length - 1])}`,
            tekst: `Vipps-dataene dekker ${monthLabel(vMaaneder[0])} → ${monthLabel(vMaaneder[vMaaneder.length - 1])}, `
              + `som er utenfor valgt periode (${perLabel}). Velg «Alt» for å se dem.`,
          };
          if (vNetto === 0) return {
            harTall: false, kort: 'importert, men alle beløp er 0',
            tekst: `${vm.length} Vipps-måneder er importert, men summerer til 0 kr. `
              + 'Oppgjørsrapporten teller bare rader der Type = «Belastning» og skiller butikk på '
              + 'Betalingsløsning = «Handlekurv» — stemmer ikke kolonnenavnene i eksporten, blir alt 0. '
              + 'Sjekk overskriftsraden i CSV-fila og importer på nytt.',
          };
          return {
            harTall: false, kort: 'ingen salg i perioden',
            tekst: `Vipps-data finnes (${monthLabel(vMaaneder[0])} → ${monthLabel(vMaaneder[vMaaneder.length - 1])}), `
              + 'men ingen av månedene i valgt periode har salg.',
          };
        })();
        const SEG = [
          { f:'div',  farge:'#D9A22E',       navn:'Diverse (historisk Vipps)' },
          { f:'but',  farge:'var(--blue)',   navn:'Butikk (Vipps)' },
          { f:'kont', farge:'var(--accent)', navn:'Kontingent (Spond)' },
        ];
        return (
          <>
            <div className="section-h">Samlet inntekt
              <span className="meta">kontingent + varesalg · netto · {okPerLabel}</span>
            </div>
            {vareInfo.tekst && (
              <div className="dim" style={{fontSize:11.5, lineHeight:1.6, margin:'0 2px 10px'}}>{vareInfo.tekst}</div>
            )}
            <div className={vareInfo.harTall ? 'grid-4' : 'grid-3'}>
              {vareInfo.harTall ? (
                <>
                  <KPI label="Samlet" value={fmtN(Math.round(totP))} unit=" kr" delta={perLabel}/>
                  <KPI label="Kontingent" value={fmtN(Math.round(kontP))} unit=" kr" delta={`Spond · ${perLabel}`}/>
                  <KPI label="Varesalg" value={fmtN(Math.round(butP+divP))} unit=" kr" delta={`butikk ${fmtN(Math.round(butP))} · diverse ${fmtN(Math.round(divP))}`}/>
                </>
              ) : (
                <>
                  {/* Uten varesalg i perioden er «Samlet» og «Kontingent» samme
                      tall to ganger. Da vises ett kort, og varesalget står som
                      «—» med grunnen — ikke som 0, som ville lest som «vi solgte
                      ingenting». */}
                  <KPI label="Samlet (kun kontingent)" value={fmtN(Math.round(totP))} unit=" kr" delta={`Spond · ${perLabel}`}/>
                  <KPI label="Varesalg" value="—" delta={vareInfo.kort}/>
                </>
              )}
              <KPI label="Snitt pr. måned" value={shown.length ? fmtN(Math.round(totP/shown.length)) : '—'} unit=" kr" delta={`${shown.length} mnd med data`}/>
            </div>
            <Tile title={iGraf.length > 1 ? `Høyeste måned: ${kortMnd(hoy)} (${tusen(totOf(hoy))}) — laveste: ${kortMnd(lav)} (${tusen(totOf(lav))})` : 'Samlet per måned'}>
              <div className="okbars" ref={samletRef}>
                {iGraf.map(k=>{
                  const b = byYm[k];
                  const segs = SEG.filter(s=>b[s.f]>0);
                  return (
                    <div key={k} className="okbar klikkbar" role="button" tabIndex={0} title={`${monthLabel(k)} — trykk for detaljer`}
                      onClick={()=>setOkMnd(k)} onKeyDown={e=>{ if(e.key==='Enter') setOkMnd(k); }}>
                      <div className="okbar-v tabular">{fmtN(Math.round(totOf(k)/100)/10)}k</div>
                      <div className="okbar-track">
                        {segs.map((s,i)=>(
                          <div key={s.f} className="okbar-seg" style={{
                            height:(b[s.f]/maxT)*100+'%', background:s.farge,
                            borderRadius: i===0 ? '6px 6px 0 0' : 0,
                          }} title={`${s.navn}: ${fmtN(Math.round(b[s.f]))} kr`}/>
                        ))}
                      </div>
                      <div className="okbar-l" title={monthLabel(k)}>
                        {MND_NO[parseInt(k.slice(5,7),10)-1]}
                        {(k.slice(5,7)==='01' || k===iGraf[0]) ? ' ’'+k.slice(2,4) : ''}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="grav-hint">Trykk på en måned for å se hva den består av.</div>
              {okMnd && byYm[okMnd] && (() => {
                const kr = v => fmtN(Math.round(v)) + ' kr';
                const o = okM[okMnd];
                const rader = [];
                if (o) {
                  rader.push({ navn: 'Kontingent (Spond)', sub: `${fmtN(o.antall || 0)} betalinger · brutto ${kr(o.brutto || 0)} · avgifter ${kr(o.avgifter || 0)}`, verdi: kr(o.netto || 0) });
                  Object.keys(o.byKategori || {}).map(n => { const v = o.byKategori[n]; return { n, v: typeof v === 'number' ? v : Number((v && (v.netto != null ? v.netto : v.brutto)) || 0) }; })
                    .sort((a, b) => b.v - a.v).forEach(x => rader.push({ navn: '– ' + x.n, verdi: kr(x.v) }));
                }
                vm.filter(m => m.month === okMnd).forEach(m => rader.push({
                  navn: m.stream === 'butikk' ? 'Butikk (Vipps)' : 'Diverse (historisk Vipps)',
                  sub: `${fmtN(m.antall || 0)} salg · brutto ${kr(m.brutto || 0)} · gebyr ${kr(m.gebyr || 0)}`, verdi: kr(m.netto || 0) }));
                return <GravListe tittel={monthLabel(okMnd)} under={`Samlet netto ${kr(totOf(okMnd))}`}
                  seksjoner={[{ navn: 'Inntekter', rader, tom: 'Ingen linjer denne måneden.' }]} onClose={()=>setOkMnd(null)}/>;
              })()}
              <div className="oklegend">
                {[...SEG].reverse().map(s=>(
                  <span key={s.f}><i style={{background:s.farge}}/>{s.navn}</span>
                ))}
              </div>
              {utelatt > 0 && (
                <div className="dim" style={{fontSize:11.5, marginTop:10}}>
                  Kontingent er importert fra {monthLabel(forsteKont)}. {utelatt} {utelatt===1?'tidligere måned':'tidligere måneder'} med bare varesalg er ikke tegnet, men er med i summene over.
                </div>
              )}
            </Tile>
          </>
        );
      })()}

      <div className="section-h" style={{marginTop:26}}>Faktiske utbetalinger<span className="meta">siste importerte måned · netto etter avgifter</span></div>
      {!ok ? <Tile title="Laster">…</Tile> : (
      <>
      <div className="grid-4">
        <KPI label={latest? 'Netto · '+monthLabel(latestKey):'Netto'} value={latest?fmtN(latest.netto):'—'} unit=" kr" delta={latest?`${latest.antall} betalinger`:'ingen data'}/>
        <KPI label="Brutto" value={latest?fmtN(latest.brutto):'—'} unit=" kr" delta="før avgifter"/>
        <KPI label="Spond-avgifter" value={latest?fmtN(latest.avgifter):'—'} unit=" kr" delta={latest&&latest.brutto?fmtPct(latest.avgifter/latest.brutto,1):''} deltaClass="down"/>
        <KPI label="Netto pr. aktivt medlem" value={sisteHele && aktive ? fmtN(sisteHele.netto/aktive) : '—'}
          unit={sisteHele && aktive ? ' kr/mnd' : ''}
          delta={sisteHele && aktive ? `${monthLabel(forrigeYm)} · ${fmtN(aktive)} aktive`
            : 'ingen tall for siste hele måned'}/>
      </div>

      {latest && Object.keys(latest.byKategori).length>0 && (
        <>
        <div className="section-h" style={{marginTop:26}}>Inntekt pr. kategori<span className="meta">{monthLabel(latestKey)} · netto</span></div>
        <Tile title={(() => {
          const e = Object.entries(latest.byKategori).sort((a,b)=>b[1]-a[1]);
          const sum = e.reduce((x,y)=>x+y[1],0);
          return sum > 0 ? `${e[0][0]} står for ${Math.round(e[0][1]/sum*100)} % av kontingenten` : null;
        })()}>
          <HBar data={Object.entries(latest.byKategori).sort((a,b)=>b[1]-a[1]).map(([k,v])=>({label:k, value:v}))} color="var(--accent)" height={20}/>
        </Tile>
        </>
      )}
      </>
      )}

      {(() => {
        const vm = (vipps && vipps.months) || [];
        const vp = (vipps && vipps.products) || [];
        const shown = vm.filter(m => m.stream === vStream && iOkPeriode(m.month)).sort((a,b)=>a.month.localeCompare(b.month));
        const maxV = shown.length ? Math.max(1, ...shown.map(m=>m.netto)) : 1;
        const iYr = vm.filter(m => m.stream==='butikk' && iOkPeriode(m.month));
        const nettoYr = iYr.reduce((s,m)=>s+m.netto,0);
        const gebyrYr = iYr.reduce((s,m)=>s+m.gebyr,0);
        const antallYr = iYr.reduce((s,m)=>s+m.antall,0);
        const hasDiverse = vm.some(m=>m.stream==='diverse');
        return (
          <>
            <div className="section-h" style={{marginTop:32}}>Utsalg — Vipps
              <span className="meta" style={{display:'flex', gap:8, alignItems:'center'}}>
                {hasDiverse && (
                  <span className="chips">
                    {[['butikk','Butikk'],['diverse','Diverse (historisk)']].map(([v,l])=>(
                      <button key={v} className={'chip'+(vStream===v?' active':'')} onClick={()=>setVStream(v)}>{l}</button>
                    ))}
                  </span>
                )}
                <button className="btn primary sm" onClick={()=>setVImpOpen(true)}>Importer Vipps</button>
              </span>
            </div>
            {vm.length === 0 ? (
              <Tile title="Utsalg">
                <div className="muted" style={{padding:24, fontSize:13, lineHeight:1.7}}>
                  Ingen Vipps-data importert ennå. Last ned <strong>oppgjørsrapport (.csv)</strong> og <strong>salgsrapport (.xlsx)</strong> fra portal.vipps.no for hele perioden, og klikk «Importer Vipps».
                </div>
              </Tile>
            ) : (
              <>
                <div className="grid-4">
                  <KPI label="Netto butikk" value={fmtN(Math.round(nettoYr))} unit=" kr" delta={`${antallYr} ordre · ${okPerLabel}`}/>
                  <KPI label="Vipps-gebyr" value={fmtN(Math.round(gebyrYr))} unit=" kr" delta={okPerLabel} deltaClass="down"/>
                  <KPI label="Snitt pr. ordre" value={antallYr ? fmtN(Math.round(nettoYr/antallYr)) : '—'} unit=" kr"/>
                  <KPI label="Netto totalt" value={fmtN(Math.round(vm.filter(m=>m.stream==='butikk').reduce((s,m)=>s+m.netto,0)))} unit=" kr" delta="butikken · all historikk"/>
                </div>
                <Tile title={`Netto per måned · ${VIPPS_STREAM_LABEL[vStream].toLowerCase()}`}>
                  {shown.length > 0 ? (
                    <div className="okbars" ref={vippsRef}>
                      {shown.map(m=>(
                        <div key={m.month} className="okbar">
                          <div className="okbar-v tabular">{fmtN(Math.round(m.netto/100)/10)}k</div>
                          <div className="okbar-track"><div className="okbar-fill" style={{height:(m.netto/maxV)*100+'%'}}/></div>
                          <div className="okbar-l" title={monthLabel(m.month)}>
                            {MND_NO[parseInt(m.month.slice(5,7),10)-1]}
                            {(m.month.slice(5,7)==='01' || m.month===shown[0].month) ? ' ’'+m.month.slice(2,4) : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : <div className="muted" style={{padding:24}}>Ingen måneder i denne strømmen.</div>}
                  {vStream==='diverse' && <div className="dim" style={{fontSize:11, marginTop:12, lineHeight:1.6}}>«Diverse» er den gamle Valgfritt beløp-strømmen — blandet innhold (utstyr, seminar, stevnepåmelding). Butikken tok over i 2026.</div>}
                </Tile>
                {vp.length > 0 && (
                  <>
                    <div className="section-h" style={{marginTop:26}}>Hva selger<span className="meta">vippsbutikken · all historikk (salgsrapporten har ikke måned) · brutto</span></div>
                    <Tile>
                      <HBar data={vp.slice().sort((a,b)=>b.belop-a.belop).slice(0,12).map(p=>({label:`${p.navn} · ${p.antall} stk`, value:p.belop}))} color="var(--accent)" height={20} labelWidth={260}/>
                    </Tile>
                  </>
                )}
              </>
            )}
            {vImpOpen && <VippsImportModal onClose={()=>setVImpOpen(false)} onSaved={loadVipps}/>}
          </>
        );
      })()}

      <div className="section-h" style={{marginTop:32}}>Estimert kontingent<span className="meta">modellert fra medlemstall × pris</span></div>
      <div style={{padding:'14px 16px', borderRadius:'calc(16px * var(--rscale))', background:'var(--accent-bg)', marginBottom:20, fontSize:12, color:'var(--ink-soft)'}}>
        <span className="tag amber" style={{marginRight:10}}>estimat</span>
        Beregnet ut fra antall aktive medlemmer × pris pr. medlemstype. Junior-semesterpris (1500,-) fordelt over 6 mnd. Tar ikke hensyn til intro-kurs, drop-in eller arrangementsinntekter.
      </div>
      <div className="grid-4">
        <KPI label="Beregnet kontingent pr. måned" value={fmtN(t.mrr)} unit=" kr" delta="medlemmer × pris"/>
        <KPI label="Beregnet kontingent pr. år" value={fmtN(t.arr)} unit=" kr" delta="måneden × 12"/>
        <KPI label="Snitt pr. medlem" value={t.activeMembers ? fmtN(t.mrr/t.activeMembers) : '—'} unit=" kr/mnd"/>
        <KPI label="Betalende medlemmer" value={charts.pricing.filter(p=>p.monthly>0).reduce((s,p)=>s+p.count,0)} delta={`av ${t.activeMembers} aktive`}/>
      </div>
      <div className="section-h">Inntekt pr. medlemstype</div>
      <Tile>
        <table className="t">
          <thead><tr><th>Medlemstype</th><th className="num">Antall</th><th className="num">Pris/mnd</th><th className="num">Pr. måned</th><th className="num">Andel</th></tr></thead>
          <tbody>
            {charts.pricing.map(p=>(
              <tr key={p.type}>
                <td>{p.type}</td>
                <td className="num">{p.count}</td>
                <td className="num">{p.monthly>0 ? fmtN(p.monthly)+' kr' : <span className="dim">—</span>}</td>
                <td className="num"><strong style={{color:'var(--amber)'}}>{fmtN(p.mrr)} kr</strong></td>
                <td className="num">{fmtPct(p.mrr/t.mrr)}</td>
              </tr>
            ))}
            <tr style={{borderTop:'1px solid var(--amber)'}}>
              <td><strong>Sum</strong></td>
              <td className="num"><strong>{t.activeMembers}</strong></td>
              <td/>
              <td className="num"><strong style={{color:'var(--amber)'}}>{fmtN(t.mrr)} kr</strong></td>
              <td className="num"><strong>100%</strong></td>
            </tr>
          </tbody>
        </table>
      </Tile>

      <div className="section-h">Sammensetning av inntekt</div>
      <div className="grid-1-2">
        <Tile title="Fordeling">
          <Donut data={charts.pricing.filter(p=>p.mrr>0).map(p=>({label:p.type, value:p.mrr}))}
                 size={220} thickness={32} colors={COLORS}
                 centerValue={fmtN(t.mrr)} centerLabel="kr/mnd"/>
        </Tile>
        <Tile title="Pr. medlemstype">
          <HBar data={charts.pricing.filter(p=>p.mrr>0).map(p=>({label:p.type.split(' ').slice(0,3).join(' '), value:p.mrr}))} color="var(--accent)" height={22}/>
        </Tile>
      </div>
      {impOpen && <OkonomiImportModal onClose={()=>setImpOpen(false)}/>}
    </div>
  );
}

const root = ReactDOM.createRoot(document.getElementById('root'));
// Filene lastes i rekkefølge, men alt kalles først ved render — så trends-app
// og data-tab kan bruke disse selv om de lastes før denne fila.
Object.assign(window, {
  KPI, Tile, LeaderboardTable, TrendDelta, TrendPerGruppe, TrendPerMedlem,
  HendelseTegnforklaring, Avstemming, OmDataene, Fordelinger, KohortSeksjon, Funnel,
  blendedWeeklyEntries, liveSince, liveSessionsSince, histMaxWeek, sheetsFullstendigFra, liveGruppeStats,
  ukeEtikett, isoUkenr, hexA, dataPeriode, freshnessSources, aarSerie, AAR_NA, COLORS,
  oktHarInnhold,
});
root.render(<MembersProvider><App /></MembersProvider>);
