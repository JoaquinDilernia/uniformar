# Reporte de Google Ads y visor de anuncios — diseño

Fecha: 2026-12-01

## Para qué

El equipo de marketing ya tiene en Pauta → Meta una pestaña **Reportes** (período, números contra el período
anterior, rankings, desgloses, orgánico, acciones con antes/después y "Lectura del agente"). En Google no hay
nada equivalente: solo un Resumen fijo de 7 días. Se quiere:

1. **Reportes en Google**, con la misma lógica que el de Meta.
2. **Ver de qué anuncio se habla**: hoy el reporte de Meta muestra una miniatura chica y, en los videos,
   solo la portada. Se quiere poder abrir cada anuncio **más grande** y **reproducir los videos de Meta**
   dentro del panel.

Éxito: al leer un reporte (de Meta o Google) uno reconoce el anuncio sin salir del panel.

## Objetivos / no objetivos

- Objetivo: pestaña Reportes en Google; visor (lightbox) para anuncios de Meta (foto en alta y video
  reproducible), imágenes de campaña de Google y posts orgánicos de Instagram del reporte.
- No objetivo: videos en Google (las campañas son de Búsqueda; no hay YouTube/PMax). No se crean campañas.
- No objetivo: el agente de Google no ejecuta nada desde el reporte; solo lee.
- Anti-objetivo: que el reporte de Google se coma la cuota diaria de la API (2.880 operaciones) o que el de
  Meta se vuelva lento por traer videos de todos los anuncios.

## Restricciones

- Números: todos salen de la API y se calculan en el backend; el agente solo los interpreta (misma regla
  que `reportAnalysis.js`).
- Cuota de Google: el reporte se cachea por período en memoria (10 min, como el de Meta), con botón
  "Actualizar" que fuerza.
- Español rioplatense en UI y comentarios, mismo estilo de código del repo (ESM, Express, React + CSS modules,
  tests con vitest en `backend/test` y `*.test.jsx`).
- Los cambios sin commitear de `frontend/src/pages/ads/Reports.jsx` (selector "Elegir mes", validación de
  fechas) se conservan y se reutilizan.

## Enfoques considerados

Visor de Meta:
1. **Visor con reproducción (elegido).** Al tocar la miniatura se abre un lightbox: imagen en alta o video
   reproduciéndose. El archivo del video se le pide a Meta solo para los anuncios que aparecen en el reporte.
   Si Meta no da el archivo, se muestra la portada grande y un link "Ver en Meta".
2. Solo imagen grande + link a la vista previa de Meta. Más simple, pero el video no se ve en el panel.

Reporte de Google: se copia la estructura del de Meta (única opción razonable); ampliar el Resumen mezclaría
la foto en vivo con el análisis por período.

## Diseño

### Backend — reporte de Google

Nuevo `backend/src/gads/report.js` con `buildGoogleReport(gads, { since, until }, { decisions, now })`,
reutilizando `num/pesos/lit/summarize` de `snapshot.js` y `addDays/daysBetween/artDate` de `ads/metrics.js`.
Período anterior de la misma duración, como Meta. Consultas GAQL (≈8, todas con `segments.date BETWEEN`):

- campaña por día en el rango ampliado (desde 7 días antes de la primera acción, hasta hoy) → totales del
  período, del anterior, serie diaria y antes/después de las acciones;
- campañas (nombre, estado, canal) con métricas del período;
- grupos de anuncios con métricas del período;
- palabras clave con métricas del período;
- términos de búsqueda del período (top por gasto, LIMIT 300);
- anuncios (`ad_group_ad`) con métricas: títulos del RSA, URL final;
- imágenes de campaña: `campaign_asset` con `field_type = AD_IMAGE`, `asset.image_asset.full_size.url`,
  `asset.name` y métricas del período (impresiones, clics, costo, conversiones). Si esta consulta falla, la
  sección queda con `{ error }` y el resto del reporte sale igual;
- (las acciones salen de la base, no de Google).

Salida (forma paralela a la de Meta; métrica principal = `leads` = consultas, `costPerLead`):

```
{ generatedAt, range, previousRange,
  totals: { current, previous },            // summarize(): spend, clicks, impressions, leads, ctr, cpc, costPerLead
  daily: [{ date, spend, leads }],
  campaigns: [...], adGroups: { best, worst, all },
  keywords: { best, worst }, searchTerms: { wasted: [...] },   // términos con gasto y 0 consultas
  ads: [{ id, adGroup, headlines, finalUrl, ...métricas }],
  images: [{ id, name, url, campaign, ...métricas }] | { error },
  actions: [...] }                           // misma lógica que decisionImpact de Meta, sobre leads
```

`rank` y `decisionImpact` de `ads/report.js` hoy están atados a `conversations`/`costPerConversation`: se
generalizan con un parámetro de métrica (o se envuelven) para usarlos con `leads`/`costPerLead` sin
duplicar lógica. Para el antes/después en Google se mide **la campaña** sobre la que actuó la decisión.
La mayoría de las herramientas solo traen un grupo (`add_keywords`/`propose_search_ad` → `ad_group_id`,
`add_negative_keywords` → `target_id` + nivel, `set_status` con `level: ad_group`): ese grupo se traduce a su
campaña con la consulta de estructura de grupos (que ya trae `campaign.id`), sin consultas diarias extra
por grupo. Si no se puede resolver una campaña con datos, se mide toda la cuenta. *(Decisión de diseño:
cuidar la cuota de Google.)*

