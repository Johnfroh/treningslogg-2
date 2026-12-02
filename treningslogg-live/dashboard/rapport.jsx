/* Rapportmotor — bygger en utskriftsvennlig rapport av valgte seksjoner over
   en valgt periode. Åpnes i eget vindu og skrives ut / lagres som PDF.
   UI-en ligger i data-panel.jsx; denne fila regner og rendrer.

   Personvern: rapporten er en fil som sendes videre, så ALLE navngis som
   «Fornavn E.» — også voksne. Mindreårige er dessuten maskert i api.js før
   dataene kommer hit. mrNavn() klarer aldri å skrive ut et helt etternavn,
   uansett hvilken kilde navnet kommer fra.

   Periodegranularitet er KALENDERMÅNED. Økonomi lagres pr. måned og oppmøte
   pr. medlem likeså; en dag-presis periode ville gitt tall som ikke summerer
   opp mot det brukeren ba om. Øktlista er dag-eksakt inne i perioden. */
const { useState: useMr } = React;

const MR_MND = ['januar','februar','mars','april','mai','juni','juli','august','september','oktober','november','desember'];
const MR_MND_K = ['jan','feb','mar','apr','mai','jun','jul','aug','sep','okt','nov','des'];
const MR_ISO = /^\d{4}-\d{2}-\d{2}$/;
// Med capture-grupper: mrSkyv/mrMndNavn leser m[1] og m[2]. Uten dem er begge
// undefined, og Date.UTC(NaN, NaN) kaster «Invalid time value».
const MR_YM = /^(\d{4})-(\d{2})$/;

function mrEsc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function mrMndNavn(ym){ const m=MR_YM.exec(String(ym||'')); return m? MR_MND[+m[2]-1]+' '+m[1] : String(ym||''); }
function mrMndKort(ym){ const m=MR_YM.exec(String(ym||'')); return m? MR_MND_K[+m[2]-1]+' '+m[1] : String(ym||''); }
// Legg til n måneder på en 'YYYY-MM' (n kan være negativ).
function mrSkyv(ym, n){
  const m=MR_YM.exec(String(ym||'')); if(!m) return '';
  return new Date(Date.UTC(+m[1], +m[2]-1+(n||0), 1)).toISOString().slice(0,7);
}
function mrMndListe(fra, til){
  if(!MR_YM.test(fra||'') || !MR_YM.test(til||'') || fra>til) return [];
  const ut=[]; let x=fra;
  while(x<=til && ut.length<240){ ut.push(x); x=mrSkyv(x,1); }
  return ut;
}
function mrPeriodeNavn(fra, til){
  if(fra===til) return mrMndNavn(fra);
  return mrMndKort(fra)+' – '+mrMndKort(til);
}
function mrDagMnd(iso){
  if(!MR_ISO.test(iso||'')) return String(iso||'');
  return parseInt(iso.slice(8,10),10)+'. '+MR_MND_K[parseInt(iso.slice(5,7),10)-1];
}
// «Fornavn E.» — for alle. Klarer aldri å skrive ut et helt etternavn: der
// bare et sammensatt navn finnes (f.eks. avgangsrader), kortes siste ledd.
function mrNavnDeler(m){
  const hele=String(m.navn||'').trim();
  const deler=hele? hele.split(/\s+/) : [];
  const fornavn=(m.fornavn||'').trim() || deler[0] || 'Medlem';
  const etter=(m.etternavn||'').trim() || (deler.length>1 ? deler[deler.length-1] : '');
  const init=(m.initial||'').trim() || (etter ? etter.charAt(0).toUpperCase()+'.' : '');
  return { fornavn, etter, init };
}
function mrNavnBasis(m){
  const n=mrNavnDeler(m);
  return (n.fornavn+' '+n.init).trim();
}
// To ulike personer kan bli samme «Andreas H.». I en handlingsliste med
// «Ansvarlig» er det ubrukelig, så kollisjoner får flere bokstaver av
// etternavnet («Andreas Ha.» / «Andreas He.») — aldri hele etternavnet.
// Kartet bygges på nytt av buildRapportData for hver rapport (id → navn).
let MR_NAVN_UNIK=new Map();
function mrLagNavnekart(personer){
  const grupper={};
  personer.forEach(p=>{
    if(!p || p.id==null || p.id==='') return;
    const b=mrNavnBasis(p);
    (grupper[b]||(grupper[b]=new Map())).set(String(p.id), p);
  });
  const kart=new Map();
  Object.keys(grupper).forEach(b=>{
    const g=grupper[b];
    if(g.size<2) return;
    const liste=[...g.values()].map(p=>({ id:String(p.id), ...mrNavnDeler(p) }));
    liste.forEach(p=>{
      // Flest mulige bokstaver er lengde-1, så hele etternavnet aldri skrives.
      for(let n=2; n<p.etter.length; n++){
        const pre=p.etter.slice(0,n).toLowerCase();
        const kollisjon=liste.some(q=> q.id!==p.id && q.etter.slice(0,n).toLowerCase()===pre);
        if(!kollisjon){ kart.set(p.id, p.fornavn+' '+p.etter.charAt(0).toUpperCase()+p.etter.slice(1,n)+'.'); return; }
      }
    });
  });
  return kart;
}
function mrNavn(m){
  if(!m) return 'Ukjent';
  if(m.id!=null && MR_NAVN_UNIK.has(String(m.id))) return MR_NAVN_UNIK.get(String(m.id));
  return mrNavnBasis(m);
}
function mrDagerSiden(iso){
  if(!iso) return null;
  const t=new Date(iso).getTime();
  if(isNaN(t)) return null;
  return Math.floor((Date.now()-t)/86400000);
}
function mrSiden(iso){
  const d=mrDagerSiden(iso);
  if(d==null) return 'aldri registrert';
  if(d<=0) return 'i dag';
  if(d<14) return d+' dager siden';
  if(d<60) return Math.round(d/7)+' uker siden';
  return Math.round(d/30.4)+' mnd siden';
}
// Siste gradering som faktisk er en gradering (innmelding teller ikke).
function mrSistGradert(m){
  const h=(m.grading && m.grading.history) || [];
  let best='';
  h.forEach(e=>{ if(e.kind!=='innmelding' && MR_ISO.test(e.date||'') && e.date>best) best=e.date; });
  if(best) return best;
  const cur=m.grading && m.grading.current;
  return (cur && MR_ISO.test(cur.since||'')) ? cur.since : '';
}
// Sortering av «Klar for»: belte (2) før stripe (1) før ingen (0).
function mrKlarRang(r){ return r.klar ? (r.klar.type==='belte' ? 2 : 1) : 0; }
function mrKlarTekst(r){ return r.klar ? (r.klar.type==='belte' ? 'Belte' : 'Stripe') + (r.klar.barn ? ' · barn' : '') : ''; }
function mrBelteTekst(m){
  const c=(m.grading && m.grading.current) || {};
  const st=Number(c.stripes||0);
  return (c.belt||'Hvit') + (st>0 ? ' ' + '●'.repeat(Math.min(st,4)) : '');
}
// Klubbregel i Bodø JJ: striper gis til hvitt belte og til samtlige barn
// (junior-beltene, der stripene er hele progresjonen). Fargede voksenbelter —
// blå og oppover — får ikke striper her, og ville bare stått som «0 striper,
// aldri» og druknet lista.
function mrFaarStriper(belt){
  if(!belt || belt==='Hvit') return true;
  return isJuniorBelt(belt);
}
// Siste stripe og siste beltegradering hver for seg. Har man ingen striper
// ennå, er det beltedatoen som er «siden»-punktet — ikke innmeldingen, med
// mindre vi mangler beltedato også.
function mrStripeInfo(m){
  const h=(m.grading && m.grading.history) || [];
  const sortert=h.filter(e=>MR_ISO.test(e.date||''))
    .slice().sort((a,b)=> a.date===b.date ? (a._seq||0)-(b._seq||0) : a.date.localeCompare(b.date));
  let sisteStripe='', sisteBelte='', innmeldt='';
  sortert.forEach(e=>{
    if(e.kind==='stripe') sisteStripe=e.date;
    else if(e.kind==='belte') sisteBelte=e.date;
    else if(e.kind==='innmelding' && !innmeldt) innmeldt=e.date;
  });
  const cur=(m.grading && m.grading.current) || {};
  const fra = sisteStripe || sisteBelte || innmeldt || (MR_ISO.test(cur.since||'')? cur.since : '');
  return {
    sisteStripe, sisteBelte, innmeldt, fra,
    grunn: sisteStripe? 'stripe' : (sisteBelte? 'belte' : (innmeldt? 'innmelding' : 'ukjent')),
  };
}
// Junior/barn: holdes utenfor alle navnelister i medlemsbrevet (topp,
// fremgang, gratulerer). Samme regel som dashIsMinor_ i Code.gs, pluss
// juniorbelter — en 15-åring med grå-hvitt belte skal ikke slippe gjennom
// fordi alderen mangler i registeret.
function mrErJunior(m){
  if(!m) return false;
  if(m.minor===true || m.kategori==='Junior' || m.kategori==='Knøtte') return true;
  if(m.alder!=null && m.alder!=='' && Number(m.alder)<16) return true;
  const belt=m.grading && m.grading.current && m.grading.current.belt;
  return !!(belt && typeof isJuniorBelt==='function' && isJuniorBelt(belt));
}
function mrMnd(live, id, ym){
  const mm=(live && live.memberMonthly && live.memberMonthly[id]) || null;
  return mm ? (mm[ym]||0) : 0;
}
// Oppmøter for ett medlem fra en dato til og med en måned. Oppløsningen er
// kalendermåned, så måneden graderingen skjedde i tas med i sin helhet — å
// utelate den ville underrapportert alle som ble gradert tidlig i en måned.
// Øvre grense hindrer at en augustrapport teller september med.
// Ligger i dashboard-shared.jsx som okterSidenGradering() — «I dag»-lista
// over graderingsklare bruker samme funksjon, så de to stedene ikke kan
// regne ulikt på samme medlem.
const mrOkterSiden = okterSidenGradering;

/* ---------- Økttype og ukedag ----------
   Klubbens timeplan består av faste økttyper: Gi, NoGi (fra 5.11.2026,
   for dem som har trent ca. 6 mnd), Grunnleggende og Junior (+ åpen matte,
   taktisk, damer). Før 5.11.2026: Erfaren gi, Erfaren nogi og Alle nivåer.
   Gruppe (gi/nogi/junior …) og nivå (tag grunn/erfaren/mix) lagres hver for
   seg, så typen settes sammen her. Gruppa utledes med _attGroup fra
   attendance-import.jsx — ingen ny kopi av grupperegelen. Gamle økter med
   nivånavn i group-feltet («Erfaren», «Grunnleggende BJJ») får nivået fra
   teksten når taggen mangler. */
const MR_OKTTYPER = ['Gi','NoGi','Erfaren gi','Erfaren nogi','Alle nivåer','Grunnleggende','Junior',
  'Åpen matte','Taktisk grappling','BJJ damer','Gi/nogi (annet)','Annet'];
const MR_UKEDAG = ['Mandag','Tirsdag','Onsdag','Torsdag','Fredag','Lørdag','Søndag'];
function mrUkedag(iso){
  // 0 = mandag. UTC, så tidssone ikke flytter datoen.
  const d=new Date(iso+'T00:00:00Z').getUTCDay();
  return (d+6)%7;
}
function mrOktGruppe(s){
  const raw=String(s.group||'').trim().toLowerCase();
  const tittel=String(s.title||'').toLowerCase();
  if(!raw && !tittel) return 'ukjent';
  const fra = typeof window._attGroup==='function' ? window._attGroup : (()=> 'gi');
  const g=fra(raw || tittel);
  // Gamle nivånavn i group-feltet: nogi bare om tittelen sier det.
  if(g==='gi' && /no-?\s?gi/.test(tittel)) return 'nogi';
  return g;
}
function mrOktNivaa(s){
  const tags=(s.tags||[]).map(t=>String(t).toLowerCase());
  if(tags.includes('erfaren')) return 'erfaren';
  if(tags.includes('grunn')) return 'grunn';
  if(tags.includes('mix')) return 'mix';
  const t=(String(s.group||'')+' '+String(s.title||'')).toLowerCase();
  if(t.includes('erfaren') || t.includes('viderekommende')) return 'erfaren';
  if(t.includes('grunnleggende') || t.includes('basics') || t.includes('fundamental')) return 'grunn';
  if(t.includes('alle nivå') || t.includes('alle niva')) return 'mix';
  return '';
}
function mrOktType(s){
  const g=mrOktGruppe(s);
  if(g==='junior') return 'Junior';
  if(g==='åpen matte') return 'Åpen matte';
  if(g==='taktisk') return 'Taktisk grappling';
  if(g==='damer') return 'BJJ damer';
  if(g!=='gi' && g!=='nogi') return 'Annet';
  const n=mrOktNivaa(s);
  if(n==='erfaren') return g==='nogi' ? 'Erfaren nogi' : 'Erfaren gi';
  if(n==='grunn') return 'Grunnleggende';
  if(n==='mix') return 'Alle nivåer';
  return g==='nogi' ? 'Nogi uten nivå' : 'Gi uten nivå';
}
const MR_UTEN_NIVAA = /uten nivå$/;

/* Timeplanen — fasit for hvilken økt et klokkeslett er. Nytt semester:
   legg til en ny blokk ØVERST med ny `fra`-dato. Gamle blokker beholdes, så
   eldre rapporter regnes etter timeplanen som gjaldt da.
   dag: 0 = mandag. slutt kan utelates (regnes da som 90 min). */
