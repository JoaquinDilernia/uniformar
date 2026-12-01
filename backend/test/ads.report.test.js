import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestContext } from './helpers/testApp.js';
import { config, fakeMeta, fakeAnthropic } from './helpers/adsFakes.js';
import { CONVERSATION, addDays, artDate, daysAgo } from '../src/ads/metrics.js';
import { buildReport, decisionImpact, groupBreakdown, organicSummary, rank } from '../src/ads/report.js';

const conv = (n) => [{ action_type: CONVERSATION, value: String(n) }];

// Meta falsa con datos por nivel, por día y por desglose
function reportMeta({ failBreakdown, media } = {}) {
  const base = fakeMeta();
  const calls = [];
  return {
    ...base,
    calls,
    ...media,
    getAds: async () => [{ id: 'a1', creative: { thumbnail_url: 'https://t/a1.jpg' }, effective_status: 'ACTIVE' }],
    async getInsights(level, since, until, opts = {}) {
      calls.push([level, since, until, opts]);
      if (opts.breakdowns) {
        if (opts.breakdowns === failBreakdown) throw new Error('Meta 100: breakdown no soportado');
        if (opts.breakdowns === 'age') return [{ age: '35-44', spend: '6000', actions: conv(3) }, { age: '25-34', spend: '4000', actions: conv(1) }];
        if (opts.breakdowns.startsWith('publisher_platform')) {
          return [
            { publisher_platform: 'instagram', platform_position: 'instagram_reels', spend: '3000', actions: conv(2) },
            { publisher_platform: 'instagram', platform_position: 'instagram_stories', spend: '1000', actions: conv(1) },
            { publisher_platform: 'facebook', platform_position: 'feed', spend: '6000', actions: conv(1) },
          ];
        }
        return [];
      }
      if (opts.daily) {
        const rows = [];
        for (let d = since; d <= until; d = addDays(d, 1)) {
          rows.push(level === 'adset'
            ? { adset_id: 's1', adset_name: 'Conjunto 1', date_start: d, spend: '1000', actions: conv(1) }
            : { date_start: d, spend: '2000', actions: conv(1) });
        }
        return rows;
      }
      if (level === 'ad') {
        return [
          { ad_id: 'a1', ad_name: 'Barato', adset_name: 'Conjunto 1', spend: '2000', actions: conv(2) },
          { ad_id: 'a2', ad_name: 'Caro', adset_name: 'Conjunto 1', spend: '6000', actions: conv(1) },
          { ad_id: 'a3', ad_name: 'Sin nada', adset_name: 'Conjunto 1', spend: '4000' },
        ];
      }
      if (level === 'adset') return [{ adset_id: 's1', adset_name: 'Conjunto 1', campaign_name: 'C', spend: '12000', actions: conv(3) }];
      // cuenta: el período anterior (termina antes de hoy) gastó más y trajo menos
      return [until < artDate() ? { spend: '15000', impressions: '9000', actions: conv(2) } : { spend: '12000', impressions: '10000', reach: '5000', actions: conv(4) }];
    },
  };
}

