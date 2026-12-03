/* Member profile slide-over + grading dialog + timeline.
   Uses window globals from belt-system.jsx and members-store.jsx. */
const { useState: useStateP } = React;

// Standardlista fra før trenerlista fantes i Sheets. Brukes for navn som
// ennå ikke står i trainers-arket (se trenerOversikt).
const INSTRUKTORER = ['Frank R. Dahl','John-Anders Frøhlich','Magnus Andersen','Andreas Høier'];
// Felles trenerliste = trainers-arket + standardnavn som ikke står der ennå.
// Et standardnavn er aktivt (vises i kalenderen) bare når arket er tomt —
// det er slik kalenderen faller tilbake i dag — og graderer alltid.
// graderere: standardrekkefølgen først (første er forvalgt), så resten alfabetisk.
function trenerOversikt(trenere){
  const ark = Array.isArray(trenere) ? trenere : [];
  const norm = s => String(s || '').trim().toLowerCase();
  const std = INSTRUKTORER.filter(n => !ark.some(t => norm(t.name) === norm(n)))
    .map(n => ({ id:'', name:n, active: ark.length === 0, graderer:true, standard:true }));
  const alle = ark.concat(std).sort((a, b) => a.name.localeCompare(b.name, 'nb'));
  const g = alle.filter(t => t.graderer).map(t => t.name);
  const rang = n => { const i = INSTRUKTORER.findIndex(x => norm(x) === norm(n)); return i < 0 ? 99 : i; };
  return { alle, std, graderere: g.sort((a, b) => rang(a) - rang(b) || a.localeCompare(b, 'nb')) };
}
const ANNEN_GRADERER = '__annen__';
// Lokal dato, ikke toISOString(): UTC-datoen er «i går» før kl. 01/02 norsk tid.
const todayP = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
function fmtDate(iso){
  if(!iso) return '—';
  try { return new Date(iso).toLocaleDateString('nb-NO',{day:'numeric',month:'short',year:'numeric'}); }
  catch(e){ return iso; }
}
function tenure(iso){
  if(!iso) return '—';
  const y = (Date.now()-new Date(iso))/(365.25*86400000);
  return y<1 ? Math.round(y*12)+' mnd' : y.toFixed(1)+' år';
}
function initials(n){ return n.split(/\s+/).slice(0,2).map(w=>w[0]||'').join('').toUpperCase(); }