const MR_TIMEPLAN = [
  // Fra 5.11.2026: «Alle nivåer Gi» + «Erfaren Gi» → «Gi», «Erfaren NoGi» →
  // «NoGi». Samme dager og tider som før.
  { fra:'2026-11-05', okter:[
    { dag:0, start:'17:15', slutt:'18:30', type:'Gi' },
    { dag:0, start:'18:30', slutt:'19:30', type:'Junior' },
    { dag:1, start:'17:15', slutt:'18:30', type:'Gi' },
    { dag:1, start:'18:30', slutt:'19:30', type:'Grunnleggende' },
    { dag:1, start:'19:30', slutt:'21:00', type:'Taktisk grappling' },
    { dag:2, start:'11:00', slutt:'12:00', type:'Åpen matte' },
    { dag:2, start:'17:00', slutt:'18:00', type:'BJJ damer' },
    { dag:2, start:'18:00', slutt:'19:00', type:'Junior' },
    { dag:2, start:'19:30', slutt:'20:30', type:'Åpen matte' },
    { dag:3, start:'18:30', slutt:'19:30', type:'Grunnleggende' },
    { dag:3, start:'19:30', slutt:'21:00', type:'NoGi' },
    { dag:4, start:'16:30', type:'Åpen matte' },
    { dag:5, start:'12:00', type:'Åpen matte' },
    { dag:6, start:'18:00', type:'Åpen matte' },
  ]},
  { fra:'2026-08-24', okter:[
    { dag:0, start:'17:15', slutt:'18:30', type:'Alle nivåer' },
    { dag:0, start:'18:30', slutt:'19:30', type:'Junior' },
    { dag:1, start:'17:15', slutt:'18:30', type:'Erfaren gi' },
    { dag:1, start:'18:30', slutt:'19:30', type:'Grunnleggende' },
    { dag:1, start:'19:30', slutt:'21:00', type:'Taktisk grappling' },
    { dag:2, start:'11:00', slutt:'12:00', type:'Åpen matte' },
    { dag:2, start:'17:00', slutt:'18:00', type:'BJJ damer' },
    { dag:2, start:'18:00', slutt:'19:00', type:'Junior' },
    { dag:2, start:'19:30', slutt:'20:30', type:'Åpen matte' },
    { dag:3, start:'18:30', slutt:'19:30', type:'Grunnleggende' },
    { dag:3, start:'19:30', slutt:'21:00', type:'Erfaren nogi' },
    { dag:4, start:'16:30', type:'Åpen matte' },
    { dag:5, start:'12:00', type:'Åpen matte' },
    { dag:6, start:'18:00', type:'Åpen matte' },
  ]},
];
const mrMin = hm => { const m=/^(\d{1,2}):(\d{2})/.exec(String(hm||'')); return m? (+m[1])*60 + (+m[2]) : null; };
// Økta på timeplanen som passer dato + klokkeslett, eller null. Treffer når
// økta starter fra 15 min før til slutt; ved overlapp vinner nærmeste start
// (18:30 er Junior, ikke slutten av Alle nivåer).
function mrTimeplanType(s){
  const plan=MR_TIMEPLAN.find(p=> s.date>=p.fra);
  const t=mrMin(s.time);
  if(!plan || t==null) return null;
  const dag=mrUkedag(s.date);
  let best=null, avstand=1e9;
  plan.okter.forEach(o=>{
    if(o.dag!==dag) return;
    const a=mrMin(o.start), b=o.slutt? mrMin(o.slutt) : a+90;
    if(t<a-15 || t>=b) return;
    const d=Math.abs(t-a);
    if(d<avstand){ avstand=d; best=o.type; }
  });
  return best;
}
// Økter uten nivå-tag får typen fra timeplanen: samme ukedag + klokkeslett
// + gi/nogi som taggede økter (hele historikken, ikke bare perioden). Er
// typen der ikke entydig, vinner den som forekommer oftest. Finnes ingen
// tagget økt i samme tidsrom, blir det «Gi/nogi (annet)».
function mrLagTypeOppslag(alle){
  const plan={};
  const nokkel=(s,g)=> mrUkedag(s.date)+'|'+String(s.time||'')+'|'+g;
  alle.forEach(s=>{
    const t=mrOktType(s);
    if(MR_UTEN_NIVAA.test(t) || !s.time) return;
    const g=mrOktGruppe(s);
    if(g!=='gi' && g!=='nogi') return;
    const k=nokkel(s,g);
    (plan[k]||(plan[k]={}))[t]=((plan[k]||{})[t]||0)+1;
  });
  return s=>{
    // Timeplanen først: gruppe/tag i loggen kan være feil (åpen matte ført
    // som «gi»), timeplanen er det som faktisk sto på veggen.
    const tp=mrTimeplanType(s);
    if(tp) return { type:tp, antatt:false, timeplan:true };
    const t=mrOktType(s);
    if(!MR_UTEN_NIVAA.test(t)) return { type:t, antatt:false };
    const p=plan[nokkel(s, mrOktGruppe(s))];
    if(!p) return { type:'Gi/nogi (annet)', antatt:false };
    const best=Object.keys(p).sort((a,b)=> p[b]-p[a] || mrTypeRang(a)-mrTypeRang(b))[0];
    return { type:best, antatt:true };
  };
}
const mrTypeRang = t => { const i=MR_OKTTYPER.indexOf(t); return i<0 ? 99 : i; };
// Samler økter i bøtter: {okter, oppmoter, medTall, min, max}.
function mrSamle(okter, nokkel, oppmoteAv){
  const b={};
  okter.forEach(s=>{
    const k=nokkel(s);
    const e=b[k]||(b[k]={okter:0, oppmoter:0, medTall:0, min:null, max:null});
    e.okter++;
    const a=oppmoteAv(s);
    if(a!=null){
      e.oppmoter+=a; e.medTall++;
      e.min = e.min==null ? a : Math.min(e.min,a);
      e.max = e.max==null ? a : Math.max(e.max,a);
    }
  });
  Object.values(b).forEach(e=>{ e.snitt = e.medTall ? e.oppmoter/e.medTall : 0; });
  return b;
}

/* ---------- Seksjoner ----------
   `periode: true`  → følger den valgte perioden
   `periode: false` → øyeblikksbilde, alltid «slik det ser ut i dag».
   Skillet er ekte: medlemsregisteret overskrives ved hver import, så vi kan
   ikke vite hvordan beltefordelingen så ut i mars. Panelet grupperer etter
   dette, så et datofilter aldri ser ut til å gjelde noe det ikke gjelder. */
const RAPPORT_SEKSJONER = [
  { key:'funn',     gruppe:'Aktivitet',  navn:'Funn — det som skiller seg ut', periode:true },
  // Medlemsbrevet, i den rekkefølgen det leses: tall, gratulerer, fremgang,
  // topp 5, hva vi trente på, kommentar.
  { key:'hoydepkt', gruppe:'Medlemsbrev', navn:'Måneden i tall',               periode:true },
  { key:'gratulerer',gruppe:'Medlemsbrev',navn:'Gratulerer — graderinger og milepæler', periode:true },
  { key:'fremgang', gruppe:'Medlemsbrev', navn:'Størst fremgang (topp 5)',     periode:true },
  // nyttArk: medlemsrapporten har fast oppsett — side 2 starter her.
  { key:'topp',     gruppe:'Medlemsbrev', navn:'Topp oppmøte (topp 5)',        periode:true, nyttArk:true },
  { key:'trente',   gruppe:'Medlemsbrev', navn:'Dette trente vi på',           periode:true },
  // Fylles fra tekstfeltet i eksportvinduet; tomt felt = ingen seksjon.
  { key:'kommentar',gruppe:'Medlemsbrev', navn:'Kommentar (fritekst)',         periode:true },
  { key:'tall',     gruppe:'Aktivitet',  navn:'Nøkkeltall',                    periode:true },
  { key:'okttyper', gruppe:'Aktivitet',  navn:'Oppmøte pr. økttype',           periode:true },
  { key:'ukedager', gruppe:'Aktivitet',  navn:'Aktivitet pr. ukedag',          periode:true },
  { key:'okter',    gruppe:'Aktivitet',  navn:'Oppmøte pr. fast økt',          periode:true },
  { key:'grupper',  gruppe:'Aktivitet',  navn:'Pr. gruppe (gi/nogi/junior)',   periode:true },
  { key:'oktliste', gruppe:'Aktivitet',  navn:'Alle økter — detaljliste',      periode:true },
  { key:'tema',     gruppe:'Innhold',    navn:'Temaer trent i perioden',       periode:true },
  { key:'innhold',  gruppe:'Innhold',    navn:'Innhold pr. økt — hva ble trent',periode:true },
  { key:'gradert',  gruppe:'Gradering',  navn:'Gradert i perioden',            periode:true, intern:true },
  { key:'aktivitet',gruppe:'Gradering',  navn:'Aktivitet siden sist gradering',periode:true, intern:true },
  { key:'sluttet',  gruppe:'Oppfølging', navn:'Sluttet i perioden',            periode:true, intern:true },
  { key:'okonomi',  gruppe:'Økonomi',    navn:'Inntekt pr. måned',             periode:true,  styre:true, intern:true },
  { key:'intro',    gruppe:'Oppfølging', navn:'Intro-oppfølging',              periode:false, intern:true },
  { key:'stille',   gruppe:'Oppfølging', navn:'Stille medlemmer',              periode:false, intern:true },
  { key:'striper',  gruppe:'Gradering',  navn:'Striper — komplett liste',      periode:false, intern:true },
  { key:'sammens',  gruppe:'Medlemmer',  navn:'Sammensetning, alder og kjønn', periode:false },
  { key:'belter',   gruppe:'Medlemmer',  navn:'Beltefordeling',                periode:false },
  { key:'geografi', gruppe:'Medlemmer',  navn:'Geografi',                      periode:false },
  { key:'pris',     gruppe:'Økonomi',    navn:'Inntekt pr. medlemstype',       periode:false, styre:true, intern:true },
];
// Forhåndsvalg, så ingen trenger å krysse av tolv bokser hver måned.
const MR_MILEPAELER=[25,50,100,250,500];
// «Minst trent» er bare til å stole på når de fleste øktene er loggført —
// ellers er et lite trent tema like gjerne et tema ingen skrev inn.
const MR_MINST_DEKNING=0.7;
// Rekkefølgen er knapperekkefølgen i eksportvinduet. `flere` havner under
// «Flere ▾». Medlemsrapporten er en modus: interne seksjoner er låst der.
const RAPPORT_PRESETS = [
  { key:'medlem', navn:'Medlemsrapport', periode:'forrige',
    hint:'Forrige måned · to sider: gratulerer og fremgang, så topp 5, hva vi trente på og kommentar — til medlemmene',
    seksjoner:['hoydepkt','gratulerer','fremgang','topp','trente','kommentar'] },
  { key:'trener', navn:'Trenerrapport', knapp:'Trenerrapport (intern)', periode:'forrige',
    hint:'Forrige måned · aktivitet, oppfølging og gradering',
    seksjoner:['funn','tall','okttyper','ukedager','okter','intro','stille','sluttet','gradert','aktivitet'] },
  { key:'aar', navn:'Årsrapport', periode:'iaar',
    hint:'Hittil i år · medlemmer, aktivitet og økonomi',
    seksjoner:['tall','okttyper','ukedager','sammens','belter','geografi','gradert','okonomi','pris'] },
  { key:'innhold', navn:'Innholdsrapport', flere:true, periode:'forrige',
    hint:'Forrige måned · temaer og hva som ble trent på hver økt',
    seksjoner:['tema','innhold'] },
  { key:'striper', navn:'Stripeliste', flere:true, periode:'denne',
    hint:'Alle som får striper · antall og tid siden forrige',
    seksjoner:['striper'] },
];
// Periodevalg → {fra, til} i 'YYYY-MM'.
function mrPeriode(valg, egenFra, egenTil){
  const na=new Date().toISOString().slice(0,7);
  switch(valg){
    case 'denne':   return { fra:na, til:na };
    case 'forrige': { const f=mrSkyv(na,-1); return { fra:f, til:f }; }
    case 'tre':     return { fra:mrSkyv(na,-2), til:na };
    case 'seks':    return { fra:mrSkyv(na,-5), til:na };
    case 'iaar':    return { fra:na.slice(0,4)+'-01', til:na };
    case 'ifjor':   { const y=String(Number(na.slice(0,4))-1); return { fra:y+'-01', til:y+'-12' }; }
    default:        return { fra:egenFra||na, til:egenTil||na };
  }
}

