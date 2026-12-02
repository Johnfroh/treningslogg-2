/* Ukentlig oppmøte-opplastning (Spond-rutenett .xlsx) for dashboardet.
   Parser rutenettet (rad 0 = datoer, rad 1 = klasser, rad 2+ = medlemmer med
   1/0 pr. økt) og bygger events som backend matcher mot loggede økter.
   Bruker window.parseXlsxRaw + window.serialToISOimp fra xlsx-import.jsx. */
const { useState: useAi } = React;

// Taktisk grappling og damepartiet sjekkes FØR nogi: begge kan ha «nogi» i
// klassenavnet uten å være nogi-partiet. Speiler dashNormGroup_ i Code.gs.
function _attGroup(raw){
  const s = String(raw||'').toLowerCase().replace(/\*+\s*$/,'').trim();
  if(s.includes('junior')||s.includes('knøtte')) return 'junior';
  if(s.includes('åpen matte')||s.includes('open mat')) return 'åpen matte';
  if(s.includes('taktisk')||s.includes('grappling')) return 'taktisk';
  if(s.includes('dame')||s.includes('kvinne')) return 'damer';
  if(s.includes('nogi')||s.includes('no-gi')||s.includes('no gi')) return 'nogi';
  return 'gi';
}
function _attLooksLikeTraining(raw){
  const s = String(raw||'').toLowerCase();
  // «møte» fanger foreldremøte/infomøte/styremøte, «avslutning» juleavslutning,
  // «konk» internkonk/konkurranse.
  const skip = ['dugnad','krafttak','gulvtrekk','veggmatter','møte','gradering',
    'leir','sommerleir','klubbcamp','klubbsamling','konk','turnering','stevne','cup','avslutning','sosial','league'];
  // «Konkurransetrening», «Ekstratrening», «Bonustrening» er trening —
  // med mindre det er en avslutning eller et møte.
  if (s.includes('trening') && !/avslutning|møte/.test(s)) return true;
  return !skip.some(w => s.includes(w));
}

// Spond-serialen i datoraden er dato + KLOKKESLETT (18:00 → .75). Datoen er
// heltallsdelen: Math.round ville flyttet alt fra kl. 12 til neste dag.
// Klokkeslettet tas vare på så økter samme dag (dagtid/kveld) kan skilles.
function _attDateTime(serial){
  if(serial==null || isNaN(serial)) return null;
  const days = Math.floor(serial);
  const ymd = new Date(Date.UTC(1899,11,30) + days*86400000).toISOString().slice(0,10);
  let mins = Math.round((serial - days) * 1440);
  if(mins >= 1440) mins = 1439;   // 23:59:59.9 skal ikke bli neste døgn
  const hm = String(Math.floor(mins/60)).padStart(2,'0') + ':' + String(mins%60).padStart(2,'0');
  return { date: ymd, time: mins > 0 ? hm : '' };
}

async function parseAttendanceFile(file){
  const buf = await file.arrayBuffer();
  const rows = await window.parseXlsxRaw(buf);
  if(!rows || rows.length < 3) throw new Error('Fant for få rader — er dette en oppmøte-eksport fra Spond?');
  const dateRow = rows[0], classRow = rows[1];
  let maxC = 0;
  rows.forEach(r => Object.keys(r).forEach(k => { if(k!=='num'){ const n=parseInt(k); if(n>maxC) maxC=n; } }));
  const cols = [];
  for(let c=1; c<=maxC; c++){
    const serial = dateRow.num[c];
    const cls = classRow[c];
    if(serial==null || !cls) continue;
    const dt = _attDateTime(serial);
    if(!dt) continue;
    const rawClass = String(cls).replace(/\*+\s*$/,'').trim();
    cols.push({ c, date: dt.date, time: dt.time, rawClass, group: _attGroup(rawClass), training: _attLooksLikeTraining(rawClass) });
  }
  if(!cols.length) throw new Error('Fant ingen økt-kolonner (forventer datoer i rad 1 og klasser i rad 2).');
  const events = cols.map(col => ({ date: col.date, group: col.group, title: col.rawClass, time: col.time, training: col.training, attendees: [] }));
  for(let i=2; i<rows.length; i++){
    const r = rows[i];
    const name = String(r[0]||'').trim();
    if(!name) continue;
    cols.forEach((col, ci) => {
      const v = r[col.c];
      if(v==='1' || v===1 || r.num[col.c]===1) events[ci].attendees.push(name);
    });
  }
  return events.filter(e => e.attendees.length > 0);
}

