/**
 * Treningslogg — Apps Script Web App
 * Bodø Jiu Jitsu
 *
 * Knytter en Google Sheet til en HTTPS-endpoint slik at
 * mobil-appen kan lese og skrive økter.
 *
 * Deploy:
 *   1. Åpne Sheets-fila → Extensions → Apps Script
 *   2. Lim inn denne fila som Code.gs
 *   3. Deploy → New deployment → Type: Web app
 *      - Execute as: Me (din konto)
 *      - Who has access: Anyone
 *   4. Kopier Web app URL og lim inn i app/api.js
 */

// ─── Konfigurasjon ─────────────────────────────────────────────────
// Nøkkelen mellom Cloudflare-proxyen og Apps Script ligger IKKE i koden.
// Repoet er offentlig, så en nøkkel her er en nøkkel for alle. Den ligger i
// Script Properties (Prosjektinnstillinger → Skriptegenskaper) under navnet
// SHARED_TOKEN, og samme verdi i Cloudflare Pages som APPS_SCRIPT_TOKEN.
// Nettleseren ser den aldri — proxyen legger den på.
// Lag/bytt nøkkel: kjør _lagNyNokkel() fra editoren.
// Mangler nøkkelen, avvises ALLE kall (trygg standard).
function sharedToken_() {
  return PropertiesService.getScriptProperties().getProperty('SHARED_TOKEN') || '';
}

// Kjør manuelt fra editoren. Lager en ny tilfeldig nøkkel, lagrer den i
// Script Properties og skriver den i loggen, så du kan lime den inn i
// Cloudflare (APPS_SCRIPT_TOKEN). Den gamle nøkkelen slutter å virke
// umiddelbart — appene er nede til Cloudflare har fått den nye.
function _lagNyNokkel() {
  const nokkel = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('SHARED_TOKEN', nokkel);
  Logger.log('Ny nøkkel lagret i Script Properties. Kopier denne til Cloudflare som APPS_SCRIPT_TOKEN:');
  Logger.log(nokkel);
}

const SHEET_NAMES = {
  sessions: 'sessions',
  planned:  'planned',
  trainers: 'trainers',
  members:  'members',
  attendance: 'attendance',
  // Bygg motoren — fotball-egentreningsapp på /fotball
  bmEntries: 'bm_entries',
  bmSettings: 'bm_settings',
  bmWeekGoals: 'bm_week_goals',
  // Klubbdashboard på /dashboard — eget medlemsregister med gradering + økonomi.
  // Holdt adskilt fra 'members' (oppmøte-matching) i denne fasen; samkjøring
  // av de to medlemslistene er planlagt til en senere fase.
  dashMembers: 'dash_members',
  dashGrading: 'dash_grading',
  dashOkonomi: 'dash_okonomi',
  dashMeta: 'dash_meta',
  // Vipps-utsalg (merch): månedstall pr. strøm + produkttopp fra salgsrapport.
  dashVipps: 'dash_vipps',
  dashVippsProd: 'dash_vipps_produkter',
  // Medlemmer som har forsvunnet ut av en medlemsimport. Registeret
  // overskrives ved hver import, så uten dette arket finnes det ingen
  // historikk over hvem som har sluttet — og churn kan ikke regnes.
  dashDeparted: 'dash_departed',
  // Bytte av medlemstype mellom to medlemsimporter (Introkurs → Student …).
  // Registeret overskrives, så dette er eneste spor av at noen gikk fra
  // introkurs til vanlig medlemskap — grunnlaget for konverteringstallet.
  dashKategoriBytter: 'dash_kategori_bytter',
  // Historiske nøkkeltall (oppmøte 2023–april 2026, kohorter, avgang pr. år,
  // prisfordeling) som før lå i dashboard/data/kpis.json i det offentlige
  // repoet. Lagret som JSON delt over flere celler (maks 50 000 tegn pr. celle).
  dashHistorikk: 'dash_historikk',
  // Kopi av de fire arkene en medlemsimport skriver til, tatt rett før
  // importen. Overskrives ved neste import. Rulles tilbake med
  // _gjenopprettForrigeImport() fra editoren.
  dashMembersForrige: 'dash_members_forrige',
  dashGradingForrige: 'dash_grading_forrige',
  dashDepartedForrige: 'dash_departed_forrige',
  dashKategoriBytterForrige: 'dash_kategori_bytter_forrige',
  // Driftsinnstillinger («I dag»-terskler) — lå tidligere i hver nettleser.
  dashSettings: 'dash_settings',
  // Ukentlige aggregater. Registeret overskrives ved hver import, så uten
  // disse radene finnes ingen historikk over hvordan klubben så ut før.
  dashSnapshots: 'dash_snapshots',
  // Hendelser som forklarer grafene (ferie, gradering, arrangement …).
  dashEvents: 'dash_events',
  // Oppfølgingslogg for radene i «I dag» (kontaktet / utsatt / notat).
  dashFollowup: 'dash_followup',
  // Spond-historikk fra før Sheets-æraen, kun for nåværende medlemmer.
  // Legges inn manuelt (Fil → Importer) og leses bare — se dashAttHistorikk_.
  dashAttHistorikk: 'dash_att_historikk',
};

// posSparMin / friSparMin = minutter posisjonssparring og fri sparring.
// Nye kolonner legges ALLTID til sist — arket leses etter posisjon, ikke navn.
const SESSION_COLS = ['id','date','time','group','trainer','title','content','tags','attendance','createdAt','updatedAt','posSparMin','friSparMin'];
const PLANNED_COLS = ['id','date','time','group','trainer','title'];
// trainers: felles trenerliste. 'active' = vises når økter logges (kalender,
// trener-appen). 'graderer' = kan stå som «gradert av» i dashboardet. Kolonnen
// kom til senere: tom = ikke graderer (overskriften legges til ved første lagring).
const TRAINER_COLS = ['id','name','active','graderer','memberId'];
const MEMBER_COLS  = ['name','aliases','active'];
const ATTENDANCE_COLS = ['sessionId','memberName','importedAt','memberId'];
// 'user'-kolonnen er tom i single-user-modus, klar for skalering når
// flere brukere kommer på /fotball. 'program'-kolonna noterer hvilket
// program raden tilhører (ungdom/junior/rg). Tom = ungdom (legacy).
const BM_ENTRY_COLS    = ['id','user','program','date','okt','parts','rekord','note','xp','createdAt'];
const BM_SETTINGS_COLS = ['user','program','key','value'];
// Ukemål per uke — låser inn hvilket mål som gjaldt da uka pågikk, så
// streak ikke regnes feil med tilbakevirkende kraft når målet endres.
const BM_WEEKGOAL_COLS = ['user','program','week','goal'];

// ─── Dashboard (/dashboard) ────────────────────────────────────────
// dash_members: medlemsregister. Gjeldende belte denormaliseres hit for
// lesbarhet i Sheets; full historikk ligger i dash_grading.
const DASH_MEMBER_COLS = ['id','fornavn','etternavn','navn','kategori','medlemstype',
  'prisMnd','epost','mobil','kjonn','innmeldingsdato','fodselsdato','alder','adresse',
  'postnr','poststed','minor','beltCurrent','stripesCurrent','beltSince',
  'oppmoteCheckins','oppmotePct','oppmoteSiste','updatedAt'];
// dash_grading: én rad per graderingshendelse.
const DASH_GRADING_COLS = ['memberId','eventId','date','kind','belt','stripes','by','note','seq','createdAt'];
// dash_okonomi: faktiske månedstall fra Spond. byKategori lagres som JSON-streng.
const DASH_OKONOMI_COLS = ['month','netto','brutto','avgifter','antall','byKategori','updatedAt'];
// dash_vipps: Vipps-utsalg pr. måned og strøm ('butikk' = Handlekurv/vippsbutikken,
// 'diverse' = Valgfritt beløp — historisk blandet strøm). Fra oppgjørsrapport-CSV.
const DASH_VIPPS_COLS = ['month','stream','brutto','gebyr','netto','antall','updatedAt'];
// dash_vipps_produkter: produkttopp fra salgsrapport-xlsx (hele perioden, overskrives).
const DASH_VIPPS_PROD_COLS = ['navn','antall','belop','updatedAt'];
// dash_meta: nøkkel/verdi for import-metadata (sist importert, antall …).
const DASH_META_COLS = ['key','value'];
// dash_departed: én rad per AVGANG (ikke per person). 'sluttet' er datoen
// importen først savnet dem — ikke nødvendigvis datoen de faktisk sluttet.
// 'gjeninnmeldt' settes når personen dukker opp igjen. Slutter de igjen,
// blir det en ny rad.
// 'kilde': 'spond' = fra Spond-eksporten av tidligere medlemmer (én rad pr.
// person, ekte deaktiveringsdato — se dashImportUtmeldinger), ellers sporet
// av medlemsimporten (dashTrackDepartures).
// Den som er medlem i dag, holdes utenfor churn uansett rad (dashDepartedStats)
// — gjeninnmelding er ofte feilføring eller bytte av medlemskap i Spond.
const DASH_DEPARTED_COLS = ['id','navn','kategori','innmeldingsdato','sluttet','updatedAt','gjeninnmeldt','kilde'];
// dash_kategori_bytter: én rad pr. bytte. 'dato' er importdagen byttet ble
// sett, 'medlemstype' er Spond-teksten etter bytte (skiller «Ikke aktiv» fra
// et ekte medlemskap, som begge kan ha kategori Annet). Navn står bare for
// lesbarhet i arket — dashboardet får id, ikke navn.
const DASH_KATEGORI_BYTTE_COLS = ['id','navn','fra','til','medlemstype','dato','updatedAt'];
const DASH_HISTORIKK_COLS = ['del','json','oppdatert'];
// dash_att_historikk: én rad pr. person pr. økt fra gamle Spond-eksporter.
// importId: hvilken historikk-import raden kom fra (tom for de første,
// innlimte radene) — så siste import kan angres (_angreSisteHistorikkImport).
const DASH_ATT_HIST_COLS = ['memberId','memberName','date','time','title','importId'];
// dash_settings: nøkkel/verdi for driftsterskler + hvem som endret sist.
const DASH_SETTINGS_COLS = ['key','value','oppdatert','av'];
// dash_snapshots: én rad pr. ISO-uke. Kun aggregater — ingen navn, ingen
// id-er, og ingen økonomital (økonomi har sin egen skjermede rute).
const DASH_SNAPSHOT_COLS = ['uke','tatt','aktive','per_kategori','per_belte','intro_aktive',
  'checkins_4u','okter_4u','stille','graderingsklare','fallende'];
// dash_events: hendelser som gir kontekst til grafene.
const DASH_EVENT_COLS = ['id','dato','type','tittel','notat'];
// dash_followup: én rad pr. oppfølgingshandling i «I dag».
const DASH_FOLLOWUP_COLS = ['id','memberId','liste','status','dato','utsattTil','notat','av'];

function bmProgram(p){ var s = String(p || '').trim().toLowerCase(); return s || 'ungdom'; }

// ─── Public entrypoints ────────────────────────────────────────────

function doGet(e) {
  return handle(e, 'GET');
}

function doPost(e) {
  return handle(e, 'POST');
}

function handle(e, method) {
  let laas = null;
  let handling_ = '';
  try {
    const params = (e && e.parameter) || {};
    let body = {};
    if (method === 'POST' && e && e.postData && e.postData.contents) {
      try { body = JSON.parse(e.postData.contents); } catch (err) { body = {}; }
    }
    const action = params.action || body.action;
    handling_ = action;
    const token  = params.token  || body.token;
    // Innlogget e-post, satt av Cloudflare-proxyen fra Access — ikke av
    // nettleseren. Dette er «endret av» i innstillinger og oppfølging.
    const bruker = String(params._bruker || '');

    const forventet = sharedToken_();
    if (!forventet || token !== forventet) {
      return json({ ok: false, error: 'unauthorized' });
    }

    // All skriving går som POST. Flere skrivehandlinger tømmer et ark og
    // skriver det på nytt (import, innstillinger, avgang), så to samtidige
    // skriv kan slette hverandres rader. Låsen tar dem én om gangen.
    if (method === 'POST') {
      laas = LockService.getScriptLock();
      if (!laas.tryLock(25000)) {
        laas = null;
        return json({ ok: false, error: 'Opptatt med en annen lagring — prøv igjen om litt' });
      }
    }

    switch (action) {
      case 'list':            return json({ ok: true, data: listAll() });
      case 'createSession':   return json({ ok: true, data: createSession(body.payload) });
      case 'updateSession':   return json({ ok: true, data: updateSession(body.id, body.payload) });
      case 'deleteSession':   return json({ ok: true, data: deleteRow(SHEET_NAMES.sessions, body.id) });
      case 'createPlanned':   return json({ ok: true, data: createPlanned(body.payload) });
      case 'updatePlanned':   return json({ ok: true, data: updatePlanned(body.id, body.payload) });
      case 'deletePlanned':   return json({ ok: true, data: deleteRow(SHEET_NAMES.planned, body.id) });
      case 'importAttendance':return json({ ok: true, data: importAttendance(body.rows) });
      // Bygg motoren — fotball-egentrening (med program-dimensjon)
      case 'bmList':          return json({ ok: true, data: bmList(params.user || body.user, params.program || body.program) });
      case 'bmCreate':        return json({ ok: true, data: bmCreate(body.payload) });
      case 'bmDelete':        return json({ ok: true, data: deleteRow(SHEET_NAMES.bmEntries, body.id) });
      case 'bmSetSetting':    return json({ ok: true, data: bmSetSetting(body.user, body.program, body.key, body.value) });
      case 'bmSetWeekGoal':   return json({ ok: true, data: bmSetWeekGoal(body.user, body.program, body.week, body.value) });
      // Klubbdashboard (/dashboard)
      case 'dashList':          return json({ ok: true, data: dashList() });
      // Alt dashboardet trenger ved åpning, i ett svar (se dashBoot).
      case 'dashBoot':          return dashHusket_('dashBoot', dashBoot);
      case 'dashHistorikk':    return json({ ok: true, data: dashHistorikkHent() });
      case 'dashGrade':         return json({ ok: true, data: dashGrade(body.events) });
      case 'dashUndoLast':      return json({ ok: true, data: dashUndoLast(body.memberId) });
      case 'dashImportRoster':  return json({ ok: true, data: dashImportRoster(body.members, body.bekreftStorAvgang === true) });
      case 'rosterLite':        return json({ ok: true, data: rosterLite() });
      case 'reconcileAttendance': return json({ ok: true, data: reconcileAttendance() });
      case 'dashUnmatched':     return json({ ok: true, data: dashUnmatchedAttendance() });
      case 'dashAssignMember':  return json({ ok: true, data: dashAssignMember(body.name, body.memberId) });
      case 'dashImportWeekAttendance': return json({ ok: true, data: dashImportWeekAttendance(body.events) });
      case 'dashCleanupList':   return json({ ok: true, data: dashCleanupList(params.from || body.from, params.to || body.to) });
      case 'dashCleanupApply':  return json({ ok: true, data: dashCleanupApply(body.deleteIds, body.clearIds) });
      case 'dashIgnoreName':    return json({ ok: true, data: dashIgnoreName(body.name, body.on) });
      case 'dashThemes':        return dashHusket_('dashThemes', dashThemes);
      case 'dashMemberInnhold': return json({ ok: true, data: dashMemberInnhold(params.memberId || body.memberId) });
      case 'dashCalendar':      return dashHusket_('dashCalendar', dashCalendar);
      // Økonomi — egen handling, skjermes av functions/dashboard/okonomi.js
      case 'dashOkonomiList':   return json({ ok: true, data: { okonomi: { months: dashReadOkonomi() } } });
      case 'dashImportOkonomi': return json({ ok: true, data: dashImportOkonomi(body.months) });
      // Innstillinger, snapshots, hendelser og oppfølging (/dashboard)
      case 'dashSettingsGet':   return json({ ok: true, data: dashSettingsGet() });
      case 'dashSettingsSet':   return json({ ok: true, data: dashSettingsSet(body.values, bruker) });
      case 'dashSnapshotsList': return json({ ok: true, data: dashSnapshotsList() });
      case 'dashSnapshotNow':   return json({ ok: true, data: dashSnapshotNow() });
      case 'dashEventsList':    return json({ ok: true, data: dashEventsList() });
      case 'dashEventAdd':      return json({ ok: true, data: dashEventAdd(body.event) });
      case 'dashTrainerSave':   return json({ ok: true, data: dashTrainerSave(body.trenere) });
      case 'dashTrainerDelete': return json({ ok: true, data: dashTrainerDelete(body.trener) });
      case 'dashAttHistorikkImport': return json({ ok: true, data: dashAttHistorikkImport(body.rader, body.provekjoring === true) });
      case 'dashHistorikkLagre': return json({ ok: true, data: dashHistorikkLagre(body.historikk) });
      case 'dashEventDelete':   return json({ ok: true, data: dashEventDelete(body.id) });
      case 'dashFollowupList':  return json({ ok: true, data: dashFollowupList() });
      case 'dashImportUtmeldinger': return json({ ok: true, data: dashImportUtmeldinger(body.personer) });
      case 'dashFollowupAdd':   return json({ ok: true, data: dashFollowupAdd(Object.assign({}, body.row, { av: bruker })) });
      case 'dashVippsList':     return json({ ok: true, data: dashVippsList() });
      case 'dashVippsImport':   return json({ ok: true, data: dashVippsImport(body) });

      case 'ping':            return json({ ok: true, data: { now: new Date().toISOString() } });
      default:                return json({ ok: false, error: 'unknown action: ' + action });
    }
  } catch (err) {
    return json({ ok: false, error: String((err && err.message) || err) });
  } finally {
    // Enhver skriving gjør det lagrede dashboard-svaret utdatert. Skjer i
    // finally, så også en skriving som feilet halvveis nullstiller minnet.
    // (Fotball-appens bm*-handlinger rører ikke dashboardets tall.)
    if (method === 'POST' && !/^bm/.test(String(handling_ || ''))) dashCacheNullstill_();
    if (laas) laas.releaseLock();
  }
}

// ─── Read ──────────────────────────────────────────────────────────

function listAll() {
  return {
    sessions:   readSheet(SHEET_NAMES.sessions, SESSION_COLS, parseSessionRow),
    planned:    readSheet(SHEET_NAMES.planned,  PLANNED_COLS, parsePlannedRow),
    trainers:   readSheet(SHEET_NAMES.trainers, TRAINER_COLS, parseTrainerRow),
    members:    readSheet(SHEET_NAMES.members,  MEMBER_COLS,  parseMemberRow),
    attendance: readAttendance(),
  };
}

function readAttendance() {
  const sh = sheet(SHEET_NAMES.attendance);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  const range = sh.getRange(2, 1, lastRow - 1, ATTENDANCE_COLS.length).getValues();
  return range.map(row => ({
    sessionId: String(row[0] || ''),
    memberName: String(row[1] || ''),
    importedAt: safeIso(row[2]) || (row[2] ? String(row[2]) : null),
    memberId: String(row[3] || ''),
  })).filter(r => r.sessionId && r.memberName);
}

function readSheet(name, cols, parser) {
  const sh = sheet(name);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  // Arket kan ha færre kolonner enn koden kjenner (nye felt lagt til sist):
  // les bare det som finnes — manglende felt blir tomme.
  const bredde = Math.min(cols.length, sh.getMaxColumns());
  const range = sh.getRange(2, 1, lastRow - 1, bredde).getValues();
  return range
    .map(row => parser(rowToObj(row, cols)))
    .filter(x => (x && x.id !== '' && x.id != null) || (x && x.name && !x.id));
}

function parseSessionRow(o) {
  // «id» = en overskriftsrad som har havnet midt i arket (f.eks. etter sortering).
  if (!o.id || String(o.id).trim().toLowerCase() === 'id') return null;
  return {
    id: String(o.id),
    date: ymd(o.date),
    time: hm(o.time),
    group: String(o.group || ''),
    trainer: String(o.trainer || ''),
    title: String(o.title || ''),
    content: String(o.content || ''),
    tags: parseTags(o.tags),
    attendance: o.attendance === '' || o.attendance == null ? null : Number(o.attendance),
    createdAt: safeIso(o.createdAt),
    updatedAt: safeIso(o.updatedAt),
    posSparMin: sparMin_(o.posSparMin),
    friSparMin: sparMin_(o.friSparMin),
  };
}

// Minutter sparring: tomt = ikke registrert (null), 0 = «ingen sparring».
function sparMin_(v) {
  if (v === '' || v == null) return null;
  const n = Math.round(Number(v));
  return isFinite(n) && n >= 0 && n <= 600 ? n : null;
}

function parsePlannedRow(o) {
  if (!o.id) return null;
  return {
    id: String(o.id),
    date: ymd(o.date),
    time: hm(o.time),
    group: String(o.group || ''),
    trainer: String(o.trainer || ''),
    title: String(o.title || ''),
  };
}

function parseTrainerRow(o) {
  if (!o.id && !o.name) return null;
  return {
    id: String(o.id || o.name).toLowerCase(),
    name: String(o.name || o.id),
    // Uendret tolkning (trener-appen leser dette). Panelet skriver ekte true/false.
    active: o.active === '' || o.active == null ? true : Boolean(o.active),
    graderer: dashSann_(o.graderer),
    // Kobling til medlemsregisteret (valgfri). Tom = ikke koblet.
    memberId: String(o.memberId == null ? '' : o.memberId).trim(),
  };
}
// Avkrysningsboks i Sheets gir true/false; skrevet for hånd kan det stå
// «TRUE», «ja» eller «x».
function dashSann_(v) {
  if (v === true) return true;
  return /^(true|ja|x|1)$/i.test(String(v == null ? '' : v).trim());
}

function parseMemberRow(o) {
  if (!o.name) return null;
  return {
    name: String(o.name),
    aliases: o.aliases ? String(o.aliases).split('|').map(s => s.trim()).filter(Boolean) : [],
    active: o.active === '' || o.active == null ? true : Boolean(o.active),
  };
}

// ─── Write ─────────────────────────────────────────────────────────

function createSession(payload) {
  if (!payload) throw new Error('payload mangler');
  const id = payload.id || ('s-' + Date.now());
  const now = new Date().toISOString();
  const row = {
    id,
    date: payload.date,
    time: payload.time,
    group: payload.group,
    trainer: payload.trainer || '',
    title: payload.title || '',
    content: payload.content || '',
    tags: serializeTags(payload.tags),
    attendance: payload.attendance == null ? '' : payload.attendance,
    createdAt: now,
    updatedAt: now,
    posSparMin: sparMin_(payload.posSparMin),
    friSparMin: sparMin_(payload.friSparMin),
  };
  appendRow(SHEET_NAMES.sessions, SESSION_COLS, row);
  return parseSessionRow(row);
}

function updateSession(id, payload) {
  if (!id) throw new Error('id mangler');
  const sh = sheet(SHEET_NAMES.sessions);
  const idx = findRowIndex(sh, id);
  if (idx === -1) throw new Error('session not found: ' + id);
  const current = rowToObj(sh.getRange(idx, 1, 1, Math.min(SESSION_COLS.length, sh.getMaxColumns())).getValues()[0], SESSION_COLS);
  const merged = Object.assign({}, current, payload, {
    id,
    tags: payload.tags != null ? serializeTags(payload.tags) : current.tags,
    updatedAt: new Date().toISOString(),
  });
  ['posSparMin', 'friSparMin'].forEach(k => { merged[k] = sparMin_(merged[k]); });
  writeRow(sh, idx, SESSION_COLS, merged);
  return parseSessionRow(merged);
}