/* ---------- Datagrunnlag ---------- */
function buildRapportData(fra, til, ctx){
  const c=ctx||{};
  const th=c.terskler||{};
  const stilleUker=th.stilleUker||3, introUker=th.introUker||2;
  const list=c.members||[];
  const live=c.live||null;
  MR_NAVN_UNIK=mrLagNavnekart(list.concat((c.departed && c.departed.rows) || []));
  const kpis=c.kpis||null;
  const mnd=mrMndListe(fra, til);
  const antMnd=Math.max(1, mnd.length);
  // Sammenligningsperiode: like mange måneder rett før.
  const fFra=mrSkyv(fra, -antMnd), fTil=mrSkyv(fra, -1);
  const iPeriode = ym => ym>=fra && ym<=til;

  // --- Økter (dag-eksakt inne i perioden) ---
  const oppmoteAv = s => (s.attendance==null || s.attendance==='') ? null : Number(s.attendance);
  const alle=(c.sessions||[]).filter(s => MR_ISO.test(s.date||''));
  const typeAv=mrLagTypeOppslag(alle);
  const okter=alle.filter(s => iPeriode(s.date.slice(0,7)))
    .map(s => ({ ...s, ...(()=>{ const r=typeAv(s); return { oktType:r.type, antatt:r.antatt, timeplan:!!r.timeplan }; })() }))
    .sort((a,b)=> a.date===b.date ? String(a.time||'').localeCompare(String(b.time||'')) : a.date.localeCompare(b.date));
  const medTall=okter.filter(s => oppmoteAv(s)!=null);
  const oppmoterTot=medTall.reduce((n,s)=> n+oppmoteAv(s), 0);
  const utenTall=okter.length-medTall.length;

  const grupper={};
  okter.forEach(s=>{
    const g=String(s.group||'').trim()||'ukjent';
    const e=grupper[g]||(grupper[g]={gruppe:g, okter:0, oppmoter:0, medTall:0});
    e.okter++;
    const a=oppmoteAv(s);
    if(a!=null){ e.oppmoter+=a; e.medTall++; }
  });
  const gruppeListe=Object.keys(grupper).map(g=>{
    const e=grupper[g];
    return { ...e, snitt: e.medTall ? e.oppmoter/e.medTall : 0 };
  }).sort((a,b)=> b.oppmoter-a.oppmoter);

  // Pr. økttype (Erfaren gi, Alle nivåer …) i fast rekkefølge.
  const typeB=mrSamle(okter, s=>s.oktType, oppmoteAv);
  const typeListe=Object.keys(typeB).map(t=>({ type:t, ...typeB[t],
    andel: oppmoterTot ? typeB[t].oppmoter/oppmoterTot : 0 }))
    .sort((a,b)=> mrTypeRang(a.type)-mrTypeRang(b.type));

  const antatte=okter.filter(s=>s.antatt).length;

  // Pr. ukedag.
  const dagB=mrSamle(okter, s=>mrUkedag(s.date), oppmoteAv);
  const dagListe=MR_UKEDAG.map((navn,i)=>({ dag:i, navn, ...(dagB[i]||{okter:0,oppmoter:0,medTall:0,snitt:0,min:null,max:null}) }));

  // Pr. fast økt: samme ukedag + klokkeslett + økttype slås sammen, så en
  // måned med 30 enkeltøkter blir de 8–10 faste øktene på timeplanen.
  const fastB=mrSamle(okter, s=>mrUkedag(s.date)+'|'+String(s.time||'')+'|'+s.oktType, oppmoteAv);
  const fasteOkter=Object.keys(fastB).map(k=>{
    const [dg,tid,type]=k.split('|');
    return { dag:+dg, dagNavn:MR_UKEDAG[+dg], tid, type, ...fastB[k] };
  }).sort((a,b)=> a.dag-b.dag || a.tid.localeCompare(b.tid) || mrTypeRang(a.type)-mrTypeRang(b.type));

  // Forrige periode, til pilene.
  const okterF=alle.filter(s => s.date.slice(0,7)>=fFra && s.date.slice(0,7)<=fTil);
  const medTallF=okterF.filter(s => oppmoteAv(s)!=null);
  const oppmoterF=medTallF.reduce((n,s)=> n+oppmoteAv(s), 0);

  const attFrom=(live && live.attFrom) || '';
  const attFromYm=MR_ISO.test(attFrom) ? attFrom.slice(0,7) : '';

  // --- Unike innom matta ---
  const sumMnd=(id,ms)=> ms.reduce((n,ym)=> n+mrMnd(live,id,ym), 0);
  const mndF=mrMndListe(fFra, fTil);
  let unike=0, unikeF=0;
  list.forEach(m=>{
    if(sumMnd(m.id,mnd)>0) unike++;
    if(sumMnd(m.id,mndF)>0) unikeF++;
  });

  // --- Medlemsbrev: topp oppmøte og fremgang ---
  // Samme kilde som «innom matta» (oppmøte pr. medlem pr. måned), så tallene
  // henger sammen. Topplista tar med alle som står likt med nr. 10.
  // Topp 5 (med alle som står likt med nr. 5, maks 8). Fremgang viser 5.
  const TOPP_N=5, TOPP_MAKS=8, FREM_N=5;
  // Juniorer navngis ikke i medlemsbrevet — de telles bare i totalene.
  const pr=list.filter(m=>!mrErJunior(m)).map(m=>({ id:m.id, navn:mrNavn(m), kategori:m.kategori,
    belte:mrBelteTekst(m), na:sumMnd(m.id,mnd), forr:sumMnd(m.id,mndF) }));
  const sortTopp=pr.filter(r=>r.na>0).sort((a,b)=> b.na-a.na || a.navn.localeCompare(b.navn,'nb'));
  const grense=sortTopp.length>=TOPP_N ? sortTopp[TOPP_N-1].na : 0;
  const topp=sortTopp.filter((r,i)=> i<TOPP_N || r.na===grense).slice(0,TOPP_MAKS);
  // Fremgang: flere økter enn forrige periode. Krever minst 4 økter nå, så
  // «fra 0 til 2» ikke topper lista over folk som faktisk har bygd en vane.
  // Har oppmøtedataene ikke startet før forrige periode, er sammenligningen
  // ikke til å stole på — da vises ingen fremgangsliste.
  const FREM_MIN=Math.max(4, 2*antMnd);
  const forrigeDekket=!attFromYm || attFromYm<=fFra;
  const fremgang=forrigeDekket ? pr.filter(r=> r.na>=FREM_MIN && r.na-r.forr>=2)
    .map(r=>({ ...r, diff:r.na-r.forr }))
    .sort((a,b)=> b.diff-a.diff || b.na-a.na).slice(0,FREM_N) : [];

  // --- Oppfølging (øyeblikksbilde) ---
  // Samme regler som «I dag»: «uten oppmøte» måles mot siste dato med
  // registrert oppmøte (ikke dagens dato), og stille stopper på åtte uker —
  // de som har vært borte lenger er en egen liste. Før tok rapporten med
  // alle over terskelen, så den og «I dag» viste ulike tall for «stille».
  const refDato=oppmoteRef(live);
  const borteUker=window.TD_BORTE_UKER || 8;
  const uten = m => dagerUtenOppmote(m.oppmote && m.oppmote.sisteOppmote, refDato);
  const intro=list.filter(m=>{
    if(m.kategori!=='Introkurs') return false;
    const d=uten(m);
    return d==null || d>=introUker*7;
  }).sort((a,b)=> (uten(b)||9999) - (uten(a)||9999));

  const utenIntro=list.filter(m=> m.kategori!=='Introkurs');   // dekkes av intro-lista
  const stille=utenIntro.filter(m=>{
    const d=uten(m);
    return d!=null && d>=stilleUker*7 && d<borteUker*7;
  }).sort((a,b)=> uten(a) - uten(b));
  const borte=utenIntro.filter(m=>{
    const d=uten(m);
    return d!=null && d>=borteUker*7;
  }).sort((a,b)=> uten(b) - uten(a));

  // --- Sluttet i perioden ---
  const dep=c.departed||null;
  const sluttet=((dep && dep.rows) || [])
    .filter(r => !r.naavaerende && MR_ISO.test(r.sluttet||'') && iPeriode(r.sluttet.slice(0,7)))
    .sort((a,b)=> String(b.sluttet).localeCompare(String(a.sluttet)));
  const sluttetFra=(dep && dep.fra) || '';

  // --- Gradering ---
  const gradert=[];
  list.forEach(m=>{
    ((m.grading && m.grading.history) || []).forEach(e=>{
      if(e.kind==='innmelding') return;
      const d=String(e.date||'');
      if(!MR_ISO.test(d) || !iPeriode(d.slice(0,7))) return;
      gradert.push({ navn:mrNavn(m), kategori:m.kategori, dato:d, junior:mrErJunior(m),
        belt:e.belt, stripes:Number(e.stripes||0), kind:e.kind, by:e.by });
    });
  });
  gradert.sort((a,b)=> String(a.dato).localeCompare(String(b.dato)));

  // --- Milepæler: passerte 25/50/100/250/500 økter totalt i perioden ---
  // Totalen er alt oppmøte vi har for medlemmet (inkl. gammel Spond-
  // historikk). Den som meldte seg inn før oppmøtedataene starter, har en
  // for lav total — en brunbelte ville fått «100 økter». De hoppes over.
  // Passeres flere grenser i samme periode, vises den høyeste.
  const milepaeler=[];
  let milepaelJunior=0;
  if(attFrom && live && live.memberMonthly){
    list.forEach(m=>{
      const mm=live.memberMonthly[m.id];
      if(!mm) return;
      const innm=String(m.innmeldingsdato||'').slice(0,10);
      if(!MR_ISO.test(innm) || innm<attFrom) return;
      let sum=0;
      Object.keys(mm).forEach(ym=>{ if(ym<fra) sum+=mm[ym]||0; });
      let treff=null;
      mnd.forEach(ym=>{
        const foer=sum; sum+=mm[ym]||0;
        MR_MILEPAELER.forEach(t=>{ if(foer<t && sum>=t) treff={ antall:t, ym }; });
      });
      if(!treff) return;
      if(mrErJunior(m)){ milepaelJunior++; return; }
      milepaeler.push({ id:m.id, navn:mrNavn(m), antall:treff.antall, ym:treff.ym, totalt:sum });
    });
  }
  milepaeler.sort((a,b)=> b.antall-a.antall || a.navn.localeCompare(b.navn,'nb'));

  // Trendkolonner: de tre siste månedene i perioden (færre om perioden er kort).
  const trendMnd=mnd.slice(-3);
  const aktivitet=list.map(m=>{
    const sist=mrSistGradert(m);
    const sortBelte=((m.grading && m.grading.current && m.grading.current.belt)||'')==='Sort';
    // Gradert før oppmøtedataene starter → tallet er et GULV, ikke en fasit.
    const avkortet=!!(attFromYm && (!sist || sist.slice(0,7) < attFromYm));
    return {
      id:m.id, navn:mrNavn(m), kategori:m.kategori, belte:mrBelteTekst(m),
      sistGradert:sist, sidenTekst: sist? mrSiden(sist) : 'aldri gradert',
      okterSiden: mrOkterSiden(live, m.id, sist, til),
      trend: trendMnd.map(t => mrMnd(live, m.id, t)),
      sortBelte, avkortet,
      // Samme regel som «I dag» (graderingsKlar i dashboard-shared.jsx):
      // egne terskler for stripe/belte og voksne/barn.
      klar: graderingsKlar(m, live, th),
    };
  }).filter(r => r.okterSiden>0 && !r.sortBelte)
    // Klare øverst (belte før stripe), så flest økter.
    .sort((a,b)=> (mrKlarRang(b)-mrKlarRang(a)) || (b.okterSiden - a.okterSiden));
  const overTerskel=aktivitet.filter(r => r.klar).length;

  // --- Striper: komplett liste over alle som får striper etter klubbregelen ---
  let utenStriper=0;
  const striper=list.map(m=>{
    const belt=(m.grading && m.grading.current && m.grading.current.belt) || 'Hvit';
    if(!mrFaarStriper(belt)){ utenStriper++; return null; }
    const info=mrStripeInfo(m);
    const ant=Number((m.grading && m.grading.current && m.grading.current.stripes) || 0);
    return {
      id:m.id, navn:mrNavn(m), kategori:m.kategori, belte:belt, antall:ant,
      sisteStripe:info.sisteStripe, fra:info.fra, grunn:info.grunn,
      dager: mrDagerSiden(info.fra),
      sidenTekst: info.fra? mrSiden(info.fra) : 'ukjent',
      okterSiden: mrOkterSiden(live, m.id, info.fra, til),
      avkortet: !!(attFromYm && (!info.fra || info.fra.slice(0,7) < attFromYm)),
    };
  }).filter(Boolean)
    // Lengst ventetid først — det er den rekkefølgen som er til å handle på.
    .sort((a,b)=> (b.dager==null?-1:b.dager) - (a.dager==null?-1:a.dager));

  // --- Økonomi pr. måned i perioden (kontingent + varesalg) ---
  const okM=(c.okonomi && c.okonomi.months) || {};
  const vipps=(c.vipps && c.vipps.months) || [];
  const okRader=mnd.map(ym=>{
    const kont=(okM[ym] && okM[ym].netto) || 0;
    let but=0, div=0;
    vipps.forEach(v=>{ if(v.month===ym){ if(v.stream==='butikk') but+=v.netto; else div+=v.netto; } });
    return { ym, kont, but, div, sum:kont+but+div };
  });
  const okSum=okRader.reduce((a,r)=>({kont:a.kont+r.kont, but:a.but+r.but, div:a.div+r.div, sum:a.sum+r.sum}),
    {kont:0,but:0,div:0,sum:0});

  const innhold=mrInnhold(okter);

  // --- Konvertering: introkurs → medlem ---
  // Teller dem som avsluttet introkurs i perioden: gikk videre (bytte fra
  // Introkurs i dash_kategori_bytter, lagret av medlemsimporten) mot gikk ikke
  // videre (avgang som Introkurs, eller bytte til «Ikke aktiv»). Byttene
  // spores fra første import med ny Code.gs; avganger før den datoen telles
  // ikke, ellers ville andelen startet kunstig lavt.
  let konvertering=null;
  const kb=c.kategoriBytter;
  if(Array.isArray(kb)){
    const start=kb.reduce((m,r)=> (MR_ISO.test(r.dato||'') && (!m || r.dato<m)) ? r.dato : m, '');
    const iPer = iso => MR_ISO.test(iso||'') && iPeriode(iso.slice(0,7));
    const fraIntro=kb.filter(r=> r.fra==='Introkurs' && r.til!=='Introkurs' && iPer(r.dato));
    const ikkeAktiv = r => /ikke\s*aktiv/i.test(r.medlemstype||'');
    const videre=fraIntro.filter(r=> !ikkeAktiv(r)).length;
    const ikkeVidere = start
      ? sluttet.filter(r=> mrErIntroAvgang(r) && r.sluttet>=start).length + fraIntro.filter(ikkeAktiv).length
      : 0;
    const n=videre+ikkeVidere;
    konvertering={ start, videre, ikkeVidere, andel: (start && n)? videre/n : null };
  }

  // --- Funn: det som skiller seg ut ---
  // Enkle regler, med sperrer så de ikke peker på det alle vet: minst 3 økter
  // med oppmøtetall for å sammenligne, og «lavest» gjelder bare økter med
  // instruktør (åpen matte er alltid lavest). Høyst tre, i fast rekkefølge.
  const funn=[];
  const f1 = n => (Math.round(n*10)/10).toFixed(1);
  const pst = (a,b) => Math.round((a-b)/b*100);
  const snittAv = l => { const m=l.filter(s=>oppmoteAv(s)!=null); return { n:m.length, snitt: m.length? m.reduce((x,s)=>x+oppmoteAv(s),0)/m.length : 0 }; };
  const grupperPa = (l, nok) => { const b={}; l.forEach(s=>{ const k=nok(s); (b[k]||(b[k]=[])).push(s); }); return b; };
  const forrigeNavnF=mrPeriodeNavn(fFra, fTil);
  const naType=grupperPa(okter, s=>s.oktType);
  const forrType=grupperPa(okterF, s=>typeAv(s).type);
  // 1. Største endring i snitt pr. økttype mot forrige periode (≥ 15 %).
  let storst=null;
  Object.keys(naType).forEach(t=>{
    const a=snittAv(naType[t]), b=snittAv(forrType[t]||[]);
    if(a.n<3 || b.n<3 || !b.snitt) return;
    const p=pst(a.snitt, b.snitt);
    if(!storst || Math.abs(p)>Math.abs(storst.p)) storst={ t, p, a:a.snitt, b:b.snitt };
  });
  if(storst && Math.abs(storst.p)>=15)
    funn.push(`Største endring: ${storst.t} ${storst.p>0?'opp':'ned'} ${Math.abs(storst.p)} % — ${f1(storst.a)} pr. økt mot ${f1(storst.b)} i ${forrigeNavnF}.`);
  // 2. Lavest snitt pr. økttype blant økter med instruktør (under 75 % av snittet).
  const medInstr=okter.filter(s=>!mrUtenInstruktor(s));
  const snittInstr=snittAv(medInstr);
  const typer=Object.keys(naType).filter(t=> !naType[t].every(mrUtenInstruktor))
    .map(t=>({ t, ...snittAv(naType[t].filter(s=>!mrUtenInstruktor(s))) })).filter(x=>x.n>=3);
  const lavType=typer.slice().sort((a,b)=> a.snitt-b.snitt)[0];
  if(lavType && snittInstr.n && lavType.snitt < 0.75*snittInstr.snitt)
    funn.push(`Lavest snitt med instruktør: ${lavType.t}, ${f1(lavType.snitt)} pr. økt (snitt for økter med instruktør: ${f1(snittInstr.snitt)}).`);
  // 3. Svakeste ukedag, økter med instruktør (under 80 % av snittet).
  const dager=grupperPa(medInstr, s=>mrUkedag(s.date));
  const lavDag=Object.keys(dager).map(k=>({ dag:MR_UKEDAG[+k], ...snittAv(dager[k]) })).filter(x=>x.n>=3)
    .sort((a,b)=> a.snitt-b.snitt)[0];
  if(lavDag && snittInstr.n && lavDag.snitt < 0.8*snittInstr.snitt)
    funn.push(`Svakeste dag med instruktør: ${lavDag.dag.toLowerCase()}, ${f1(lavDag.snitt)} pr. økt.`);
  // 4. Loggføring under 70 %.
  if(innhold.forventet>=5 && innhold.med/innhold.forventet < MR_MINST_DEKNING)
    funn.push(`Innhold mangler på ${innhold.uten} av ${innhold.forventet} økter med instruktør (${Math.round(innhold.med/innhold.forventet*100)} % loggført).`);
  funn.splice(3);

  return {
    fra, til, mnd, antMnd, periodeNavn: mrPeriodeNavn(fra, til),
    forrigeNavn: mrPeriodeNavn(fFra, fTil),
    okter, oppmoterTot, utenTall, medTall: medTall.length,
    snitt: medTall.length ? oppmoterTot/medTall.length : 0,
    gruppeListe, typeListe, dagListe, fasteOkter, antatte, fraTimeplan: okter.filter(s=>s.timeplan).length,
    unike, unikeForrige: unikeF,
    okterForrige: okterF.length, oppmoterForrige: oppmoterF,
    snittForrige: medTallF.length ? oppmoterF/medTallF.length : 0,
    topp, fremgang, fremMin: FREM_MIN, forrigeDekket,
    intro, stille, borte, borteUker, refDato, sluttet, sluttetFra,
    striper, utenStriper,
    gradert, aktivitet, overTerskel, trendMnd, milepaeler, milepaelJunior,
    kommentar: String((c.tekster && c.tekster.kommentar)||'').trim(),
    stilleUker, introUker,
    attFrom, umatchede: (live && live.unmatched) || 0,
    okRader, okSum, harOkonomi: Object.keys(okM).length>0 || vipps.length>0,
    kpis, innhold, funn, konvertering,
  };
}

