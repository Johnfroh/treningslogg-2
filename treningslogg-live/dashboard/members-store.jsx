/* Members store — Fase 2: leser/skriver mot Google Sheets via DASH_API
   (window.DASH_API). Gradering, månedlig register-import og økonomi-import
   persisteres på backend; ingen localStorage-overrides lenger.
   Provider <MembersProvider> + useMembers(). CSV-eksport beholdt. */

const { createContext, useContext } = React;
const MembersCtx = createContext(null);

const normName = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
// Lokal dato, ikke toISOString(): UTC-datoen er «i går» før kl. 01/02 norsk tid.
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function blankGrading(since) {
  since = since || todayISO();
  return { current: { belt: 'Hvit', stripes: 0, since }, history: [{ id: 'g_innm', date: since, belt: 'Hvit', stripes: 0, by: null, note: 'Innmeldt', kind: 'innmelding', _seq: 1 }] };
}
function gradingFromBelt(bi, joinISO) {
  const join = joinISO || bi.since || todayISO();
  const hist = [{ id: 'g_innm', date: join, belt: 'Hvit', stripes: 0, by: null, note: 'Innmeldt', kind: 'innmelding', _seq: 1 }];
  if (bi.belt && (bi.belt !== 'Hvit' || bi.stripes > 0)) {
    hist.push({ id: 'g_imp', date: bi.since || join, belt: bi.belt, stripes: bi.stripes || 0, by: null, note: 'Importert', kind: bi.belt !== 'Hvit' ? 'belte' : 'stripe', _seq: 2 });
  }
  const last = hist[hist.length - 1];
  return { current: { belt: last.belt, stripes: last.stripes, since: last.date }, history: hist };
}

// Ren diff for forhåndsvisning. Matcher på id (stabil slug) først, så e-post,
// så normalisert navn — slik at maskerte barn (kun fornavn) fortsatt matches
// på id ved re-import og ikke mister beltehistorikk.
// koblinger: { [eksisterende id]: indeks i incoming } — «samme person som …»
// valgt i importvinduet (byttet e-post eller navn i Spond). Kobles først, så
// en automatisk match ikke kan ta personen før koblingen.
function diffRoster(current, incoming, koblinger) {
  const byId = {}, byEmail = {}, byName = {};
  for (const m of current) {
    if (m.id) byId[m.id] = m;
    if (m.epost) byEmail[m.epost.toLowerCase()] = m;
    byName[normName(m.navn)] = m;
  }
  const matched = [], added = [];
  const seen = new Set();
  const tvunget = new Set();
  Object.keys(koblinger || {}).forEach(exId => {
    const ex = byId[exId], im = incoming[koblinger[exId]];
    if (!ex || !im || seen.has(ex.id) || tvunget.has(im)) return;
    matched.push({ incoming: im, existing: ex, koblet: true });
    seen.add(ex.id); tvunget.add(im);
  });
  for (const im of incoming) {
    if (tvunget.has(im)) continue;
    const hit = (im.id && byId[im.id]) || (im.epost && byEmail[im.epost.toLowerCase()]) || byName[normName(im.navn)];
    if (hit && !seen.has(hit.id)) { matched.push({ incoming: im, existing: hit }); seen.add(hit.id); }
    else added.push(im);
  }
  const removed = current.filter(m => !seen.has(m.id));
  // Bytte av medlemstype for dem som matcher (Introkurs → Student …).
  const bytter = matched
    .filter(x => x.existing.kategori && x.incoming.kategori && x.existing.kategori !== x.incoming.kategori)
    .map(x => ({ existing: x.existing, incoming: x.incoming, fra: x.existing.kategori, til: x.incoming.kategori }));
  return { matched, added, removed, bytter };
}

// Vakt mot cache-skjevhet mellom api.js (script-tag) og jsx-ene (Babel-fetch):
// rett etter en deploy kan nettleseren ha den nye jsx-en og den gamle api.js.
// Da finnes ikke de nye DASH_API-metodene, og brukeren skal få vite at det
// holder å laste siden på nytt.
function krevApi(navn) {
  if (typeof DASH_API[navn] === 'function') return Promise.resolve();
  return Promise.reject(new Error(
    'nettleseren kjører en gammel versjon av dashboardet — last siden på nytt (Cmd/Ctrl+Shift+R)'));
}

