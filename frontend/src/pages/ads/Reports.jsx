import { Bot, ThumbsDown, ThumbsUp, User } from 'lucide-react';
import { usePersistentState } from '../../hooks/usePersistentState.js';
import { Segmented } from '../../components/ui/Segmented.jsx';
import { MediaThumb } from '../../components/ui/MediaViewer.jsx';
import { useAnalyzeReport, useRefreshReport, useReport } from './api.js';
import { ars } from './format.js';
import { Analysis, DailyChart, Delta, Kpis, ReportFrame, ShareRow, Window, num, shortDate, usePeriod } from './ReportParts.jsx';
import s from './ads.module.css';

export { periodRange, monthRange, monthOptions } from './ReportParts.jsx';

const BREAKDOWNS = [
  { value: 'placement', label: 'Ubicación' }, { value: 'age', label: 'Edad' }, { value: 'gender', label: 'Género' },
  { value: 'region', label: 'Zona' }, { value: 'hour', label: 'Hora' },
];

// Reporte de Meta: números del período, ranking, desgloses, orgánico y acciones
export function Reports({ canEdit }) {
  const p = usePeriod('ads-report');
  const report = useReport(p.valid ? p.range : {});
  const refresh = useRefreshReport();
  const analyze = useAnalyzeReport();
  return (
    <ReportFrame p={p} query={report} refresh={refresh} source="Meta">
      {(data) => (
        <>
          <Kpis totals={data.totals} kpis={KPIS} />
          <DailyChart days={data.daily} />
          <Analysis range={p.range} analysis={report.data.analysis} canAnalyze={canEdit && report.data.canAnalyze} analyze={analyze} />
          <Ranking ads={data.ads} />
          <Adsets adsets={data.adsets.all} />
          <Breakdowns breakdowns={data.breakdowns} />
          <Organic organic={data.organic} />
          <Actions actions={data.actions} />
        </>
      )}
    </ReportFrame>
  );
}

const KPIS = [
  { key: 'conversations', label: 'Conversaciones', fmt: num },
  { key: 'costPerConversation', label: 'Costo por conversación', fmt: ars, lowerIsBetter: true },
  { key: 'spend', label: 'Gasto', fmt: ars, neutral: true },
  { key: 'replied', label: 'Conversaciones respondidas', fmt: num },
  { key: 'reach', label: 'Alcance', fmt: num },
  { key: 'frequency', label: 'Frecuencia', fmt: (v) => (v == null ? '—' : v.toLocaleString('es-AR')), neutral: true },
  { key: 'ctr', label: 'CTR', fmt: (v) => (v == null ? '—' : `${v.toLocaleString('es-AR')}%`) },
  { key: 'cpm', label: 'Costo cada mil impresiones', fmt: ars, lowerIsBetter: true },
];

function AdRow({ ad }) {
  return (
    <div className={`${s.row} ${s.rankRow}`}>
      <MediaThumb media={ad.media ?? { kind: 'image', imageUrl: ad.thumbnail, videoUrl: null, previewUrl: null }} label={ad.name} />
      <div className={s.grow}>
        <span>{ad.name}</span>
        <small>{ad.adset}</small>
      </div>
      <div className={s.figures}>
        <strong>{ad.conversations > 0 ? ars(ad.costPerConversation) : 'Sin conv.'}</strong>
        <small>{ad.conversations} conv. · {ars(ad.spend)}</small>
      </div>
    </div>
  );
}

function Ranking({ ads }) {
  if (!ads.count) return null;
  return (
    <section className={s.card}>
      <h2>Anuncios</h2>
      <div className={s.twoCols}>
        <div className={s.stackS}>
          <h3 className={s.sub}><ThumbsUp size={16} aria-hidden /> Donde mejor nos va</h3>
          {ads.best.length === 0 && <p className="muted">Ningún anuncio trajo conversaciones por debajo del promedio todavía.</p>}
          {ads.best.map((a) => <AdRow key={a.id} ad={a} />)}
        </div>
        <div className={s.stackS}>
          <h3 className={s.sub}><ThumbsDown size={16} aria-hidden /> Los que menos rinden</h3>
          {ads.worst.length === 0 && <p className="muted">Ninguno gastó de más sin resultados.</p>}
          {ads.worst.map((a) => <AdRow key={a.id} ad={a} />)}
        </div>
      </div>
      <small className={s.rangeNote}>Ordenados por costo por conversación. Para estar en “menos rinden” un anuncio tiene que haber gastado al menos lo que cuesta una conversación promedio.</small>
    </section>
  );
}

