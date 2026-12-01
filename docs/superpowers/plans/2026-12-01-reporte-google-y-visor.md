# Reporte de Google Ads y visor de anuncios — plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pestaña Reportes en Google (como la de Meta) y visor para ver grandes/reproducir anuncios de Meta, Reels orgánicos e imágenes de Google.

**Architecture:** Backend arma el reporte de Google con GAQL en `gads/report.js` (reusa `rank`/`decisionImpact` generalizados de `ads/report.js`), rutas en `routes/gads.js`, lectura del agente con prompt propio. Meta agrega medios solo a los anuncios rankeados. Front: piezas genéricas de `Reports.jsx` pasan a `ReportParts.jsx`, nuevo `GoogleReports.jsx`, `MediaViewer` en `components/ui`.

**Tech Stack:** Node ESM + Express + pg, vitest + supertest; React + react-query + CSS modules, vitest + testing-library.

**Spec:** `docs/superpowers/specs/2026-12-01-reporte-google-y-visor-design.md`

## Global Constraints

- Todas las cifras salen de la API y se calculan en el backend; el agente solo interpreta.
- Reporte de Google cacheado por período 10 min en memoria; `refresh=1` fuerza.
- Métrica principal Google: `leads` (consultas) y `costPerLead`; Meta sigue con `conversations`/`costPerConversation`.
- `FIELDS.ad` de `services/meta.js` no cambia.
- Textos en español rioplatense; se conservan los cambios sin commitear de `Reports.jsx` ("Elegir mes").
- Rama de trabajo `feat/reporte-google-visor` desde el main local (sin carpetas nuevas ni worktrees).

## Review Focus

- Sección de imágenes de Google que falla en GAQL → el reporte sale igual con `images: { error }` (test en Task 2).
- Video de Meta sin permiso / `getAdMedia` que falla → el anuncio queda con la miniatura y sin `videoUrl`, el reporte no falla (test en Task 4).
- Video que no carga en el navegador → el visor cae a la imagen y al link si existe (test en Task 5).
- Lectura del agente de Google no pisa ni aparece en Meta (test en Task 3).
- Decisión de Google sobre un grupo → se mide la campaña de ese grupo (test en Task 2).

---

### Task 1: Generalizar rank/decisionImpact y lecturas por plataforma

**Files:**
- Modify: `backend/src/ads/report.js` (`rank`, `windowTotals`, `fillDays`, `decisionImpact`)
- Create: `backend/src/db/migrations/015_report_analyses_platform.sql`
- Modify: `backend/src/repo/ads.js:191-199`
- Test: `backend/test/ads.report.test.js`

**Interfaces:**
- Produces: `rank(items, avgCost, n = 3, metric = { count: 'conversations', cost: 'costPerConversation' })`;
  `decisionImpact(decisions, { accountDays, adsetSeries, adsetNames, today, resolveScope?, scopeLabel? , count?})` donde las
  series diarias son `{ date, spend, [count] }` y `count` (default `'conversations'`) es la clave de la métrica; ventanas
  devuelven `{ days, spend, [count], costPer }` → para Meta conserva las claves actuales (`conversations`, `costPerConversation`), para Google `leads`/`costPerLead`.
  `fillDays(since, until, rows, summarize = summarizeRow, count = 'conversations')`.
  Repo: `addReportAnalysis` y `latestReportAnalysis` escriben/filtran `platform = P`.

- [ ] Test: los tests existentes de `rank`/`decisionImpact` siguen pasando; nuevo `rank` con `metric: { count: 'leads', cost: 'costPerLead' }` ordena igual.
- [ ] Migración: `ALTER TABLE ad_report_analyses ADD COLUMN platform text NOT NULL DEFAULT 'meta' CHECK (platform IN ('meta','google'))` + índice `(platform, since, until, created_at DESC)`.
- [ ] Implementar y correr `npx vitest run test/ads.report.test.js` → PASS. Commit.

### Task 2: `buildGoogleReport`

**Files:**
- Create: `backend/src/gads/report.js`
- Test: `backend/test/gads.report.test.js`

