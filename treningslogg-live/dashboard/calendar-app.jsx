/* Kalender + øktlogging i dashboardet (Daylight-tema).
   Full les + logg/rediger/planlegg — skriver via DASH_API mot samme
   backend-handlinger som trener-appen (createSession/updatePlanned osv.).
   Tag-taksonomien speiler trener-appen (app/data.js). */
const { useState: useCs, useEffect: useCe } = React;

// Gruppene kommer fra dashboard-shared.jsx — kalenderen hadde sin egen kopi,
// og da måtte to lister holdes i synk hver gang et parti ble lagt til.
const CAL_GROUPS = DASH_GRUPPER;
const CAL_GROUP_COLOR = DASH_GRUPPE_FARGE;
const CAL_TAGCATS = [
  { kind:'position', label:'Posisjon', color:'#34B98C', tags:['guard','mount','sidekontroll','back','c2c','c2b','staende','turtle','beinlas'] },
  { kind:'action',   label:'Handling', color:'#F2825F', tags:['passing','escapes','submissions','takedowns','sweeps','pins','guard-retention','overganger','sparring'] },
];
const CAL_NIVAA = ['basics','erfaren','mix','junior'];
const MND_FULL = ['januar','februar','mars','april','mai','juni','juli','august','september','oktober','november','desember'];
const DAY_HDR = ['man','tir','ons','tor','fre','lør','søn'];

// Samme tema skrevet på ulike måter → én skrivemåte. Speiler DASH_TAG_SAMME i
// apps-script/Code.gs (fasit — rydder også ved lagring) og TAG_SAMME i app/shared.js.
const CAL_TAG_SAMME = {
  'escape': 'escapes', 'takedown': 'takedowns', 'sweep': 'sweeps', 'submission': 'submissions',
  'pin': 'pins', 'pass': 'passing', 'guard-passing': 'passing',
  'side-control': 'sidekontroll', 'side-kontroll': 'sidekontroll', 'sidecontrol': 'sidekontroll',
  'back-control': 'back', 'rygg': 'back',
  'grunn': 'basics', 'basic': 'basics', 'fundamentals': 'basics', 'fundamental': 'basics', 'grunnleggende': 'basics',
  'standing': 'staende', 'staaende': 'staende', 'stande': 'staende',
  'leg-lock': 'beinlas', 'leg-locks': 'beinlas', 'leglock': 'beinlas', 'leglocks': 'beinlas', 'beinlaas': 'beinlas', 'leg-entanglement': 'beinlas',
  'retention': 'guard-retention', 'guardretention': 'guard-retention',
  'transition': 'overganger', 'transitions': 'overganger', 'overgang': 'overganger',
  'rolling': 'sparring', 'rulling': 'sparring',
  'halfguard': 'half-guard', 'closedguard': 'closed-guard', 'openguard': 'open-guard',
  'lasso-guard': 'lassoguard', 'sit-up-guard': 'situp-guard', 'situpguard': 'situp-guard',
  'single-leg-x': 'slx', 'leg-drag': 'legdrag', 'armdrag': 'arm-drag',
  'rnc': 'rear-naked-choke', 'triangle': 'triangel', 'arm-bar': 'armbar',
};
const calSlugRaa = s => String(s||'').toLowerCase().replace(/ø/g,'o').replace(/æ/g,'ae').replace(/å/g,'a').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const calSlug = s => { const x = calSlugRaa(s); return CAL_TAG_SAMME[x] || x; };
const CAL_ETIKETT = { c2c:'C2C', c2b:'C2B', staende:'stående', beinlas:'beinlås', 'guard-retention':'guard retention' };
const calTagNavn = t => CAL_ETIKETT[t] || t;
const calYmd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const calToday = () => calYmd(new Date());

/* Sparringtid pr. økt: tomt = ikke registrert, 0 = ingen sparring.
   Samme felt og minuttvalg som trener-appen (app/shared.js). */
const CAL_SPARRING = [
  { key:'posSparMin', label:'Posisjonssparring', kort:'pos.sparring' },
  { key:'friSparMin', label:'Fri sparring', kort:'fri sparring' },
];
const CAL_SPARRING_MIN = [0, 5, 10, 15, 20, 30, 45];
const calSparringTekst = o => CAL_SPARRING
  .filter(f => o && o[f.key] != null && o[f.key] !== '')
  .map(f => (Number(o[f.key]) === 0 ? 'ingen ' + f.kort : o[f.key] + ' min ' + f.kort))
  .join(' · ');

