/* Innstillinger — driftsterskler og hendelser.

   Lå som modal bak ⚙ i topplinja. Nå er panelene seksjoner i Data-fanen,
   der resten av «drift» bor (import, avstemming, om dataene) — ⚙ lenker dit.

   Tersklene for «I dag»-listene lå i Tweaks-panelet, altså i hver enkelt
   nettleser: to trenere så to forskjellige lister, og ingen visste hvilke
   tall som gjaldt. Nå ligger de i dash_settings (Sheets) og leses av alle.

   Tilgang: ALLE kan se verdiene — det er selve poenget at tersklene er
   synlige. Bare styre (isStyre) ser lagre-knappen, og proxyen
   (functions/api.js, STYRE_HANDLINGER) avviser lagring fra andre.

   Bruker globale useMembers, HENDELSE_TYPER, HENDELSE_FARGE, fmtN, fmtDate. */
const { useState: useSt, useEffect: useStEffect } = React;

// Siste skanse hvis verken Sheets eller api.js svarer. Speiler
// SETTING_DEFAULTS i api.js og DASH_SETTING_DEFAULTS i Code.gs.
const TERSKEL_STANDARD = Object.assign({
  stilleUker: 3, introUker: 2, fallendeMinPrev4: 3,
}, GRAD_TERSKEL_STANDARD);
// Graderingstersklene vises som en tabell: stripe/belte × voksne/barn.
const GRAD_RADER = [
  { type: 'stripe', navn: 'Stripe', hint: 'regnes fra siste stripe eller belte · bare hvitt belte og juniorbelter' },
  { type: 'belte', navn: 'Belte', hint: 'regnes fra siste beltegradering' },
];
const GRAD_KOLONNER = [{ hvem: 'Voksen', navn: 'Voksne' }, { hvem: 'Barn', navn: 'Barn' }];
const GRAD_NOKLER = Object.keys(GRAD_TERSKEL_STANDARD);
function tersklerFra(v) {
  const u = {};
  TERSKEL_FELT.map(f => f.key).concat(GRAD_NOKLER).forEach(k => {
    const n = Number((v || {})[k]);
    u[k] = isNaN(n) || !n ? TERSKEL_STANDARD[k] : n;
  });
  return u;
}
// Felt-etikettene. Rekkefølgen her er rekkefølgen i skjemaet.
const TERSKEL_FELT = [
  { key: 'stilleUker', label: 'Stille etter', unit: 'uker',
    hint: 'Medlem som ikke er sett på så lenge havner i «Stille medlemmer».' },
  { key: 'introUker', label: 'Intro-oppfølging etter', unit: 'uker',
    hint: 'Introdeltaker som ikke har møtt på så lenge trenger en telefon.' },
  { key: 'fallendeMinPrev4', label: 'Fallende oppmøte — fra', unit: 'oppmøter',
    hint: 'Hvor mange oppmøter i de forrige fire ukene før et fall teller. '
      + 'Lavere terskel gir flere rader, men også mer støy.' },
];

