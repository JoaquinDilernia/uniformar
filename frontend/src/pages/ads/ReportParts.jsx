import { useState } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, RefreshCw, Sparkles } from 'lucide-react';
import { usePersistentState } from '../../hooks/usePersistentState.js';
import { Segmented } from '../../components/ui/Segmented.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { Field, Input, Select } from '../../components/ui/Field.jsx';
import { ars, when } from './format.js';
import { ReportText } from './ReportText.jsx';
import s from './ads.module.css';

// Piezas comunes de los reportes de pauta (Meta y Google)

// Fechas en hora argentina, igual que las cuentas publicitarias
export const artToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function periodRange(period, today = artToday()) {
  if (period === '30d') return { since: addDays(today, -29), until: today };
  if (period === 'month') return { since: `${today.slice(0, 8)}01`, until: today };
  if (period === 'prev_month') {
    const until = addDays(`${today.slice(0, 8)}01`, -1);
    return { since: `${until.slice(0, 8)}01`, until };
  }
  return { since: addDays(today, -6), until: today };
}

// Un mes puntual ('2026-10'): del 1 al último día, o hasta hoy si es el mes en curso
export function monthRange(month, today = artToday()) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { since: `${month}-01`, until: last < today ? last : today };
}

// Los últimos 12 meses, del más reciente al más viejo
export function monthOptions(today = artToday()) {
  const [y, m] = today.split('-').map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const value = d.toISOString().slice(0, 7);
    const label = d.toLocaleDateString('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return { value, label: label.charAt(0).toUpperCase() + label.slice(1) };
  });
}

const PERIODS = [
  { value: '7d', label: '7 días' }, { value: '30d', label: '30 días' }, { value: 'month', label: 'Este mes' },
  { value: 'prev_month', label: 'Mes anterior' }, { value: 'pick_month', label: 'Elegir mes' }, { value: 'custom', label: 'Elegir fechas' },
];

export const num = (n) => (n == null ? '—' : Number(n).toLocaleString('es-AR'));
export const shortDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', timeZone: 'UTC' });

// Período elegido (se recuerda por reporte con su prefijo: 'ads-report' Meta, 'gads-report' Google)
export function usePeriod(prefix) {
  const [period, setPeriod] = usePersistentState(`${prefix}-period`, '7d');
  const [custom, setCustom] = useState(() => periodRange('30d'));
  const [month, setMonth] = usePersistentState(`${prefix}-month`, periodRange('prev_month').since.slice(0, 7));
  const range = period === 'custom' ? custom : period === 'pick_month' ? monthRange(month) : periodRange(period);
  const ordered = Boolean(range.since && range.until && range.since <= range.until);
  const valid = ordered && range.until <= artToday();
  return { period, setPeriod, custom, setCustom, month, setMonth, range, ordered, valid };
}

