import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '../../api/queryClient.js';
import { GoogleReports } from './GoogleReports.jsx';
import { periodRange } from './ReportParts.jsx';

const m = (o = {}) => ({ spend: 0, clicks: 0, impressions: 0, leads: 0, ctr: null, cpc: null, costPerLead: null, ...o });
const report = {
  generatedAt: '2026-11-30T12:00:00Z',
  range: { since: '2026-11-24', until: '2026-11-30', days: 7 },
  previousRange: { since: '2026-11-17', until: '2026-11-23' },
  totals: { current: m({ spend: 7000, leads: 7, costPerLead: 1000, clicks: 28, cpc: 250 }), previous: m({ spend: 14000, leads: 3.5, costPerLead: 4000, clicks: 28 }) },
  daily: [{ date: '2026-11-24', spend: 1000, leads: 1 }, { date: '2026-11-25', spend: 1000, leads: 2 }],
  campaigns: [{ id: '11', name: 'UNIFORMAR | SEARCH', ...m({ spend: 7000, leads: 7, costPerLead: 1000 }) }],
  adGroups: { best: [{ id: '21', name: 'Gastronomía', campaign: 'UNIFORMAR | SEARCH', ...m({ spend: 7000, leads: 7, costPerLead: 1000 }) }], worst: [], all: [] },
  keywords: { best: [{ id: '21~41', text: 'chaquetas de cocina', matchType: 'EXACT', adGroup: 'Gastronomía', ...m({ spend: 2000, leads: 3, costPerLead: 667 }) }], worst: [] },
  searchTerms: { wasted: [{ term: 'trabajo de cocinero', adGroup: 'Gastronomía', ...m({ spend: 1500, clicks: 3 }) }] },
  ads: [{ id: '31', adGroup: 'Gastronomía', headlines: ['Uniformes con tu logo', 'Chaquetas'], finalUrl: 'https://uniformar.ar/', ...m({ spend: 5000, leads: 4, costPerLead: 1250 }) }],
  images: [{ id: '501', name: 'Chaqueta', url: 'https://g/501.jpg', campaign: 'UNIFORMAR | SEARCH', ...m({ spend: 3000, impressions: 900, leads: 1, costPerLead: 3000 }) }],
  actions: [],
};
const json = (body) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
const renderIt = (props = {}) => render(<QueryClientProvider client={createQueryClient()}><GoogleReports canEdit {...props} /></QueryClientProvider>);

describe('Reporte de Google', () => {
  let body;
  beforeEach(() => {
    localStorage.clear();
    body = { report, analysis: null, canAnalyze: true };
    global.fetch = vi.fn((url, opts = {}) => {
      if (url.startsWith('/api/gads/report?')) return json(body);
      if (url === '/api/gads/report/analysis' && opts.method === 'POST') return json({ analysis: { text: '**Cómo nos fue** bien en Google', created_at: '2026-11-30T12:00:00Z' } });
      return json({});
    });
  });

  it('muestra consultas, campañas, palabras, términos, anuncios e imágenes', async () => {
    renderIt();
    expect(await screen.findByText('Costo por consulta')).toBeInTheDocument();
    expect(screen.getByText('-75% vs. antes')).toBeInTheDocument();
    expect(screen.getAllByText('UNIFORMAR | SEARCH').length).toBeGreaterThan(0);
    expect(screen.getByText('chaquetas de cocina')).toBeInTheDocument();
    expect(screen.getByText('trabajo de cocinero')).toBeInTheDocument();
    expect(screen.getByText(/Uniformes con tu logo/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ver Chaqueta' }));
    expect(screen.getByRole('img', { name: 'Chaqueta' })).toHaveAttribute('src', 'https://g/501.jpg');
  });

  it('pide la lectura al agente de Google', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Pedir lectura al agente' }));
    expect(await screen.findByText('Cómo nos fue')).toBeInTheDocument();
    const call = global.fetch.mock.calls.find(([u]) => u === '/api/gads/report/analysis');
    expect(JSON.parse(call[1].body)).toEqual(periodRange('7d'));
  });

  it('si Google no dio las imágenes, lo avisa y muestra el resto', async () => {
    body = { ...body, report: { ...report, images: { error: 'campo no soportado' } } };
    renderIt();
    expect(await screen.findByText(/Google no dio las imágenes/)).toBeInTheDocument();
    expect(screen.getByText('chaquetas de cocina')).toBeInTheDocument();
  });
});
