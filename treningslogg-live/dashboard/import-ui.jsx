/* Monthly member-register import modal: upload Spond export, preview diff, apply.
   Belts are preserved for matched members. Uses window globals.

   To ting brukeren må se før registeret overskrives:
   - Bytte av medlemstype, med «Fra introkurs til medlem» øverst. Byttene
     lagres av Code.gs (dash_kategori_bytter) og er grunnlaget for
     konverteringstallet i rapporten.
   - Alle i løft.app som mangler i fila. Før ble de registrert som sluttet
     automatisk; nå får hver av dem et svar: har sluttet / samme person som en
     ny rad i fila (byttet e-post eller navn i Spond) / behold. Importen er
     sperret til alle har svar. */
const { useState: useSi } = React;

// Ett svar pr. person som mangler i fila: 'sluttet' | 'behold' | { samme: i }
// der i er indeksen i den innleste fila. <select> trenger strenger.
const svarNokkel = v => v==null ? '' : (typeof v==='string' ? v : 'samme:'+v.samme);
const svarFra = k => !k ? undefined : (k.startsWith('samme:') ? { samme: Number(k.slice(6)) } : k);

// Felt som ikke skal forsvinne ved en import. For hvert medlem som finnes
// både i løft.app og i fila: har feltet en gyldig verdi i dag, men ikke i
// fila? Mister mange det samme feltet, er det nesten alltid fila (eller
// innlesingen) som er feil — slik fødselsdato gikk fra 103 til 0 da Spond
// endret kolonnene. Barn er maskert i nettleseren og holdes utenfor.
const IMPORT_FELT = [
  ['fodselsdato', 'Fødselsdato', v => /^\d{4}-\d{2}-\d{2}/.test(String(v || ''))],
  ['kjonn', 'Kjønn', v => v === 'Mann' || v === 'Kvinne'],
  ['innmeldingsdato', 'Innmeldingsdato', v => /^\d{4}-\d{2}-\d{2}/.test(String(v || ''))],
  ['postnr', 'Postnummer', v => /^\d{4}$/.test(String(v || '').trim())],
  ['adresse', 'Adresse', v => !!String(v || '').trim()],
  ['epost', 'E-post', v => !!String(v || '').trim()],
  ['mobil', 'Mobil', v => !!String(v || '').trim()],
];
const TAP_MIN = 5, TAP_ANDEL = 0.2;
function feltTap(matched){
  const voksne = matched.filter(x => !x.existing.minor);
  return IMPORT_FELT.map(([k, navn, ok]) => {
    const har = voksne.filter(x => ok(x.existing[k]));
    const mister = har.filter(x => !ok(x.incoming[k]));
    return { k, navn, har: har.length, mister: mister.length };
  }).filter(f => f.mister >= TAP_MIN && f.mister / f.har >= TAP_ANDEL);
}

