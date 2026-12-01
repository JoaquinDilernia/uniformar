import { Bot, ThumbsDown, ThumbsUp, User } from 'lucide-react';
import { MediaThumb } from '../../components/ui/MediaViewer.jsx';
import { useAnalyzeGoogleReport, useGoogleReport, useRefreshGoogleReport } from './gapi.js';
import { ars } from './format.js';
import { Analysis, DailyChart, GOOGLE_METRIC, Kpis, ReportFrame, ShareRow, Window, num, shortDate, usePeriod } from './ReportParts.jsx';
import s from './ads.module.css';

// Reporte de Google Ads: mismo esquema que el de Meta, con consultas (leads) como resultado
const pct = (v) => (v == null ? '—' : `${v.toLocaleString('es-AR')}%`);
const KPIS = [
  { key: 'leads', label: 'Consultas', fmt: num },
  { key: 'costPerLead', label: 'Costo por consulta', fmt: ars, lowerIsBetter: true },
  { key: 'spend', label: 'Gasto', fmt: ars, neutral: true },
  { key: 'clicks', label: 'Clics', fmt: num },
  { key: 'cpc', label: 'Costo por clic', fmt: ars, lowerIsBetter: true },
  { key: 'ctr', label: 'CTR', fmt: pct },
  { key: 'impressions', label: 'Impresiones', fmt: num, neutral: true },
];
const MATCH = { EXACT: 'exacta', PHRASE: 'frase', BROAD: 'amplia' };

export function GoogleReports({ canEdit }) {
  const p = usePeriod('gads-report');
  const report = useGoogleReport(p.valid ? p.range : {});
  const refresh = useRefreshGoogleReport();
  const analyze = useAnalyzeGoogleReport();
  return (
    <ReportFrame p={p} query={report} refresh={refresh} source="Google Ads">
      {(data) => (
        <>
          <Kpis totals={data.totals} kpis={KPIS} />
          <DailyChart days={data.daily} countKey="leads" countLabel="Consultas" unit="consultas" />
          <Analysis range={p.range} analysis={report.data.analysis} canAnalyze={canEdit && report.data.canAnalyze} analyze={analyze} />
          <Campaigns campaigns={data.campaigns} />
          <BestWorst title="Grupos de anuncios" items={data.adGroups} render={(g) => ({ label: g.name, sub: g.campaign })} empty="grupo" />
          <BestWorst title="Palabras clave" items={data.keywords} render={(k) => ({ label: k.text, sub: `${MATCH[k.matchType] ?? k.matchType} · ${k.adGroup}` })} empty="palabra" />
          <Wasted terms={data.searchTerms.wasted} />
          <Images images={data.images} />
          <Ads ads={data.ads} />
          <Actions actions={data.actions} />
        </>
      )}
    </ReportFrame>
  );
}

function Figures({ item }) {
  return (
    <div className={s.figures}>
      <strong>{item.leads > 0 ? ars(item.costPerLead) : 'Sin consultas'}</strong>
      <small>{num(item.leads)} consultas · {ars(item.spend)}</small>
    </div>
  );
}

function Campaigns({ campaigns }) {
  if (!campaigns.length) return <section className={s.card}><h2>Campañas</h2><p className="muted">Sin gasto en este período.</p></section>;
  const max = Math.max(1, ...campaigns.map((c) => c.leads));
  return (
    <section className={s.card}>
      <h2>Campañas</h2>
      {campaigns.map((c) => <ShareRow key={c.id} label={c.name} sub={`${num(c.clicks)} clics · CPC ${ars(c.cpc)}`} item={c} max={max} metric={GOOGLE_METRIC} />)}
    </section>
  );
}