describe('cálculos del reporte', () => {
  it('ranking: los más baratos arriba y los que gastan sin rendir abajo', () => {
    const items = [
      { id: '1', spend: 2000, conversations: 2, costPerConversation: 1000 },
      { id: '2', spend: 6000, conversations: 1, costPerConversation: 6000 },
      { id: '3', spend: 4000, conversations: 0, costPerConversation: null },
      { id: '4', spend: 500, conversations: 0, costPerConversation: null },
    ];
    const { best, worst } = rank(items, 3000, 1);
    expect(best.map((i) => i.id)).toEqual(['1']);
    // el que gastó $500 todavía no alcanza para juzgarlo
    expect(rank(items, 3000).worst.map((i) => i.id)).toEqual(['3', '2']);
    expect(worst.map((i) => i.id)).toEqual(['3']);
  });

  it('agrupa los desgloses con etiquetas legibles', () => {
    const rows = [
      { publisher_platform: 'instagram', platform_position: 'instagram_reels', spend: '3000', actions: conv(2) },
      { publisher_platform: 'instagram', platform_position: 'reels', spend: '1000', actions: conv(1) },
      { publisher_platform: 'facebook', platform_position: 'feed', spend: '500' },
    ];
    expect(groupBreakdown('placement', rows)).toEqual([
      { label: 'Instagram · reels', spend: 4000, impressions: 0, clicks: 0, conversations: 3, costPerConversation: 1333 },
      { label: 'Facebook · feed', spend: 500, impressions: 0, clicks: 0, conversations: 0, costPerConversation: null },
    ]);
    expect(groupBreakdown('hour', [{ hourly_stats_aggregated_by_advertiser_time_zone: '09:00:00 - 09:59:59', spend: '10' }])[0].label).toBe('09 h');
  });

  it('mide el antes y después de una acción en su conjunto', () => {
    const days = (spend, conversations) => Array.from({ length: 21 }, (_, i) => ({ date: addDays('2026-10-01', i), spend, conversations }));
    const series = days(1000, 1).map((d) => (d.date > '2026-10-10' ? { ...d, conversations: 2 } : d));
    const [impact] = decisionImpact(
      [{ id: 'd1', title: 'Subir presupuesto', tool: 'propose_budget_change', run_id: 'r1', input: { object_id: 's1' }, decided_at: '2026-10-10T15:00:00Z' }],
      { accountDays: days(5000, 1), adsetSeries: new Map([['s1', series]]), adsetNames: new Map([['s1', 'Conjunto 1']]), today: '2026-10-21' },
    );
    expect(impact).toMatchObject({
      date: '2026-10-10', byAgent: true, scope: 'Conjunto Conjunto 1',
      before: { days: 7, spend: 7000, conversations: 7, costPerConversation: 1000 },
      after: { days: 6, spend: 6000, conversations: 12, costPerConversation: 500 },
    });
  });

  it('el ranking sirve con otra métrica (consultas de Google)', () => {
    const items = [
      { id: '1', spend: 2000, leads: 2, costPerLead: 1000 },
      { id: '2', spend: 6000, leads: 1, costPerLead: 6000 },
      { id: '3', spend: 4000, leads: 0, costPerLead: null },
    ];
    const { best, worst } = rank(items, 3000, 3, { count: 'leads', cost: 'costPerLead' });
    expect(best.map((i) => i.id)).toEqual(['1']);
    expect(worst.map((i) => i.id)).toEqual(['3', '2']);
  });

  it('el antes y después sirve con otra métrica y otro alcance', () => {
    const days = Array.from({ length: 21 }, (_, i) => ({ date: addDays('2026-10-01', i), spend: 1000, leads: 1 }));
    const [impact] = decisionImpact(
      [{ id: 'd1', title: 'Negativas', tool: 'add_negative_keywords', run_id: 'r1', input: { target_id: 'g1' }, decided_at: '2026-10-10T15:00:00Z' }],
      {
        accountDays: days, adsetSeries: new Map([['c1', days]]), adsetNames: new Map([['c1', 'Búsqueda']]), today: '2026-10-21',
        scopeOf: (d) => (d.input.target_id === 'g1' ? 'c1' : null), scopeLabel: 'Campaña', metric: { count: 'leads', cost: 'costPerLead' },
      },
    );
    expect(impact).toMatchObject({
      scope: 'Campaña Búsqueda',
      before: { days: 7, spend: 7000, leads: 7, costPerLead: 1000 },
      after: { days: 6, spend: 6000, leads: 6, costPerLead: 1000 },
    });
  });

  it('resume el orgánico de Instagram del período contra el anterior', () => {
    const p = (id, type, timestamp, likes, comments, reach) => ({ id, type, caption: `post ${id}`, thumbnail: null, permalink: `https://ig/${id}`, timestamp, likes, comments, reach });
    const posts = [
      p('1', 'reel', '2026-10-20T15:00:00+0000', 40, 5, 1500),
      p('2', 'post', '2026-10-19T15:00:00+0000', 10, 0, null),
      p('3', 'reel', '2026-10-18T15:00:00+0000', 20, 1, 700),
      p('4', 'post', '2026-10-10T15:00:00+0000', 5, 0, 300),
    ];
    const o = organicSummary(posts, { since: '2026-10-16', until: '2026-10-22' }, { since: '2026-10-09', until: '2026-10-15' });
    expect(o.current).toEqual({ posts: 3, likes: 70, comments: 6, reach: 2200, avgReach: 1100 });
    expect(o.previous).toMatchObject({ posts: 1, likes: 5 });
    expect(o.byType).toEqual([
      { type: 'reel', label: 'Reels', posts: 2, likes: 60, comments: 6, reach: 2200, avgReach: 1100, avgEngagement: 33 },
      { type: 'post', label: 'Posts', posts: 1, likes: 10, comments: 0, reach: null, avgReach: null, avgEngagement: 10 },
    ]);
    expect(o.top[0]).toMatchObject({ id: '1', date: '2026-10-20', engagementRate: 3 });
    expect(o.top.map((x) => x.id)).toEqual(['1', '3', '2']);
  });

  it('arma el reporte con el período anterior, el día a día y el ranking', async () => {
    const meta = reportMeta({ failBreakdown: 'region' });
    const since = daysAgo(6);
    const until = artDate();
    const r = await buildReport(meta, { since, until });
    expect(r.range.days).toBe(7);
    expect(r.previousRange).toEqual({ since: daysAgo(13), until: daysAgo(7) });
    expect(r.totals.current).toMatchObject({ spend: 12000, conversations: 4, costPerConversation: 3000 });
    expect(r.totals.previous).toMatchObject({ spend: 15000, conversations: 2, costPerConversation: 7500 });
    expect(r.daily).toHaveLength(7);
    expect(r.ads.best[0]).toMatchObject({ name: 'Barato', thumbnail: 'https://t/a1.jpg', costPerConversation: 1000 });
    expect(r.ads.worst.map((a) => a.name)).toEqual(['Sin nada', 'Caro']);
    expect(r.breakdowns.placement[0].label).toBe('Instagram · reels');
    expect(r.breakdowns.age.map((a) => a.label)).toEqual(['25-34', '35-44']);
    // un desglose que falla no rompe el resto
    expect(r.breakdowns.region.error).toMatch(/no soportado/);
    expect(r.actions).toEqual([]);
    // sin igUserId no se consulta Instagram
    expect(r.organic).toBeNull();
  });
});