function Adsets({ adsets }) {
  if (!adsets.length) return null;
  const maxConv = Math.max(1, ...adsets.map((a) => a.conversations));
  return (
    <section className={s.card}>
      <h2>Conjuntos</h2>
      {adsets.map((a) => <ShareRow key={a.id} label={a.name} sub={a.campaign} item={a} max={maxConv} />)}
    </section>
  );
}

function Breakdowns({ breakdowns }) {
  const [kind, setKind] = usePersistentState('ads-report-breakdown', 'placement');
  const rows = breakdowns[kind];
  const list = Array.isArray(rows) ? rows.filter((r) => r.spend > 0 || r.conversations > 0) : [];
  const maxConv = Math.max(1, ...list.map((r) => r.conversations));
  const best = list.filter((r) => r.conversations > 0).sort((a, b) => a.costPerConversation - b.costPerConversation)[0];
  return (
    <section className={s.card}>
      <h2>Dónde destacamos</h2>
      <Segmented label="Desglose" value={kind} onChange={setKind} options={BREAKDOWNS} />
      {rows?.error && <p className="muted">Meta no dio este desglose: {rows.error}</p>}
      {Array.isArray(rows) && list.length === 0 && <p className="muted">Sin datos en este período.</p>}
      {best && list.length > 1 && <p className={s.highlight}>Más barato: <strong>{best.label}</strong> a {ars(best.costPerConversation)} por conversación.</p>}
      {list.map((r) => <ShareRow key={r.label} label={r.label} item={r} max={maxConv} />)}
    </section>
  );
}

const TYPE_NAME = { reel: 'Reel', post: 'Post', carousel: 'Carrusel' };

function Organic({ organic }) {
  if (!organic) return null;
  if (organic.error) {
    return <section className={s.card}><h2>Orgánico de Instagram</h2><p className="muted">Instagram no respondió: {organic.error}</p></section>;
  }
  const { current, previous, byType, top } = organic;
  const stats = [
    { label: 'Publicaciones', cur: current.posts, prev: previous.posts },
    { label: 'Likes', cur: current.likes, prev: previous.likes },
    { label: 'Comentarios', cur: current.comments, prev: previous.comments },
    { label: 'Alcance promedio', cur: current.avgReach, prev: previous.avgReach },
  ];
  return (
    <section className={s.card}>
      <h2>Orgánico de Instagram</h2>
      {current.posts === 0 && <p className="muted">No se publicó nada en Instagram en este período.</p>}
      {current.posts > 0 && (
        <>
          <div className={s.tiles}>
            {stats.map((x) => (
              <div key={x.label} className={s.tile}><span>{x.label}</span><strong>{num(x.cur)}</strong><Delta cur={x.cur} prev={x.prev} /></div>
            ))}
          </div>
          {byType.length > 1 && (
            <div className={s.stackS}>
              <h3 className={s.sub}>Por formato</h3>
              {byType.map((t) => (
                <div key={t.type} className={`${s.row} ${s.rankRow}`}>
                  <div className={s.grow}><span>{t.label}</span><small>{t.posts} publicados</small></div>
                  <div className={s.figures}>
                    <strong>{num(t.avgEngagement)} interacciones c/u</strong>
                    <small>{t.avgReach != null ? `alcance prom. ${num(t.avgReach)}` : 'sin dato de alcance'}</small>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className={s.stackS}>
            <h3 className={s.sub}><ThumbsUp size={16} aria-hidden /> Lo que más conectó</h3>
            {top.map((p) => (
              <div key={p.id} className={`${s.row} ${s.rankRow}`}>
                <MediaThumb label={p.caption || TYPE_NAME[p.type] || 'Publicación'} media={{
                  kind: p.mediaUrl ? 'video' : 'image', imageUrl: p.thumbnail, videoUrl: p.mediaUrl ?? null, previewUrl: p.permalink || null, linkLabel: 'Ver en Instagram',
                }} />
                <a href={p.permalink} target="_blank" rel="noreferrer" className={`${s.grow} ${s.postLink}`}>
                  <span className={s.clamp}>{p.caption || '(sin texto)'}</span>
                  <small>{TYPE_NAME[p.type] ?? p.type} · {shortDate(p.date)}</small>
                </a>
                <div className={s.figures}>
                  <strong>{num(p.likes + p.comments)} interacciones</strong>
                  <small>{p.reach != null ? `${num(p.reach)} alcance · ${p.engagementRate}%` : `${p.likes} likes · ${p.comments} coment.`}</small>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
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
          <div className={s.windows}><Window label="Antes" w={a.before} /><Window label="Después" w={a.after} /></div>
          {a.outcome && <p className="muted">Lo que anotó el agente: {a.outcome}</p>}
        </article>
      ))}
    </section>
  );
}