function createPlanned(payload) {
  if (!payload) throw new Error('payload mangler');
  const id = payload.id || ('p-' + Date.now());
  const row = {
    id,
    date: payload.date,
    time: payload.time,
    group: payload.group,
    trainer: payload.trainer || '',
    title: payload.title || '',
  };
  appendRow(SHEET_NAMES.planned, PLANNED_COLS, row);
  return parsePlannedRow(row);
}

function updatePlanned(id, payload) {
  if (!id) throw new Error('id mangler');
  const sh = sheet(SHEET_NAMES.planned);
  const idx = findRowIndex(sh, id);
  if (idx === -1) throw new Error('planned not found: ' + id);
  const current = rowToObj(sh.getRange(idx, 1, 1, PLANNED_COLS.length).getValues()[0], PLANNED_COLS);
  const merged = Object.assign({}, current, payload, { id });
  writeRow(sh, idx, PLANNED_COLS, merged);
  return parsePlannedRow(merged);
}

function deleteRow(sheetName, id) {
  if (!id) throw new Error('id mangler');
  const sh = sheet(sheetName);
  const idx = findRowIndex(sh, id);
  if (idx === -1) throw new Error('not found: ' + id);
  sh.deleteRow(idx);
  return { id, deleted: true };
}

function importAttendance(rows) {
  if (!Array.isArray(rows)) throw new Error('rows må være array');
  if (rows.length === 0) return { count: 0, newMembers: 0, unmatched: 0 };
  const sh = sheet(SHEET_NAMES.attendance);
  const now = new Date().toISOString();

  // Erstatt eksisterende attendance for de session-id-ene som er i import
  // (idempotent re-import: samme fil kan lastes opp på nytt uten dubletter)
  const sessionIds = new Set(rows.map(r => String(r.sessionId)));
  const lastRow = sh.getLastRow();
  if (lastRow >= 2) {
    const existing = sh.getRange(2, 1, lastRow - 1, ATTENDANCE_COLS.length).getValues();
    const toKeep = existing.filter(row => !sessionIds.has(String(row[0])));
    sh.getRange(2, 1, lastRow - 1, ATTENDANCE_COLS.length).clearContent();
    if (toKeep.length) {
      sh.getRange(2, 1, toKeep.length, ATTENDANCE_COLS.length).setValues(toKeep);
    }
  }

  // Skriv nye rader — knytt hvert oppmøte til et dash_members-id (identitetsbro).
  // Klienten kan sende memberId direkte; ellers slår vi opp navnet i rosteret.
  const idx = dashMemberIndex();
  let unmatched = 0;
  const data = rows.map(r => {
    const memberId = String(r.memberId || '') || dashResolveMemberId(r.memberName, idx);
    if (!memberId) unmatched++;
    return [String(r.sessionId), String(r.memberName), r.importedAt || now, memberId];
  });
  const startRow = sh.getLastRow() + 1;
  sh.getRange(startRow, 1, data.length, ATTENDANCE_COLS.length).setValues(data);

  // Auto-registrer nye navn i members-arket
  const memberSh = sheet(SHEET_NAMES.members);
  const existingNames = memberSh.getLastRow() < 2 ? [] :
    memberSh.getRange(2, 1, memberSh.getLastRow() - 1, 1).getValues().flat().map(v => String(v).trim().toLowerCase());
  const existingSet = new Set(existingNames);
  const seen = new Set();
  const newNames = [];
  rows.forEach(r => {
    const n = String(r.memberName || '').trim();
    if (!n) return;
    const key = n.toLowerCase();
    if (existingSet.has(key) || seen.has(key)) return;
    seen.add(key);
    newNames.push(n);
  });
  if (newNames.length) {
    const memberData = newNames.map(name => [name, '', true]);
    memberSh.getRange(memberSh.getLastRow() + 1, 1, memberData.length, MEMBER_COLS.length).setValues(memberData);
  }

  return { count: data.length, newMembers: newNames.length, unmatched: unmatched };
}

// ─── Identitetsbro: oppmøte ↔ dash_members ─────────────────────────
// dash_members.id er en slug av navnet, så oppmøte-navn kan slås opp
// deterministisk. Manuelle koblinger lagres som aliaser i dash_meta.
function dashSlug(s) {
  return String(s || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function dashMemberIndex() {
  const rows = dashRows(SHEET_NAMES.dashMembers, DASH_MEMBER_COLS)
    .filter(o => o.id !== '' && o.id != null);
  const byId = {}, bySlug = {}, byNavn = {};
  // Tidligere medlemmer først, så nåværende overskriver ved navnelikhet. Da
  // kobles gammelt oppmøte fortsatt til riktig person etter at de har
  // sluttet, i stedet for å bli «umatchet» og falle ut av historikken.
  dashRows(SHEET_NAMES.dashDeparted, DASH_DEPARTED_COLS).forEach(o => {
    if (!o.id) return;
    const id = String(o.id);
    byId[id] = true;
    const navn = String(o.navn || '');
    if (navn) { bySlug[dashSlug(navn)] = id; byNavn[navn.toLowerCase().trim()] = id; }
  });
  rows.forEach(o => {
    const id = String(o.id);
    byId[id] = true;
    const navn = String(o.navn || '');
    if (navn) { bySlug[dashSlug(navn)] = id; byNavn[navn.toLowerCase().trim()] = id; }
  });
  let aliases = {};
  try { aliases = JSON.parse(dashGetMeta().attendanceAliases || '{}'); } catch (e) { aliases = {}; }
  let ignored = {};
  try { (JSON.parse(dashGetMeta().attendanceIgnored || '[]') || []).forEach(n => { ignored[String(n).toLowerCase()] = true; }); } catch (e) { ignored = {}; }
  return { byId: byId, bySlug: bySlug, byNavn: byNavn, aliases: aliases, ignored: ignored };
}

function dashResolveMemberId(name, idx) {
  const n = String(name || '').trim();
  if (!n) return '';
  const low = n.toLowerCase();
  if (idx.aliases[low]) return String(idx.aliases[low]);
  const slug = dashSlug(n);
  if (idx.bySlug[slug]) return idx.bySlug[slug];
  if (idx.byNavn[low]) return idx.byNavn[low];
  if (idx.byId[low]) return low; // navnet ER allerede en id
  return '';
}

// Lett roster for trener-appens oppmøte-velger (Fase 2) og avstemming.
function rosterLite() {
  return dashRows(SHEET_NAMES.dashMembers, DASH_MEMBER_COLS)
    .filter(o => o.id !== '' && o.id != null)
    .map(o => ({
      id: String(o.id),
      navn: String(o.navn || ''),
      kategori: String(o.kategori || ''),
      minor: o.minor === true || o.minor === 'true' || o.minor === 1,
    }));
}

// Backfill memberId på alle eksisterende oppmøte-rader. Kjøres manuelt én
// gang fra editoren etter deploy (og igjen ved behov). Idempotent.
function reconcileAttendance() {
  const sh = sheet(SHEET_NAMES.attendance);
  sh.getRange(1, 1, 1, ATTENDANCE_COLS.length).setValues([ATTENDANCE_COLS]); // sikre header
  const last = sh.getLastRow();
  if (last < 2) return { total: 0, matched: 0, unmatched: 0, unmatchedNames: [] };
  const idx = dashMemberIndex();
  const rng = sh.getRange(2, 1, last - 1, ATTENDANCE_COLS.length);
  const vals = rng.getValues();
  let matched = 0, unmatched = 0;
  const unmatchedSet = {};
  vals.forEach(row => {
    const name = String(row[1] || '');
    let id = String(row[3] || '');
    if (!id) id = dashResolveMemberId(name, idx);
    if (id) { row[3] = id; matched++; }
    else { unmatched++; if (name) unmatchedSet[name] = (unmatchedSet[name] || 0) + 1; }
  });
  rng.setValues(vals);
  const unmatchedNames = Object.keys(unmatchedSet)
    .map(n => ({ name: n, count: unmatchedSet[n] }))
    .sort((a, b) => b.count - a.count);
  return { total: vals.length, matched: matched, unmatched: unmatched, unmatchedNames: unmatchedNames };
}

// Liste over oppmøte-navn som ikke matcher et medlem (for avstemmings-UI).
// Navn merket som «tidligere medlem» (sluttet) holdes utenfor.
function dashUnmatchedAttendance() {
  const idx = dashMemberIndex();
  const set = {};
  readAttendance().forEach(r => {
    const id = r.memberId || dashResolveMemberId(r.memberName, idx);
    if (id || !r.memberName) return;
    if (idx.ignored[r.memberName.toLowerCase().trim()]) return;
    set[r.memberName] = (set[r.memberName] || 0) + 1;
  });
  return Object.keys(set)
    .map(n => ({ name: n, count: set[n] }))
    .sort((a, b) => b.count - a.count);
}

// Merk et umatchet oppmøte-navn som tidligere medlem (sluttet) — eller angre.
// Da forsvinner det fra avstemmingen uten å kobles til noen i registeret.
function dashIgnoreName(name, on) {
  const low = String(name || '').trim().toLowerCase();
  if (!low) throw new Error('name kreves');
  let list = [];
  try { list = JSON.parse(dashGetMeta().attendanceIgnored || '[]') || []; } catch (e) { list = []; }
  const setL = {};
  list.forEach(n => { setL[String(n).toLowerCase()] = true; });
  if (on === false) delete setL[low]; else setL[low] = true;
  dashSetMeta({ attendanceIgnored: JSON.stringify(Object.keys(setL)) });
  return { ignored: on !== false };
}

// Manuell kobling: bind et oppmøte-navn til et medlem. Lagrer alias (så
// framtidige importer treffer) og oppdaterer eksisterende rader.
function dashAssignMember(name, memberId) {
  const low = String(name || '').trim().toLowerCase();
  if (!low || !memberId) throw new Error('name og memberId kreves');
  let aliases = {};
  try { aliases = JSON.parse(dashGetMeta().attendanceAliases || '{}'); } catch (e) { aliases = {}; }
  aliases[low] = String(memberId);
  dashSetMeta({ attendanceAliases: JSON.stringify(aliases) });
  const sh = sheet(SHEET_NAMES.attendance);
  const last = sh.getLastRow();
  let updated = 0;
  if (last >= 2) {
    const rng = sh.getRange(2, 1, last - 1, ATTENDANCE_COLS.length);
    const vals = rng.getValues();
    vals.forEach(row => {
      if (String(row[1] || '').trim().toLowerCase() === low) { row[3] = String(memberId); updated++; }
    });
    rng.setValues(vals);
  }
  return { updated: updated };
}

// Engangs-oppsett etter deploy: legg til memberId-kolonna + backfill.
function _setupAttendanceMemberId() {
  return reconcileAttendance();
}

// ─── Dashboard (/dashboard) ────────────────────────────────────────

// Alt dashboardet trenger når det åpnes, i ÉTT svar. Før hentet nettleseren
// seks–sju ting hver for seg, og hvert kall til Apps Script koster et sekund
// eller mer bare i oppstart. De valgfrie delene feiler mykt (null), slik de
// gjorde som egne kall: et manglende ark skal ikke svartlegge dashboardet.
// Økonomi er IKKE med — den går bare via den styre-skjermede ruta.
function dashBoot() {
  const valgfri = function (fn) { try { return fn(); } catch (e) { return null; } };
  return {
    dash: dashList(),
    historikk: valgfri(dashHistorikkHent),
    settings: valgfri(dashSettingsGet),
    snapshots: valgfri(dashSnapshotsList),
    events: valgfri(dashEventsList),
    followup: valgfri(dashFollowupList),
  };
}

// ─── Korttidsminne for tunge lesesvar ──────────────────────────────
// dashBoot, dashCalendar og dashThemes leser og regner over hele oppmøtet
// hver gang. Svaret huskes i noen minutter (CacheService), så neste som
// åpner dashboardet får det med en gang.
//
// Aldri utdatert etter en lagring: hver POST bytter «generasjon»
// (dashCacheNullstill_), og et svar leses bare under den generasjonen det
// ble laget i. Et svar som ble regnet ut MENS noen lagret, havner under den
// gamle generasjonen og blir aldri lest.
// Endres arket for hånd i Google Sheets, kan dashboardet vise gamle tall i
// opptil DASH_CACHE_SEK sekunder.
// Alt her er «beste forsøk»: feiler minnet, regnes svaret ut som før.
const DASH_CACHE_SEK = 300;
// CacheService tar maks 100 kB pr. nøkkel. Svaret pakkes (gzip + base64, ren
// ASCII) og deles i biter under grensen.
const DASH_CACHE_BIT = 90000;
const DASH_CACHE_MAKS_BITER = 40;

function dashCacheGen_() {
  try { return CacheService.getScriptCache().get('dashGen') || '0'; } catch (e) { return ''; }
}
function dashCacheNullstill_() {
  try { CacheService.getScriptCache().put('dashGen', String(new Date().getTime()), 21600); } catch (e) { /* beste forsøk */ }
}
function dashCacheLes_(navn, gen) {
  if (!gen) return null;
  try {
    const c = CacheService.getScriptCache();
    const p = navn + ':' + gen + ':';
    const n = Number(c.get(p + 'n'));
    if (!n || n > DASH_CACHE_MAKS_BITER) return null;
    const nokler = [];
    for (let i = 0; i < n; i++) nokler.push(p + i);
    const biter = c.getAll(nokler);
    let pakket = '';
    for (let i = 0; i < n; i++) {
      if (biter[nokler[i]] == null) return null;   // en bit er utløpt — regn ut på nytt
      pakket += biter[nokler[i]];
    }
    const tekst = Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(pakket), 'application/x-gzip'))
      .getDataAsString('UTF-8');
    return tekst && tekst.charAt(0) === '{' ? tekst : null;
  } catch (e) { return null; }
}
function dashCacheSkriv_(navn, gen, tekst) {
  if (!gen) return;
  try {
    const pakket = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(tekst, 'application/json')).getBytes());
    const n = Math.ceil(pakket.length / DASH_CACHE_BIT);
    if (!n || n > DASH_CACHE_MAKS_BITER) return;
    const p = navn + ':' + gen + ':';
    const biter = {};
    for (let i = 0; i < n; i++) biter[p + i] = pakket.substr(i * DASH_CACHE_BIT, DASH_CACHE_BIT);
    biter[p + 'n'] = String(n);
    CacheService.getScriptCache().putAll(biter, DASH_CACHE_SEK);
  } catch (e) { /* beste forsøk */ }
}
// Ferdig svar for en lesehandling: fra minnet når det finnes, ellers regnet
// ut og lagt i minnet. Svaret må være et objekt (JSON som starter med «{»).
function dashHusket_(navn, fn) {
  const gen = dashCacheGen_();
  let tekst = dashCacheLes_(navn, gen);
  if (!tekst) {
    tekst = JSON.stringify(fn());
    dashCacheSkriv_(navn, gen, tekst);
  }
  return ContentService
    .createTextOutput('{"ok":true,"data":' + tekst + '}')
    .setMimeType(ContentService.MimeType.JSON);
}

function dashList() {
  return { members: dashReadMembers().map(dashMaskMember_), meta: dashGetMeta(), live: dashLiveOppmote(),
    departed: dashDepartedStats(), kategoriBytter: dashKategoriBytter_(),
    trenere: readSheet(SHEET_NAMES.trainers, TRAINER_COLS, parseTrainerRow) };
}

// ─── Personvern: maskering av mindreårige ──────────────────────────
// Barn sendes kun som «Fornavn E.», uten kontakt, adresse og fødselsdato.
// Dette skjer HER, før data forlater serveren — maskMember() i
// dashboard/api.js er bare en ekstra vakt. Belte, gradering og oppmøte
// beholdes. Samme regel for hvem som er mindreårig som i api.js.
function dashIsMinor_(m) {
  return m.minor === true || m.kategori === 'Junior' || m.kategori === 'Knøtte'
    || (m.alder != null && m.alder !== '' && Number(m.alder) < 16);
}
function dashKortNavn_(fornavn, etternavn, navn) {
  const deler = String(navn || '').trim().split(/\s+/).filter(Boolean);
  const f = String(fornavn || '').trim() || deler[0] || 'Medlem';
  const e = String(etternavn || '').trim() || (deler.length > 1 ? deler[deler.length - 1] : '');
  return (f + (e ? ' ' + e.charAt(0).toUpperCase() + '.' : '')).trim();
}
function dashMaskMember_(m) {
  if (!dashIsMinor_(m)) return m;
  const kort = dashKortNavn_(m.fornavn, m.etternavn, m.navn);
  return Object.assign({}, m, {
    minor: true,
    fornavn: kort.split(' ')[0],
    etternavn: '',
    navn: kort,
    epost: '', mobil: '', adresse: '', postnr: '', poststed: '',
    fodselsdato: null,
    foresatte: [],
  });
}

// Historiske oppmøter (dash_att_historikk). Spond-eksporten har bare med dem
// som fortsatt er medlemmer, så radene brukes KUN til tellingen pr. medlem
// (oppmøter totalt og siden gradering) — ikke til økter, trender eller
// trener-appen, der de som har sluttet ville manglet og kurvene blitt feil.
// Hvilke rader som TELLER når kalenderen også har data, avgjøres pr. dato i
// dashHistorikkSomTeller_. `foer` (valgfri) kutter alt fra og med en dato.
// Fanen opprettes ikke her: mangler den, er alt som før.
function dashAttHistorikk_(foer, idx) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.dashAttHistorikk);
  if (!sh || sh.getLastRow() < 2) return [];
  // Én rad pr. medlem pr. økt (dato + klokkeslett + tittel) — en eksport
  // som er limt inn to ganger skal ikke doble noens historikk.
  const sett = {};
  return sh.getRange(2, 1, sh.getLastRow() - 1, DASH_ATT_HIST_COLS.length).getValues().map(r => ({
    memberId: String(r[0] || '').trim() || dashResolveMemberId(r[1], idx),
    date: ymd(r[2]),
    nokkel: String(r[3] || '') + '|' + String(r[4] || ''),
  })).filter(r => {
    if (!r.memberId || !/^\d{4}-\d{2}-\d{2}$/.test(r.date) || (foer && r.date >= foer)) return false;
    const k = r.memberId + '|' + r.date + '|' + r.nokkel;
    if (sett[k]) return false;
    sett[k] = true;
    return true;
  });
}

// Historikkrader som skal TELLE, pr. medlem pr. dato: det største av
// kalenderen (oppmøterader i Sheets) og historikken den dagen. Historikken
// legger bare til det kalenderen mangler den dagen.
// Før gjaldt én felles grense: første dato med oppmøte i kalenderen. Da
// juniorøkter fra september 2025 ble importert i kalenderen, flyttet grensen
// seg dit for ALLE, og de voksnes historikk fra september til januar falt
// ut (~850 oppmøter). Pr. dato kan ingenting telles dobbelt eller falle ut,
// uansett hvor langt tilbake kalenderen går for en gruppe.
function dashHistorikkSomTeller_(attRows, sById, idx) {
  const kal = {};
  const sett = {};
  attRows.forEach(a => {
    const id = a.memberId || dashResolveMemberId(a.memberName, idx);
    const s0 = sById[a.sessionId];
    if (!id || !s0 || !/^\d{4}-\d{2}-\d{2}$/.test(String(s0.date || ''))) return;
    const k = id + '|' + a.sessionId;
    if (sett[k]) return;
    sett[k] = true;
    kal[id + '|' + s0.date] = (kal[id + '|' + s0.date] || 0) + 1;
  });
  const sett2 = {};
  return dashAttHistorikk_('', idx).filter(h => {
    const k = h.memberId + '|' + h.date;
    sett2[k] = (sett2[k] || 0) + 1;
    return sett2[k] > (kal[k] || 0);
  });
}

