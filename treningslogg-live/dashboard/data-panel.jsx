/* Data-panelet — ett sted for alle importer og eksporter.

   Bakgrunn: de ni import/eksport-handlingene lå spredt over fire faner, og
   oppmøte-importen lå nederst under en overskrift som het noe helt annet.
   Panelet samler dem. De kontekstuelle knappene står igjen der de er — det er
   praktisk å importere økonomi mens man står i Økonomi-fanen — så dette er
   ikke en erstatning, men stedet man finner alt når man ikke husker hvor det lå.

   Ingen ny fane: dashboardet har allerede ni, og import/eksport er noe man
   GJØR, ikke et sted man ser på. */
const { useState: useDp, useEffect: useDpEffect } = React;

// Importkildene, i den rekkefølgen de henger sammen i praksis.
const DP_KILDER = [
  // skriveStyre: alle ser ferskheten, men bare styret kan importere —
  // importen overskriver registeret og graderingshistorikken, og /api
  // avviser den for andre (functions/api.js).
  { key:'roster',  navn:'Medlemmer',    meta:'rosterImportedAt', skriveStyre:true,
    fil:'Spond-eksport (.xlsx / .csv)', teller:m=>m.rosterCount && m.rosterCount+' medl.' },
  { key:'oppmote', navn:'Oppmøte',      meta:'attendanceImportedAt',
    fil:'Spond ukesoppmøte (.xlsx)', teller:()=>'' },
  // Eldre perioder (før oppmøtet lå i Sheets) — til historikken pr. medlem.
  { key:'historikk', navn:'Oppmøtehistorikk', meta:'attHistorikkImportedAt', skriveStyre:true,
    fil:'Spond-rutenett for eldre perioder (.xlsx)', teller:m=>m.attHistorikkRader && fmtN(Number(m.attHistorikkRader))+' rader' },
  { key:'okonomi', navn:'Økonomi',      meta:'okonomiImportedAt', styre:true,
    fil:'Spond betalinger (.xlsx)', teller:m=>m.okonomiMonths && m.okonomiMonths+' mnd' },
  { key:'vipps',   navn:'Vipps-utsalg', meta:'vippsImportedAt', styre:true,
    fil:'Vipps oppgjør + salgsrapport', teller:()=>'' },
  // Grunnlaget for churn og «nye medlemmer». Én rad pr. person; nåværende
  // medlemmer holdes utenfor churn (Code.gs, dashDepartedStats).
  { key:'utmeldinger', navn:'Tidligere medlemmer', meta:'utmeldingerImportedAt', skriveStyre:true,
    fil:'Spond utmeldinger (.csv / .xlsx)', teller:m=>m.utmeldingerCount && m.utmeldingerCount+' pers.' },
];

function dpDager(v){
  const t=v? new Date(v).getTime() : NaN;
  return isNaN(t)? null : Math.floor((Date.now()-t)/86400000);
}
function dpNivaa(d){ return d==null? 'old' : d<=7? 'fresh' : d<=21? 'stale' : 'old'; }
function dpFarge(n){ return n==='fresh'? 'var(--green)' : n==='stale'? 'var(--amber)' : 'var(--coral)'; }

function DataPanel({ onClose, members, live, departed, meta, okonomi, kpis, isStyre, terskler }){
  const [fane, setFane]=useDp('eksport');
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={e=>e.stopPropagation()} style={{width:720, maxWidth:'100%'}}>
        <div className="modal-head">
          <div><div className="modal-kicker">Data</div>
            <div className="modal-title">Import og eksport</div></div>
          <button className="icon-btn" onClick={onClose} aria-label="Lukk">✕</button>
        </div>
        <div style={{display:'flex', gap:6, marginBottom:16}}>
          {[['eksport','Eksporter'],['import','Importer']].map(([id,l])=>(
            <button key={id} className={'chip'+(fane===id?' active':'')} onClick={()=>setFane(id)}>{l}</button>
          ))}
        </div>
        {fane==='import'
          ? <ImportOversikt meta={meta} isStyre={isStyre}/>
          : <Rapportbygger members={members} live={live} departed={departed} okonomi={okonomi}
              kpis={kpis} isStyre={isStyre} terskler={terskler}/>}
      </div>
    </div>
  );
}