/* ---------- Innhold: hva ble trent i perioden ----------
   Samme kilde og samme regler som Innhold-fanen i dashboardet:
   - «Har innhold» = innholdstekst eller temaer (oktHarInnhold). Tittel alene
     teller ikke — importerte økter får klassenavnet fra Spond som tittel.
   - Kjernetemaene (posisjon + handling), etikettene og ordtellingen fra
     innholdsteksten hentes fra innhold-grafer.jsx (IG_POS/IG_ACT/igOrd), så
     rapporten og fanen aldri teller ulikt. Begge filene lastes etter denne,
     men funksjonene her kjøres først når rapporten lages. */
const mrHarInnhold = o => oktHarInnhold(o);
// Åpen matte har ingen instruktør og dermed ikke noe innhold å føre. Den
// teller aldri som «mangler innhold» — verken i tellingen eller i snittet
// for loggføring. Timeplanen (oktType) og gruppa avgjør, hvilken som helst.
const mrUtenInstruktor = s => s.oktType==='Åpen matte' || mrOktGruppe(s)==='åpen matte';
function mrInnhold(okter){
  const pos=IG_POS, act=IG_ACT;
  const niva=new Set(IG_NIVA);
  const kjerne = new Set(pos.concat(act));
  const tagsAv = o => (o.tags||[]).map(t=>String(t||'').toLowerCase().trim()).filter(Boolean);

  const forventet = okter.filter(o => !mrUtenInstruktor(o));
  const med = forventet.filter(mrHarInnhold);
  // Pr. kjernetema: antall økter, første og siste gang i perioden.
  const tema={};
  pos.concat(act).forEach(k=>{ tema[k]={ key:k, navn:igEtikett(k), okter:0, forst:'', sist:'' }; });
  const egne={};
  okter.forEach(o=>{
    tagsAv(o).forEach(t=>{
      if(tema[t]){
        const e=tema[t]; e.okter++;
        if(!e.forst || o.date<e.forst) e.forst=o.date;
        if(!e.sist || o.date>e.sist) e.sist=o.date;
      } else if(!niva.has(t)){
        egne[t]=(egne[t]||0)+1;
      }
    });
  });
  // Andel av økter med innhold (maks 100 %: en åpen matte med tags teller i
  // temaet, men ikke i nevneren).
  const temaRad = k => ({ ...tema[k], andel: med.length ? Math.min(1, tema[k].okter/med.length) : 0 });
  const posListe=pos.map(temaRad), actListe=act.map(temaRad);
  const underdekket=pos.concat(act).filter(k=>!tema[k].okter).map(igEtikett);
  const egneTags=Object.keys(egne).map(t=>({ tag:t, okter:egne[t] }))
    .sort((a,b)=> b.okter-a.okter || a.tag.localeCompare(b.tag,'nb'));
  // Mest nevnte ord og uttrykk i innholdsteksten (ordskyens telling).
  const ord=igOrd(okter).filter(e=>!e.tag).slice(0,25);

  // Pr. økttype: alle økter med innhold, kronologisk. Økter uten innhold
  // telles, men listes ikke i den trykte rapporten (de står i CSV/Excel).
  const typeB={};
  okter.forEach(o=>{
    const e=typeB[o.oktType]||(typeB[o.oktType]={ type:o.oktType, alle:0, liste:[], utenInstruktor:mrUtenInstruktor(o) });
    e.alle++;
    if(mrHarInnhold(o)) e.liste.push(o);
  });
  const prType=Object.keys(typeB).map(k=>typeB[k])
    .sort((a,b)=> mrTypeRang(a.type)-mrTypeRang(b.type));

  return {
    okter: okter.length, forventet: forventet.length, aapen: okter.length-forventet.length,
    med: med.length, uten: forventet.length-med.length,
    posListe, actListe, underdekket, egneTags, ord, prType,
    kjerne: o => tagsAv(o).filter(t=>kjerne.has(t)).map(igEtikett),
    egne: o => tagsAv(o).filter(t=>!kjerne.has(t) && !niva.has(t)),
  };
}

/* ---------- HTML ---------- */
const mrNf = n => new Intl.NumberFormat('nb-NO').format(Math.round(n));

// Horisontale søylerader, skalert mot største verdi.
function mrBarRader(entries, farge){
  const max=Math.max(1, ...entries.map(([,v])=>v));
  return entries.map(([k,v]) =>
    `<div class="brow"><span class="bl">${mrEsc(k)}</span>` +
    `<span class="bt"><span class="bf" style="width:${Math.round(v/max*100)}%;background:${farge}"></span></span>` +
    `<span class="bv">${mrNf(v)}</span></div>`).join('');
}
function mrSeksjon(tittel, undertittel, innhold){
  return `<div class="sec"><h2>${mrEsc(tittel)}` +
    (undertittel? `<small>${mrEsc(undertittel)}</small>`:'') + `</h2>${innhold}</div>`;
}
function mrTom(t){ return `<div class="tom">${mrEsc(t)}</div>`; }

// Nøkkeltallet «intro → medlem». Gammel backend (ingen sporing) → ingen kort.
function mrKonvKort(k, d){
  if(!k) return '';
  const tekst = k.andel==null
    ? (k.start ? 'ingen avsluttet intro i perioden' : 'telles fra neste medlemsimport')
    : `${k.videre} av ${k.videre+k.ikkeVidere} som avsluttet intro` +
      (k.start > d.fra+'-01' ? ` · spores fra ${mrDagMnd(k.start)}` : '');
  return `<div class="kpi"><div class="kv">${k.andel==null? '—' : Math.round(k.andel*100)+' %'}</div>` +
    `<div class="kl">intro → medlem</div><div class="kd flat">${mrEsc(tekst)}</div></div>`;
}

// Tomme kolonner til handlingslister: skrives ut og fylles inn for hånd.
const MR_HANDLING_TH='<th class="hand">Ansvarlig</th><th class="hand ok">Kontaktet ✓</th>';
const MR_HANDLING_TD='<td class="hand"></td><td class="hand ok"><span class="boks"></span></td>';
// Avgang fra introkurs (kategorien de hadde da importen savnet dem).
const mrErIntroAvgang = r => r.kategori==='Introkurs';