// Marco del reporte: período, actualizar, avisos y carga; children(data) con el reporte listo
export function ReportFrame({ p, query, refresh, source, children }) {
  const data = query.data?.report;
  return (
    <div className={s.stack}>
      <section className={s.card}>
        <div className={s.cardHead}>
          <Segmented label="Período" value={p.period} onChange={p.setPeriod} options={PERIODS} />
          <Button variant="ghost" size="sm" icon={RefreshCw} loading={refresh.isPending} disabled={!p.valid} onClick={() => refresh.mutate(p.range)}>Actualizar</Button>
        </div>
        {p.period === 'pick_month' && (
          <div className={s.dates}>
            <Field label="Mes">
              <Select value={p.month} onChange={(e) => p.setMonth(e.target.value)}>
                {monthOptions().map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
          </div>
        )}
        {p.period === 'custom' && (
          <div className={s.dates}>
            <Field label="Desde"><Input type="date" value={p.custom.since} max={artToday()} onChange={(e) => p.setCustom({ ...p.custom, since: e.target.value })} /></Field>
            <Field label="Hasta"><Input type="date" value={p.custom.until} max={artToday()} onChange={(e) => p.setCustom({ ...p.custom, until: e.target.value })} /></Field>
          </div>
        )}
        {data && (
          <small className={s.rangeNote}>
            Del {shortDate(data.range.since)} al {shortDate(data.range.until)} ({data.range.days} días), comparado con
            {' '}{shortDate(data.previousRange.since)} – {shortDate(data.previousRange.until)}. Datos de {source} de las {when(data.generatedAt)}.
          </small>
        )}
      </section>

      {!p.valid && (
        <div className={s.alert}><AlertTriangle size={18} aria-hidden />
          {p.ordered ? ' Elegí un período que no termine en el futuro.' : ' La fecha "Desde" tiene que ser anterior o igual a "Hasta".'}
        </div>
      )}
      {query.isLoading && p.valid && <div className={s.center}><Spinner size={24} label="Armando el reporte" /></div>}
      {query.error && <div className={s.alert}><AlertTriangle size={18} aria-hidden /> {query.error.message}</div>}

      {data && children(data)}
    </div>
  );
}

// Variación contra el período anterior; en costos, bajar es bueno
export function Delta({ cur, prev, lowerIsBetter }) {
  if (cur == null || prev == null || prev === 0) return <small>Sin dato anterior</small>;
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return <small>Igual que antes</small>;
  const good = lowerIsBetter ? pct < 0 : pct > 0;
  const Icon = pct > 0 ? ArrowUpRight : ArrowDownRight;
  return <small className={`${s.delta} ${good ? s.up : s.down}`}><Icon size={14} aria-hidden />{pct > 0 ? '+' : ''}{pct}% vs. antes</small>;
}

// kpis: [{ key, label, fmt, lowerIsBetter?, neutral? }]
export function Kpis({ totals, kpis }) {
  const { current, previous } = totals;
  return (
    <div className={s.tiles}>
      {kpis.map((k) => (
        <div key={k.key} className={s.tile}>
          <span>{k.label}</span>
          <strong>{k.fmt(current[k.key])}</strong>
          {k.neutral
            ? <small>Antes: {k.fmt(previous[k.key])}</small>
            : <Delta cur={current[k.key]} prev={previous[k.key]} lowerIsBetter={k.lowerIsBetter} />}
        </div>
      ))}
    </div>
  );
}

// Barras: resultado del día (conversaciones o consultas). Línea: gasto del día (cada serie con su propia escala)
export function DailyChart({ days, countKey = 'conversations', countLabel = 'Conversaciones', unit = 'conv.' }) {
  if (!days.length) return null;
  const W = 600;
  const H = 150;
  const pad = 6;
  const maxCount = Math.max(1, ...days.map((d) => d[countKey]));
  const maxSpend = Math.max(1, ...days.map((d) => d.spend));
  const slot = W / days.length;
  const barW = Math.max(2, slot * 0.6);
  const y = (v, max) => H - pad - (v / max) * (H - pad * 2);
  const line = days.map((d, i) => `${(i + 0.5) * slot},${y(d.spend, maxSpend)}`).join(' ');
  return (
    <section className={s.card}>
      <div className={s.cardHead}>
        <h2>Día a día</h2>
        <div className={s.legend}><span className={s.legBar} /> {countLabel} <span className={s.legLine} /> Gasto</div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className={s.chart} role="img" aria-label={`${countLabel} y gasto por día`} preserveAspectRatio="none">
        {days.map((d, i) => (
          <g key={d.date}>
            <title>{`${shortDate(d.date)}: ${num(d[countKey])} ${countLabel.toLowerCase()} · ${ars(d.spend)}`}</title>
            <rect x={i * slot} y={0} width={slot} height={H} fill="transparent" />
            <rect x={(i + 0.5) * slot - barW / 2} y={y(d[countKey], maxCount)} width={barW} height={H - pad - y(d[countKey], maxCount)} rx={2} className={s.bar} />
          </g>
        ))}
        <polyline points={line} className={s.line} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className={s.axis}><span>{shortDate(days[0].date)}</span><span>Máx. {num(maxCount)} {unit} · {ars(maxSpend)} por día</span><span>{shortDate(days.at(-1).date)}</span></div>
    </section>
  );
}

// Lectura del agente: analyze es la mutación de cada plataforma
export function Analysis({ range, analysis, canAnalyze, analyze }) {
  return (
    <section className={s.card}>
      <div className={s.cardHead}>
        <h2><Sparkles size={18} aria-hidden /> Lectura del agente</h2>
        {analysis && <small>{when(analysis.created_at)}{analysis.created_by_name ? ` · pedida por ${analysis.created_by_name}` : ''}</small>}
      </div>
      {analyze.isPending && <p className={s.inline}><Spinner size={16} /> El agente está leyendo el período. Tarda menos de un minuto.</p>}
      {!analyze.isPending && analysis && <ReportText text={analysis.text} />}
      {!analyze.isPending && !analysis && <p className="muted">Todavía no hay lectura de este período. El agente usa solo los números de este reporte.</p>}
      {canAnalyze && (
        <div className={s.actions}>
          <Button size="sm" variant={analysis ? 'secondary' : 'primary'} icon={Sparkles} loading={analyze.isPending} onClick={() => analyze.mutate(range)}>
            {analysis ? 'Pedir de nuevo' : 'Pedir lectura al agente'}
          </Button>
        </div>
      )}
    </section>
  );
}

// Fila con barra de participación. metric: claves del resultado y su costo, y la unidad corta
export const META_METRIC = { count: 'conversations', cost: 'costPerConversation', unit: 'conv.' };
export const GOOGLE_METRIC = { count: 'leads', cost: 'costPerLead', unit: 'consultas' };

export function ShareRow({ label, sub, item, max, metric = META_METRIC }) {
  const n = item[metric.count];
  return (
    <div className={s.share}>
      <div className={s.row}>
        <div className={s.grow}><span>{label}</span>{sub && <small>{sub}</small>}</div>
        <div className={s.figures}>
          <strong>{num(n)} {metric.unit}</strong>
          <small>{ars(item.spend)} · {n > 0 ? `${ars(item[metric.cost])} c/u` : `sin ${metric.unit}`}</small>
        </div>
      </div>
      <div className={s.shareTrack}><div className={s.shareFill} style={{ width: `${(n / max) * 100}%` }} /></div>
    </div>
  );
}

export function Window({ label, w, metric = META_METRIC }) {
  if (!w) return <div className={s.window}><span>{label}</span><strong>Muy reciente</strong><small>Se mide desde mañana</small></div>;
  const n = w[metric.count];
  const perDay = w.days ? (n / w.days).toLocaleString('es-AR', { maximumFractionDigits: 1 }) : '—';
  const short = metric.count === 'leads' ? 'consulta' : 'conv.';
  return (
    <div className={s.window}>
      <span>{label} ({w.days} días)</span>
      <strong>{n > 0 ? `${ars(w[metric.cost])} c/${short}` : `Sin ${metric.unit}`}</strong>
      <small>{num(n)} {metric.unit} ({perDay} por día) · {ars(w.spend)}</small>
    </div>
  );
}