/* ---------- Logg/rediger-modal ---------- */
function LogSessionModal({ initial, dateDefault, defaultType, trainers, kjenteTags, onClose, onSaved }){
  const ex = initial || null;                     // { id, kind:'logged'|'planned', ...felt }
  const [type, setType] = useCs(ex ? ex.kind : (defaultType || 'logged'));
  const [date, setDate] = useCs(ex ? ex.date : (dateDefault || calToday()));
  const [time, setTime] = useCs(ex ? (ex.time || '18:00') : '18:00');
  const [group, setGroup] = useCs(ex ? ex.group : 'gi');
  const [trainer, setTrainer] = useCs(ex ? (ex.trainer || '') : '');
  const [title, setTitle] = useCs(ex ? (ex.title || '') : '');
  const [content, setContent] = useCs(ex ? (ex.content || '') : '');
  const [tags, setTags] = useCs(ex && ex.tags ? ex.tags.slice() : []);
  const [sparring, setSparring] = useCs({ posSparMin: ex && ex.posSparMin != null ? ex.posSparMin : null, friSparMin: ex && ex.friSparMin != null ? ex.friSparMin : null });
  const [custom, setCustom] = useCs('');
  const [busy, setBusy] = useCs(false);
  const [err, setErr] = useCs('');
  const [confirmDel, setConfirmDel] = useCs(false);

  const trainerNames = (trainers || []).filter(t=>t.active!==false).map(t=>t.name);

  function toggleTag(t){ setTags(ts => ts.includes(t) ? ts.filter(x=>x!==t) : ts.concat(t)); }
  function addCustom(){ const s = calSlug(custom); if(s && !tags.includes(s)) setTags(ts=>ts.concat(s)); setCustom(''); }

  async function save(){
    if(!date){ setErr('Dato mangler.'); return; }
    if(!title.trim()){ setErr('Tittel mangler.'); return; }
    setBusy(true); setErr('');
    try {
      if(type==='planned'){
        const payload = { date, time, group, trainer, title: title.trim() };
        if(ex && ex.kind==='planned') await DASH_API.updatePlanned(ex.id, payload);
        else await DASH_API.createPlanned(payload);
      } else {
        const payload = { date, time, group, trainer, title: title.trim(), content, tags, attendance: ex && ex.attendance!=null ? ex.attendance : null, ...sparring };
        if(ex && ex.kind==='logged') await DASH_API.updateSession(ex.id, payload);
        else await DASH_API.createSession(payload);
      }
      onSaved();
    } catch(e){ setErr(e.message || 'Lagring feilet.'); setBusy(false); }
  }
  async function del(){
    if(!ex){ return; }
    setBusy(true); setErr('');
    try {
      if(ex.kind==='planned') await DASH_API.deletePlanned(ex.id);
      else await DASH_API.deleteSession(ex.id);
      onSaved();
    } catch(e){ setErr(e.message || 'Sletting feilet.'); setBusy(false); }
  }

  const tagSugg = CAL_NIVAA.filter(n=>!tags.includes(n));
  // Forslag mens man skriver: faste temaer + tags brukt på tidligere økter.
  const q = calSlugRaa(custom);
  // Skriver man starten på en gammel skrivemåte («fundam…»), foreslås den nye.
  const gamle = new Set(!q ? [] : Object.keys(CAL_TAG_SAMME).filter(k=>k.indexOf(q)===0).map(k=>CAL_TAG_SAMME[k]));
  const alleKjente = CAL_TAGCATS.flatMap(c=>c.tags).concat(CAL_NIVAA, kjenteTags || []);
  const treff = !q ? [] : Array.from(new Set(alleKjente)).filter(t=>!tags.includes(t))
    .map(t=>({ t, i: Math.min(...[t.indexOf(q), calSlugRaa(calTagNavn(t)).indexOf(q)].filter(x=>x>=0).concat(gamle.has(t) ? 0.5 : 99)) }))
    .filter(x=>x.i<99).sort((a,b)=>a.i-b.i).slice(0,8).map(x=>x.t);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal import-modal" onClick={e=>e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="modal-kicker">{ex ? 'Rediger økt' : 'Ny økt'}</div>
            <div className="modal-title">{type==='planned' ? 'Planlagt økt' : 'Logget økt'}</div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Lukk">✕</button>
        </div>

        <div className="dlg-body">
          <div className="seg" style={{marginBottom:14}}>
            <button className={type==='logged'?'on':''} onClick={()=>setType('logged')}>Logget</button>
            <button className={type==='planned'?'on':''} onClick={()=>setType('planned')}>Planlagt</button>
          </div>

          <div className="dlg-grid2">
            <label className="fld"><span>Dato</span><input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
            <label className="fld"><span>Tid</span><input type="time" value={time} onChange={e=>setTime(e.target.value)}/></label>
          </div>

          <div className="fld">
            <span>Gruppe</span>
            <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
              {CAL_GROUPS.map(g=>(
                <button key={g} type="button" onClick={()=>setGroup(g)}
                  className="btn sm" style={{textTransform:'capitalize',
                    background: group===g ? CAL_GROUP_COLOR[g] : 'transparent',
                    color: group===g ? '#fff' : 'var(--ink)',
                    borderColor: CAL_GROUP_COLOR[g]}}>{g}</button>
              ))}
            </div>
          </div>

          <div className="dlg-grid2">
            <label className="fld"><span>Tittel</span><input type="text" placeholder="f.eks. closed guard — kimura" value={title} onChange={e=>setTitle(e.target.value)}/></label>
            <label className="fld"><span>Trener</span>
              <select value={trainer} onChange={e=>setTrainer(e.target.value)}>
                <option value="">— ingen —</option>
                {trainerNames.map(n=><option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          </div>

          {type==='logged' && (
            <>
              <label className="fld"><span>Innhold <em className="opt">(valgfritt)</em></span>
                <textarea rows={3} placeholder="hva ble trent — teknikker, drillinger, sparring …" value={content} onChange={e=>setContent(e.target.value)} style={{resize:'vertical'}}/>
              </label>
              {CAL_SPARRING.map(f=>(
                <div className="fld" key={f.key}>
                  <span>{f.label} <em className="opt">(minutter, valgfritt)</em></span>
                  <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
                    {CAL_SPARRING_MIN.map(m=>{
                      const valgt = sparring[f.key]===m;
                      return (
                        <button key={m} type="button" className="btn sm" aria-pressed={valgt}
                          onClick={()=>setSparring(s=>({...s,[f.key]: valgt ? null : m}))}
                          style={{minWidth:44, background: valgt?'var(--ink)':'transparent', color: valgt?'#fff':'var(--ink)', borderColor: valgt?'var(--ink)':undefined}}>
                          {m===0 ? 'ingen' : m}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {CAL_TAGCATS.map(cat=>(
                <div className="fld" key={cat.kind}>
                  <span>{cat.label}</span>
                  <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
                    {cat.tags.map(t=>(
                      <button key={t} type="button" onClick={()=>toggleTag(t)} className="btn sm"
                        style={{textTransform:'uppercase',fontSize:11,letterSpacing:'.08em',
                          background: tags.includes(t)?cat.color:'transparent', color: tags.includes(t)?'#fff':'var(--ink)', borderColor:cat.color}}>{calTagNavn(t)}</button>
                    ))}
                  </div>
                </div>
              ))}
              <div className="fld">
                <span>Nivå / egne temaer</span>
                <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:8}}>
                  {tagSugg.map(t=>(
                    <button key={t} type="button" onClick={()=>toggleTag(t)} className="btn sm" style={{textTransform:'uppercase',fontSize:11}}>+ {t}</button>
                  ))}
                </div>
                {treff.length>0 && (
                  <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:8}}>
                    {treff.map(t=>(
                      <button key={t} type="button" className="btn sm tag-forslag" onClick={()=>{ toggleTag(t); setCustom(''); }} style={{borderStyle:'dashed'}}>+ {calTagNavn(t)}</button>
                    ))}
                  </div>
                )}
                <div style={{display:'flex',gap:6}}>
                  <input type="text" placeholder="skriv et tema — forslag kommer opp" value={custom} onChange={e=>setCustom(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addCustom();}}}/>
                  <button type="button" className="btn ghost sm" onClick={addCustom}>Legg til</button>
                </div>
                {tags.length>0 && (
                  <div style={{display:'flex',gap:6,flexWrap:'wrap',marginTop:8}}>
                    {tags.map(t=>(
                      <span key={t} className="tag" style={{cursor:'pointer'}} onClick={()=>toggleTag(t)} title="klikk for å fjerne">{calTagNavn(t)} ✕</span>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {err && <div className="import-err">{err}</div>}
          <div className="modal-foot" style={{justifyContent:'space-between'}}>
            <div>
              {ex && (confirmDel
                ? <button className="btn ghost sm" disabled={busy} style={{color:'var(--coral-ink)'}} onClick={del}>Bekreft slett</button>
                : <button className="btn ghost sm" disabled={busy} onClick={()=>setConfirmDel(true)}>Slett</button>)}
            </div>
            <div style={{display:'flex',gap:8}}>
              <button className="btn ghost" onClick={onClose}>Avbryt</button>
              <button className="btn primary" disabled={busy} onClick={save}>{busy?'Lagrer…':(ex?'Lagre':'Opprett')}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- Kalender ---------- */
// Kalenderens rå gruppenavn → samme seks grupper som resten av dashboardet.
// Speiler dashNormGroup_ i Code.gs (enklere: tittel brukes ikke her).
function calGruppe(raw){
  const s = String(raw||'').toLowerCase().replace(/\*+\s*$/,'').trim();
  if(!s) return 'ukjent';
  if(s.includes('junior')||s.includes('knøtte')||s.includes('knotte')) return 'junior';
  if(s.includes('åpen matte')||s.includes('apen matte')||s.includes('open mat')) return 'åpen matte';
  if(s.includes('taktisk')||s.includes('grappling')) return 'taktisk';
  if(s.includes('dame')||s.includes('kvinne')) return 'damer';
  if(s.includes('nogi')||s.includes('no-gi')||s.includes('no gi')) return 'nogi';
  if(s.includes('gi')||s.includes('grunn')||s.includes('erfaren')) return 'gi';
  return 'ukjent';
}

/* ---------- Hurtigutfylling: flere økter i ett vindu ----------
   Brukes bak «Mangler innhold» (Kalender) og «Uten innhold» (Innhold). Hver økt
   er en rad med tittel, trener, innhold, sparringtid og temaer — alt kan fylles
   ut uten å åpne et skjema pr. økt. Utvalget fryses når vinduet åpnes; en økt
   går ut av lista når den er lagret med innhold (tekst eller temaer), og
   foreldren henter ferske tall ved lukking.
   Bare feltene som vises her sendes (updateSession fletter med resten). */
const calRaskFelt = o => ({
  title: o.title || '', trainer: o.trainer || '', content: o.content || '',
  tags: (o.tags || []).slice(),
  posSparMin: o.posSparMin != null ? o.posSparMin : null, friSparMin: o.friSparMin != null ? o.friSparMin : null,
});
// Forslag mens man skriver et eget tema (samme regel som i LogSessionModal).
function calTagTreff(tekst, valgte, kjenteTags){
  const q = calSlugRaa(tekst);
  if(!q) return [];
  const gamle = new Set(Object.keys(CAL_TAG_SAMME).filter(k=>k.indexOf(q)===0).map(k=>CAL_TAG_SAMME[k]));
  const alle = CAL_TAGCATS.flatMap(c=>c.tags).concat(CAL_NIVAA, kjenteTags || []);
  return Array.from(new Set(alle)).filter(t=>!valgte.includes(t))
    .map(t=>({ t, i: Math.min(...[t.indexOf(q), calSlugRaa(calTagNavn(t)).indexOf(q)].filter(x=>x>=0).concat(gamle.has(t) ? 0.5 : 99)) }))
    .filter(x=>x.i<99).sort((a,b)=>a.i-b.i).slice(0,6).map(x=>x.t);
}

function RaskRad({ okt, utkast, status, endret, trainerNames, kjenteTags, onEndre, onLagre }){
  const [eget, setEget] = React.useState('');
  const faste = new Set(CAL_TAGCATS.flatMap(c=>c.tags).concat(CAL_NIVAA));
  const toggle = t => onEndre({ tags: utkast.tags.includes(t) ? utkast.tags.filter(x=>x!==t) : utkast.tags.concat(t) });
  const leggTil = () => { const s = calSlug(eget); if(s && !utkast.tags.includes(s)) onEndre({ tags: utkast.tags.concat(s) }); setEget(''); };
  const treff = calTagTreff(eget, utkast.tags, kjenteTags);
  // Ny tag: det som er skrevet finnes ikke blant forslagene og er ikke valgt.
  const nySlug = calSlug(eget);
  const kanLages = !!nySlug && !utkast.tags.includes(nySlug) && !treff.includes(nySlug);
  const farge = (window.DASH_GRUPPE_FARGE && DASH_GRUPPE_FARGE[okt.group]) || CAL_GROUP_COLOR[okt.group] || 'var(--muted)';
  const gNavn = (window.DASH_GRUPPE_LABEL && DASH_GRUPPE_LABEL[okt.group]) || okt.group;
  const navn = trainerNames.includes(utkast.trainer) || !utkast.trainer ? trainerNames : trainerNames.concat(utkast.trainer);
  const brikke = (t, c) => {
    const pa = utkast.tags.includes(t);
    return <button key={t} type="button" className="rask-brikke" aria-pressed={pa} onClick={()=>toggle(t)}
      style={{ background: pa ? c : 'transparent', color: pa ? '#fff' : 'var(--ink)', borderColor: c }}>{calTagNavn(t)}</button>;
  };
  return (
    <div className={'rask-rad' + (status==='lagret' && !endret ? ' ferdig' : '')}>
      <div className="rask-kol">
        <div className="rask-meta">
          <span className="tag" style={{background:farge,color:'#fff'}}>{gNavn}</span>
          <strong>{fmtDate(okt.date)}{okt.time ? ' · '+okt.time : ''}</strong>
          {okt.attendance!=null && okt.attendance!=='' && <span className="dim">{okt.attendance} oppmøtt</span>}
        </div>
        <label className="rask-fld"><span>Tittel</span>
          <input type="text" value={utkast.title} placeholder="f.eks. closed guard — kimura" onChange={e=>onEndre({ title: e.target.value })}/></label>
        <label className="rask-fld"><span>Trener</span>
          <select value={utkast.trainer} onChange={e=>onEndre({ trainer: e.target.value })}>
            <option value="">— ingen —</option>
            {navn.map(n=><option key={n} value={n}>{n}</option>)}
          </select></label>
      </div>
      <div className="rask-kol">
        <label className="rask-fld"><span>Innhold</span>
          <textarea rows={4} value={utkast.content} placeholder="hva ble trent — teknikker, drillinger, sparring …" onChange={e=>onEndre({ content: e.target.value })}/></label>
        <div className="rask-to">
          {CAL_SPARRING.map(f=>(
            <label className="rask-fld" key={f.key}><span>{f.label}</span>
              <select value={utkast[f.key]==null ? '' : String(utkast[f.key])} onChange={e=>onEndre({ [f.key]: e.target.value==='' ? null : Number(e.target.value) })}>
                <option value="">ikke ført</option>
                {CAL_SPARRING_MIN.map(m=><option key={m} value={m}>{m===0 ? 'ingen' : m+' min'}</option>)}
              </select></label>
          ))}
        </div>
      </div>
      <div className="rask-kol">
        {CAL_TAGCATS.map(cat=>(
          <div className="rask-fld" key={cat.kind}><span>{cat.label}</span>
            <div className="rask-brikker">{cat.tags.map(t=>brikke(t, cat.color))}</div></div>
        ))}
        <div className="rask-fld"><span>Nivå og egne temaer</span>
          <div className="rask-brikker">
            {CAL_NIVAA.map(t=>brikke(t, 'var(--accent)'))}
            {utkast.tags.filter(t=>!faste.has(t)).map(t=>(
              <button key={t} type="button" className="rask-brikke" style={{background:'var(--ink)',color:'#fff',borderColor:'var(--ink)'}} onClick={()=>toggle(t)} title="trykk for å fjerne">{t} ✕</button>
            ))}
          </div>
          {(treff.length>0 || kanLages) && <div className="rask-brikker" style={{marginTop:6}}>
            {treff.map(t=><button key={t} type="button" className="rask-brikke tag-forslag" style={{borderStyle:'dashed'}} onClick={()=>{ toggle(t); setEget(''); }}>+ {calTagNavn(t)}</button>)}
            {kanLages && <button type="button" className="rask-brikke tag-ny" style={{borderStyle:'dashed',borderColor:'var(--accent)',color:'var(--accent-ink)'}} onClick={leggTil}>+ ny tag: {nySlug}</button>}
          </div>}
          <div style={{display:'flex',gap:6,marginTop:6}}>
            <input type="text" placeholder="ny tag — skriv, så kommer forslag" value={eget}
              onChange={e=>setEget(e.target.value)} onKeyDown={e=>{ if(e.key==='Enter'){ e.preventDefault(); leggTil(); } }}/>
            <button type="button" className="btn outline sm" style={{flex:'none'}} disabled={!nySlug || utkast.tags.includes(nySlug)} onClick={leggTil}>Legg til</button>
          </div>
        </div>
      </div>
      <div className="rask-fot">
        <span className={'rask-status' + (status && status.indexOf('feil')===0 ? ' feil' : '')}>
          {status==='lagrer' ? 'Lagrer …' : status && status.indexOf('feil')===0 ? status : endret ? 'Endret — ikke lagret' : status==='lagret' ? '✓ Lagret' : ''}
        </span>
        <button type="button" className="btn primary sm" disabled={!endret || status==='lagrer'} onClick={onLagre}>Lagre</button>
      </div>
    </div>
  );
}

function RaskUtfylling({ tittel, under, okter, ekstra, ekstraNavn, trainers, kjenteTags, onClose }){
  // Frosset utvalg: det som manglet da vinduet ble åpnet.
  const [rader] = React.useState(() => (okter || []).slice());
  const [ekstraRader] = React.useState(() => (ekstra || []).slice());
  const [visEkstra, setVisEkstra] = React.useState(false);
  // Økter som er lagret MED innhold går ut av lista, så den krymper mens man jobber.
  const [fort, setFort] = React.useState({});
  const alle = (visEkstra ? rader.concat(ekstraRader) : rader).filter(x=>!fort[x.id]);
  const [grunn, setGrunn] = React.useState(() => { const o = {}; rader.concat(ekstraRader).forEach(x => { o[x.id] = calRaskFelt(x); }); return o; });
  const [utkast, setUtkast] = React.useState(grunn);
  const [status, setStatus] = React.useState({});
  const trainerNames = (trainers || []).filter(t=>t.active!==false).map(t=>t.name);
  const erEndret = id => JSON.stringify(utkast[id]) !== JSON.stringify(grunn[id]);
  const endrede = alle.filter(x=>erEndret(x.id));
  const lagre = async id => {
    const felt = utkast[id];
    setStatus(s=>({ ...s, [id]: 'lagrer' }));
    try {
      await DASH_API.updateSession(id, { ...felt, title: felt.title.trim() });
      setGrunn(g=>({ ...g, [id]: felt }));
      setStatus(s=>({ ...s, [id]: 'lagret' }));
      if(felt.content.trim() || felt.tags.length) setFort(f=>({ ...f, [id]: true }));
    } catch(e){ setStatus(s=>({ ...s, [id]: 'feil: ' + (e.message || 'lagring feilet') })); }
  };
  // Én om gangen — Apps Script tåler dårlig mange samtidige skrivinger.
  const lagreAlle = async () => { for(const x of endrede) await lagre(x.id); };
  const opptatt = Object.keys(status).some(k=>status[k]==='lagrer');
  const lukk = () => { if(endrede.length && !window.confirm(`${endrede.length} ${endrede.length===1?'økt har':'økter har'} endringer som ikke er lagret. Lukke likevel?`)) return; onClose(); };
  const antFort = Object.keys(fort).length;
  const igjen = rader.filter(x=>!fort[x.id]).length;
  return (
    <div className="modal-backdrop" onClick={lukk}>
      <div className="modal rask" onClick={e=>e.stopPropagation()}>
        <div className="rask-topp">
          <div>
            <div className="grav-tittel">{tittel}</div>
            <div className="dim" style={{fontSize:12,marginTop:2}}>
              {igjen} {igjen===1?'økt':'økter'} igjen{under ? ' · '+under : ''}. Fyll ut rett i lista — økta går ut av lista når den er lagret med innhold.
            </div>
          </div>
          <button type="button" className="btn ghost sm" aria-label="Lukk" onClick={lukk}>✕</button>
        </div>
        <div className="rask-liste">
          {alle.length===0 && <div className="dim" style={{padding:'24px 4px',fontSize:13}}>{antFort ? 'Ferdig — alle øktene i lista er ført. 🎉' : 'Ingen økter mangler innhold her.'}</div>}
          {alle.map(x=>(
            <RaskRad key={x.id} okt={x} utkast={utkast[x.id]} status={status[x.id]} endret={erEndret(x.id)}
              trainerNames={trainerNames} kjenteTags={kjenteTags}
              onEndre={d=>setUtkast(u=>({ ...u, [x.id]: { ...u[x.id], ...d } }))} onLagre={()=>lagre(x.id)}/>
          ))}
          {ekstraRader.length>0 && (
            <button type="button" className="lenke-knapp" style={{margin:'12px 4px'}} onClick={()=>setVisEkstra(v=>!v)}>
              {visEkstra ? 'Skjul' : 'Vis'} {ekstraNavn || 'flere'} ({ekstraRader.length})
            </button>
          )}
        </div>
        <div className="rask-bunn">
          <span className="dim" style={{fontSize:12}}>{antFort>0 ? `${antFort} ført og tatt ut av lista · ` : ''}{endrede.length ? `${endrede.length} med endringer som ikke er lagret` : 'ingen ulagrede endringer'}</span>
          <span style={{display:'flex',gap:8}}>
            <button type="button" className="btn ghost" onClick={lukk}>Lukk</button>
            <button type="button" className="btn primary" disabled={!endrede.length || opptatt} onClick={lagreAlle}>{opptatt ? 'Lagrer …' : `Lagre alle${endrede.length ? ' ('+endrede.length+')' : ''}`}</button>
          </span>
        </div>
      </div>
    </div>
  );
}

const calUtenInnhold = x => !(String(x.content||'').trim() || (x.tags&&x.tags.length));

/* Lista bak «Mangler innhold» / «Mangler oppmøte»: økter i måneden som ikke er
   ferdig ført. Trykk på en rad → skjemaet; etter lagring er man tilbake i
   lista, og økta er borte fra den. Åpen matte står for seg — der er det
   ingen instruktør og normalt ikke noe innhold å føre. */
function ManglerListe({ type, rader, maaned, onVelg, onClose }){
  React.useEffect(() => {
    const k = e => { if(e.key==='Escape') onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const innhold = type==='innhold';
  const hoved = innhold ? rader.filter(x=>x.group!=='åpen matte') : rader;
  const apen = innhold ? rader.filter(x=>x.group==='åpen matte') : [];
  const [visApen, setVisApen] = React.useState(false);
  const rad = it => (
    <div key={it.id} className="grav-rad klikkbar mangler-rad" role="button" tabIndex={0}
      onClick={()=>onVelg(it)} onKeyDown={e=>{ if(e.key==='Enter') onVelg(it); }}>
      <span className="grav-navn">
        <strong>
          <span className="tag" style={{marginRight:6,textTransform:'capitalize',background:CAL_GROUP_COLOR[it.group],color:'#fff'}}>{it.group}</span>
          {it.title || <span className="dim" style={{fontWeight:400}}>uten tittel</span>}
        </strong>
        <span className="dim">{fmtDate(it.date)}{it.time ? ' · '+it.time : ''}{it.trainer ? ' · '+it.trainer : ' · ingen trener'}{it.attendance!=null && it.attendance!=='' ? ` · ${it.attendance} oppmøtt` : ''}</span>
      </span>
      <span className="grav-verdi" style={{color:'var(--accent-ink)'}}>Fyll ut →</span>
    </div>
  );
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal grav" onClick={e=>e.stopPropagation()}>
        <div className="grav-topp">
          <div>
            <div className="grav-tittel">{innhold ? 'Mangler innhold' : 'Mangler oppmøte'} · {maaned}</div>
            <div className="dim" style={{fontSize:12,marginTop:2}}>
              {rader.length===0 ? 'Alt er ført.' : `${hoved.length} ${hoved.length===1?'økt':'økter'}${apen.length ? ` med instruktør · ${apen.length} åpen matte` : ''}. Trykk på en økt for å fylle ut — du kommer tilbake hit etter lagring.`}
            </div>
          </div>
          <button type="button" className="btn ghost sm" aria-label="Lukk" onClick={onClose}>✕</button>
        </div>
        <div className="grav-liste">
          {rader.length===0 && <div className="dim" style={{padding:'18px 4px',fontSize:13}}>Ingen økter igjen i lista. 🎉</div>}
          {hoved.map(rad)}
          {apen.length>0 && (
            <>
              <button type="button" className="lenke-knapp" style={{margin:'12px 4px 6px'}} onClick={()=>setVisApen(v=>!v)}>
                {visApen ? 'Skjul' : 'Vis'} åpen matte ({apen.length}) — normalt uten innhold
              </button>
              {visApen && apen.map(rad)}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Kalender({ q, onEndreQ }){
  const gruppe = (q && q.g) || 'alle';
  // Forrige svar vises med en gang; det ferske hentes uansett.
  const [data, setData] = useCs(() => (DASH_API.sist ? DASH_API.sist('calendar') : null));
  const [err, setErr] = useCs('');
  const [cursor, setCursor] = useCs(() => { const d=new Date(); return { y:d.getFullYear(), m:d.getMonth() }; });
  const [selected, setSelected] = useCs(calToday());
  const [modal, setModal] = useCs(null); // {initial} | {dateDefault} | null
  const [mangler, setMangler] = useCs(null); // 'innhold' | 'oppmote' | null — lista bak tallkortet

  function load(){
    DASH_API.fetchCalendar().then(setData).catch(e=>setErr(e.message||'feil'));
  }
  useCe(() => { load(); }, []);

  // Tags brukt på tidligere økter, mest brukte først — til forslag i skjemaet.
  const kjenteTags = React.useMemo(() => {
    const n = {};
    ((data && data.sessions) || []).forEach(o => (o.tags || []).forEach(t => { n[t] = (n[t] || 0) + 1; }));
    return Object.keys(n).sort((x, y) => n[y] - n[x]);
  }, [data]);

  const byDate = React.useMemo(() => {
    const map = {};
    if(data){
      const med = x => gruppe === 'alle' || calGruppe(x.group) === gruppe;
      (data.sessions||[]).filter(med).forEach(s=> (map[s.date]||(map[s.date]=[])).push({ ...s, kind:'logged' }));
      (data.planned||[]).filter(med).forEach(p=> (map[p.date]||(map[p.date]=[])).push({ ...p, kind:'planned' }));
    }
    return map;
  }, [data, gruppe]);

  if(err && !data) return <div className="dim" style={{padding:20}}>Kunne ikke laste kalender: {err}</div>;
  if(!data) return <div className="dim" style={{padding:20}}>Laster kalender…</div>;

  const { y, m } = cursor;
  const first = new Date(y, m, 1);
  const startDow = (first.getDay() + 6) % 7; // mandag = 0
  const daysInMonth = new Date(y, m+1, 0).getDate();
  const cells = [];
  for(let i=0;i<startDow;i++) cells.push(null);
  for(let d=1; d<=daysInMonth; d++) cells.push(calYmd(new Date(y, m, d)));

  // Månedssum for valgt gruppe: økter, oppmøte og hvor mange som mangler
  // oppmøte eller innhold — det som trengs for å se om måneden er ført.
  const prefiks = `${y}-${String(m+1).padStart(2,'0')}`;
  const mndLogget = Object.keys(byDate).filter(d=>d.startsWith(prefiks))
    .reduce((a,d)=>a.concat(byDate[d].filter(x=>x.kind==='logged')), []);
  const medTall = mndLogget.filter(x=>x.attendance!=null && x.attendance!=='');
  const mndSum = {
    okter: mndLogget.length,
    oppmote: medTall.reduce((n,x)=>n+Number(x.attendance),0),
    utenTall: mndLogget.length - medTall.length,
    utenInnhold: mndLogget.filter(calUtenInnhold).length,
    planlagt: Object.keys(byDate).filter(d=>d.startsWith(prefiks)).reduce((n,d)=>n+byDate[d].filter(x=>x.kind==='planned').length,0),
  };

  // Lista bak «Mangler innhold» / «Mangler oppmøte». Regnes på nytt etter hver
  // lagring, så en økt forsvinner fra lista når den er fylt ut.
  const manglerRader = !mangler ? [] : mndLogget
    .filter(mangler==='innhold' ? calUtenInnhold : (x=>x.attendance==null || x.attendance===''))
    .sort((a,b)=>(a.date+(a.time||'')).localeCompare(b.date+(b.time||'')));

  const selItems = (byDate[selected] || []).slice().sort((a,b)=>String(a.time||'').localeCompare(String(b.time||'')));
  const onSaved = () => { setModal(null); load(); };

  return (
    <div>
      {onEndreQ && <Kontrollstripe q={{ g: gruppe }} onEndre={onEndreQ} vis={['g']} />}
      <div className="grid-4" style={{marginBottom:6}}>
        <KPI label={`Økter · ${MND_FULL[m]}`} value={fmtN(mndSum.okter)} delta={gruppeNavnAv(gruppe)}/>
        <KPI label="Snitt oppmøte" value={medTall.length ? (mndSum.oppmote/medTall.length).toFixed(1).replace('.',',') : '—'}
          delta={`${fmtN(mndSum.oppmote)} oppmøter · ${medTall.length} økter med tall`}/>
        <KPI label="Mangler oppmøte" value={fmtN(mndSum.utenTall)} delta={mndSum.utenTall > 0 ? 'loggede økter uten tall · trykk for liste' : 'loggede økter uten tall'} status={mndSum.utenTall > 0 ? 'handling' : null}
          onKlikk={mndSum.utenTall > 0 ? ()=>setMangler('oppmote') : null}/>
        <KPI label="Mangler innhold" value={fmtN(mndSum.utenInnhold)} delta={mndSum.utenInnhold > 0 ? 'uten tekst eller temaer · trykk for liste' : `uten tekst eller temaer · ${mndSum.planlagt} planlagt`} status={mndSum.utenInnhold > 0 ? 'handling' : null}
          onKlikk={mndSum.utenInnhold > 0 ? ()=>setMangler('innhold') : null}/>
      </div>
      <div className="section-h" style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
        <span>{MND_FULL[m]} {y}</span>
        <span style={{display:'flex',gap:6}}>
          <button className="btn ghost sm" onClick={()=>setCursor(c=>{const nm=c.m-1; return nm<0?{y:c.y-1,m:11}:{y:c.y,m:nm};})}>←</button>
          <button className="btn ghost sm" onClick={()=>{const d=new Date(); setCursor({y:d.getFullYear(),m:d.getMonth()}); setSelected(calToday());}}>I dag</button>
          <button className="btn ghost sm" onClick={()=>setCursor(c=>{const nm=c.m+1; return nm>11?{y:c.y+1,m:0}:{y:c.y,m:nm};})}>→</button>
        </span>
      </div>

      <div className="cal-delt">
        <Tile title="Måned" corner="kalender">
          <div style={{display:'grid',gridTemplateColumns:'repeat(7,1fr)',gap:4}}>
            {DAY_HDR.map(d=><div key={d} className="dim" style={{fontSize:11,textTransform:'uppercase',letterSpacing:'.1em',textAlign:'center',padding:'4px 0'}}>{d}</div>)}
            {cells.map((ymd,i)=>{
              if(!ymd) return <div key={'e'+i}/>;
              const items = byDate[ymd] || [];
              const isSel = ymd===selected, isToday = ymd===calToday();
              return (
                <button key={ymd} onClick={()=>setSelected(ymd)} style={{
                  minHeight:64, padding:6, textAlign:'left', cursor:'pointer',
                  border: isSel?'2px solid var(--accent)':'1px solid var(--border)',
                  borderRadius:10, background: isToday?'var(--accent-soft,rgba(123,110,246,.08))':'var(--card,#fff)'}}>
                  <div style={{fontSize:12,fontWeight:isToday?700:500}}>{parseInt(ymd.slice(8),10)}</div>
                  <div style={{display:'flex',gap:3,flexWrap:'wrap',marginTop:4}}>
                    {items.slice(0,4).map((it,j)=>(
                      <span key={j} title={it.title||it.group} style={{width:7,height:7,borderRadius:2,
                        background:CAL_GROUP_COLOR[it.group]||'#999', opacity: it.kind==='planned'?0.45:1}}/>
                    ))}
                    {items.length>4 && <span className="dim" style={{fontSize:11}}>+{items.length-4}</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </Tile>

        <Tile title={fmtDate(selected)} corner="dag">
          <div style={{display:'flex',gap:6,marginBottom:12}}>
            <button className="btn primary sm" onClick={()=>setModal({ dateDefault:selected, type:'logged' })}>+ Logg økt</button>
            <button className="btn outline sm" onClick={()=>setModal({ dateDefault:selected, type:'planned' })}>+ Planlegg</button>
          </div>
          {selItems.length===0 && <div className="dim" style={{fontSize:12}}>Ingen økter denne dagen.</div>}
          {selItems.map((it,i)=>(
            <div key={i} onClick={()=>setModal({ initial: it })} style={{cursor:'pointer',padding:'10px 0',borderTop:i?'1px solid var(--border)':'none'}}>
              <div style={{display:'flex',justifyContent:'space-between',gap:8,alignItems:'center'}}>
                <span style={{fontWeight:600,fontSize:13}}>
                  <span className="tag" style={{marginRight:6,textTransform:'capitalize',background:CAL_GROUP_COLOR[it.group],color:'#fff'}}>{it.group}</span>
                  {it.title || <span className="dim">uten tittel</span>}
                </span>
                <span className="dim" style={{fontSize:11,whiteSpace:'nowrap'}}>{it.time||'—'}{it.kind==='planned'?' · planlagt':''}</span>
              </div>
              {it.content && <div className="dim" style={{fontSize:12,marginTop:4,lineHeight:1.5}}>{it.content}</div>}
              {it.tags && it.tags.length>0 && <div style={{display:'flex',gap:4,flexWrap:'wrap',marginTop:6}}>{it.tags.map(t=><span key={t} className="tag" style={{fontSize:11}}>{calTagNavn(t)}</span>)}</div>}
              {it.kind==='logged' && calSparringTekst(it) && <div className="dim" style={{fontSize:11,marginTop:4}}>{calSparringTekst(it)}</div>}
              {it.kind==='logged' && it.attendance!=null && <div className="dim" style={{fontSize:11,marginTop:4}}>{it.attendance} oppmøtt</div>}
            </div>
          ))}
        </Tile>
      </div>

      {mangler==='innhold' && !modal && <RaskUtfylling tittel={`Mangler innhold · ${MND_FULL[m]} ${y}`} under={gruppeNavnAv(gruppe)}
        okter={manglerRader.filter(x=>x.group!=='åpen matte')} ekstra={manglerRader.filter(x=>x.group==='åpen matte')} ekstraNavn="åpen matte — normalt uten innhold"
        trainers={data.trainers} kjenteTags={kjenteTags} onClose={()=>{ setMangler(null); load(); }}/>}
      {mangler==='oppmote' && !modal && <ManglerListe type={mangler} rader={manglerRader} maaned={`${MND_FULL[m]} ${y}`}
        onVelg={it=>setModal({ initial: it })} onClose={()=>setMangler(null)}/>}
      {modal && <LogSessionModal
        initial={modal.initial || null}
        dateDefault={modal.dateDefault}
        defaultType={modal.type}
        trainers={data.trainers}
        kjenteTags={kjenteTags}
        onClose={()=>setModal(null)}
        onSaved={onSaved}/>}
    </div>
  );
}

Object.assign(window, { RaskUtfylling, Kalender, LogSessionModal, calSparringTekst, calTagNavn });