// Én renderer pr. seksjon. Returnerer '' når seksjonen ikke er valgt, slik at
// rekkefølgen i rapporten er fast uansett hvilken rekkefølge man huket av i.
const MR_RENDER = {
  funn(d){
    const l=d.funn||[];
    return `<div class="sec funn"><h2>Funn<small>regnet automatisk · ${mrEsc(d.periodeNavn)}</small></h2>` +
      (l.length? `<ul>${l.map(t=>`<li>${mrEsc(t)}</li>`).join('')}</ul>` : mrTom('Ingenting skiller seg tydelig ut denne perioden.')) +
      `</div>`;
  },
  tall(d){
    const pil=(na,forr)=>{
      if(!forr) return '';
      const diff=na-forr;
      if(diff===0) return '<span class="flat">uendret</span>';
      return `<span class="${diff>0?'up':'down'}">${diff>0?'▲':'▼'} ${Math.abs(Math.round(diff*10)/10)} mot forrige periode</span>`;
    };
    const varsler=[];
    if(d.utenTall>0) varsler.push(`${d.utenTall} ${d.utenTall===1?'økt':'økter'} mangler oppmøtetall — de teller ikke i snittet.`);
    if(d.umatchede>0) varsler.push(`${d.umatchede} oppmøter er ikke koblet til registeret og mangler i tallene pr. medlem. Kjør avstemmingen før neste rapport.`);
    const konv=mrKonvKort(d.konvertering, d);
    return `<div class="sec"><div class="kpis"${konv? ' style="grid-template-columns:repeat(5,1fr)"' : ''}>
      <div class="kpi"><div class="kv">${mrNf(d.okter.length)}</div><div class="kl">økter holdt</div><div class="kd">${pil(d.okter.length,d.okterForrige)}</div></div>
      <div class="kpi"><div class="kv">${mrNf(d.oppmoterTot)}</div><div class="kl">oppmøter</div><div class="kd">${pil(d.oppmoterTot,d.oppmoterForrige)}</div></div>
      <div class="kpi"><div class="kv">${d.snitt.toFixed(1)}</div><div class="kl">snitt pr. økt</div><div class="kd">${pil(d.snitt,d.snittForrige)}</div></div>
      <div class="kpi"><div class="kv">${mrNf(d.unike)}</div><div class="kl">innom matta</div><div class="kd">${pil(d.unike,d.unikeForrige)}</div></div>
      ${konv}
    </div>${varsler.length? `<div class="varsel"><strong>Merk:</strong> ${varsler.map(mrEsc).join(' ')}</div>`:''}</div>`;
  },
  grupper(d){
    if(!d.gruppeListe.length) return mrSeksjon('Pr. gruppe','',mrTom('Ingen økter i perioden.'));
    const rader=d.gruppeListe.map(g=>
      `<tr><td><strong>${mrEsc(g.gruppe)}</strong></td><td class="num">${g.okter}</td>` +
      `<td class="num">${mrNf(g.oppmoter)}</td><td class="num">${g.snitt.toFixed(1)}</td></tr>`).join('');
    return mrSeksjon('Pr. gruppe','',
      `<table><thead><tr><th>Gruppe</th><th class="num">Økter</th><th class="num">Oppmøter</th><th class="num">Snitt</th></tr></thead><tbody>${rader}</tbody></table>`);
  },
  // Medlemsbrevet: tre tall, ingen sammenligning med forrige måned.
  hoydepkt(d){
    const kort=(v,l)=>`<div class="kpi"><div class="kv">${v}</div><div class="kl">${l}</div></div>`;
    return `<div class="sec"><div class="kpis" style="grid-template-columns:repeat(3,1fr)">
      ${kort(mrNf(d.okter.length),'økter på matta')}
      ${kort(mrNf(d.oppmoterTot),'oppmøter')}
      ${kort(mrNf(d.unike),'ulike utøvere')}
    </div></div>`;
  },
  topp(d){
    if(!d.topp.length) return mrSeksjon('Topp oppmøte','',mrTom('Ingen registrert oppmøte i perioden.'));
    const max=Math.max(1, d.topp[0].na);
    let plass=0, forrige=null;
    const rader=d.topp.map((r,i)=>{
      if(r.na!==forrige){ plass=i+1; forrige=r.na; }
      return `<tr><td class="num dim" style="width:34px">${plass}.</td><td><strong>${mrEsc(r.navn)}</strong></td>` +
        `<td class="dim">${mrEsc(r.belte)}</td>` +
        `<td style="width:34%"><span class="bt" style="display:block"><span class="bf" style="width:${Math.round(r.na/max*100)}%;background:var(--accent)"></span></span></td>` +
        `<td class="num">${r.na}</td></tr>`;
    }).join('');
    return mrSeksjon('Topp oppmøte', 'flest økter i '+d.periodeNavn+' · voksne',
      `<table><thead><tr><th></th><th>Navn</th><th>Belte</th><th></th><th class="num">Økter</th></tr></thead><tbody>${rader}</tbody></table>`);
  },
  fremgang(d){
    if(!d.forrigeDekket) return mrSeksjon('Størst fremgang','',mrTom('Oppmøtedataene går ikke langt nok tilbake til å sammenligne med forrige periode.'));
    if(!d.fremgang.length) return mrSeksjon('Størst fremgang','',mrTom('Ingen med tydelig økning denne gangen.'));
    // Bare navn, belte og økning — tallene for begge perioder står i Excel.
    const rader=d.fremgang.map(r=>
      `<tr><td><strong>${mrEsc(r.navn)}</strong></td><td class="dim">${mrEsc(r.belte)}</td>` +
      `<td class="num up">+${r.diff}</td></tr>`).join('');
    return mrSeksjon('Størst fremgang', 'flere økter enn i '+d.forrigeNavn,
      `<table><thead><tr><th>Navn</th><th>Belte</th><th class="num">Økning</th></tr></thead><tbody>${rader}</tbody></table>` +
      `<div class="note">Med på lista: voksne med minst ${d.fremMin} økter i perioden og minst 2 flere enn i perioden før.</div>`);
  },
  gratulerer(d){
    const voksne=d.gradert.filter(g=>!g.junior);
    const antJunior=d.gradert.length-voksne.length;
    const ms=d.milepaeler||[];
    // Juniorene nevnes bare som et antall — aldri med navn.
    const jr=[];
    if(antJunior) jr.push(antJunior===1? 'én gradering' : antJunior+' graderinger');
    if(d.milepaelJunior) jr.push(d.milepaelJunior===1? 'én milepæl' : d.milepaelJunior+' milepæler');
    const juniorNote=jr.length? `<div class="note">I tillegg ${jr.join(' og ')} i juniorgruppa. Gratulerer til dere også!</div>` : '';
    const msNote=d.attFrom? `<div class="note">Milepæl = økter totalt. Gjelder dem som er innmeldt etter ${mrEsc(mrDagMnd(d.attFrom))} ${mrEsc(d.attFrom.slice(0,4))}, da oppmøtet begynte å registreres.</div>` : '';
    if(!voksne.length && !ms.length) return mrSeksjon('Gratulerer!','', (jr.length? '' : mrTom('Ingen graderinger eller milepæler i perioden.')) + juniorNote);
    const belter=voksne.filter(g=>g.kind==='belte'), striper=voksne.filter(g=>g.kind!=='belte');
    const rad=(navn,tekst,naar)=> `<tr><td><strong>${mrEsc(navn)}</strong></td><td>${mrEsc(tekst)}</td><td class="num dim">${mrEsc(naar)}</td></tr>`;
    const blokk=(tittel,rader)=> rader? `<h3 style="margin-top:10px;margin-bottom:4px">${tittel}</h3><table><tbody>${rader}</tbody></table>` : '';
    return mrSeksjon('Gratulerer!', 'graderinger og milepæler i '+d.periodeNavn,
      blokk('Nytt belte', belter.map(g=>rad(g.navn, g.belt+'belte', mrDagMnd(g.dato))).join('')) +
      blokk('Ny stripe', striper.map(g=>rad(g.navn, g.belt+' · '+g.stripes+(g.stripes===1?' stripe':' striper'), mrDagMnd(g.dato))).join('')) +
      (ms.length? `<h3 style="margin-top:10px;margin-bottom:4px">Milepæler</h3><div class="ms">` +
        MR_MILEPAELER.slice().reverse().filter(t=>ms.some(m=>m.antall===t))
          .map(t=>`<div><strong>${t} økter:</strong> ${ms.filter(m=>m.antall===t).map(m=>mrEsc(m.navn)).join(', ')}</div>`).join('') +
        `</div>` : '') +
      (ms.length? msNote.replace('</div>', jr.length? ` I tillegg ${jr.join(' og ')} i juniorgruppa — gratulerer til dere også!</div>` : '</div>') : juniorNote));
  },
  trente(d){
    const x=d.innhold;
    if(!x || !x.okter) return mrSeksjon('Dette trente vi på','',mrTom('Ingen økter i perioden.'));
    const alle=x.posListe.concat(x.actListe);
    const liste=n=> n.length<=1? n.join('') : n.slice(0,-1).join(', ')+' og '+n[n.length-1];
    const mest=alle.filter(t=>t.okter>0).slice().sort((a,b)=> b.okter-a.okter).slice(0,3).map(t=>t.navn);
    const dekning=x.forventet? x.med/x.forventet : 0;
    const minst=dekning>=MR_MINST_DEKNING ? alle.slice().sort((a,b)=> a.okter-b.okter).slice(0,2).map(t=>t.navn) : [];
    const setning=(mest.length? `<strong>Mest trent:</strong> ${mrEsc(liste(mest))}.` : '') +
      (minst.length? ` <strong>Minst trent:</strong> ${mrEsc(liste(minst))}.` : '');
    // C2B mot C2C som tekst — en delt søyle var vanskelig å lese uten forklaring.
    const c2b=alle.find(t=>t.key==='c2b'), c2c=alle.find(t=>t.key==='c2c');
    const nB=c2b? c2b.okter : 0, nC=c2c? c2c.okter : 0;
    const okt=n=> n===1? 'økt' : 'økter';
    const delt=(nB+nC)>0 ? `<div class="setning" style="margin-top:6px"><strong>${nB}</strong> ${okt(nB)} C2B · <strong>${nC}</strong> ${okt(nC)} C2C</div>` : '';
    // Antall pr. tema og egne tags står i trenerversjonen (seksjonen «Temaer»).
    return mrSeksjon('Dette trente vi på', `${x.med} av ${x.forventet} økter med instruktør loggført`,
      (setning? `<div class="setning">${setning}</div>` : mrTom('Ingen av øktene har registrert temaer ennå.')) + delt);
  },
  // Fritekst skrevet i eksportvinduet, som en boks nederst. Tomt → ingenting.
  kommentar(d){
    if(!d.kommentar) return '';
    return `<div class="sec kommentar"><h2>Kommentar</h2><div class="fri">${mrEsc(d.kommentar)}</div></div>`;
  },
  okttyper(d){
    if(!d.typeListe.length) return mrSeksjon('Oppmøte pr. økttype','',mrTom('Ingen økter i perioden.'));
    const max=Math.max(1, ...d.typeListe.map(t=>t.snitt));
    const rader=d.typeListe.map(t=>
      `<tr><td><strong>${mrEsc(t.type)}</strong></td><td class="num">${t.okter}</td>` +
      `<td class="num">${mrNf(t.oppmoter)}</td><td class="num dim">${Math.round(t.andel*100)} %</td>` +
      `<td class="num">${t.medTall? t.snitt.toFixed(1) : '—'}</td>` +
      `<td style="width:28%"><span class="bt" style="display:block"><span class="bf" style="width:${Math.round(t.snitt/max*100)}%;background:var(--accent)"></span></span></td></tr>`).join('');
    const annet=d.typeListe.filter(t=>t.type==='Gi/nogi (annet)').reduce((n,t)=>n+t.okter,0);
    return mrSeksjon('Oppmøte pr. økttype','snitt = gjennomsnittlig oppmøte pr. økt',
      `<table><thead><tr><th>Økttype</th><th class="num">Økter</th><th class="num">Oppmøter</th><th class="num">Andel</th><th class="num">Snitt</th><th></th></tr></thead><tbody>${rader}</tbody></table>` +
      (d.fraTimeplan? `<div class="note">${d.fraTimeplan} av ${d.okter.length} økter har fått type fra timeplanen (ukedag og klokkeslett).` +
      (d.antatte? ` ${d.antatte} ${d.antatte===1?'økt':'økter'} utenfor timeplanen uten nivå-tag er plassert som taggede økter på samme tidspunkt.`:'') + `</div>`
      : (d.antatte? `<div class="note">${d.antatte} ${d.antatte===1?'økt':'økter'} uten nivå-tag er plassert som taggede økter på samme ukedag og klokkeslett.</div>`:'')) +
      (annet? `<div class="note">«Gi/nogi (annet)»: ${annet} ${annet===1?'økt':'økter'} uten nivå-tag på tidspunkt som ikke finnes på timeplanen ellers.</div>`:''));
  },
  ukedager(d){
    const aktive=d.dagListe.filter(x=>x.okter>0);
    if(!aktive.length) return mrSeksjon('Aktivitet pr. ukedag','',mrTom('Ingen økter i perioden.'));
    const topp=aktive.slice().sort((a,b)=>b.oppmoter-a.oppmoter)[0];
    const rader=aktive.map(x=>
      `<tr><td><strong>${mrEsc(x.navn)}</strong></td><td class="num">${x.okter}</td>` +
      `<td class="num">${mrNf(x.oppmoter)}</td><td class="num">${x.medTall? x.snitt.toFixed(1) : '—'}</td></tr>`).join('');
    return mrSeksjon('Aktivitet pr. ukedag', `travleste dag: ${topp.navn.toLowerCase()}`,
      `<div class="two"><div>${mrBarRader(aktive.map(x=>[x.navn, x.oppmoter]),'var(--green)')}
        <div class="note">Søylene viser sum oppmøter i perioden.</div></div>
      <div><table><thead><tr><th>Dag</th><th class="num">Økter</th><th class="num">Oppmøter</th><th class="num">Snitt</th></tr></thead><tbody>${rader}</tbody></table></div></div>`);
  },
  okter(d){
    if(!d.fasteOkter.length) return mrSeksjon('Oppmøte pr. fast økt','',mrTom('Ingen økter i perioden.'));
    const rader=d.fasteOkter.map(f=>
      `<tr><td><strong>${mrEsc(f.dagNavn)}</strong></td><td class="dim">${mrEsc(f.tid||'—')}</td>` +
      `<td>${mrEsc(f.type)}</td><td class="num">${f.okter}</td><td class="num">${mrNf(f.oppmoter)}</td>` +
      `<td class="num">${f.medTall? f.snitt.toFixed(1) : '<span class="mangel">ikke ført</span>'}</td>` +
      `<td class="num dim">${f.min==null?'—':(f.min===f.max? f.min : f.min+'–'+f.max)}</td></tr>`).join('');
    return mrSeksjon('Oppmøte pr. fast økt', 'samme ukedag, tid og økttype slått sammen',
      `<table><thead><tr><th>Dag</th><th>Tid</th><th>Økttype</th><th class="num">Økter</th><th class="num">Oppmøter</th><th class="num">Snitt</th><th class="num">Min–maks</th></tr></thead><tbody>${rader}</tbody></table>` +
      (d.utenTall>0? `<div class="note">${d.utenTall} ${d.utenTall===1?'økt':'økter'} mangler oppmøtetall og holdes utenfor snittet. Enkeltøktene finnes i «Alle økter — detaljliste».</div>`:''));
  },
  oktliste(d){
    if(!d.okter.length) return mrSeksjon('Alle økter — detaljliste','',mrTom('Ingen økter i perioden.'));
    const rader=d.okter.map(s=>{
      const a=(s.attendance==null||s.attendance==='')?null:Number(s.attendance);
      return `<tr${a==null?' class="mangler"':''}><td>${mrEsc(mrDagMnd(s.date))}</td><td class="dim">${mrEsc(s.time||'')}</td>` +
        `<td>${mrEsc(s.oktType)}${s.antatt?' <span class="dim">(antatt)</span>':''}</td><td>${mrEsc(s.title||'')}</td><td class="dim">${mrEsc(s.trainer||'')}</td>` +
        `<td class="num">${a==null?'<span class="mangel">ikke ført</span>':mrNf(a)}</td></tr>`;
    }).join('');
    return mrSeksjon('Alle økter — detaljliste', d.okter.length+' økter',
      `<table><thead><tr><th>Dato</th><th>Tid</th><th>Økttype</th><th>Økt</th><th>Trener</th><th class="num">Oppmøte</th></tr></thead><tbody>${rader}</tbody></table>` +
      (d.utenTall>0? '<div class="note">Rader med lys bakgrunn mangler oppmøtetall. De er talt som avholdte økter, men holdes utenfor snittet.</div>':''));
  },
  tema(d){
    const x=d.innhold;
    if(!x.okter) return mrSeksjon('Temaer trent i perioden','',mrTom('Ingen økter i perioden.'));
    const kort=(v,l)=>`<div class="kpi"><div class="kv">${v}</div><div class="kl">${l}</div></div>`;
    const sist=r=> r.sist? mrDagMnd(r.sist) : '—';
    const tabell=(tittel,l)=> `<h3>${tittel}</h3><table><tbody>` + l.map(r=>
      `<tr><td><strong>${mrEsc(r.navn)}</strong></td>` +
      `<td style="width:38%"><span class="bt" style="display:block"><span class="bf" style="width:${Math.round(r.andel*100)}%;background:var(--accent)"></span></span></td>` +
      `<td class="num">${r.okter||'<span class="mangel">0</span>'}</td><td class="num dim">${mrEsc(sist(r))}</td></tr>`).join('') +
      `</tbody></table>`;
    const egne=x.egneTags.slice(0,30).map(t=>`${mrEsc(t.tag)} <span class="dim">(${t.okter})</span>`).join(' · ');
    const ord=x.ord.map(e=>`${mrEsc(e.ord)} <span class="dim">(${e.n})</span>`).join(' · ');
    return `<div class="sec"><h2>Temaer trent i perioden<small>${mrEsc(d.periodeNavn)}</small></h2>
      <div class="kpis">${kort(mrNf(x.forventet),'økter med instruktør')}${kort(mrNf(x.med),'med innhold')}${kort(mrNf(x.uten),'uten innhold')}${kort(mrNf(x.underdekket.length),'temaer ikke trent')}</div>
      <div class="two" style="margin-top:18px"><div>${tabell('Posisjoner',x.posListe)}</div><div>${tabell('Handlinger',x.actListe)}</div></div>
      <div class="note">Tallet er antall økter merket med temaet; søylen er andelen av økter med innhold. Siste kolonne er siste gang i perioden.` +
      (x.underdekket.length? ` <strong>Ikke trent:</strong> ${mrEsc(x.underdekket.join(', '))}.`:'') +
      (x.uten? ` ${x.uten} ${x.uten===1?'økt':'økter'} med instruktør mangler innhold og er ikke med i temaene.`:'') +
      (x.aapen? ` Åpen matte (${x.aapen} ${x.aapen===1?'økt':'økter'}) har ingen instruktør og er holdt utenfor.`:'') + `</div>` +
      (egne? `<h3 style="margin-top:18px">Egne tags</h3><div style="font-size:12.5px;line-height:1.9">${egne}</div>`:'') +
      (ord? `<h3 style="margin-top:18px">Mest nevnt i innholdsteksten</h3><div style="font-size:12.5px;line-height:1.9">${ord}</div>
        <div class="note">Antall økter ordet eller uttrykket står i. Småord og kjernetemaene er tatt ut.</div>`:'') +
      `</div>`;
  },
  innhold(d){
    const x=d.innhold;
    if(!x.med) return mrSeksjon('Innhold pr. økt','',mrTom(x.okter? 'Ingen av øktene i perioden har registrert innhold.' : 'Ingen økter i perioden.'));
    // Åpen matte vises bare om noen likevel har ført innhold der.
    const blokker=x.prType.filter(g=> !g.utenInstruktor || g.liste.length).map(g=>{
      const rader=g.liste.map(o=>{
        const kj=x.kjerne(o), eg=x.egne(o);
        const tags=kj.concat(eg).map(t=>`<span class="tg">${mrEsc(t)}</span>`).join('');
        return `<tr><td class="dim" style="white-space:nowrap;vertical-align:top">${mrEsc(mrDagMnd(o.date))}${o.time?'<br>'+mrEsc(o.time):''}</td>` +
          `<td style="vertical-align:top">${o.title?`<strong>${mrEsc(o.title)}</strong>`:''}` +
          (o.content? `<div class="inn">${mrEsc(o.content)}</div>`:'') +
          (tags? `<div style="margin-top:4px">${tags}</div>`:'') + `</td>` +
          `<td class="dim" style="vertical-align:top">${mrEsc(o.trainer||'')}</td></tr>`;
      }).join('');
      const mangler=g.utenInstruktor? 0 : g.alle-g.liste.length;
      return `<h3 style="margin-top:18px">${mrEsc(g.type)} · ${g.liste.length} av ${g.alle} ${g.alle===1?'økt':'økter'} med innhold</h3>` +
        (rader? `<table><thead><tr><th style="width:70px">Dato</th><th>Økt og innhold</th><th style="width:90px">Trener</th></tr></thead><tbody>${rader}</tbody></table>`
              : mrTom('Ingen registrert innhold.')) +
        (rader && mangler? `<div class="note">+ ${mangler} ${mangler===1?'økt':'økter'} uten registrert innhold.</div>`:'');
    }).join('');
    return mrSeksjon('Innhold pr. økt', `${x.med} av ${x.forventet} økter med instruktør har innhold · pr. økttype, eldst først`, blokker +
      '<div class="note">Innhold = trenerens innholdstekst eller temaer, slik de er ført i kalenderen. Åpen matte har ingen instruktør og regnes ikke som manglende. Økter uten innhold er med i Excel/CSV-uttrekket.</div>');
  },
  intro(d){
    const rader=d.intro.map(m=>
      `<tr><td><strong>${mrEsc(mrNavn(m))}</strong></td><td class="dim">${mrEsc(m.kategori||'')}</td>` +
      `<td class="num dim">${mrEsc(mrSiden(m.oppmote && m.oppmote.sisteOppmote))}</td>${MR_HANDLING_TD}</tr>`).join('');
    return mrSeksjon('Intro-oppfølging', `ikke møtt på ${d.introUker} uker eller mer · målt mot siste registrerte oppmøte (${mrDagMnd(d.refDato)})`,
      rader? `<table><thead><tr><th>Navn</th><th>Kategori</th><th class="num">Sist sett</th>${MR_HANDLING_TH}</tr></thead><tbody>${rader}</tbody></table>`
           : mrTom('Ingen introdeltakere som trenger oppfølging.'));
  },
  stille(d){
    const rad = m =>
      `<tr><td><strong>${mrEsc(mrNavn(m))}</strong></td><td class="dim">${mrEsc(m.kategori||'')}</td>` +
      `<td class="dim">${mrEsc((m.grading&&m.grading.current&&m.grading.current.belt)||'')}</td>` +
      `<td class="num dim">${mrEsc(mrSiden(m.oppmote.sisteOppmote))}</td>${MR_HANDLING_TD}</tr>`;
    const tabell = l => `<table><thead><tr><th>Navn</th><th>Kategori</th><th>Belte</th><th class="num">Sist sett</th>${MR_HANDLING_TH}</tr></thead><tbody>${l.map(rad).join('')}</tbody></table>`;
    return mrSeksjon('Stille medlemmer',
      `${d.stilleUker}–${d.borteUker} uker uten oppmøte · målt mot siste registrerte oppmøte (${mrDagMnd(d.refDato)})`,
      (d.stille.length? tabell(d.stille) : mrTom('Ingen over terskelen — eller oppmøtedata mangler ennå.')) +
      (d.borte.length? `<h3 style="margin-top:14px">Borte over ${d.borteUker} uker · ${d.borte.length}</h3>` + tabell(d.borte) : '') +
      '<div class="note">Samme inndeling som «I dag» i dashboardet: stille er dem det fortsatt er lett å få tilbake, borte er medlemskap som bør avklares. ' +
      'Medlemmer uten registrert oppmøte i det hele tatt er utelatt: det er et hull i dataene, ikke et fravær.</div>');
  },
  sluttet(d){
    const tabell=l=> `<table><thead><tr><th>Registrert</th><th>Navn</th><th>Kategori</th><th class="num">Var medlem i</th></tr></thead><tbody>` +
      l.map(r=>
      `<tr><td>${mrEsc(mrDagMnd(r.sluttet))}</td><td><strong>${mrEsc(mrNavn(r))}</strong>` +
      (r.gjeninnmeldt ? ` <span class="dim">· tilbake ${mrEsc(mrDagMnd(r.gjeninnmeldt))}</span>` : '') + `</td>` +
      `<td class="dim">${mrEsc(r.kategori||'')}</td>` +
      `<td class="num dim">${mrEsc(r.innmeldingsdato? mrSiden(r.innmeldingsdato).replace(' siden',''):'—')}</td></tr>`).join('') +
      `</tbody></table>`;
    const intro=d.sluttet.filter(mrErIntroAvgang), medlem=d.sluttet.filter(r=>!mrErIntroAvgang(r));
    const note=d.sluttetFra
      ? `Avgang registreres fra ${mrEsc(mrDagMnd(d.sluttetFra))} ${mrEsc(String(d.sluttetFra).slice(0,4))}. Datoen er da medlemsimporten først savnet dem, ikke nødvendigvis dagen de sluttet.`
      : 'Avgang registreres først fra den medlemsimporten som kjøres etter at sporingen ble slått på. Lista fylles ut etter hvert.';
    return mrSeksjon('Sluttet i perioden', `${medlem.length} medlemmer · ${intro.length} fra introkurs`,
      `<h3>Medlemmer som sluttet · ${medlem.length}</h3>` +
      (medlem.length? tabell(medlem) : mrTom('Ingen medlemmer registrert som sluttet i perioden.')) +
      `<h3 style="margin-top:16px">Introkurs som ikke gikk videre · ${intro.length}</h3>` +
      (intro.length? tabell(intro) : mrTom('Ingen.')) +
      `<div class="note">Introkurs telles ikke som vanlig avgang: et avsluttet kurs der deltakeren ikke ble medlem, er noe annet enn et medlem som slutter. ${note}</div>`);
  },
  gradert(d){
    const rader=d.gradert.map(g=>
      `<tr><td>${mrEsc(mrDagMnd(g.dato))}</td><td><strong>${mrEsc(g.navn)}</strong></td>` +
      `<td class="dim">${mrEsc(g.kategori||'')}</td>` +
      `<td>${mrEsc(g.belt)}${g.stripes>0?' '+'●'.repeat(Math.min(g.stripes,4)):''}</td>` +
      `<td class="dim">${mrEsc(g.kind==='belte'?'nytt belte':'stripe')}</td>` +
      `<td class="dim">${mrEsc(g.by||'')}</td></tr>`).join('');
    return mrSeksjon('Gradert i perioden','',
      rader? `<table><thead><tr><th>Dato</th><th>Navn</th><th>Kategori</th><th>Til</th><th>Type</th><th>Av</th></tr></thead><tbody>${rader}</tbody></table>`
           : mrTom('Ingen graderinger registrert i perioden.'));
  },
  aktivitet(d){
    if(!d.aktivitet.length) return mrSeksjon('Aktivitet siden sist gradering','',mrTom('Ingen oppmøtedata å vise ennå.'));
    const trendHead=d.trendMnd.map(t=>`<th class="num">${MR_MND_K[parseInt(t.slice(5,7),10)-1]}</th>`).join('');
    // Hele registeret ville gitt 100+ rader der halen er folk med 1–2 økter.
    // Aldri færre enn alle over terskelen, ellers hadde linja hatt rader under
    // seg som ikke var med.
    const vis=Math.max(30, d.overTerskel);
    const rest=Math.max(0, d.aktivitet.length-vis);
    let rader='';
    d.aktivitet.slice(0, vis).forEach((r,i)=>{
      if(i===d.overTerskel && d.overTerskel>0){
        rader+=`<tr class="terskel"><td colspan="${6+d.trendMnd.length}">Over linja: klare for stripe eller belte etter klubbens terskler (Innstillinger) — en referanselinje, ikke en anbefaling</td></tr>`;
      }
      rader+=`<tr><td><strong>${mrEsc(r.navn)}</strong></td><td class="dim">${mrEsc(r.kategori||'')}</td>` +
        `<td>${mrEsc(r.belte)}</td><td class="dim">${mrEsc(r.sidenTekst)}</td>` +
        `<td class="num">${r.avkortet?'<span class="gulv" title="Gradert før oppmøtedataene starter — minst så mange">≥</span> ':''}${mrNf(r.okterSiden)}</td>` +
        `<td>${r.klar?`<strong>${mrEsc(mrKlarTekst(r))}</strong>`:''}</td>` +
        r.trend.map(v=>`<td class="num dim">${v||'–'}</td>`).join('') + '</tr>';
    });
    const gulv=d.attFrom? ` (tidligst ${MR_MND_K[parseInt(d.attFrom.slice(5,7),10)-1]} ${d.attFrom.slice(0,4)})` : '';
    return mrSeksjon('Aktivitet siden sist gradering','klare øverst · så flest økter',
      `<table><thead><tr><th>Navn</th><th>Kategori</th><th>Belte nå</th><th>Sist gradert</th>` +
      `<th class="num">Økter siden${mrEsc(gulv)}</th><th>Klar for</th>${trendHead}</tr></thead><tbody>${rader}</tbody></table>` +
      (rest>0? `<div class="note">Viser de ${vis} mest aktive. ${rest} medlemmer med færre økter er utelatt.</div>`:'') +
      `<div class="note">De siste kolonnene er oppmøte pr. måned — trenden bak totalen. 60 økter med kurven opp er noe annet enn 60 med kurven ned.
        ${d.attFrom? `Oppmøtedataene starter ${mrEsc(mrDagMnd(d.attFrom))} ${mrEsc(d.attFrom.slice(0,4))}. Rader merket <strong>≥</strong> ble gradert før det: tallet er alt vi har data for, ikke alt de har trent — det ekte tallet er høyere.`:''}
        Sortbelter er utelatt. Rapporten tar ingen stilling til hvem som bør graderes — det er trenernes vurdering.</div>`);
  },
  striper(d){
    if(!d.striper.length) return mrSeksjon('Striper','komplett liste',mrTom('Ingen medlemmer får striper etter klubbregelen.'));
    const rader=d.striper.map(r=>{
      const prikker='●'.repeat(r.antall) + '○'.repeat(Math.max(0,4-r.antall));
      const siden = r.grunn==='stripe' ? mrEsc(r.sidenTekst)
        : `<span title="Har ikke fått stripe ennå — regnet fra ${r.grunn==='belte'?'beltegraderingen':'innmeldingen'}">${mrEsc(r.sidenTekst)} <span class="fra">(${r.grunn==='belte'?'belte':'innmeldt'})</span></span>`;
      return `<tr><td><strong>${mrEsc(r.navn)}</strong></td><td class="dim">${mrEsc(r.kategori||'')}</td>` +
        `<td class="dim">${mrEsc(r.belte)}</td>` +
        `<td class="prikk">${prikker}<span class="dim" style="margin-left:8px">${r.antall}/4</span></td>` +
        `<td class="dim">${r.sisteStripe? mrEsc(mrDagMnd(r.sisteStripe)+' '+r.sisteStripe.slice(0,4)) : '—'}</td>` +
        `<td class="num dim">${siden}</td>` +
        `<td class="num">${r.avkortet?'<span class="gulv" title="Referansedatoen er eldre enn oppmøtedataene — minst så mange">≥</span> ':''}${mrNf(r.okterSiden)}</td></tr>`;
    }).join('');
    return mrSeksjon('Striper', `komplett liste · ${d.striper.length} medlemmer · lengst siden først`,
      `<table><thead><tr><th>Navn</th><th>Kategori</th><th>Belte</th><th>Striper</th>` +
      `<th>Sist stripe</th><th class="num">Siden da</th><th class="num">Økter siden</th></tr></thead><tbody>${rader}</tbody></table>` +
      `<div class="note">
        Klubbregelen er lagt til grunn: striper gis til <strong>hvitt belte</strong> og til <strong>samtlige barn</strong>.
        ${d.utenStriper>0? `${d.utenStriper} medlemmer på blått belte eller høyere er utelatt — de får ikke striper her.`:''}
        Rader merket «belte» eller «innmeldt» har ikke fått stripe ennå; da er ventetiden regnet fra den datoen i stedet.
        ${d.attFrom? `Oppmøtedataene starter ${mrEsc(mrDagMnd(d.attFrom))} ${mrEsc(d.attFrom.slice(0,4))}, så «Økter siden» merket <strong>≥</strong> er et minimum.`:''}
        Lista tar ingen stilling til hvem som bør få stripe — det er trenernes vurdering.
      </div>`);
  },
  sammens(d){
    const k=d.kpis; if(!k) return '';
    const kj=k.byKjonn||{};
    return mrSeksjon('Sammensetning','per i dag',
      `<div class="two"><div><h3>Medlemstype</h3>${mrBarRader(Object.entries(k.byKategori||{}).sort((a,b)=>b[1]-a[1]),'var(--accent)')}
        <h3 style="margin-top:18px">Kjønn</h3>${mrBarRader([['Mann',kj.Mann||0],['Kvinne',kj.Kvinne||0],['Ukjent',kj.Ukjent||0]].filter(x=>x[1]),'var(--blue)')}</div>
      <div><h3>Alder</h3>${mrBarRader(Object.entries(k.byAgeBucket||{}).sort((a,b)=>b[1]-a[1]),'var(--green)')}</div></div>`);
  },
  belter(d){
    const k=d.kpis; if(!k) return '';
    const rekke=['Hvit','Grå/Hvit','Grå','Gul','Oransje','Grønn','Blå','Blått','Lilla','Brun','Sort'];
    const e=rekke.filter(b=>(k.byBelt||{})[b]).map(b=>[b,k.byBelt[b]]);
    if(!e.length) return mrSeksjon('Beltefordeling','per i dag',mrTom('Ingen graderinger registrert.'));
    const sum=e.reduce((n,x)=>n+x[1],0), hvit=(k.byBelt||{}).Hvit||0;
    return mrSeksjon('Beltefordeling','per i dag', mrBarRader(e,'var(--green)') +
      `<div class="note">${Math.round(hvit/sum*100)} % av ${sum} graderte medlemmer står på hvitt belte — ${sum-hvit} har farget belte.</div>`);
  },
  geografi(d){
    const k=d.kpis; if(!k) return '';
    const e=Object.entries(k.byPostnr||{}).sort((a,b)=>b[1]-a[1]).slice(0,15).map(([p,v])=>[p+' · Bodø',v]);
    return mrSeksjon('Geografi', e.length+' postnummer · kun voksne (barn er maskert)',
      e.length? mrBarRader(e,'var(--blue)') : mrTom('Ingen postnummer registrert.'));
  },
  okonomi(d){
    if(!d.harOkonomi) return mrSeksjon('Inntekt pr. måned','',mrTom('Ingen økonomidata importert.'));
    const rader=d.okRader.map(r=>
      `<tr><td>${mrEsc(mrMndKort(r.ym))}</td><td class="num">${mrNf(r.kont)}</td>` +
      `<td class="num">${mrNf(r.but)}</td><td class="num">${mrNf(r.div)}</td>` +
      `<td class="num">${mrNf(r.sum)}</td></tr>`).join('');
    return mrSeksjon('Inntekt pr. måned','netto · kontingent og varesalg',
      `<table><thead><tr><th>Måned</th><th class="num">Kontingent</th><th class="num">Butikk</th><th class="num">Diverse</th><th class="num">Sum</th></tr></thead>` +
      `<tbody>${rader}</tbody><tfoot><tr><td><strong>Sum</strong></td>` +
      `<td class="num">${mrNf(d.okSum.kont)}</td><td class="num">${mrNf(d.okSum.but)}</td>` +
      `<td class="num">${mrNf(d.okSum.div)}</td><td class="num">${mrNf(d.okSum.sum)}</td></tr></tfoot></table>` +
      '<div class="note">Alle tall i kroner, netto etter avgifter. «Diverse» er den gamle Vipps-strømmen med blandet varesalg.</div>');
  },
  pris(d){
    const k=d.kpis; if(!k) return '';
    const p=Object.entries(k.pricingBreakdown||{}).map(([t,i])=>({t, ...i})).sort((a,b)=>b.mrr-a.mrr);
    if(!p.length) return '';
    const rader=p.map(r=>
      `<tr><td>${mrEsc(r.t)}</td><td class="num">${r.count}</td>` +
      `<td class="num">${mrNf(r.monthly)}</td><td class="num">${mrNf(r.mrr)}</td></tr>`).join('');
    const t=k.totals||{};
    return mrSeksjon('Inntekt pr. medlemstype','per i dag',
      `<table><thead><tr><th>Medlemstype</th><th class="num">Antall</th><th class="num">Pr. mnd</th><th class="num">Sum/mnd</th></tr></thead>` +
      `<tbody>${rader}</tbody><tfoot><tr><td><strong>MRR</strong></td><td class="num">${mrNf(t.activeMembers||0)}</td>` +
      `<td class="num dim">—</td><td class="num">${mrNf(t.mrr||0)}</td></tr></tfoot></table>` +
      `<div class="note">ARR ≈ ${mrNf(t.arr||0)} kr. Beregnet fra medlemsregisteret slik det ser ut i dag, ikke fra faktiske innbetalinger.</div>`);
  },
};

