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
function dashboard(state = 'completed', ids: number[] = []): research.Dashboard {
  const cached = state === 'completed';
  const selected = ids.includes(fixture.id);
  return {
    generation_available: true, force_refresh_enabled: true, selection_limit: 30,
    fixtures: [{ fixture, status: state, research: cached ? entry : null,
      eligible: true, error: '', outdated: [], has_forecast: true, forecast_status: 'complete', origin: cached ? 'cached' : null }],
    summary: { selected: Number(selected), cached: Number(cached && selected), new: Number(!cached && selected),
      active: Number(state === 'queued' && selected), unresearched: Number(!cached && selected),
      started: 0, excluded: 0, missing_forecasts: 0, requests: Number(!cached && selected), estimated_usd: cached ? '0' : '.4' },
    lists: {
      high_probability: empty, balanced: empty, high_risk: empty,
      aggressive_balanced: cached && selected ? { ...empty, selection_count: 1, average_evidence_score: 80, independence_probability: .59,
        selections: [{ fixture, market, researched_at: now, origin: 'cached', shared: false }] } : empty,
    },
    usage: { remaining_usd: '1.6', generation_requests: 0, new_fixtures_dispatched: 0 } as research.Dashboard['usage'],
    limits: { max_requests_per_day: 10, max_new_fixtures_per_day: 30 } as research.Limits,
  };
}
const run: research.Run = {
  id: 7, status: 'queued', cached: 0, new: 1, fixture_ids: [1], counts: { queued: 1 },
  available: 0, batches: 0, batches_finished: 0, generation_requests: 0, created_at: now, estimated_usd: '0', force_refresh: false,
};
const response = <T,>(data: T) => ({ data, status: 200, statusText: 'OK', headers: {}, config: {} });
const mockDashboard = (state = 'completed') => api.getResearch.mockImplementation(
  async selection => response(dashboard(state, selection.fixture_ids)),
);

beforeEach(() => {
  jest.clearAllMocks();
  mockDashboard();
  api.generate.mockResolvedValue(response(run));
  api.getRun.mockResolvedValue(response(run));
  api.rebuild.mockResolvedValue(response(dashboard()));
  api.forceRefresh.mockResolvedValue(response(run));
});

it('reads cached results on mount and remount and rebuilds locally on request', async () => {
  const mounted = render(<AIResearchPanel {...scope} />);
  expect(await screen.findByRole('checkbox', { name: 'Choose Home vs Away' })).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Regenerate Suggested Lists' })).toBeDisabled();
  expect(screen.queryByText('Research analysis')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Choose Home vs Away' }));
  await screen.findByText(/No new OpenAI generation requests/);
  expect(screen.getByRole('button', { name: 'Generate AI Research' })).toBeDisabled();
  expect(screen.getByRole('heading', { name: 'Aggressive but Balanced' })).toBeInTheDocument();
  fireEvent.click(screen.getByText('Research analysis'));
  expect(screen.getByRole('link', { name: 'Match preview' })).toHaveAttribute('href', 'https://example.org/football');
  expect(screen.getByText('Below display threshold')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Regenerate Suggested Lists' }));
  await waitFor(() => expect(api.rebuild).toHaveBeenCalledWith({ ...scope, leagues: [], fixture_ids: [1] }));
  mounted.unmount();
  render(<AIResearchPanel {...scope} />);
  expect(await screen.findByRole('checkbox', { name: 'Choose Home vs Away' })).not.toBeChecked();
  expect(screen.getByText(/Saved AI Research/)).toBeInTheDocument();
  expect(api.generate).not.toHaveBeenCalled();
  expect(api.forceRefresh).not.toHaveBeenCalled();
});

it('queues generation explicitly, polls, and presents completed results', async () => {
  jest.useFakeTimers();
  try {
    mockDashboard('not_researched');
    render(<AIResearchPanel {...scope} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Choose Home vs Away' }));
    await screen.findByText(/excluded from suggested lists until research is saved/);
    expect(api.generate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Generate AI Research' }));
    await screen.findByText('Run 7 · Queued');
    expect(api.generate).toHaveBeenCalledTimes(1);
    expect(api.generate).toHaveBeenCalledWith({ ...scope, leagues: [], fixture_ids: [1] });
    await waitFor(() => expect(api.getResearch).toHaveBeenLastCalledWith(expect.anything(), 7, true));
    const dashboardRequests = api.getResearch.mock.calls.length;
    const progressRequests = api.getRun.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(api.getRun).toHaveBeenCalledTimes(progressRequests + 1);
    expect(api.getResearch).toHaveBeenCalledTimes(dashboardRequests);
    mockDashboard();
    api.getRun.mockResolvedValue(response({ ...run, status: 'completed', available: 1, counts: { completed: 1 } }));
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(await screen.findByText('Run 7 · Completed')).toBeInTheDocument();
    expect(api.getResearch).toHaveBeenLastCalledWith(expect.anything(), 7, false);
    expect(api.generate).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

it('filters the inventory, preserves selection across leagues, and caps select all at the server limit', async () => {
  api.getResearch.mockImplementation(async selection => {
    const data = dashboard('not_researched', selection.fixture_ids);
    data.selection_limit = 2;
    const row = data.fixtures[0];
    data.fixtures = [row, { ...row, fixture: { ...fixture, id: 2, league_id: 140, league: 'Other league', home: { name: 'City' } } },
      { ...row, fixture: { ...fixture, id: 3, home: { name: 'Albion' } } },
      { ...row, fixture: { ...fixture, id: 4, home: { name: 'Rovers' } }, has_forecast: false,
        forecast_status: 'incomplete', status: 'missing_forecast' }];
    return response(data);
  });
  const screenView = render(<AIResearchPanel {...scope} leagues={[39, 140]} />);
  const selectAll = await screen.findByRole('button', { name: 'Select all visible fixtures' });
  expect(selectAll).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Choose Rovers vs Away' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Filter by team'), { target: { value: 'Home' } });
  expect(screen.queryByRole('checkbox', { name: 'Choose City vs Away' })).not.toBeInTheDocument();
  fireEvent.click(selectAll);
  expect(screen.getByText('1 of 2 fixtures selected')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Filter by team'), { target: { value: '' } });
  screenView.rerender(<AIResearchPanel {...scope} leagues={[140]} />);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Choose City vs Away' }));
  expect(screen.getByText('2 of 2 fixtures selected')).toBeInTheDocument();
  screenView.rerender(<AIResearchPanel {...scope} leagues={[39, 140]} />);
  expect(await screen.findByRole('checkbox', { name: 'Choose Home vs Away' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Choose City vs Away' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Choose Albion vs Away' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
  expect(screen.getByText('0 of 2 fixtures selected')).toBeInTheDocument();
  expect(api.generate).not.toHaveBeenCalled();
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
