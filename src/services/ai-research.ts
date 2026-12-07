import { apiClient, apiGet } from './api/client';

export const categories = {
  aggressive_balanced: 'Aggressive but Balanced',
  high_probability: 'High Probability',
  balanced: 'Balanced',
  high_risk: 'High Risk',
} as const;
export type Category = keyof typeof categories;
export type Scope = { start: string; end: string; leagues: number[]; fixture_ids?: number[] };
export type Cost = number | string;
export type Fixture = {
  id: number; home: { name: string }; away: { name: string };
  league: string | null; league_id: number; kickoff: string;
};
export type Source = { url: string; title: string; evidence: string[] };
export type Claim = { text: string; url: string; external_probability: number | null };
export type Market = {
  market_id: string; label: string; probability: number | null;
  confidence: string; external_agreement: string; evidence_score: number; supported: boolean;
  highlight: string; quote_status: string;
  quote: { decimal: number; bookmaker: string; timestamp: string } | null;
  support: string[]; conflicts: string[]; risks: string[]; reconsideration: string | null;
  statistical_evidence: string[]; integrity_warnings: string[];
  statistical_checks: { rejectReasons?: string[] }; source_urls: string[]; sources?: Source[];
};
export type Research = {
  version: number; researched_at: string; completeness: string; assessment: string; warnings: string[];
  model: string; prompt_version: string;
};
export type Detail = Research & {
  fixture: Fixture; expired: boolean; sources: Source[]; markets: Market[];
  analysis: {
    internal_findings: string[]; supporting_evidence: string[]; conflicting_evidence: string[];
    team_news: Claim[]; external_findings: Claim[];
  };
  versions: { version: number; current: boolean }[];
};
export type Run = {
  id: number; status: string; cached: number; new: number; fixture_ids: number[]; counts: Record<string, number>;
  available: number; batches: number; batches_finished: number; generation_requests: number;
  created_at: string; estimated_usd: Cost; force_refresh: boolean;
};
export type Limits = {
  batch_size: number; max_new_fixtures_per_day: number; max_requests_per_day: number;
  max_web_searches_per_request: number; max_concurrent_requests: number; max_retries: number;
  daily_budget_usd: Cost;
  categories: Record<Category, { size: number; weights: number[] }>;
};
type Usage = {
  day: string; generation_requests: number; retrieval_requests: number; new_fixtures_dispatched: number;
  new_fixtures_completed: number; retries: number; failed: number;
  cache_hits: number; cache_misses: number; cache_hit_rate: number | null;
  web_search_calls: number; input_tokens: number; cached_input_tokens: number; output_tokens: number;
  reasoning_tokens: number; estimated_usd: Cost; reserved_usd: Cost; remaining_usd: Cost;
};
export type Dashboard = {
  selection_limit: number;
  summary: {
    selected: number; cached: number; new: number; active: number; started: number; excluded: number;
    missing_forecasts: number; unresearched: number; requests: number; estimated_usd: Cost | null;
  };
  fixtures: { fixture: Fixture; status: string; has_forecast: boolean; eligible: boolean; error: string;
    forecast_status: 'missing' | 'incomplete' | 'complete'; outdated: string[]; origin: string | null; research: Research | null }[];
  lists: Record<Category, {
    selection_count: number; average_evidence_score: number | null; independence_probability: number | null;
    combined_odds: { decimal: number; bookmaker: string } | null;
    selections: { fixture: Fixture; market: Market; researched_at: string; origin: string; shared: boolean }[];
  }>;
  usage: Usage; limits: Limits; force_refresh_enabled: boolean; generation_available: boolean;
};
export type Performance = {
  selections: number; sample_size: number; priced_sample_size: number;
  accuracy: number | null; brier_score: number | null; flat_stake_roi: number | null; mean_probability: number | null;
};
export type PerformanceReport = {
  overall: Performance;
  market: Record<string, Performance>; league: Record<string, Performance>; probability: Record<string, Performance>;
  confidence: Record<string, Performance>; highlight: Record<string, Performance>; category: Record<string, Performance>;
};
export type RefreshQuote = { version: number; estimated_usd: Cost | null; remaining_usd: Cost; can_refresh: boolean };

const endpoint = 'admin/ai-research/';
export const getResearch = (scope: Scope, run?: number, includeEstimate = true) =>
  apiGet<Dashboard>(endpoint, { params: {
    start: scope.start, end: scope.end, leagues: scope.leagues.join(','),
    fixture_ids: scope.fixture_ids?.join(','), run, estimate: includeEstimate ? undefined : 'false',
  } });
export const getRuns = () => apiGet<{ runs: Run[] }>(endpoint + 'runs/');
export const getRun = (id: number) => apiGet<Run>(endpoint + 'runs/' + id + '/', { params: { compact: 'true' } });
export const generate = (scope: Scope) => apiClient.post<Run>(endpoint + 'runs/', scope);
export const rebuild = (scope: Scope) => apiClient.post<Dashboard>(endpoint + 'lists/', scope);
export const getFixture = (id: number, version?: number) =>
  apiGet<Detail>(endpoint + 'fixtures/' + id + '/', { params: { version } });
export const estimateRefresh = (id: number) =>
  apiGet<RefreshQuote>(endpoint + 'fixtures/' + id + '/refresh/');
export const forceRefresh = (id: number, version: number) =>
  apiClient.post<Run>(endpoint + 'fixtures/' + id + '/refresh/', { confirm: true, version });
export const updateLimits = (limits: Limits) => apiClient.patch(endpoint + 'usage/', limits);
export const getPerformance = () => apiGet<PerformanceReport>(endpoint + 'performance/');