function AttendanceImportModal({ onClose }){
  const { actions } = useMembers();
  const [busy, setBusy] = useAi(false);
  const [err, setErr] = useAi('');
  const [events, setEvents] = useAi(null);
  const [inclNonTraining, setInclNonTraining] = useAi(false);
  const [drag, setDrag] = useAi(false);
  const [done, setDone] = useAi(null);

  async function handleFile(file){
    if(!file) return;
    setErr(''); setBusy(true); setEvents(null);
    try {
      const evs = await parseAttendanceFile(file);
      if(!evs.length) throw new Error('Fant ingen oppmøter i fila.');
      setEvents(evs);
    } catch(e){ setErr(e.message || 'Kunne ikke lese fila.'); }
    setBusy(false);
  }
  function onDrop(e){ e.preventDefault(); setDrag(false); handleFile(e.dataTransfer.files[0]); }

  const selected = events ? events.filter(e => inclNonTraining || e.training) : [];
  const totalCheckins = selected.reduce((n,e)=>n+e.attendees.length, 0);
  const dates = selected.map(e=>e.date).sort();
  const skipped = events ? events.length - selected.length : 0;

  async function apply(){
    setBusy(true); setErr('');
    try {
      const payload = selected.map(({ training, ...e }) => e); // dropp intern flagg
      const res = await actions.importWeekAttendance(payload);
      setDone(res);
    } catch(e){ setErr(e.message || 'Import feilet.'); }
    setBusy(false);
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal import-modal" onClick={e=>e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="modal-kicker">Ukentlig oppmøte</div>
            <div className="modal-title">Importer oppmøte fra Spond</div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Lukk">✕</button>
        </div>

        {done ? (
          <div className="dlg-body">
            <div className="import-done">
              <div className="big-check">✓</div>
              <div className="modal-title" style={{marginBottom:6}}>Oppmøte importert</div>
              <div className="muted" style={{fontSize:13, lineHeight:1.7}}>
                <strong style={{color:'var(--blue-ink)'}}>{done.matched}</strong> matchet mot loggede økter · <strong style={{color:'var(--green-ink)'}}>{done.created}</strong> nye økter opprettet<br/>
                <strong style={{color:'var(--accent-ink)'}}>{done.checkins}</strong> oppmøter registrert
                {done.unmatchedMembers>0 && <> · <strong style={{color:'var(--coral-ink)'}}>{done.unmatchedMembers}</strong> navn uten kobling (avstem nedenfor)</>}
              </div>
            </div>
            <div className="modal-foot"><button className="btn primary" onClick={onClose}>Ferdig</button></div>
          </div>
        ) : !events ? (
          <div className="dlg-body">
            <label className={'dropzone'+(drag?' over':'')}
              onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={onDrop}>
              <input type="file" accept=".xlsx" style={{display:'none'}} onChange={e=>handleFile(e.target.files[0])}/>
              <div className="dz-icon">⤓</div>
              <div className="dz-main">{busy? 'Leser fil…' : 'Slipp Spond-oppmøteeksport her, eller klikk for å velge'}</div>
              <div className="dz-sub">.xlsx · Spond → Oppmøtehistorikk</div>
            </label>
            {err && <div className="import-err">{err}</div>}
            <div className="import-howto">
              <div className="kv-h">Slik fungerer det</div>
              <ul>
                <li>Last opp forrige ukes oppmøte fra Spond.</li>
                <li>Hver økt matches mot en logget økt på <strong>dato + gruppe</strong> — innholdet beholdes.</li>
                <li>Finnes ingen logget økt, opprettes en minimal økt så oppmøtet ikke går tapt.</li>
                <li>Navn som ikke kjennes igjen dukker opp i <strong>avstemmingen</strong> under.</li>
              </ul>
            </div>
          </div>
        ) : (
          <div className="dlg-body">
            <div className="import-stats">
              <div className="ist blue"><div className="n">{selected.length}</div><div className="l">Økter</div></div>
              <div className="ist green"><div className="n">{totalCheckins}</div><div className="l">Oppmøter</div></div>
              <div className="ist"><div className="n">{dates.length? (dates[0]===dates[dates.length-1]? dates[0] : dates[0]+' → '+dates[dates.length-1]) : '—'}</div><div className="l">Periode</div></div>
            </div>
            <div className="ok-monthlist" style={{maxHeight:260, overflowY:'auto'}}>
              {selected.slice().sort((a,b)=> a.date===b.date ? String(a.time).localeCompare(String(b.time)) : a.date.localeCompare(b.date)).map((e,i)=>(
                <div key={i} className="ok-monthrow">
                  <span><span className="tabular">{e.date}</span>{e.time && <span className="muted" style={{marginLeft:6}}>{e.time}</span>}
                    <span style={{marginLeft:8}}>{e.title}</span></span>
                  <span className="tabular"><span className="tag" style={{marginRight:8}}>{e.group}</span><strong>{e.attendees.length}</strong></span>
                </div>
              ))}
            </div>
            {skipped>0 && (
              <label className="import-note" style={{display:'flex',alignItems:'center',gap:8,cursor:'pointer'}}>
                <input type="checkbox" checked={inclNonTraining} onChange={e=>setInclNonTraining(e.target.checked)}/>
                <span>Ta med {skipped} ikke-trening (dugnad, gradering, konkurranse …). Som standard hoppes disse over.</span>
              </label>
            )}
            {err && <div className="import-err">{err}</div>}
            <div className="modal-foot">
              <button className="btn ghost" onClick={()=>{ setEvents(null); setErr(''); }}>Velg en annen fil</button>
              <button className="btn primary" disabled={busy || !selected.length} onClick={apply}>{busy? 'Importerer…' : `Importer ${selected.length} økter`}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


/* Oppmøtehistorikk: samme Spond-rutenett, men for eldre perioder. Radene går
   til dash_att_historikk (per medlem), ikke til økter/oppmøte — se
   dashAttHistorikkImport i Code.gs for hvorfor. Først en prøvekjøring som
   viser hva som er nytt, så lagring. Det kalenderen allerede har samme dag,
   hoppes over; samme oppmøte telles aldri to ganger. */
function HistorikkOppmoteModal({ onClose }){
  const [busy, setBusy] = useAi(false);
  const [err, setErr] = useAi('');
  const [fil, setFil] = useAi(null);     // { rader, okter, personer, fra, til, hoppetOver }
  const [prove, setProve] = useAi(null);
  const [done, setDone] = useAi(null);
  const [drag, setDrag] = useAi(false);

  const nyVersjon = async () => {
    if (window.tlNyVersjon && await window.tlNyVersjon())
      throw new Error('Dashboardet er oppdatert siden du åpnet siden. Last siden på nytt (Cmd/Ctrl+Shift+R) først.');
  };
  async function handleFile(file){
    if(!file) return;
    setErr(''); setBusy(true); setFil(null); setProve(null);
    try {
      await nyVersjon();
      const evs = await parseAttendanceFile(file);
      const idag = isoLokal(new Date());
      const brukes = evs.filter(e => e.training && e.date <= idag);
      if(!brukes.length) throw new Error('Fant ingen treningsøkter med oppmøte i fila.');
      const rader = [];
      const pers = new Set();
      brukes.forEach(e => e.attendees.forEach(n => { pers.add(n); rader.push({ navn:n, dato:e.date, tid:e.time, tittel:e.title }); }));
      const datoer = brukes.map(e => e.date).sort();
      setFil({ rader, okter: brukes.length, personer: pers.size, fra: datoer[0], til: datoer[datoer.length-1],
        hoppetOver: evs.length - brukes.length });
      setProve(await DASH_API.importAttHistorikk(rader, true));
    } catch(e){
      setErr(/unknown action/i.test(e.message||'') ? 'Krever oppdatert Code.gs i Apps Script (ny versjon).' : (e.message || 'Kunne ikke lese fila.'));
    }
    setBusy(false);
  }
  async function apply(){
    setBusy(true); setErr('');
    try { await nyVersjon(); setDone(await DASH_API.importAttHistorikk(fil.rader, false)); }
    catch(e){ setErr(e.message || 'Import feilet.'); }
    setBusy(false);
  }
  function onDrop(e){ e.preventDefault(); setDrag(false); handleFile(e.dataTransfer.files[0]); }
  const aar = p => Object.keys(p.perAar||{}).sort().map(y => `${y}: ${fmtN(p.perAar[y])}`).join(' · ');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal import-modal" onClick={e=>e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="modal-kicker">Eldre perioder</div>
            <div className="modal-title">Importer oppmøtehistorikk</div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Lukk">✕</button>
        </div>
        {done ? (
          <div className="dlg-body">
            <div className="import-done">
              <div className="big-check">✓</div>
              <div className="modal-title" style={{marginBottom:6}}>Historikk importert</div>
              <div className="muted" style={{fontSize:13, lineHeight:1.7}}>
                <strong>{fmtN(done.nye)}</strong> oppmøter lagt til{done.finnes ? <> · {fmtN(done.finnes)} fantes fra før</> : null}.<br/>
                Last siden på nytt for å se tallene. Angre: kjør <code>_angreSisteHistorikkImport</code> i Apps Script-editoren.
              </div>
            </div>
            <div className="modal-foot"><button className="btn primary" onClick={onClose}>Ferdig</button></div>
          </div>
        ) : !fil ? (
          <div className="dlg-body">
            <label className={'dropzone'+(drag?' over':'')}
              onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={onDrop}>
              <input type="file" accept=".xlsx" style={{display:'none'}} onChange={e=>handleFile(e.target.files[0])}/>
              <div className="dz-icon">⤓</div>
              <div className="dz-main">{busy? 'Leser fil …' : 'Slipp Spond-oppmøterutenett her, eller klikk for å velge'}</div>
              <div className="dz-sub">.xlsx · samme rutenett som den ukentlige importen, for en eldre periode</div>
            </label>
            {err && <div className="import-err">{err}</div>}
            <div className="import-howto">
              <div className="kv-h">Slik fungerer det</div>
              <ul>
                <li>Brukes for perioder der oppmøtet mangler i kalenderen — for eksempel juniorene høsten 2025.</li>
                <li>Oppmøtet legges i historikken per medlem: økter siden gradering, stripelista, milepæler og medlemsprofilen.</li>
                <li>Du ser hva som er nytt før noe lagres. Samme oppmøte telles aldri to ganger.</li>
                <li>Spond tar bare med <strong>dagens medlemmer</strong> i rutenettet — de som har sluttet, kan ikke hentes inn.</li>
              </ul>
            </div>
          </div>
        ) : (
          <div className="dlg-body">
            <div className="import-format"><span className="tag green">Spond-rutenett</span>
              <span className="muted">{fmtN(fil.okter)} treningsøkter · {fmtN(fil.personer)} personer · {fil.fra} → {fil.til}</span></div>
            {fil.hoppetOver>0 && <div className="dim" style={{fontSize:12, margin:'6px 0'}}>{fil.hoppetOver} kolonner hoppet over (ikke trening, eller fram i tid).</div>}
            {busy && !prove && <div className="dim" style={{fontSize:12}}>Sjekker mot historikken …</div>}
            {prove && (
              <div className="import-stats">
                <div className="ist green"><div className="n">{fmtN(prove.nye)}</div><div className="l">Nye oppmøter</div></div>
                <div className="ist blue"><div className="n">{fmtN(prove.finnes)}</div><div className="l">Finnes fra før</div></div>
                <div className="ist coral"><div className="n">{fmtN(prove.iKalenderen != null ? prove.iKalenderen : prove.etterGrense)}</div><div className="l">Finnes i kalenderen</div></div>
              </div>
            )}
            {prove && (
              <div className="dim" style={{fontSize:12, lineHeight:1.7, margin:'10px 0'}}>
                {prove.nye>0 && <>Nye pr. år: {aar(prove)}.<br/></>}
                «Finnes i kalenderen»: medlemmet har allerede like mange oppmøter i kalenderen den dagen — de hoppes over, så ingenting telles dobbelt.<br/>
                {prove.umatchet>0 && <>{prove.umatchet} {prove.umatchet===1?'navn':'navn'} er ikke koblet til registeret (lagres, og telles når navnet kobles): {prove.umatchetNavn.join(', ')}{prove.umatchet>prove.umatchetNavn.length?' …':''}.<br/></>}
                Fila har bare med dagens medlemmer — oppmøtet til dem som har sluttet, finnes ikke i den.
              </div>
            )}
            {err && <div className="import-err">{err}</div>}
            <div className="modal-foot">
              <button className="btn ghost" onClick={()=>{ setFil(null); setProve(null); setErr(''); }}>Velg en annen fil</button>
              <button className="btn primary" disabled={busy || !prove || !prove.nye} onClick={apply}>
                {prove && prove.nye ? `Importer ${fmtN(prove.nye)} oppmøter` : 'Ingenting nytt å importere'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
Object.assign(window, { parseAttendanceFile, AttendanceImportModal, HistorikkOppmoteModal });
