import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AIResearchPanel from './AIResearchPanel';
import * as research from '../../services/ai-research';

jest.mock('../../services/ai-research', () => ({
  ...jest.requireActual('../../services/ai-research'),
  getResearch: jest.fn(), generate: jest.fn(), rebuild: jest.fn(), getRun: jest.fn(),
  getFixture: jest.fn(), estimateRefresh: jest.fn(), forceRefresh: jest.fn(),
}));
const api = research as jest.Mocked<typeof research>;
const scope = { start: '2026-12-06', end: '2026-12-06', leagues: [39] };
const now = '2026-12-06T16:00:00Z';
const fixture = { id: 1, home: { name: 'Home' }, away: { name: 'Away' }, league: 'Test league', league_id: 39, kickoff: now };
const entry = { version: 1, researched_at: now, completeness: 'limited', assessment: 'Home form improved.',
  warnings: [], model: 'test-model', prompt_version: '1' };
const empty = { selection_count: 0, average_evidence_score: null, independence_probability: null, combined_odds: null, selections: [] };
const market: research.Market = {
  market_id: 'home_win', label: 'Home win', probability: .59, evidence_score: 80,
  confidence: 'moderate', external_agreement: 'moderate', supported: true, highlight: 'none', quote_status: 'missing', quote: null,
  support: ['Strong home form'], conflicts: ['Draw risk'], risks: [], reconsideration: 'Recent form improved',
  statistical_evidence: [], integrity_warnings: [], statistical_checks: { rejectReasons: ['Below display threshold'] },
  source_urls: ['https://example.org/football'], sources: [{ url: 'https://example.org/football', title: 'Match preview', evidence: ['Home lineup confirmed'] }],
};
function dashboard(state = 'completed'): research.Dashboard {
  const cached = state === 'completed';
  return {
    generation_available: true, force_refresh_enabled: true,
    fixtures: [{ fixture, status: state, research: cached ? entry : null,
      eligible: true, error: '', outdated: [], has_forecast: true, origin: cached ? 'cached' : null }],
    summary: { selected: 1, cached: cached ? 1 : 0, new: cached ? 0 : 1, active: state === 'queued' ? 1 : 0,
      started: 0, excluded: 0, missing_forecasts: 0, requests: cached ? 0 : 1, estimated_usd: '.4' },
    lists: {
      high_probability: empty, balanced: empty, high_risk: empty,
      aggressive_balanced: cached ? { ...empty, selection_count: 1, average_evidence_score: 80, independence_probability: .59,
        selections: [{ fixture, market, researched_at: now, origin: 'cached', shared: false }] } : empty,
    },
    usage: { remaining_usd: '1.6' } as research.Dashboard['usage'],
    limits: {} as research.Limits,
  };
}
const run: research.Run = {
  id: 7, status: 'queued', cached: 0, new: 1, fixture_ids: [1], counts: { queued: 1 },
  available: 0, batches: 0, batches_finished: 0, generation_requests: 0, created_at: now, estimated_usd: '0', force_refresh: false,
};
const response = <T,>(data: T) => ({ data, status: 200, statusText: 'OK', headers: {}, config: {} });

beforeEach(() => {
  jest.clearAllMocks();
  api.getResearch.mockResolvedValue(response(dashboard()));
  api.generate.mockResolvedValue(response(run));
  api.getRun.mockResolvedValue(response(run));
  api.rebuild.mockResolvedValue(response(dashboard()));
  api.forceRefresh.mockResolvedValue(response(run));
});

it('reads cached results on mount and remount and rebuilds locally on request', async () => {
  const mounted = render(<AIResearchPanel {...scope} />);
  await screen.findByText(/No new OpenAI generation requests/);
  expect(screen.getByRole('button', { name: 'Generate AI Research' })).toBeDisabled();
  expect(screen.getByRole('heading', { name: 'Aggressive but Balanced' })).toBeInTheDocument();
  fireEvent.click(screen.getByText('Research analysis'));
  expect(screen.getByRole('link', { name: 'Match preview' })).toHaveAttribute('href', 'https://example.org/football');
  expect(screen.getByText('Below display threshold')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Regenerate Suggested Lists' }));
  await waitFor(() => expect(api.rebuild).toHaveBeenCalledTimes(1));
  mounted.unmount();
  render(<AIResearchPanel {...scope} />);
  await screen.findByText(/No new OpenAI generation requests/);
  expect(api.generate).not.toHaveBeenCalled();
  expect(api.forceRefresh).not.toHaveBeenCalled();
});

it('queues generation explicitly, polls, and presents completed results', async () => {
  jest.useFakeTimers();
  try {
    api.getResearch.mockResolvedValue(response(dashboard('not_researched')));
    render(<AIResearchPanel {...scope} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Generate AI Research' }));
    await screen.findByText('Run 7 · Queued');
    expect(api.generate).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(api.getResearch).toHaveBeenLastCalledWith(expect.anything(), 7, true));
    const dashboardRequests = api.getResearch.mock.calls.length;
    const progressRequests = api.getRun.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(api.getRun).toHaveBeenCalledTimes(progressRequests + 1);
    expect(api.getResearch).toHaveBeenCalledTimes(dashboardRequests);
    api.getResearch.mockResolvedValue(response(dashboard()));
    api.getRun.mockResolvedValue(response({ ...run, status: 'completed', available: 1, counts: { completed: 1 } }));
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(await screen.findByText('Run 7 · Completed')).toBeInTheDocument();
    expect(api.getResearch).toHaveBeenLastCalledWith(expect.anything(), 7, false);
    expect(api.generate).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

it('requires an explicit second action after presenting the price of a refresh', async () => {
  api.estimateRefresh.mockResolvedValue(response({ version: 1, estimated_usd: '.40', remaining_usd: '1.6', can_refresh: true }));
  render(<AIResearchPanel {...scope} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Force refresh' }));
  const confirm = await screen.findByRole('region', { name: 'Confirm force refresh' });
  expect(within(confirm).getByText(/Estimated cost \$0.400/)).toBeInTheDocument();
  expect(api.forceRefresh).not.toHaveBeenCalled();
  fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm refresh' }));
  await waitFor(() => expect(api.forceRefresh).toHaveBeenCalledWith(1, 1));
});