// ─── Import av oppmøtehistorikk (Spond-rutenett for eldre perioder) ─────
// Legger rader i dash_att_historikk — ikke i økter/oppmøte (som ville
// laget økter i kalenderen for gamle perioder).
// En rad tas med bare når den legger til noe: har medlemmet allerede like
// mange oppmøter i kalenderen den dagen, hoppes den over («finnes i
// kalenderen»). Tellingen bruker det største av kalender og historikk pr.
// dato (dashHistorikkSomTeller_), så ingenting telles dobbelt.
// Samme person + dato + økt telles aldri to ganger: lik tittel (eller en av
// dem uten tittel) og likt klokkeslett (eller ett av dem uten) = finnes fra før.
// provekjoring: regn ut og returner, men skriv ingenting.
function dashAttHistorikkImport(rader, provekjoring) {
  if (!Array.isArray(rader) || !rader.length) throw new Error('ingen rader å importere');
  const sessions = readSheet(SHEET_NAMES.sessions, SESSION_COLS, parseSessionRow);
  const sById = {};
  sessions.forEach(s => { sById[s.id] = s; });
  const idag = ymd(new Date());
  const idx = dashMemberIndex();
  // Kalenderen pr. medlem pr. dato (én pr. økt).
  const kal = {};
  const settK = {};
  readAttendance().forEach(a => {
    const idK = a.memberId || dashResolveMemberId(a.memberName, idx);
    const s0 = sById[a.sessionId];
    if (!idK || !s0 || !/^\d{4}-\d{2}-\d{2}$/.test(String(s0.date || ''))) return;
    if (settK[idK + '|' + a.sessionId]) return;
    settK[idK + '|' + a.sessionId] = true;
    kal[idK + '|' + s0.date] = (kal[idK + '|' + s0.date] || 0) + 1;
  });
  const dekket = {};   // id|dato → rader sett så langt (historikk + denne fila)
  const normT = t => String(t || '').toLowerCase().replace(/\*+\s*$/, '').replace(/\s+/g, ' ').trim();
  const normN = n => String(n || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const person = (id, navn) => id ? 'id:' + id : 'n:' + normN(navn);
  const sh = sheet(SHEET_NAMES.dashAttHistorikk);
  const sist = sh.getLastRow();
  const eks = sist >= 2 ? sh.getRange(2, 1, sist - 1, 5).getValues() : [];
  const finnes = {};   // person|dato → [{ t, tid }]
  eks.forEach(r => {
    const d = ymd(r[2]);
    if (!d) return;
    const id = String(r[0] || '').trim() || dashResolveMemberId(r[1], idx) || '';
    const k = person(id, r[1]) + '|' + d;
    (finnes[k] || (finnes[k] = [])).push({ t: normT(r[4]), tid: r[3] ? hm(r[3]) : '' });
  });
  const erDobbel = (liste, t, tid) => (liste || []).some(e =>
    (e.t === t || !e.t || !t) && (e.tid === tid || !e.tid || !tid));

  const importId = 'h' + Date.now().toString(36);
  const nye = [];
  const perAar = {};
  const umatchet = {};
  let finnesFraFor = 0, etterGrense = 0, framtid = 0, ugyldig = 0;
  rader.forEach(r => {
    const navn = String((r && r.navn) || '').trim().slice(0, 120);
    const d = ymd(r && r.dato);
    if (!navn || !/^\d{4}-\d{2}-\d{2}$/.test(d)) { ugyldig++; return; }
    if (d > idag) { framtid++; return; }
    const tid = /^\d{1,2}:\d{2}$/.test(String(r.tid || '')) ? hm(String(r.tid)) : '';
    const tittel = String(r.tittel || '').trim().slice(0, 120);
    const id = dashResolveMemberId(navn, idx) || '';
    if (!id) umatchet[navn] = (umatchet[navn] || 0) + 1;
    const k = person(id, navn) + '|' + d;
    if (erDobbel(finnes[k], normT(tittel), tid)) { finnesFraFor++; return; }
    // Dekket av kalenderen samme dag? (eksisterende historikk telles med)
    if (id) {
      const kd = id + '|' + d;
      if (dekket[kd] === undefined) dekket[kd] = (finnes[k] || []).length;
      dekket[kd]++;
      if (dekket[kd] <= (kal[kd] || 0)) {
        etterGrense++;
        (finnes[k] || (finnes[k] = [])).push({ t: normT(tittel), tid: tid });   // sett — også om den står to ganger i fila
        return;
      }
    }
    (finnes[k] || (finnes[k] = [])).push({ t: normT(tittel), tid: tid });   // også dubletter i fila
    nye.push([id, navn, d, tid, tittel, importId]);
    perAar[d.slice(0, 4)] = (perAar[d.slice(0, 4)] || 0) + 1;
  });

  if (!provekjoring && nye.length) {
    // Eldre ark har fem kolonner — legg til importId-overskriften.
    sh.getRange(1, 1, 1, DASH_ATT_HIST_COLS.length).setValues([DASH_ATT_HIST_COLS]);
    const start = Math.max(sh.getLastRow(), 1) + 1;
    sh.getRange(start, 1, nye.length, DASH_ATT_HIST_COLS.length).setValues(nye);
    dashSetMeta({ attHistorikkImportedAt: new Date().toISOString(), attHistorikkSisteImport: importId,
      attHistorikkRader: eks.length + nye.length });
  }
  const umatchetNavn = Object.keys(umatchet).sort((a, b) => umatchet[b] - umatchet[a]);
  return { provekjoring: !!provekjoring, nye: nye.length, finnes: finnesFraFor,
    iKalenderen: etterGrense, etterGrense: etterGrense, framtid: framtid, ugyldig: ugyldig, perAar: perAar,
    umatchet: umatchetNavn.length, umatchetNavn: umatchetNavn.slice(0, 15), importId: provekjoring ? '' : importId };
}

// Kjør fra editoren for å angre SISTE historikk-import: radene med den
// importens importId fjernes. Rader fra tidligere importer og de første,
// innlimte radene røres ikke.
function _angreSisteHistorikkImport() {
  const id = dashGetMeta().attHistorikkSisteImport;
  if (!id) throw new Error('Fant ingen historikk-import å angre.');
  const sh = sheet(SHEET_NAMES.dashAttHistorikk);
  const sist = sh.getLastRow();
  if (sist < 2) throw new Error('Historikkarket er tomt.');
  const alle = sh.getRange(2, 1, sist - 1, DASH_ATT_HIST_COLS.length).getValues();
  const behold = alle.filter(r => String(r[5] || '') !== id);
  sh.getRange(2, 1, sist - 1, DASH_ATT_HIST_COLS.length).clearContent();
  if (behold.length) sh.getRange(2, 1, behold.length, DASH_ATT_HIST_COLS.length).setValues(behold);
  dashSetMeta({ attHistorikkSisteImport: '', attHistorikkRader: behold.length,
    attHistorikkAngret: id + ' · ' + new Date().toISOString() });
  Logger.log('Fjernet ' + (alle.length - behold.length) + ' rader fra import ' + id + '.');
  return alle.length - behold.length;
}

// ─── Oppmøtekontroll (kjøres fra editoren, endrer ingenting) ──────────
// Skriver dagens oppmøtetall pr. medlem til et NYTT, eget regneark
// («Oppmøtekontroll — løft.app — <tid>»), så de kan sammenlignes med Spond.
// Leser bare; ingen rader i treningsloggen endres. Fanene:
//   Pr. medlem  totalt (samme regel som profilen) og hvordan det er satt sammen
//   Doble       medlem + dato med oppmøte på flere økter
//   Økter       alle økter i kalenderen (uten innholdstekst), med oppmøterader
//   Info        regel, første dato i kalenderen, tidspunkt
const KONTROLL_IKKE_TRENING = /dugnad|krafttak|gulvtrekk|veggmatter|møte|gradering|leir|klubbcamp|klubbsamling|konk|turnering|stevne|cup|avslutning|sosial|league/i;
function kontrollErTrening_(tittel) {
  const t = String(tittel || '').toLowerCase();
  if (t.indexOf('trening') >= 0 && !/avslutning|møte/.test(t)) return true;
  return !KONTROLL_IKKE_TRENING.test(t);
}
function _kontrollOppmote() {
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const GRENSE_MAI = '2026-05-04';
  const idag = ymd(new Date());
  const sessions = readSheet(SHEET_NAMES.sessions, SESSION_COLS, parseSessionRow);
  const sById = {};
  sessions.forEach(x => { sById[x.id] = x; });
  const idx = dashMemberIndex();
  const attRows = readAttendance();
  const forsteKalender = dashAttFoerste_(attRows, sById);
  const medlemmer = dashRows(SHEET_NAMES.dashMembers, DASH_MEMBER_COLS).filter(r => r.id);
  const per = {};   // id → tellinger
  const ny = () => ({ kal: 0, hist: 0, histOverlapp: 0, kalFoer: 0, kalFra: 0, kalFram: 0, ikkeTrening: 0, foerste: '', siste: '', datoer: {} });
  const merk = (e, d) => { if (!e.foerste || d < e.foerste) e.foerste = d; if (!e.siste || d > e.siste) e.siste = d; };
  // Kalenderen: én pr. medlem pr. økt — samme regel som profilen.
  const sett = {};
  const raderPrOkt = {};
  attRows.forEach(a => {
    const id = a.memberId || dashResolveMemberId(a.memberName, idx);
    const s0 = sById[a.sessionId];
    if (s0) raderPrOkt[s0.id] = (raderPrOkt[s0.id] || 0) + 1;
    if (!id || !s0 || !ISO.test(String(s0.date || ''))) return;
    const k = id + '|' + a.sessionId;
    if (sett[k]) return;
    sett[k] = true;
    const e = per[id] || (per[id] = ny());
    if (s0.date > idag) e.kalFram++;   // telles ikke (påmeldt er ikke oppmøtt)
    else { e.kal++; if (s0.date < GRENSE_MAI) e.kalFoer++; else e.kalFra++; }
    if (!kontrollErTrening_(s0.title)) e.ikkeTrening++;
    merk(e, s0.date);
    (e.datoer[s0.date] || (e.datoer[s0.date] = [])).push({ s: s0, importert: a.importedAt || '', navn: a.memberName });
  });
  // Samme regel som profilen: historikken legger til det kalenderen mangler pr. dato.
  dashHistorikkSomTeller_(attRows, sById, idx).forEach(h => {
    const e = per[h.memberId] || (per[h.memberId] = ny());
    e.hist++;
    merk(e, h.date);
  });
  dashAttHistorikk_('', idx).forEach(h => { const e = per[h.memberId] || (per[h.memberId] = ny()); e.histOverlapp++; });
  Object.keys(per).forEach(id => { per[id].histOverlapp -= per[id].hist; });
  const navnAv = {};
  medlemmer.forEach(m => { navnAv[String(m.id)] = { navn: String(m.navn || ''), kat: String(m.kategori || '') }; });

  const ss = SpreadsheetApp.create('Oppmøtekontroll — løft.app — ' + new Date().toISOString().slice(0, 16).replace('T', ' '));
  const skriv = (sh, kol, rader) => {
    sh.getRange(1, 1, 1, kol.length).setValues([kol]).setFontWeight('bold');
    if (rader.length) sh.getRange(2, 1, rader.length, kol.length).setValues(rader);
    sh.setFrozenRows(1);
  };
  // Pr. medlem
  const pm = ss.getSheets()[0];
  pm.setName('Pr. medlem');
  const ids = Object.keys(per).concat(medlemmer.map(m => String(m.id)).filter(id => !per[id]));
  const rader = ids.map(id => {
    const e = per[id] || ny();
    const ekstra = Object.keys(e.datoer).reduce((n, d) => n + Math.max(0, e.datoer[d].length - 1), 0);
    const m = navnAv[id] || { navn: '(ikke i registeret)', kat: '' };
    return [m.navn, id, m.kat, e.kal + e.hist, e.kal, e.hist, e.histOverlapp, e.kalFoer, e.kalFra, e.kalFram, e.ikkeTrening, ekstra, e.foerste, e.siste];
  }).sort((a, b) => b[3] - a[3]);
  skriv(pm, ['Navn', 'Medlems-id', 'Kategori', 'Totalt (som profilen)', 'Fra kalenderen (til i dag)', 'Fra historikken (teller)',
    'Historikk dekket av kalenderen', 'Kalender før 4. mai 2026', 'Kalender fra 4. mai 2026', 'Kalender etter i dag (teller ikke)', 'Ikke trening (i kalenderen)',
    'Ekstra økter samme dato', 'Første', 'Siste'], rader);
  // Doble
  const db = ss.insertSheet('Doble');
  const dobleRader = [];
  Object.keys(per).forEach(id => Object.keys(per[id].datoer).forEach(d => {
    const l = per[id].datoer[d];
    if (l.length < 2) return;
    dobleRader.push([(navnAv[id] || {}).navn || l[0].navn, id, d, l.length,
      l.map(x => x.s.id).join(', '), l.map(x => x.s.group).join(', '), l.map(x => x.s.title).join(' | '),
      l.map(x => x.s.time || '').join(', '), l.map(x => String(x.importert).slice(0, 16)).join(', ')]);
  }));
  dobleRader.sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[2]).localeCompare(String(b[2])));
  skriv(db, ['Navn', 'Medlems-id', 'Dato', 'Antall økter', 'Økt-id-er', 'Grupper', 'Titler', 'Tider', 'Importert'], dobleRader);
  // Økter (uten innholdstekst)
  const ok = ss.insertSheet('Økter');
  const okRader = sessions.filter(x => ISO.test(String(x.date || ''))).map(x => {
    const ms = Number((String(x.id).match(/^s-(\d{12,})/) || [])[1] || 0);
    const harInnhold = !!(String(x.content || '').trim() || (x.tags && x.tags.length));
    const avImport = /^s-\d+-\d+$/.test(String(x.id)) && !x.trainer && !harInnhold;
    return [x.date, x.time || '', x.group, x.title, x.trainer, harInnhold ? 'ja' : '', x.attendance == null ? '' : x.attendance,
      raderPrOkt[x.id] || 0, kontrollErTrening_(x.title) ? '' : 'nei', ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : '',
      avImport ? 'ja' : '', x.id];
  }).sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
  skriv(ok, ['Dato', 'Tid', 'Gruppe', 'Tittel', 'Trener', 'Har innhold', 'Oppmøtetall (felt)', 'Oppmøterader',
    'Trening', 'Opprettet', 'Laget av import', 'Økt-id'], okRader);
  // Info
  const info = ss.insertSheet('Info');
  skriv(info, ['Hva', 'Verdi'], [
    ['Generert', new Date().toISOString()],
    ['Første dato med oppmøte i kalenderen', forsteKalender || '(ingen)'],
    ['Oppmøterader i kalenderen', attRows.length],
    ['Økter i kalenderen', okRader.length],
    ['Medlemmer i registeret', medlemmer.length],
    ['Regel', 'Totalt = pr. medlem pr. dato det største av kalenderen og historikken, til og med i dag — samme som profilen.'],
    ['Merk', 'Dette arket er en kopi til kontroll. Treningsloggen er ikke endret.'],
  ]);
  Logger.log('Oppmøtekontroll: ' + ss.getUrl());
  return ss.getUrl();
}

// Første dato med ordinært oppmøte (attendance koblet til en datert økt).
function dashAttFoerste_(attRows, sById) {
  let fra = '';
  attRows.forEach(a => {
    const s = sById[a.sessionId];
    const d = s ? String(s.date || '') : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (!fra || d < fra)) fra = d;
  });
  return fra;
}

// Per-medlem deltagelse fra attendance↔sessions, nøklet på memberId.
// Brukes til å vise oppmøte + siste økter (med innhold) på medlemsprofilen.
function dashAttendanceByMember() {
  const sessions = readSheet(SHEET_NAMES.sessions, SESSION_COLS, parseSessionRow);
  const sById = {};
  sessions.forEach(s => { sById[s.id] = s; });
  const idx = dashMemberIndex();
  const byId = {};
  const attRows = readAttendance();
  // Samme regler som topplisten i dashLiveOppmote(): én telling pr. medlem
  // pr. økt, og bare økter som fortsatt finnes. Ellers viste profilen og
  // topplisten ulike tall for samme person.
  const sett = {};
  // Økter fram i tid teller ikke (påmeldt er ikke oppmøtt).
  const idag = ymd(new Date());
  attRows.forEach(a => {
    const id = a.memberId || dashResolveMemberId(a.memberName, idx);
    if (!id) return;
    const s = sById[a.sessionId];
    if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(String(s.date || '')) || s.date > idag) return;
    const nokkel = id + '|' + a.sessionId;
    if (sett[nokkel]) return;
    sett[nokkel] = true;
    const e = byId[id] || (byId[id] = { checkins: 0, sist: '', _s: [] });
    e.checkins++;
    if (s.date > e.sist) e.sist = s.date;
    e._s.push({ date: s.date, group: s.group, title: s.title });
  });
  // Historikken teller med der kalenderen mangler noe (pr. dato).
  dashHistorikkSomTeller_(attRows, sById, idx).forEach(h => {
    const e = byId[h.memberId] || (byId[h.memberId] = { checkins: 0, sist: '', _s: [] });
    e.checkins++;
    if (h.date > e.sist) e.sist = h.date;
  });
  Object.keys(byId).forEach(id => {
    const e = byId[id];
    e.recent = e._s.sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 12);
    delete e._s;
  });
  return byId;
}

// ─── Innholdsprofil pr. medlem (medlemskortet) ─────────────────────
// Kjernetagene fra app/data.js (TL_DATA.tags, core: true). Endres de der,
// endre dem her også.
const DASH_KJERNETAGS = [
  { id: 'guard', label: 'Guard', kind: 'posisjon' },
  { id: 'mount', label: 'Mount', kind: 'posisjon' },
  { id: 'sidekontroll', label: 'Sidekontroll', kind: 'posisjon' },
  { id: 'back', label: 'Back', kind: 'posisjon' },
  { id: 'c2c', label: 'C2C', kind: 'posisjon' },
  { id: 'c2b', label: 'C2B', kind: 'posisjon' },
  { id: 'staende', label: 'Stående', kind: 'posisjon' },
  { id: 'turtle', label: 'Turtle', kind: 'posisjon' },
  { id: 'beinlas', label: 'Beinlås', kind: 'posisjon' },
  { id: 'passing', label: 'Passing', kind: 'handling' },
  { id: 'escapes', label: 'Escapes', kind: 'handling' },
  { id: 'submissions', label: 'Submissions', kind: 'handling' },
  { id: 'takedowns', label: 'Takedowns', kind: 'handling' },
  { id: 'sweeps', label: 'Sweeps', kind: 'handling' },
  { id: 'pins', label: 'Pins', kind: 'handling' },
  { id: 'guard-retention', label: 'Guard retention', kind: 'handling' },
  { id: 'overganger', label: 'Overganger', kind: 'handling' },
  { id: 'sparring', label: 'Sparring', kind: 'handling' },
];
// Fritekst-tags trenerne bruker om det samme. Bare åpenbare varianter —
// alt annet holdes utenfor profilen i stedet for å gjettes inn.
const DASH_TAG_ALIAS = {
  // guarder
  'closed-guard': 'guard', 'half-guard': 'guard', 'open-guard': 'guard',
  'situp-guard': 'guard', 'lassoguard': 'guard', 'slx': 'guard', 'modified-x': 'guard',
  'de-la-riva': 'guard', 'dlr': 'guard', 'rdlr': 'guard', 'x-guard': 'guard', 'k-guard': 'guard',
  // submissions
  'kimura': 'submissions', 'armbar': 'submissions', 'triangel': 'submissions', 'americana': 'submissions',
  'omoplata': 'submissions', 'guillotine': 'submissions', 'darce': 'submissions', 'anaconda': 'submissions',
  'heel-hook': 'submissions', 'kneebar': 'submissions', 'toe-hold': 'submissions', 'bow-and-arrow': 'submissions',
  // passing
  'legdrag': 'passing', 'hq': 'passing', 'knee-cut': 'passing', 'toreando': 'passing', 'smash-pass': 'passing',
  // takedowns
  'single-leg': 'takedowns', 'double-leg': 'takedowns', 'arm-drag': 'takedowns', 'snapdown': 'takedowns',
  // øvrige
  'konkurransetrening': 'sparring', 'transition-to-back': 'overganger',
};
// Endelser som sier hvilket hovedemne en teknikk hører til («ezekiel-choke»).
const DASH_TAG_ENDELSER = [
  ['-choke', 'submissions'], ['-lock', 'submissions'], ['-guard', 'guard'], ['-sweep', 'sweeps'],
  ['-pass', 'passing'], ['-escape', 'escapes'], ['-takedown', 'takedowns'],
];
// Hovedemnet en teknikk-tag teller under, eller '' når vi ikke vet.
function dashTagForelder_(slug) {
  if (DASH_TAG_ALIAS[slug]) return DASH_TAG_ALIAS[slug];
  for (let i = 0; i < DASH_TAG_ENDELSER.length; i++) {
    const e = DASH_TAG_ENDELSER[i][0];
    if (slug.length > e.length && slug.slice(-e.length) === e) return DASH_TAG_ENDELSER[i][1];
  }
  return '';
}

// ─── Opprydding i tags ─────────────────────────────────────────────
// Samme tema skrevet på ulike måter → én skrivemåte. Brukes når økter leses
// (parseSessionRow) og lagres, så dashboardet er ryddig uansett hva som står
// i arket. _ryddTags() skriver den ryddede varianten tilbake til arket.
// Samme liste finnes i app/shared.js (TAG_SAMME) og dashboard/calendar-app.jsx
// (CAL_TAG_SAMME) — hold dem i synk.
const DASH_TAG_SAMME = {
  // flertall / stavemåte på hovedemnene
  'escape': 'escapes', 'takedown': 'takedowns', 'sweep': 'sweeps', 'submission': 'submissions',
  'pin': 'pins', 'pass': 'passing', 'guard-passing': 'passing',
  'side-control': 'sidekontroll', 'side-kontroll': 'sidekontroll', 'sidecontrol': 'sidekontroll',
  'back-control': 'back', 'rygg': 'back',
  // nivå: «basics» har erstattet «grunn»
  'grunn': 'basics', 'basic': 'basics', 'fundamentals': 'basics', 'fundamental': 'basics', 'grunnleggende': 'basics',
  // nye hovedemner
  'standing': 'staende', 'staaende': 'staende', 'stande': 'staende',
  'leg-lock': 'beinlas', 'leg-locks': 'beinlas', 'leglock': 'beinlas', 'leglocks': 'beinlas', 'beinlaas': 'beinlas', 'leg-entanglement': 'beinlas',
  'retention': 'guard-retention', 'guardretention': 'guard-retention',
  'transition': 'overganger', 'transitions': 'overganger', 'overgang': 'overganger',
  'rolling': 'sparring', 'rulling': 'sparring',
  // teknikker
  'halfguard': 'half-guard', 'closedguard': 'closed-guard', 'openguard': 'open-guard',
  'lasso-guard': 'lassoguard', 'sit-up-guard': 'situp-guard', 'situpguard': 'situp-guard',
  'single-leg-x': 'slx', 'leg-drag': 'legdrag', 'armdrag': 'arm-drag',
  'rnc': 'rear-naked-choke', 'triangle': 'triangel', 'arm-bar': 'armbar',
};
// Ikke temaer i det hele tatt (f.eks. overskriften «tags» som har havnet i en celle).
const DASH_TAG_FJERN = { 'tags': true, 'tag': true };
const DASH_POSISJONER_ = ['guard', 'mount', 'sidekontroll', 'back', 'c2c', 'c2b', 'staende', 'turtle', 'beinlas'];

// Rydder tag-lista til én økt. Rekkefølgen beholdes, duplikater fjernes.
// «control»: sammen med en posisjon, eller alene, betyr det å holde/kontrollere
// → pins. Står den bare sammen med submissions (uten posisjon), blir den stående.
function dashRyddTags_(tags) {
  const inn = (tags || []).map(t => dashSlug(t)).filter(Boolean);
  const kanon = inn.filter(t => !DASH_TAG_FJERN[t]).map(t => DASH_TAG_SAMME[t] || t);
  const harPosisjon = kanon.some(t => DASH_POSISJONER_.indexOf(t) >= 0);
  const harSub = kanon.indexOf('submissions') >= 0;
  const ut = [];
  kanon.forEach(t => {
    let x = t;
    if (t === 'control' || t === 'kontroll') x = (harPosisjon || !harSub) ? 'pins' : 'control';
    if (ut.indexOf(x) < 0) ut.push(x);
  });
  return ut;
}

// Kjøres manuelt fra editoren. Viser i loggen hva _ryddTags() ville endret —
// ingenting skrives.
function _ryddTagsProve() { return ryddTagsIArket_(true); }
// Kjøres manuelt fra editoren. Skriver ryddede tags tilbake til «sessions».
// Bare tags-kolonnen røres. Kjør _ryddTagsProve først.
function _ryddTags() { return ryddTagsIArket_(false); }

function ryddTagsIArket_(prove) {
  const sh = sheet(SHEET_NAMES.sessions);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) { Logger.log('Ingen økter.'); return { endret: 0 }; }
  const kol = SESSION_COLS.indexOf('tags') + 1;
  const range = sh.getRange(2, kol, lastRow - 1, 1);
  const verdier = range.getValues();
  const bytter = {};
  let endret = 0;
  for (let i = 0; i < verdier.length; i++) {
    const for_ = String(verdier[i][0] || '');
    if (!for_ || for_.trim().toLowerCase() === 'tags') continue;   // tom, eller overskriftsrad
    const gamle = parseTagsRaa_(for_);
    const nye = dashRyddTags_(gamle);
    const etter = nye.join('|');
    if (etter === for_) continue;
    endret++;
    gamle.forEach(g => {
      const s = dashSlug(g);
      if (nye.indexOf(s) >= 0) return;
      const til = DASH_TAG_FJERN[s] ? '(fjernet)' : (DASH_TAG_SAMME[s] || (s === 'control' ? 'pins' : s));
      const n = g + ' → ' + til;
      bytter[n] = (bytter[n] || 0) + 1;
    });
    verdier[i][0] = etter;
  }
  Object.keys(bytter).sort((a, b) => bytter[b] - bytter[a]).forEach(k => Logger.log(bytter[k] + ' økter: ' + k));
  Logger.log((prove ? 'PRØVE — ingenting skrevet. ' : 'Skrevet. ') + endret + ' økter ' + (prove ? 'ville blitt' : 'ble') + ' endret.');
  if (!prove && endret) {
    range.setValues(verdier);
    dashCacheNullstill_();
  }
  return { endret: endret, bytter: bytter, prove: prove };
}

// En økt for 90 dager siden teller halvparten av en økt i dag.
const DASH_INNHOLD_HALVERING = 90;

