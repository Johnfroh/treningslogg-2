// dashboard/api.js
// Datalag for klubbdashboardet. ÉN kilde til sannhet for hvor data hentes.
//
// Fase 2: medlemsregister, gradering og økonomi leses/skrives mot Google
//   Sheets via Apps Script (samme /api-proxy og samme Cloudflare Access som
//   trener-appen). De historiske KPI-ene (oppmøte 2023–april 2026, kohort,
//   leaderboard) ligger i arket dash_historikk — de lå tidligere i
//   data/kpis.json i det offentlige repoet.
//
// Personvern: maskMember() håndheves på lesesiden, slik at mindreårige aldri
// når frontend med annet enn fornavn — uansett hva som ligger lagret.

window.DASH_API = (function () {
  // Samme proxy som trener-appen (app/api.js). Proxyen ligger i
  // functions/api.js og legger på nøkkelen mot Apps Script — den står
  // aldri i nettleseren. Styre-handlinger sjekkes der, ikke bare her.
  const ENDPOINT = '/api';

  // Driftsterskler for «I dag»-listene. Sannheten ligger i dash_settings
  // (Sheets); dette er kun det dashboardet faller tilbake på når Sheets ikke
  // svarer. Verdiene speiler DASH_SETTING_DEFAULTS i apps-script/Code.gs —
  // endrer du dem der, endre dem her også.
  const SETTING_DEFAULTS = {
    stilleUker: 3, introUker: 2, fallendeMinPrev4: 3,
    stripeVoksenOppmote: 30, stripeVoksenMnd: 3, belteVoksenOppmote: 100, belteVoksenMnd: 12,
    stripeBarnOppmote: 20, stripeBarnMnd: 3, belteBarnOppmote: 60, belteBarnMnd: 12,
  };

  // Statuskoden alene sier ikke HVEM som svarte. En 404 fra Cloudflare Pages
  // («ruta /api finnes ikke») og en 404 fra Apps Script («deployen er borte»)
  // er to helt forskjellige feil med to helt forskjellige fikser. Vi tar med
  // et utdrag av svaret, så neste feilmelding peker rett på årsaken.
  async function httpFeil(hva, res) {
    let hint = '';
    try {
      const tekst = (await res.text()).trim();
      if (/<!doctype|<html/i.test(tekst)) {
        hint = /cloudflare|pages\.dev/i.test(tekst)
          ? ' — Cloudflare svarte med en HTML-side (ruta /api nådde ikke Apps Script)'
          : ' — fikk en HTML-side i stedet for JSON (sannsynligvis en innloggingsside)';
      } else if (tekst) {
        hint = ' — ' + tekst.slice(0, 120);
      }
    } catch (e) { /* kroppen kan være tom eller allerede lest */ }
    return new Error(hva + ' feilet: ' + res.status + hint);
  }

  // «Failed to fetch» betyr at nettleseren ikke fikk noe svar i det hele
  // tatt. Her er det nesten alltid utløpt Cloudflare Access-innlogging:
  // /api sendes videre til innloggingssiden på et annet domene, og
  // nettleseren stopper det. Ett nytt forsøk dekker et kortvarig nettbrudd;
  // feiler det igjen, sier meldingen hva brukeren faktisk skal gjøre.
  async function nettFetch(url, init) {
    try {
      return await fetch(url, init);
    } catch {
      await new Promise(r => setTimeout(r, 800));
      try {
        return await fetch(url, init);
      } catch {
        throw new Error('fikk ikke kontakt med serveren — innloggingen har trolig gått ut. Last siden på nytt (Ctrl/Cmd+R) og logg inn igjen.');
      }
    }
  }

  // ─── Minne i nettleseren ───────────────────────────────────────────
  // 1) Mellom fanebytter (kalender, innhold, Vipps): fanene lastes på nytt
  //    hver gang de åpnes. Forrige svar vises med en gang mens det ferske
  //    hentes — ingen «Laster …» når man går tilbake til en fane.
  // 2) Mellom sidelastinger (åpningsdataene): ligger i sessionStorage, som
  //    tømmes når fanen lukkes. Ingenting blir liggende på en delt maskin.
  // Begge glemmes ved enhver lagring, så man aldri ser tall fra før sin
  // egen endring.
  const minne = {};
  const OKT_NOKKEL = 'dash.okt.v1';
  const OKT_MAKS_ALDER_MS = 12 * 3600 * 1000;
  function husk(nokkel, p) { return p.then(d => { minne[nokkel] = d; return d; }); }
  function lesOkt() {
    try {
      const o = JSON.parse(sessionStorage.getItem(OKT_NOKKEL) || 'null');
      return o && o.raa && o.raa.dash && (Date.now() - o.t) < OKT_MAKS_ALDER_MS ? o : null;
    } catch (e) { return null; }
  }
  function skrivOkt(o) {
    // Full lagring eller sperret lagring (privat modus): da husker vi bare ikke.
    try { sessionStorage.setItem(OKT_NOKKEL, JSON.stringify({ ...o, t: Date.now() })); }
    catch (e) { try { sessionStorage.removeItem(OKT_NOKKEL); } catch (e2) { /* ikke viktig */ } }
  }
  function glem() {
    Object.keys(minne).forEach(k => { delete minne[k]; });
    try { sessionStorage.removeItem(OKT_NOKKEL); } catch (e) { /* ikke viktig */ }
  }

  async function get(action, extra) {
    const base = (typeof window !== 'undefined') ? window.location.origin : 'http://localhost';
    const url = new URL(ENDPOINT, base);
    url.searchParams.set('action', action);
    url.searchParams.set('_ts', Date.now().toString());
    if (extra) Object.entries(extra).forEach(([k, v]) => url.searchParams.set(k, v));
    const res = await nettFetch(url.toString(), { method: 'GET', cache: 'no-store' });
    if (!res.ok) throw await httpFeil('GET ' + action, res);
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'ukjent feil');
    return json.data;
  }

  async function post(body) {
    glem();
    // text/plain unngår CORS-preflight; Apps Script parser body manuelt.
    const res = await nettFetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
    if (!res.ok) throw await httpFeil('POST ' + body.action, res);
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'ukjent feil');
    return json.data;
  }

  // Økonomi går via den skjermede ruta /dashboard/okonomi (styre-only).
  // Relativ sti — siden vi alltid står på /dashboard/ blir det riktig.
  const OK_ENDPOINT = 'okonomi';
  async function okGet(action) {
    const res = await fetch(OK_ENDPOINT + '?action=' + encodeURIComponent(action)
      + '&_ts=' + Date.now(), { cache: 'no-store' });
    if (res.status === 403) throw new Error('forbidden');
    if (!res.ok) throw await httpFeil('GET ' + action, res);
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'ukjent feil');
    return json.data;
  }
  async function okPost(body) {
    glem();
    const res = await fetch(OK_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
    if (res.status === 403) throw new Error('forbidden');
    if (!res.ok) throw await httpFeil('POST ' + body.action, res);
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'ukjent feil');
    return json.data;
  }

  // ─── Personvern: maskering av mindreårige ──────────────────────────
  // Barn vises kun med fornavn, uten bakgrunnsdata (kontakt, adresse,
  // fødselsdato, foresatte). Belte/gradering og oppmøte beholdes.
  function isMinor(m) {
    return m.minor === true
      || m.kategori === 'Junior' || m.kategori === 'Knøtte'
      || (m.alder != null && m.alder < 16);
  }
  // Etternavnets forbokstav. «Emil» alene er tvetydig når klubben har flere —
  // «Emil A.» lar treneren vite hvem det gjelder uten å oppgi fullt navn.
  function initialOf(m) {
    const e = String(m.etternavn || '').trim()
      || String(m.navn || '').trim().split(/\s+/).slice(1).join(' ');
    return e ? e.charAt(0).toUpperCase() + '.' : '';
  }
  function maskMember(m) {
    if (!isMinor(m)) return { ...m, minor: false, initial: initialOf(m) };
    const fornavn = m.fornavn || String(m.navn || '').split(/\s+/)[0] || 'Medlem';
    const initial = initialOf(m);
    return {
      ...m,
      minor: true,
      fornavn,
      initial,
      etternavn: '',
      navn: (fornavn + ' ' + initial).trim(),
      epost: '',
      mobil: '',
      adresse: '',
      postnr: '',
      poststed: '',
      fodselsdato: null,
      foresatte: [],
    };
  }
  function maskMembers(list) { return (list || []).map(maskMember); }

  // dashList-svaret slik resten av appen vil ha det. Medlemmer alltid maskert.
  function tolkDash(d) {
    return {
      members: maskMembers(d.members),
      meta: d.meta || {},
      live: d.live || null,
      // Avgangshistorikk (dash_departed). Eldre backend uten feltet gir null,
      // og da faller churn-tallene tilbake på det statiske grunnlaget.
      departed: d.departed || null,
      // Bytte av medlemstype mellom importer (dash_kategori_bytter), uten navn.
      kategoriBytter: d.kategoriBytter || null,
      // Felles trenerliste (trainers-arket). null = eldre backend.
      trenere: Array.isArray(d.trenere) ? d.trenere : null,
    };
  }
  // Åpningssvaret (dashBoot) → ferdige verdier. null betyr «svarte ikke» for
  // de valgfrie delene; kaller velger selv reserve.
  function tolkBoot(b) {
    const h = b.historikk;
    return {
      dash: tolkDash(b.dash || {}),
      kpis: h && h.data ? { ...h.data, _kilde: 'sheets', _oppdatert: h.oppdatert } : null,
      settings: b.settings ? { values: { ...SETTING_DEFAULTS, ...(b.settings.values || {}) }, meta: b.settings.meta || {} } : null,
      snapshots: Array.isArray(b.snapshots) ? b.snapshots : [],
      events: Array.isArray(b.events) ? b.events : [],
      followup: Array.isArray(b.followup) ? b.followup : [],
    };
  }

  // Hentingen starter HER, idet denne fila kjøres — ikke når appen er ferdig
  // tegnet. api.js kjøres først av alle skriptene, så tallene hentes mens
  // nettleseren gjør resten av koden klar (flere sekunder første gang etter
  // en oppdatering). MembersProvider tar imot med taTidlig().
  let tidlig = null;
  function startTidlig(api) {
    const whoP = api.fetchWhoami();
    const bootP = api.fetchBoot();
    const okP = whoP.then(who => (who.isStyre ? api.fetchOkonomi().catch(() => ({})) : {}));
    // Feil håndteres av den som tar imot; dette hindrer bare «uhåndtert».
    bootP.catch(() => {}); okP.catch(() => {});
    tidlig = { whoP, bootP, okP };
  }

  const api = {
    // Gir fra seg hentingen som startet ved innlasting — én gang.
    taTidlig() { const t = tidlig; tidlig = null; return t; },
    // ── Lesing ──
    // Aggregerte KPI-er (fortsatt statisk i denne fasen).
    // Historiske nøkkeltall fra Sheets (dash_historikk). Fila i repoet er
    // slettet, så det finnes ingen reserve: tom historikk er en feil.
    fetchKpis() {
      return get('dashHistorikk').then(h => {
        if (!h || !h.data) throw new Error('fant ingen historiske tall i Sheets (arket dash_historikk er tomt)');
        return { ...h.data, _kilde: 'sheets', _oppdatert: h.oppdatert };
      });
    },
    fetchHistorikk() { return get('dashHistorikk'); },
    saveHistorikk(historikk) { return post({ action: 'dashHistorikkLagre', historikk }); },
    // Oppmøtehistorikk fra Spond-rutenett: rader [{ navn, dato, tid, tittel }].
    // provekjoring = true regner ut uten å skrive.
    importAttHistorikk(rader, provekjoring) { return post({ action: 'dashAttHistorikkImport', rader, provekjoring: provekjoring === true }); },
    // Register + meta fra Sheets. Medlemmer alltid maskert. (Økonomi hentes
    // separat via fetchOkonomi, bak styre-skjerming.)
    fetchDash() { return get('dashList').then(tolkDash); },
    // Alt dashboardet trenger ved åpning, i ÉTT kall (dashBoot i Code.gs) —
    // før var det seks–sju. Returnerer råsvaret; tolkBoot() gjør det klart
    // til bruk. En eldre Code.gs uten dashBoot svarer «unknown action»: da
    // hentes delene hver for seg, som før, og settes sammen til samme form.
    fetchBoot() {
      return get('dashBoot').catch(e => {
        if (!/unknown action/i.test(String(e && e.message))) throw e;
        const valgfri = a => get(a).catch(() => null);
        return Promise.all([get('dashList'), valgfri('dashHistorikk'), valgfri('dashSettingsGet'),
          valgfri('dashSnapshotsList'), valgfri('dashEventsList'), valgfri('dashFollowupList')])
          .then(([dash, historikk, settings, snapshots, events, followup]) =>
            ({ dash, historikk, settings, snapshots, events, followup }));
      });
    },
    tolkBoot,
    lesOkt, skrivOkt,
    // Forrige svar for en fane (kalender, innhold, Vipps) — eller null.
    sist(nokkel) { return minne[nokkel] || null; },
    // Innlogget identitet + om e-posten er på styre-lista. Robust: feiler den
    // (f.eks. Access ikke aktiv ennå), antar vi ikke-styre → økonomi skjult.
    fetchWhoami() {
      return fetch(OK_ENDPOINT + '?action=whoami&_ts=' + Date.now(), { cache: 'no-store' })
        .then(r => r.ok ? r.json() : { email: null, isStyre: false })
        .then(d => ({ email: d.email || null, isStyre: !!d.isStyre, configured: !!d.configured }))
        .catch(() => ({ email: null, isStyre: false, configured: false }));
    },
    // Faktiske månedstall — kun styre slipper gjennom (ellers kastes 'forbidden').
    fetchOkonomi() {
      return okGet('dashOkonomiList').then(d => (d.okonomi && d.okonomi.months) || {});
    },
    // Vipps-utsalg (merch) — samme styre-skjerming som øvrig økonomi.
    fetchVipps() {
      return husk('vipps', okGet('dashVippsList').then(d => ({ months: d.months || [], products: d.products || [] })));
    },
    importVipps(payload) {
      return okPost({ action: 'dashVippsImport', months: payload.months || [], products: payload.products || [] });
    },

    // Driftsterskler (dash_settings). Kaster hvis backend er eldre enn
    // denne versjonen — kaller faller da tilbake på SETTING_DEFAULTS.
    fetchSettings() {
      return get('dashSettingsGet').then(d => ({
        values: { ...SETTING_DEFAULTS, ...((d && d.values) || {}) },
        meta: (d && d.meta) || {},
      }));
    },
    // Ukentlige aggregater (dash_snapshots) — kun lesing fra dashboardet.
    fetchSnapshots() { return get('dashSnapshotsList'); },
    // Hendelser som gir kontekst til grafene (dash_events).
    fetchEvents() { return get('dashEventsList'); },
    // Oppfølgingslogg for «I dag»-radene (dash_followup).
    fetchFollowup() { return get('dashFollowupList'); },

    // ── Skriving ──
    // events: [{ memberId, kind, belt, stripes, date, by, note }]
    grade(events) { return post({ action: 'dashGrade', events }); },
    undoLast(memberId) { return post({ action: 'dashUndoLast', memberId }); },
    // members: ferdig sammenslått register (full, umaskert — lagres bak Access).
    importRoster(members, bekreftStorAvgang) {
      return post({ action: 'dashImportRoster', members, bekreftStorAvgang: bekreftStorAvgang === true });
    },
    // Oppmøte-avstemming (identitetsbro mot dash_members).
    reconcileAttendance() { return post({ action: 'reconcileAttendance' }); },
    unmatchedAttendance() { return get('dashUnmatched'); },
    assignMember(name, memberId) { return post({ action: 'dashAssignMember', name, memberId }); },
    ignoreName(name, on) { return post({ action: 'dashIgnoreName', name, on }); },
    importWeekAttendance(events) { return post({ action: 'dashImportWeekAttendance', events }); },
    // Opprydding etter feilimport: list økter i intervall, slett/nullstill valgte.
    cleanupList(from, to) { return get('dashCleanupList', { from, to }); },
    // Innholdsprofil for ett medlem (medlemskortet) — hentes først når kortet åpnes.
    memberInnhold(memberId) { return get('dashMemberInnhold', { memberId }); },
    cleanupApply(deleteIds, clearIds) { return post({ action: 'dashCleanupApply', deleteIds, clearIds }); },
    fetchThemes() { return husk('themes', get('dashThemes')); },
    // Innstillinger, snapshots, hendelser og oppfølging.
    // «av» er e-posten frontend kjenner fra whoami — den er en merkelapp for
    // hvem som gjorde hva, ikke et tilgangsbevis: Apps Script ser ikke den
    // innloggede Access-brukeren, så tilgangsstyringen er frontend-side
    // (bare styre får se lagre-knappene) i denne omgangen.
    saveSettings(values, av) { return post({ action: 'dashSettingsSet', values, av: av || '' }); },
    snapshotNow() { return post({ action: 'dashSnapshotNow' }); },
    addEvent(event) { return post({ action: 'dashEventAdd', event }); },
    // trenere: [{ id?, name, active, graderer, memberId? }] — legges til eller oppdateres.
    saveTrainers(trenere) { return post({ action: 'dashTrainerSave', trenere }); },
    deleteTrainer(trener) { return post({ action: 'dashTrainerDelete', trener: { id: trener.id || '', name: trener.name } }); },
    deleteEvent(id) { return post({ action: 'dashEventDelete', id }); },
    addFollowup(row) { return post({ action: 'dashFollowupAdd', row }); },
    // Spond-eksporten av tidligere medlemmer, slått sammen til én pr. person.
    importUtmeldinger(personer) { return post({ action: 'dashImportUtmeldinger', personer }); },
    // Kalender + øktlogging (samme backend-handlinger som trener-appen).
    fetchCalendar() { return husk('calendar', get('dashCalendar')); },
    createSession(payload) { return post({ action: 'createSession', payload }); },
    updateSession(id, payload) { return post({ action: 'updateSession', id, payload }); },
    deleteSession(id) { return post({ action: 'deleteSession', id }); },
    createPlanned(payload) { return post({ action: 'createPlanned', payload }); },
    updatePlanned(id, payload) { return post({ action: 'updatePlanned', id, payload }); },
    deletePlanned(id) { return post({ action: 'deletePlanned', id }); },
    // months: { 'YYYY-MM': { netto, brutto, avgifter, antall, byKategori } } — styre-only.
    importOkonomi(months) { return okPost({ action: 'dashImportOkonomi', months }); },

    // Eksponert for import/roster-flyten.
    maskMembers,
    isMinor,
    // Fallback-tersklene, så frontend slipper å duplisere tallene.
    SETTING_DEFAULTS,
  };
  try { startTidlig(api); } catch (e) { tidlig = null; }
  return api;
})();