**Interfaces:**
- Consumes: `rank`, `decisionImpact`, `fillDays` (Task 1); `num`, `pesos`, `lit`, `summarize` de `gads/snapshot.js`.
- Produces: `buildGoogleReport(gads, { since, until }, { decisions = [], now = new Date() }) → Promise<Report>`:
  `{ generatedAt, range:{since,until,days}, previousRange, totals:{current,previous}, daily:[{date,spend,leads}],
  campaigns:[{id,name,status,channel,...summarize}], adGroups:{best,worst,all:[{id,name,campaign,campaignId,...}]},
  keywords:{best,worst}  (items {id,text,matchType,adGroup,...}), searchTerms:{wasted:[{term,adGroup,...}]} (spend>0, leads 0, top 15),
  ads:[{id,adGroup,headlines,finalUrl,status,...summarize}] (orden por gasto), images:[{id,name,url,campaign,...summarize}] | {error},
  actions:[...] }`. 7 consultas GAQL en paralelo; la de imágenes con `.catch → {error}`.
  Decisiones ejecutadas en el período (≤20); scope: `input.campaign_id` o `object_id` (level campaign) o `result.campaign_id`
  directo; `ad_group_id` / `object_id` (level ad_group) / `target_id` (level ad_group) → campaña del grupo vía la consulta de grupos.
  Etiqueta `Campaña <nombre>`, si no `Toda la cuenta`.

- [ ] Tests (gads falso que responde por subcadena de la query):
  - `totales y período anterior`: `totals.current.spend`/`leads` y `previous` según filas diarias fuera/dentro del rango.
  - `términos que gastan sin consultas`: solo los de `leads === 0 && spend > 0`.
  - `imágenes: si Google falla, el reporte sale igual` → `images.error` definido y `totals` presente.
  - `una decisión sobre un grupo se mide en su campaña` → `actions[0].scope === 'Campaña UNIFORMAR | SEARCH'`.
- [ ] Correr → FAIL; implementar; correr → PASS. Commit.

### Task 3: Rutas y lectura del agente de Google

**Files:**
- Modify: `backend/src/ads/reportAnalysis.js` (`createReportAnalyst({ anthropic, model, system = SYSTEM })`, `forModel` también saca `media`, `url`, `imageUrl`, `videoUrl`, `previewUrl`, `mediaUrl`)
- Create: `backend/src/gads/reportAnalysis.js` (`GOOGLE_REPORT_SYSTEM` con secciones Cómo nos fue / Dónde destacamos / Dónde flojeamos / Qué mejoró el agente / Qué probaría; consultas = conversiones primarias)
- Modify: `backend/src/routes/gads.js` (`GET /gads/report`, `POST /gads/report/analysis`; misma validación de rango que Meta → mover `parseRange` a `backend/src/lib/reportRange.js` y usarlo desde ambos routers), `backend/src/buildApp.js` (pasa `analyzeReport` de Google)
- Test: `backend/test/gads.report.test.js`

- [ ] Tests: `GET /api/gads/report` devuelve `{ report, analysis: null, canAnalyze: true }`; `POST /api/gads/report/analysis` guarda; luego `GET /api/ads/report/...` con mismo rango no ve esa lectura (`latestReportAnalysis` de Meta → null).
- [ ] Implementar; correr `npx vitest run test/gads.report.test.js test/ads.report.test.js` → PASS. Commit.

### Task 4: Medios de Meta para el visor

**Files:**
- Modify: `backend/src/services/meta.js` (nuevo `getAdMedia(ids)`, `getVideoSource(videoId)`; `getIgMedia` agrega `mediaUrl` (solo si `media_type === 'VIDEO'`) )
- Modify: `backend/src/ads/report.js` (`attachMedia(meta, ads)` sobre `best`+`worst`; `organicSummary` pasa `mediaUrl` en `top`)
- Test: `backend/test/ads.report.test.js`

**Interfaces:**
- `meta.getAdMedia(ids: string[]) → [{ id, preview_shareable_link?, creative:{ image_url?, thumbnail_url?, video_id? } }]` (pedido `?ids=...&fields=preview_shareable_link,creative{image_url,thumbnail_url,video_id}` con `thumbnail_width=1080&thumbnail_height=1080`).
- `meta.getVideoSource(id) → { source?, picture? }`.
- Cada item de `ads.best/worst` gana `media: { kind: 'image'|'video', imageUrl, videoUrl: string|null, previewUrl: string|null }`.
- `organic.top[i].mediaUrl: string|null`.