function TerskelSkjema({ isStyre, settings, brukerStandard }) {
  const { actions } = useMembers();
  // settings kan mangle helt hvis nettleseren sitter med en gammel cachet
  // api.js (script-tag og Babel-fetch caches ulikt). Da skal skjemaet vise
  // standardverdier, ikke krasje på første felt.
  const verdier = settings || {};
  const [utkast, setUtkast] = useSt(() => tersklerFra(verdier));
  const [lagrer, setLagrer] = useSt(false);
  const [msg, setMsg] = useSt('');
  // Rekker noen å åpne ⚙ før Sheets har svart, står utkastet med
  // standardverdier. Synk det når tersklene faktisk kommer inn (og etter
  // lagring, som også gir et nytt settings-objekt).
  useStEffect(() => { setUtkast(tersklerFra(verdier)); }, [settings]);
  const lagret = tersklerFra(verdier);
  const endret = TERSKEL_FELT.map(f => f.key).concat(GRAD_NOKLER).some(k => Number(utkast[k]) !== Number(lagret[k]));
  const sett = (k, v) => setUtkast(u => ({ ...u, [k]: v === '' ? '' : Number(v) }));

  function lagre() {
    setLagrer(true); setMsg('');
    actions.saveSettings(utkast)
      .then(() => setMsg('Lagret. Gjelder for alle som åpner dashboardet.'))
      .catch(e => setMsg('Kunne ikke lagre: ' + e.message))
      .then(() => setLagrer(false));
  }

  return (
    <>
      {brukerStandard && (
        <div className="dim" style={{ fontSize: 12, lineHeight: 1.6, marginBottom: 14, color: 'var(--coral-ink)' }}>
          Fikk ikke lest tersklene fra Sheets — viser standardverdier. Kjør
          <code style={{ margin: '0 4px' }}>_setupDashSheets</code>
          i Apps Script hvis arket <code>dash_settings</code> mangler.
        </div>
      )}
      <div className="dim" style={{ fontSize: 12, lineHeight: 1.6, marginBottom: 16 }}>
        Tersklene styrer hvem som havner i listene under «I dag». De ligger i
        Sheets, så alle trenere ser de samme listene.
      </div>
      {TERSKEL_FELT.map(f => (
        <label className="fld" key={f.key}>
          <span>{f.label} <span className="opt">({f.unit})</span></span>
          <input type="number" min={1} value={utkast[f.key]} disabled={!isStyre}
            onChange={e => sett(f.key, e.target.value)} />
          <span className="dim" style={{ fontSize: 11, lineHeight: 1.5 }}>{f.hint}</span>
        </label>
      ))}

      <div className="fld" style={{ marginTop: 4 }}>
        <span>Graderingsklar <span className="opt">(oppmøter og måneder siden forrige)</span></span>
        <div className="grad-terskler">
          <span />
          {GRAD_KOLONNER.map(k => <span key={k.hvem} className="gt-kol">{k.navn}</span>)}
          {GRAD_RADER.map(r => (
            <React.Fragment key={r.type}>
              <span className="gt-rad"><strong>{r.navn}</strong><span className="dim">{r.hint}</span></span>
              {GRAD_KOLONNER.map(k => (
                <span key={k.hvem} className="gt-celle">
                  <label><input type="number" min={1} disabled={!isStyre} aria-label={`${r.navn} ${k.navn} oppmøter`}
                    value={utkast[r.type + k.hvem + 'Oppmote']} onChange={e => sett(r.type + k.hvem + 'Oppmote', e.target.value)} /> oppmøter</label>
                  <label><input type="number" min={1} disabled={!isStyre} aria-label={`${r.navn} ${k.navn} måneder`}
                    value={utkast[r.type + k.hvem + 'Mnd']} onChange={e => sett(r.type + k.hvem + 'Mnd', e.target.value)} /> mnd</label>
                </span>
              ))}
            </React.Fragment>
          ))}
        </div>
        <span className="dim" style={{ fontSize: 11, lineHeight: 1.5 }}>
          Begge kravene må være oppfylt. Den som er klar for belte, vises ikke i tillegg som stripekandidat.
          Barn = juniorbelte, eller hvitt belte og under 16 / junior / knøtte. Sortbelte er holdt utenfor.
        </span>
      </div>
      {isStyre ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn primary sm" disabled={lagrer || !endret} onClick={lagre}>Lagre terskler</button>
          {endret && <span className="dim" style={{ fontSize: 11 }}>ulagrede endringer</span>}
        </div>
      ) : (
        <div className="dim" style={{ fontSize: 11.5, lineHeight: 1.6 }}>
          Bare styret kan endre tersklene. Si fra hvis en liste er for lang
          eller for kort — det er som regel terskelen, ikke medlemmene.
        </div>
      )}
      {msg && <div className="dim" style={{ fontSize: 12, marginTop: 10 }}>{msg}</div>}
    </>
  );
}