Rutas en `routes/gads.js` (permiso `ads` view/edit, `needGoogle`):
- `GET /gads/report?since&until[&refresh=1]` → `{ report, analysis, canAnalyze }`;
- `POST /gads/report/analysis` → lectura del agente, guardada.

Lectura del agente: `createReportAnalyst` se parametriza con el prompt (o se crea uno para Google en
`gads/reportAnalysis.js`) con las mismas reglas y secciones adaptadas: Cómo nos fue / Dónde destacamos
(campañas, grupos, palabras, imágenes) / Dónde flojeamos (incluye términos que gastan sin consultas) /
Qué mejoró el agente / Qué probaría. Sin sección Orgánico.

Base: migración `015_report_analyses_platform.sql` agrega `platform text NOT NULL DEFAULT 'meta'
CHECK (platform IN ('meta','google'))` a `ad_report_analyses` (+ índice); `repo.addReportAnalysis` y
`latestReportAnalysis` filtran por la plataforma del repo (como el resto de `createAdsRepo`).

### Backend — medios de Meta para el visor

- `FIELDS.ad` (compartido con la foto y el agente de Meta) **no se toca**. En `buildReport`, después de
  rankear, se piden aparte solo los anuncios de `ads.best`/`ads.worst` (≤6), con un nuevo `meta.getAdMedia(ids)`:
  `preview_shareable_link,creative{image_url,thumbnail_url,video_id,object_type,effective_instagram_media_id}`
  (con `thumbnail_width/height` grandes). Para los que tienen `video_id` se pide `GET /{video_id}?fields=source,picture`.
  Cada pedido en `try/catch`: si falla, el anuncio queda con la miniatura actual y sin `videoUrl`.
- Cada anuncio del ranking lleva `media: { kind: 'image'|'video', imageUrl, videoUrl|null, previewUrl|null }`.
  `previewUrl` = `preview_shareable_link` del anuncio **solo si Meta lo devuelve**; no se arman links a mano
  (ni a Ads Manager). Sin link, el visor no muestra el botón.
- Orgánico: los Reels del reporte **también se reproducen**. `getIgMedia` ya pide `media_url` (en un Reel es
  el video); se agrega al post como `mediaUrl` y `media_type` para que el visor sepa si es video. Si falla,
  portada grande + link a Instagram (el `permalink` que ya existe). *(Decisión de diseño: no cuesta consultas extra.)*
- Las URL de video de Meta vencen: viven dentro del cache del reporte (10 min) y alcanza; si una vence, el
  video falla y el visor cae a la portada + link.
- `forModel` en `reportAnalysis.js` también descarta `media`.

### Frontend

- Componente nuevo `frontend/src/components/ui/MediaViewer.jsx` (lightbox accesible: diálogo modal, cierra con
  Esc/clic afuera, foco atrapado): muestra `<img>` grande o `<video controls autoplay muted playsInline>`; si el
  video da error, muestra la imagen + link "Ver en Meta". Botón de miniatura con ícono de play encima cuando
  es video.
- `Reports.jsx` (Meta): `AdRow` abre el visor; los posts de "Lo que más conectó" en Orgánico también (con
  link a Instagram).
- Se extrae a un módulo compartido lo genérico de `Reports.jsx`: selector de período (incluye "Elegir mes" y
  fechas), `Delta`, gráfico diario (parametrizable por métrica: conversaciones/consultas), `ShareRow`, `Window`,
  bloque "Lectura del agente" (parametrizado por hooks).
- Nuevo `GoogleReports.jsx` + pestaña **Reportes** en `GoogleAds.jsx` (entre Consultas e Imágenes). Secciones:
  KPIs (consultas, costo por consulta, gasto, clics, CPC, CTR, impresiones), Día a día, Lectura del agente,
  Campañas, Grupos (mejores/peores), Palabras clave (mejores/peores), Términos que gastan sin consultas,
  Imágenes (grilla de miniaturas con números, abren el visor), Anuncios (títulos + URL), Qué se hizo y cómo
  resultó.
- Hooks nuevos en `gapi.js`: `useGoogleReport`, `useRefreshGoogleReport`, `useAnalyzeGoogleReport`, con claves
  persistentes propias (`gads-report-period`, etc.).

### Tests

- Backend: `gads.report.test.js` con un `gads.search` falso (totales, período anterior, ranking, términos
  desperdiciados, imágenes con error que no tiran el reporte, antes/después); rutas del reporte y del análisis
  (incluye que la lectura de Google no pisa la de Meta); `ads.report.test.js` extendido con medios (video con
  `source`, video sin permiso → sin `videoUrl`).
- Frontend: `MediaViewer` (abre, cierra con Esc, cae a imagen si el video falla), `GoogleReports.test.jsx`
  (render con datos, error de imágenes), y que `Reports.test.jsx` sigue pasando.

## Queda a criterio de quien construye

- Nombres exactos de archivos/componentes compartidos y cómo se generalizan `rank`/`decisionImpact`.
- Umbrales del ranking de Google (mismo criterio que Meta: "peores" = gastaron al menos un costo por consulta
  promedio).
- Cuántos títulos mostrar por anuncio y el layout fino de la grilla de imágenes.
