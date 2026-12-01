import { addDays, artDate, daysBetween } from '../ads/metrics.js';
import { decisionImpact, rank } from '../ads/report.js';
import { lit, summarize } from './snapshot.js';

// Reporte de Google Ads de un período: todos los números salen de la API y se calculan acá.
// El resultado son las consultas (conversiones primarias: WhatsApp y formulario de la web).
const METRIC = { count: 'leads', cost: 'costPerLead' };
const between = (from, to) => `segments.date BETWEEN ${lit(from)} AND ${lit(to)}`;
const METRICS = 'metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions';

const empty = () => ({ costMicros: 0, clicks: 0, impressions: 0, conversions: 0 });
function add(raw, mt = {}) {
  raw.costMicros += Number(mt.costMicros ?? 0);
  raw.clicks += Number(mt.clicks ?? 0);
  raw.impressions += Number(mt.impressions ?? 0);
  raw.conversions += Number(mt.conversions ?? 0);
  return raw;
}
const sumRows = (rows) => summarize(rows.reduce((raw, r) => add(raw, r.metrics), empty()));

// Campaña sobre la que actuó una decisión. Muchas herramientas solo traen el grupo: se traduce a su campaña.
export function decisionCampaign(d, groupCampaign) {
  const i = d.input ?? {};
  if (i.campaign_id) return String(i.campaign_id);
  if (i.level === 'campaign' && (i.object_id || i.target_id)) return String(i.object_id ?? i.target_id);
  const group = i.ad_group_id ?? (i.level === 'ad_group' ? (i.object_id ?? i.target_id) : null)
    ?? (i.level === 'keyword' && i.object_id ? String(i.object_id).split('~')[0] : null);
  if (group) return groupCampaign.get(String(group)) ?? null;
  if (d.result?.campaign_id) return String(d.result.campaign_id);
  return null;
}

const decisionDate = (d) => artDate(new Date(d.decided_at ?? d.created_at));