// Ukentlige aggregater. Historikken starter ved første kjøring — det finnes
// ingen tilbakefylling, for tallene for forrige uke er ikke lenger utledbare
// når registeret først er overskrevet.
function SnapshotPanel({ isStyre }) {
  const { actions } = useMembers();
  const [snaps, setSnaps] = useSt(null);
  const [busy, setBusy] = useSt(false);
  const [msg, setMsg] = useSt('');
  const last = () => actions.fetchSnapshots().then(setSnaps).catch(() => setSnaps([]));
  useStEffect(() => { last(); }, []);
  const siste = snaps && snaps.length ? snaps[snaps.length - 1] : null;

  function taNa() {
    setBusy(true); setMsg('');
    actions.snapshotNow()
      .then(r => { setMsg('Snapshot lagret for ' + r.uke + '.'); return last(); })
      .catch(e => setMsg('Kunne ikke ta snapshot: ' + e.message))
      .then(() => setBusy(false));
  }

  return (
    <div style={{ marginTop: 22, paddingTop: 16, borderTop: '1px solid var(--line)' }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>Ukentlig snapshot</div>
      <div className="dim" style={{ fontSize: 11.5, lineHeight: 1.6, marginBottom: 10 }}>
        Én rad pr. uke med aggregater (aktive, fordelinger, listelengder) —
        ingen navn, ingen økonomi. Skrives automatisk mandag morgen.
        {snaps == null ? ' Laster …'
          : siste ? ` Siste: ${siste.uke} · ${fmtN(snaps.length)} ${snaps.length === 1 ? 'uke' : 'uker'} lagret.`
            : ' Ingen snapshots ennå — historikken starter ved første kjøring.'}
      </div>
      {isStyre && (
        <button className="btn outline sm" disabled={busy} onClick={taNa}>Ta snapshot nå</button>
      )}
      {msg && <div className="dim" style={{ fontSize: 11.5, marginTop: 8 }}>{msg}</div>}
    </div>
  );
}

function HendelsePanel({ isStyre }) {
  const { events, actions } = useMembers();
  const [dato, setDato] = useSt(() => new Date().toISOString().slice(0, 10));
  const [type, setType] = useSt('arrangement');
  const [tittel, setTittel] = useSt('');
  const [notat, setNotat] = useSt('');
  const [busy, setBusy] = useSt(false);
  const [msg, setMsg] = useSt('');
  const liste = (events || []).slice().reverse();

  function leggTil() {
    if (!dato || !tittel.trim()) { setMsg('Dato og tittel må fylles ut.'); return; }
    setBusy(true); setMsg('');
    actions.addEvent({ dato, type, tittel: tittel.trim(), notat: notat.trim() })
      .then(() => { setTittel(''); setNotat(''); setMsg('Lagt til.'); })
      .catch(e => setMsg('Kunne ikke lagre: ' + e.message))
      .then(() => setBusy(false));
  }
  function slett(id) {
    setBusy(true);
    actions.deleteEvent(id).catch(e => setMsg('Kunne ikke slette: ' + e.message)).then(() => setBusy(false));
  }

  return (
    <>
      <div className="dim" style={{ fontSize: 12, lineHeight: 1.6, marginBottom: 14 }}>
        Hendelser vises som loddrette markører på «Klubbens puls». Et fall i
        uke 8 betyr noe helt annet når det står «vinterferie» der.
      </div>
      {isStyre && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label className="fld">
              <span>Dato</span>
              <input type="date" value={dato} onChange={e => setDato(e.target.value)} />
            </label>
            <label className="fld">
              <span>Type</span>
              <select value={type} onChange={e => setType(e.target.value)}>
                {HENDELSE_TYPER.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          </div>
          <label className="fld">
            <span>Tittel</span>
            <input value={tittel} maxLength={120} placeholder="Vinterferie"
              onChange={e => setTittel(e.target.value)} />
          </label>
          <label className="fld">
            <span>Notat <span className="opt">(valgfritt)</span></span>
            <input value={notat} maxLength={500} onChange={e => setNotat(e.target.value)} />
          </label>
          <button className="btn primary sm" disabled={busy} onClick={leggTil}>Legg til hendelse</button>
          {msg && <div className="dim" style={{ fontSize: 12, marginTop: 10 }}>{msg}</div>}
        </>
      )}
      <div style={{ marginTop: 18 }}>
        {liste.length === 0 ? (
          <div className="dim" style={{ fontSize: 12 }}>Ingen hendelser registrert ennå.</div>
        ) : liste.map(e => (
          <div key={e.id} style={{ display: 'flex', alignItems: 'baseline', gap: 10,
            padding: '8px 0', borderBottom: '1px solid var(--line)', fontSize: 12.5 }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', flex: '0 0 auto',
              background: HENDELSE_FARGE[e.type] || HENDELSE_FARGE.annet }} />
            <span style={{ flex: 1, minWidth: 0 }}>
              <strong>{e.tittel || '(uten tittel)'}</strong>
              <span className="dim" style={{ marginLeft: 6, fontSize: 11 }}>{e.type}</span>
              {e.notat && <div className="dim" style={{ fontSize: 11 }}>{e.notat}</div>}
            </span>
            <span className="dim" style={{ whiteSpace: 'nowrap', fontSize: 11.5 }}>{fmtDate(e.dato)}</span>
            {isStyre && <button className="btn ghost xs" disabled={busy} onClick={() => slett(e.id)}>Slett</button>}
          </div>
        ))}
      </div>
    </>
  );
}