- [ ] Tests: anuncio con `video_id` y `source` → `media.kind 'video'` y `videoUrl`; `getVideoSource` que tira → `videoUrl null`, reporte OK; `getAdMedia` que tira → `media` armado desde la miniatura vieja; `meta` sin `getAdMedia` (fakes viejos) → no rompe.
- [ ] Implementar; correr → PASS. Commit.

### Task 5: MediaViewer

**Files:**
- Create: `frontend/src/components/ui/MediaViewer.jsx`, `MediaViewer.module.css`, `MediaViewer.test.jsx`

**Interfaces:**
- `<MediaThumb media={{ kind, imageUrl, videoUrl, previewUrl }} label="..." className />`: botón con miniatura (ícono Play si `kind === 'video'`), abre el visor. Si no hay `imageUrl` ni `videoUrl`, renderiza el placeholder sin botón.
- `<MediaViewer media label onClose />`: `<dialog>`-like modal (role="dialog", aria-modal, Esc y clic en el fondo cierran, foco en el botón Cerrar); `video` con `controls autoPlay muted playsInline poster={imageUrl}`; `onError` del video → muestra `<img>`; link "Ver en Meta"/texto configurable vía `media.linkLabel` cuando hay `previewUrl`.

- [ ] Tests: click en miniatura abre el diálogo con `<video>`; Esc cierra; `fireEvent.error(video)` → aparece la imagen; sin `previewUrl` no hay link.
- [ ] Implementar; `npx vitest run src/components/ui/MediaViewer.test.jsx` → PASS. Commit.

### Task 6: Partes compartidas + visor en el reporte de Meta

**Files:**
- Create: `frontend/src/pages/ads/ReportParts.jsx` (exporta `artToday`, `periodRange`, `monthRange`, `monthOptions`, `PeriodPicker`, `Delta`, `DailyChart({ days, countKey, countLabel })`, `ShareRow({ label, sub, item, max, countKey, costKey, unit })`, `Window`, `AgentReading({ range, analysis, canAnalyze, analyze })`, `shortDate`, `num`)
- Modify: `frontend/src/pages/ads/Reports.jsx` (usa las partes; `AdRow` y posts orgánicos usan `MediaThumb`; re-exporta `periodRange` para el test existente)
- Test: `frontend/src/pages/ads/Reports.test.jsx` (agrega: anuncio con `media.kind 'video'` → botón "Ver anuncio Barato" abre diálogo)

- [ ] Correr tests de `src/pages/ads` → PASS. Commit.

### Task 7: GoogleReports + pestaña

**Files:**
- Modify: `frontend/src/pages/ads/gapi.js` (`useGoogleReport`, `useRefreshGoogleReport`, `useAnalyzeGoogleReport`, query key `['gads','report',since,until]`)
- Create: `frontend/src/pages/ads/GoogleReports.jsx`, `GoogleReports.test.jsx`
- Modify: `frontend/src/pages/ads/GoogleAds.jsx` (pestaña `{ value: 'reports', label: 'Reportes' }` entre Consultas e Imágenes)

Secciones: KPIs (Consultas, Costo por consulta [lowerIsBetter], Gasto [neutral], Clics, CPC [lowerIsBetter], CTR, Impresiones [neutral]), Día a día (`countKey 'leads'`, "Consultas"), Lectura del agente, Campañas (ShareRow), Grupos (mejores/peores), Palabras clave (mejores/peores con tipo de concordancia), Términos que gastan sin consultas, Imágenes (grilla `MediaThumb` + números; `images.error` → aviso), Anuncios (primeros 3 títulos + URL + números), Qué se hizo y cómo resultó (`Window` con leads).

- [ ] Tests: render con datos muestra "Consultas", nombre de campaña, término desperdiciado y miniatura de imagen; `images: { error }` muestra "Google no dio las imágenes".
- [ ] Correr `npx vitest run src/pages/ads` → PASS; `npm run build` en frontend → OK. Commit.