// Kjernetagene i én økt, gruppert på type: { posisjon: [id], handling: [id] }.
function dashKjerneTagsI_(tags) {
  const kind = {};
  DASH_KJERNETAGS.forEach(t => { kind[t.id] = t.kind; });
  const ut = { posisjon: [], handling: [] };
  (tags || []).forEach(raw => {
    const s = dashSlug(raw);
    const id = kind[s] ? s : dashTagForelder_(s);
    if (!id || !kind[id]) return;
    const liste = ut[kind[id]];
    if (liste.indexOf(id) < 0) liste.push(id);
  });
  return ut;
}

// Hva ett medlem har trent, vektet, mot hva klubben har tilbudt i de samme
// gruppene i samme periode. Hver økt gir 1 poeng pr. type (posisjon og
// handling hver for seg), delt likt på øktas tags av den typen. «vektet»
// lar ferske økter telle mest, «alle» teller alle likt.
//
// Klubbens tall er det medlemmet ville fått ved å gå på tilfeldige økter i
// gruppene sine: hver gruppes fordeling, veid med hvor mye medlemmet trener
// i gruppen. Uten den vektingen blir en no-gi-utøver sammenlignet med
// juniorpartiet.
//
// Bare Sheets-æraen: Spond-historikken har verken tags eller gruppe.
function dashMemberInnhold(memberId) {
  const id = String(memberId || '').trim();
  if (!id) throw new Error('memberId mangler');
  const sessions = readSheet(SHEET_NAMES.sessions, SESSION_COLS, parseSessionRow);
  const sById = {};
  sessions.forEach(s => { sById[s.id] = s; });
  const idx = dashMemberIndex();
  const naa = new Date();
  const idag = naa.getFullYear() + '-' + pad2(naa.getMonth() + 1) + '-' + pad2(naa.getDate());
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const vekt = (dato) => {
    const alder = Math.max(0, (new Date(idag + 'T00:00:00Z') - new Date(dato + 'T00:00:00Z')) / 86400000);
    return Math.pow(0.5, alder / DASH_INNHOLD_HALVERING);
  };

  // Medlemmets økter — samme regler som profilen: én pr. økt, bare økter som finnes.
  const mine = [];
  const sett = {};
  readAttendance().forEach(a => {
    const mid = a.memberId || dashResolveMemberId(a.memberName, idx);
    if (mid !== id || sett[a.sessionId]) return;
    const s = sById[a.sessionId];
    if (!s || !ISO.test(String(s.date || '')) || s.date > idag) return;
    sett[a.sessionId] = true;
    mine.push(s);
  });

  const MODI = ['vektet', 'alle'];
  const TYPER = ['posisjon', 'handling'];
  const tomVektor = () => { const o = {}; DASH_KJERNETAGS.forEach(t => { o[t.id] = 0; }); return o; };
  const vektFor = (modus, dato) => (modus === 'vektet' ? vekt(dato) : 1);

  let fra = '';
  mine.forEach(s => { if (!fra || s.date < fra) fra = s.date; });

  // Medlemmet: tag-vektor pr. modus, og vekt pr. gruppe (hele oppmøtet).
  const meg = {}, gruppeVekt = {};
  const antall = tomVektor();
  let medPosisjon = 0, medHandling = 0, medNoe = 0;
  MODI.forEach(m => { meg[m] = tomVektor(); gruppeVekt[m] = {}; });
  mine.forEach(s => {
    const k = dashKjerneTagsI_(s.tags);
    const g = dashNormGroup_(s.group, s.title);
    if (k.posisjon.length) medPosisjon++;
    if (k.handling.length) medHandling++;
    if (k.posisjon.length || k.handling.length) medNoe++;
    k.posisjon.concat(k.handling).forEach(t => { antall[t]++; });
    MODI.forEach(m => {
      const w = vektFor(m, s.date);
      gruppeVekt[m][g] = (gruppeVekt[m][g] || 0) + w;
      TYPER.forEach(ty => { k[ty].forEach(t => { meg[m][t] += w / k[ty].length; }); });
    });
  });

  // Klubben: tag-vektor pr. gruppe pr. modus, fra medlemmets første økt til i dag.
  const klubbG = {};
  MODI.forEach(m => { klubbG[m] = {}; });
  if (fra) {
    sessions.forEach(s => {
      if (!ISO.test(String(s.date || '')) || s.date < fra || s.date > idag) return;
      const k = dashKjerneTagsI_(s.tags);
      if (!k.posisjon.length && !k.handling.length) return;
      const g = dashNormGroup_(s.group, s.title);
      MODI.forEach(m => {
        const w = vektFor(m, s.date);
        const v = klubbG[m][g] || (klubbG[m][g] = tomVektor());
        TYPER.forEach(ty => { k[ty].forEach(t => { v[t] += w / k[ty].length; }); });
      });
    });
  }

  const r3 = (x) => Math.round(x * 1000) / 1000;
  // Andeler innen én type (posisjon eller handling) — summerer til 1.
  const andeler = (vektor, ty) => {
    const ids = DASH_KJERNETAGS.filter(t => t.kind === ty).map(t => t.id);
    const sum = ids.reduce((a, t) => a + vektor[t], 0);
    const o = {};
    ids.forEach(t => { o[t] = sum > 0 ? vektor[t] / sum : 0; });
    return { o: o, sum: sum };
  };
  const klubbAndeler = (m, ty) => {
    const o = {};
    DASH_KJERNETAGS.forEach(t => { if (t.kind === ty) o[t.id] = 0; });
    let total = 0;
    Object.keys(gruppeVekt[m]).forEach(g => {
      const v = klubbG[m][g];
      if (!v) return;
      const a = andeler(v, ty);
      if (!a.sum) return;
      const alfa = gruppeVekt[m][g];
      total += alfa;
      Object.keys(o).forEach(t => { o[t] += alfa * a.o[t]; });
    });
    Object.keys(o).forEach(t => { o[t] = total > 0 ? o[t] / total : 0; });
    return o;
  };

  const ut = { posisjon: [], handling: [] };
  TYPER.forEach(ty => {
    const megA = {}, klubbA = {};
    MODI.forEach(m => { megA[m] = andeler(meg[m], ty).o; klubbA[m] = klubbAndeler(m, ty); });
    DASH_KJERNETAGS.filter(t => t.kind === ty).forEach(t => {
      ut[ty].push({
        tag: t.id, label: t.label, antall: antall[t.id],
        meg: { vektet: r3(megA.vektet[t.id]), alle: r3(megA.alle[t.id]) },
        klubb: { vektet: r3(klubbA.vektet[t.id]), alle: r3(klubbA.alle[t.id]) },
      });
    });
  });

  // Sparring totalt (alle økter medlemmet har vært på der tid er ført), og
  // teknikkene som er skrevet som egne tags, under hovedemnet de hører til.
  const sparring = { okter: 0, posMin: 0, friMin: 0 };
  const tekn = {};
  mine.forEach(s => {
    if (s.posSparMin != null || s.friSparMin != null) {
      sparring.okter++;
      sparring.posMin += Number(s.posSparMin) || 0;
      sparring.friMin += Number(s.friSparMin) || 0;
    }
    (s.tags || []).forEach(t => {
      const f = dashTagForelder_(t);
      if (f) (tekn[t] || (tekn[t] = { tag: t, forelder: f, antall: 0 })).antall++;
    });
  });
  const teknikker = Object.keys(tekn).map(k => tekn[k]).sort((a, b) => b.antall - a.antall);

  return {
    sparring: sparring, teknikker: teknikker,
    memberId: id, fra: fra, til: idag, halveringDager: DASH_INNHOLD_HALVERING,
    okter: mine.length, medPosisjon: medPosisjon, medHandling: medHandling, medNoe: medNoe,
    posisjon: ut.posisjon, handling: ut.handling,
  };
}

// Ukentlig oppmøte-opplastning (Spond) — matcher mot loggede økter på
// dato+gruppe (beholder innholdet), oppretter minimal økt der ingen finnes,
// og skriver attendance-rader koblet til dash_members. Idempotent pr. økt.
// events: [{ date:'YYYY-MM-DD', time, group, title, attendees:[navn] }]
function dashImportWeekAttendance(events) {
  if (!Array.isArray(events)) throw new Error('events må være array');
  const sessions = readSheet(SHEET_NAMES.sessions, SESSION_COLS, parseSessionRow);
  const byKey = {};
  sessions.forEach(s => {
    const k = s.date + '|' + s.group;
    (byKey[k] || (byKey[k] = [])).push({ s: s, used: false });
  });
  // Klokkeslett → minutter, for å skille flere økter samme dag og gruppe
  // (f.eks. «Åpen Matte Dagtid» 11:00 og «Åpen Matte Kveld» 19:00).
  const mins = t => {
    const m = String(t == null ? '' : t).match(/^(\d{1,2}):(\d{2})/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const SLACK = 180; // maks avvik (min) mellom logget tid og Spond-tid
  let matched = 0, created = 0;
  const rows = [];
  events.forEach((ev, i) => {
    const attendees = (ev.attendees || []).filter(Boolean);
    if (!ev.date || !ev.group) return;
    const k = ev.date + '|' + ev.group;
    // Hver loggede økt kan bare kobles til ÉN importert økt. Uten dette
    // smelter dagtid/kveld/junior samme dag sammen til én, og deltakerne
    // havner på en økt de aldri var på.
    const free = (byKey[k] || []).filter(x => !x.used);
    const evM = mins(ev.time);
    let pick = null;
    if (free.length) {
      if (evM == null) {
        pick = free[0];
      } else {
        let best = null, bestD = -1;
        free.forEach(c => {
          const cm = mins(c.s.time);
          const d = (cm == null) ? SLACK : Math.abs(cm - evM);
          if (best === null || d < bestD) { best = c; bestD = d; }
        });
        if (best && bestD <= SLACK) pick = best;
      }
    }
    let sess = null;
    if (pick) {
      pick.used = true;
      sess = pick.s;
      matched++;
      // Oppdater oppmøtetallet på den loggede økta (innholdet røres ikke).
      updateSession(sess.id, { attendance: attendees.length });
    } else if (attendees.length) {
      sess = createSession({
        id: 's-' + Date.now() + '-' + i, // unik id selv ved flere i samme ms
        date: ev.date, time: ev.time || '', group: ev.group, trainer: '',
        title: ev.title || '', content: '', tags: [], attendance: attendees.length,
      });
      created++;
      // Merk som brukt med én gang — en nyopprettet økt tilhører denne
      // importerte økta alene.
      (byKey[k] || (byKey[k] = [])).push({ s: sess, used: true });
    } else {
      return;
    }
    attendees.forEach(name => rows.push({ sessionId: sess.id, memberName: name }));
  });
  const res = rows.length ? importAttendance(rows) : { count: 0, unmatched: 0 };
  dashSetMeta({ attendanceImportedAt: new Date().toISOString() });
  return { matched: matched, created: created, checkins: res.count, unmatchedMembers: res.unmatched || 0 };
}

// ─── Opprydding etter feilimportert oppmøte ────────────────────────
// Lister øktene i et datointervall med nok kontekst til at man ser hva som
// forsvinner før man sletter. autoCreated = opprettet av oppmøte-importen
// (ingen trener, innhold eller tags) — trygg å slette. Økter trenerne har
// logget skilles ut, så de ikke ryker ved et uhell.
function dashCleanupList(from, to) {
  const f = ymd(from), t = ymd(to);
  if (!f || !t) throw new Error('from/to mangler (YYYY-MM-DD)');
  const checkins = {};
  readAttendance().forEach(a => { checkins[a.sessionId] = (checkins[a.sessionId] || 0) + 1; });
  return readSheet(SHEET_NAMES.sessions, SESSION_COLS, parseSessionRow)
    .filter(s => s.date >= f && s.date <= t)
    .map(s => {
      const tags = Array.isArray(s.tags) ? s.tags : [];
      const hasContent = !!(String(s.content || '').trim() || tags.length || String(s.trainer || '').trim());
      return {
        id: s.id, date: s.date, time: s.time || '', group: s.group || '',
        title: s.title || '', attendance: s.attendance == null ? '' : s.attendance,
        checkins: checkins[s.id] || 0, autoCreated: !hasContent,
      };
    })
    .sort((a, b) => a.date === b.date ? String(a.time).localeCompare(String(b.time)) : a.date.localeCompare(b.date));
}

// deleteIds: økter som slettes helt (inkludert oppmøte-radene deres).
// clearIds:  økter som BEHOLDES (trenerens innhold er intakt), men som
//            mister oppmøte-radene og oppmøtetallet sitt.
function dashCleanupApply(deleteIds, clearIds) {
  const del = {}, clr = {};
  (deleteIds || []).forEach(id => { del[String(id)] = true; });
  (clearIds || []).forEach(id => { clr[String(id)] = true; });
  const nDel = Object.keys(del).length, nClr = Object.keys(clr).length;
  if (!nDel && !nClr) return { sessions: 0, checkins: 0 };

  // 1) Fjern oppmøte-radene for begge settene i én omskriving.
  const ash = sheet(SHEET_NAMES.attendance);
  const lastRow = ash.getLastRow();
  let removed = 0;
  if (lastRow >= 2) {
    const existing = ash.getRange(2, 1, lastRow - 1, ATTENDANCE_COLS.length).getValues();
    const keep = existing.filter(r => {
      const sid = String(r[0]);
      if (del[sid] || clr[sid]) { removed++; return false; }
      return true;
    });
    ash.getRange(2, 1, lastRow - 1, ATTENDANCE_COLS.length).clearContent();
    if (keep.length) ash.getRange(2, 1, keep.length, ATTENDANCE_COLS.length).setValues(keep);
  }

  // 2) Slett øktene — nedenfra og opp, så radindeksene holder underveis.
  let gone = 0;
  if (nDel) {
    const ssh = sheet(SHEET_NAMES.sessions);
    const last = ssh.getLastRow();
    if (last >= 2) {
      const ids = ssh.getRange(2, 1, last - 1, 1).getValues();
      for (let i = ids.length - 1; i >= 0; i--) {
        if (del[String(ids[i][0])]) { ssh.deleteRow(i + 2); gone++; }
      }
    }
  }

  // 3) Nullstill oppmøtetallet på øktene som beholdes.
  Object.keys(clr).forEach(id => {
    try { updateSession(id, { attendance: '' }); } catch (e) { /* økta kan være slettet */ }
  });
  return { sessions: gone, checkins: removed };
}

// Kjøres manuelt én gang fra editoren: rydder overskriftsraden i «sessions».
// 1) Ligger overskriftsraden et annet sted enn rad 1 (f.eks. etter sortering
//    av arket), flyttes den øverst. 2) Mangler den helt, settes en ny inn.
// 3) Overskriftene skrives på nytt, inkl. de to nye sparring-kolonnene.
// Ingen økter endres eller slettes.
function _setupSparringKolonner() {
  const sh = sheet(SHEET_NAMES.sessions);
  const lastRow = sh.getLastRow();
  const erOverskrift = v => String(v || '').trim().toLowerCase() === 'id';
  let hva = 'overskriftsraden lå riktig';
  if (lastRow < 1 || !erOverskrift(sh.getRange(1, 1).getValue())) {
    let funnet = -1;
    if (lastRow >= 1) {
      const ids = sh.getRange(1, 1, lastRow, 1).getValues();
      for (let i = 0; i < ids.length; i++) { if (erOverskrift(ids[i][0])) { funnet = i + 1; break; } }
    }
    if (funnet > 1) {
      sh.moveRows(sh.getRange(funnet + ':' + funnet), 1);
      hva = 'overskriftsraden ble flyttet fra rad ' + funnet + ' til rad 1';
    } else {
      sh.insertRowBefore(1);
      hva = 'ny overskriftsrad satt inn øverst';
    }
  }
  if (sh.getMaxColumns() < SESSION_COLS.length) {
    sh.insertColumnsAfter(sh.getMaxColumns(), SESSION_COLS.length - sh.getMaxColumns());
  }
  sh.getRange(1, 1, 1, SESSION_COLS.length).setValues([SESSION_COLS]).setFontWeight('bold');
  sh.setFrozenRows(1);
  Logger.log('sessions: ' + hva + '. Kolonner: ' + SESSION_COLS.join(', '));
  return hva;
}

// Kalenderdata for dashboardet: loggede + planlagte økter + trenere.
// Skriving går via de eksisterende create/update/deleteSession|Planned.
function dashCalendar() {
  return {
    sessions: readSheet(SHEET_NAMES.sessions, SESSION_COLS, parseSessionRow),
    planned: readSheet(SHEET_NAMES.planned, PLANNED_COLS, parsePlannedRow),
    trainers: readSheet(SHEET_NAMES.trainers, TRAINER_COLS, parseTrainerRow),
  };
}

// Tema-balanse: fordeling av loggede økter på grupper og temaer (tags),
// for hele perioden og siste 90 dager — så trenerne ser hva som er over-
// eller underdekket. Kun økter med innhold (tittel/tags) teller som logget.
// Kanonisk gruppe fra et rått group-felt (+ tittel for gamle nivånavn).
// Ett sett: junior / gi / nogi / åpen matte / taktisk / damer. Skrivemåte-
// varianter slås sammen;
// rusk (tomt, «group», «group (1)», ukjent) → 'ukjent' (skjules i hovedvisning,
// flagges som ryddeoppgave). Speiler _migrateToNewGroups + attendance-importen.
function dashNormGroup_(raw, title) {
  var s = String(raw == null ? '' : raw).toLowerCase().replace(/\*+\s*$/, '').trim();
  if (!s || s === 'group' || /^group\s*\(\d+\)$/.test(s)) return 'ukjent';
  if (s.indexOf('junior') >= 0 || s.indexOf('knøtte') >= 0 || s.indexOf('knotte') >= 0) return 'junior';
  if (s.indexOf('åpen matte') >= 0 || s.indexOf('apen matte') >= 0 ||
      s.indexOf('åpne matter') >= 0 || s.indexOf('open mat') >= 0) return 'åpen matte';
  // Taktisk grappling og damepartiet er egne parti. De sjekkes FØR nogi/gi:
  // «Taktisk grappling» drives no-gi, og «BJJ Damer NoGi» er damepartiet —
  // uten denne rekkefølgen ville begge blitt slukt av nogi.
  if (s.indexOf('taktisk') >= 0 || s.indexOf('grappling') >= 0) return 'taktisk';
  if (s.indexOf('dame') >= 0 || s.indexOf('kvinne') >= 0) return 'damer';
  if (s === 'nogi' || s.indexOf('no-gi') >= 0 || s.indexOf('no gi') >= 0 || s.indexOf('nogi') >= 0) return 'nogi';
  // Gamle nivånavn → gruppe etter «nogi» i tittel (nivå bæres som tag separat).
  // Delstreng, ikke eksakt treff: klassen heter «Grunnleggende BJJ» i Spond,
  // og med === havnet den på 'ukjent' her mens importen og trener-appen sa
  // 'gi'. Ekte rusk (tomt, «group», «group (1)») fanges fortsatt øverst.
  if (s.indexOf('grunnleggende') >= 0 || s.indexOf('erfaren') >= 0 ||
      s.indexOf('viderekommende') >= 0 || s.indexOf('basics') >= 0 ||
      s.indexOf('alle nivå') >= 0 || s.indexOf('alle niva') >= 0) {
    var t = String(title || '').toLowerCase();
    return (t.indexOf('nogi') >= 0 || t.indexOf('no-gi') >= 0 || t.indexOf('no gi') >= 0) ? 'nogi' : 'gi';
  }
  if (s === 'gi' || s.indexOf('gi') >= 0) return 'gi';
  return 'ukjent';
}

function dashThemes() {
  const sessions = readSheet(SHEET_NAMES.sessions, SESSION_COLS, parseSessionRow);
  const cutoff = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
  const groups = {}, tagsAll = {}, tagsRecent = {};
  // Teknikk-tag → hovedemnet den teller under (kimura → submissions).
  const forelder = {};
  // Selve øktene, med kanonisk gruppe (økttype), så Innhold-fanen kan liste
  // og filtrere dem uten en egen gruppe-normalisering i frontend.
  const okter = [];
  let logged = 0, recentLogged = 0;
  sessions.forEach(s => {
    if (!s.date) return;
    const recent = s.date >= cutoff;
    const g = dashNormGroup_(s.group, s.title);
    okter.push({
      id: s.id, date: s.date, time: s.time, group: g, rawGroup: s.group,
      trainer: s.trainer, title: s.title, content: s.content, tags: s.tags || [],
      attendance: s.attendance,
      posSparMin: s.posSparMin, friSparMin: s.friSparMin,
      kjerne: (function () { const k = dashKjerneTagsI_(s.tags); return k.posisjon.concat(k.handling); })(),
    });
    (s.tags || []).forEach(t => { const f = dashTagForelder_(t); if (f) forelder[t] = f; });
    const gg = groups[g] || (groups[g] = { group: g, sessions: 0, recent: 0, checkins: 0 });
    gg.sessions++;
    if (recent) gg.recent++;
    if (s.attendance != null && s.attendance !== '') gg.checkins += Number(s.attendance);
    const hasContent = (s.tags && s.tags.length) || s.title;
    if (hasContent) { logged++; if (recent) recentLogged++; }
    (s.tags || []).forEach(t => {
      tagsAll[t] = (tagsAll[t] || 0) + 1;
      if (recent) tagsRecent[t] = (tagsRecent[t] || 0) + 1;
    });
  });
  const toArr = (o) => Object.keys(o).map(k => ({ tag: k, sessions: o[k] })).sort((a, b) => b.sessions - a.sessions);
  return {
    groups: Object.keys(groups).map(k => groups[k]).sort((a, b) => b.sessions - a.sessions),
    tags: toArr(tagsAll),
    tagsRecent: toArr(tagsRecent),
    totalSessions: sessions.length, logged: logged, recentLogged: recentLogged, since: cutoff,
    okter: okter.sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''))),
    forelder: forelder,
  };
}

// Mandag (ukestart) for en YYYY-MM-DD-dato — samme nøkkelformat som det
// historiske weeklyAttendance, så live-uker kan flettes rett inn.
function dashMonday(ymdStr) {
  const d = new Date(ymdStr + 'T00:00:00Z');
  if (isNaN(d.getTime())) return '';
  const dow = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
  return d.toISOString().slice(0, 10);
}

// Navn i topplisten: barn som «Fornavn E.» — som maskeringen i api.js. Bare
// fornavn er tvetydig når klubben har flere barn med samme navn.
function dashLeaderNavn_(rm) {
  const navn = String(rm.navn || '');
  if (!rm.minor) return navn;
  const d = navn.trim().split(/\s+/);
  return (d[0] || 'Medlem') + (d.length > 1 ? ' ' + d[d.length - 1].charAt(0).toUpperCase() + '.' : '');
}