export async function buildGoogleReport(gads, { since, until }, { decisions = [], now = new Date() } = {}) {
  const today = artDate(now);
  const days = daysBetween(since, until);
  const prevUntil = addDays(since, -1);
  const prevSince = addDays(since, -days);
  const executed = decisions.filter((d) => d.status === 'executed' && decisionDate(d) >= since && decisionDate(d) <= until).slice(0, 20);
  // Para medir las acciones hacen falta 7 días antes de la primera (y los días que siguen, hasta hoy)
  const wideFrom = executed.reduce((min, d) => (addDays(decisionDate(d), -7) < min ? addDays(decisionDate(d), -7) : min), prevSince);
  const wideTo = executed.length ? today : until;
  const period = between(since, until);

  const [dailyRows, groupRows, groupMetricRows, keywordRows, termRows, adRows, imageRows] = await Promise.all([
    gads.search(`SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, segments.date, ${METRICS}
FROM campaign WHERE ${between(wideFrom, wideTo)}`),
    gads.search(`SELECT ad_group.id, ad_group.name, campaign.id FROM ad_group WHERE ad_group.status != 'REMOVED'`),
    gads.search(`SELECT ad_group.id, ad_group.name, campaign.id, campaign.name, ${METRICS} FROM ad_group WHERE ${period}`),
    gads.search(`SELECT ad_group.id, ad_group.name, ad_group_criterion.criterion_id, ad_group_criterion.keyword.text,
  ad_group_criterion.keyword.match_type, ${METRICS}
FROM keyword_view WHERE ad_group_criterion.negative = FALSE AND ${period}`),
    gads.search(`SELECT search_term_view.search_term, ad_group.id, ad_group.name, ${METRICS}
FROM search_term_view WHERE ${period} AND metrics.impressions > 0 ORDER BY metrics.cost_micros DESC LIMIT 300`),
    gads.search(`SELECT ad_group.id, ad_group.name, ad_group_ad.ad.id, ad_group_ad.status, ad_group_ad.ad.responsive_search_ad.headlines,
  ad_group_ad.ad.final_urls, ${METRICS}
FROM ad_group_ad WHERE ${period}`),
    // Si Google no da las imágenes, el resto del reporte sale igual
    gads.search(`SELECT campaign.id, campaign.name, asset.id, asset.name, asset.image_asset.full_size.url, ${METRICS}
FROM campaign_asset WHERE campaign_asset.field_type = 'AD_IMAGE' AND campaign_asset.status != 'REMOVED' AND ${period}`)
      .catch((err) => ({ error: String(err.message || err) })),
  ]);

  // Serie diaria por campaña y de la cuenta
  const inRange = (d, from, to) => d >= from && d <= to;
  const accountRaw = new Map();
  const campaignRaw = new Map();
  const campaignInfo = new Map();
  for (const r of dailyRows) {
    const id = String(r.campaign?.id);
    const d = r.segments?.date;
    campaignInfo.set(id, r.campaign);
    if (!accountRaw.has(d)) accountRaw.set(d, empty());
    add(accountRaw.get(d), r.metrics);
    if (!campaignRaw.has(id)) campaignRaw.set(id, new Map());
    const byDate = campaignRaw.get(id);
    if (!byDate.has(d)) byDate.set(d, empty());
    add(byDate.get(d), r.metrics);
  }
  const series = (byDate, from, to) => {
    const out = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const s = summarize(byDate.get(d));
      out.push({ date: d, spend: s.spend, leads: s.leads });
    }
    return out;
  };
  const totalOf = (byDate, from, to) => summarize([...byDate].filter(([d]) => inRange(d, from, to)).reduce((raw, [, v]) => add(raw, v), empty()));

  const current = totalOf(accountRaw, since, until);
  const campaigns = [...campaignRaw].map(([id, byDate]) => {
    const c = campaignInfo.get(id) ?? {};
    return { id, name: c.name, status: c.status, channel: c.advertisingChannelType, ...totalOf(byDate, since, until) };
  }).filter((c) => c.spend > 0 || c.leads > 0).sort((a, b) => b.leads - a.leads || b.spend - a.spend);

  const adGroupItems = groupMetricRows.map((r) => ({
    id: String(r.adGroup?.id), name: r.adGroup?.name, campaignId: String(r.campaign?.id), campaign: r.campaign?.name, ...sumRows([r]),
  }));
  const keywordItems = keywordRows.map((r) => ({
    id: `${r.adGroup?.id}~${r.adGroupCriterion?.criterionId}`, text: r.adGroupCriterion?.keyword?.text,
    matchType: r.adGroupCriterion?.keyword?.matchType, adGroup: r.adGroup?.name, ...sumRows([r]),
  }));

  // El mismo término puede venir de varios días/filas: se agrupa
  const terms = new Map();
  for (const r of termRows) {
    const k = `${r.adGroup?.id}|${r.searchTermView?.searchTerm}`;
    const t = terms.get(k) ?? { term: r.searchTermView?.searchTerm, adGroup: r.adGroup?.name, rows: [] };
    t.rows.push(r);
    terms.set(k, t);
  }
  const wasted = [...terms.values()].map(({ rows, ...t }) => ({ ...t, ...sumRows(rows) }))
    .filter((t) => t.spend > 0 && t.leads === 0).sort((a, b) => b.spend - a.spend).slice(0, 15);

  const ads = adRows.map((r) => {
    const a = r.adGroupAd ?? {};
    return {
      id: String(a.ad?.id), adGroup: r.adGroup?.name, status: a.status,
      headlines: (a.ad?.responsiveSearchAd?.headlines ?? []).map((h) => h.text), finalUrl: a.ad?.finalUrls?.[0] ?? null, ...sumRows([r]),
    };
  }).sort((a, b) => b.spend - a.spend);

  const images = Array.isArray(imageRows)
    ? imageRows.map((r) => ({
      id: String(r.asset?.id), name: r.asset?.name ?? null, url: r.asset?.imageAsset?.fullSize?.url ?? null, campaign: r.campaign?.name, ...sumRows([r]),
    })).sort((a, b) => b.impressions - a.impressions)
    : imageRows;

  // Antes y después de cada acción, en su campaña (o la cuenta)
  const groupCampaign = new Map(groupRows.map((r) => [String(r.adGroup?.id), String(r.campaign?.id)]));
  const campaignSeries = new Map([...campaignRaw].map(([id, byDate]) => [id, series(byDate, wideFrom, today)]));
  const campaignNames = new Map([...campaignInfo].map(([id, c]) => [id, c?.name]));

  return {
    generatedAt: now.toISOString(),
    range: { since, until, days },
    previousRange: { since: prevSince, until: prevUntil },
    totals: { current, previous: totalOf(accountRaw, prevSince, prevUntil) },
    daily: series(accountRaw, since, until),
    campaigns,
    adGroups: { ...rank(adGroupItems, current.costPerLead, 3, METRIC), all: adGroupItems.sort((a, b) => b.leads - a.leads || b.spend - a.spend) },
    keywords: rank(keywordItems, current.costPerLead, 5, METRIC),
    searchTerms: { wasted },
    ads,
    images,
    actions: decisionImpact(executed, {
      accountDays: series(accountRaw, wideFrom, today), adsetSeries: campaignSeries, adsetNames: campaignNames, today,
      scopeOf: (d) => decisionCampaign(d, groupCampaign), scopeLabel: 'Campaña', metric: METRIC,
    }),
  };
}
