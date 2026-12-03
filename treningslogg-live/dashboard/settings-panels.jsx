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
  const { trenere, members, actions } = useMembers();
  const [navn, setNavn] = useSt('');
  const [kobling, setKobling] = useSt('');
  const [logger, setLogger] = useSt(true);
  const [graderer, setGraderer] = useSt(true);
  const [busy, setBusy] = useSt(false);
  const [msg, setMsg] = useSt('');

  if (!Array.isArray(trenere)) return (
    <div className="dim" style={{ fontSize: 12, lineHeight: 1.6 }}>
      Trenerlista krever oppdatert Code.gs i Apps Script (ny versjon).
    </div>
  );
  const { alle } = trenerOversikt(trenere);
  // Barn er maskert (bare fornavn), så de kan ikke velges som trener.
  const voksne = (members || []).filter(m => !m.minor)
    .sort((a, b) => String(a.navn).localeCompare(String(b.navn), 'nb'));
  const medlem = id => (members || []).find(m => String(m.id) === String(id));
  const opptatt = id => alle.some(t => t.memberId && String(t.memberId) === String(id));

  function lagre(t, felt, verdi) {
    setBusy(true); setMsg('');
    actions.lagreTrener({ ...t, [felt]: verdi })
      .catch(e => setMsg('Kunne ikke lagre: ' + e.message))
      .then(() => setBusy(false));
  }
  function slett(t) {
    if (!window.confirm(`Slette ${t.name} fra trenerlista?\n\nNavnet blir stående i økter og graderinger som allerede er ført.`)) return;
    setBusy(true); setMsg('');
    actions.slettTrener(t)
      .then(() => setMsg(`${t.name} er slettet fra lista.`))
      .catch(e => setMsg(/unknown action/i.test(e.message)
        ? 'Sletting krever oppdatert Code.gs i Apps Script (ny versjon).' : 'Kunne ikke slette: ' + e.message))
      .then(() => setBusy(false));
  }
  // Velges et medlem før navnet er skrevet, fylles navnet inn fra registeret.
  function velgNy(id) {
    setKobling(id);
    const m = medlem(id);
    if (m && !navn.trim()) setNavn(m.navn);
  }
  function leggTil() {
    const n = navn.trim();
    if (!n) { setMsg('Skriv inn et navn eller velg et medlem.'); return; }
    if (alle.some(t => t.name.trim().toLowerCase() === n.toLowerCase())) { setMsg(`${n} står allerede i lista.`); return; }
    setBusy(true); setMsg('');
    actions.lagreTrener({ name: n, active: logger, graderer, memberId: kobling })
      .then(() => { setNavn(''); setKobling(''); setLogger(true); setGraderer(true); setMsg(`${n} er lagt til.`); })
      .catch(e => setMsg('Kunne ikke lagre: ' + e.message))
      .then(() => setBusy(false));
  }
  const boks = (t, felt, tekst) => (
    <label className="tr-boks">
      <input type="checkbox" checked={!!t[felt]} disabled={!isStyre || busy}
        onChange={e => lagre(t, felt, e.target.checked)} aria-label={tekst + ': ' + t.name} /> {tekst}
    </label>
  );
  const valg = (valgt) => (
    <>
      <option value="">Ikke koblet til medlem</option>
      {valgt && !medlem(valgt) && <option value={valgt}>Medlemmet finnes ikke lenger</option>}
      {voksne.map(m => <option key={m.id} value={m.id} disabled={String(m.id) !== String(valgt) && opptatt(m.id)}>{m.navn}</option>)}
    </>
  );

  return (
    <>
      <div className="dim" style={{ fontSize: 12, lineHeight: 1.6, marginBottom: 12 }}>
        <strong>Logger økter</strong>: kan velges når økter føres i kalenderen og trener-appen.
        <strong> Graderer</strong>: kan velges som «Gradert av». <strong>Medlem</strong>: hvem i registeret
        treneren er. En gjesteinstruktør kan også skrives inn direkte i graderingen under «Annen …».
      </div>
      {!alle.length && <div className="dim" style={{ fontSize: 12.5, padding: '10px 0' }}>Ingen trenere er lagt inn ennå.</div>}
      <div className="tr-liste">
        {alle.map(t => (
          <div className="tr-rad" key={t.id || t.name} style={{ opacity: (t.active || t.graderer) ? 1 : 0.6 }}>
            <span className="tr-navn">{t.name}</span>
            <select className="tr-medlem" value={t.memberId || ''} disabled={!isStyre || busy}
              aria-label={'Medlem: ' + t.name} onChange={e => lagre(t, 'memberId', e.target.value)}>
              {valg(t.memberId)}
            </select>
            {boks(t, 'active', 'Logger økter')}
            {boks(t, 'graderer', 'Graderer')}
            {isStyre && <button className="btn ghost sm tr-slett" disabled={busy} onClick={() => slett(t)} aria-label={'Slett ' + t.name}>Slett</button>}
          </div>
        ))}
      </div>
      {isStyre ? (
        <div style={{ marginTop: 16 }}>
          <div className="fld"><span>Ny trener</span></div>
          <div className="tr-rad tr-ny">
            <input className="tr-navn" value={navn} maxLength={80} placeholder="Fornavn Etternavn" aria-label="Navn på ny trener"
              onChange={e => setNavn(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') leggTil(); }} />
            <select className="tr-medlem" value={kobling} aria-label="Medlem for ny trener" onChange={e => velgNy(e.target.value)}>
              {valg(kobling)}
            </select>
            <label className="tr-boks"><input type="checkbox" checked={logger} onChange={e => setLogger(e.target.checked)} /> Logger økter</label>
            <label className="tr-boks"><input type="checkbox" checked={graderer} onChange={e => setGraderer(e.target.checked)} /> Graderer</label>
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

/* Historiske tall — status. Oppmøte 2023–april 2026, kohorter, avgang pr.
   år og priser lå i kpis.json i det offentlige repoet. De ble flyttet til
   arket dash_historikk (kontrollert identisk), og fila er slettet. */
function HistorikkPanel() {
  const [status, setStatus] = useSt(null);
  useStEffect(() => {
    DASH_API.fetchHistorikk()
      .then(h => setStatus(h && h.data ? { ok: true, oppdatert: h.oppdatert } : { feil: 'arket dash_historikk er tomt' }))
      .catch(e => setStatus({ feil: e.message }));
  }, []);
  if (!status) return <div className="dim" style={{ fontSize: 12 }}>Sjekker …</div>;
  return (
    <div style={{ fontSize: 12.5, lineHeight: 1.6 }}>
      {status.ok
        ? <>Leses fra <strong style={{ color: 'var(--green-ink)' }}>Sheets</strong> (arket dash_historikk), lagret {fmtDate(status.oppdatert)}.</>
        : <strong style={{ color: 'var(--coral-ink)' }}>Fant ikke de historiske tallene: {status.feil}.</strong>}
      <div className="dim" style={{ fontSize: 12, marginTop: 6 }}>
        Oppmøte 2023–april 2026, kohorter, avgang pr. år og prisfordeling. Lå tidligere i en fil i det offentlige repoet.
      </div>
    </div>
  );
}

Object.assign(window, { TerskelSkjema, SnapshotPanel, HendelsePanel, TrenerPanel, HistorikkPanel, TERSKEL_FELT, tersklerFra });