describe('medios de los anuncios del reporte', () => {
  const range = () => ({ since: daysAgo(6), until: artDate() });

  it('los anuncios del ranking traen la foto grande o el video para el visor', async () => {
    const asked = [];
    const meta = reportMeta({ media: {
      getAdMedia: async (ids) => { asked.push(...ids); return [
        { id: 'a1', preview_shareable_link: 'https://fb.me/a1', creative: { image_url: 'https://big/a1.jpg', thumbnail_url: 'https://t/a1-1080.jpg' } },
        { id: 'a3', creative: { video_id: 'v3', thumbnail_url: 'https://t/a3.jpg' } },
      ]; },
      getVideoSource: async (id) => ({ source: `https://video/${id}.mp4`, picture: 'https://t/v3.jpg' }),
    } });
    const r = await buildReport(meta, range());
    expect(asked.sort()).toEqual(['a1', 'a2', 'a3']);
    expect(r.ads.best[0].media).toEqual({ kind: 'image', imageUrl: 'https://big/a1.jpg', videoUrl: null, previewUrl: 'https://fb.me/a1' });
    expect(r.ads.worst[0].media).toEqual({ kind: 'video', imageUrl: 'https://t/a3.jpg', videoUrl: 'https://video/v3.mp4', previewUrl: null });
  });

  it('si Meta no da el video, queda la portada; si no da nada, la miniatura', async () => {
    const meta = reportMeta({ media: {
      getAdMedia: async () => [{ id: 'a3', creative: { video_id: 'v3', thumbnail_url: 'https://t/a3.jpg' } }],
      getVideoSource: async () => { throw new Error('Meta 10: permiso'); },
    } });
    const r = await buildReport(meta, range());
    expect(r.ads.worst[0].media).toMatchObject({ kind: 'video', imageUrl: 'https://t/a3.jpg', videoUrl: null });
    const failing = await buildReport(reportMeta({ media: { getAdMedia: async () => { throw new Error('Meta caído'); } } }), range());
    expect(failing.ads.best[0].media).toEqual({ kind: 'image', imageUrl: 'https://t/a1.jpg', videoUrl: null, previewUrl: null });
    // sin getAdMedia (cliente viejo) también arma la miniatura
    expect((await buildReport(reportMeta(), range())).ads.best[0].media.imageUrl).toBe('https://t/a1.jpg');
  });

  it('si un anuncio borrado hace fallar el pedido conjunto, los demás igual traen su video', async () => {
    const meta = reportMeta({ media: {
      getAdMedia: async (ids) => {
        if (ids.includes('a2')) throw new Error('Meta 100: Object with ID a2 does not exist');
        return ids.map((id) => ({ id, creative: { video_id: `v-${id}`, thumbnail_url: `https://t/${id}.jpg` } }));
      },
      getVideoSource: async (id) => ({ source: `https://video/${id}.mp4` }),
    } });
    const r = await buildReport(meta, { since: daysAgo(6), until: artDate() });
    expect(r.ads.best[0].media).toMatchObject({ kind: 'video', videoUrl: 'https://video/v-a1.mp4' });
    expect(r.ads.worst.find((a) => a.id === 'a2').media).toMatchObject({ kind: 'image', videoUrl: null });
  });

  it('los reels del orgánico llevan el video', () => {
    const posts = [{ id: '1', type: 'reel', caption: 'x', thumbnail: 'https://t/1.jpg', mediaUrl: 'https://v/1.mp4', permalink: 'https://ig/1', timestamp: '2026-10-20T15:00:00+0000', likes: 1, comments: 0, reach: 10 }];
    const o = organicSummary(posts, { since: '2026-10-16', until: '2026-10-22' }, { since: '2026-10-09', until: '2026-10-15' });
    expect(o.top[0].mediaUrl).toBe('https://v/1.mp4');
  });
});