/* ---------- Grading dialog (single + bulk, stripe + belt) ---------- */
function GradeDialog({ targets, single, member, initialMode='belte', onClose }){
  const { actions, trenere } = useMembers();
  const { graderere } = trenerOversikt(trenere);
  const isBulk = !single;
  const curBelt = single ? member.grading.current.belt : 'Hvit';
  const curStripes = single ? member.grading.current.stripes : 0;

  const [mode, setMode] = useStateP(initialMode); // 'stripe' | 'belte'
  const [belt, setBelt] = useStateP(single ? curBelt : 'Blå');
  const [stripes, setStripes] = useStateP(0);
  const [date, setDate] = useStateP(todayP());
  // «Annen …» = navn skrives inn (gjesteinstruktør på seminar o.l.).
  const [byValg, setByValg] = useStateP(graderere[0] || ANNEN_GRADERER);
  const [annen, setAnnen] = useStateP('');
  const by = byValg === ANNEN_GRADERER ? annen.trim() : byValg;
  const [note, setNote] = useStateP('');

  const canStripe = single ? curStripes < window.maxStripes : true;

  function apply(){
    if(mode==='stripe') actions.awardStripe(targets, { date, by, note });
    else actions.awardBelt(targets, { belt, stripes, date, by, note });
    onClose();
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={e=>e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="modal-kicker">{isBulk ? `Masse­gradering · ${targets.length} medlemmer` : 'Gradering'}</div>
            <div className="modal-title">{single ? member.navn : 'Gradér valgte'}</div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Lukk">✕</button>
        </div>

        <div className="seg">
          <button className={mode==='stripe'?'on':''} disabled={single&&!canStripe} onClick={()=>setMode('stripe')}>+ Stripe</button>
          <button className={mode==='belte'?'on':''} onClick={()=>setMode('belte')}>Nytt belte</button>
        </div>

        {mode==='stripe' ? (
          <div className="dlg-body">
            {single ? (
              <div className="preview-row">
                <BeltGraphic belt={curBelt} stripes={Math.min(window.maxStripes,curStripes+1)} height={34} width={150}/>
                <div style={{fontSize:13}}>
                  <strong>{curBelt}</strong> · {curStripes} → <strong>{Math.min(window.maxStripes,curStripes+1)} striper</strong>
                </div>
              </div>
            ) : (
              <div className="hint">Gir <strong>+1 stripe</strong> til alle valgte (maks 4 — de som allerede har 4 hoppes over).</div>
            )}
          </div>
        ) : (
          <div className="dlg-body">
            <label className="fld">
              <span>Belte</span>
              <select value={belt} onChange={e=>setBelt(e.target.value)}>
                <optgroup label="Voksenbelter">{ADULT_BELTS.map(b=> <option key={b} value={b}>{b}</option>)}</optgroup>
                <optgroup label="Juniorbelter">{JUNIOR_BELTS.map(b=> <option key={b} value={b}>{b}</option>)}</optgroup>
              </select>
            </label>
            <div className="fld">
              <span>Striper ved tildeling</span>
              <Stepper value={stripes} onChange={setStripes}/>
            </div>
            <div className="preview-row">
              <BeltGraphic belt={belt} stripes={stripes} height={34} width={150}/>
              <div style={{fontSize:13}}><strong>{belt}</strong>{stripes>0?` · ${stripes} striper`:''}</div>
            </div>
          </div>
        )}

        <div className="dlg-grid2">
          <label className="fld">
            <span>Dato</span>
            <input type="date" value={date} max={todayP()} onChange={e=>setDate(e.target.value)}/>
          </label>
          <label className="fld">
            <span>Gradert av</span>
            <select value={byValg} onChange={e=>setByValg(e.target.value)}>
              {graderere.map(n=> <option key={n} value={n}>{n}</option>)}
              <option value={ANNEN_GRADERER}>Annen …</option>
            </select>
          </label>
        </div>
        {byValg===ANNEN_GRADERER && (
          <label className="fld">
            <span>Navn på den som graderte</span>
            <input type="text" value={annen} maxLength={80} autoFocus placeholder="f.eks. gjesteinstruktør på seminar"
              onChange={e=>setAnnen(e.target.value)}/>
          </label>
        )}
        <label className="fld">
          <span>Notat <em className="opt">(valgfritt)</em></span>
          <input type="text" placeholder="f.eks. graderingsdag vår 2026" value={note} onChange={e=>setNote(e.target.value)}/>
        </label>

        <div className="modal-foot">
          <button className="btn ghost" onClick={onClose}>Avbryt</button>
          <button className="btn primary" onClick={apply} disabled={!by} title={!by ? 'Skriv inn hvem som graderte' : ''}>
            {mode==='stripe' ? (isBulk?`Gi stripe til ${targets.length}`:'Registrer stripe') : (isBulk?`Sett belte for ${targets.length}`:'Registrer belte')}
          </button>
        </div>
      </div>
    </div>
  );
}

function Stepper({ value, onChange, min=0, max=4 }){
  return (
    <div className="stepper">
      <button onClick={()=>onChange(Math.max(min,value-1))} disabled={value<=min}>−</button>
      <span className="tabular">{value}</span>
      <button onClick={()=>onChange(Math.min(max,value+1))} disabled={value>=max}>+</button>
    </div>
  );
}

/* ---------- Timeline ---------- */
// Tidslinja viser graderinger og oppfølging om hverandre, sortert på dato.
// Oppfølgingsradene (dash_followup) har ingen belte, så de tegnes med en
// nøytral prikk i stedet for beltegrafikk.
const FU_ETIKETT = { kontaktet:'Kontaktet', utsatt:'Utsatt', notat:'Notat' };
const FU_FARGE = { kontaktet:'#34B98C', utsatt:'#E0B03A', notat:'#A6A3BD' };
const FU_LISTE = { stille:'stille medlemmer', intro:'intro-oppfølging',
  grad:'graderingsklare', fallende:'fallende oppmøte' };

function Timeline({ history, followup }){
  const grad = (history || []).map(e => ({ ...e, _fu: false }));
  const fu = (followup || []).map(f => ({ ...f, _fu: true, id: f.id, date: f.dato }));
  const items = [...grad, ...fu]
    .sort((a,b) => String(a.date).localeCompare(String(b.date)))
    .reverse();
  return (
    <div className="timeline">
      {items.map((e,i)=>{
        if(e._fu) return (
          <div className="tl-item" key={e.id||('fu'+i)}>
            <div className="tl-dot" style={{background: FU_FARGE[e.status] || FU_FARGE.notat, boxShadow:'inset 0 0 0 1px rgba(0,0,0,.15)'}}/>
            <div className="tl-body">
              <div className="tl-top">
                <strong>{FU_ETIKETT[e.status] || 'Oppfølging'}</strong>
                <span className="tl-date">{fmtDate(e.date)}</span>
              </div>
              <div className="tl-sub">
                <span>{FU_LISTE[e.liste] || e.liste}</span>
                {e.status==='utsatt' && e.utsattTil && <span>· til {fmtDate(e.utsattTil)}</span>}
                {e.av && <span className="tl-by">· {e.av}</span>}
              </div>
              {e.notat && <div className="tl-note">"{e.notat}"</div>}
            </div>
          </div>
        );
        const m = beltMeta(e.belt);
        const label = e.kind==='innmelding' ? 'Innmeldt i klubben'
          : e.kind==='belte' ? `Gradert til ${e.belt}`
          : e.kind==='stripe' ? `${e.stripes}. stripe` : 'Justert';
        return (
          <div className="tl-item" key={e.id||i}>
            <div className="tl-dot" style={{background:m.base, boxShadow:'inset 0 0 0 1px rgba(0,0,0,.15)'}}/>
            <div className="tl-body">
              <div className="tl-top">
                <strong>{label}</strong>
                <span className="tl-date">{fmtDate(e.date)}</span>
              </div>
              <div className="tl-sub">
                <BeltGraphic belt={e.belt} stripes={e.stripes} height={15} width={42}/>
                <span>{e.belt}{e.stripes?` · ${e.stripes} striper`:''}</span>
                {e.by && <span className="tl-by">· {e.by}</span>}
              </div>
              {e.note && <div className="tl-note">"{e.note}"</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- Profile slide-over ---------- */
// Fanger render-feil i én del av profilen. Uten denne tar React ned hele
// siden (blank skjerm) når ett kort krasjer. Feilteksten vises, så den kan
// meldes videre.
class KortFeilgrense extends React.Component {
  constructor(p){ super(p); this.state = { feil: null }; }
  static getDerivedStateFromError(feil){ return { feil }; }
  componentDidCatch(feil, info){ console.error('Medlemskort-feil:', feil, info && info.componentStack); }
  render(){
    if (!this.state.feil) return this.props.children;
    return (
      <div className="so-card" style={{fontSize:12.5, lineHeight:1.6}}>
        <div className="so-card-h"><span>Trend og innhold</span></div>
        <div className="muted">Denne delen feilet: <code>{String(this.state.feil && this.state.feil.message || this.state.feil)}</code></div>
      </div>
    );
  }
}

function MemberProfile({ member, onClose }){
  const { actions, followup, live } = useMembers();
  // Oppfølgingshistorikken for dette medlemmet — logges fra «I dag».
  const fuMine = (followup || []).filter(f => f.memberId === member.id);
  const [dlg, setDlg] = useStateP(null); // 'stripe'|'belte'
  const g = member.grading;
  const minor = !!member.minor; // barn: kun fornavn + belte/oppmøte, ingen bakgrunnsdata
  const edited = actions.isEdited(member.id);
  const promotions = g.history.filter(e=>e.kind==='belte').length;
  // Den graderingen «Angre siste» fjerner: samme valg som undoLast i
  // members-store (høyeste rekkefølgenummer som ikke er innmeldingen).
  const sisteGradering = g.history.filter(e=>e.kind!=='innmelding')
    .reduce((siste, e) => (!siste || (e._seq||0) >= (siste._seq||0)) ? e : siste, null);
  // Ett klikk slettet en gradering uten spørsmål. Nå sier vi hva som fjernes.
  const angreSiste = () => {
    if(!sisteGradering) return;
    const hva = `${sisteGradering.belt}${sisteGradering.stripes>0 ? ` · ${sisteGradering.stripes} ${sisteGradering.stripes===1?'stripe':'striper'}` : ''} (${fmtDate(sisteGradering.date)})`;
    if(window.confirm(`Fjerne siste gradering for ${member.navn}?\n\n${hva}\n\nDette kan ikke angres.`)) actions.undoLast(member.id);
  };

  // Bare et klikk på selve bakgrunnen lukker profilen. Før boblet klikket fra
  // graderingsdialogens bakgrunn hit, så «klikk utenfor dialogen» lukket begge.
  return (
    <div className="slideover-backdrop" onClick={e=>{ if(e.target===e.currentTarget) onClose(); }}>
      <aside className="slideover" onClick={e=>e.stopPropagation()}>
        <div className="so-top">
          <button className="icon-btn" onClick={onClose} aria-label="Lukk">✕</button>
        </div>

        <div className="profile-hero">
          <div className="avatar" style={{background:beltMeta(g.current.belt).base}}>
            <span style={{color:beltMeta(g.current.belt).ink}}>{initials(member.navn)}</span>
          </div>
          <div style={{minWidth:0}}>
            <div className="ph-name">{member.navn}{edited && <span className="tag amber" style={{marginLeft:8,verticalAlign:'middle'}}>endret</span>}</div>
            <div className="ph-meta">
              <span className="tag green">{member.kategori}</span>
              <span>· medlem i {tenure(member.innmeldingsdato)}</span>
              {member.alder!=null && <span>· {member.alder} år</span>}
            </div>
          </div>
        </div>

        {/* Belte og graderingsknapper står ØVERST: gradering er det vanligste
            man gjør i profilen, og lå før under to store kort. */}
        <div className="so-card">
          <div className="so-card-h">
            <span>Belte & gradering</span>
            {edited && <button className="mini-link" onClick={()=>actions.resetMember(member.id)}>tilbakestill</button>}
          </div>
          <div className="belt-hero">
            <BeltGraphic belt={g.current.belt} stripes={g.current.stripes} height={46}/>
          </div>
          <div className="belt-hero-meta">
            <div><strong style={{fontSize:16}}>{g.current.belt}</strong>{g.current.stripes>0 && <span className="muted"> · {g.current.stripes} {g.current.stripes===1?'stripe':'striper'}</span>}</div>
            <div className="muted" style={{fontSize:12}}>oppnådd {fmtDate(g.current.since)} · {promotions} graderinger totalt</div>
          </div>
          <div className="btn-row">
            <button className="btn primary sm" onClick={()=>setDlg('stripe')} disabled={g.current.stripes>=window.maxStripes}>+ Gi stripe</button>
            <button className="btn outline sm" onClick={()=>setDlg('belte')}>Gi nytt belte</button>
            <button className="btn ghost sm" onClick={angreSiste} disabled={!sisteGradering}>Angre siste</button>
          </div>
        </div>

        {/* Personlig dashboard: trend, gruppemiks og innholdsprofil. Bak en
            feilgrense, så en feil her aldri blanker hele dashboardet. */}
        <KortFeilgrense key={member.id}>
          {typeof window.MemberDash === 'function'
            ? <window.MemberDash member={member} live={live}/>
            : <div className="so-card muted" style={{fontSize:12.5}}>Trend og innholdsprofil ble ikke lastet. Last siden på nytt (Ctrl/Cmd+Shift+R).</div>}
        </KortFeilgrense>

        {/* Historikk — eget kort under trend og innhold */}
        <div className="so-card">
          <div className="so-card-h" style={{marginBottom:10}}>
            <span>Historikk</span>
            {fuMine.length>0 && <span className="muted" style={{fontSize:11}}>gradering + oppfølging</span>}
          </div>
          <Timeline history={g.history} followup={fuMine}/>
        </div>

        {/* Membership / payment — skjult for mindreårige */}
        {!minor && (
        <div className="so-card">
          <div className="so-card-h"><span>Medlemskap & betaling</span></div>
          <dl className="kv">
            <div><dt>Medlemstype</dt><dd>{member.medlemstype||'—'}</dd></div>
            <div><dt>Pris</dt><dd>{member.prisMnd?`${member.prisMnd} kr/mnd`:'—'}</dd></div>
            <div><dt>Innmeldt</dt><dd>{fmtDate(member.innmeldingsdato)}</dd></div>
            <div><dt>Kategori</dt><dd>{member.kategori}</dd></div>
          </dl>
        </div>
        )}

        {/* Attendance */}
        <div className="so-card">
          <div className="so-card-h"><span>Oppmøte & deltagelse</span></div>
          <dl className="kv">
            <div><dt>Registrerte oppmøter</dt><dd><strong style={{color:'var(--accent-ink)'}}>{fmtN(member.oppmote.checkins)}</strong></dd></div>
            {member.oppmote.pct!=null && <div><dt>Oppmøteandel</dt><dd>{fmtPct(member.oppmote.pct)}</dd></div>}
            <div><dt>Sist sett</dt><dd>{fmtDate(member.oppmote.sisteOppmote)}</dd></div>
          </dl>
          {member.oppmote.recent && member.oppmote.recent.length>0 && (
            <div style={{marginTop:14}}>
              <div className="kv-h">Siste økter</div>
              <div className="attend-list">
                {member.oppmote.recent.map((s,i)=>(
                  <div key={i} className="attend-row" style={{display:'flex',justifyContent:'space-between',gap:10,padding:'6px 0',borderTop:i?'1px solid var(--border)':'none',fontSize:12.5}}>
                    <span style={{minWidth:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>
                      {s.group && <span className="tag" style={{marginRight:6,textTransform:'capitalize'}}>{s.group}</span>}
                      {s.title || <span className="muted">økt uten tittel</span>}
                    </span>
                    <span className="muted" style={{whiteSpace:'nowrap'}}>{fmtDate(s.date)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Contact + guardians — skjult for mindreårige (personvern) */}
        {minor ? (
        <div className="so-card">
          <div className="so-card-h"><span>Personvern</span></div>
          <div className="muted" style={{fontSize:12.5, lineHeight:1.6}}>
            Dette er et mindreårig medlem. Klubben viser kun fornavn og
            treningsdata (belte, gradering, oppmøte) — kontaktinfo, adresse,
            fødselsdato og foresatte vises ikke her.
          </div>
        </div>
        ) : (
        <div className="so-card">
          <div className="so-card-h"><span>Kontakt</span></div>
          <dl className="kv">
            <div><dt>E-post</dt><dd style={{wordBreak:'break-all'}}>{member.epost ? <a className="kv-lenke" href={'mailto:'+member.epost}>{member.epost}</a> : '—'}</dd></div>
            <div><dt>Mobil</dt><dd>{member.mobil ? <a className="kv-lenke" href={'tel:'+String(member.mobil).replace(/[^+\d]/g,'')}>{member.mobil}</a> : '—'}</dd></div>
            <div><dt>Adresse</dt><dd>{member.adresse? `${member.adresse}, ${member.postnr} ${member.poststed}`:'—'}</dd></div>
          </dl>
          {member.foresatte && member.foresatte.length>0 && (
            <div style={{marginTop:12}}>
              <div className="kv-h">Foresatte</div>
              {member.foresatte.map((f,i)=>(
                <div key={i} className="guardian">{f.navn}{f.tel?` · ${f.tel}`:''}</div>
              ))}
            </div>
          )}
        </div>
        )}
      </aside>

      {dlg && <GradeDialog single member={member} targets={[member.id]} initialMode={dlg} onClose={()=>setDlg(null)}/>}
    </div>
  );
}

Object.assign(window, { GradeDialog, MemberProfile, Timeline, Stepper, fmtDate, tenure, initials, INSTRUKTORER, trenerOversikt });
