// dashboard/api.js
// Datalag for klubbdashboardet. ÉN kilde til sannhet for hvor data hentes.
//
// Fase 2: medlemsregister, gradering og økonomi leses/skrives mot Google
//   Sheets via Apps Script (samme /api-proxy og samme Cloudflare Access som
//   trener-appen). De aggregerte KPI-ene (oppmøte-heatmap, kohort,
//   leaderboard) leses fortsatt fra statisk data/kpis.json — oppmøte-
//   konvergering med trener-appen kommer i en senere fase.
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

  async function getJSON(path) {
    const res = await fetch(path, { cache: 'no-store' });
    if (!res.ok) throw new Error(path + ' feilet: ' + res.status);
    return res.json();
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

  return {
    // ── Lesing ──
    // Aggregerte KPI-er (fortsatt statisk i denne fasen).
    // Historiske nøkkeltall. Fra Sheets (dash_historikk) når de er flyttet dit;
    // ellers, eller om Sheets ikke svarer, fra den statiske fila som før.
    // _kilde sier hvor de kom fra (vises i Data → Innstillinger).
    fetchKpis() {
      const fraFil = () => getJSON('data/kpis.json').then(k => ({ ...k, _kilde: 'fil' }));
      return get('dashHistorikk')
        .then(h => (h && h.data) ? { ...h.data, _kilde: 'sheets', _oppdatert: h.oppdatert } : fraFil())
        .catch(fraFil);
    },
    // Bare den statiske fila — til flyttingen og kontrollen etterpå.
    fetchKpisFil() { return getJSON('data/kpis.json'); },
    fetchHistorikk() { return get('dashHistorikk'); },
    saveHistorikk(historikk) { return post({ action: 'dashHistorikkLagre', historikk }); },
    // Register + meta fra Sheets. Medlemmer alltid maskert. (Økonomi hentes
    // separat via fetchOkonomi, bak styre-skjerming.)
    fetchDash() {
      return get('dashList').then(d => ({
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
      }));
    },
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
      return okGet('dashVippsList').then(d => ({ months: d.months || [], products: d.products || [] }));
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
    fetchThemes() { return get('dashThemes'); },
    // Innstillinger, snapshots, hendelser og oppfølging.
    // «av» er e-posten frontend kjenner fra whoami — den er en merkelapp for
    // hvem som gjorde hva, ikke et tilgangsbevis: Apps Script ser ikke den
    // innloggede Access-brukeren, så tilgangsstyringen er frontend-side
    // (bare styre får se lagre-knappene) i denne omgangen.
    saveSettings(values, av) { return post({ action: 'dashSettingsSet', values, av: av || '' }); },
    snapshotNow() { return post({ action: 'dashSnapshotNow' }); },
    addEvent(event) { return post({ action: 'dashEventAdd', event }); },
    // trenere: [{ id?, name, active, graderer }] — legges til eller oppdateres.
    saveTrainers(trenere) { return post({ action: 'dashTrainerSave', trenere }); },
    deleteEvent(id) { return post({ action: 'dashEventDelete', id }); },
    addFollowup(row) { return post({ action: 'dashFollowupAdd', row }); },
    // Spond-eksporten av tidligere medlemmer, slått sammen til én pr. person.
    importUtmeldinger(personer) { return post({ action: 'dashImportUtmeldinger', personer }); },
    // Kalender + øktlogging (samme backend-handlinger som trener-appen).
    fetchCalendar() { return get('dashCalendar'); },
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
})();
