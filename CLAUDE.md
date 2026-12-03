# Treningslogg (løft.app) — instruksjoner for Claude Code

Norsk prosjekt — svar på norsk, hold teknisk sjargong på et minimum.

## ⚠️ ALLTID: påminnelse ved endring av Code.gs

`treningslogg-live/apps-script/Code.gs` deployer **ikke** automatisk.
Git/Cloudflare deployer kun frontend — Apps Script er en manuelt
synkronisert kopi i brukerens Google-konto.

**Hver gang du endrer Code.gs, MÅ du eksplisitt minne brukeren på:**

1. Kopier hele Code.gs fra repoet → lim inn i Apps Script-editoren.
2. Lagre (Cmd/Ctrl+S).
3. **Deploy → Manage deployments → blyant → Version: New version → Deploy**
   — Save alene er IKKE nok; uten ny versjon kjører gammel kode.
4. Kjør eventuelle nye `_setup…`-funksjoner manuelt fra editor-dropdownen.
5. Test at både trener-appen (løft.app) og fotball-appen (løft.app/fotball)
   fortsatt kan lese og lagre.

Dette har stoppet prosessen flere ganger («unauthorized» / «unknown action»),
så ta det med i sluttmeldingen hver gang — selv om endringen virker liten.
Send gjerne fila med SendUserFile samtidig.

## Arkitektur (kort)

- **Frontend**: statisk HTML + JSX (Babel standalone, ingen build-step)
  i `treningslogg-live/`. Cloudflare Pages deployer fra `main`.
- **Skriptlasting**: `laster.js` henter appens egne skript med
  `cache: 'no-cache'`, så brukere aldri får en blanding av gamle og nye filer
  etter deploy. Nye skript i HTML: `type="text/babel"` (JSX) eller
  `type="text/x-fersk"` (vanlig JS) — ikke en vanlig `<script src>`.
  Endres `laster.js`, bump `?v=` i alle tre HTML-filene.
- **Trener-app**: `index.html` (mobil-PWA) + `desktop.html` — React,
  Daylight-tema (lyst, lavendel, Plus Jakarta Sans). Tokens i
  `app/shared.js` (`M`-objektet).
- **Farger i dashboardet**: lyse farger (`--green`, `--coral`, `--blue`,
  `--accent`) er for fyll — søyler, prikker, flater. Tekst bruker
  `--green-ink` / `--coral-ink` / `--blue-ink` / `--accent-ink` og
  `--muted` (alle ≥ 4,5 i kontrast). Minste skrift 11 px. Tallkort (`KPI`)
  er nøytrale; `status="handling"` (oransje) eller `status="bra"` (grønn)
  bare når fargen betyr noe.
- **Fotball-app**: `fotball/` — vanilla JS, egen visuell identitet
  (kremfarget, Spectral/Bricolage). Egen API-rute `/fotball/api`.
- **Backend**: Google Sheets + Apps Script Web App (`apps-script/Code.gs`),
  proxy via Cloudflare Pages Functions (`functions/api.js` og
  `functions/fotball/api.js`).
- **Tilgang**: Cloudflare Zero Trust Access — trener-applikasjon for
  løft.app, egen applikasjon med egen e-postliste for `/fotball*`.

## Arbeidsregler

- Produksjon deployer fra `main`; arbeid skjer på feature-branch og
  brukeren merger PR selv. Minn brukeren på merge når endringer skal testes live.
- Opprett PR mot `main` selv når arbeidet er pushet — det trenger du ikke
  spørre om. Merging gjør brukeren.
- **Repoet er offentlig.** Nøkkelen mot Apps Script står ALDRI i koden:
  den ligger i Script Properties (`SHARED_TOKEN`) og i Cloudflare Pages
  (`APPS_SCRIPT_TOKEN`, type Secret). Proxyen (`functions/_lib/proxy.js`)
  legger den på — frontend sender ingen nøkkel. Bytt med `_lagNyNokkel()`.
- Tilgang håndheves i proxyen, ikke i frontend: `/fotball/api` slipper bare
  `bm*`, `/api` avviser økonomi og krever styre-e-post for handlingene i
  `STYRE_HANDLINGER` (`functions/api.js`). Nye handlinger som skriver
  felles data eller er styre-only skal inn der. Barn maskeres i Code.gs
  (`dashMaskMember_`) før data sendes.
- Lint: `eslint treningslogg-live/ functions/` (flat-config i repo-rot,
  ingen npm install nødvendig). 0 errors før commit.
- Grupper i datamodellen: `junior / gi / nogi / åpen matte / taktisk / damer`
  (`taktisk` = Taktisk grappling, `damer` = BJJ damer). Gruppe utledes seks
  steder — hold dem i synk: `app/shared.js` (M_GROUP), `app/data.js`,
  `app/desktop.jsx` (_mapClassToGroup), `apps-script/Code.gs`
  (dashNormGroup_), `dashboard/attendance-import.jsx` (_attGroup),
  `dashboard/calendar-app.jsx` + `daylight-app.jsx` (etiketter/farger).
  Nivå (`basics/erfaren/mix/junior`) er tags, ikke grupper.
- Hovedemner (tags): posisjon `guard / mount / sidekontroll / back / c2c / c2b /
  staende / turtle / beinlas`, handling `passing / escapes / submissions /
  takedowns / sweeps / pins / guard-retention / overganger / sparring`. Listene
  står i `app/data.js`, `apps-script/Code.gs` (DASH_KJERNETAGS),
  `dashboard/calendar-app.jsx` (CAL_TAGCATS), `daylight-app.jsx` (CORE_POS/ACT)
  og `innhold-grafer.jsx` (IG_POS/ACT) — hold dem i synk.
- Teknikk-tags (kimura, lassoguard …) hører IKKE fast til et hovedemne. Koblingen
  leses av dataene: hva som står sammen på samme økt (`TemaKoblinger` i
  `innhold-grafer.jsx`, `teknikker[].med` i `dashMemberInnhold`).
- Skrivemåter som betyr det samme slås sammen av `DASH_TAG_SAMME` i Code.gs
  (fasit: rydder ved lesing og lagring). Speilet i `app/shared.js` (TAG_SAMME)
  og `calendar-app.jsx` (CAL_TAG_SAMME) for forslag mens man skriver.