// Live oppmøte fra trener-appens loggede økter (sessions + attendance).
// Check-ins pr. økt = session.attendance hvis satt, ellers antall
// attendance-rader. Brukes til å forlenge dashboardets historiske grunnlag.
function dashLiveOppmote() {
  const sessions = readSheet(SHEET_NAMES.sessions, SESSION_COLS, parseSessionRow);
  const attRows = readAttendance();
  const sById = {};
  sessions.forEach(s => { sById[s.id] = s; });
  const namesBySession = {};
  attRows.forEach(a => { (namesBySession[a.sessionId] || (namesBySession[a.sessionId] = [])).push(a.memberName); });

  const weekly = {};
  // Økter (ikke oppmøter) pr. uke, og pr. gruppe pr. uke. Uke-nøkkelen gjør at
  // frontend kan kutte mot slutten av det historiske grunnlaget og slippe å
  // dobbelttelle — samme knep som allerede brukes for check-ins.
  const sessionWeekly = {};
  const gruppeWeekly = {};   // { gruppe: { mandag: { okter: n, oppmote: n } } }
  let total = 0;
  let sessCount = 0;
  let maxDate = '';
  // Siste dato det faktisk er registrert oppmøte for (ikke bare logget en
  // økt). «Stille», «fallende» og periodene i Trender måles mot denne, så et
  // oppmøte som ikke er importert på to uker ikke får hele klubben til å se
  // stille ut.
  let attTil = '';
  // Bare ekte ISO-datoer teller for maxDate/«sist». Uten dette kan en rusk-/
  // header-rad (f.eks. teksten «date») vinne, siden den sorteres etter ISO.
  const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
  const idagLive = ymd(new Date());
  sessions.forEach(s => {
    if (!s.date) return;
    const names = namesBySession[s.id] || [];
    const harTall = (s.attendance != null && s.attendance !== '') || names.length > 0;
    const cnt = (s.attendance != null && s.attendance !== '') ? Number(s.attendance) : names.length;
    if (cnt > 0) sessCount++;
    total += cnt;
    const wk = dashMonday(s.date);
    if (wk) {
      weekly[wk] = (weekly[wk] || 0) + cnt;
      sessionWeekly[wk] = (sessionWeekly[wk] || 0) + 1;
      // Kanonisk gruppe, som i kalenderen — ellers blir gamle økter med
      // «grunnleggende» e.l. egne «grupper» og faller ut av gruppefilteret.
      const grp = dashNormGroup_(s.group, s.title);
      const gw = gruppeWeekly[grp] || (gruppeWeekly[grp] = {});
      const cell = gw[wk] || (gw[wk] = { okter: 0, oppmote: 0, medTall: 0 });
      cell.okter++; cell.oppmote += cnt;
      // medTall = økter der oppmøtet faktisk er registrert. Snitt pr. økt
      // deles på denne — en logget økt uten oppmøte er ikke en økt med null
      // deltakere, og skal ikke dra snittet ned. Samme regel som rapporten.
      if (harTall) cell.medTall++;
    }
    if (ISO_DATE.test(s.date) && s.date > maxDate) maxDate = s.date;
    if (ISO_DATE.test(s.date) && cnt > 0 && s.date > attTil) attTil = s.date;
  });

  // Per-medlem leaderboard på memberId (faller tilbake til navn der id mangler).
  // Mindreårige maskeres til fornavn, som ellers i dashboardet.
  const idx = dashMemberIndex();
  const roster = {};
  rosterLite().forEach(m => { roster[m.id] = m; });
  // Kategorien de hadde da de sluttet. Uten denne havnet oppmøtet til alle
  // som har sluttet på «Ukjent» — også bakover i tid, så kurvene endret seg.
  const tidligereKat = {};
  dashRows(SHEET_NAMES.dashDeparted, DASH_DEPARTED_COLS).forEach(r => {
    if (r.id && r.kategori) tidligereKat[String(r.id)] = String(r.kategori);
  });
  // «Mest dedikerte» = nåværende medlemmer, talt fra faktiske oppmøte-rader.
  // Umatchede navn (typisk tidligere medlemmer) holdes utenfor leaderboarden,
  // men telles som unmatched (med mindre de er merket som sluttet).
  const byMember = {};
  const kategoriWeekly = {};  // { kategori: { mandag: n } } — trend pr. gruppe
  const memberWeekly = {};    // { memberId: { mandag: n } } — trend pr. medlem
  // Kalendermåned pr. medlem — månedsrapporten skal følge månedsskiftet, og
  // ukebøttene over spenner over to måneder i hver månedsovergang.
  const memberMonthly = {};   // { memberId: { 'YYYY-MM': n } }
  // Første dato vi i det hele tatt har oppmøterader for. Rapporten skriver den
  // i klartekst, så et lavt tall kan leses som «har ikke trent» eller «vi har
  // ikke data så langt tilbake» — ikke forveksles.
  let attFrom = '';
  let unmatched = 0;
  // Antall forskjellige NAVN bak de umatchede radene — samme utvalg som
  // dashUnmatchedAttendance. Bare tallet sendes (merket på Data-fanen), så
  // dashboardet slipper et eget kall, og ingen navn når ikke-styre.
  const umatchedeNavn = {};
  // Pr. gruppe (økttype), så Trender kan filtrere toppliste og medlemstrend
  // på gruppe. Spond-historikken har ingen gruppe og er derfor ikke med her.
  const memberGruppeWeekly = {};   // { memberId: { gruppe: { mandag: n } } }
  const kategoriGruppeWeekly = {}; // { kategori: { gruppe: { mandag: n } } }
  // Spond-historikk pr. uke pr. medlem — holdt adskilt fra memberWeekly, så
  // klubbkurvene ikke endrer seg, men toppliste/medlemstrend kan ta den med.
  const memberHistWeekly = {};     // { memberId: { mandag: n } }
  // Én telling pr. medlem pr. økt. Før ble samme person talt flere ganger
  // når hen sto to ganger på samme økt (to navnevarianter som peker på samme
  // medlem, eller dobbel rad i Spond-fila), og oppmøte på slettede økter
  // talte med i topplisten men ikke i kurvene.
  const sett = {};
  attRows.forEach(a => {
    if (!a.memberName) return;
    const s = sById[a.sessionId];
    const date = s ? s.date : '';
    const id = a.memberId || dashResolveMemberId(a.memberName, idx);
    if (!id) {
      if (!idx.ignored[a.memberName.toLowerCase().trim()]) { unmatched++; umatchedeNavn[a.memberName] = true; }
      return;
    }
    if (!ISO_DATE.test(date)) return;               // økta finnes ikke lenger
    const nokkel = id + '|' + a.sessionId;
    if (sett[nokkel]) return;
    sett[nokkel] = true;
    const rm = roster[id];
    const navn = rm ? dashLeaderNavn_(rm) : a.memberName;
    const e = byMember[id] || (byMember[id] = { id: id, navn: navn, deltatt: 0, sist: '' });
    if (date <= idagLive) e.deltatt++;   // påmeldt fram i tid er ikke oppmøtt
    if (date > e.sist) e.sist = date;
    // Ukeserier for trendene i dashboardet — kun register-koblede oppmøter.
    const wkm = dashMonday(date);
    if (wkm) {
      const kat = (rm && rm.kategori) || tidligereKat[id] || 'Ukjent';
      const grp = dashNormGroup_(s.group, s.title);
      const kw = kategoriWeekly[kat] || (kategoriWeekly[kat] = {});
      kw[wkm] = (kw[wkm] || 0) + 1;
      const kgw = kategoriGruppeWeekly[kat] || (kategoriGruppeWeekly[kat] = {});
      const kg = kgw[grp] || (kgw[grp] = {});
      kg[wkm] = (kg[wkm] || 0) + 1;
      const mwk = memberWeekly[id] || (memberWeekly[id] = {});
      mwk[wkm] = (mwk[wkm] || 0) + 1;
      const mgw = memberGruppeWeekly[id] || (memberGruppeWeekly[id] = {});
      const mg = mgw[grp] || (mgw[grp] = {});
      mg[wkm] = (mg[wkm] || 0) + 1;
      // Månedstall (rapport, milepæler, «siden gradering»): ikke fram i tid.
      if (date <= idagLive) {
        const mm = memberMonthly[id] || (memberMonthly[id] = {});
        const ym = date.slice(0, 7);
        mm[ym] = (mm[ym] || 0) + 1;
      }
      if (!attFrom || date < attFrom) attFrom = date;
    }
  });
  // Spond-historikk: inn i memberMonthly («siden gradering»), memberHistWeekly
  // og topplisten — samme totaltall som på medlemsprofilen. Ikke i kurvene
  // over. attFrom flyttes så langt tilbake som historikken går, slik at
  // «≥»-merkingen bare gjelder dem som er gradert før det.
  dashHistorikkSomTeller_(attRows, sById, idx).forEach(h => {
    const mm = memberMonthly[h.memberId] || (memberMonthly[h.memberId] = {});
    const ym = h.date.slice(0, 7);
    mm[ym] = (mm[ym] || 0) + 1;
    const wkm = dashMonday(h.date);
    if (wkm) {
      const hw = memberHistWeekly[h.memberId] || (memberHistWeekly[h.memberId] = {});
      hw[wkm] = (hw[wkm] || 0) + 1;
    }
    const rm = roster[h.memberId];
    if (rm) {
      const e = byMember[h.memberId] || (byMember[h.memberId] = { id: h.memberId, navn: dashLeaderNavn_(rm), deltatt: 0, sist: '' });
      e.deltatt++;
      if (h.date > e.sist) e.sist = h.date;
    }
    if (!attFrom || h.date < attFrom) attFrom = h.date;
  });

  // Bare nåværende medlemmer — de som har sluttet er med i kurvene, men ikke
  // på toppen (og uten registeroppslag ville barn stått med fullt navn).
  // Hele lista sendes (ikke bare topp 10), så Trender kan vise riktig tall
  // for alle — frontend kutter selv.
  const leaderboard = Object.keys(byMember).filter(k => roster[k]).map(k => byMember[k])
    .sort((a, b) => b.deltatt - a.deltatt);

  return { weekly: weekly, total: total, sessions: sessCount, leaderboard: leaderboard, maxDate: maxDate, unmatched: unmatched,
    unmatchedNavn: Object.keys(umatchedeNavn).length,
    kategoriWeekly: kategoriWeekly, memberWeekly: memberWeekly,
    memberGruppeWeekly: memberGruppeWeekly, kategoriGruppeWeekly: kategoriGruppeWeekly,
    memberHistWeekly: memberHistWeekly,
    sessionWeekly: sessionWeekly, gruppeWeekly: gruppeWeekly,
    memberMonthly: memberMonthly, attFrom: attFrom, attTil: attTil };
}

// Nøkkel/verdi-metadata (import-tidspunkt o.l.).
function dashGetMeta() {
  const meta = {};
  dashRows(SHEET_NAMES.dashMeta, DASH_META_COLS).forEach(r => {
    if (r.key) meta[String(r.key)] = r.value;
  });
  return meta;
}
function dashSetMeta(pairs) {
  const sh = sheet(SHEET_NAMES.dashMeta);
  const current = dashGetMeta();
  Object.keys(pairs).forEach(k => { current[k] = pairs[k]; });
  dashClear(SHEET_NAMES.dashMeta, DASH_META_COLS);
  const keys = Object.keys(current);
  if (keys.length) {
    sh.getRange(2, 1, keys.length, DASH_META_COLS.length)
      .setValues(keys.map(k => [k, current[k] == null ? '' : String(current[k])]));
  }
}

// Les rader fra et ark som objekter (header-styrt), uten parsing/filtrering.
function dashRows(name, cols) {
  const sh = sheet(name);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, cols.length).getValues().map(r => rowToObj(r, cols));
}

function dashReadGradingGrouped() {
  const rows = dashRows(SHEET_NAMES.dashGrading, DASH_GRADING_COLS);
  const by = {};
  rows.forEach(r => {
    const id = String(r.memberId || '');
    if (!id) return;
    (by[id] || (by[id] = [])).push(r);
  });
  return by;
}

function dashReadMembers() {
  const grouped = dashReadGradingGrouped();
  const att = dashAttendanceByMember();
  return dashRows(SHEET_NAMES.dashMembers, DASH_MEMBER_COLS)
    .filter(o => o.id !== '' && o.id != null)
    .map(o => dashMemberObj(o, grouped[String(o.id)] || [], att[String(o.id)] || null));
}

function dashMemberObj(o, events, att) {
  let history = events.map(e => ({
    id: String(e.eventId || ''),
    date: ymd(e.date),
    kind: String(e.kind || ''),
    belt: String(e.belt || 'Hvit'),
    stripes: Number(e.stripes || 0),
    by: e.by === '' || e.by == null ? null : String(e.by),
    note: String(e.note || ''),
    _seq: Number(e.seq || 0),
  }));
  if (!history.length) {
    const since = o.innmeldingsdato ? ymd(o.innmeldingsdato) : (o.beltSince ? ymd(o.beltSince) : '');
    history = [{ id: 'g_innm', date: since, kind: 'innmelding', belt: 'Hvit', stripes: 0, by: null, note: 'Innmeldt', _seq: 1 }];
  }
  history.sort((a, b) => a.date === b.date ? (a._seq - b._seq) : String(a.date).localeCompare(String(b.date)));
  const last = history[history.length - 1];
  // Gjeldende belte tas fra den denormaliserte kolonna (settes ved gradering/
  // import), IKKE fra dato-sortert historikk. Da trumfer beltegraden datoen —
  // viktig fordi graderingsdato kan være før innmeldingsdato (Spond-bytte 2019/20).
  const curBelt = o.beltCurrent ? String(o.beltCurrent) : last.belt;
  const curStripes = o.beltCurrent ? Number(o.stripesCurrent || 0) : last.stripes;
  const curSince = o.beltSince ? ymd(o.beltSince) : last.date;
  return {
    id: String(o.id),
    fornavn: String(o.fornavn || ''),
    etternavn: String(o.etternavn || ''),
    navn: String(o.navn || ((o.fornavn || '') + ' ' + (o.etternavn || '')).trim()),
    kategori: String(o.kategori || 'Annet'),
    medlemstype: String(o.medlemstype || ''),
    prisMnd: o.prisMnd === '' || o.prisMnd == null ? 0 : Number(o.prisMnd),
    epost: String(o.epost || ''),
    mobil: String(o.mobil || ''),
    kjonn: String(o.kjonn || 'Ukjent'),
    innmeldingsdato: o.innmeldingsdato ? ymd(o.innmeldingsdato) : null,
    fodselsdato: o.fodselsdato ? ymd(o.fodselsdato) : null,
    alder: o.alder === '' || o.alder == null ? null : Number(o.alder),
    adresse: String(o.adresse || ''),
    postnr: String(o.postnr || ''),
    poststed: String(o.poststed || ''),
    minor: o.minor === true || o.minor === 'true' || o.minor === 1,
    foresatte: [],
    oppmote: (function () {
      // Denormalisert (fra roster-import) vs. faktiske attendance-rader.
      // Bruk den faktiske der den finnes — da stemmer profilen med oppmøtet.
      const denCheckins = o.oppmoteCheckins === '' || o.oppmoteCheckins == null ? 0 : Number(o.oppmoteCheckins);
      const denSiste = o.oppmoteSiste ? ymd(o.oppmoteSiste) : null;
      return {
        checkins: att && att.checkins ? att.checkins : denCheckins,
        pct: o.oppmotePct === '' || o.oppmotePct == null ? null : Number(o.oppmotePct),
        sisteOppmote: att && att.sist ? att.sist : denSiste,
        recent: att && att.recent ? att.recent : [],
      };
    })(),
    grading: { current: { belt: curBelt, stripes: curStripes, since: curSince }, history: history },
  };
}

function dashReadOkonomi() {
  const months = {};
  dashRows(SHEET_NAMES.dashOkonomi, DASH_OKONOMI_COLS).forEach(r => {
    const m = ymKey(r.month);
    if (!m) return;
    let byKat = {};
    try { byKat = r.byKategori ? JSON.parse(r.byKategori) : {}; } catch (e) { byKat = {}; }
    months[m] = {
      netto: Number(r.netto || 0), brutto: Number(r.brutto || 0),
      avgifter: Number(r.avgifter || 0), antall: Number(r.antall || 0), byKategori: byKat,
    };
  });
  return months;
}

// Måned-nøkkel som ren 'YYYY-MM'. Google Sheets tolker gjerne "2021-09" som
// en dato og lagrer den som Date — denne henter måneden tilbake uansett.
function ymKey(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'string' && /^\d{4}-\d{2}$/.test(v)) return v;
  const d = (v instanceof Date) ? v : new Date(v);
  if (!isNaN(d.getTime())) return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  return String(v);
}

// Tøm dataradene i et ark (behold header).
function dashClear(name, cols) {
  const sh = sheet(name);
  const last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, cols.length).clearContent();
}

// Oppdater denormalisert gjeldende belte for ett medlem.
function dashUpdateCurrent(id, cur) {
  const sh = sheet(SHEET_NAMES.dashMembers);
  const idx = findRowIndex(sh, id);
  if (idx === -1) return;
  const obj = rowToObj(sh.getRange(idx, 1, 1, DASH_MEMBER_COLS.length).getValues()[0], DASH_MEMBER_COLS);
  obj.beltCurrent = cur.belt;
  obj.stripesCurrent = cur.stripes;
  obj.beltSince = cur.since;
  obj.updatedAt = new Date().toISOString();
  writeRow(sh, idx, DASH_MEMBER_COLS, obj);
}

// Full overskriving av register + graderingslogg fra klientens sammenslåtte
// liste (klienten har gjort diff/merge og bevart historikk for matchede).
// Vern: forsvinner mer enn 20 % av et register på minst 10, er det mye
// oftere feil fil (ett parti, filtrert eksport) enn ekte avgang. Da avvises
// importen til brukeren har bekreftet i importvinduet — ellers ville
// registeret og graderingshistorikken bli overskrevet.
const DASH_STOR_AVGANG_ANDEL = 0.2;
function dashImportRoster(members, bekreftStorAvgang) {
  if (!Array.isArray(members)) throw new Error('members må være array');
  if (!members.length) throw new Error('Importen er tom — registeret er ikke endret.');
  if (!bekreftStorAvgang) {
    const naa = {};
    members.forEach(m => { if (m && m.id) naa[String(m.id)] = true; });
    const forrige = dashRows(SHEET_NAMES.dashMembers, DASH_MEMBER_COLS).filter(r => r.id);
    const borte = forrige.filter(r => !naa[String(r.id)]).length;
    if (forrige.length >= 10 && borte / forrige.length > DASH_STOR_AVGANG_ANDEL) {
      throw new Error('Stor avgang: ' + borte + ' av ' + forrige.length
        + ' medlemmer ville blitt fjernet. Sjekk at fila er hele medlemslista, og bekreft i importvinduet om det stemmer.');
    }
  }
  // Kopi av alt importen skriver til, før noe endres — se
  // _gjenopprettForrigeImport().
  dashTaKopiForImport_();
  // Beltehistorikk for dem som IKKE er med i denne importen, leses før
  // arket tømmes. Den skrives tilbake (arkivet), så den finnes hvis de
  // melder seg inn igjen. Klienten sender bare historikk for nåværende
  // medlemmer — uten dette ble alle som sluttet nullstilt for godt.
  const iImporten = {};
  members.forEach(m => { if (m && m.id) iImporten[String(m.id)] = true; });
  const iRegisteret = {};
  dashRows(SHEET_NAMES.dashMembers, DASH_MEMBER_COLS).forEach(r => { if (r.id) iRegisteret[String(r.id)] = true; });
  const arkiv = {};   // memberId → [rad, …] i DASH_GRADING_COLS-rekkefølge
  dashRows(SHEET_NAMES.dashGrading, DASH_GRADING_COLS).forEach(r => {
    const id = String(r.memberId || '');
    if (!id || iRegisteret[id]) return;   // nåværende medlemmer: klienten har fasiten
    (arkiv[id] || (arkiv[id] = [])).push(DASH_GRADING_COLS.map(c =>
      (c === 'date' ? ymd(r[c]) : (r[c] == null ? '' : r[c]))));
  });

  // Før registeret overskrives: noter hvem som forsvant, og hvem som er
  // tilbake. Dette er eneste sted vi kan se det — etterpå er de borte.
  const avgang = dashTrackDepartures(members);
  const bytter = dashTrackKategoriBytter_(members);
  // Graderingene til dem som faller ut NÅ, arkiveres også.
  const forrigeHist = dashReadGradingGrouped();
  Object.keys(iRegisteret).forEach(id => {
    if (iImporten[id] || !forrigeHist[id]) return;
    arkiv[id] = forrigeHist[id].map(r => DASH_GRADING_COLS.map(c =>
      (c === 'date' ? ymd(r[c]) : (r[c] == null ? '' : r[c]))));
  });
  // «Behold» (svart i importvinduet: ikke sluttet, selv om de mangler i
  // fila): klienten sender bare { id, _behold: true }. Raden kopieres fra
  // registeret her — klienten har bare den maskerte versjonen av barn, og
  // ville ellers overskrevet navn og kontaktinfo.
  const forrigeRad = {};
  dashRows(SHEET_NAMES.dashMembers, DASH_MEMBER_COLS).forEach(r => { if (r.id) forrigeRad[String(r.id)] = r; });
  dashClear(SHEET_NAMES.dashMembers, DASH_MEMBER_COLS);
  dashClear(SHEET_NAMES.dashGrading, DASH_GRADING_COLS);
  const now = new Date().toISOString();
  const mRows = [];
  const gRows = [];
  let gjenopprettet = 0;
  members.forEach(m => {
    if (m && m._behold) {
      const gml = forrigeRad[String(m.id)];
      if (!gml) return;
      mRows.push(DASH_MEMBER_COLS.map(c => (c === 'updatedAt' ? now : (gml[c] == null ? '' : gml[c]))));
      (forrigeHist[String(m.id)] || []).forEach(r => gRows.push(DASH_GRADING_COLS.map(c =>
        (c === 'date' ? ymd(r[c]) : (r[c] == null ? '' : r[c])))));
      return;
    }
    let g = m.grading || {};
    // Gjeninnmeldt: klienten kjenner dem ikke (de var ikke i registeret) og
    // sender en blank historikk. Finnes det et arkiv, er det fasiten — med
    // mindre fila selv har belter (Belte-CSV), da vinner fila.
    const gammel = arkiv[String(m.id)];
    if (gammel && !iRegisteret[String(m.id)] && !m.beltImport && dashErBlankGrading_(g)) {
      g = dashGradingFraArkiv_(gammel);
      gjenopprettet++;
    }
    if (gammel) delete arkiv[String(m.id)];   // er med i importen — ikke arkiv lenger
    const cur = g.current || { belt: 'Hvit', stripes: 0, since: '' };
    const rowObj = {
      id: m.id, fornavn: m.fornavn || '', etternavn: m.etternavn || '', navn: m.navn || '',
      kategori: m.kategori || '', medlemstype: m.medlemstype || '', prisMnd: m.prisMnd || 0,
      epost: m.epost || '', mobil: m.mobil || '', kjonn: m.kjonn || '',
      innmeldingsdato: m.innmeldingsdato || '', fodselsdato: m.fodselsdato || '',
      alder: m.alder == null ? '' : m.alder, adresse: m.adresse || '',
      postnr: m.postnr || '', poststed: m.poststed || '', minor: m.minor ? true : false,
      beltCurrent: cur.belt || 'Hvit', stripesCurrent: cur.stripes || 0, beltSince: cur.since || '',
      oppmoteCheckins: (m.oppmote && m.oppmote.checkins) || 0,
      oppmotePct: (m.oppmote && m.oppmote.pct != null) ? m.oppmote.pct : '',
      oppmoteSiste: (m.oppmote && m.oppmote.sisteOppmote) || '',
      updatedAt: now,
    };
    mRows.push(DASH_MEMBER_COLS.map(c => objField(rowObj, c)));
    ((g.history) || []).forEach(e => {
      gRows.push([String(m.id), String(e.id || ('g' + Math.random().toString(36).slice(2, 9))),
        ymd(e.date), String(e.kind || ''), String(e.belt || 'Hvit'), Number(e.stripes || 0),
        e.by == null ? '' : String(e.by), String(e.note || ''), Number(e._seq || 0), now]);
    });
  });
  // Arkivet (de som har sluttet) skrives tilbake etter de nåværende.
  Object.keys(arkiv).forEach(id => { arkiv[id].forEach(r => gRows.push(r)); });
  if (mRows.length) sheet(SHEET_NAMES.dashMembers).getRange(2, 1, mRows.length, DASH_MEMBER_COLS.length).setValues(mRows);
  if (gRows.length) sheet(SHEET_NAMES.dashGrading).getRange(2, 1, gRows.length, DASH_GRADING_COLS.length).setValues(gRows);
  dashSetMeta({ rosterImportedAt: now, rosterCount: members.length });
  return { total: members.length, gradingEvents: gRows.length,
    sluttet: avgang.sluttet, gjeninnmeldt: avgang.gjeninnmeldt, beltGjenopprettet: gjenopprettet,
    kategoriBytter: bytter.antall, fraIntro: bytter.fraIntro };
}

