# Klubbdashboard — løft.app/dashboard

Fullverdig klubbpanel for Bodø Jiu Jitsu. Samme stack som trener-appen
(React via Babel-standalone, ingen build-step), Daylight-tema.

## Status: Fase 2 (register + gradering + import mot Sheets)

UI-en kjører på `/dashboard`. **Medlemsregister, gradering og økonomi
leses/skrives mot Google Sheets** via Apps Script (`dashList`, `dashGrade`,
`dashUndoLast`, `dashImportRoster`, `dashImportOkonomi`) — samme `/api`-proxy
og Cloudflare Access som trener-appen. De historiske KPI-ene (oppmøte-heatmap,
kohort, leaderboard) leses fra arket `dash_historikk` (tidligere `data/kpis.json`,
fjernet fra det offentlige repoet).

Backend-ark (opprettes av `_setupDashSheets` i Code.gs):

- `dash_members` — medlemsregister (gjeldende belte denormalisert).
- `dash_grading` — én rad per graderingshendelse (full historikk).
- `dash_okonomi` — faktiske månedstall fra Spond.
- `dash_settings` — driftsterskler for «I dag» (`key | value | oppdatert | av`).
- `dash_snapshots` — én rad per ISO-uke med aggregater. Ingen navn, ingen
  id-er, ingen økonomi.
- `dash_events` — hendelser som gir kontekst til grafene (ferie, gradering …).
- `dash_followup` — oppfølgingslogg for radene i «I dag».

**Fase 3 (økonomi-tilgang):** Økonomi går via en egen, skjermet rute
`functions/dashboard/okonomi.js` som sjekker innlogget Cloudflare Access-e-post
mot miljøvariabelen `STYRE_EMAILS`. Bare styre slipper gjennom til Apps Script
(`dashOkonomiList` / `dashImportOkonomi`) — andre får 403, og Økonomi-fanen +
MRR-estimatet skjules i frontend. Ruta er bevisst skilt fra `/api` så økonomi
senere kan løftes til en egen Cloudflare Access-app (slik `/fotball` er i dag).

> **Konfig:** sett `STYRE_EMAILS` (komma/mellomrom-separert) i Cloudflare Pages
> → Settings → Environment variables, inkl. din egen e-post. Er den tom, er
> økonomi skjult for alle.

**Fase 4 (delvis):**
- **Årsrapport-eksport** — «⤓ Årsrapport»-knapp i topplinja laster ned et
  tekstsammendrag (medlemmer, belter, graderinger i år, oppmøte; økonomi kun
  for styre).
- **JWT-herding (opt-in)** — `functions/dashboard/okonomi.js` kan verifisere
  Access-JWT-signaturen kryptografisk. Slås på med env-variablene
  `ACCESS_TEAM_DOMAIN` (+ valgfri `ACCESS_AUD`); uten dem brukes dagens
  e-post-header/claim.

**Fase 5 (terskler, snapshots, hendelser, oppfølging):**

- **Terskler i Sheets** — `stilleUker`, `gradMinOppmote`, `gradMinMnd`,
  `introUker` og `fallendeMinPrev4` ligger i `dash_settings` og redigeres i
  ⚙ Innstillinger. Alle ser verdiene, bare styre kan lagre. Tilgangen er
  frontend-styrt: Apps Script ser ikke den innloggede Access-brukeren, så
  «av»-kolonnen er en merkelapp, ikke et bevis. Svarer ikke Sheets, brukes
  `DASH_API.SETTING_DEFAULTS` og topplinja sier «bruker standardterskler».
  Standardverdiene finnes to steder — `DASH_SETTING_DEFAULTS` i Code.gs og
  `SETTING_DEFAULTS` i `api.js` — og må holdes i synk.
- **Ukentlige snapshots** — `dashTakeSnapshot_()` skriver én rad per ISO-uke
  (idempotent: samme uke overskrives). Definisjonene speiler frontend:
  aktive/fordelinger fra `mergeLiveKpis`, arbeidslistene fra `today-app.jsx`,
  fallende fra `memberTrendRows`. Kjør `_setupSnapshotTrigger` én gang for å
  sette den tidsstyrte triggeren (mandag kl. 06). Ingen tilbakefylling —
  historikken starter ved første kjøring.
- **Hendelser** — vises som loddrette markører på «Klubbens puls»
  (`Spark markers` + `dateAccessor`).
- **Oppfølging** — «Kontaktet» skjuler raden i 14 dager, «Utsett» i 30,
  «Notat» lar den stå. Hva som skjules regnes i frontend; arket er en ren
  logg, og historikken vises i medlemsprofilens tidslinje.

**Fase 6 (struktur):** Fanene er delt etter BRUK, ikke etter datadomene —
sju i stedet for ni:

| Fane | Innhold |
|---|---|
| I dag | Fire arbeidslister med oppfølging |
| Trender | Kontrollstripe (periode · sammenlign · gruppe), KPI-kort, puls, semester-overlay, grupper, topplister, kohort, funnel |
| Medlemmer | Sammenfoldbare «Fordelinger» + registeret |
| Kalender | Planlagte og loggede økter |
| Innhold | Tema- og gruppebalanse |
| Økonomi | Styre |
| Data | Innstillinger, import, avstemming, «Om dataene» |