describe('rutas del reporte', () => {
  let ctx, admin, equipo, meta;
  beforeAll(async () => {
    meta = reportMeta();
    const anthropic = fakeAnthropic([{ stop_reason: 'end_turn', content: [{ type: 'text', text: '**Cómo nos fue** bien' }] }]);
    ctx = await createTestContext({ ads: { meta, anthropic, config } });
    admin = (await ctx.asUser({ template: 'admin' })).agent;
    equipo = (await ctx.asUser({ template: 'equipo', permissions: { ads: 'view' } })).agent;
  });
  afterAll(() => ctx.close());

  const q = () => `since=${daysAgo(6)}&until=${artDate()}`;

  it('devuelve el reporte y mide las acciones ejecutadas en el período', async () => {
    const { createAdsRepo } = await import('../src/repo/ads.js');
    await createAdsRepo(ctx.db).addDecision({ runId: null, tool: 'set_status', input: { object_id: 's1', level: 'adset', status: 'ACTIVE' }, title: 'Activar conjunto', status: 'executed' });
    const { status, body } = await equipo.get(`/api/ads/report?${q()}`);
    expect(status).toBe(200);
    expect(body.report.totals.current.conversations).toBe(4);
    expect(body.report.actions[0]).toMatchObject({ title: 'Activar conjunto', scope: 'Conjunto Conjunto 1', after: null, byAgent: false });
    expect(body.report.actions[0].before).toMatchObject({ days: 7, conversations: 7 });
    expect(body.analysis).toBeNull();
    expect(body.report.organic.current.posts).toBe(0);
    expect(body.canAnalyze).toBe(true);
  });

  it('cachea el reporte por período', async () => {
    const before = meta.calls.length;
    await equipo.get(`/api/ads/report?${q()}`);
    expect(meta.calls.length).toBe(before);
  });

  it('valida el período', async () => {
    expect((await admin.get(`/api/ads/report?since=${artDate()}&until=${daysAgo(3)}`)).status).toBe(400);
    expect((await admin.get(`/api/ads/report?since=${daysAgo(1)}&until=${addDays(artDate(), 2)}`)).status).toBe(400);
    expect((await admin.get(`/api/ads/report?since=${daysAgo(120)}&until=${artDate()}`)).status).toBe(400);
    expect((await admin.get('/api/ads/report?since=ayer&until=hoy')).status).toBe(400);
  });

  it('el agente lee el período con los números del reporte y queda guardado', async () => {
    expect((await equipo.post('/api/ads/report/analysis').send({ since: daysAgo(6), until: artDate() })).status).toBe(403);
    const { status, body } = await admin.post('/api/ads/report/analysis').send({ since: daysAgo(6), until: artDate() });
    expect(status).toBe(200);
    expect(body.analysis.text).toBe('**Cómo nos fue** bien');
    const sent = fakeAnthropic.lastParams.messages[0].content;
    expect(sent).toContain('"costPerConversation":3000');
    expect(sent).not.toContain('thumbnail');
    expect((await equipo.get(`/api/ads/report?${q()}`)).body.analysis.text).toBe('**Cómo nos fue** bien');
  });

  it('las lecturas guardadas se separan por plataforma', async () => {
    const { createAdsRepo } = await import('../src/repo/ads.js');
    const since = '2026-01-01';
    const until = '2026-01-07';
    await createAdsRepo(ctx.db, { platform: 'google' }).addReportAnalysis({ since, until, text: 'de Google' });
    expect(await createAdsRepo(ctx.db).latestReportAnalysis(since, until)).toBeFalsy();
    expect((await createAdsRepo(ctx.db, { platform: 'google' }).latestReportAnalysis(since, until)).text).toBe('de Google');
  });
});
