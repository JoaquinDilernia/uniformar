import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestContext } from './helpers/testApp.js';
import { config, fakeAnthropic } from './helpers/adsFakes.js';
import { addDays, artDate, daysAgo } from '../src/ads/metrics.js';
import { buildGoogleReport, decisionCampaign } from '../src/gads/report.js';

const m = (pesos, clicks, conversions, impressions = clicks * 10) => ({ costMicros: String(pesos * 1e6), clicks: String(clicks), impressions: String(impressions), conversions });

// Google falso: responde según el recurso de la consulta GAQL
export function reportGads({ failImages = false } = {}) {
  const queries = [];
  const today = artDate();
  return {
    queries,
    async search(q) {
      queries.push(q);
      if (q.includes('FROM campaign_asset')) {
        if (failImages) throw new Error('Google Ads 400: campo no soportado');
        return [{ campaign: { id: '11', name: 'UNIFORMAR | SEARCH' }, asset: { id: '501', name: 'Chaqueta', imageAsset: { fullSize: { url: 'https://g/501.jpg' } } }, metrics: m(3000, 6, 1) }];
      }
      if (q.includes('FROM campaign')) {
        // del período anterior en adelante: 2000/día y 1 consulta por día; los últimos 7 días 1000/día y 1 consulta
        const rows = [];
        const from = q.match(/BETWEEN '(\d{4}-\d{2}-\d{2})'/)[1];
        for (let d = from; d <= today; d = addDays(d, 1)) {
          rows.push({ campaign: { id: '11', name: 'UNIFORMAR | SEARCH', status: 'ENABLED', advertisingChannelType: 'SEARCH' }, segments: { date: d }, metrics: d >= daysAgo(6) ? m(1000, 4, 1) : m(2000, 4, 0.5) });
        }
        return rows;
      }
      if (q.includes('FROM ad_group_ad')) {
        return [{ adGroup: { id: '21', name: 'Gastronomía' }, adGroupAd: { status: 'ENABLED', ad: { id: '31', finalUrls: ['https://uniformar.ar/'], responsiveSearchAd: { headlines: [{ text: 'Uniformes con tu logo' }, { text: 'Chaquetas' }] } } }, metrics: m(5000, 20, 4) }];
      }
      if (q.includes('FROM keyword_view')) {
        return [
          { adGroup: { id: '21', name: 'Gastronomía' }, adGroupCriterion: { criterionId: '41', keyword: { text: 'chaquetas de cocina', matchType: 'EXACT' } }, metrics: m(2000, 8, 3) },
          { adGroup: { id: '21', name: 'Gastronomía' }, adGroupCriterion: { criterionId: '42', keyword: { text: 'uniformes', matchType: 'BROAD' } }, metrics: m(5000, 10, 0) },
        ];
      }
      if (q.includes('FROM search_term_view')) {
        return [
          { searchTermView: { searchTerm: 'trabajo de cocinero' }, adGroup: { id: '21', name: 'Gastronomía' }, metrics: m(1500, 3, 0) },
          { searchTermView: { searchTerm: 'chaquetas de cocina con logo' }, adGroup: { id: '21', name: 'Gastronomía' }, metrics: m(800, 2, 1) },
        ];
      }
      if (q.includes('FROM ad_group') && q.includes('segments.date')) {
        return [{ adGroup: { id: '21', name: 'Gastronomía' }, campaign: { id: '11', name: 'UNIFORMAR | SEARCH' }, metrics: m(7000, 28, 7) }];
      }
      if (q.includes('FROM ad_group')) return [{ adGroup: { id: '21', name: 'Gastronomía' }, campaign: { id: '11' } }];
      return [];
    },
  };
}