function BestWorst({ title, items, render, empty }) {
  if (!items.best.length && !items.worst.length) return null;
  const row = (x) => {
    const { label, sub } = render(x);
    return (
      <div key={x.id} className={`${s.row} ${s.rankRow}`}>
        <div className={s.grow}><span>{label}</span><small>{sub}</small></div>
        <Figures item={x} />
      </div>
    );
  };
  return (
    <section className={s.card}>
      <h2>{title}</h2>
      <div className={s.twoCols}>
        <div className={s.stackS}>
          <h3 className={s.sub}><ThumbsUp size={16} aria-hidden /> Donde mejor nos va</h3>
          {items.best.length === 0 && <p className="muted">Ningún {empty} trajo consultas por debajo del promedio todavía.</p>}
          {items.best.map(row)}
        </div>
        <div className={s.stackS}>
          <h3 className={s.sub}><ThumbsDown size={16} aria-hidden /> Los que menos rinden</h3>
          {items.worst.length === 0 && <p className="muted">Ninguno gastó de más sin resultados.</p>}
          {items.worst.map(row)}
        </div>
      </div>
    </section>
  );
}

function Wasted({ terms }) {
  return (
    <section className={s.card}>
      <h2>Búsquedas que gastan sin consultas</h2>
      {terms.length === 0 && <p className="muted">Ninguna búsqueda gastó sin traer consultas en este período.</p>}
      {terms.map((t) => (
        <div key={`${t.adGroup}|${t.term}`} className={`${s.row} ${s.rankRow}`}>
          <div className={s.grow}><span>{t.term}</span><small>{t.adGroup}</small></div>
          <div className={s.figures}><strong>{ars(t.spend)}</strong><small>{num(t.clicks)} clics</small></div>
        </div>
      ))}
      {terms.length > 0 && <small className={s.rangeNote}>Son candidatas a palabras negativas: el agente las puede proponer en Recomendaciones.</small>}
    </section>
  );
}

function Images({ images }) {
  if (images?.error) return <section className={s.card}><h2>Imágenes</h2><p className="muted">Google no dio las imágenes: {images.error}</p></section>;
  if (!images.length) return null;
  return (
    <section className={s.card}>
      <h2>Imágenes</h2>
      {images.map((i) => (
        <div key={`${i.campaign}|${i.id}`} className={`${s.row} ${s.rankRow}`}>
          <MediaThumb media={{ kind: 'image', imageUrl: i.url, videoUrl: null, previewUrl: null }} label={i.name || 'Imagen'} />
          <div className={s.grow}><span>{i.name || 'Imagen'}</span><small>{i.campaign} · {num(i.impressions)} impresiones</small></div>
          <Figures item={i} />
        </div>
      ))}
    </section>
  );
}

function Ads({ ads }) {
  if (!ads.length) return null;
  return (
    <section className={s.card}>
      <h2>Anuncios</h2>
      {ads.map((a) => (
        <div key={a.id} className={`${s.row} ${s.rankRow}`}>
          <div className={s.grow}>
            <span>{a.headlines.slice(0, 3).join(' · ') || 'Anuncio'}</span>
            <small>{a.adGroup}{a.finalUrl ? ` · ${a.finalUrl}` : ''}</small>
          </div>
          <Figures item={a} />
        </div>
      ))}
    </section>
  );
}

function Actions({ actions }) {
  return (
    <section className={s.card}>
      <h2>Qué se hizo y cómo resultó</h2>
      {actions.length === 0 && <p className="muted">No hubo acciones ejecutadas en este período.</p>}
      {actions.map((a) => (
        <article key={a.id} className={s.reco}>
          <div className={s.recoHead}>
            <span className={s.kind}>{a.byAgent ? <><Bot size={12} aria-hidden /> Agente</> : <><User size={12} aria-hidden /> {a.decidedBy ?? 'Manual'}</>}</span>
            <small>{shortDate(a.date)} · {a.scope}</small>
          </div>
          <h3>{a.title}</h3>
          <div className={s.windows}><Window label="Antes" w={a.before} metric={GOOGLE_METRIC} /><Window label="Después" w={a.after} metric={GOOGLE_METRIC} /></div>
          {a.outcome && <p className="muted">Lo que anotó el agente: {a.outcome}</p>}
        </article>
      ))}
    </section>
  );
}