// ─── Kopi og tilbakerulling av medlemsimport ───────────────────────
// Importen overskriver registeret og graderingene. Går noe galt (feil fil,
// Spond har endret eksporten), skal det kunne rulles tilbake uten å lete
// i versjonshistorikken til regnearket.
const DASH_IMPORT_ARK = [
  ['dashMembers', 'dashMembersForrige', 'DASH_MEMBER_COLS'],
  ['dashGrading', 'dashGradingForrige', 'DASH_GRADING_COLS'],
  ['dashDeparted', 'dashDepartedForrige', 'DASH_DEPARTED_COLS'],
  ['dashKategoriBytter', 'dashKategoriBytterForrige', 'DASH_KATEGORI_BYTTE_COLS'],
];
function dashKolonnerFor_(navn) {
  return { DASH_MEMBER_COLS: DASH_MEMBER_COLS, DASH_GRADING_COLS: DASH_GRADING_COLS,
    DASH_DEPARTED_COLS: DASH_DEPARTED_COLS, DASH_KATEGORI_BYTTE_COLS: DASH_KATEGORI_BYTTE_COLS }[navn];
}
function dashKopierArk_(fra, til, cols) {
  const kilde = sheet(fra), maal = sheet(til);
  const n = kilde.getLastRow(), m = maal.getLastRow();
  if (m >= 2) maal.getRange(2, 1, m - 1, cols.length).clearContent();
  if (n >= 2) maal.getRange(2, 1, n - 1, cols.length).setValues(kilde.getRange(2, 1, n - 1, cols.length).getValues());
  return Math.max(0, n - 1);
}
function dashTaKopiForImport_() {
  DASH_IMPORT_ARK.forEach(([fra, til, cols]) =>
    dashKopierArk_(SHEET_NAMES[fra], SHEET_NAMES[til], dashKolonnerFor_(cols)));
  dashSetMeta({ rosterKopiAt: new Date().toISOString() });
}

// Kjør fra editoren for å angre SISTE medlemsimport: registeret,
// graderingene, avgangene og byttene settes tilbake slik de var rett før
// importen. NB: graderinger registrert ETTER importen forsvinner også —
// før dem inn på nytt etterpå. Kan bare angre én import tilbake.
function _gjenopprettForrigeImport() {
  const meta = dashGetMeta();
  if (!meta.rosterKopiAt) throw new Error('Fant ingen kopi — ingen import er kjørt med denne versjonen av Code.gs.');
  const antall = DASH_IMPORT_ARK.map(([til, fra, cols]) =>
    til + ': ' + dashKopierArk_(SHEET_NAMES[fra], SHEET_NAMES[til], dashKolonnerFor_(cols)) + ' rader');
  dashSetMeta({ rosterGjenopprettetAt: new Date().toISOString(), rosterGjenopprettetFra: meta.rosterKopiAt });
  Logger.log('Gjenopprettet fra kopi tatt ' + meta.rosterKopiAt + ' — ' + antall.join(', '));
  return antall;
}

// Sammenlign kategorien i forrige register med importen (samme id = samme
// person; klienten bevarer id for alle som matches eller kobles manuelt).
// Må kalles FØR dash_members tømmes.
function dashTrackKategoriBytter_(members) {
  const forrige = {};
  dashRows(SHEET_NAMES.dashMembers, DASH_MEMBER_COLS).forEach(r => {
    if (r.id) forrige[String(r.id)] = String(r.kategori || '');
  });
  const now = new Date().toISOString();
  const idag = now.slice(0, 10);
  const nye = [];
  let fraIntro = 0;
  members.forEach(m => {
    if (!m || !m.id) return;
    const fra = forrige[String(m.id)];
    const til = String(m.kategori || '');
    if (!fra || !til || fra === til) return;
    nye.push([String(m.id), String(m.navn || ''), fra, til, String(m.medlemstype || ''), idag, now]);
    if (fra === 'Introkurs') fraIntro++;
  });
  if (nye.length) {
    const sh = sheet(SHEET_NAMES.dashKategoriBytter);
    sh.getRange(sh.getLastRow() + 1, 1, nye.length, DASH_KATEGORI_BYTTE_COLS.length).setValues(nye);
  }
  return { antall: nye.length, fraIntro: fraIntro };
}

// Til dashboardet: uten navn (id kobles mot registeret i frontend).
function dashKategoriBytter_() {
  return dashRows(SHEET_NAMES.dashKategoriBytter, DASH_KATEGORI_BYTTE_COLS)
    .filter(r => r.id)
    .map(r => ({ id: String(r.id), fra: String(r.fra || ''), til: String(r.til || ''),
      medlemstype: String(r.medlemstype || ''), dato: r.dato ? ymd(r.dato) : '' }));
}

// Historikk som bare består av innmeldingen (hvitt belte) — det klienten
// sender for et medlem den ikke kjente fra før.
function dashErBlankGrading_(g) {
  const h = (g && g.history) || [];
  return h.every(e => String(e.kind || '') === 'innmelding');
}

// Arkivrader → samme form som klienten sender (current + history).
function dashGradingFraArkiv_(rader) {
  const i = c => DASH_GRADING_COLS.indexOf(c);
  const history = rader.map(r => ({
    id: String(r[i('eventId')] || ''), date: ymd(r[i('date')]), kind: String(r[i('kind')] || ''),
    belt: String(r[i('belt')] || 'Hvit'), stripes: Number(r[i('stripes')] || 0),
    by: r[i('by')] === '' || r[i('by')] == null ? null : String(r[i('by')]),
    note: String(r[i('note')] || ''), _seq: Number(r[i('seq')] || 0),
  })).sort((a, b) => a.date === b.date ? a._seq - b._seq : String(a.date).localeCompare(String(b.date)));
  const siste = history[history.length - 1] || { belt: 'Hvit', stripes: 0, date: '' };
  return { current: { belt: siste.belt, stripes: siste.stripes, since: siste.date }, history: history };
}

// Sammenlign forrige register med det som nå importeres:
//   · id som fantes før, men ikke nå  → ny rad i dash_departed
//   · id med åpen avgang som er tilbake → raden får gjeninnmeldt-dato
//     (den slettes ikke — avgangen skjedde, og skal telle i historikken)
// «sluttet» er datoen importen først savnet dem. Er registeret gammelt, blir
// hele etterslepet datert til denne importen — det er så presist vi kan komme
// når Spond-eksporten bare inneholder nåværende medlemmer.
// Må kalles FØR dash_members tømmes.
function dashTrackDepartures(members) {
  const naa = new Set();
  members.forEach(m => { if (m && m.id) naa.add(String(m.id)); });

  const forrige = dashRows(SHEET_NAMES.dashMembers, DASH_MEMBER_COLS)
    .filter(r => r.id)
    .map(r => ({ id: String(r.id), navn: String(r.navn || ''), kategori: String(r.kategori || ''),
      innmeldingsdato: r.innmeldingsdato ? ymd(r.innmeldingsdato) : '' }));
  // Første import noensinne: ingenting å sammenligne med, og et tomt register
  // betyr ikke at alle har sluttet.
  if (!forrige.length) return { sluttet: 0, gjeninnmeldt: 0 };
  const forrigeIds = {};
  forrige.forEach(m => { forrigeIds[m.id] = true; });

  const now = new Date().toISOString();
  const idag = now.slice(0, 10);
  const tidligere = dashRows(SHEET_NAMES.dashDeparted, DASH_DEPARTED_COLS).filter(r => r.id);
  const beholdt = [];
  let gjeninnmeldt = 0;
  tidligere.forEach(r => {
    const id = String(r.id);
    const rad = dashDepartedRad_(r);
    // Tilbake — men bare hvis de IKKE var i forrige register (da ville
    // det vært en gammel avgang for noen som allerede var medlem).
    if (!rad[6] && naa.has(id) && !forrigeIds[id]) { rad[6] = idag; rad[5] = now; gjeninnmeldt++; }
    beholdt.push(rad);
  });

  // Alle som stod i forrige register og mangler nå, har sluttet — også om
  // de har eldre avganger fra før (da var de jo medlem igjen i mellomtiden).
  let sluttet = 0;
  forrige.forEach(m => {
    if (naa.has(m.id)) return;
    beholdt.push([m.id, m.navn, m.kategori, m.innmeldingsdato, idag, now, '', 'import']);
    sluttet++;
  });

  dashSkrivDeparted_(beholdt);
  return { sluttet: sluttet, gjeninnmeldt: gjeninnmeldt };
}

// Én dash_departed-rad (objekt fra dashRows) → array i kolonnerekkefølge.
function dashDepartedRad_(r) {
  return [String(r.id), String(r.navn || ''), String(r.kategori || ''),
    r.innmeldingsdato ? ymd(r.innmeldingsdato) : '', r.sluttet ? ymd(r.sluttet) : '',
    r.updatedAt ? String(r.updatedAt) : '', r.gjeninnmeldt ? ymd(r.gjeninnmeldt) : '',
    String(r.kilde || '')];
}

function dashSkrivDeparted_(rader) {
  const sh = sheet(SHEET_NAMES.dashDeparted);
  // Eldre ark mangler nyere kolonner i overskriften — skriv den på nytt.
  sh.getRange(1, 1, 1, DASH_DEPARTED_COLS.length).setValues([DASH_DEPARTED_COLS]);
  dashClear(SHEET_NAMES.dashDeparted, DASH_DEPARTED_COLS);
  if (rader.length) sh.getRange(2, 1, rader.length, DASH_DEPARTED_COLS.length).setValues(rader);
}

// Import av Spond-eksporten «tidligere medlemmer» (styre). Klienten har slått
// sammen radene til én pr. person: første innmelding, siste deaktivering
// (tom hvis Spond ikke har dato). Spond-radene erstatter tidligere
// Spond-import; sporede rader beholdes bare for personer som ikke er i fila
// (fila er fasit der den finnes). Nåværende medlemmer tas med, så vi vet når
// de meldte seg inn første gang — men de holdes utenfor churn i statistikken.
function dashImportUtmeldinger(personer) {
  if (!Array.isArray(personer) || !personer.length) throw new Error('Fila inneholder ingen personer.');
  const now = new Date().toISOString();
  const iFila = {};
  const nye = [];
  personer.forEach(p => {
    const id = String((p && p.id) || '');
    if (!id || iFila[id]) return;
    iFila[id] = true;
    const d = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
    nye.push([id, String(p.navn || '').slice(0, 120), String(p.kategori || ''), d(p.innmeldingsdato),
      d(p.sluttet), now, '', 'spond']);
  });
  const sporet = dashRows(SHEET_NAMES.dashDeparted, DASH_DEPARTED_COLS)
    .filter(r => r.id && String(r.kilde || '') !== 'spond' && !iFila[String(r.id)])
    .map(dashDepartedRad_);
  dashSkrivDeparted_(nye.concat(sporet));
  dashSetMeta({ utmeldingerImportedAt: now, utmeldingerCount: nye.length });
  return { personer: nye.length, sporetBeholdt: sporet.length };
}

// Avgang pr. år, samlet fra dash_departed. Frontend legger dette oppå det
// historiske grunnlaget i kpis.json, som stopper der den fila ble laget.
// Churn teller PERSONER som har sluttet og ikke er medlem i dag:
//   · den som står i registeret nå, holdes utenfor (naavaerende) — uansett
//     hvor mange ganger Spond har dem som deaktivert
//   · rader med gjeninnmeldt holdes utenfor av samme grunn
//   · flere rader for samme person (sporet + Spond) telles én gang
// Radene sendes likevel med (flagget), fordi innmeldingsdatoen deres sier
// når nåværende medlemmer meldte seg inn FØRSTE gang — ellers telles de
// som «nye» hver gang Spond gir dem nytt medlemskap.
function dashDepartedStats() {
  const rows = dashRows(SHEET_NAMES.dashDeparted, DASH_DEPARTED_COLS).filter(r => r.id);
  const iRegisteret = {};
  dashRows(SHEET_NAMES.dashMembers, DASH_MEMBER_COLS).forEach(r => { if (r.id) iRegisteret[String(r.id)] = true; });
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  // Siste avgang pr. person som teller (ikke nåværende, ikke gjeninnmeldt),
  // med kategorien de hadde da. Et avsluttet introkurs der deltakeren ikke
  // ble medlem, er ikke en avgang fra klubben — det telles for seg
  // (introPerYear), så frafallet ikke blåses opp hver gang et kull er ferdig.
  const teller = {}, katVed = {};
  rows.forEach(r => {
    const id = String(r.id);
    if (iRegisteret[id] || r.gjeninnmeldt) return;
    const d = r.sluttet ? ymd(r.sluttet) : '';
    const f = teller[id];
    if (f === undefined || (ISO.test(d) && (!ISO.test(f) || d > f))) { teller[id] = d; katVed[id] = String(r.kategori || ''); }
  });
  const perYear = {}, introPerYear = {};
  let fra = '', total = 0, introTotal = 0;
  Object.keys(teller).forEach(id => {
    const d = teller[id];
    const intro = katVed[id] === 'Introkurs';
    if (intro) introTotal++; else total++;
    if (!ISO.test(d)) return;           // Spond uten dato: teller i total, ikke pr. år
    const y = d.slice(0, 4);
    if (intro) introPerYear[y] = (introPerYear[y] || 0) + 1;
    else perYear[y] = (perYear[y] || 0) + 1;
    if (!fra || d < fra) fra = d;
  });
  let naavaerende = 0;
  let spond = false;
  // Radene sendes med, ikke bare summene: rapporten skal kunne liste HVEM som
  // sluttet i en valgt periode. Barn sendes som «Fornavn E.», som i
  // dashMaskMember_.
  const liste = rows.map(r => {
    const id = String(r.id);
    const kat = String(r.kategori || '');
    const barn = kat === 'Junior' || kat === 'Knøtte';
    const d = r.sluttet ? ymd(r.sluttet) : '';
    const ute = !!(iRegisteret[id] || r.gjeninnmeldt);
    if (ute) naavaerende++;
    if (String(r.kilde || '') === 'spond') spond = true;
    return {
      id: id, navn: barn ? dashKortNavn_('', '', r.navn) : String(r.navn || ''), kategori: kat,
      innmeldingsdato: r.innmeldingsdato ? ymd(r.innmeldingsdato) : '', sluttet: ISO.test(d) ? d : '',
      gjeninnmeldt: r.gjeninnmeldt ? ymd(r.gjeninnmeldt) : '', naavaerende: ute,
    };
  });
  liste.sort(function (a, b) { return String(b.sluttet).localeCompare(String(a.sluttet)); });
  return { perYear: perYear, total: total, introPerYear: introPerYear, introTotal: introTotal,
    holdtUtenfor: naavaerende, fra: fra, spond: spond, rows: liste.slice(0, 3000) };
}

// Legg til graderingshendelser (klienten har resolvert belte/striper pr. medlem).
function dashGrade(events) {
  if (!Array.isArray(events)) throw new Error('events må være array');
  const gsh = sheet(SHEET_NAMES.dashGrading);
  const grouped = dashReadGradingGrouped();
  const now = new Date().toISOString();
  const append = [];
  const updates = {};
  const pendingCount = {}; // nye events pr. medlem i denne batchen — O(1)-oppslag
  events.forEach(ev => {
    const id = String(ev.memberId || '');
    if (!id) return;
    const existing = grouped[id] || [];
    const pendingForId = pendingCount[id] || 0;
    pendingCount[id] = pendingForId + 1;
    const seq = existing.reduce((mx, e) => Math.max(mx, Number(e.seq || 0)), 0) + 1 + pendingForId;
    append.push([id, 'g' + Math.random().toString(36).slice(2, 9), ymd(ev.date) || ymd(now),
      String(ev.kind || ''), String(ev.belt || 'Hvit'), Number(ev.stripes || 0),
      ev.by == null ? '' : String(ev.by), String(ev.note || ''), seq, now]);
    updates[id] = { belt: String(ev.belt || 'Hvit'), stripes: Number(ev.stripes || 0), since: ymd(ev.date) || ymd(now) };
  });
  if (append.length) gsh.getRange(gsh.getLastRow() + 1, 1, append.length, DASH_GRADING_COLS.length).setValues(append);
  Object.keys(updates).forEach(id => dashUpdateCurrent(id, updates[id]));
  return { applied: append.length };
}

// Fjern siste (ikke-innmelding) hendelse for et medlem, rekalkuler gjeldende.
function dashUndoLast(memberId) {
  const id = String(memberId || '');
  if (!id) throw new Error('memberId mangler');
  const gsh = sheet(SHEET_NAMES.dashGrading);
  const last = gsh.getLastRow();
  if (last < 2) return { undone: false };
  const rows = gsh.getRange(2, 1, last - 1, DASH_GRADING_COLS.length).getValues();
  let targetRow = -1;
  let targetSeq = -1;
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === id && String(rows[i][3]) !== 'innmelding') {
      const seq = Number(rows[i][8] || 0);
      if (seq >= targetSeq) { targetSeq = seq; targetRow = i + 2; }
    }
  }
  if (targetRow === -1) return { undone: false };
  gsh.deleteRow(targetRow);
  const grouped = dashReadGradingGrouped();
  const hist = (grouped[id] || []).slice().sort((a, b) =>
    String(a.date) === String(b.date) ? Number(a.seq || 0) - Number(b.seq || 0) : String(a.date).localeCompare(String(b.date)));
  const cur = hist.length ? hist[hist.length - 1] : { belt: 'Hvit', stripes: 0, date: '' };
  dashUpdateCurrent(id, { belt: String(cur.belt || 'Hvit'), stripes: Number(cur.stripes || 0), since: cur.date ? ymd(cur.date) : '' });
  return { undone: true };
}

// ─── Vipps-utsalg (merch) ──────────────────────────────────────────
// Månedstall pr. strøm + produkttopp. Importen leverer alltid HELE perioden
// (oppgjørsrapport/salgsrapport eksporteres fra 01.01.2023 → i dag), så hvert
// datasett overskrives i sin helhet — idempotent re-import.
function dashVippsList() {
  const months = dashRows(SHEET_NAMES.dashVipps, DASH_VIPPS_COLS).map(r => ({
    month: ymKey(r.month), stream: String(r.stream || 'butikk'),
    brutto: Number(r.brutto || 0), gebyr: Number(r.gebyr || 0),
    netto: Number(r.netto || 0), antall: Number(r.antall || 0),
  })).filter(r => r.month);
  const products = dashRows(SHEET_NAMES.dashVippsProd, DASH_VIPPS_PROD_COLS).map(r => ({
    navn: String(r.navn || ''), antall: Number(r.antall || 0), belop: Number(r.belop || 0),
  })).filter(p => p.navn);
  return { months: months, products: products };
}

function dashVippsImport(body) {
  if (!body || typeof body !== 'object') throw new Error('payload mangler');
  const now = new Date().toISOString();
  let months = 0, products = 0;
  if (Array.isArray(body.months) && body.months.length) {
    dashClear(SHEET_NAMES.dashVipps, DASH_VIPPS_COLS);
    const sh = sheet(SHEET_NAMES.dashVipps);
    const rows = body.months.map(m => [ymKey(m.month), String(m.stream || 'butikk'),
      Number(m.brutto || 0), Number(m.gebyr || 0), Number(m.netto || 0), Number(m.antall || 0), now])
      .filter(r => r[0]);
    if (rows.length) {
      // Tving måned-kolonna til tekst FØR skriving, ellers omkoder Sheets «2026-01» til dato.
      sh.getRange(2, 1, rows.length, 1).setNumberFormat('@');
      sh.getRange(2, 1, rows.length, DASH_VIPPS_COLS.length).setValues(rows);
    }
    months = rows.length;
  }
  if (Array.isArray(body.products) && body.products.length) {
    dashClear(SHEET_NAMES.dashVippsProd, DASH_VIPPS_PROD_COLS);
    const sh2 = sheet(SHEET_NAMES.dashVippsProd);
    const prows = body.products.map(p => [String(p.navn || ''), Number(p.antall || 0), Number(p.belop || 0), now])
      .filter(r => r[0]);
    if (prows.length) sh2.getRange(2, 1, prows.length, DASH_VIPPS_PROD_COLS.length).setValues(prows);
    products = prows.length;
  }
  dashSetMeta({ vippsImportedAt: now });
  return { months: months, products: products };
}

// Slå sammen importerte måneder med eksisterende (idempotent re-import).
function dashImportOkonomi(months) {
  if (!months || typeof months !== 'object') throw new Error('months mangler');
  const sh = sheet(SHEET_NAMES.dashOkonomi);
  const now = new Date().toISOString();
  const merged = dashReadOkonomi();
  Object.keys(months).forEach(k => { merged[k] = months[k]; });
  dashClear(SHEET_NAMES.dashOkonomi, DASH_OKONOMI_COLS);
  const keys = Object.keys(merged).sort();
  const rows = keys.map(k => {
    const m = merged[k];
    return [k, Number(m.netto || 0), Number(m.brutto || 0), Number(m.avgifter || 0),
      Number(m.antall || 0), JSON.stringify(m.byKategori || {}), now];
  });
  if (rows.length) {
    // Tving måned-kolonna til tekst FØR skriving, ellers omkoder Sheets
    // "2021-09" til en dato.
    sh.getRange(2, 1, rows.length, 1).setNumberFormat('@');
    sh.getRange(2, 1, rows.length, DASH_OKONOMI_COLS.length).setValues(rows);
  }
  dashSetMeta({ okonomiImportedAt: now, okonomiMonths: keys.length, okonomiLatest: keys.length ? keys[keys.length - 1] : '' });
  return { months: keys.length, added: Object.keys(months).length };
}