function MembersProvider({ children }) {
  const [members, setMembers] = React.useState(null);
  const [okonomi, setOkonomi] = React.useState(null);
  const [meta, setMeta] = React.useState({});
  const [live, setLive] = React.useState(null);
  // Avgangshistorikk fra dash_departed — grunnlaget for churn etter at det
  // statiske kpis.json slutter. Eldre backend uten feltet gir null, og da
  // faller dashboardet tilbake på de statiske tallene alene.
  const [departed, setDeparted] = React.useState(null);
  // Bytte av medlemstype mellom importer (dash_kategori_bytter) — id, fra, til, dato.
  const [kategoriBytter, setKategoriBytter] = React.useState(null);
  // Felles trenerliste (trainers-arket). null = eldre backend uten lista.
  const [trenere, setTrenere] = React.useState(null);
  const [access, setAccess] = React.useState({ email: null, isStyre: false, configured: false });
  // Driftsterskler fra dash_settings. null = ikke lastet ennå / Sheets svarte
  // ikke — da brukes DASH_API.SETTING_DEFAULTS og dashboardet sier fra.
  const [settings, setSettings] = React.useState(null);
  const [events, setEvents] = React.useState(null);
  const [followup, setFollowup] = React.useState(null);
  const [loading, setLoading] = React.useState(false);
  // Feilmelding når registeret ikke kunne lastes. Da er members [] — og en
  // import mot et tomt register ville gjort alle til «nye» med hvitt belte.
  // Importen sperres så lenge denne er satt.
  const [loadError, setLoadError] = React.useState('');
  // Historiske nøkkeltall (dash_historikk) og ukes-snapshots. Kom før fra
  // egne kall i App; nå følger de åpningssvaret. { _feil } = kunne ikke hentes.
  const [historikk, setHistorikk] = React.useState(null);
  const [snapshots, setSnapshots] = React.useState(null);
  // false mens skjermen viser tall husket fra forrige lasting (sessionStorage)
  // og de ferske ennå ikke er kommet. Import sperres så lenge — en import
  // mot et utdatert register kan gi feil avgang.
  const [fersk, setFersk] = React.useState(false);
  const harData = React.useRef(false);

  // Legg et åpningssvar (ferskt eller husket) inn i state.
  const bruk = React.useCallback((who, raa, months) => {
    const b = DASH_API.tolkBoot(raa);
    setAccess(who);
    setMembers(b.dash.members);
    setMeta(b.dash.meta || {});
    setLive(b.dash.live || null);
    setDeparted(b.dash.departed || null);
    setKategoriBytter(b.dash.kategoriBytter || null);
    setTrenere(b.dash.trenere || null);
    setOkonomi({ months, keys: Object.keys(months).sort() });
    setSettings(b.settings);
    setEvents(b.events);
    setFollowup(b.followup);
    setSnapshots(b.snapshots);
    setHistorikk(b.kpis || { _feil: 'fant ingen historiske tall i Sheets (arket dash_historikk er tomt)' });
    harData.current = true;
  }, []);

  const reload = React.useCallback(() => {
    setLoading(true);
    // Hvem-er-jeg, åpningssvaret og økonomi hentes samtidig. Før ventet alt
    // på hvem-er-jeg, og så gikk det fem kall til Apps Script; nå er det ett
    // (pluss økonomi for styret, via den skjermede ruta).
    // Første gang brukes hentingen api.js startet da siden ble lastet.
    const t = (typeof DASH_API.taTidlig === 'function' && DASH_API.taTidlig()) || null;
    const whoamiP = t ? t.whoP : Promise.resolve().then(() => DASH_API.fetchWhoami());
    const bootP = t ? t.bootP : Promise.resolve().then(() => DASH_API.fetchBoot());
    const okP = t ? t.okP : whoamiP.then(who => (who.isStyre ? DASH_API.fetchOkonomi().catch(() => ({})) : {}));
    return Promise.all([whoamiP, bootP, okP]).then(([who, raa, months]) => {
      bruk(who, raa, months);
      setFersk(true);
      setLoadError('');
      DASH_API.skrivOkt({ who, raa, months });
    })
      .catch(e => {
        console.warn('[dashboard] kunne ikke laste data:', e.message);
        setLoadError(e.message || 'ukjent feil');
        // Står det allerede tall på skjermen (husket eller fra forrige
        // lasting), blir de stående — merket som ikke oppdatert.
        if (harData.current) return;
        setMembers([]);
        setOkonomi({ months: {}, keys: [] });
        setHistorikk({ _feil: e.message || 'ukjent feil' });
        setSnapshots([]);
      })
      .then(() => setLoading(false));
  }, [bruk]);

  // Ved åpning: vis tallene fra forrige lasting i denne fanen med en gang
  // (hvis de finnes), og hent ferske i bakgrunnen.
  React.useEffect(() => {
    const lagret = typeof DASH_API.lesOkt === 'function' ? DASH_API.lesOkt() : null;
    if (lagret) {
      try { bruk(lagret.who || { email: null, isStyre: false, configured: false }, lagret.raa, lagret.months || {}); }
      catch (e) { harData.current = false; }
    }
    reload();
  }, [reload, bruk]);

  // Etter kobling av oppmøte-navn: én oppfriskning litt etter SISTE kobling,
  // ikke én pr. navn. Før lastet hele dashboardet på nytt mellom hvert navn.
  const oppfriskTimer = React.useRef(null);
  const oppfriskSnart = React.useCallback(() => {
    clearTimeout(oppfriskTimer.current);
    oppfriskTimer.current = setTimeout(() => { reload(); }, 4000);
  }, [reload]);
  React.useEffect(() => () => clearTimeout(oppfriskTimer.current), []);

  const byId = React.useMemo(() => {
    const map = {};
    (members || []).forEach(m => { map[m.id] = m; });
    return map;
  }, [members]);

  // Antall graderingsskrivinger underveis. En bakgrunnsoppfrisking som kommer
  // tilbake mens en ny skriving fortsatt pågår, ville overskrevet den lokale
  // endringen med gammel data — derfor brukes svaret bare når denne er 0.
  const pendingWrites = React.useRef(0);

  // Hent kun medlemmer/oppmøte på nytt (ikke økonomi, innstillinger osv.) —
  // det er alt en gradering endrer.
  const refreshMembers = React.useCallback(() => {
    if (pendingWrites.current > 0) return Promise.resolve();
    return DASH_API.fetchDash().then(dash => {
      if (pendingWrites.current > 0) return;
      setMembers(dash.members);
      setMeta(dash.meta || {});
      setLive(dash.live || null);
    }).catch(e => console.warn('[dashboard] oppfrisking feilet:', e.message));
  }, []);

  // Skriv til backend i bakgrunnen. UI-et er allerede oppdatert lokalt, så
  // brukeren slipper å vente på Apps Script. Feiler skrivingen, hentes
  // sannheten fra Sheets igjen og brukeren får beskjed.
  function syncWrite(call) {
    pendingWrites.current++;
    return call()
      .then(() => { pendingWrites.current--; return refreshMembers(); })
      .catch(e => {
        pendingWrites.current--;
        alert('Endringen ble ikke lagret: ' + (e && e.message || 'ukjent feil') + '\nListen lastes på nytt.');
        return reload();
      });
  }

  // Bygg graderingshendelser fra gjeldende state, oppdater lokalt med en gang,
  // og send til backend i bakgrunnen.
  function applyGrading(ids, makeEvent) {
    const events = [];
    ids.forEach(id => {
      const m = byId[id];
      if (!m) return;
      const ev = makeEvent(m.grading, m);
      if (!ev) return;
      events.push({ memberId: id, kind: ev.kind, belt: ev.belt, stripes: ev.stripes, date: ev.date, by: ev.by || null, note: ev.note || '' });
    });
    if (!events.length) return Promise.resolve();
    // Samme regel som dashGrade i Code.gs: siste hendelse blir gjeldende belte.
    const evById = {};
    events.forEach(ev => { evById[ev.memberId] = ev; });
    setMembers(list => (list || []).map(m => {
      const ev = evById[m.id];
      if (!ev) return m;
      const seq = m.grading.history.reduce((mx, h) => Math.max(mx, h._seq || 0), 0) + 1;
      const date = ev.date || todayISO();
      // Samme rekkefølge som backend leverer: dato, så sekvens.
      const history = [...m.grading.history, { id: 'tmp_' + seq, date, belt: ev.belt, stripes: ev.stripes,
        by: ev.by, note: ev.note, kind: ev.kind, _seq: seq }]
        .sort((x, y) => x.date === y.date ? (x._seq || 0) - (y._seq || 0) : String(x.date).localeCompare(String(y.date)));
      return { ...m, grading: { current: { belt: ev.belt, stripes: ev.stripes, since: date }, history } };
    }));
    return syncWrite(() => DASH_API.grade(events));
  }

  const actions = {
    awardStripe(ids, { date, by, note }) {
      return applyGrading(ids, (cur) => {
        if (cur.current.stripes >= window.maxStripes) return null;
        return { kind: 'stripe', belt: cur.current.belt, stripes: cur.current.stripes + 1, date, by, note };
      });
    },
    awardBelt(ids, { belt, stripes = 0, date, by, note }) {
      return applyGrading(ids, () => ({ kind: 'belte', belt, stripes, date, by, note }));
    },
    setCurrent(id, { belt, stripes, date, by, note, kind }) {
      return applyGrading([id], (cur) => {
        if (cur.current.belt === belt && cur.current.stripes === stripes) return null;
        const k = kind || (cur.current.belt !== belt ? 'belte' : 'stripe');
        return { kind: k, belt, stripes, date: date || todayISO(), by, note };
      });
    },
    undoLast(id) {
      // Lokal speiling av dashUndoLast: fjern siste ikke-innmelding, og la
      // den nest siste (etter dato, så rekkefølge) bli gjeldende.
      setMembers(list => (list || []).map(m => {
        if (m.id !== id) return m;
        const hist = m.grading.history.slice().sort((a, b) =>
          a.date === b.date ? (a._seq || 0) - (b._seq || 0) : String(a.date).localeCompare(String(b.date)));
        let i = -1, best = -1;
        m.grading.history.forEach((h, j) => { if (h.kind !== 'innmelding' && (h._seq || 0) >= best) { best = h._seq || 0; i = j; } });
        if (i === -1) return m;
        const fjernet = m.grading.history[i];
        const rest = hist.filter(h => h !== fjernet);
        const cur = rest.length ? rest[rest.length - 1] : { belt: 'Hvit', stripes: 0, date: '' };
        return { ...m, grading: { current: { belt: cur.belt, stripes: cur.stripes, since: cur.date },
          history: m.grading.history.filter(h => h !== fjernet) } };
      }));
      return syncWrite(() => DASH_API.undoLast(id));
    },
    // Backend er kilde til sannhet — ingen lokale «endringer» å markere/angre.
    isEdited() { return false; },
    resetMember() {},
    resetAll() {},
    overridesCount() { return 0; },

    // ---- månedlig register-import ----
    // svar: { [id]: 'sluttet' | 'behold' | { samme: indeks i incoming } } for
    // hver som mangler i fila. Alle må ha svar — da har brukeren bekreftet
    // hver avgang, og backendens sperre for stor avgang er besvart.
    importRoster(incoming, svar) {
      if (loadError || !Array.isArray(members)) {
        return Promise.reject(new Error('Registeret er ikke lastet — last siden på nytt før du importerer.'));
      }
      if (!fersk) return Promise.reject(new Error('Tallene oppdateres fortsatt — vent noen sekunder og prøv igjen.'));
      svar = svar || {};
      const cur = members;
      const koblinger = {};
      Object.keys(svar).forEach(id => { if (svar[id] && svar[id].samme != null) koblinger[id] = svar[id].samme; });
      const { matched, added, removed } = diffRoster(cur, incoming, koblinger);
      const ubesvart = removed.filter(m => svar[m.id] !== 'sluttet' && svar[m.id] !== 'behold');
      if (ubesvart.length) {
        return Promise.reject(new Error(`Svar på alle som mangler i fila (${ubesvart.length} gjenstår).`));
      }
      const behold = removed.filter(m => svar[m.id] === 'behold');
      const matchMap = new Map(matched.map(x => [x.incoming, x.existing]));
      // Beholdte id-er er opptatt: et nytt medlem skal ikke få samme id.
      const usedIds = new Set(behold.map(m => m.id));
      const result = [];
      for (const im of incoming) {
        const ex = matchMap.get(im);
        let grading;
        if (im.beltImport) grading = gradingFromBelt(im.beltImport, im.innmeldingsdato);
        else if (ex) grading = ex.grading;
        else grading = blankGrading(im.innmeldingsdato);
        let id = ex ? ex.id : (im.id || 'm');
        let b = id, k = 2;
        while (usedIds.has(id)) { id = b + '-' + k; k++; }
        usedIds.add(id);
        const oppmote = ex ? ex.oppmote : (im.oppmote || { checkins: 0, invitert: null, pct: null, sisteOppmote: null });
        result.push({ ...im, id, grading, oppmote });
      }
      // Bare id + merke: Code.gs kopierer raden fra registeret (se _behold).
      behold.forEach(m => result.push({ id: m.id, _behold: true }));
      return DASH_API.importRoster(result, true)
        .then(r => reload().then(() => r || {}))
        .then(r => ({ added: added.length, updated: matched.length, removed: removed.length - behold.length,
          beholdt: behold.length, koblet: matched.filter(x => x.koblet).length, total: result.length,
          gjeninnmeldt: r.gjeninnmeldt || 0, beltGjenopprettet: r.beltGjenopprettet || 0,
          kategoriBytter: r.kategoriBytter, fraIntro: r.fraIntro }));
    },
    rosterActive() { return true; },
    clearRoster() { return reload(); },

    // ---- oppmøte-avstemming (identitetsbro) ----
    reconcileAttendance() { return DASH_API.reconcileAttendance().then(r => reload().then(() => r)); },
    unmatchedAttendance() { return DASH_API.unmatchedAttendance(); },
    assignMember(name, memberId) { return DASH_API.assignMember(name, memberId).then(r => { oppfriskSnart(); return r; }); },
    ignoreName(name, on) { return DASH_API.ignoreName(name, on).then(r => { oppfriskSnart(); return r; }); },
    importWeekAttendance(events) { return DASH_API.importWeekAttendance(events).then(r => reload().then(() => r)); },
    fetchThemes() { return DASH_API.fetchThemes(); },

    // ---- innstillinger, snapshots, hendelser, oppfølging ----
    // Alle sjekker at metoden finnes før de kaller den: rett etter en deploy
    // kan nettleseren sitte med en eldre cachet api.js enn jsx-ene
    // (script-tag og Babel-fetch caches ulikt). Uten dette blir feilen en
    // rå «is not a function» midt i en klikk-handler i stedet for en beskjed
    // brukeren kan gjøre noe med.
    saveSettings(values) {
      return krevApi('saveSettings')
        .then(() => DASH_API.saveSettings(values, access.email || ''))
        .then(s => { setSettings(s); return s; });
    },
    snapshotNow() { return krevApi('snapshotNow').then(() => DASH_API.snapshotNow()); },
    fetchSnapshots() { return krevApi('fetchSnapshots').then(() => DASH_API.fetchSnapshots()); },
    // Legg til / endre én trener. Standardnavnene som ennå ikke står i arket
    // (INSTRUKTORER) lagres samtidig med sin nåværende virkning — ellers ville
    // de forsvunnet fra kalenderen og graderingen idet lista fikk sin første rad.
    lagreTrener(endret) {
      const { std } = trenerOversikt(trenere);
      const samme = t => String(t.name).trim().toLowerCase() === String(endret.name).trim().toLowerCase();
      const liste = [endret].concat(std.filter(t => !samme(t)))
        .map(t => ({ id: t.id || '', name: t.name, active: t.active !== false, graderer: t.graderer === true }));
      return krevApi('saveTrainers').then(() => DASH_API.saveTrainers(liste))
        .then(l => { setTrenere(l); return l; });
    },
    addEvent(ev) {
      return krevApi('addEvent').then(() => DASH_API.addEvent(ev)).then(rad => {
        setEvents(list => [...(list || []), rad].sort((a, b) => String(a.dato).localeCompare(String(b.dato))));
        return rad;
      });
    },
    deleteEvent(id) {
      return krevApi('deleteEvent').then(() => DASH_API.deleteEvent(id))
        .then(r => { setEvents(list => (list || []).filter(e => e.id !== id)); return r; });
    },
    // Oppfølging er en logg: hver handling legges til, ingenting overskrives.
    importUtmeldinger(personer) {
      if (loadError || !Array.isArray(members)) {
        return Promise.reject(new Error('Registeret er ikke lastet — last siden på nytt før du importerer.'));
      }
      if (!fersk) return Promise.reject(new Error('Tallene oppdateres fortsatt — vent noen sekunder og prøv igjen.'));
      return krevApi('importUtmeldinger')
        .then(() => DASH_API.importUtmeldinger(personer))
        .then(svar => reload().then(() => svar || {}));
    },
    addFollowup(row) {
      return krevApi('addFollowup')
        .then(() => DASH_API.addFollowup({ ...row, av: access.email || '' })).then(rad => {
        setFollowup(list => [...(list || []), rad]);
        return rad;
      });
    },
  };

  const okonomiActions = {
    importMonths(mns) {
      const merged = { ...((okonomi && okonomi.months) || {}), ...mns };
      return DASH_API.importOkonomi(mns).then(reload)
        .then(() => ({ added: Object.keys(mns).length, total: Object.keys(merged).length }));
    },
    clear() { return Promise.resolve(); },
    isImported() { return !!(okonomi && okonomi.keys && okonomi.keys.length); },
    importedCount() { return (okonomi && okonomi.keys) ? okonomi.keys.length : 0; },
  };

  return React.createElement(MembersCtx.Provider, { value: { members, byId, actions, okonomi, okonomiActions, meta, live, departed, kategoriBytter, trenere, access, loading, loadError,
      settings, events, followup, historikk, snapshots, fersk } }, children);
}