/* Trenere — felles liste i trainers-arket. «Logger økter» styrer hvem som
   kan velges når økter føres (kalenderen og trener-appen), «Graderer» hvem
   som kan stå som «Gradert av». Ingen sletting: den som slutter, slås av, og
   navnet står fortsatt på gamle økter og graderinger. Styret endrer. */
function TrenerPanel({ isStyre }) {
  const { trenere, actions } = useMembers();
  const [navn, setNavn] = useSt('');
  const [logger, setLogger] = useSt(true);
  const [graderer, setGraderer] = useSt(true);
  const [busy, setBusy] = useSt(false);
  const [msg, setMsg] = useSt('');

  if (!Array.isArray(trenere)) return (
    <div className="dim" style={{ fontSize: 12, lineHeight: 1.6 }}>
      Trenerlista krever oppdatert Code.gs i Apps Script (ny versjon). Til da brukes standardlista i graderingen.
    </div>
  );
  const { alle } = trenerOversikt(trenere);

  function lagre(t, felt, verdi) {
    setBusy(true); setMsg('');
    actions.lagreTrener({ ...t, [felt]: verdi })
      .catch(e => setMsg('Kunne ikke lagre: ' + e.message))
      .then(() => setBusy(false));
  }
  function leggTil() {
    const n = navn.trim();
    if (!n) { setMsg('Skriv inn et navn.'); return; }
    if (alle.some(t => t.name.trim().toLowerCase() === n.toLowerCase())) { setMsg(`${n} står allerede i lista.`); return; }
    setBusy(true); setMsg('');
    actions.lagreTrener({ name: n, active: logger, graderer })
      .then(() => { setNavn(''); setLogger(true); setGraderer(true); setMsg(`${n} er lagt til.`); })
      .catch(e => setMsg('Kunne ikke lagre: ' + e.message))
      .then(() => setBusy(false));
  }
  const boks = (t, felt) => (
    <input type="checkbox" checked={!!t[felt]} disabled={!isStyre || busy}
      onChange={e => lagre(t, felt, e.target.checked)} aria-label={(felt === 'active' ? 'Logger økter: ' : 'Graderer: ') + t.name} />
  );

  return (
    <>
      <div className="dim" style={{ fontSize: 12, lineHeight: 1.6, marginBottom: 12 }}>
        <strong>Logger økter</strong>: kan velges når økter føres i kalenderen og trener-appen.
        <strong> Graderer</strong>: kan velges som «Gradert av». En gjesteinstruktør kan også
        skrives inn direkte i graderingen under «Annen …».
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 80px', gap: '0 10px', alignItems: 'center', fontSize: 12.5 }}>
        <span className="dim" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.1em' }}>Navn</span>
        <span className="dim" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.1em', textAlign: 'center' }}>Logger økter</span>
        <span className="dim" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.1em', textAlign: 'center' }}>Graderer</span>
        {alle.map(t => (
          <React.Fragment key={t.name}>
            <span style={{ padding: '7px 0', borderTop: '1px solid var(--line)', opacity: (t.active || t.graderer) ? 1 : 0.5 }}>{t.name}</span>
            <span style={{ padding: '7px 0', borderTop: '1px solid var(--line)', textAlign: 'center' }}>{boks(t, 'active')}</span>
            <span style={{ padding: '7px 0', borderTop: '1px solid var(--line)', textAlign: 'center' }}>{boks(t, 'graderer')}</span>
          </React.Fragment>
        ))}
      </div>
      {isStyre ? (
        <div style={{ marginTop: 16 }}>
          <label className="fld">
            <span>Ny trener</span>
            <input value={navn} maxLength={80} placeholder="Fornavn Etternavn"
              onChange={e => setNavn(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') leggTil(); }} />
          </label>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5 }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={logger} onChange={e => setLogger(e.target.checked)} /> Logger økter
            </label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={graderer} onChange={e => setGraderer(e.target.checked)} /> Graderer
            </label>
            <button className="btn primary sm" disabled={busy || !navn.trim()} onClick={leggTil}>Legg til</button>
          </div>
        </div>
      ) : (
        <div className="dim" style={{ fontSize: 11.5, marginTop: 12 }}>Bare styret kan endre lista.</div>
      )}
      {msg && <div className="dim" style={{ fontSize: 12, marginTop: 10 }}>{msg}</div>}
    </>
  );
}

/* Historiske tall — flytting av kpis.json til Sheets.
   kpis.json (oppmøte 2023–april 2026, kohorter, avgang pr. år, priser) lå i
   det offentlige repoet. Her kopieres den til arket dash_historikk, og
   kopien kontrolleres mot fila. Når kontrollen viser «identisk», kan fila
   slettes fra repoet (egen PR) — dashboardet leser da bare fra Sheets. */
function HistorikkPanel({ isStyre }) {
  const [status, setStatus] = useSt(null);   // { sheets, fil, lik } | { feil }
  const [busy, setBusy] = useSt(false);
  const [msg, setMsg] = useSt('');
  const lik = (a, b) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

  function sjekk() {
    return Promise.all([
      DASH_API.fetchHistorikk().catch(e => ({ _feil: e.message })),
      DASH_API.fetchKpisFil().catch(() => null),
    ]).then(([h, fil]) => {
      if (h && h._feil) { setStatus({ feil: h._feil }); return; }
      setStatus({ sheets: h, fil, lik: lik(h && h.data, fil) });
    });
  }
  useStEffect(() => { sjekk(); }, []);

  function flytt() {
    setBusy(true); setMsg('');
    DASH_API.fetchKpisFil()
      .then(fil => DASH_API.saveHistorikk(fil).then(() => DASH_API.fetchHistorikk()).then(h => {
        if (!lik(h && h.data, fil)) throw new Error('kopien i Sheets er ikke identisk med fila — fila beholdes, prøv igjen');
        setMsg('Kopiert og kontrollert: Sheets er identisk med fila.');
      }))
      .catch(e => setMsg('Kunne ikke flytte: ' + e.message))
      .then(sjekk).then(() => setBusy(false));
  }

  if (!status) return <div className="dim" style={{ fontSize: 12 }}>Sjekker …</div>;
  if (status.feil) return (
    <div className="dim" style={{ fontSize: 12, lineHeight: 1.6 }}>
      Krever oppdatert Code.gs i Apps Script (ny versjon). Til da leses historikken fra fila i repoet.
    </div>
  );
  const { sheets, fil } = status;
  const rad = (etikett, verdi) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '7px 0', borderTop: '1px solid var(--line)', fontSize: 12.5 }}>
      <span className="dim">{etikett}</span><span style={{ textAlign: 'right' }}>{verdi}</span>
    </div>
  );
  return (
    <>
      <div className="dim" style={{ fontSize: 12, lineHeight: 1.6, marginBottom: 12 }}>
        Oppmøte 2023–april 2026, kohorter, avgang pr. år og prisfordeling lå i en fil i det offentlige
        repoet. Her flyttes de til Sheets, og kopien kontrolleres mot fila før fila slettes.
      </div>
      {rad('Leses fra', sheets ? <strong style={{ color: 'var(--green-ink)' }}>Sheets</strong> : <strong style={{ color: 'var(--coral-ink)' }}>Fila i repoet</strong>)}
      {rad('I Sheets', sheets ? `lagret ${fmtDate(sheets.oppdatert)}` : 'ikke flyttet ennå')}
      {rad('Fila i repoet', fil ? 'finnes' : 'slettet')}
      {sheets && fil && rad('Kontroll', status.lik
        ? <strong style={{ color: 'var(--green-ink)' }}>Identisk ✓ — fila kan slettes</strong>
        : <strong style={{ color: 'var(--coral-ink)' }}>Ikke identisk — flytt på nytt</strong>)}
      {isStyre && fil && (!sheets || !status.lik) && (
        <button className="btn primary sm" style={{ marginTop: 14 }} disabled={busy} onClick={flytt}>
          {busy ? 'Flytter …' : (sheets ? 'Flytt til Sheets på nytt' : 'Flytt til Sheets')}
        </button>
      )}
      {!isStyre && !sheets && <div className="dim" style={{ fontSize: 11.5, marginTop: 12 }}>Bare styret kan flytte.</div>}
      {msg && <div className="dim" style={{ fontSize: 12, marginTop: 10 }}>{msg}</div>}
    </>
  );
}

Object.assign(window, { TerskelSkjema, SnapshotPanel, HendelsePanel, TrenerPanel, HistorikkPanel, TERSKEL_FELT, tersklerFra });