// Kjør én gang fra editoren for å opprette dashboard-arkene.
// ─── Dashboard: innstillinger (dash_settings) ───────────────────────
// Driftstersklene for «I dag»-listene lå i Tweaks-panelet, altså i hver
// enkelt nettleser: to trenere så to forskjellige lister. Her ligger de i
// Sheets. Standardverdiene under speiles i DASH_SETTING_DEFAULTS i
// dashboard/api.js, som er det frontend faller tilbake på når Sheets ikke
// svarer — endrer du dem her, endre dem der også.
// Graderingsklar: egne terskler for stripe og belte, voksne og barn
// (speiles av GRAD_TERSKEL_STANDARD i dashboard-shared.jsx).
const DASH_SETTING_DEFAULTS = {
  stilleUker: 3, introUker: 2, fallendeMinPrev4: 3,
  stripeVoksenOppmote: 30, stripeVoksenMnd: 3, belteVoksenOppmote: 100, belteVoksenMnd: 12,
  stripeBarnOppmote: 20, stripeBarnMnd: 3, belteBarnOppmote: 60, belteBarnMnd: 12,
};
// Før stripe/belte ble skilt fantes én felles terskel. Er den lagret og de
// nye ikke, brukes den som startverdi for belte (voksne) — så det man har
// stilt inn, ikke forsvinner ved oppgraderingen.
const DASH_SETTING_ARV = { gradMinOppmote: 'belteVoksenOppmote', gradMinMnd: 'belteVoksenMnd' };
// Grenser. En terskel på 0 eller 9999 gir lister som ikke er til å jobbe i,
// og en tastefeil i et tallfelt skal ikke kunne tømme «I dag».
const DASH_SETTING_LIMITS = {
  stilleUker: [1, 26], introUker: [1, 26], fallendeMinPrev4: [1, 40],
  stripeVoksenOppmote: [1, 500], stripeVoksenMnd: [1, 60], belteVoksenOppmote: [1, 500], belteVoksenMnd: [1, 60],
  stripeBarnOppmote: [1, 500], stripeBarnMnd: [1, 60], belteBarnOppmote: [1, 500], belteBarnMnd: [1, 60],
};

function dashClampSetting_(key, n) {
  const lim = DASH_SETTING_LIMITS[key];
  if (!lim) return Math.round(n);
  return Math.min(lim[1], Math.max(lim[0], Math.round(n)));
}

function dashSettingsGet() {
  const values = {};
  Object.keys(DASH_SETTING_DEFAULTS).forEach(k => { values[k] = DASH_SETTING_DEFAULTS[k]; });
  const meta = {};
  const rader = dashRows(SHEET_NAMES.dashSettings, DASH_SETTINGS_COLS);
  const finnes = {};
  rader.forEach(r => { finnes[String(r.key || '')] = true; });
  // Gamle nøkler → nye, bare når den nye ikke er lagret ennå.
  rader.forEach(r => {
    const ny = DASH_SETTING_ARV[String(r.key || '')];
    const n = Number(r.value);
    if (ny && !finnes[ny] && r.value !== '' && !isNaN(n)) values[ny] = dashClampSetting_(ny, n);
  });
  rader.forEach(r => {
    const k = String(r.key || '');
    if (!Object.prototype.hasOwnProperty.call(DASH_SETTING_DEFAULTS, k)) return; // ukjente nøkler ignoreres
    const n = Number(r.value);
    if (r.value !== '' && !isNaN(n)) values[k] = dashClampSetting_(k, n);
    meta[k] = { oppdatert: safeIso(r.oppdatert), av: String(r.av || '') };
  });
  return { values: values, meta: meta };
}

// Skriver bare nøkler som finnes i DASH_SETTING_DEFAULTS.
// Bare styret slipper gjennom (functions/api.js, STYRE_HANDLINGER). «av» er
// e-posten proxyen leste fra Cloudflare Access — ikke noe klienten oppgir.
function dashSettingsSet(values, av) {
  if (!values || typeof values !== 'object') throw new Error('values må være objekt');
  const cur = dashSettingsGet();
  const naa = new Date().toISOString();
  Object.keys(values).forEach(k => {
    if (!Object.prototype.hasOwnProperty.call(DASH_SETTING_DEFAULTS, k)) return;
    const n = Number(values[k]);
    if (values[k] === '' || isNaN(n)) return;
    cur.values[k] = dashClampSetting_(k, n);
    cur.meta[k] = { oppdatert: naa, av: String(av || '') };
  });
  const sh = sheet(SHEET_NAMES.dashSettings);
  dashClear(SHEET_NAMES.dashSettings, DASH_SETTINGS_COLS);
  const keys = Object.keys(DASH_SETTING_DEFAULTS);
  sh.getRange(2, 1, keys.length, DASH_SETTINGS_COLS.length).setValues(keys.map(k => [
    k, cur.values[k],
    (cur.meta[k] && cur.meta[k].oppdatert) || '',
    (cur.meta[k] && cur.meta[k].av) || '',
  ]));
  return dashSettingsGet();
}

// ─── Dashboard: ukentlige snapshots (dash_snapshots) ────────────────
// Registeret overskrives ved hver import og «I dag»-listene regnes på nytt
// hver gang siden lastes. Uten dette arket finnes det ingen historikk over
// hvordan klubben så ut forrige måned. Én rad pr. ISO-uke, bare aggregater:
// ingen navn, ingen id-er — og ingen økonomi (den har egen skjermet rute).

// ISO-ukenøkkel, 'YYYY-Www'.
function dashIsoWeek_(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const aar = t.getUTCFullYear();
  const nyttaar = new Date(Date.UTC(aar, 0, 1));
  return aar + '-W' + pad2(Math.ceil(((t - nyttaar) / 86400000 + 1) / 7));
}

// «Borte»-grensen i «I dag» — speiler TD_BORTE_UKER i today-app.jsx.
const DASH_BORTE_UKER = 8;

// Referansedato for «uten oppmøte»: siste dato det er registrert oppmøte for,
// men aldri senere enn i dag. Speiler oppmoteRef() i dashboard-shared.jsx.
function dashOppmoteRef_(live, naa) {
  const t = naa || new Date();
  const idag = t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate());
  const til = String((live && live.attTil) || '');
  return (/^\d{4}-\d{2}-\d{2}$/.test(til) && til < idag) ? til : idag;
}
// Mandagen i siste HELE uke med oppmøtedata: uka før inneværende, eller uka
// oppmøtet sist ble registrert i hvis den er eldre. Inneværende uke er aldri
// med — den er halvferdig, og ville fått «siste 4 uker» til å se ut som et
// fall hver gang. Speiler sisteHeleUke() i dashboard-shared.jsx.
function dashSisteHeleUke_(live, naa) {
  const t = naa || new Date();
  const man = dashMonday(t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate()));
  if (!man) return '';
  const d = new Date(man + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 7);
  const forrige = d.toISOString().slice(0, 10);
  const til = String((live && live.attTil) || '');
  const dataUke = /^\d{4}-\d{2}-\d{2}$/.test(til) ? dashMonday(til) : '';
  return (dataUke && dataUke < forrige) ? dataUke : forrige;
}
// De n siste mandagene til og med en gitt mandag, eldst først.
function dashMondaysTil_(n, sisteMandag) {
  const out = [];
  if (!sisteMandag) return out;
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(sisteMandag + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - 7 * i);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

// Graderingsklar — speiler graderingsKlar() i dashboard-shared.jsx.
// Belte (fra siste beltegradering) går foran stripe (fra siste gradering).
// Striper bare på hvitt belte og juniorbelter (klubbregel). Barn =
// juniorbelte, eller hvitt belte og mindreårig.
const DASH_JUNIOR_BELTER = ['Grå/Hvit', 'Grå', 'Grå/Sort', 'Gul/Hvit', 'Gul', 'Gul/Sort',
  'Oransje/Hvit', 'Oransje', 'Oransje/Sort', 'Grønn/Hvit', 'Grønn', 'Grønn/Sort'];
const DASH_MAKS_STRIPER = 4;
function dashGraderingsKlar_(m, mnd, cfg, dagerSiden) {
  const g = m.grading && m.grading.current;
  if (!g || g.belt === 'Sort') return null;
  const belt = g.belt || 'Hvit';
  const junior = DASH_JUNIOR_BELTER.indexOf(belt) >= 0;
  const barn = junior || (belt === 'Hvit' && dashIsMinor_(m));
  const hvem = barn ? 'Barn' : 'Voksen';
  const hist = (m.grading && m.grading.history) || [];
  let beltDato = '';
  hist.forEach(e => { if (e.kind === 'belte' && /^\d{4}-\d{2}-\d{2}$/.test(e.date || '') && e.date > beltDato) beltDato = e.date; });
  if (!beltDato && belt === 'Hvit') {
    const innm = hist.filter(e => e.kind === 'innmelding')[0];
    beltDato = (innm && innm.date) || m.innmeldingsdato || '';
  }
  if (!beltDato) beltDato = g.since || '';
  const sjekk = (type, fra) => {
    const d = dagerSiden(fra);
    if (d == null || d < cfg[type + hvem + 'Mnd'] * 30) return null;
    return dashOkterSiden_(mnd, fra) >= cfg[type + hvem + 'Oppmote'] ? type : null;
  };
  const b = sjekk('belte', beltDato);
  if (b) return b;
  if (!(belt === 'Hvit' || junior) || Number(g.stripes || 0) >= DASH_MAKS_STRIPER) return null;
  return sjekk('stripe', g.since);
}

// Økter siden en dato, talt i hele kalendermåneder fra og med datoens måned.
// Speiler okterSidenGradering() i dashboard-shared.jsx.
function dashOkterSiden_(mnd, fraIso) {
  if (!mnd) return 0;
  const fraYm = /^\d{4}-\d{2}-\d{2}$/.test(String(fraIso || '')) ? String(fraIso).slice(0, 7) : '';
  let n = 0;
  Object.keys(mnd).forEach(ym => { if (!fraYm || ym >= fraYm) n += mnd[ym]; });
  return n;
}

// Fire uker som slutter endOffset uker før slutten av serien — speiler sum4().
function dashSum4_(arr, endOffset) {
  return arr.slice(arr.length - endOffset - 4, arr.length - endOffset)
    .reduce((s, v) => s + v, 0);
}
// Speiler isInactiveTypeImp() og deriveKategoriImp() i xlsx-import.jsx.
// «Ikke aktiv» er en parkert medlemskapstype i Spond: personen ligger i
// eksporten, men trener ikke og skal ikke telle som aktivt medlem.
function dashInactiveType_(t) { return /ikke\s*aktiv/i.test(String(t || '')); }
function dashKategoriFraType_(t) {
  const s = String(t || '').toLowerCase();
  if (s.indexOf('intro') !== -1) return 'Introkurs';
  if (s.indexOf('kn') !== -1) return 'Knøtte';
  if (s.indexOf('junior') !== -1) return 'Junior';
  if (s.indexOf('student') !== -1) return 'Student';
  if (s.indexOf('voksen') !== -1) return 'Voksen';
  if (s.indexOf('familie') !== -1) return 'Familie';
  return 'Annet';
}

// Regner ut ukas snapshot. Definisjonene MÅ være de samme som frontend
// bruker, ellers forteller historikken noe annet enn skjermen:
//   aktive / per_kategori / per_belte / intro_aktive → mergeLiveKpis()
//     i daylight-app.jsx (parkerte medlemskap filtreres bort)
//   stille / graderingsklare / fallende → Today() i today-app.jsx (regnes
//     på HELE registeret, ikke bare de aktive — akkurat som i frontend):
//     · stille: uten introkurs, mellom stilleUker og DASH_BORTE_UKER
//       (de som er borte lenger er en egen liste i «I dag», ikke «stille»)
//     · graderingsklare: økter SIDEN SIST GRADERING (okterSidenGradering()
//       i dashboard-shared.jsx, månedsbøtter), ikke alle oppmøter noensinne
//     · fallende: uten introkurs, og uten dem som står i stille ELLER borte
//   fallende → memberTrendRows() i dashboard-shared.jsx
//   «uten oppmøte» måles mot siste dato med registrert oppmøte
//     (dashOppmoteRef_ ↔ oppmoteRef), og ukeseriene slutter på siste hele
//     uke med data (dashSisteHeleUke_ ↔ sisteHeleUke) — begge som i frontend.
// Samme speiling som for gruppene (dashNormGroup_): endrer du én side,
// endre den andre.
function dashSnapshotCompute_(naa) {
  const nu = naa || new Date();
  const cfg = dashSettingsGet().values;
  const members = dashReadMembers();
  const live = dashLiveOppmote();
  const na = nu.getTime();
  const dagerSiden = v => {
    if (!v) return null;
    const t = new Date(v).getTime();
    return isNaN(t) ? null : Math.floor((na - t) / 86400000);
  };
  // «Uten oppmøte» måles mot siste dato med registrert oppmøte, ikke mot i
  // dag — ellers blir alle stille så snart oppmøte-importen er noen uker gammel.
  const refT = new Date(dashOppmoteRef_(live, nu)).getTime();
  const dagerUten = v => {
    if (!v) return null;
    const t = new Date(v).getTime();
    return isNaN(t) ? null : Math.max(0, Math.floor((refT - t) / 86400000));
  };

  const aktive = members.filter(m => !dashInactiveType_(m.medlemstype));
  const perKategori = {}, perBelte = {};
  let introAktive = 0;
  aktive.forEach(m => {
    const kat = m.medlemstype ? dashKategoriFraType_(m.medlemstype) : (m.kategori || 'Annet');
    perKategori[kat] = (perKategori[kat] || 0) + 1;
    if (kat === 'Introkurs') introAktive++;
    const belt = (m.grading && m.grading.current && m.grading.current.belt) || 'Hvit';
    perBelte[belt] = (perBelte[belt] || 0) + 1;
  });

  const utenIntro = members.filter(m => m.kategori !== 'Introkurs');
  const sistSett = m => dagerUten(m.oppmote && m.oppmote.sisteOppmote);
  const stille = utenIntro.filter(m => {
    const d = sistSett(m);
    return d != null && d >= cfg.stilleUker * 7 && d < DASH_BORTE_UKER * 7;
  });
  const borte = utenIntro.filter(m => {
    const d = sistSett(m);
    return d != null && d >= DASH_BORTE_UKER * 7;
  });
  const mm = live.memberMonthly || {};
  const graderingsklare = members.filter(m => dashGraderingsKlar_(m, mm[m.id], cfg, dagerSiden));

  // Hele uker: serien slutter på siste hele uke med oppmøtedata.
  const uker = dashMondaysTil_(26, dashSisteHeleUke_(live, nu));
  const mw = live.memberWeekly || {};
  const utelatt = {};
  stille.concat(borte).forEach(m => { utelatt[m.id] = true; });
  const iLista = {}; utenIntro.forEach(m => { iLista[m.id] = true; });
  let fallende = 0;
  Object.keys(mw).forEach(id => {
    if (!iLista[id] || utelatt[id]) return;
    const serie = uker.map(w => mw[id][w] || 0);
    const last4 = dashSum4_(serie, 0), prev4 = dashSum4_(serie, 4);
    if (last4 < prev4 && prev4 >= cfg.fallendeMinPrev4) fallende++;
  });

  const fire = uker.slice(uker.length - 4);
  const sumUker = obj => fire.reduce((s, w) => s + Number((obj && obj[w]) || 0), 0);

  return {
    uke: dashIsoWeek_(nu),
    tatt: new Date().toISOString(),
    aktive: aktive.length,
    per_kategori: JSON.stringify(perKategori),
    per_belte: JSON.stringify(perBelte),
    intro_aktive: introAktive,
    checkins_4u: sumUker(live.weekly),
    okter_4u: sumUker(live.sessionWeekly),
    stille: stille.length,
    graderingsklare: graderingsklare.length,
    fallende: fallende,
  };
}

// Idempotent: kjører du to ganger samme uke, overskrives raden.
function dashTakeSnapshot_() {
  const rad = dashSnapshotCompute_(new Date());
  const sh = sheet(SHEET_NAMES.dashSnapshots);
  const rows = dashRows(SHEET_NAMES.dashSnapshots, DASH_SNAPSHOT_COLS);
  let idx = -1;
  rows.forEach((r, i) => { if (String(r.uke) === rad.uke) idx = i + 2; });
  if (idx > 0) writeRow(sh, idx, DASH_SNAPSHOT_COLS, rad);
  else appendRow(SHEET_NAMES.dashSnapshots, DASH_SNAPSHOT_COLS, rad);
  return rad;
}

function dashSnapshotsList() {
  const p = s => { try { return s ? JSON.parse(s) : {}; } catch (e) { return {}; } };
  return dashRows(SHEET_NAMES.dashSnapshots, DASH_SNAPSHOT_COLS)
    .filter(r => r.uke !== '' && r.uke != null)
    .map(r => ({
      uke: String(r.uke), tatt: safeIso(r.tatt),
      aktive: Number(r.aktive || 0),
      perKategori: p(r.per_kategori), perBelte: p(r.per_belte),
      introAktive: Number(r.intro_aktive || 0),
      checkins4u: Number(r.checkins_4u || 0), okter4u: Number(r.okter_4u || 0),
      stille: Number(r.stille || 0), graderingsklare: Number(r.graderingsklare || 0),
      fallende: Number(r.fallende || 0),
    }))
    .sort((a, b) => a.uke.localeCompare(b.uke));
}

// Manuell kjøring fra dashboardet (knapp i Innstillinger, styre).
function dashSnapshotNow() { return dashTakeSnapshot_(); }

// Trigger-håndtak. Ikke gi denne understrek-suffiks — Apps Script kaller
// trigger-funksjoner ved navn.
// Tar samme lås som skrivekallene i handle(), så en import som pågår
// mandag kl. 06 ikke kolliderer med snapshotet.
function dashSnapshotWeekly() {
  const laas = LockService.getScriptLock();
  laas.waitLock(60000);
  try { return dashTakeSnapshot_(); } finally { dashCacheNullstill_(); laas.releaseLock(); }
}

// Kjør manuelt én gang fra editoren. Fjerner en eventuell eksisterende
// trigger for samme funksjon først, så gjentatte kjøringer ikke stabler opp
// flere triggere som alle skriver samme rad.
function _setupSnapshotTrigger() {
  let fjernet = 0;
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'dashSnapshotWeekly') { ScriptApp.deleteTrigger(t); fjernet++; }
  });
  ScriptApp.newTrigger('dashSnapshotWeekly').timeBased()
    .onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(6).create();
  Logger.log('Snapshot-trigger satt: dashSnapshotWeekly, mandag kl. 06. Fjernet ' + fjernet + ' gammel(e).');
}

// ─── Dashboard: hendelser (dash_events) ─────────────────────────────
// Kontekst til grafene. Et fall i oppmøte i uke 8 er noe helt annet når det
// står «vinterferie» der — markørene på Klubbens puls kommer herfra.
const DASH_EVENT_TYPES = ['gradering', 'arrangement', 'ferie', 'introkurs', 'annet'];

function dashNyId_(prefix) {
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function dashEventsList() {
  return dashRows(SHEET_NAMES.dashEvents, DASH_EVENT_COLS)
    .filter(r => r.id !== '' && r.id != null)
    .map(r => ({
      id: String(r.id), dato: ymd(r.dato), type: String(r.type || 'annet'),
      tittel: String(r.tittel || ''), notat: String(r.notat || ''),
    }))
    .sort((a, b) => String(a.dato).localeCompare(String(b.dato)));
}

function dashEventAdd(ev) {
  if (!ev || !ev.dato) throw new Error('dato mangler');
  const dato = ymd(ev.dato);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dato)) throw new Error('ugyldig dato: ' + ev.dato);
  const rad = {
    id: dashNyId_('ev'),
    dato: dato,
    type: DASH_EVENT_TYPES.indexOf(String(ev.type || '')) !== -1 ? String(ev.type) : 'annet',
    tittel: String(ev.tittel || '').slice(0, 120),
    notat: String(ev.notat || '').slice(0, 500),
  };
  appendRow(SHEET_NAMES.dashEvents, DASH_EVENT_COLS, rad);
  return rad;
}

function dashEventDelete(id) { return deleteRow(SHEET_NAMES.dashEvents, id); }

// ─── Historiske nøkkeltall (tidligere kpis.json) ──────────────────
// null = ikke flyttet ennå; dashboardet faller da tilbake på fila.
function dashHistorikkHent() {
  const rader = dashRows(SHEET_NAMES.dashHistorikk, DASH_HISTORIKK_COLS)
    .filter(r => r.json !== '' && r.json != null)
    .sort((a, b) => Number(a.del) - Number(b.del));
  if (!rader.length) return null;
  // Hver del starter med «J» (se lagre) — fjernes før delene settes sammen.
  const tekst = rader.map(r => String(r.json).replace(/^J/, '')).join('');
  return { data: JSON.parse(tekst), oppdatert: String(rader[0].oppdatert || '') };
}
// Erstatter hele historikken. Styre-only (proxyen). Sjekker at det faktisk
// er nøkkeltall-fila, så et feil objekt ikke kan tømme grunnlaget.
const DASH_HISTORIKK_DEL = 45000;
function dashHistorikkLagre(historikk) {
  if (!historikk || typeof historikk !== 'object' || !historikk.totals || !historikk.signupsPerYear)
    throw new Error('ugyldig historikk — mangler totals/signupsPerYear');
  const tekst = JSON.stringify(historikk);
  const naa = new Date().toISOString();
  const deler = [];
  // «J» foran hver del: en del som tilfeldigvis starter med = + - ville
  // ellers blitt tolket som formel. Kolonnen settes også til ren tekst.
  for (let i = 0; i < tekst.length; i += DASH_HISTORIKK_DEL) deler.push([deler.length + 1, 'J' + tekst.slice(i, i + DASH_HISTORIKK_DEL), naa]);
  dashClear(SHEET_NAMES.dashHistorikk, DASH_HISTORIKK_COLS);
  const sh = sheet(SHEET_NAMES.dashHistorikk);
  sh.getRange(2, 2, deler.length, 1).setNumberFormat('@');
  sh.getRange(2, 1, deler.length, DASH_HISTORIKK_COLS.length).setValues(deler);
  return { tegn: tekst.length, deler: deler.length, oppdatert: naa };
}

// ─── Trenere (felles liste) ───────────────────────────────────────
// Legger til eller oppdaterer trenere i trainers-arket. Treff på id eller
// navn (uten hensyn til store/små bokstaver); eksisterende id beholdes.
// memberId kobler treneren til et medlem i registeret; sendes det ikke med,
// står koblingen som den var. Returnerer hele lista.
function dashTrainerSave(trenere) {
  if (!Array.isArray(trenere) || !trenere.length) throw new Error('trenere mangler');
  const sh = sheet(SHEET_NAMES.trainers);
  // Eldre ark mangler graderer/memberId — legg til overskriftene.
  sh.getRange(1, 1, 1, TRAINER_COLS.length).setValues([TRAINER_COLS]);
  const sist = sh.getLastRow();
  const rader = sist >= 2 ? sh.getRange(2, 1, sist - 1, TRAINER_COLS.length).getValues() : [];
  const norm = v => String(v == null ? '' : v).trim().toLowerCase();
  trenere.forEach(t => {
    const navn = String((t && t.name) || '').trim().slice(0, 80);
    if (!navn) throw new Error('navn mangler');
    const id = norm(t.id) || dashSlug(navn);
    const i = rader.findIndex(r => norm(r[0]) === id || norm(r[1]) === norm(navn));
    const kobling = t.memberId === undefined ? (i >= 0 ? rader[i][4] : '') : String(t.memberId == null ? '' : t.memberId).trim().slice(0, 80);
    const rad = [i >= 0 && String(rader[i][0]).trim() ? rader[i][0] : id, navn, t.active !== false, t.graderer === true, kobling];
    if (i >= 0) rader[i] = rad; else rader.push(rad);
  });
  if (rader.length) sh.getRange(2, 1, rader.length, TRAINER_COLS.length).setValues(rader);
  return readSheet(SHEET_NAMES.trainers, TRAINER_COLS, parseTrainerRow);
}