/* ---------- Importer ---------- */
function ImportOversikt({ meta, isStyre }){
  const [apen, setApen]=useDp(null);
  const m=meta||{};
  const kilder=DP_KILDER.filter(k => !k.styre || isStyre);
  return (
    <div className="dlg-body">
      <div className="dim" style={{fontSize:12, lineHeight:1.7, marginBottom:14}}>
        Prikken viser hvor ferskt grunnlaget er — grønn under en uke, gul under tre, rød eldre.
        En kilde som henger etter er som regel grunnen til at tall i dashboardet står stille.
      </div>
      <table className="t">
        <tbody>
          {kilder.map(k=>{
            const v=m[k.meta];
            const d=dpDager(v);
            const farge=dpFarge(dpNivaa(d));
            const ant=v? k.teller(m) : '';
            return (
              <tr key={k.key}>
                <td style={{width:22}}>
                  <span style={{display:'inline-block',width:8,height:8,borderRadius:'50%',background:farge}}/>
                </td>
                <td>
                  <strong>{k.navn}</strong>
                  <div className="dim" style={{fontSize:11}}>{k.fil}</div>
                </td>
                <td className="dim" style={{fontSize:11, whiteSpace:'nowrap'}}>
                  {v ? <>{new Date(v).toLocaleDateString('nb-NO',{day:'numeric',month:'short'})}
                        {' · '}{d===0?'i dag':d+' dager siden'}{ant?` · ${ant}`:''}</>
                     : <span style={{color:'var(--coral-ink)'}}>aldri importert</span>}
                </td>
                <td style={{textAlign:'right', whiteSpace:'nowrap'}}>
                  {k.skriveStyre && !isStyre
                    ? <span className="dim" style={{fontSize:11.5}}>Kun styret</span>
                    : <button className="btn outline sm" onClick={()=>setApen(k.key)}>Importer</button>}
                  {k.key==='oppmote' &&
                    <button className="btn ghost sm" style={{marginLeft:6}} onClick={()=>setApen('rydd')}>Rydd opp</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="dim" style={{fontSize:11, marginTop:14, lineHeight:1.7}}>
        Knappene finnes fortsatt i sine egne faner også — Medlemmer, Oppmøte og Økonomi.
        Dette er samlesiden, ikke en erstatning.
      </div>
      {apen==='roster'  && <ImportModal onClose={()=>setApen(null)}/>}
      {apen==='oppmote' && <AttendanceImportModal onClose={()=>setApen(null)}/>}
      {apen==='historikk' && <HistorikkOppmoteModal onClose={()=>setApen(null)}/>}
      {apen==='rydd'    && <CleanupModal onClose={()=>setApen(null)} onDone={()=>{}}/>}
      {apen==='okonomi' && <OkonomiImportModal onClose={()=>setApen(null)}/>}
      {apen==='vipps'   && <VippsImportModal onClose={()=>setApen(null)} onSaved={()=>{}}/>}
      {apen==='utmeldinger' && <UtmeldingerImportModal onClose={()=>setApen(null)}/>}
    </div>
  );
}

/* ---------- Eksporter: rapportbyggeren ----------
   Hovedvalgene er forhåndsvalg og periode. Seksjonslista ligger bak
   «Tilpass innhold», gruppert etter tema. Medlemsrapporten er en modus:
   interne seksjoner er låst der, så interne data ikke kan havne hos
   medlemmene ved en feil. */
const DP_TEKST_NOKKEL='rapport-tekster';
const DP_PERIODER_HOVED = [['forrige','Forrige måned'], ['denne','Denne måneden'], ['tre','Siste 3 mnd']];
const DP_PERIODER_MER = [['seks','Siste 6 mnd'], ['iaar','Hittil i år'], ['ifjor','I fjor'], ['egen','Egendefinert']];
const DP_GRUPPER = ['Medlemsbrev','Aktivitet','Innhold','Gradering','Oppfølging','Økonomi','Medlemmer'];
const DP_ETIKETT = {fontSize:11, textTransform:'uppercase', letterSpacing:'.12em', color:'var(--text-mut)', marginBottom:7};

// ⓘ som viser forklaringen ved trykk — hover finnes ikke på mobil.
function DpInfo({ children }){
  const [apen, setApen]=useDp(false);
  return (
    <>
      <button type="button" onClick={()=>setApen(v=>!v)} aria-expanded={apen} aria-label="Forklaring"
        style={{border:'none', background:'none', cursor:'pointer', color:'var(--text-mut)', fontSize:13, padding:'0 4px', lineHeight:1}}>ⓘ</button>
      {apen && <div className="dim" style={{fontSize:11.5, lineHeight:1.6, margin:'4px 0 8px', flexBasis:'100%'}}>{children}</div>}
    </>
  );
}

function Rapportbygger({ members, live, departed, okonomi, kpis, isStyre, terskler }){
  // basis = forhåndsvalget rapporten bygger på; tilpasset = noe er huket av
  // eller på etter at det ble valgt (tittelen beholdes uansett).
  const [basis, setBasis]=useDp('trener');
  const [tilpasset, setTilpasset]=useDp(false);
  const [periode, setPeriode]=useDp('forrige');
  const [egenFra, setEgenFra]=useDp(()=>mrSkyv(new Date().toISOString().slice(0,7), -2));
  const [egenTil, setEgenTil]=useDp(()=>new Date().toISOString().slice(0,7));
  const [valgt, setValgt]=useDp(()=>new Set(RAPPORT_PRESETS.find(x=>x.key==='trener').seksjoner));
  const [visFlere, setVisFlere]=useDp(false);
  const [visMer, setVisMer]=useDp(false);
  const [visTilpass, setVisTilpass]=useDp(false);
  const [visNedlast, setVisNedlast]=useDp(false);
  // Bytte av medlemstype (fra medlemsimporten) — til «intro → medlem».
  const { kategoriBytter } = useMembers();
  const [sessions, setSessions]=useDp(null);
  const [vipps, setVipps]=useDp(null);
  // Kommentaren nederst i medlemsrapporten. Huskes i denne nettleseren
  // (bare en kladd — tom eller blokkert lagring gjør ingenting). Eldre kladd
  // hadde feltet «neste»; den tas med over.
  const [tekster, setTekster]=useDp(()=>{
    try {
      const t=JSON.parse(localStorage.getItem(DP_TEKST_NOKKEL)) || {};
      return { kommentar: t.kommentar!=null ? t.kommentar : (t.neste || '') };
    } catch { return { kommentar:'' }; }
  });
  const endreTekst=v=> setTekster(()=>{
    const n={ kommentar:v };
    try { localStorage.setItem(DP_TEKST_NOKKEL, JSON.stringify(n)); } catch { /* privat modus o.l. */ }
    return n;
  });
  const [feil, setFeil]=useDp('');

  // Øktene og Vipps-tallene hentes ikke av useMembers — de er egne ruter.
  // hentForsok øker ved «Prøv igjen», så effekten kjører på nytt.
  const [hentForsok, setHentForsok]=useDp(0);
  useDpEffect(()=>{
    if(typeof DASH_API.fetchCalendar !== 'function'){ setFeil('Kalender-ruten mangler — last siden på nytt (Ctrl/Cmd+F5).'); return; }
    setFeil('');
    DASH_API.fetchCalendar().then(c => setSessions((c && c.sessions) || []))
      .catch(err => setFeil('Kunne ikke hente øktene: ' + err.message));
  }, [hentForsok]);
  useDpEffect(()=>{
    if(!isStyre || typeof DASH_API.fetchVipps !== 'function'){ setVipps({months:[]}); return; }
    DASH_API.fetchVipps().then(setVipps).catch(()=>setVipps({months:[]}));
  }, [isStyre]);

  const medlemModus = basis==='medlem';
  const seksjonAv = k => RAPPORT_SEKSJONER.find(s => s.key===k);
  // Låst: interne seksjoner i medlemsrapporten.
  const last = s => medlemModus && !!s.intern;

  function velgPreset(pr){
    setBasis(pr.key);
    setTilpasset(false);
    setPeriode(pr.periode);
    setValgt(new Set(pr.seksjoner));
    if(!pr.flere) setVisFlere(false);
  }
  function toggle(s){
    if(last(s)) return;
    setValgt(prev=>{
      const n=new Set(prev);
      if(n.has(s.key)) n.delete(s.key); else n.add(s.key);
      return n;
    });
    setTilpasset(true);
  }

  const p=mrPeriode(periode, egenFra, egenTil);
  const gyldig=mrMndListe(p.fra, p.til).length>0;
  const synlige=RAPPORT_SEKSJONER.filter(s => !s.styre || isStyre);
  // Dobbel sikring: i medlemsmodus sendes aldri en intern seksjon videre.
  const valgte=[...valgt].filter(k => { const s=seksjonAv(k); return s && !last(s); });
  // Kommentaren styres av tekstfeltet, ikke av en avkrysningsboks.
  const iLista=synlige.filter(s => s.key!=='kommentar');
  const antValgt=iLista.filter(s => valgte.includes(s.key)).length;
  const intern=mrErIntern(valgte);
  const pre=RAPPORT_PRESETS.find(x=>x.key===basis);
  const tittel=()=> pre? pre.navn : 'Rapport';
  const filnavn=gyldig ? mrFilnavn(tittel(), { fra:p.fra, til:p.til }, valgte)+'.pdf' : '';
  const klar=gyldig && antValgt>0 && sessions!==null;

  function byggData(){
    return buildRapportData(p.fra, p.til, {
      members, sessions: sessions||[], live, departed, okonomi, vipps, kpis, terskler, tekster, kategoriBytter,
    });
  }
  function lag(){ openRapport(byggData(), valgte, tittel()); }
  // Samme utvalg, samme periode — men som regneark.
  function lagCSV(){ lastNedRapportCSV(byggData(), valgte, tittel()); setVisNedlast(false); }
  function lagXlsx(){ lastNedRapportXlsx(byggData(), valgte, tittel()); setVisNedlast(false); }

  const hoved=RAPPORT_PRESETS.filter(x=>!x.flere), flere=RAPPORT_PRESETS.filter(x=>x.flere);
  const flereAktiv=flere.find(x=>x.key===basis);
  const merAktiv=DP_PERIODER_MER.some(([v])=>v===periode);

  // Seksjonene gruppert etter tema, i fast rekkefølge.
  const grupper=DP_GRUPPER.concat([...new Set(iLista.map(s=>s.gruppe))].filter(g=>!DP_GRUPPER.includes(g)))
    .map(g=>({ g, liste:iLista.filter(s=>s.gruppe===g) })).filter(x=>x.liste.length);
  const merke=(tekst, farge)=> <span style={{fontSize:10.5, marginLeft:6, fontWeight:700, color:farge, whiteSpace:'nowrap'}}>{tekst}</span>;
  const rute=(s)=>{
    const l=last(s);
    return (
      <label key={s.key} title={l? 'Intern seksjon — kan ikke tas med i medlemsrapporten' : ''}
        style={{display:'flex', alignItems:'flex-start', gap:8, padding:'4px 0', fontSize:12.5, cursor:l?'not-allowed':'pointer', opacity:l?0.45:1}}>
        <input type="checkbox" checked={!l && valgt.has(s.key)} disabled={l} onChange={()=>toggle(s)} style={{marginTop:2}}/>
        <span>{s.navn}
          {!s.periode && merke('per i dag', 'var(--blue-ink)')}
          {s.intern && merke(l? 'intern · låst' : 'intern', 'var(--coral-ink)')}</span>
      </label>
    );
  };

  return (
    <div className="dlg-body">
      {feil && <div style={{fontSize:12, color:'var(--coral-ink)', marginBottom:12, display:'flex', gap:10, alignItems:'center', flexWrap:'wrap'}}>
        <span>{feil}</span>
        <button className="btn ghost" style={{fontSize:12, padding:'4px 10px'}} onClick={()=>setHentForsok(n=>n+1)}>Prøv igjen</button>
      </div>}

      <div style={DP_ETIKETT}>Forhåndsvalg</div>
      <div style={{display:'flex', gap:8, flexWrap:'wrap', alignItems:'center', marginBottom: visFlere? 8 : 16}}>
        {hoved.map(x=>(
          <button key={x.key} className={'btn '+(basis===x.key?'primary':'outline')+' sm'}
            title={x.hint} onClick={()=>velgPreset(x)}>{x.knapp || x.navn}</button>
        ))}
        <button className={'btn '+(flereAktiv?'primary':'ghost')+' sm'} onClick={()=>setVisFlere(v=>!v)} aria-expanded={visFlere}>
          {flereAktiv? flereAktiv.navn : 'Flere'} {visFlere?'▴':'▾'}
        </button>
        {tilpasset && <span className="dim" style={{fontSize:11}}>tilpasset</span>}
      </div>
      {visFlere && (
        <div style={{display:'flex', gap:8, flexWrap:'wrap', marginBottom:16}}>
          {flere.map(x=>(
            <button key={x.key} className={'btn '+(basis===x.key?'primary':'outline')+' sm'}
              title={x.hint} onClick={()=>velgPreset(x)}>{x.navn}</button>
          ))}
        </div>
      )}

      <div style={{...DP_ETIKETT, display:'flex', alignItems:'center', flexWrap:'wrap'}}>
        Periode
        <DpInfo>Perioden regnes i hele måneder — økonomi og oppmøte pr. medlem lagres månedsvis, så en dag-presis periode ville gitt tall som ikke summerer opp. Øktlista er dag-eksakt.</DpInfo>
      </div>
      <div className="chips" style={{marginBottom:8, flexWrap:'wrap'}}>
        {DP_PERIODER_HOVED.map(([v,l])=>(
          <button key={v} className={'chip'+(periode===v?' active':'')} onClick={()=>setPeriode(v)}>{l}</button>
        ))}
        <button className={'chip'+(merAktiv?' active':'')} onClick={()=>setVisMer(v=>!v)} aria-expanded={visMer||merAktiv}>
          {merAktiv? DP_PERIODER_MER.find(([v])=>v===periode)[1] : 'Mer'} {(visMer||merAktiv)?'▴':'▾'}
        </button>
      </div>
      {(visMer || merAktiv) && (
        <div className="chips" style={{marginBottom:8, flexWrap:'wrap'}}>
          {DP_PERIODER_MER.map(([v,l])=>(
            <button key={v} className={'chip'+(periode===v?' active':'')} onClick={()=>setPeriode(v)}>{l}</button>
          ))}
        </div>
      )}
      {periode==='egen' && (
        <div style={{display:'flex', gap:8, alignItems:'center', marginBottom:8, fontSize:12}}>
          <input type="month" value={egenFra} onChange={e=>setEgenFra(e.target.value)} className="mnd-inp"/>
          <span className="dim">til</span>
          <input type="month" value={egenTil} onChange={e=>setEgenTil(e.target.value)} className="mnd-inp"/>
        </div>
      )}
      <div className="dim" style={{fontSize:11.5, marginBottom:16}}>
        {gyldig
          ? <>Dekker <strong>{mrMndNavn(p.fra)}</strong>{p.fra!==p.til && <> til <strong>{mrMndNavn(p.til)}</strong></>}</>
          : <span style={{color:'var(--coral-ink)'}}>Fra-måneden må være før eller lik til-måneden.</span>}
      </div>

      {medlemModus && (
        <div style={{marginBottom:16}}>
          <div style={DP_ETIKETT}>Kommentar nederst på side 2</div>
          <textarea value={tekster.kommentar} onChange={e=>endreTekst(e.target.value)} rows={3}
            placeholder="Neste måned, datoer, arrangementer … Står feltet tomt, vises ingen kommentar."
            style={{width:'100%', fontSize:13, fontFamily:'inherit', padding:'8px 10px', borderRadius:10, border:'1px solid var(--border)', resize:'vertical'}}/>
        </div>
      )}

      <button type="button" onClick={()=>setVisTilpass(v=>!v)} aria-expanded={visTilpass}
        style={{border:'none', background:'none', padding:0, cursor:'pointer', fontSize:13, fontWeight:700, color:'var(--ink)', fontFamily:'inherit'}}>
        Tilpass innhold {visTilpass?'▴':'▾'} <span className="dim" style={{fontWeight:400, fontSize:12}}>({antValgt} {antValgt===1?'seksjon':'seksjoner'} valgt)</span>
      </button>
      {visTilpass && (
        <div style={{marginTop:10}}>
          <div className="dim" style={{fontSize:11.5, display:'flex', alignItems:'center', flexWrap:'wrap', marginBottom:6}}>
            {medlemModus ? 'Interne seksjoner er låst i medlemsrapporten.' : 'Seksjoner merket intern gjør rapporten intern.'}
            <span style={{marginLeft:8}}>«per i dag»</span>
            <DpInfo>Øyeblikksbilder: registeret overskrives ved hver import, så vi kan ikke vite hvordan for eksempel beltefordelingen så ut i mars. Perioden over gjelder ikke dem.</DpInfo>
          </div>
          <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(230px, 1fr))', gap:'6px 22px'}}>
            {grupper.map(({g, liste})=>(
              <div key={g}>
                <div style={{...DP_ETIKETT, marginTop:8, marginBottom:2}}>{g}</div>
                {liste.map(rute)}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="modal-foot" style={{marginTop:20, alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:10}}>
        <span style={{fontSize:11.5, lineHeight:1.5, minWidth:0}}>
          {sessions===null ? <span className="dim">Henter økter …</span>
            : antValgt===0 ? <span className="dim">Ingen seksjoner valgt</span>
            : <>
                <span style={{fontWeight:700, wordBreak:'break-all'}}>{filnavn}</span>
                {medlemModus && <span className="dim"> · 2 sider</span>}<br/>
                {intern
                  ? <strong style={{color:'var(--coral-ink)'}}>INTERN – kun for trenere og styre</strong>
                  : <strong style={{color:'var(--green-ink)'}}>Kan deles med medlemmene</strong>}
              </>}
        </span>
        <span style={{display:'flex', gap:8, flexWrap:'wrap', justifyContent:'flex-end'}}>
          {visNedlast ? <>
            <button className="btn outline" disabled={!klar} onClick={lagXlsx}
              title="Ekte Excel-fil: én fane pr. seksjon, autofilter og fryst overskriftsrad">⤓ Excel</button>
            <button className="btn outline" disabled={!klar} onClick={lagCSV}
              title="Flat CSV (semikolon, UTF-8). Bruk Excel om kolonnene ikke deler seg riktig.">⤓ CSV</button>
            <button className="btn ghost" onClick={()=>setVisNedlast(false)} aria-label="Lukk nedlastingsvalg">✕</button>
          </> : (
            <button className="btn ghost" disabled={!klar} onClick={()=>setVisNedlast(true)}>Last ned som ▾</button>
          )}
          <button className="btn primary" disabled={!klar} onClick={lag}>Åpne rapport (PDF)</button>
        </span>
      </div>
    </div>
  );
}

/* Knappen i toppmenyen. Erstatter de to faste rapportknappene. */
function DataKnapp(props){
  const [apen, setApen]=useDp(false);
  return (
    <>
      <button className="btn outline sm" title="Import og eksport — rapporter, medlemsfil, oppmøte, økonomi"
        onClick={()=>setApen(true)}>⤓ Data</button>
      {apen && <DataPanel {...props} onClose={()=>setApen(false)}/>}
    </>
  );
}

Object.assign(window, { DataKnapp, DataPanel, Rapportbygger, ImportOversikt });