function useMembers() { return useContext(MembersCtx); }

// ---------- CSV export (UTF-8 BOM, comma-sep, quoted) ----------
function membersToCSV(members) {
  const cols = ['Fornavn', 'Etternavn', 'Kategori', 'Medlemstype', 'Beltefarge', 'Striper', 'Belte oppnådd',
    'Forrige gradering', 'Antall graderinger', 'E-post', 'Mobil', 'Kjønn', 'Innmeldt', 'Fødselsdato', 'Postnr', 'Poststed', 'Oppmøter'];
  const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [cols.map(esc).join(',')];
  for (const m of members) {
    const g = m.grading;
    lines.push([
      m.fornavn, m.etternavn, m.kategori, m.medlemstype,
      g.current.belt, g.current.stripes, g.current.since,
      g.history.length > 1 ? g.history[g.history.length - 2].date : '',
      g.history.length, m.epost, m.mobil, m.kjonn,
      m.innmeldingsdato || '', m.fodselsdato || '', m.postnr, m.poststed, m.oppmote.checkins,
    ].map(esc).join(','));
  }
  return '\ufeff' + lines.join('\r\n');
}
// Long-format grading log: one row per grading event
function gradingLogToCSV(members) {
  const cols = ['Medlem', 'Kategori', 'Dato', 'Hendelse', 'Belte', 'Striper', 'Gradert av', 'Notat'];
  const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [cols.map(esc).join(',')];
  for (const m of members) {
    for (const e of m.grading.history) {
      lines.push([m.navn, m.kategori, e.date,
        e.kind === 'innmelding' ? 'Innmeldt' : e.kind === 'belte' ? 'Nytt belte' : e.kind === 'stripe' ? 'Stripe' : 'Justering',
        e.belt, e.stripes, e.by || '', e.note || ''].map(esc).join(','));
    }
  }
  return '\ufeff' + lines.join('\r\n');
}
function downloadText(filename, text, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 100);
}

Object.assign(window, { MembersProvider, useMembers, membersToCSV, gradingLogToCSV, downloadText, diffRoster });