// Fjerner én trener fra trainers-arket (treff på id eller navn). Gamle økter
// og graderinger røres ikke — der står navnet som tekst. Returnerer hele lista.
function dashTrainerDelete(trener) {
  const norm = v => String(v == null ? '' : v).trim().toLowerCase();
  const id = norm(trener && trener.id), navn = norm(trener && trener.name);
  if (!id && !navn) throw new Error('trener mangler');
  const sh = sheet(SHEET_NAMES.trainers);
  const sist = sh.getLastRow();
  const rader = sist >= 2 ? sh.getRange(2, 1, sist - 1, 2).getValues() : [];
  // Nedenfra og opp, så radnumrene over ikke forskyves mens vi sletter.
  let slettet = 0;
  for (let i = rader.length - 1; i >= 0; i--) {
    const rid = norm(rader[i][0]), rnavn = norm(rader[i][1]);
    if (!rid && !rnavn) continue;
    if ((id && rid === id) || (navn && rnavn === navn) || (id && !rid && rnavn === id)) { sh.deleteRow(i + 2); slettet++; }
  }
  if (!slettet) throw new Error('fant ikke treneren');
  return readSheet(SHEET_NAMES.trainers, TRAINER_COLS, parseTrainerRow);
}

// ─── Dashboard: oppfølging (dash_followup) ──────────────────────────
// «Kontaktet / utsett / notat» på radene i «I dag». Arket er en logg: hver
// handling er en ny rad, ingenting overskrives, så medlemsprofilen kan vise
// hele oppfølgingshistorikken. Hvilke rader som SKJULES regnes i frontend
// (today-app.jsx) — serveren tar bare vare på hendelsene.
// Personvern: her lagres memberId og et kort notat. Notatfeltet er merket
// «ikke helseopplysninger» i UI-et; arket ligger uansett bak Access.
const DASH_FU_LISTER = ['stille', 'intro', 'grad', 'fallende'];
const DASH_FU_STATUS = ['kontaktet', 'utsatt', 'notat'];

function dashFollowupList() {
  return dashRows(SHEET_NAMES.dashFollowup, DASH_FOLLOWUP_COLS)
    .filter(r => r.id !== '' && r.id != null && r.memberId)
    .map(r => ({
      id: String(r.id), memberId: String(r.memberId), liste: String(r.liste || ''),
      status: String(r.status || ''), dato: ymd(r.dato),
      utsattTil: r.utsattTil ? ymd(r.utsattTil) : '',
      notat: String(r.notat || ''), av: String(r.av || ''),
    }))
    .sort((a, b) => String(a.dato).localeCompare(String(b.dato)));
}

function dashFollowupAdd(rad) {
  if (!rad || !rad.memberId) throw new Error('memberId mangler');
  if (DASH_FU_LISTER.indexOf(String(rad.liste || '')) === -1) throw new Error('ukjent liste: ' + rad.liste);
  if (DASH_FU_STATUS.indexOf(String(rad.status || '')) === -1) throw new Error('ukjent status: ' + rad.status);
  const ny = {
    id: dashNyId_('fu'),
    memberId: String(rad.memberId),
    liste: String(rad.liste),
    status: String(rad.status),
    dato: rad.dato ? ymd(rad.dato) : ymd(new Date()),
    utsattTil: rad.utsattTil ? ymd(rad.utsattTil) : '',
    notat: String(rad.notat || '').slice(0, 500),
    av: String(rad.av || ''),
  };
  appendRow(SHEET_NAMES.dashFollowup, DASH_FOLLOWUP_COLS, ny);
  return ny;
}

// sheet() oppretter arket med header kun hvis det ikke finnes fra før, så
// denne kan kjøres om igjen uten å røre data som allerede ligger der.
function _setupDashSheets() {
  [SHEET_NAMES.dashMembers, SHEET_NAMES.dashGrading, SHEET_NAMES.dashOkonomi, SHEET_NAMES.dashMeta,
   SHEET_NAMES.dashVipps, SHEET_NAMES.dashVippsProd, SHEET_NAMES.dashDeparted,
   SHEET_NAMES.dashSettings, SHEET_NAMES.dashSnapshots, SHEET_NAMES.dashEvents,
   SHEET_NAMES.dashFollowup].forEach(n => sheet(n));
  Logger.log('Dashboard-ark klare: dash_members, dash_grading, dash_okonomi, dash_meta, '
    + 'dash_vipps, dash_vipps_produkter, dash_departed, dash_settings, dash_snapshots, '
    + 'dash_events, dash_followup.');
}

// ─── Helpers ───────────────────────────────────────────────────────

function sheet(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    const cols = name === SHEET_NAMES.sessions   ? SESSION_COLS
              : name === SHEET_NAMES.planned    ? PLANNED_COLS
              : name === SHEET_NAMES.trainers   ? TRAINER_COLS
              : name === SHEET_NAMES.members    ? MEMBER_COLS
              : name === SHEET_NAMES.attendance ? ATTENDANCE_COLS
              : name === SHEET_NAMES.bmEntries  ? BM_ENTRY_COLS
              : name === SHEET_NAMES.bmSettings ? BM_SETTINGS_COLS
              : name === SHEET_NAMES.bmWeekGoals ? BM_WEEKGOAL_COLS
              : name === SHEET_NAMES.dashMembers ? DASH_MEMBER_COLS
              : name === SHEET_NAMES.dashGrading ? DASH_GRADING_COLS
              : name === SHEET_NAMES.dashOkonomi ? DASH_OKONOMI_COLS
              : name === SHEET_NAMES.dashVipps   ? DASH_VIPPS_COLS
              : name === SHEET_NAMES.dashVippsProd ? DASH_VIPPS_PROD_COLS
              : name === SHEET_NAMES.dashMeta    ? DASH_META_COLS
              : name === SHEET_NAMES.dashDeparted ? DASH_DEPARTED_COLS
              : name === SHEET_NAMES.dashKategoriBytter ? DASH_KATEGORI_BYTTE_COLS
              : name === SHEET_NAMES.dashAttHistorikk ? DASH_ATT_HIST_COLS
              : name === SHEET_NAMES.dashHistorikk ? DASH_HISTORIKK_COLS
              : name === SHEET_NAMES.dashMembersForrige ? DASH_MEMBER_COLS
              : name === SHEET_NAMES.dashGradingForrige ? DASH_GRADING_COLS
              : name === SHEET_NAMES.dashDepartedForrige ? DASH_DEPARTED_COLS
              : name === SHEET_NAMES.dashKategoriBytterForrige ? DASH_KATEGORI_BYTTE_COLS
              : name === SHEET_NAMES.dashSettings ? DASH_SETTINGS_COLS
              : name === SHEET_NAMES.dashSnapshots ? DASH_SNAPSHOT_COLS
              : name === SHEET_NAMES.dashEvents ? DASH_EVENT_COLS
              : name === SHEET_NAMES.dashFollowup ? DASH_FOLLOWUP_COLS
              : [];
    if (cols.length) sh.appendRow(cols);
  }
  return sh;
}

function rowToObj(row, cols) {
  const o = {};
  cols.forEach((c, i) => { o[c] = row[i]; });
  return o;
}

function appendRow(name, cols, obj) {
  const sh = sheet(name);
  const row = cols.map(c => objField(obj, c));
  sh.appendRow(row);
}

function writeRow(sh, idx, cols, obj) {
  const row = cols.map(c => objField(obj, c));
  if (sh.getMaxColumns() < cols.length) sh.insertColumnsAfter(sh.getMaxColumns(), cols.length - sh.getMaxColumns());
  sh.getRange(idx, 1, 1, cols.length).setValues([row]);
}

function objField(obj, c) {
  const v = obj[c];
  if (c === 'tags' && Array.isArray(v)) return serializeTags(v);
  if (v == null) return '';
  return v;
}

function findRowIndex(sh, id) {
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return -1;
  const ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) return i + 2;
  }
  return -1;
}

function ymd(v) {
  if (!v) return '';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  // Aksepter Date-objekt eller hvilken som helst parsable streng
  // (f.eks. "Thu May 07 2026 00:00:00 GMT+0200" hvis cellen er lagret som tekst).
  const d = (v instanceof Date) ? v : new Date(v);
  if (!isNaN(d.getTime())) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  return String(v);
}

function hm(v) {
  if (!v) return '';
  if (typeof v === 'string' && /^\d{1,2}:\d{2}/.test(v)) {
    const parts = v.split(':');
    return pad2(parts[0]) + ':' + parts[1].slice(0, 2);
  }
  const d = (v instanceof Date) ? v : new Date(v);
  if (!isNaN(d.getTime())) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  return String(v);
}

function pad2(n) { return String(n).padStart(2, '0'); }

// Defensiv ISO-konvertering: returner null hvis verdien ikke kan parses
// som en gyldig dato. Brukes på createdAt/updatedAt der celle-formatet
// kan ha blitt forvirret av Sheets sin auto-deteksjon ved round-trip.
function safeIso(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString();
  var d = new Date(v);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

// Tags slik de står i arket, uten opprydding.
function parseTagsRaa_(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v;
  return String(v).split('|').map(s => s.trim()).filter(Boolean);
}
// Tags slik appene skal se dem: ryddet (dashRyddTags_).
function parseTags(v) { return dashRyddTags_(parseTagsRaa_(v)); }

function serializeTags(v) {
  if (!v) return '';
  return dashRyddTags_(parseTagsRaa_(v)).join('|');
}

// Apps Script ContentService kan ikke sette HTTP-status — klienten må sjekke payload.ok.
function json(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

// ─── Test (kjør manuelt fra editoren) ──────────────────────────────

function _testSetupSheets() {
  // Kjør én gang for å lage alle ark og skrive inn headers.
  Object.values(SHEET_NAMES).forEach(n => sheet(n));
  Logger.log('Alle ark opprettet med headers.');
}

function _testRoundtrip() {
  const created = createSession({
    date: '2026-05-06', time: '18:00', group: 'gi', trainer: 'ola',
    title: 'test fra Apps Script', content: 'integrasjonstest',
    tags: ['guard','drill','grunn'], attendance: 12,
  });
  Logger.log('Created: ' + JSON.stringify(created));
  const updated = updateSession(created.id, { content: 'oppdatert' });
  Logger.log('Updated: ' + JSON.stringify(updated));
  deleteRow(SHEET_NAMES.sessions, created.id);
  Logger.log('Deleted.');
}

// ─── Migrering til ny gruppemodell ─────────────────────────────────
// Kjøres MANUELT fra Apps Script-editoren én gang. Rekkefølge:
//   1. _migrateBackup()        — kopierer hele arbeidsboka som sikkerhet
//   2. _migrateToNewGroups()   — omklassifiserer gamle gruppenavn
// Begge er idempotente — å kjøre dem flere ganger gjør ingen skade.
// Migrasjons-reglene:
//   junior        → junior (uendret)
//   åpen matte    → åpen matte (uendret)
//   taktisk/damer → taktisk / damer (egne parti, uendret)
//   grunnleggende → gi (eller nogi hvis "nogi" i tittel) + tag "grunn"
//   erfaren       → gi (eller nogi hvis "nogi" i tittel) + tag "erfaren"
//   alle nivåer   → gi (eller nogi hvis "nogi" i tittel) + tag "mix"

function _migrateBackup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone() || 'Europe/Oslo';
  const ts = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd_HH-mm');
  const backupName = ss.getName() + ' — backup ' + ts;
  const copy = ss.copy(backupName);
  Logger.log('Backup opprettet: ' + backupName);
  Logger.log('URL: ' + copy.getUrl());
  return copy.getUrl();
}

function _migrateToNewGroups() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const now = new Date().toISOString();
  const isNoGi = (title) => {
    const t = String(title || '').toLowerCase();
    return t.indexOf('nogi') >= 0 || t.indexOf('no-gi') >= 0 || t.indexOf('no gi') >= 0;
  };

  // 1. sessions: gruppe + nivå-tag + updatedAt
  const sh = ss.getSheetByName(SHEET_NAMES.sessions);
  if (!sh) throw new Error('Fant ikke sessions-ark');
  const lastRow = sh.getLastRow();
  let migrated = 0, skipped = 0;
  const fordeling = { gi: 0, nogi: 0, junior: 0, 'åpen matte': 0, taktisk: 0, damer: 0 };

  if (lastRow >= 2) {
    const range = sh.getRange(2, 1, lastRow - 1, SESSION_COLS.length);
    const data = range.getValues();
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      const grp = String(row[3] || '').trim().toLowerCase();
      const title = row[5];
      const tagsStr = String(row[7] || '');
      const tags = tagsStr ? tagsStr.split('|').map(t => t.trim()).filter(Boolean) : [];

      let newGroup = null, newTag = null;
      if (grp === 'grunnleggende')     { newGroup = isNoGi(title) ? 'nogi' : 'gi'; newTag = 'grunn'; }
      else if (grp === 'erfaren')       { newGroup = isNoGi(title) ? 'nogi' : 'gi'; newTag = 'erfaren'; }
      else if (grp === 'alle nivåer' || grp === 'alle nivaer') {
        newGroup = isNoGi(title) ? 'nogi' : 'gi'; newTag = 'mix';
      }

      if (!newGroup) { skipped++; continue; }

      data[i][3] = newGroup;
      if (newTag && tags.indexOf(newTag) < 0) {
        tags.push(newTag);
        data[i][7] = tags.join('|');
      }
      data[i][10] = now;
      fordeling[newGroup] = (fordeling[newGroup] || 0) + 1;
      migrated++;
    }
    range.setValues(data);
  }
  Logger.log('Sessions migrert: ' + migrated + ' (hoppet over: ' + skipped + ')');
  Logger.log('Sessions-fordeling: ' + JSON.stringify(fordeling));

  // 2. planned: kun gruppe
  const psh = ss.getSheetByName(SHEET_NAMES.planned);
  let pMigrated = 0;
  if (psh) {
    const pLast = psh.getLastRow();
    if (pLast >= 2) {
      const pRange = psh.getRange(2, 1, pLast - 1, PLANNED_COLS.length);
      const pData = pRange.getValues();
      for (let i = 0; i < pData.length; i++) {
        const grp = String(pData[i][3] || '').trim().toLowerCase();
        const title = pData[i][5];
        if (grp === 'grunnleggende' || grp === 'erfaren' ||
            grp === 'alle nivåer' || grp === 'alle nivaer') {
          pData[i][3] = isNoGi(title) ? 'nogi' : 'gi';
          pMigrated++;
        }
      }
      pRange.setValues(pData);
    }
  }
  Logger.log('Planned migrert: ' + pMigrated);
  Logger.log('Migrering fullført.');
}

// ─── Bygg motoren — fotball-egentrening (løft.app/fotball) ─────────
// Lagrer økt-entries og innstillinger i to nye faner. Forberedt for
// flere brukere via 'user'-kolonne — single-user kan bare bruke '' (tom).

function _setupBmSheets() {
  // Kjør én gang manuelt fra editoren for å opprette fanene.
  sheet(SHEET_NAMES.bmEntries);
  sheet(SHEET_NAMES.bmSettings);
  sheet(SHEET_NAMES.bmWeekGoals);
  Logger.log('bm_entries, bm_settings og bm_week_goals opprettet med headers.');
}

// Alle bm*-funksjoner er program-bevisste. Filtrer på user + program
// (tomme felter aksepteres som "ungdom" for å bevare eksisterende data).
function bmList(userFilter, programFilter) {
  const prog = bmProgram(programFilter);
  return {
    entries:   bmReadEntries(userFilter, prog),
    settings:  bmReadSettings(userFilter, prog),
    weekGoals: bmReadWeekGoals(userFilter, prog),
  };
}

function bmReadWeekGoals(userFilter, programFilter) {
  const sh = sheet(SHEET_NAMES.bmWeekGoals);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return {};
  const range = sh.getRange(2, 1, lastRow - 1, BM_WEEKGOAL_COLS.length).getValues();
  const out = {};
  range.forEach(row => {
    const o = rowToObj(row, BM_WEEKGOAL_COLS);
    if (!o.week) return;
    if (userFilter && String(o.user || '') !== String(userFilter)) return;
    if (programFilter && bmProgram(o.program) !== programFilter) return;
    const g = Number(o.goal);
    if (!isNaN(g)) out[String(o.week)] = g;
  });
  return out;
}

function bmSetWeekGoal(user, program, week, value) {
  if (!week) throw new Error('week mangler');
  const userStr = String(user || '');
  const prog    = bmProgram(program);
  const valStr  = value == null ? '' : String(value);
  const sh = sheet(SHEET_NAMES.bmWeekGoals);
  const lastRow = sh.getLastRow();
  if (lastRow >= 2) {
    const data = sh.getRange(2, 1, lastRow - 1, BM_WEEKGOAL_COLS.length).getValues();
    for (let i = 0; i < data.length; i++) {
      const rowUser = String(data[i][0] || '');
      const rowProg = bmProgram(data[i][1]);
      const rowWeek = String(data[i][2] || '');
      if (rowUser === userStr && rowProg === prog && rowWeek === String(week)) {
        sh.getRange(i + 2, 4).setValue(valStr);
        return { user: userStr, program: prog, week: String(week), goal: valStr };
      }
    }
  }
  appendRow(SHEET_NAMES.bmWeekGoals, BM_WEEKGOAL_COLS,
    { user: userStr, program: prog, week: String(week), goal: valStr });
  return { user: userStr, program: prog, week: String(week), goal: valStr };
}

function bmReadEntries(userFilter, programFilter) {
  const sh = sheet(SHEET_NAMES.bmEntries);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  const range = sh.getRange(2, 1, lastRow - 1, BM_ENTRY_COLS.length).getValues();
  return range
    .map(row => rowToObj(row, BM_ENTRY_COLS))
    .filter(o => o.id)
    .filter(o => !userFilter || String(o.user || '') === String(userFilter))
    .filter(o => !programFilter || bmProgram(o.program) === programFilter)
    .map(o => ({
      id: String(o.id),
      user: String(o.user || ''),
      program: bmProgram(o.program),
      date: ymd(o.date),
      okt: String(o.okt || ''),
      parts: o.parts ? String(o.parts).split('|').map(s => s === '1') : [],
      rekord: String(o.rekord || ''),
      note: String(o.note || ''),
      xp: o.xp === '' || o.xp == null ? 0 : Number(o.xp),
      createdAt: safeIso(o.createdAt),
    }));
}

function bmReadSettings(userFilter, programFilter) {
  const sh = sheet(SHEET_NAMES.bmSettings);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return {};
  const range = sh.getRange(2, 1, lastRow - 1, BM_SETTINGS_COLS.length).getValues();
  const out = {};
  range.forEach(row => {
    const o = rowToObj(row, BM_SETTINGS_COLS);
    if (!o.key) return;
    if (userFilter && String(o.user || '') !== String(userFilter)) return;
    if (programFilter && bmProgram(o.program) !== programFilter) return;
    out[String(o.key)] = String(o.value == null ? '' : o.value);
  });
  return out;
}

function bmCreate(payload) {
  if (!payload) throw new Error('payload mangler');
  const id = payload.id || ('bm-' + Date.now());
  const partsStr = Array.isArray(payload.parts)
    ? payload.parts.map(p => p ? '1' : '0').join('|')
    : String(payload.parts || '');
  const row = {
    id,
    user: String(payload.user || ''),
    program: bmProgram(payload.program),
    date: String(payload.date || ''),
    okt: String(payload.okt || ''),
    parts: partsStr,
    rekord: payload.rekord != null ? String(payload.rekord) : '',
    note: String(payload.note || ''),
    xp: payload.xp == null ? 0 : Number(payload.xp),
    createdAt: new Date().toISOString(),
  };
  appendRow(SHEET_NAMES.bmEntries, BM_ENTRY_COLS, row);
  return Object.assign({}, row, {
    parts: Array.isArray(payload.parts) ? payload.parts : [],
  });
}

function bmSetSetting(user, program, key, value) {
  if (!key) throw new Error('key mangler');
  const userStr = String(user || '');
  const prog    = bmProgram(program);
  const valStr  = value == null ? '' : String(value);
  const sh = sheet(SHEET_NAMES.bmSettings);
  const lastRow = sh.getLastRow();
  if (lastRow >= 2) {
    const data = sh.getRange(2, 1, lastRow - 1, BM_SETTINGS_COLS.length).getValues();
    for (let i = 0; i < data.length; i++) {
      const rowUser = String(data[i][0] || '');
      const rowProg = bmProgram(data[i][1]);
      const rowKey  = String(data[i][2] || '');
      if (rowUser === userStr && rowProg === prog && rowKey === String(key)) {
        sh.getRange(i + 2, 4).setValue(valStr);
        return { user: userStr, program: prog, key: String(key), value: valStr };
      }
    }
  }
  appendRow(SHEET_NAMES.bmSettings, BM_SETTINGS_COLS,
    { user: userStr, program: prog, key: String(key), value: valStr });
  return { user: userStr, program: prog, key: String(key), value: valStr };
}

// ─── Migrering: legg til 'program'-kolonne i bm-fanene ─────────────
// Kjøres ÉN gang manuelt fra editoren. Idempotent — kan kjøres flere
// ganger. Setter program='ungdom' på alle eksisterende rader (de er
// alle fra Bygg motoren-tiden før de andre programmene fantes).
//
// Forutsetning: pasted ny Code.gs (med utvidede BM_*_COLS) + kjørt
// _setupBmSheets() slik at headers er oppdatert.
function _migrateBmAddProgram() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  // progColIdx er 0-indeksert i cols-arrayen (program ligger på index 2
  // i bm_entries, index 1 i de to andre). Sheets-API tar 1-indeksert
  // kolonnenummer, så vi gjør +1 ved getRange.
  const targets = [
    { name: SHEET_NAMES.bmEntries,   cols: BM_ENTRY_COLS,    progColIdx: 2 },
    { name: SHEET_NAMES.bmSettings,  cols: BM_SETTINGS_COLS, progColIdx: 1 },
    { name: SHEET_NAMES.bmWeekGoals, cols: BM_WEEKGOAL_COLS, progColIdx: 1 },
  ];
  targets.forEach(t => {
    const sh = ss.getSheetByName(t.name);
    if (!sh) { Logger.log('Hopper over: ' + t.name + ' (finnes ikke)'); return; }
    // Sett header om mangler
    const headerLen = sh.getLastColumn();
    if (headerLen < t.cols.length) {
      sh.getRange(1, 1, 1, t.cols.length).setValues([t.cols]);
    }
    const lastRow = sh.getLastRow();
    if (lastRow < 2) { Logger.log(t.name + ': ingen rader å migrere'); return; }
    const sheetsCol = t.progColIdx + 1;
    const range = sh.getRange(2, sheetsCol, lastRow - 1, 1);
    const vals = range.getValues();
    let filled = 0, alreadySet = 0;
    for (let i = 0; i < vals.length; i++) {
      const cur = vals[i][0];
      if (!cur || String(cur).trim() === '') {
        vals[i][0] = 'ungdom';
        filled++;
      } else {
        alreadySet++;
      }
    }
    range.setValues(vals);
    Logger.log(t.name + ' (kolonne ' + sheetsCol + '): fylte ' + filled +
               ' rader (allerede satt: ' + alreadySet + ')');
  });
  Logger.log('Migrering fullført.');
}