describe('reporte de Google', () => {
  const range = () => ({ since: daysAgo(6), until: artDate() });

  it('totales del período contra el anterior y día a día', async () => {
    const r = await buildGoogleReport(reportGads(), range());
    expect(r.range.days).toBe(7);
    expect(r.previousRange).toEqual({ since: daysAgo(13), until: daysAgo(7) });
    expect(r.totals.current).toMatchObject({ spend: 7000, leads: 7, costPerLead: 1000, clicks: 28 });
    expect(r.totals.previous).toMatchObject({ spend: 14000, leads: 3.5, costPerLead: 4000 });
    expect(r.daily).toHaveLength(7);
    expect(r.daily[0]).toEqual({ date: daysAgo(6), spend: 1000, leads: 1 });
    expect(r.campaigns[0]).toMatchObject({ id: '11', name: 'UNIFORMAR | SEARCH', spend: 7000, leads: 7 });
  });

  it('palabras, grupos, anuncios e imágenes del período', async () => {
    const r = await buildGoogleReport(reportGads(), range());
    expect(r.keywords.best[0]).toMatchObject({ text: 'chaquetas de cocina', matchType: 'EXACT', adGroup: 'Gastronomía' });
    expect(r.keywords.worst[0]).toMatchObject({ text: 'uniformes', leads: 0 });
    expect(r.adGroups.all[0]).toMatchObject({ name: 'Gastronomía', campaign: 'UNIFORMAR | SEARCH' });
    expect(r.ads[0]).toMatchObject({ id: '31', adGroup: 'Gastronomía', headlines: ['Uniformes con tu logo', 'Chaquetas'], finalUrl: 'https://uniformar.ar/', spend: 5000 });
    expect(r.images[0]).toMatchObject({ id: '501', name: 'Chaqueta', url: 'https://g/501.jpg', campaign: 'UNIFORMAR | SEARCH', spend: 3000 });
  });

  it('términos que gastan sin consultas', async () => {
    const r = await buildGoogleReport(reportGads(), range());
    expect(r.searchTerms.wasted.map((t) => t.term)).toEqual(['trabajo de cocinero']);
  });

  it('imágenes: si Google falla, el reporte sale igual', async () => {
    const r = await buildGoogleReport(reportGads({ failImages: true }), range());
    expect(r.images.error).toMatch(/no soportado/);
    expect(r.totals.current.spend).toBe(7000);
  });

  it('una decisión sobre un grupo se mide en su campaña', async () => {
    const decided = `${daysAgo(3)}T15:00:00Z`;
    const decisions = [{ id: 'd1', status: 'executed', title: 'Negativas', tool: 'add_negative_keywords', run_id: 'r1', input: { level: 'ad_group', target_id: '21' }, decided_at: decided }];
    const r = await buildGoogleReport(reportGads(), range(), { decisions });
    expect(r.actions[0]).toMatchObject({ scope: 'Campaña UNIFORMAR | SEARCH', before: { days: 7, leads: 5 } });
  });

  it('a qué campaña apunta cada decisión', () => {
    const groups = new Map([['21', '11']]);
    expect(decisionCampaign({ input: { campaign_id: '11' } }, groups)).toBe('11');
    expect(decisionCampaign({ input: { level: 'campaign', object_id: '12' } }, groups)).toBe('12');
    expect(decisionCampaign({ input: { level: 'keyword', object_id: '21~41' } }, groups)).toBe('11');
    expect(decisionCampaign({ input: { ad_group_id: '21' } }, groups)).toBe('11');
    expect(decisionCampaign({ input: {}, result: { campaign_id: '99' } }, groups)).toBe('99');
    expect(decisionCampaign({ input: { ad_group_id: '77' } }, groups)).toBeNull();
  });
});

describe('rutas del reporte de Google', () => {
  let ctx, admin, equipo, gads;
  const q = () => `since=${daysAgo(6)}&until=${artDate()}`;
  beforeAll(async () => {
    gads = reportGads();
    const anthropic = fakeAnthropic([{ stop_reason: 'end_turn', content: [{ type: 'text', text: '**Cómo nos fue** en Google' }] }]);
    ctx = await createTestContext({ ads: { anthropic, gads, config } });
    admin = (await ctx.asUser({ template: 'admin' })).agent;
    equipo = (await ctx.asUser({ template: 'equipo', permissions: { ads: 'view' } })).agent;
  });
  afterAll(() => ctx.close());

  it('devuelve el reporte sin lectura todavía', async () => {
    const { status, body } = await equipo.get(`/api/gads/report?${q()}`);
    expect(status).toBe(200);
    expect(body.report.totals.current.leads).toBe(7);
    expect(body.analysis).toBeNull();
    expect(body.canAnalyze).toBe(true);
  });

  it('cachea por período y valida las fechas', async () => {
    const before = gads.queries.length;
    await equipo.get(`/api/gads/report?${q()}`);
    expect(gads.queries.length).toBe(before);
    expect((await equipo.get(`/api/gads/report?since=${artDate()}&until=${daysAgo(3)}`)).status).toBe(400);
    expect((await equipo.get(`/api/gads/report?since=${daysAgo(1)}&until=${addDays(artDate(), 2)}`)).status).toBe(400);
  });

  it('el agente lee el período de Google y no aparece en Meta', async () => {
    expect((await equipo.post('/api/gads/report/analysis').send({ since: daysAgo(6), until: artDate() })).status).toBe(403);
    const { status, body } = await admin.post('/api/gads/report/analysis').send({ since: daysAgo(6), until: artDate() });
    expect(status).toBe(200);
    expect(body.analysis.text).toBe('**Cómo nos fue** en Google');
    const sent = fakeAnthropic.lastParams;
    expect(sent.system).toMatch(/Google Ads/);
    expect(sent.messages[0].content).toContain('"costPerLead":1000');
    expect(sent.messages[0].content).not.toContain('https://g/501.jpg');
    expect((await equipo.get(`/api/gads/report?${q()}`)).body.analysis.text).toBe('**Cómo nos fue** en Google');
    const { createAdsRepo } = await import('../src/repo/ads.js');
    expect(await createAdsRepo(ctx.db).latestReportAnalysis(daysAgo(6), artDate())).toBeFalsy();
  });
});