/* ---------- CSV / Excel ----------
   Norsk Excel bruker semikolon som listeskille og komma som desimaltegn. En
   komma-separert fil havner i én eneste kolonne her, så vi bruker semikolon
   og BOM.

   CSV-en er MASKINVENNLIG, ikke en kopi av den trykte teksten: ISO-datoer,
   alder i hele dager som tall, og ingen ●-tegn. Poenget med et regneark er å
   kunne sortere og filtrere — «7 mnd siden» kan man ikke regne på. */
const MR_CSV_SEP = ';';
function mrCsvVerdi(v){
  if(v==null) return '';
  if(typeof v==='number') return isFinite(v)? String(v).replace('.', ',') : '';
  return String(v);
}
function mrCsvLinje(felt){
  return felt.map(v=>{
    const t=mrCsvVerdi(v);
    return /[";\r\n]/.test(t) ? '"'+t.replace(/"/g,'""')+'"' : t;
  }).join(MR_CSV_SEP);
}
const mrRund1 = n => Math.round((Number(n)||0)*10)/10;
const mrDato  = v => MR_ISO.test(v||'') ? v : '';
const mrSistSett = m => (m && m.oppmote && m.oppmote.sisteOppmote) || '';

// Én tabelldefinisjon pr. seksjon: kolonner + rader med rå verdier.
const MR_TABELL = {
  tall: d => ({
    kolonner:['Nøkkeltall','Perioden','Forrige periode'],
    rader:[
      ['Økter holdt', d.okter.length, d.okterForrige],
      ['Oppmøter', d.oppmoterTot, d.oppmoterForrige],
      ['Snitt pr. økt', mrRund1(d.snitt), mrRund1(d.snittForrige)],
      ['Innom matta', d.unike, d.unikeForrige],
      ['Økter uten ført oppmøte', d.utenTall, ''],
      ['Umatchede oppmøter', d.umatchede, ''],
    ].concat(d.konvertering && d.konvertering.andel!=null ? [
      ['Intro → medlem (%)', Math.round(d.konvertering.andel*100), ''],
      ['Avsluttet intro, gikk videre', d.konvertering.videre, ''],
      ['Avsluttet intro, gikk ikke videre', d.konvertering.ikkeVidere, ''],
    ] : []),
  }),
  funn: d => ({ kolonner:['Funn'], rader:(d.funn||[]).map(t=>[t]) }),
  grupper: d => ({
    kolonner:['Gruppe','Økter','Oppmøter','Snitt pr. økt'],
    rader:d.gruppeListe.map(g=>[g.gruppe, g.okter, g.oppmoter, mrRund1(g.snitt)]),
  }),
  hoydepkt: d => ({
    kolonner:['Måneden i tall','Antall'],
    rader:[['Økter på matta', d.okter.length], ['Oppmøter', d.oppmoterTot], ['Ulike utøvere', d.unike]],
  }),
  topp: d => ({
    kolonner:['Navn','Kategori','Belte','Økter'],
    rader:d.topp.map(r=>[r.navn, r.kategori||'', (r.belte||'').replace(/[●○]/g,'').trim(), r.na]),
  }),
  fremgang: d => ({
    kolonner:['Navn','Kategori','Økter forrige periode','Økter nå','Økning'],
    rader:d.fremgang.map(r=>[r.navn, r.kategori||'', r.forr, r.na, r.diff]),
  }),
  gratulerer: d => ({
    kolonner:['Dato','Navn','Type','Belte','Striper','Økter totalt'],
    rader:d.gradert.filter(g=>!g.junior).map(g=>[mrDato(g.dato), g.navn, g.kind==='belte'?'nytt belte':'stripe', g.belt||'', g.stripes, ''])
      .concat((d.milepaeler||[]).map(m=>[m.ym, m.navn, 'milepæl: '+m.antall+' økter', '', '', m.totalt])),
  }),
  trente: d => ({
    kolonner:['Tema','Art','Økter'],
    rader:d.innhold.posListe.map(t=>[t.navn,'Posisjon',t.okter]).concat(d.innhold.actListe.map(t=>[t.navn,'Handling',t.okter])),
  }),
  okttyper: d => ({
    kolonner:['Økttype','Økter','Oppmøter','Andel av oppmøter (%)','Snitt pr. økt'],
    rader:d.typeListe.map(t=>[t.type, t.okter, t.oppmoter, Math.round(t.andel*100), mrRund1(t.snitt)]),
  }),
  ukedager: d => ({
    kolonner:['Ukedag','Økter','Oppmøter','Snitt pr. økt'],
    rader:d.dagListe.filter(x=>x.okter>0).map(x=>[x.navn, x.okter, x.oppmoter, x.medTall? mrRund1(x.snitt) : '']),
  }),
  okter: d => ({
    kolonner:['Ukedag','Tid','Økttype','Økter','Oppmøter','Snitt pr. økt','Min','Maks'],
    rader:d.fasteOkter.map(f=>[f.dagNavn, f.tid||'', f.type, f.okter, f.oppmoter,
      f.medTall? mrRund1(f.snitt) : '', f.min==null?'':f.min, f.max==null?'':f.max]),
  }),
  oktliste: d => ({
    kolonner:['Dato','Ukedag','Tid','Økttype','Kilde for type','Gruppe','Økt','Trener','Oppmøte'],
    rader:d.okter.map(o=>[mrDato(o.date), MR_UKEDAG[mrUkedag(o.date)], o.time||'', o.oktType,
      o.timeplan?'timeplan':(o.antatt?'tidligere økter':'tag/gruppe'), o.group||'',
      o.title||'', o.trainer||'', (o.attendance==null||o.attendance==='')? '' : Number(o.attendance)]),
  }),
  tema: d => {
    const x=d.innhold;
    const rad=(art,r)=>[art, r.navn, r.okter, Math.round(r.andel*100), mrDato(r.forst), mrDato(r.sist)];
    return {
      kolonner:['Art','Tema','Økter','Andel av økter med innhold (%)','Første gang','Siste gang'],
      rader:x.posListe.map(r=>rad('Posisjon',r)).concat(x.actListe.map(r=>rad('Handling',r)),
        x.egneTags.map(t=>['Egen tag', t.tag, t.okter, x.med? Math.round(t.okter/x.med*100) : 0, '', '']),
        x.ord.map(e=>['Nevnt i tekst', e.ord, e.n, x.med? Math.round(e.n/x.med*100) : 0, '', ''])),
    };
  },
  innhold: d => {
    const x=d.innhold;
    return {
      kolonner:['Dato','Ukedag','Tid','Økttype','Gruppe','Trener','Tittel','Innhold','Kjernetemaer','Egne tags','Har innhold','Oppmøte'],
      rader:d.okter.map(o=>[mrDato(o.date), MR_UKEDAG[mrUkedag(o.date)], o.time||'', o.oktType, o.group||'',
        o.trainer||'', o.title||'', String(o.content||'').trim(), x.kjerne(o).join(', '), x.egne(o).join(', '),
        mrHarInnhold(o)?'ja':(mrUtenInstruktor(o)?'åpen matte':'nei'), (o.attendance==null||o.attendance==='')? '' : Number(o.attendance)]),
    };
  },
  gradert: d => ({
    kolonner:['Dato','Navn','Kategori','Til belte','Striper','Type','Gradert av'],
    rader:d.gradert.map(g=>[mrDato(g.dato), g.navn, g.kategori||'', g.belt||'', g.stripes,
      g.kind==='belte'?'nytt belte':'stripe', g.by||'']),
  }),
  aktivitet: d => ({
    kolonner:['Navn','Kategori','Belte','Striper','Sist gradert','Dager siden gradering',
      'Økter siden','Er minimum','Klar for'].concat(d.trendMnd.map(t=>'Økter '+t)),
    rader:d.aktivitet.map(r=>[r.navn, r.kategori||'', (r.belte||'').replace(/[●○]/g,'').trim(),
      (String(r.belte||'').match(/●/g)||[]).length, mrDato(r.sistGradert),
      mrDagerSiden(r.sistGradert), r.okterSiden, r.avkortet?'ja':'nei', mrKlarTekst(r)].concat(r.trend)),
  }),
  sluttet: d => ({
    kolonner:['Type','Registrert sluttet','Navn','Kategori','Innmeldt','Dager som medlem','Meldt seg inn igjen'],
    rader:d.sluttet.map(r=>{
      const inn=mrDato(r.innmeldingsdato), ut=mrDato(r.sluttet);
      const dager=(inn && ut)? Math.round((new Date(ut)-new Date(inn))/86400000) : '';
      return [mrErIntroAvgang(r)?'Introkurs, ikke videre':'Medlem sluttet', ut, mrNavn(r), r.kategori||'', inn, dager, mrDato(r.gjeninnmeldt)||''];
    }),
  }),
  okonomi: d => ({
    kolonner:['Måned','Kontingent','Butikk','Diverse','Sum'],
    rader:d.okRader.map(r=>[r.ym, Math.round(r.kont), Math.round(r.but), Math.round(r.div), Math.round(r.sum)])
      .concat([['Sum', Math.round(d.okSum.kont), Math.round(d.okSum.but), Math.round(d.okSum.div), Math.round(d.okSum.sum)]]),
  }),
  intro: d => ({
    kolonner:['Navn','Kategori','Sist sett','Dager siden sist sett','Ansvarlig','Kontaktet'],
    rader:d.intro.map(m=>[mrNavn(m), m.kategori||'', mrDato(mrSistSett(m)), mrDagerSiden(mrSistSett(m)), '', '']),
  }),
  stille: d => ({
    kolonner:['Liste','Navn','Kategori','Belte','Sist sett','Dager siden sist sett','Ansvarlig','Kontaktet'],
    rader:[['Stille', d.stille], [`Borte over ${d.borteUker} uker`, d.borte]].reduce((ut, [navn, l]) =>
      ut.concat((l||[]).map(m=>[navn, mrNavn(m), m.kategori||'',
        (m.grading && m.grading.current && m.grading.current.belt) || '',
        mrDato(mrSistSett(m)), mrDagerSiden(mrSistSett(m)), '', ''])), []),
  }),
  striper: d => ({
    kolonner:['Navn','Kategori','Belte','Striper','Sist stripe','Målt fra','Dager siden',
      'Økter siden','Er minimum'],
    rader:d.striper.map(r=>[r.navn, r.kategori||'', r.belte, r.antall, mrDato(r.sisteStripe),
      r.grunn, r.dager, r.okterSiden, r.avkortet?'ja':'nei']),
  }),
  sammens: d => {
    const k=d.kpis||{};
    const rader=[];
    Object.entries(k.byKategori||{}).sort((a,b)=>b[1]-a[1]).forEach(([n,v])=>rader.push(['Medlemstype',n,v]));
    Object.entries(k.byAgeBucket||{}).sort((a,b)=>b[1]-a[1]).forEach(([n,v])=>rader.push(['Alder',n,v]));
    Object.entries(k.byKjonn||{}).forEach(([n,v])=>rader.push(['Kjønn',n,v]));
    return { kolonner:['Fordeling','Verdi','Antall'], rader };
  },
  belter: d => ({
    kolonner:['Belte','Antall'],
    rader:Object.entries((d.kpis||{}).byBelt||{}).sort((a,b)=>b[1]-a[1]),
  }),
  geografi: d => ({
    kolonner:['Postnummer','Antall'],
    rader:Object.entries((d.kpis||{}).byPostnr||{}).sort((a,b)=>b[1]-a[1]),
  }),
  pris: d => {
    const k=d.kpis||{}, t=k.totals||{};
    const rader=Object.entries(k.pricingBreakdown||{}).map(([typ,i])=>[typ, i.count, i.monthly, i.mrr])
      .sort((a,b)=>b[3]-a[3]);
    rader.push(['Sum (MRR)', t.activeMembers||0, '', t.mrr||0]);
    return { kolonner:['Medlemstype','Antall','Pris pr. mnd','Sum pr. mnd'], rader };
  },
};

// Én seksjon → ren tabell, klar for sortering i Excel. Flere seksjoner →
// blokker med tittelrad og blank linje imellom, siden en CSV bare rommer én
// tabellform om gangen.
function buildRapportCSV(d, valgte, tittel){
  const valgt=new Set(valgte||[]);
  const seksjoner=RAPPORT_SEKSJONER.filter(s => valgt.has(s.key) && MR_TABELL[s.key]);
  if(!seksjoner.length) return '';
  const flere=seksjoner.length>1;
  const linjer=[];
  const intern=mrErIntern(valgte);
  if(flere || intern){
    if(intern) linjer.push(mrCsvLinje([MR_INTERN_TEKST]));
    linjer.push(mrCsvLinje([mrRapportNavn(tittel, valgte)+' — '+d.periodeNavn]));
    linjer.push('');
  }
  seksjoner.forEach((s,i)=>{
    const t=MR_TABELL[s.key](d);
    if(flere){
      if(i>0) linjer.push('');
      linjer.push(mrCsvLinje([s.navn]));
    }
    linjer.push(mrCsvLinje(t.kolonner));
    t.rader.forEach(r => linjer.push(mrCsvLinje(r)));
  });
  return '\ufeff' + linjer.join('\r\n') + '\r\n';
}

// Samme tabeller som CSV-en, men som ekte regneark: én fane pr. seksjon,
// autofilter og fryst overskriftsrad. Ingen skilletegn å bomme på.
function lastNedRapportXlsx(d, valgte, tittel){
  const valgt=new Set(valgte||[]);
  const ark=RAPPORT_SEKSJONER.filter(s => valgt.has(s.key) && MR_TABELL[s.key])
    .map(s => { const t=MR_TABELL[s.key](d); return { navn:s.navn, kolonner:t.kolonner, rader:t.rader }; });
  if(!ark.length){ alert('Ingen seksjoner å eksportere.'); return; }
  const filnavn=mrFilnavn(tittel, d, valgte)+'.xlsx';
  const linjer=(mrErIntern(valgte)? [MR_INTERN_TEKST] : []).concat([mrRapportNavn(tittel, valgte)+' — '+d.periodeNavn, 'Bodø Jiu Jitsu',
    'Generert '+new Date().toLocaleDateString('nb-NO'), '',
    'Faner i denne fila:']).concat(ark.map(a=>'· '+a.navn));
  const hent = typeof window.hentKlubblogo==='function' ? window.hentKlubblogo() : Promise.resolve(null);
  hent.then(logo => lastNedXlsx(filnavn, ark, { logo, linjer }));
}
/* ---------- Intern eller til medlemmene ----------
   En rapport er INTERN så snart den har med én seksjon merket intern
   (navnelister over avgang, fravær, gradering og økonomi) — uansett hvilket
   forhåndsvalg den startet fra. Da får den INTERN i filnavnet, i toppteksten
   på hvert ark og en annen farge, så den ikke kan forveksles med
   medlemsrapporten. */
const MR_INTERN_TEKST='INTERN – kun for trenere og styre';
function mrErIntern(valgte){
  const v=new Set(valgte||[]);
  return RAPPORT_SEKSJONER.some(s => v.has(s.key) && s.intern);
}
// En medlemsrapport med en intern seksjon i er ikke lenger en medlemsrapport.
function mrRapportNavn(tittel, valgte){
  const n=String(tittel||'Rapport');
  return (mrErIntern(valgte) && /medlem/i.test(n)) ? 'Rapport' : n;
}
function mrHarPeriode(valgte){
  const v=new Set(valgte||[]);
  return RAPPORT_SEKSJONER.some(s => v.has(s.key) && s.periode);
}
// «november_2026», «jan-nov_2026», «nov_2025-feb_2026» — eller dagens dato
// når alt som er valgt er øyeblikksbilder.
function mrFilPeriode(d, valgte){
  if(!mrHarPeriode(valgte)) return 'per_'+new Date().toISOString().slice(0,10);
  if(d.fra===d.til) return mrMndNavn(d.fra).replace(' ','_');
  if(d.fra.slice(0,4)===d.til.slice(0,4))
    return MR_MND_K[+d.fra.slice(5,7)-1]+'-'+MR_MND_K[+d.til.slice(5,7)-1]+'_'+d.til.slice(0,4);
  return mrMndKort(d.fra).replace(' ','_')+'-'+mrMndKort(d.til).replace(' ','_');
}
// INTERN_Trenerrapport_november_2026 / Medlemsrapport_november_2026.
// Uten endelse: PDF-en får navnet fra <title>, Excel/CSV legger på sin egen.
function mrFilnavn(tittel, d, valgte){
  const navn=mrRapportNavn(tittel, valgte).replace(/[\\/:*?"<>|]+/g,'').trim().replace(/\s+/g,'_');
  return (mrErIntern(valgte)? 'INTERN_' : '') + navn + '_' + mrFilPeriode(d, valgte);
}
function lastNedRapportCSV(d, valgte, tittel){
  const csv=buildRapportCSV(d, valgte, tittel);
  if(!csv){ alert('Ingen seksjoner å eksportere.'); return; }
  downloadText(mrFilnavn(tittel, d, valgte)+'.csv', csv);
}

function buildRapportHTML(d, valgte, tittel){
  const valgt=new Set(valgte||[]);
  // Rapporter som kan deles (medlemsrapporten) har fast oppsett: seksjoner
  // merket nyttArk starter på et nytt ark, men bare når noe står før dem.
  const intern0=mrErIntern(valgte);
  const deler=RAPPORT_SEKSJONER
    .filter(s => valgt.has(s.key) && MR_RENDER[s.key])
    .map(s => ({ s, html:MR_RENDER[s.key](d) }))
    .filter(x => x.html);
  const kropp=deler.map((x,i) => (!intern0 && x.s.nyttArk && i>0)
    ? `<div class="nyttark">${x.html}</div>` : x.html).join('');
  const navn=mrRapportNavn(tittel, valgte);
  const intern=mrErIntern(valgte);
  // Er alt som er valgt øyeblikksbilder, er perioden meningsløs i overskriften:
  // en stripeliste er ikke «september 2026», den er «per i dag».
  const harPeriode=mrHarPeriode(valgte);
  const undertittel=harPeriode ? d.periodeNavn : 'per ' + new Date().toLocaleDateString('nb-NO');
  // Absolutt adresse: rapporten skrives inn i et tomt vindu (about:blank),
  // der en relativ sti ikke peker noe sted.
  const logoUrl=(typeof location!=='undefined' && location.origin && location.origin!=='null' ? location.origin : '') + '/klubblogo.png';
  return `<!DOCTYPE html><html lang="nb"><head><meta charset="utf-8">
<title>${mrEsc(mrFilnavn(tittel, d, valgte))}</title>
<style>
  :root{ --accent:#7B6EF6; --green:#34B98C; --coral:#F2825F; --blue:#4F9BEA; --ink:#232136; --mut:#6B6782; --rule:#ECEAF4;
    --green-ink:#1B7A5A; --coral-ink:#A84A28; --accent-ink:#5A4BD8; }
  *{ margin:0; padding:0; box-sizing:border-box; }
  body{ font-family:'Plus Jakarta Sans', system-ui, -apple-system, sans-serif; color:var(--ink); padding:40px 52px 44px; max-width:900px; margin:0 auto; }
  body.intern{ --accent:var(--coral); }
  /* Søyler og merker er bakgrunnsfarger — de skal med på papiret selv om
     «Bakgrunnsgrafikk» er slått av i utskriftsdialogen. */
  body{ -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  /* Sidemal: thead/tfoot gjentas på hvert utskrevne ark (topp- og bunntekst). */
  table.side{ width:100%; border-collapse:collapse; font-size:inherit; }
  table.side>thead>tr>td, table.side>tbody>tr>td, table.side>tfoot>tr>td{ padding:0; border:none; font-weight:inherit; }
  .topptekst{ height:32px; display:flex; align-items:center; justify-content:space-between; font-size:11px; color:var(--mut); }
  .intern .topptekst{ color:var(--coral-ink); font-weight:800; letter-spacing:.06em; text-transform:uppercase; }
  .interntag{ display:inline-block; background:#FFF1EA; color:var(--coral-ink); border:1px solid #F2C9B5; border-radius:6px; padding:3px 9px; font-size:11px; font-weight:800; letter-spacing:.08em; text-transform:uppercase; margin-bottom:8px; }
  header{ display:flex; justify-content:space-between; align-items:flex-end; gap:18px; border-bottom:3px solid var(--accent); padding-bottom:18px; }
  .logo{ width:72px; height:72px; flex:none; } header .tit{ flex:1; }
  h1{ font-size:30px; letter-spacing:-0.02em; } h1 small{ display:block; font-size:12px; color:var(--mut); font-weight:600; letter-spacing:.14em; text-transform:uppercase; margin-bottom:6px; }
  .gen{ font-size:11px; color:var(--mut); text-align:right; line-height:1.6; }
  h2{ font-size:15px; margin:0 0 12px; } h2 small{ color:var(--mut); font-weight:500; font-size:11px; margin-left:8px; }
  h3{ font-size:11px; text-transform:uppercase; letter-spacing:.1em; color:var(--mut); margin:0 0 10px; }
  .sec{ margin-top:30px; }
  /* Lange tabeller får dele seg over ark — overskrifter og rader holdes hele. */
  h2, h3{ break-after:avoid; page-break-after:avoid; }
  tr, .kpis, .brow, .note, .varsel{ break-inside:avoid; page-break-inside:avoid; }
  th.hand, td.hand{ width:110px; border-left:1px solid var(--rule); } th.ok, td.ok{ width:84px; text-align:center; }
  .boks{ display:inline-block; width:13px; height:13px; border:1.5px solid var(--mut); border-radius:3px; vertical-align:middle; }
  .kpis{ display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:12px; }
  .kpi{ border:1px solid var(--rule); border-radius:12px; padding:14px 16px; }
  .kv{ font-size:24px; font-weight:800; } .kl{ font-size:10.5px; color:var(--mut); text-transform:uppercase; letter-spacing:.08em; margin-top:4px; }
  .kd{ font-size:10.5px; margin-top:6px; font-weight:700; }
  .up{ color:var(--green-ink); } .down{ color:var(--coral-ink); } .flat{ color:var(--mut); font-weight:600; }
  table{ width:100%; border-collapse:collapse; font-size:12.5px; }
  th{ text-align:left; font-size:10px; color:var(--mut); text-transform:uppercase; letter-spacing:.1em; padding:6px 8px; border-bottom:1px solid var(--rule); }
  td{ padding:6px 8px; border-bottom:1px solid var(--rule); } .num{ text-align:right; font-weight:700; } .dim{ color:var(--mut); font-weight:400; }
  tfoot td{ border-top:2px solid var(--rule); border-bottom:none; font-weight:800; }
  tr.mangler td{ background:#FFF8F4; } .mangel{ color:var(--coral-ink); font-weight:700; font-size:11px; }
  tr.terskel td{ background:#F7F6FD; color:var(--accent-ink); font-size:10.5px; font-weight:700; text-align:center; letter-spacing:.04em; padding:7px; }
  .gulv{ color:var(--accent-ink); font-weight:800; }
  .prikk{ letter-spacing:2px; font-size:13px; }
  .fra{ font-size:10px; }
  .setning{ font-size:13.5px; line-height:1.7; }
  .funn{ border:1px solid var(--rule); border-left:4px solid var(--accent); border-radius:10px; padding:14px 18px; }
  .funn ul{ margin:0 0 0 18px; font-size:13px; line-height:1.75; }
  .ms{ font-size:13px; line-height:1.75; }
  .kommentar{ border:1px solid var(--rule); border-radius:12px; padding:14px 18px; background:#FAFAFE; }
  .nyttark{ break-before:page; page-break-before:always; }
  .nyttark>.sec:first-child{ margin-top:0; }
  /* Medlemsrapporten (ikke intern) skal helst få plass på ett ark: tettere
     rader, mindre luft mellom seksjonene og en lavere topp. */
  body.kompakt header{ padding-bottom:12px; } body.kompakt .logo{ width:56px; height:56px; }
  body.kompakt h1{ font-size:26px; }
  body.kompakt .sec{ margin-top:15px; } body.kompakt h2{ margin-bottom:6px; }
  body.kompakt td{ padding:3px 8px; } body.kompakt th{ padding:3px 8px; }
  body.kompakt .kpi{ padding:8px 14px; } body.kompakt .kv{ font-size:20px; }
  body.kompakt .kpis{ margin-top:-4px; }
  body.kompakt .note{ margin-top:6px; } body.kompakt footer{ margin-top:18px; }
  /* I medlemsrapporten deles en seksjon aldri over to ark. (Trenerrapporten
     lar lange tabeller dele seg — ellers ble det nesten tomme ark.) */
  body.kompakt .sec{ break-inside:avoid; page-break-inside:avoid; }
  .fri{ font-size:13px; line-height:1.7; white-space:pre-wrap; }
  .inn{ font-size:12px; line-height:1.55; margin-top:3px; white-space:pre-wrap; }
  .tg{ display:inline-block; font-size:10.5px; font-weight:600; color:var(--accent-ink); background:#F4F3FB; border-radius:6px; padding:1px 7px; margin:0 4px 2px 0; }
  .brow{ display:flex; align-items:center; gap:10px; margin:7px 0; font-size:12.5px; }
  .bl{ width:140px; } .bv{ width:46px; text-align:right; font-weight:700; }
  .bt{ flex:1; height:14px; background:#F4F3FB; border-radius:7px; overflow:hidden; }
  .bf{ display:block; height:100%; border-radius:7px; }
  .two{ display:grid; grid-template-columns:1fr 1fr; gap:28px; }
  .note{ font-size:11px; color:var(--mut); line-height:1.65; margin-top:10px; }
  .varsel{ border:1px solid #F2C9B5; background:#FFF8F4; border-radius:10px; padding:12px 14px; font-size:11.5px; line-height:1.7; margin-top:14px; }
  .varsel strong{ color:var(--coral-ink); }
  .tom{ font-size:12px; color:var(--mut); padding:10px 0; }
  footer{ margin-top:36px; padding-top:12px; border-top:1px solid var(--rule); font-size:10.5px; color:var(--mut); display:flex; justify-content:space-between; }
  .intern footer{ color:var(--coral-ink); font-weight:700; }
  .printbtn{ position:fixed; top:16px; right:16px; background:var(--accent); color:#fff; border:none; border-radius:10px; padding:11px 18px; font:700 13px 'Plus Jakarta Sans',system-ui; cursor:pointer; }
  @media print{ .printbtn{ display:none; } body{ padding:0 8mm; max-width:none; } footer{ margin-top:20px; } }
</style></head><body class="${intern?'intern':'kompakt'}">
<button class="printbtn" onclick="window.print()">Skriv ut / lagre PDF</button>
<table class="side">
${intern ? `<thead><tr><td><div class="topptekst"><span>${mrEsc(MR_INTERN_TEKST)}</span><span>${mrEsc(navn)} · ${mrEsc(undertittel)}</span></div></td></tr></thead>` : ''}
<tbody><tr><td>
<header>
  <img class="logo" src="${mrEsc(logoUrl)}" alt="Bodø Jiu Jitsu">
  <div class="tit">${intern? `<div class="interntag">${mrEsc(MR_INTERN_TEKST)}</div>`:''}<h1><small>${mrEsc(navn)}</small>${mrEsc(undertittel)}</h1></div>
  <div class="gen">Bodø Jiu Jitsu<br>Generert ${new Date().toLocaleDateString('nb-NO')}<br>løft.app/dashboard</div>
</header>
${kropp || '<div class="sec"><div class="tom">Ingen seksjoner valgt.</div></div>'}
</td></tr></tbody>
<tfoot><tr><td><footer><span>Bodø Jiu Jitsu · ${mrEsc(navn.toLowerCase())} · ${mrEsc(undertittel)}</span><span>${intern? 'Intern — skal ikke sendes til medlemmene' : 'Navn forkortes til fornavn og forbokstav'}</span></footer></td></tr></tfoot>
</table>
</body></html>`;
}

function openRapport(d, valgte, tittel){
  const w=window.open('', '_blank');
  if(!w){ alert('Nettleseren blokkerte rapport-vinduet — tillat popups for løft.app.'); return; }
  w.document.write(buildRapportHTML(d, valgte, tittel));
  w.document.close();
}

Object.assign(window, { buildRapportData, buildRapportHTML, openRapport, mrNavn,
  buildRapportCSV, lastNedRapportCSV, lastNedRapportXlsx, mrFilnavn, mrErIntern, MR_TABELL,
  RAPPORT_SEKSJONER, RAPPORT_PRESETS, mrPeriode, mrMndNavn, mrMndKort, mrSkyv, mrMndListe, useMr });