- Oversikt + Oppmøte + Kohort & Churn er slått sammen til **Trender**;
  Medlemsstatistikk er blitt `<details>Fordelinger</details>` over registeret.
  Gamle hasher omdirigeres (`#oversikt`/`#oppmote`/`#churn` → `#trender`,
  `#statistikk` → `#register`).
- **Parametre i hashen:** `#trender?p=semester&c=ifjor&g=gi`. En visning kan
  deles som lenke og gjenskapes nøyaktig.
- **Semester:** vår = 1. jan–30. jun, høst = 1. aug–31. des (`SEM_VAR` /
  `SEM_HOST` i `trends-app.jsx`). Juli hører ikke til noe semester.
- **Aktive medlemmer bakover i tid** hentes fra `dash_snapshots`. Mangler
  snapshot for sammenligningsdatoen, viser kortet «—» med forklaring —
  aldri 0. `null` betyr «vet ikke», 0 betyr «ingen medlemmer».
- **Gruppefilter** finnes bare for økter i Sheets (`live.gruppeWeekly`).
  Spond-historikken er gruppert på klassenavn, ikke gruppe, så den historiske
  klassepopulariteten ligger under «Om dataene» i Data — ikke i Trender.
- **Snitt pr. økt** regnes med teller og nevner fra samme kilde, ellers deles
  Spond-historikk på Sheets-økter. Nevneren er økter MED registrert oppmøte
  (`medTall` i `live.gruppeWeekly`) — en økt logget uten oppmøte er ikke en
  økt med null deltakere. Samme regel som rapporten.
- **Hele uker:** alle perioder slutter på søndagen i siste hele uke med
  oppmøtedata (`sisteHeleUke()` i `dashboard-shared.jsx`, speilet av
  `dashSisteHeleUke_()` i Code.gs). Inneværende uke er aldri med.
  Sammenligningen er alltid like mange uker: «i fjor» er 52 uker tilbake, og
  semester måles mot de samme semesterukene (uke 1–N), ikke et helt semester.
- **«Uten oppmøte»** (stille, borte, intro-oppfølging) måles mot siste dato
  med registrert oppmøte (`oppmoteRef()` ↔ `dashOppmoteRef_()`), ikke mot
  dagens dato. «I dag», rapporten og ukesnapshotet bruker samme regel, og
  «stille» er alle tre steder terskelen–8 uker.
- **Felles filter:** periode, sammenligning og gruppe ligger i hashen og
  følger med når man bytter fane. Gruppevalget huskes i nettleseren
  (`localStorage`, nøkkel `dash.gruppe`). Trender bruker alle tre, Innhold
  periode + gruppe (perioden går fram til i dag), I dag / Medlemmer /
  Kalender bare gruppe. Økonomi har én egen periodevelger for hele fanen.
- **Hvem hører til en gruppe:** minst én økt i gruppen siste 52 uker
  (`gruppeMedlemmer()` i `dashboard-shared.jsx`). Medlemmer uten
  gruppeoppmøte plasseres i junior hvis medlemstypen er Junior/Knøtte.
  Innmeldinger og konvertering gjelder alltid hele klubben.
- **Nye / Intro → fast / funnel** har én kilde: `innmeldtStatus()` i
  `trends-app.jsx`. Fast = står i registeret i dag med fast medlemskap;
  de som har sluttet eller er parkert teller ikke.
- **Mobil under 760 px:** sidefeltet byttes ut med bunnmeny (I dag · Trender ·
  Medlemmer · Kalender · Mer), KPI-ene går i to kolonner, kontrollstripa blir
  nedtrekk, og tabeller får egen vannrett scroll så siden aldri scroller
  sidelengs. Brekkpunktet er `SMAL_PX` i `dashboard-shared.jsx` og samme tall
  i media queryen i `index.html`.
- **Grupper** har én kilde på dashboard-siden: `DASH_GRUPPER` /
  `DASH_GRUPPE_LABEL` i `dashboard-shared.jsx` (speiler `M_GROUP` i
  `app/shared.js`, som dashboardet ikke laster).

**Fase 7 (fart):**

- **Ett åpningskall:** `dashBoot` (Code.gs) samler register, historiske tall,
  terskler, snapshots, hendelser og oppfølging. Før var det seks–sju kall.
  `DASH_API.fetchBoot()` faller tilbake på de gamle kallene mot en eldre
  Code.gs («unknown action»). Økonomi går fortsatt via den skjermede ruta.
- **Henting starter i `api.js`** idet fila kjøres (`startTidlig`), altså mens
  Babel gjør resten av koden klar. `MembersProvider` tar imot med `taTidlig()`.
- **Korttidsminne i Apps Script:** `dashBoot`, `dashCalendar` og `dashThemes`
  huskes i `CacheService` i 5 minutter (`dashHusket_`). Hver POST bytter
  generasjon, så et lagret svar aldri er eldre enn siste lagring. Endres
  arket for hånd i Google Sheets, kan tallene være opptil 5 minutter gamle.