function ImportModal({ onClose }){
  const { members, actions, loadError, kategoriBytter } = useMembers();
  // «Behold» krever Code.gs med _behold-støtte. Den nye backenden sender
  // alltid kategoriBytter (også som tom liste); den gamle sender ingenting, og
  // da ville en beholdt person blitt lagret som en tom rad.
  const kanBeholde = Array.isArray(kategoriBytter);
  const [svar, setSvar] = useSi({});
  const [godtaTap, setGodtaTap] = useSi(false);
  const [busy, setBusy] = useSi(false);
  const [err, setErr] = useSi('');
  const [parsed, setParsed] = useSi(null);   // { members, format }
  const [diff, setDiff] = useSi(null);
  const [drag, setDrag] = useSi(false);
  const [showAdded, setShowAdded] = useSi(false);
  const [showBytter, setShowBytter] = useSi(false);
  const [done, setDone] = useSi(null);

  async function handleFile(file){
    if(!file) return;
    if(loadError){ setErr('Registeret kunne ikke lastes, så importen er sperret. Last siden på nytt og prøv igjen.'); return; }
    if(!Array.isArray(members)){ setErr('Registeret lastes fortsatt — vent et øyeblikk og prøv igjen.'); return; }
    setErr(''); setBusy(true); setParsed(null); setDiff(null); setSvar({}); setGodtaTap(false);
    try {
      if (window.tlNyVersjon && await window.tlNyVersjon())
        throw new Error('Dashboardet er oppdatert siden du åpnet siden. Last siden på nytt (Cmd/Ctrl+Shift+R) før du importerer.');
      const res = await window.parseMemberFile(file);
      if(!res.members.length) throw new Error('Fant ingen medlemmer i fila.');
      const d = window.diffRoster(members||[], res.members);
      setParsed(res); setDiff(d);
    } catch(e){ setErr(e.message || 'Kunne ikke lese fila.'); }
    setBusy(false);
  }
  function onDrop(e){ e.preventDefault(); setDrag(false); const f=e.dataTransfer.files[0]; handleFile(f); }
  async function apply(){
    setBusy(true);
    try {
      if (window.tlNyVersjon && await window.tlNyVersjon())
        throw new Error('Dashboardet er oppdatert siden du åpnet siden. Last siden på nytt (Cmd/Ctrl+Shift+R) og importer igjen.');
      const summary = await actions.importRoster(parsed.members, svar);
      setDone(summary);
    } catch(e){ setErr(e.message || 'Import feilet.'); }
    setBusy(false);
  }

  const hasBelt = parsed && /Belte-CSV/.test(parsed.format);
  // Samme grense som dashImportRoster i Code.gs. Nå bare et varsel om at fila
  // kanskje er feil — hver avgang besvares uansett enkeltvis.
  const antFor = (members || []).length;
  const storAvgang = !!diff && antFor >= 10 && diff.removed.length / antFor > 0.2;

  // Nye rader i fila som kan kobles til en som mangler. En rad kan bare
  // kobles til én person.
  const nyeIdx = diff ? diff.added.map(im => parsed.members.indexOf(im)).filter(i => i >= 0) : [];
  const tattAv = {};
  Object.keys(svar).forEach(id => { if (svar[id] && svar[id].samme != null) tattAv[svar[id].samme] = id; });
  const ubesvart = diff ? diff.removed.filter(m => !svar[m.id]).length : 0;
  const antSvar = v => diff ? diff.removed.filter(m => {
    const x = svar[m.id]; return v === 'samme' ? !!(x && x.samme != null) : x === v;
  }).length : 0;
  const antKoblet = antSvar('samme');
  // Bytter for automatiske treff + for dem som er koblet manuelt.
  const bytter = diff ? diff.bytter.concat(Object.keys(tattAv).map(i => {
    const ex = diff.removed.find(m => m.id === tattAv[i]), im = parsed.members[i];
    return (ex && im && ex.kategori && im.kategori && ex.kategori !== im.kategori)
      ? { existing: ex, incoming: im, fra: ex.kategori, til: im.kategori } : null;
  }).filter(Boolean)) : [];
  const fraIntro = bytter.filter(b => b.fra === 'Introkurs');
  const andreBytter = bytter.filter(b => b.fra !== 'Introkurs');
  const velg = (id, k) => setSvar(prev => {
    const n = { ...prev };
    const v = svarFra(k);
    if (v === undefined) delete n[id]; else n[id] = v;
    return n;
  });
  const resten = v => setSvar(prev => {
    const n = { ...prev };
    diff.removed.forEach(m => { if (!n[m.id]) n[m.id] = v; });
    return n;
  });
  const typeTekst = im => (im && im.medlemstype) ? im.medlemstype : '';
  // Koblede («samme person som …») teller også — de beholder raden sin.
  const tap = diff ? feltTap(diff.matched.concat(Object.keys(tattAv).map(i => ({
    existing: diff.removed.find(m => m.id === tattAv[i]), incoming: parsed.members[i] })).filter(x => x.existing))) : [];
  const tapSperrer = tap.length > 0 && !godtaTap;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal import-modal" onClick={e=>e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="modal-kicker">Månedlig oppdatering</div>
            <div className="modal-title">Importer medlemsregister</div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Lukk">✕</button>
        </div>

        {done ? (
          <div className="dlg-body">
            <div className="import-done">
              <div className="big-check">✓</div>
              <div className="modal-title" style={{marginBottom:6}}>Import fullført</div>
              <div className="muted" style={{fontSize:13, lineHeight:1.7}}>
                <strong style={{color:'var(--green-ink)'}}>{done.added}</strong> nye · <strong style={{color:'var(--blue-ink)'}}>{done.updated}</strong> oppdatert · <strong style={{color:'var(--coral-ink)'}}>{done.removed}</strong> registrert som sluttet
                {done.beholdt>0 && <> · <strong>{done.beholdt}</strong> beholdt</>}
                {done.koblet>0 && <> · <strong>{done.koblet}</strong> koblet til ny rad</>}<br/>
                {done.fraIntro>0 && <><strong style={{color:'var(--green-ink)'}}>{done.fraIntro}</strong> gikk fra introkurs til medlem.<br/></>}
                Registeret har nå <strong>{done.total}</strong> medlemmer.
                {done.gjeninnmeldt>0 && <><br/><strong>{done.gjeninnmeldt}</strong> har meldt seg inn igjen
                  {done.beltGjenopprettet>0 && <> — belte og graderingshistorikk hentet tilbake for {done.beltGjenopprettet}</>}.</>}
              </div>
            </div>
            <div className="modal-foot"><button className="btn primary" onClick={onClose}>Ferdig</button></div>
          </div>
        ) : !parsed ? (
          <div className="dlg-body">
            <label className={'dropzone'+(drag?' over':'')}
              onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={onDrop}>
              <input type="file" accept=".xlsx,.csv" style={{display:'none'}} onChange={e=>handleFile(e.target.files[0])}/>
              <div className="dz-icon">⤓</div>
              <div className="dz-main">{busy? 'Leser fil…' : 'Slipp Spond-eksport her, eller klikk for å velge'}</div>
              <div className="dz-sub">.xlsx eller .csv · medlemsliste fra Spond</div>
            </label>
            {err && <div className="import-err">{err}</div>}
            <div className="import-howto">
              <div className="kv-h">Slik fungerer det</div>
              <ul>
                <li>Last opp den månedlige medlemslista fra Spond.</li>
                <li>Nye medlemmer legges til og kontaktinfo oppdateres. Du ser hvem som har gått fra introkurs til medlem.</li>
                <li>Står noen i løft.app som ikke finnes i fila, blir du spurt om de har sluttet.</li>
                <li><strong>Belter og graderingshistorikk beholdes</strong> for alle som matcher (på e-post eller navn).</li>
              </ul>
            </div>
          </div>
        ) : (
          <div className="dlg-body">
            <div className="import-format"><span className="tag green">{parsed.format}</span><span className="muted">{parsed.members.length} rader lest</span></div>
            {parsed.mangler && parsed.mangler.length>0 && (
              <div className="import-err">
                <strong>Fant ikke: {parsed.mangler.join(', ')}.</strong> Har Spond endret eksporten? Disse feltene blir tomme
                for alle hvis du importerer — og uten fødselsdato kan ikke barn utenfor juniortypene skjermes.
              </div>
            )}
            <div className="import-stats">
              <div className="ist green"><div className="n">{diff.added.length - antKoblet}</div><div className="l">Nye medlemmer</div></div>
              <div className="ist blue"><div className="n">{diff.matched.length + antKoblet}</div><div className="l">Oppdateres</div></div>
              <div className="ist coral"><div className="n">{diff.removed.length}</div><div className="l">Mangler i fila</div></div>
            </div>

            {fraIntro.length>0 && (
              <div className="import-list">
                <div className="il-head" style={{cursor:'default'}}>Fra introkurs til medlem ({fraIntro.length})</div>
                <div style={{fontSize:12.5, lineHeight:1.8, padding:'4px 2px 2px'}}>
                  {fraIntro.map((b,i)=>(
                    <div key={i}><strong>{b.incoming.navn}</strong> <span className="dim">Introkurs →</span> {b.til}
                      {typeTekst(b.incoming) && <span className="dim"> · {typeTekst(b.incoming)}</span>}</div>
                  ))}
                </div>
              </div>
            )}
            {andreBytter.length>0 && (
              <div className="import-list">
                <button className="il-head" onClick={()=>setShowBytter(v=>!v)}>{showBytter?'▾':'▸'} Andre bytter av medlemstype ({andreBytter.length})</button>
                {showBytter && <div style={{fontSize:12.5, lineHeight:1.8, padding:'4px 2px 2px'}}>
                  {andreBytter.map((b,i)=>(
                    <div key={i}><strong>{b.incoming.navn}</strong> <span className="dim">{b.fra} →</span> {b.til}
                      {typeTekst(b.incoming) && <span className="dim"> · {typeTekst(b.incoming)}</span>}</div>
                  ))}
                </div>}
              </div>
            )}

            {diff.added.length>0 && (
              <div className="import-list">
                <button className="il-head" onClick={()=>setShowAdded(v=>!v)}>{showAdded?'▾':'▸'} Nye ({diff.added.length - antKoblet})</button>
                {showAdded && <div className="il-body">{diff.added.filter(im=>tattAv[parsed.members.indexOf(im)]==null).map((m,i)=><span key={i} className="il-name new">{m.navn}</span>)}</div>}
              </div>
            )}

            {diff.removed.length>0 && (
              <div className="import-list">
                <div className="il-head" style={{cursor:'default'}}>
                  Finnes i løft.app, men ikke i fila ({diff.removed.length}) — har de sluttet?
                </div>
                <div className="dim" style={{fontSize:11.5, lineHeight:1.6, margin:'4px 2px 8px'}}>
                  «Har sluttet» registrerer avgang i dag (introkurs vises som «ikke gått videre» i rapporten).
                  «Samme person som …» brukes når noen har byttet e-post eller navn i Spond — de beholder belte og historikk.
                  {kanBeholde ? ' «Behold» lar dem stå i løft.app som før.' : ' «Behold» krever oppdatert Code.gs i Apps Script.'}
                </div>
                <div style={{display:'flex', flexDirection:'column', gap:6}}>
                  {diff.removed.map(m=>(
                    <div key={m.id} style={{display:'flex', gap:10, alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', fontSize:12.5}}>
                      <span style={{minWidth:0}}><strong>{m.navn}</strong> <span className="dim">· {m.kategori||'ukjent'}</span></span>
                      <select value={svarNokkel(svar[m.id])} onChange={e=>velg(m.id, e.target.value)}
                        style={{fontSize:12.5, padding:'4px 6px', maxWidth:'100%', border:'1px solid var(--border)', borderRadius:8,
                          background: svar[m.id] ? 'var(--card, #fff)' : '#FFF8F4'}}>
                        <option value="">Velg …</option>
                        <option value="sluttet">Har sluttet</option>
                        {nyeIdx.length>0 && <optgroup label="Samme person som (ny i fila)">
                          {nyeIdx.filter(i => tattAv[i]==null || tattAv[i]===m.id).map(i=>(
                            <option key={i} value={'samme:'+i}>{parsed.members[i].navn}{parsed.members[i].kategori? ' · '+parsed.members[i].kategori : ''}</option>
                          ))}
                        </optgroup>}
                        {kanBeholde && <option value="behold">Ikke sluttet — behold</option>}
                      </select>
                    </div>
                  ))}
                </div>
                {ubesvart>0 && (
                  <div style={{display:'flex', gap:8, alignItems:'center', marginTop:10, flexWrap:'wrap', fontSize:12}}>
                    <span className="dim">{ubesvart} uten svar.</span>
                    <button className="btn ghost sm" onClick={()=>resten('sluttet')}>Resten har sluttet</button>
                    {kanBeholde && <button className="btn ghost sm" onClick={()=>resten('behold')}>Behold resten</button>}
                  </div>
                )}
              </div>
            )}

            <div className={'import-note '+(hasBelt?'belt':'')}>
              {hasBelt
                ? <>Denne fila inneholder en <strong>Beltefarge</strong>-kolonne — belter settes fra fila (nyttig for å lese tilbake endringer fra Google Sheets).</>
                : <>Belter og graderingshistorikk <strong>beholdes</strong> for de {diff.matched.length + antKoblet} som matcher. Bare kontakt- og medlemsinfo oppdateres.</>}
            </div>

            {tap.length>0 && (
              <div className="import-err">
                <strong>Importen ville fjernet data som finnes i dag:</strong>
                <div style={{margin:'6px 0'}}>
                  {tap.map(f=>(
                    <div key={f.k}>{f.navn}: <strong>{f.mister} av {f.har}</strong> medlemmer ville mistet feltet</div>
                  ))}
                </div>
                Som regel betyr det at fila er feil, eller at Spond har endret eksporten. Ikke importer før du har sjekket fila.
                <label style={{display:'flex', gap:8, alignItems:'center', marginTop:8}}>
                  <input type="checkbox" checked={godtaTap} onChange={e=>setGodtaTap(e.target.checked)}/>
                  Jeg har sjekket fila — feltene skal faktisk tømmes
                </label>
              </div>
            )}
            {storAvgang && (
              <div className="import-err">
                <strong>{diff.removed.length} av {antFor} medlemmer mangler i fila.</strong> Det er som regel feil fil
                (ett parti eller en filtrert eksport). Sjekk at det er hele medlemslista før du svarer «har sluttet».
              </div>
            )}
            {err && <div className="import-err">{err}</div>}

            <div className="modal-foot">
              <button className="btn ghost" onClick={()=>{ setParsed(null); setDiff(null); setErr(''); setSvar({}); }}>Velg en annen fil</button>
              <button className="btn primary" disabled={busy || !!loadError || ubesvart>0 || tapSperrer} onClick={apply}
                title={ubesvart>0 ? 'Svar på alle som mangler i fila først' : (tapSperrer ? 'Sjekk feltene som ville blitt fjernet' : '')}>
                {ubesvart>0 ? `Svar på ${ubesvart} til` : `Bruk import (${antSvar('sluttet')} sluttet${antSvar('behold')? ', '+antSvar('behold')+' beholdt':''})`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

window.ImportModal = ImportModal;