- **Minne i nettleseren:** åpningssvaret ligger i `sessionStorage`
  (`dash.okt.v1`, tømmes når fanen lukkes) og vises med en gang ved ny
  lasting, merket «oppdaterer …» til de ferske er inne. Import er sperret
  så lenge. Kalender, Innhold og Vipps husker forrige svar mellom fanebytter
  (`DASH_API.sist()`). Alt glemmes ved enhver lagring.
- **Lasteskjerm:** `#__tl_boot` i `index.html` og `<Skjelett/>` i
  `daylight-app.jsx` er like — endrer du den ene, endre den andre.
- **Kobling av oppmøte-navn** gir én oppfriskning 4 s etter siste kobling,
  ikke én pr. navn.

Gjenstår:

- **Oppmøte-samkjøring** — slå sammen dashboardets historiske Spond-aggregat
  med trener-appens live loggede oppmøte (krever en beslutning om erstatte vs.
  blande, siden datasettene har ulik form og historikk).

> Merk: registeret er tomt til første månedlige import er kjørt fra
> «Importer»-knappen i Medlemmer-fanen.

## Datalag — ett byttepunkt

`api.js` (`window.DASH_API`) er **eneste sted** datakilden bestemmes:

- `fetchDash()` → register + økonomi fra `/api` (Sheets via Apps Script).
- `grade()` / `undoLast()` / `importRoster()` / `importOkonomi()` → skriving.
- `fetchBoot()` → alt ved åpning i ett kall, inkl. historiske oppmøte-/historikk-aggregater fra arket `dash_historikk`.
  Medlemsbaserte tall (antall, kategori, kjønn, belte, alder, geografi,
  pris/MRR) regnes live fra registeret i `mergeLiveKpis()` (daylight-app.jsx),
  så de stemmer med faktisk medlemstall.
- Import-metadata (sist medlems-/økonomiimport + antall) vises i sidefeltet,
  hentet fra `dash_meta`.
- `fetchSettings()` / `saveSettings()`, `fetchSnapshots()` / `snapshotNow()`,
  `fetchEvents()` / `addEvent()` / `deleteEvent()` og `fetchFollowup()` /
  `addFollowup()` → `/api`. Alle fire lastes av `MembersProvider` og feiler
  mykt: en eldre Apps Script-deploy uten handlingene gir fallback-verdier i
  stedet for et svart dashboard.

Bytter man kilde senere er det her det gjøres — resten av appen er uendret
så lenge signaturene holdes like.

## Personvern (mindreårige)

`DASH_API.maskMember()` håndheves i datalaget: barn (Junior/Knøtte eller
alder < 16) vises **kun med fornavn**, uten bakgrunnsdata (kontakt, adresse,
fødselsdato, foresatte). Belte/gradering og oppmøte beholdes. Medlemsprofilen
skjuler kontakt- og betalingskort for barn.

Ekte persondata ligger **aldri** i dette repoet (det deployes offentlig via
Cloudflare) — kun i Google Sheets bak Access. Demo-dataene her er syntetiske.

## ⚠️ Cloudflare Access

Ruten `/dashboard*` må legges til i trener-applikasjonens tilgangsliste i
Cloudflare Zero Trust (samme app som løft.app for øvrig). Uten det er
dashboardet enten utilgjengelig eller utilstrekkelig beskyttet.

## Filer

| Fil | Ansvar |
|---|---|
| `index.html` | Entry — laster React, Babel, alle moduler |
| `api.js` | Datalag (byttepunkt kilde) + personvern-maskering |
| `dashboard-shared.jsx` | KPI-hook, charts-utregning, diagram-primitiver |
| `daylight-app.jsx` | App-skall, faner, Oversikt/Statistikk/Oppmøte/Økonomi/Churn |
| `belt-system.jsx` | IBJJF belter (voksen + junior), beltegrafikk |
| `members-store.jsx` | Medlems-/økonomi-state, gradering, import-actions, CSV |
| `register-app.jsx` | Medlemsfane: søk, inline belte-redigering, bulk-gradering |
| `register-profile.jsx` | Medlemsprofil, graderingsdialog, tidslinje |
| `innhold-grafer.jsx` | Innhold-fanen: tema-ukekart, ordsky, logging pr. gruppe |
| `member-dash.jsx` | Personlig dashboard på medlemskortet: oppmøtetrend, gruppemiks, innholdsprofil (`dashMemberInnhold`) |
| `xlsx-import.jsx` / `import-ui.jsx` | Månedlig medlemsimport (Spond) |
| `okonomi-import.jsx` | Månedlig økonomiimport (Spond-betalinger) |
| `trends-app.jsx` | Trender: kontrollstripe, KPI-kort, semester-overlay |
| `data-tab.jsx` | Data-fanen: innstillinger, import, om dataene |
| `settings-panels.jsx` | Terskler, snapshots og hendelser (seksjoner i Data) |
