/* eslint-disable no-empty */
// =============================================================
// File: src/screens/BetAndFixturesScreen.tsx
// (…header comments unchanged…)
// =============================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSelector, useDispatch } from 'react-redux';
import { CircularProgress } from '@mui/material';
import DatePicker from 'react-datepicker';
import 'react-datepicker/dist/react-datepicker.css';
import moment from 'moment';
import Modal from 'react-modal';

import { geFilteredLeaguesAction } from '../../reducers/leagues/leagues.actions';
import { leaguesSelector, LeaguesState } from '../../reducers/leagues/leagues.reducer';
import {
  LeagueDataModel,
  LeaguesFilterModel,
} from '../../models/leagues';
import {
  FixtureDataModel,
  FixturesFilterModel,
  FixturesModel,
} from '../../models/fixtures';
import { getFilteredFixtures, getStoredFixturesByIds } from '../../services/fixtures';
import {
  StandingsModel,
  StandingsDataStandingModel,
} from '../../models/standings-models';
import { getStandingsByLeagueId } from '../../services/standings';
import { betOptions, numberOfSeasonsBack } from '../../variables/variables';
import { betOptionModel } from '../../models/bet-option-model';
import { toMomentDate } from '../../helpers/dateTimeHelper';
import { getH2HFixtures, getLastFiveTeamFixtures } from '../../prediction-functions/shared-functions';
import { fuzzyScore } from '../../helpers/fuzzy-search';
import {
  FixturePrediction,
  MarketId,
  buildPaperSelections,
  readPaperRecord,
  writePaperRecord,
  appendPaperSelections,
  settlePaperRecord,
} from '../../prediction-engine';
import type { MarketOdds, MarketValue, PaperSelection } from '../../prediction-engine';
import { PremiumRequiredError, SessionExpiredError, SignInRequiredError } from '../../services/api/client';
import { describeFailure } from '../../services/api/failures';
import { useAuth } from '../../services/auth/AuthProvider';
import AIResearchPanel from '../admin/AIResearchPanel';
import { getMe, isAccessActive, predictionHorizonOf } from '../../services/access';
import type { MeResponse } from '../../services/access/types';
import { getPredictionsByFixture, getHighlightLevels, getPredictionWorkspace, getCurrentPredictionWorkspace, savePredictionWorkspace, clearPredictionWorkspace, SavedPredictionLeague, MarketHighlight, PredictionEnvelopeRow } from '../../services/predictions';
import { usePremiumRedirect } from '../../hooks/usePremiumRedirect';
import { marketDisplayLabel } from '../../services/predictions/market-label';
import { FORECAST_HIGHLIGHTS, ForecastId, LEGACY_FORECAST_IDS, forecastProbability, visibleForecastPrediction } from '../../config/forecast-highlights';
import { ProbabilityTrack } from './ProbabilityTrack';
import { ForecastHighlight } from './ForecastHighlight';
import ForecastFilters, { filterMarkets, isHighlighted, marketFilterLabel } from './ForecastFilters';
import type { FilterMarket, FixtureFilter } from './ForecastFilters';
import { PredictionLoader, WorkspaceRestoreLoader } from './PredictionLoader';
import prepareLeagueForecasts from './prepareLeagueForecasts';
import { SuggestedBetList } from './SuggestedBetList';
import { CountryIndicator, LeagueOption } from './LeagueOption';
import { LeagueLoadErrors, LeagueLoadFailure } from './LeagueLoadErrors';
import { readPredictionsCache, writePredictionsCache, clearPredictionsCache, predictionWorkspaceDay, PREDICTION_CACHE_TTL, PredictionsCacheItem } from '../../services/prediction-cache';

Modal.setAppElement('#root');

// ======= Published-forecast helpers =======
// Django serves forecasts that were generated and stored server-side by the
// private prediction engine. The browser never computes a forecast itself; it
// only reads `Prediction.output`, which has the same shape as `FixturePrediction`
// because both come from the same engine source.
type DeskForecast = FixturePrediction & { isActionable?: boolean };

const hasUpcomingKickoff = ({ fixture }: DeskForecast) => fixture.fixture.timestamp * 1000 > Date.now()
  && ['NS', 'TBD'].includes(fixture.fixture.status.short);

const predictionRowToFixturePrediction = (row?: PredictionEnvelopeRow): DeskForecast | null => {
  const output = row?.output as unknown as FixturePrediction | undefined;
  if (!output || typeof output !== 'object' || !output.fixture?.fixture?.id) return null;
  const current = row?.fixture;
  return {
    ...output,
    // Older saved rows can identify the model on the envelope alone.
    dataQuality: { ...output.dataQuality, modelMode: row?.statistical_model_id ?? output.dataQuality?.modelMode },
    isActionable: row?.is_actionable,
    // Preserve the model output and use the current kickoff, status and score
    // for display and pre-match eligibility.
    fixture: current?.fixture ? {
      ...output.fixture,
      fixture: current.fixture,
      goals: current.goals ?? output.fixture.goals,
      score: current.score ?? output.fixture.score,
    } : output.fixture,
  };
};

/** Turn an API failure into an explicit, non-misleading message. */
const describePredictionsFailure = (error: unknown) => {
  if (error instanceof SignInRequiredError) return 'Sign in is required to view forecasts.';
  if (error instanceof SessionExpiredError) return 'Your session has expired. Please sign in again.';
  if (error instanceof PremiumRequiredError) return 'An active prediction pass is required to view statistical forecasts.';
  return error instanceof Error ? error.message : 'Forecasts could not be loaded.';
};


// ======= Config =======
const MAX_BATCH = 4;
const COOLDOWN_MS = 60_000; // 1 minute
const STANDINGS_CACHE_KEY = 'standingsCache_v2';
const FAVORITES_CACHE_KEY = 'favoritePredictions_v1';
const STATISTICAL_PICKS_KEY = 'statisticalPicks_v1';
const POPULAR_LEAGUE_IDS_KEY = 'popularLeagueIds_v1';
const PREDICTIONS_CACHE_TTL = PREDICTION_CACHE_TTL;
const STANDINGS_CACHE_TTL = 1000 * 60 * 60 * 6; // 6 hours
const PREDICTION_MODE_KEY = 'predictionMode_v1';

type PredictionMode = 'legacy' | 'statistical' | 'ai_research';

const readPredictionMode = (): PredictionMode => {
  try {
    const mode = localStorage.getItem(PREDICTION_MODE_KEY);
    return mode === 'legacy' || mode === 'ai_research' ? mode : 'statistical';
  } catch {
    return 'statistical';
  }
};

const MIN_SEASON_EXISTING_THRESHOLD = 10;

const DEFAULT_POPULAR_LEAGUE_IDS = [39, 140, 135, 203, 88, 144, 179, 40, 79, 136, 218, 94];

const PRIORITY_COUNTRIES = [
  'england',
  'france',
  'spain',
  'netherlands',
  'germany',
  'italy',
  'turkey',
  'belgium',
];

const PRIORITY_LEAGUE_TERMS = [
  'premier league',
  'championship',
  'league one',
  'league two',
  'ligue 1',
  'ligue 2',
  'la liga',
  'segunda',
  'eredivisie',
  'eerste divisie',
  'bundesliga',
  '2. bundesliga',
  'serie a',
  'serie b',
  'super lig',
  '1. lig',
  'pro league',
  'jupiler',
  'challenger pro',
];

const normalizeText = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const getTokenMatchRatio = (query: string, target: string) => {
  const queryTokens = normalizeText(query).split(' ').filter(Boolean);
  if (queryTokens.length === 0) {
    return 0;
  }

  const normalizedTarget = normalizeText(target);
  const matchedTokens = queryTokens.filter((token) => normalizedTarget.includes(token));
  return matchedTokens.length / queryTokens.length;
};

const smartMatchScore = (query: string, target: string) => {
  const normalizedQuery = normalizeText(query);
  const normalizedTarget = normalizeText(target);

  if (!normalizedQuery) {
    return 1;
  }

  if (normalizedTarget.includes(normalizedQuery)) {
    return 1;
  }

  const tokenRatio = getTokenMatchRatio(normalizedQuery, normalizedTarget);
  if (tokenRatio === 1) {
    return 0.9;
  }

  return Math.max(tokenRatio * 0.75, fuzzyScore(normalizedQuery, normalizedTarget));
};

// ======= Cache shapes =======
interface StandingsCacheItem {
  leagueId: number;
  season: number;
  data: StandingsModel;
  ts: number;
}
interface StandingsCacheShape { items: StandingsCacheItem[] }

interface FavoritePredictionItem {
  fixtureId: number;
  optionId: number;
  savedAt: number;
  fixtureDate: string;
  leagueName: string;
  leagueCountry: string;
  homeTeamName: string;
  homeTeamLogo: string;
  awayTeamName: string;
  awayTeamLogo: string;
  optionName: string;
  optionShortName: string;
  optionDescription: string;
}

// ======= Utility: Cache helpers =======
const safeParse = <T,>(raw: string | null): T | null => {
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
};

const readStandingsCache = (): StandingsCacheShape =>
  safeParse<StandingsCacheShape>(localStorage.getItem(STANDINGS_CACHE_KEY)) || { items: [] };
const writeStandingsCache = (shape: StandingsCacheShape) => {
  try { localStorage.setItem(STANDINGS_CACHE_KEY, JSON.stringify(shape)); } catch {}
};

const readFavoritesCache = (): FavoritePredictionItem[] =>
  safeParse<FavoritePredictionItem[]>(localStorage.getItem(FAVORITES_CACHE_KEY)) || [];

const readStatisticalPickKeys = (): string[] => {
  const parsed = safeParse<string[]>(localStorage.getItem(STATISTICAL_PICKS_KEY));
  return Array.isArray(parsed) ? parsed.filter((key) => typeof key === 'string') : [];
};

const writeFavoritesCache = (items: FavoritePredictionItem[]) => {
  try { localStorage.setItem(FAVORITES_CACHE_KEY, JSON.stringify(items)); } catch {}
};

const readPopularLeagueIds = (): number[] => {
  const parsed = safeParse<number[]>(localStorage.getItem(POPULAR_LEAGUE_IDS_KEY));
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return DEFAULT_POPULAR_LEAGUE_IDS;
  }

  return parsed
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);
};

const cacheKeyMatch = (
  it: PredictionsCacheItem,
  leagueId: number,
  season: number,
  from: string,
  to: string,
  optionIds: number[]
) => {
  if (it.leagueId !== leagueId || it.season !== season) return false;
  if (it.from !== from || it.to !== to) return false;
  const a = [...it.optionIds].sort((x,y) => x-y);
  const b = [...optionIds].sort((x,y) => x-y);
  return a.length === b.length && a.every((v, i) => v === b[i]);
};

// ======= Country group UI =======
// (CountrySection component unchanged)
// ======= Country group UI =======

type CountrySectionProps = {
  country: string;
  leagues: LeagueDataModel[];
  isOpenDefault?: boolean;
  selectionLocked: boolean;
  atLimit: boolean;
  isSelected: (id: number) => boolean;
  savedStatus: (id: number) => string | null;
  onToggle: (league: LeagueDataModel, checked?: boolean) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
};

const CountrySection: React.FC<CountrySectionProps> = ({
  country,
  leagues,
  isOpenDefault = false,
  isSelected,
  selectionLocked,
  atLimit,
  savedStatus,
  onToggle,
  onSelectAll,
  onClearAll,
}) => {
  const [open, setOpen] = useState(isOpenDefault);
  const selectedCount = leagues.filter((l) => isSelected(l.league.id)).length;
  return (
    <div className="border-b border-slate-700 last:border-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}
        className="flex min-h-[48px] w-full items-center gap-3 px-3 py-2 text-left hover:bg-slate-800">
        <CountryIndicator country={leagues[0].country} />
        <span className="flex-1 text-sm font-bold">{country}</span>
        <span className="text-xs text-slate-300">{selectedCount ? `${selectedCount} selected` : `${leagues.length} leagues`}</span>
        <span aria-hidden="true" className={open ? 'rotate-180' : ''}>⌄</span>
      </button>
      {open && (
        <div className="space-y-2 px-3 pb-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={selectionLocked || atLimit || selectedCount === leagues.length} onClick={onSelectAll}
              className="min-h-[44px] rounded-lg border border-slate-600 px-3 text-xs font-semibold disabled:opacity-50">Select all up to limit</button>
            <button type="button" disabled={selectionLocked || !selectedCount} onClick={onClearAll}
              className="min-h-[44px] rounded-lg border border-slate-600 px-3 text-xs font-semibold disabled:opacity-50">Clear country selection</button>
          </div>
          {leagues.map(league => (
            <LeagueOption key={league.league.id} league={league} selected={isSelected(league.league.id)}
              disabled={selectionLocked || (atLimit && !isSelected(league.league.id))}
              savedStatus={savedStatus(league.league.id)} onToggle={() => onToggle(league)} />
          ))}
        </div>
      )}
    </div>
  );
};

// ======= Mini components for modal =======

const FixtureRowCompact: React.FC<{ fixture: FixtureDataModel }> = ({ fixture }) => {
  return (
    <div className="flex items-center justify-between rounded-lg border border-slate-700/60 bg-slate-900 p-2">
      <div className="flex w-1/2 items-center gap-2">
        <img src={fixture.teams.home.logo} alt={fixture.teams.home.name} className="h-4 w-4" />
        <span className="truncate text-xs text-slate-100">{fixture.teams.home.name}</span>
      </div>
      <div className="text-[11px] text-slate-300">
        {toMomentDate(fixture.fixture.date).format('DD MMM, HH:mm')}
      </div>
      <div className="flex w-1/2 items-center gap-2 text-slate-300">
        {fixture.score.fulltime.home} - {fixture.score.fulltime.away}
      </div>
      <div className="flex w-1/2 items-center justify-end gap-2">
        <span className="truncate text-xs text-slate-100">{fixture.teams.away.name}</span>
        <img src={fixture.teams.away.logo} alt={fixture.teams.away.name} className="h-4 w-4" />
      </div>
    </div>
  );
};

const StandingsHeader: React.FC = () => (
  <div className="grid grid-cols-10 gap-2 rounded-lg bg-slate-800 p-2 text-[11px] font-semibold text-slate-200">
    <span className="text-center">#</span>
    <span className="col-span-3">Team</span>
    <span className="text-center">MP</span>
    <span className="text-center">W</span>
    <span className="text-center">D</span>
    <span className="text-center">L</span>
    <span className="text-center">GF</span>
    <span className="text-center">GA</span>
    <span className="text-center">GD</span>
    <span className="text-center">Pts</span>
  </div>
);

const StandingsRow: React.FC<{ s: StandingsDataStandingModel }> = ({ s }) => (
  <div className="grid grid-cols-10 items-center gap-2 rounded-lg border-b border-slate-700/40 p-2 text-[11px] text-slate-300">
    <span className="text-center">{s.rank}</span>
    <div className="col-span-3 flex items-center gap-2">
      <img src={s.team.logo} className="h-4 w-4" />
      <span className="truncate text-slate-100">{s.team.name}</span>
    </div>
    <span className="text-center">{s.all.played}</span>
    <span className="text-center">{s.all.win}</span>
    <span className="text-center">{s.all.draw}</span>
    <span className="text-center">{s.all.lose}</span>
    <span className="text-center">{s.all.goals.for}</span>
    <span className="text-center">{s.all.goals.against}</span>
    <span className="text-center">{s.all.goals.for - s.all.goals.against}</span>
    <span className="text-center font-semibold text-slate-100">{s.points}</span>
  </div>
);


// ======= Mini components for modal =======
// (FixtureRowCompact, StandingsHeader, StandingsRow unchanged)

// ======= Engine prediction panel =======

const pct = (value: number, decimals = 0) =>
  `${(value * 100).toFixed(decimals)}%`;

export const EnginePredictionPanel: React.FC<{
  prediction: FixturePrediction;
  highlights?: Record<string, MarketHighlight>;
  additionalFrontendPredictionFilters?: boolean;
  highlightsLoading?: boolean;
  savedOnly?: boolean;
  oddsMessage?: string;
  onCaptureOdds: (prediction: FixturePrediction) => Promise<string>;
}> = ({ prediction: sourcePrediction, highlights, additionalFrontendPredictionFilters, highlightsLoading, savedOnly, oddsMessage, onCaptureOdds }) => {
  const prediction = visibleForecastPrediction(sourcePrediction);
  const [capturingOdds, setCapturingOdds] = useState(false);
  const [captureMessage, setCaptureMessage] = useState('');
  const { probabilities, dataQuality } = prediction;

  const firstMarkets: ForecastId[] = [
    'home_win', 'draw', 'away_win', 'home_or_draw', 'away_or_draw',
    'btts_yes', 'over_1_5', 'over_2_5', 'under_3_5',
    'home_over_0_5', 'away_over_0_5', 'home_over_1_5', 'away_over_1_5',
  ];
  const forecastIds = [...firstMarkets, ...(Object.keys(FORECAST_HIGHLIGHTS) as ForecastId[]).filter(id => !firstMarkets.includes(id))];
  const hasSuggestions = forecastIds.some(id => highlights?.[id] && highlights[id].level !== 'none');

  const renderMarket = (marketId: ForecastId) => {
    const marketHighlight = highlights?.[marketId];
    const market = prediction.markets.find(entry => entry.marketId === marketId);
    const preference = marketHighlight?.preference;
    // The saved forecast contains the probabilities. The server annotates them
    // with qualification levels independently of this initial rendering.
    const probability = marketHighlight ? marketHighlight.probability ?? undefined : forecastProbability(prediction, marketId);
    const label = marketDisplayLabel(marketId, preference?.label ?? FORECAST_HIGHLIGHTS[marketId].label);
    const isRange = preference?.isRange ?? Boolean('range' in FORECAST_HIGHLIGHTS[marketId]);
    const meaning = preference?.meaning ?? FORECAST_HIGHLIGHTS[marketId].meaning;
    const validated = dataQuality.validatedMarkets.includes(marketId as MarketId);
    const weak = dataQuality.weakMarkets.includes(marketId as MarketId);
    return (
      <div key={marketId} role="group" aria-label={marketId === 'total_0_3' ? 'Base scoreline model' : label} className={`min-w-0 rounded-lg border bg-[#0d1626] p-3 ${marketHighlight?.level === 'strong'
        ? 'border-emerald-300/60' : marketHighlight?.level === 'suggested' ? 'border-cyan-400/45' : 'border-slate-700'}`} title={meaning}>
        <div className="flex items-center justify-between gap-1">
          <span className="break-words text-sm font-semibold text-slate-200">{marketId === 'total_0_3' ? 'Base scoreline model' : label}</span>
          {validated && (
            <span title="Positive skill in the earlier evaluation only; later EPL goal-market results were weaker. Profitability unproven." className="shrink-0 rounded bg-emerald-500/20 px-1 text-[8px] font-semibold text-emerald-200">✓</span>
          )}
          {!validated && weak && (
            <span title="Weak or unvalidated edge over a simple baseline" className="shrink-0 rounded bg-amber-500/20 px-1 text-[8px] font-semibold text-amber-200">~</span>
          )}
        </div>
        <div className="mt-1 text-sm font-bold tabular-nums text-emerald-200">{probability === undefined ? (highlightsLoading ? 'Loading probability…' : 'Probability unavailable') : pct(probability)}</div>
        <ProbabilityTrack value={probability} />
        {marketHighlight?.rangeProbabilities && <p className="mt-1 text-xs text-slate-300">
          Below range {pct(marketHighlight.rangeProbabilities.below)} · Above range {pct(marketHighlight.rangeProbabilities.above)}
        </p>}
        {preference && <ForecastHighlight probability={probability} preference={{ ...preference, label }} progressive={marketId === 'btts_yes'} level={marketHighlight?.level}
          note={marketHighlight?.impliedBy?.length ? `Qualified using ${marketHighlight.impliedBy
            .map(id => marketDisplayLabel(id, FORECAST_HIGHLIGHTS[id as ForecastId]?.label)).join(' and ')}.` : undefined} />}
        {marketHighlight?.forecastOnly && <p className="mt-1 text-xs text-amber-200">
          {market?.decimalOdds == null ? 'Forecast only · odds unavailable'
            : market.oddsStale ? 'Forecast only · odds need refreshing'
              : 'Forecast only · price checks failed'}
        </p>}
        {isRange && marketId !== 'total_0_3' && <p className="mt-1 text-xs text-slate-400">{meaning}</p>}
        {isRange && <div className="mt-1 text-xs text-slate-400">Base scoreline model: sum of matching outcomes in the complete normalized grid; separate from prior-blended totals.</div>}
        {marketId === 'under_3_5' && <details className="mt-2 border-t border-slate-700">
          <summary className="min-h-[44px] cursor-pointer py-3 text-xs font-semibold text-slate-300">Base scoreline estimate</summary>
          {renderMarket('total_0_3')}
        </details>}
      </div>
    );
  };

  return (
    <div className="space-y-3 rounded-xl border border-slate-700 bg-[#111c2e] p-3 sm:p-4">
      <div>
        <h4 className="text-sm font-bold text-white">Model probabilities</h4>
        <p className="mt-1 text-xs leading-relaxed text-slate-300">Each percentage estimates the chance of that match outcome. Results can differ from the model’s forecast.</p>
      </div>
      <div role="group" aria-label="Primary model probabilities" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {firstMarkets.map(renderMarket)}
      </div>
      <details className="rounded-lg border border-slate-700">
        <summary className="cursor-pointer px-3 py-3 text-sm font-bold text-emerald-200">More prediction options
          {forecastIds.some(id => !firstMarkets.includes(id) && id !== 'total_0_3' && highlights?.[id] && highlights[id].level !== 'none') &&
            <span className="ml-2 rounded-full border border-cyan-400/40 px-2 py-0.5 text-xs text-cyan-100">Highlights available</span>}
        </summary>
        <div className="grid gap-2 px-3 pb-3 sm:grid-cols-2 xl:grid-cols-3">
          {forecastIds.slice(firstMarkets.length).filter(id => id !== 'total_0_3').map(renderMarket)}
        </div>
      </details>
      {highlights && !hasSuggestions && <p role="status" className="text-xs text-slate-300">
        {additionalFrontendPredictionFilters === false
          ? 'The prediction engine qualified no markets for this fixture.'
          : 'No forecasts meet the configured suggestion thresholds.'}
      </p>}
      <details className="rounded-lg border border-slate-700">
        <summary className="cursor-pointer px-3 py-3 text-sm font-bold text-slate-200">Model and data notes</summary>
        <div className="space-y-2 px-3 pb-3 text-xs leading-relaxed text-slate-300">
          <p>Base expected goals: home {probabilities.expectedGoals.home.toFixed(2)}, away {probabilities.expectedGoals.away.toFixed(2)}.</p>
          <p>Match samples: home {dataQuality.homeSampleSize}, away {dataQuality.awaySampleSize}.</p>
          <p>Suggestion thresholds govern which options are highlighted. The percentages describe individual match outcomes.</p>
          <p>✓ Earlier baseline study only · ~ Weak or unvalidated · Goal model: {dataQuality.goalModel}</p>
          {dataQuality.goalModel === 'prior-blended' && <p>Both teams to score and standard goal totals use the prior-blended goal model. Match result and team-to-score estimates use the base expected goals above.</p>}
        </div>
      </details>

      {!savedOnly && <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={capturingOdds || prediction.fixture.fixture.timestamp * 1000 <= Date.now()}
          onClick={async () => {
            setCapturingOdds(true);
            setCaptureMessage('');
            try {
              setCaptureMessage(await onCaptureOdds(prediction));
            } catch (error) {
              setCaptureMessage(error instanceof Error ? error.message : 'Odds capture failed.');
            } finally {
              setCapturingOdds(false);
            }
          }}
          className="rounded border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 text-[10px] font-semibold text-cyan-100 disabled:cursor-not-allowed disabled:opacity-50"
          title={dataQuality.oddsAvailable ? 'Refresh current odds and update the pending paper snapshot' : 'Capture current odds and this model snapshot before kickoff'}
        >
          {capturingOdds ? 'Capturing…' : dataQuality.oddsAvailable ? 'Refresh odds snapshot' : 'Capture pre-match odds'}
        </button>
        {captureMessage && <span className="text-[10px] text-slate-300">{captureMessage}</span>}
      </div>}

      {!savedOnly && oddsMessage && <p className="mt-1 text-[10px] text-slate-400">{oddsMessage}</p>}

      {dataQuality.warnings.length > 0 && (
        <div className="mt-1 text-[10px] text-amber-200/80">
          {dataQuality.warnings.slice(0, 2).map((warning, index) => (
            <div key={index}>⚠ {warning}</div>
          ))}
        </div>
      )}
    </div>
  );
};

// ======= Main Screen =======

const BetAndFixturesScreen: React.FC = () => {
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const update = () => setNowTick(Date.now());
    const tick = window.setInterval(update, 500);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener('focus', update);
    };
  }, []);
  const workspaceDay = predictionWorkspaceDay(nowTick);
  return <PredictionDesk key={workspaceDay} workspaceDay={workspaceDay} nowTick={nowTick} />;
};

const PredictionDesk: React.FC<{ workspaceDay: string; nowTick: number }> = ({ workspaceDay, nowTick }) => {
  const { leagues, isLoadingLeagues }: LeaguesState = useSelector(leaguesSelector);
  const dispatch = useDispatch() as (action: unknown) => unknown;
  // Reads and predictions require a signed-in Firebase user. Signing in is handled
  // by the navbar control; this screen only reflects the resulting state.
  const { user, initialising } = useAuth();
  const signedIn = Boolean(user);
  const redirectToAccessPass = usePremiumRedirect();

  // Statistical forecasts are server-generated and premium. `hasPredictionAccess`
  // is read fresh from `/me/` (the only entitlement truth) whenever the user signs
  // in; `null` means "not checked yet", so the UI never assumes access by default.
  const [me, setMe] = useState<MeResponse | null>(null);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [savedLeagues, setSavedLeagues] = useState<SavedPredictionLeague[]>([]);
  const [clearingPredictions, setClearingPredictions] = useState(false);
  const workspaceOwnerRef = useRef<string | null>(null);
  const adoptedRangeRef = useRef<{ owner: string; from: string; to: string }>();
  const [restoredBatch, setRestoredBatch] = useState<{ owner: string; ids: number[] }>();
  const selectionEditedRef = useRef(false);
  const restoredSelectionOwnerRef = useRef<string>();
  const accountRef = useRef(user?.uid);
  accountRef.current = user?.uid;
  useEffect(() => {
    setMe(null);
    if (initialising || !user) {
      return;
    }
    let cancelled = false;
    getMe().then((response) => {
      if (!cancelled) setMe(response.data);
    }).catch((error) => {
      if (!cancelled) setWorkspaceError(describePredictionsFailure(error));
    });
    return () => { cancelled = true; };
  }, [user?.uid, initialising, restoreAttempt]);

  const [leaguesFilters] = useState<LeaguesFilterModel>({ current: true, type: 'League' });
  const [allLeagues, setAllLeagues] = useState<LeagueDataModel[] | null>(null);
  const leagueCatalogRef = useRef(allLeagues);
  leagueCatalogRef.current = allLeagues;

  // Search (debounced)
  const leagueSearchRef = useRef<HTMLInputElement>(null);
  const [batchFeedback, setBatchFeedback] = useState<{
    owner: string | undefined; mode: PredictionMode; window: string; fixtures: number; partial: boolean;
  } | null>(null);
  const [rawSearch, setRawSearch] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const popularLeagueIds = useMemo(() => readPopularLeagueIds(), []);
  useEffect(() => {
    const id = window.setTimeout(() => setSearchQuery(rawSearch), 150);
    return () => window.clearTimeout(id);
  }, [rawSearch]);

  const [cacheReady, setCacheReady] = useState(false);
  const initialCacheRestored = useRef(false);
  const highlightsRequestIdRef = useRef(0);

  // Selection
  const [selectedBatch, setSelectedBatch] = useState<LeagueDataModel[]>([]);
  const [showPredictionGuide, setShowPredictionGuide] = useState(() => {
    try {
      return sessionStorage.getItem('predictxi_prediction_guide_dismissed') !== 'true';
    } catch {
      return true;
    }
  });

  // Fixtures & predictions
  const [allFixtures, setAllFixtures] = useState<FixtureDataModel[]>([]);
  const [futureFixtures, setFutureFixtures] = useState<FixtureDataModel[]>([]);
  const [currentFixtures, setCurrentFixtures] = useState<FixtureDataModel[]>([]);
  const [predictedFixtures, setPredictedFixtures] = useState<{ fixtures: FixtureDataModel[]; option: betOptionModel; }[]>([]);
  const [groupedData, setGroupedData] = useState<Record<number, betOptionModel[]>>({});
  const [enginePredictions, setEnginePredictions] = useState<Record<number, DeskForecast>>({});
  const [highlightResult, setHighlightResult] = useState<{
    predictions: FixturePrediction[];
    matches: Record<number, Record<string, MarketHighlight>>;
    additionalFrontendPredictionFilters?: boolean;
    error?: string;
  }>();
  const [highlightAttempt, setHighlightAttempt] = useState(0);
  const [suggestionAttempt, setSuggestionAttempt] = useState(0);
  const [currentSuggestions, setCurrentSuggestions] = useState<{
    forecasts: DeskForecast[]; predictions: FixturePrediction[]; error?: string;
  }>();
  const [oddsLoadMessages, setOddsLoadMessages] = useState<Record<number, string>>({});
  const [paperSelections, setPaperSelections] = useState<PaperSelection[]>(() => readPaperRecord().selections);
  const [selectedStatisticalPickKeys, setSelectedStatisticalPickKeys] = useState<string[]>(readStatisticalPickKeys);
  const [fixtureLoadWarnings, setFixtureLoadWarnings] = useState<string[]>([]);
  const [failedLeagueLoads, setFailedLeagueLoads] = useState<Record<number, LeagueLoadFailure>>({});
  const [retryingLeagueIds, setRetryingLeagueIds] = useState<number[]>([]);
  const [favoritePredictions, setFavoritePredictions] = useState<FavoritePredictionItem[]>(() => readFavoritesCache());
  const [isLeaguesByCountryCollapsed, setIsLeaguesByCountryCollapsed] = useState(true);
  const [isBetOptionsCollapsed, setIsBetOptionsCollapsed] = useState(true);
  const [expandedForecasts, setExpandedForecasts] = useState<Record<string, boolean>>({});
  const [fixtureFilter, setFixtureFilter] = useState<FixtureFilter>('all');

  useEffect(() => { setFixtureFilter('all'); }, [user?.uid]);

  const [selectedOptions, setSelectedOptions] = useState<betOptionModel[]>(betOptions);
  const [requestedMode, setPredictionMode] = useState<PredictionMode>(readPredictionMode);
  const aiResearchAvailable = Boolean(user && me?.firebase_uid === user.uid && me.is_admin && me.ai_research_enabled);
  const aiResearchActive = aiResearchAvailable && requestedMode === 'ai_research';
  const predictionMode = requestedMode === 'legacy' ? 'legacy' : 'statistical';
  const predictionModels: PredictionMode[] = aiResearchAvailable
    ? ['statistical', 'legacy', 'ai_research'] : ['statistical', 'legacy'];

  const changePredictionMode = (mode: PredictionMode) => {
    setPredictionMode(mode);
    try {
      localStorage.setItem(PREDICTION_MODE_KEY, mode);
    } catch {
      // Keep the in-memory mode if browser storage is unavailable.
    }
  };

  const toggleStatisticalPick = (fixtureId: number, market: MarketValue) => {
    const key = `${fixtureId}:${market.marketId}`;
    const next = selectedStatisticalPickKeys.includes(key)
      ? selectedStatisticalPickKeys.filter((existing) => existing !== key)
      : [...selectedStatisticalPickKeys, key];
    setSelectedStatisticalPickKeys(next);
    try {
      localStorage.setItem(STATISTICAL_PICKS_KEY, JSON.stringify(next));
    } catch {
      // The in-memory shortlist still works if storage is unavailable.
    }
  };

  // Date range
  const [fromDate, setFromDate] = useState(() => new Date(`${workspaceDay}T00:00:00`));
  const [toDate, setToDate] = useState(() => new Date(`${workspaceDay}T00:00:00`));

  // Cooldown
  const [lastBetAt, setLastBetAt] = useState<number | null>(null);
  const hasPredictionAccess = me === null ? null : isAccessActive(me, nowTick);
  const predictionDeadline = useMemo(() => predictionHorizonOf(me), [me]);
  const lastPredictionDay = hasPredictionAccess && predictionDeadline !== null
    ? predictionWorkspaceDay(predictionDeadline - 1) : null;
  const maxPredictionDate = lastPredictionDay ? new Date(`${lastPredictionDay}T00:00:00`) : undefined;
  useEffect(() => {
    if (lastPredictionDay === null) return;
    const lastDay = new Date(`${lastPredictionDay}T00:00:00`);
    if (moment(fromDate).isAfter(lastDay, 'day')) setFromDate(lastDay);
    if (moment(toDate).isAfter(lastDay, 'day')) setToDate(lastDay);
  }, [lastPredictionDay, fromDate, toDate]);

  // Modal & standings
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedFixtureRow, setSelectedFixtureRow] = useState<FixtureDataModel | null>(null);
  const [fixtureTeamsStandings, setFixtureTeamsStandings] = useState<StandingsDataStandingModel[] | null>(null);

  const [leaguesStandings, setLeaguesStandings] = useState<StandingsModel[]>([]);

  useEffect(() => {
    writeFavoritesCache(favoritePredictions);
  }, [favoritePredictions]);

  const [leagueLoadFailed, setLeagueLoadFailed] = useState(false);
  const [leagueLoadAttempt, setLeagueLoadAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLeagueLoadFailed(false);
    void Promise.resolve(dispatch(geFilteredLeaguesAction(leaguesFilters))).catch(() => {
      if (active) setLeagueLoadFailed(true);
    });
    return () => { active = false; };
  }, [dispatch, leaguesFilters, leagueLoadAttempt]);

  useEffect(() => {
    const data = leagues?.response?.map((l: LeagueDataModel) => new LeagueDataModel(l));
    if (data && data.length) {
      const filtered = data.filter(l => (l.league?.type || '').toLowerCase() === 'league');
      setAllLeagues(filtered);
    }
  }, [JSON.stringify(leagues)]);

  // Group by country
  const groupedByCountry = useMemo(() => {
    const map = new Map<string, LeagueDataModel[]>();
    (allLeagues || []).forEach((l) => {
      const key = l?.country?.name || 'Unknown';
      if (!map.has(key)) map.set(key, []);
      map.get(key)?.push(l);
    });
    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([country, leagues]) => [country, leagues.sort((x, y) => x.league.name.localeCompare(y.league.name))] as const);
  }, [allLeagues]);

  // Local search
  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return groupedByCountry;
    const COUNTRY_THRESHOLD = 0.42;
    const LEAGUE_THRESHOLD = 0.4;

    const rankLeague = (query: string, country: string, leagueName: string) =>
      smartMatchScore(query, `${leagueName} ${country}`);
  
    return groupedByCountry
      .map(([country, leagues]) => {
        const countryScore = smartMatchScore(q, country);
  
        if (countryScore >= COUNTRY_THRESHOLD) {
          // if country matches well, keep all its leagues
          return { country, leagues, score: countryScore };
        }
  
        const scoredLeagues = leagues
          .map(l => ({ l, score: rankLeague(q, country, l.league.name) }))
          .filter(x => x.score >= LEAGUE_THRESHOLD)
          .sort((a, b) => b.score - a.score)
          .map(x => x.l);
  
        const bestLeagueScore = scoredLeagues.length
          ? rankLeague(q, country, scoredLeagues[0].league.name)
          : 0;
  
        return { country, leagues: scoredLeagues, score: bestLeagueScore };
      })
      .filter(x => x.leagues.length > 0)
      .sort((a, b) => b.score - a.score)
      .map(x => [x.country, x.leagues] as const);
  
  }, [groupedByCountry, searchQuery]);

  const popularLeagues = useMemo(() => {
    const leaguesPool = allLeagues || [];
    if (leaguesPool.length === 0) {
      return [] as LeagueDataModel[];
    }

    const byConfiguredIds = popularLeagueIds
      .map((leagueId) => leaguesPool.find((league) => league.league.id === leagueId))
      .filter((league): league is LeagueDataModel => Boolean(league));

    if (byConfiguredIds.length > 0) {
      return byConfiguredIds;
    }

    const byPriorityCountry = leaguesPool.filter((league) =>
      PRIORITY_COUNTRIES.includes(normalizeText(league.country?.name || ''))
    );

    const byPriorityLeague = byPriorityCountry.filter((league) => {
      const normalizedLeagueName = normalizeText(league.league?.name || '');
      return PRIORITY_LEAGUE_TERMS.some((term) => normalizedLeagueName.includes(term));
    });

    const ordered = byPriorityLeague.length > 0 ? byPriorityLeague : byPriorityCountry;
    const seen = new Set<number>();

    return ordered.filter((league) => {
      if (seen.has(league.league.id)) {
        return false;
      }
      seen.add(league.league.id);
      return true;
    }).slice(0, 14);
  }, [allLeagues, popularLeagueIds]);

  const predictionRangeLabel = useMemo(
    () => `${moment(fromDate).format('DD MMM YYYY')} - ${moment(toDate).format('DD MMM YYYY')}`,
    [fromDate, toDate]
  );

  const quickSearchLeagues = useMemo(() => {
    if (!searchQuery.trim()) {
      return [] as LeagueDataModel[];
    }

    const flattened = filteredGroups.flatMap(([, leagues]) => leagues);
    const uniqueById = new Map<number, LeagueDataModel>();
    flattened.forEach((league) => {
      if (!uniqueById.has(league.league.id)) {
        uniqueById.set(league.league.id, league);
      }
    });

    return Array.from(uniqueById.values()).slice(0, 10);
  }, [filteredGroups, searchQuery]);
  

  // Selection helpers
  const isSelected = (id: number) => selectedBatch.some((l) => l.league.id === id);
  const savedStatus = (id: number): string | null => {
    if (predictionMode !== 'statistical') return null;
    const league = allLeagues?.find(entry => entry.league.id === id);
    const season = league?.seasons.find(entry => entry.current)?.year ?? league?.seasons[0]?.year;
    const saved = savedLeagues.find(entry => entry.leagueId === id && entry.season === season);
    return saved ? saved.predictions > 0 ? 'Already predicted · saved' : 'Saved league · no current forecasts' : null;
  };
  const toggleLeague = (league: LeagueDataModel, checked?: boolean) => {
    selectionEditedRef.current = true;
    setSelectedBatch((prev) => {
      const exists = prev.some((l) => l.league.id === league.league.id);
      const shouldAdd = checked ?? !exists;
      if (shouldAdd && !exists) return [...prev, league].slice(0, MAX_BATCH);
      if (!shouldAdd && exists) return prev.filter((l) => l.league.id !== league.league.id);
      return prev;
    });
  };
  const selectAllInCountry = (leagues: LeagueDataModel[]) => {
    selectionEditedRef.current = true;
    setSelectedBatch((prev) => {
      const ids = new Set(prev.map((l) => l.league.id));
      const merged = [...prev];
      for (const l of leagues) {
        if (merged.length >= MAX_BATCH) break;
        if (!ids.has(l.league.id)) merged.push(l);
      }
      return merged;
    });
  };
  const clearAllInCountry = (leagues: LeagueDataModel[]) => {
    selectionEditedRef.current = true;
    setSelectedBatch((prev) => prev.filter((l) => !leagues.some((x) => x.league.id === l.league.id)));
  };
  const resetSelection = () => {
    selectionEditedRef.current = true;
    setSelectedBatch([]);
  };
  const addMoreLeagues = () => {
    resetSelection();
    setRawSearch('');
    setSearchQuery('');
    leagueSearchRef.current?.focus();
  };

  const clearPredictions = async () => {
    setClearingPredictions(true);
    setBatchFeedback(null);
    try {
      if (signedIn && hasPredictionAccess === true) await clearPredictionWorkspace();
    } catch (error) {
      setWorkspaceError(`Saved predictions could not be cleared: ${describePredictionsFailure(error)}`);
      setClearingPredictions(false);
      return;
    }
    setPredictedFixtures([]);
    setExpandedForecasts({});
    setFixtureFilter('all');
    setGroupedData({});
    setEnginePredictions({});
    setSavedLeagues([]);
    setWorkspaceError('');
    setAllFixtures([]);
    setFutureFixtures([]);
    setCurrentFixtures([]);
    setLastBetAt(null);
    setFailedLeagueLoads({});
    setFixtureLoadWarnings([]);
    if (!await clearPredictionsCache()) setFixtureLoadWarnings(['Prediction storage could not be cleared. Please retry when browser storage is available.']);
    setClearingPredictions(false);
  };

  const msLeft = lastBetAt ? Math.max(0, lastBetAt + COOLDOWN_MS - nowTick) : 0;

  // The maximum batch is enforced in the league selector, while the countdown
  // remains applicable to each prediction run.
  const canBet = cacheReady && !clearingPredictions && (predictionMode !== 'statistical' || workspaceReady)
    && selectedBatch.length > 0 && msLeft === 0;

  // Do not attempt work that must fail: sign-in is authoritative server-side.
  const betDisabledReason = initialising
    ? 'Checking your session…'
    : !signedIn
      ? 'Sign in to run predictions.'
      : null;


  useEffect(() => {
    if (msLeft === 0 && selectedBatch.length>=5) {
      resetSelection();
    }
  }, [msLeft]);

  // Fixtures helpers
  const filterFutureFixtures = (fixtures: FixtureDataModel[]) =>
    fixtures.filter((fixtureData) =>
      toMomentDate(fixtureData.fixture.date).isSameOrAfter(new Date(moment().subtract(1, 'days').format('YYYY-MM-DD')))
    );

  const filterBetweenDates = (fixtures: FixtureDataModel[], from: Date, to: Date) =>
    fixtures.filter((fixtureData) =>
      (predictionDeadline === null || fixtureData.fixture.timestamp * 1000 < predictionDeadline) &&
      toMomentDate(fixtureData.fixture.date).isSameOrAfter(moment(from)) &&
      toMomentDate(fixtureData.fixture.date).isSameOrBefore(moment(to).endOf('day'))
    );

  // Large snapshots restore asynchronously without using localStorage's small quota.
  useEffect(() => {
    let active = true;
    const restore = async () => {
      try {
        const cache = await readPredictionsCache();
        if (!active) return;
        const fromStr = cache.view?.from ?? moment(fromDate).format('YYYY-MM-DD');
        const toStr = cache.view?.to ?? moment(toDate).format('YYYY-MM-DD');
        if (cache.view) {
          setFromDate(new Date(`${fromStr}T00:00:00`));
          setToDate(new Date(`${toStr}T00:00:00`));
          setSelectedOptions(betOptions.filter(option => cache.view?.optionIds.includes(option.id)));
        }
        const withinWindow = cache.items.filter(item => item.from === fromStr && item.to === toStr);
        // Statistical forecasts are restored from the account, never from an
        // unscoped browser snapshot left by a different signed-in user.
        setOddsLoadMessages(Object.assign({}, ...withinWindow.map(item => item.oddsMessages ?? {})));
        setAllFixtures(previous => dedupeFixtures([...previous, ...withinWindow.flatMap(item => item.fixtures)]));
        setPredictedFixtures(withinWindow.flatMap(item => item.predicted.map(predicted => ({
          fixtures: predicted.fixtures,
          option: betOptions.find(option => option.id === predicted.option.id) ?? new betOptionModel({ ...predicted.option, predict: () => ({ fixtures: [], option: {} as betOptionModel }) }),
        }))));
      } finally { if (active) setCacheReady(true); }
    };
    restore();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!cacheReady) return;
    let active = true;
    const owner = user?.uid;
    if (initialising || !owner || hasPredictionAccess !== true) {
      setWorkspaceReady(!initialising && (!owner || hasPredictionAccess === false));
      setEnginePredictions({});
      setSavedLeagues([]);
      if (!owner) workspaceOwnerRef.current = null;
      return;
    }
    const firstRestore = workspaceOwnerRef.current !== owner;
    if (firstRestore) {
      setEnginePredictions({});
      setSavedLeagues([]);
    }
    const range = { from: moment(fromDate).format('YYYY-MM-DD'), to: moment(toDate).format('YYYY-MM-DD') };
    const adoptedRange = adoptedRangeRef.current;
    adoptedRangeRef.current = undefined;
    if (adoptedRange?.owner === owner && adoptedRange.from === range.from && adoptedRange.to === range.to) return;
    setWorkspaceReady(false);
    getPredictionWorkspace(firstRestore ? undefined : range).then(response => {
      if (!active) return;
      workspaceOwnerRef.current = owner;
      const restored = response.data.response.map(predictionRowToFixturePrediction)
        .filter((prediction): prediction is DeskForecast => prediction !== null);
      setEnginePredictions(Object.fromEntries(restored.map(prediction => [prediction.fixture.fixture.id, prediction])));
      setSavedLeagues(response.data.leagues);
      setAllFixtures(previous => dedupeFixtures([...previous, ...restored.map(prediction => prediction.fixture)]));
      const restoredFrom = firstRestore && predictionMode === 'statistical' && response.data.from
        ? new Date(`${response.data.from}T00:00:00`) : fromDate;
      const restoredTo = firstRestore && predictionMode === 'statistical' && response.data.to
        ? new Date(`${response.data.to}T00:00:00`) : toDate;
      const restoredFuture = filterFutureFixtures(restored.map(prediction => prediction.fixture));
      setFutureFixtures(restoredFuture);
      setCurrentFixtures(filterBetweenDates(restoredFuture, restoredFrom, restoredTo));
      if (firstRestore && predictionMode === 'statistical') {
        const lastBatch = response.data.lastBatch?.length
          ? response.data.lastBatch : response.data.leagues.length <= MAX_BATCH ? response.data.leagues : [];
        const ids = Array.from(new Set(lastBatch.map(league => league.leagueId))).slice(0, MAX_BATCH);
        if (leagueCatalogRef.current && !selectionEditedRef.current) {
          restoredSelectionOwnerRef.current = owner;
          setSelectedBatch(leagueCatalogRef.current.filter(league => ids.includes(league.league.id)));
        } else if (!leagueCatalogRef.current) {
          setRestoredBatch({ owner, ids });
        }
      }
      if (firstRestore && predictionMode === 'statistical' && response.data.from && response.data.to
        && (range.from !== response.data.from || range.to !== response.data.to)) {
        adoptedRangeRef.current = { owner, from: response.data.from, to: response.data.to };
        setFromDate(new Date(`${response.data.from}T00:00:00`));
        setToDate(new Date(`${response.data.to}T00:00:00`));
      }
      setWorkspaceError('');
    }).catch(error => {
      if (active) setWorkspaceError(`Saved forecasts could not be restored: ${describePredictionsFailure(error)}`);
    }).finally(() => { if (active) setWorkspaceReady(true); });
    return () => { active = false; };
  }, [cacheReady, user?.uid, initialising, hasPredictionAccess, fromDate.toString(), toDate.toString(), predictionMode]);

  useEffect(() => {
    if (restoredSelectionOwnerRef.current && restoredSelectionOwnerRef.current !== user?.uid) {
      restoredSelectionOwnerRef.current = undefined;
      selectionEditedRef.current = false;
      setSelectedBatch([]);
    }
  }, [user?.uid]);

  useEffect(() => {
    if (!allLeagues || !restoredBatch || restoredBatch.owner !== user?.uid) return;
    if (!selectionEditedRef.current) {
      restoredSelectionOwnerRef.current = restoredBatch.owner;
      setSelectedBatch(allLeagues.filter(league => restoredBatch.ids.includes(league.league.id)));
    }
    setRestoredBatch(undefined);
  }, [allLeagues, restoredBatch, user?.uid]);

  // Derived fixtures & grouping
  useEffect(() => {
    setFutureFixtures(filterFutureFixtures(allFixtures));
  }, [allFixtures]);

  useEffect(() => {
    setCurrentFixtures(filterBetweenDates(futureFixtures, fromDate, toDate));
  }, [futureFixtures, fromDate.toString(), toDate.toString(), predictionDeadline]);

  useEffect(()=>{
    if (!cacheReady) return;
    // Initial asynchronous hydration must not trigger a prediction run.
    if (!initialCacheRestored.current) { initialCacheRestored.current = true; return; }
    if (selectedBatch.length > 0 && predictionMode === 'legacy' && hasPredictionAccess === true) handleBet()
  }, [cacheReady, fromDate.toString(), toDate.toString()])

  useEffect(() => {
    const grouped: Record<number, betOptionModel[]> = {};
    for (const block of predictedFixtures) {
      for (const fx of block.fixtures) {
        const id = fx.fixture.id;
        if (!grouped[id]) grouped[id] = [];
        if (!grouped[id].some(o => o.id === block.option.id)) {
          grouped[id].push(block.option);
        }
      }
    }
    setGroupedData(grouped);
  }, [JSON.stringify(predictedFixtures)]);

  // Predict
  const runPredict = ({
    allFixturesLocal,
    currentFixturesLocal,
    leaguesStandingsLocal,
  }: {
    allFixturesLocal: FixtureDataModel[];
    currentFixturesLocal: FixtureDataModel[];
    leaguesStandingsLocal: StandingsModel[];
  }) => {
    const predictions = selectedOptions
      .map((option: betOptionModel) =>
        option.predict({
          currentFixtures: currentFixturesLocal,
          allFixtures: allFixturesLocal,
          leaguesStandings: leaguesStandingsLocal,
        })
      )
      .filter((pred) => pred.fixtures.length > 0);
    return predictions;
  };

  // Multi-season helpers
  const seasonWindow = (season: number) => {
    const from = moment(`${season}-07-01`, 'YYYY-MM-DD');
    const to = moment().add(30, 'days');
    return {
      from: from.isValid() ? from.format('YYYY-MM-DD') : moment().subtract(365, 'days').format('YYYY-MM-DD'),
      to: to.format('YYYY-MM-DD'),
    };
  };

  const countFinished = (arr: FixtureDataModel[]) =>
    arr?.filter(f => f?.fixture?.status?.short === 'FT').length ?? 0;

  const dedupeFixtures = (arr: FixtureDataModel[]) => {
    const map = new Map<number, FixtureDataModel>();
    for (const f of arr) map.set(f.fixture.id, f);
    return Array.from(map.values()).sort((a, b) => a.fixture.timestamp - b.fixture.timestamp);
  };

  // <<< CHANGE: return whether we actually hit network per league
  type LeagueFixturesResult = {
    leagueId: number;
    fixtures: FixtureDataModel[];
    didNetwork: boolean;
    errors: string[];
    failedSeasons: number[];
  };

  const readApiErrors = (response: { errors?: unknown } | undefined) => {
    const errors = response?.errors as unknown;
    if (Array.isArray(errors)) return errors.map(String).filter(Boolean);
    if (errors && typeof errors === 'object') {
      return Object.values(errors as Record<string, unknown>).map(String).filter(Boolean);
    }
    return typeof errors === 'string' && errors ? [errors] : [];
  };

  const describeRequestError = (error: unknown) => {
    const requestError = error as { response?: { data?: FixturesModel }; message?: string };
    const apiErrors = readApiErrors(requestError?.response?.data);
    return apiErrors.length > 0 ? apiErrors : [requestError?.message || 'Fixture request failed.'];
  };

  // The backend paginates fixtures (max page_size=200); a single page never covers a full
  // season (e.g. 380 fixtures), so a season-level query would silently drop every fixture
  // past page 1 - including any still-upcoming ones - without walking every page.
  const MAX_FIXTURE_PAGE_SIZE = 200;
  const fetchAllFixturePages = async (filter: FixturesFilterModel): Promise<{ response: FixtureDataModel[]; errors: string[] }> => {
    const first = (await getFilteredFixtures(new FixturesFilterModel({ ...filter, page: 1, pageSize: MAX_FIXTURE_PAGE_SIZE }))).data as FixturesModel;
    const errors = readApiErrors(first);
    const response = [...(first?.response ?? [])];
    const totalPages = first?.paging?.total ?? 1;
    for (let page = 2; page <= totalPages; page += 1) {
      const next = (await getFilteredFixtures(new FixturesFilterModel({ ...filter, page, pageSize: MAX_FIXTURE_PAGE_SIZE }))).data as FixturesModel;
      errors.push(...readApiErrors(next));
      response.push(...(next?.response ?? []));
    }
    return { response, errors };
  };

  const getLeaguesSeasonsFixtures = async (
    leaguesInput: LeagueDataModel[], refreshCurrentSeason = false,
    retrySeasons?: Map<number, number[]>
  ): Promise<LeagueFixturesResult[]> => {
    const seasonsCount = Math.max(1, Number(numberOfSeasonsBack || 1));
    return Promise.all(leaguesInput.map(async league => {
      const currentSeason = league.seasons.find(season => season.current)?.year ?? league.seasons[0]?.year;
      const targeted = retrySeasons?.get(league.league.id);
      const seasons = targeted ?? Array.from({ length: seasonsCount }, (_, index) => currentSeason - index);
      let didNetwork = false;
      const perSeason = await Promise.all(seasons.map(async season => {
        const existing = allFixtures.filter(fixture => fixture.league.id === league.league.id && fixture.league.season === season);
        const force = targeted !== undefined || refreshCurrentSeason && season === currentSeason || failedLeagueLoads[league.league.id]?.fixtureSeasons.includes(season);
        if (!force && countFinished(existing) >= MIN_SEASON_EXISTING_THRESHOLD) return { season, fixtures: existing, errors: [] as string[] };
        const errors: string[] = [];
        let fastFixtures: FixtureDataModel[] = [];
        try {
          didNetwork = true;
          const data = await fetchAllFixturePages(new FixturesFilterModel({ league: league.league.id, season }));
          errors.push(...data.errors);
          fastFixtures = data.response;
          if (!errors.length && countFinished(fastFixtures) > 0) return { season, fixtures: fastFixtures, errors: [] as string[] };
        } catch (error) { errors.push(...describeRequestError(error)); }
        try {
          didNetwork = true;
          const { from, to } = seasonWindow(season);
          const data = await fetchAllFixturePages(new FixturesFilterModel({ league: league.league.id, season, from, to }));
          const rangedErrors = data.errors;
          if (!rangedErrors.length) {
            // A successful fallback resolves the fast-request error.
            return { season, fixtures: dedupeFixtures([...fastFixtures, ...data.response]), errors: [] as string[] };
          }
          errors.push(...rangedErrors);
          return { season, fixtures: dedupeFixtures([...existing, ...fastFixtures, ...data.response]), errors };
        } catch (error) {
          errors.push(...describeRequestError(error));
          return { season, fixtures: dedupeFixtures([...existing, ...fastFixtures]), errors };
        }
      }));
      return {
        leagueId: league.league.id,
        fixtures: dedupeFixtures(perSeason.flatMap(result => result.fixtures)),
        didNetwork,
        failedSeasons: perSeason.filter(result => result.errors.length > 0).map(result => result.season),
        errors: Array.from(new Set(perSeason.flatMap(result => result.errors.map(error => `Season ${result.season}: ${error}`)))),
      };
    }));
  };

  const ensureStandingsFor = async (leaguesInput: LeagueDataModel[], forceIds: Set<number>) => {
    const cache = readStandingsCache();
    const fetched = await Promise.all(leaguesInput.map(async league => {
      const id = league.league.id;
      const season = league.seasons.find(entry => entry.current)?.year ?? league.seasons[0]?.year;
      const cached = cache.items.find(item => item.leagueId === id && item.season === season && Date.now() - item.ts < STANDINGS_CACHE_TTL);
      if (cached && !forceIds.has(id) && !readApiErrors(cached.data).length) return { league, season, data: cached.data, errors: [] as string[], fetched: false };
      const existing = leaguesStandings.find(entry => entry.response?.[0]?.league?.id === id && entry.response[0].league.season === season);
      if (existing && !forceIds.has(id) && !readApiErrors(existing).length) return { league, season, data: existing, errors: [] as string[], fetched: false };
      try {
        const data = await getStandingsByLeagueId({ leagueId: id, season });
        const errors = readApiErrors(data);
        return { league, season, data: errors.length ? undefined : data, errors, fetched: true };
      } catch (error) {
        return { league, season, data: undefined, errors: describeRequestError(error), fetched: true };
      }
    }));
    const fresh = fetched.filter(result => result.fetched && result.data);
    if (fresh.length) {
      const updated = readStandingsCache();
      fresh.forEach(result => {
        updated.items = updated.items.filter(item => !(item.leagueId === result.league.league.id && item.season === result.season));
        if (result.data) updated.items.push({ leagueId: result.league.league.id, season: result.season, data: result.data, ts: Date.now() });
      });
      writeStandingsCache(updated);
      setLeaguesStandings(previous => [...previous.filter(entry => !fresh.some(result => result.league.league.id === entry.response?.[0]?.league?.id)), ...fresh.flatMap(result => result.data ? [result.data] : [])]);
    }
    return {
      standings: fetched.flatMap(result => result.data ? [result.data] : []),
      failures: fetched.filter(result => result.errors.length),
    };
  };

  // ===== BET flow =====
  const [loadingBatch, setLoadingBatch] = useState(false);
  const deskMounted = useRef(true);
  useEffect(() => {
    deskMounted.current = true;
    return () => { deskMounted.current = false; };
  }, []);
  const predictionRunInFlight = useRef(false);
  const [requestLeagueCount, setRequestLeagueCount] = useState(0);
  const [leagueProgress, setLeagueProgress] = useState<Record<number, { name: string; detail: string }>>({});
  const predictionLoaderRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!loadingBatch) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    predictionLoaderRef.current?.scrollIntoView?.({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [loadingBatch]);

  const capturePaperOdds = async (prediction: FixturePrediction): Promise<string> => {
    const fixture = prediction.fixture;
    const kickoff = fixture.fixture.timestamp * 1000;
    const capturedAt = Date.now();
    if (capturedAt >= kickoff) {
      throw new Error('Pre-match odds can only be captured before kickoff.');
    }

    // The server already publishes a forecast with embedded, priced markets for
    // every actionable fixture. Re-fetch that single prediction instead of
    // recomputing anything in the browser.
    let withOdds: DeskForecast;
    try {
      const response = await getPredictionsByFixture(fixture.fixture.id);
      const rows = (response.data as { response?: PredictionEnvelopeRow[] })?.response ?? [];
      const latest = predictionRowToFixturePrediction(rows[0]);
      if (!latest) throw new Error('No published forecast is available for this fixture yet.');
      withOdds = latest;
    } catch (error) {
      if (error instanceof Error) throw error;
      throw new Error(describePredictionsFailure(error));
    }
    const markets: MarketOdds[] = withOdds.markets
      .filter((market) => typeof market.decimalOdds === 'number' && market.decimalOdds > 1)
      .map((market) => ({ marketId: market.marketId, decimalOdds: market.decimalOdds as number }));
    if (markets.length === 0) {
      throw new Error('No stored pre-match odds are available for this fixture.');
    }

    const paperSelections = buildPaperSelections({
      fixtureId: fixture.fixture.id,
      kickoff,
      leagueId: fixture.league.id,
      leagueName: fixture.league.name,
      homeTeam: fixture.teams.home.name,
      awayTeam: fixture.teams.away.name,
      markets: withOdds.markets,
      odds: markets,
      qualifiedMarketIds: withOdds.selections.map((market) => market.marketId),
      capturedAt,
    });
    if (paperSelections.length === 0) {
      throw new Error('No supported markets matched the available odds.');
    }

    const record = appendPaperSelections(readPaperRecord(), paperSelections);
    writePaperRecord(record);
    setPaperSelections(record.selections);
    setEnginePredictions((previous) => ({
      ...previous,
      [fixture.fixture.id]: withOdds,
    }));
    setOddsLoadMessages((previous) => ({ ...previous, [fixture.fixture.id]: 'Odds refreshed from the prediction service.' }));


    const cache = await readPredictionsCache();
    cache.items.forEach(item => {
      if (item.enginePredictions?.some(entry => entry.fixture.fixture.id === fixture.fixture.id)) {
        item.enginePredictions = item.enginePredictions.map(entry => entry.fixture.fixture.id === fixture.fixture.id ? withOdds : entry);
        item.oddsMessages = { ...item.oddsMessages, [fixture.fixture.id]: 'Odds refreshed from the prediction service.' };
      }
    });
    if (!await writePredictionsCache(cache)) {
      setFixtureLoadWarnings(previous => [...previous, 'Prediction storage is unavailable or at capacity; refreshed odds could not be saved.']);
    }

    return `Captured ${paperSelections.length} priced markets from stored quotes.`;
  };

  const handleBet = async (refreshCurrentSeason = false, retryFailures?: LeagueLoadFailure[]) => {
    const runLeagues = retryFailures ? retryFailures.map(failure => failure.league) : selectedBatch;
    if (predictionRunInFlight.current || !runLeagues.length) return;
    if (initialising || !signedIn) {
      setFixtureLoadWarnings([betDisabledReason || 'Sign in to run predictions.']);
      return;
    }
    if (hasPredictionAccess !== true) {
      if (hasPredictionAccess === false) {
        const message = 'An active prediction pass is required to view statistical forecasts.';
        setFixtureLoadWarnings([message]);
        redirectToAccessPass(new PremiumRequiredError(message));
      } else {
        setFixtureLoadWarnings(['Checking prediction access. Please try again.']);
      }
      return;
    }
    predictionRunInFlight.current = true;
    const runOwner = user?.uid;
    const isCurrentDayRun = () => deskMounted.current && accountRef.current === runOwner
      && predictionWorkspaceDay() === workspaceDay;
    const runIds = new Set(runLeagues.map(league => league.league.id));
    const runFailures: Record<number, LeagueLoadFailure> = {};
    setRetryingLeagueIds(retryFailures ? Array.from(runIds) : []);
    setRequestLeagueCount(runLeagues.length);
    setLeagueProgress(Object.fromEntries(runLeagues.map(({ league }) =>
      [league.id, { name: league.name, detail: 'Checking stored forecasts' }],
    )));
    setLoadingBatch(true);
    setBatchFeedback(null);
    setFixtureLoadWarnings([]);

    try {
    const fromStr = moment(fromDate).format('YYYY-MM-DD');
    const toStr   = moment(toDate).format('YYYY-MM-DD');
    const optionIds = [...selectedOptions.map(o => o.id)].sort((a,b) => a-b);

    const statistical = predictionMode === 'statistical';
    const range = { from: fromStr, to: toStr };
    // Statistical forecasts are served using the canonical server inputs. The
    // fixture and standings caches below are only inputs to the legacy rules.
    const predCache = statistical ? { items: [] } : await readPredictionsCache();
    const hits: PredictionsCacheItem[] = [];
    const misses: LeagueDataModel[] = [];

    for (const lg of statistical ? [] : runLeagues) {
      const season = lg.seasons.find(s => s.current === true)?.year || lg.seasons[0]?.year;
      const item = predCache.items.find(it =>
        cacheKeyMatch(it, lg.league.id, season, fromStr, toStr, optionIds) &&
        (Date.now() - it.ts <= PREDICTIONS_CACHE_TTL)
      );
      if (item && !refreshCurrentSeason && !retryFailures && !failedLeagueLoads[lg.league.id]) hits.push(item); else misses.push(lg);
    }

    // fixtures from cache
    const cachedFixtures = hits.flatMap(h => h.fixtures);

    // new fixtures if any misses (multi-season) — also tells us whether we hit network per league
    let fetchedFixtures: FixtureDataModel[] = [];
    let fetchedLeagueCount = statistical ? runLeagues.length : 0;
    if (misses.length > 0) {
      const responses = await getLeaguesSeasonsFixtures(misses, refreshCurrentSeason, retryFailures ? new Map(retryFailures.map(failure => [failure.league.league.id, failure.fixtureSeasons])) : undefined);
      fetchedFixtures = responses.flatMap(r => r.fixtures);
      fetchedLeagueCount = responses.filter(r => r.didNetwork).length;
      responses.forEach(response => {
        const league = runLeagues.find(entry => entry.league.id === response.leagueId);
        if (league && response.errors.length) runFailures[response.leagueId] = {
          league, fixtureSeasons: response.failedSeasons, standings: false, messages: response.errors,
        };
      });
    }

    // ensure standings
    const standingsResult = await ensureStandingsFor(statistical ? [] : runLeagues, new Set(runLeagues.filter(league =>
      failedLeagueLoads[league.league.id]?.standings || retryFailures?.some(failure => failure.league.league.id === league.league.id && failure.standings)
    ).map(league => league.league.id)));
    standingsResult.failures.forEach(result => {
      const previous = runFailures[result.league.league.id];
      runFailures[result.league.league.id] = {
        league: result.league, fixtureSeasons: previous?.fixtureSeasons ?? [], standings: true,
        messages: [...(previous?.messages ?? []), ...result.errors.map(error => `Standings: ${error}`)],
      };
    });
    setFailedLeagueLoads(previous => {
      const updated = { ...previous };
      runIds.forEach(id => { delete updated[id]; });
      return { ...updated, ...runFailures };
    });
    const standingsForPrediction = [...standingsResult.standings, ...leaguesStandings.filter(entry =>
      !standingsResult.standings.some(fresh => fresh.response?.[0]?.league?.id === entry.response?.[0]?.league?.id)
    )];

    // predict
    const mergedAll = dedupeFixtures([...allFixtures, ...cachedFixtures, ...fetchedFixtures]);
    const currentWindow = filterBetweenDates(filterFutureFixtures(mergedAll), fromDate, toDate);
    const predictionWindow = statistical ? [] : currentWindow.filter(fixture => runIds.has(fixture.league.id));

    const knownResults = new Map<number, { homeGoals: number; awayGoals: number }>();
    mergedAll.forEach((fixture) => {
      if (
        fixture.fixture.status.short === 'FT' &&
        Number.isFinite(fixture.goals.home) &&
        Number.isFinite(fixture.goals.away)
      ) {
        knownResults.set(fixture.fixture.id, {
          homeGoals: fixture.goals.home,
          awayGoals: fixture.goals.away,
        });
      }
    });
    if (knownResults.size > 0) {
      const settled = settlePaperRecord(readPaperRecord(), knownResults);
      if (settled.settledCount > 0) {
        writePaperRecord(settled.record);
        setPaperSelections(settled.record.selections);
      }
    }

    // Let the browser paint the status before synchronous prediction calculations.
    await new Promise<void>(resolve => window.setTimeout(resolve, 0));
    const freshPred = statistical ? [] : runPredict({
      allFixturesLocal: mergedAll,
      currentFixturesLocal: predictionWindow,
      leaguesStandingsLocal: standingsForPrediction
    });

    const publishedPredictions = new Map<number, DeskForecast>();
    const oddsMessages: Record<number, string> = {};
    if (statistical) {
      let accessError: unknown;
      const queue = [...runLeagues];
      const needsPreparation = new Set<number>();
      const isCurrent = () => isCurrentDayRun() && !accessError;
      const updateProgress = (league: LeagueDataModel, detail: string) => {
        setLeagueProgress(previous => ({ ...previous, [league.league.id]: { name: league.league.name, detail } }));
      };
      const loadLeague = async (league: LeagueDataModel, cachedOnly: boolean) => {
        const leagueId = league.league.id;
        const season = league.seasons.find(entry => entry.current)?.year ?? league.seasons[0]?.year;
        if (!season) {
          runFailures[leagueId] = { league, fixtureSeasons: [], standings: false, messages: ['The current season is unavailable.'] };
          updateProgress(league, 'Season unavailable');
          return;
        }
        if (!cachedOnly) updateProgress(league, 'Preparing missing forecasts');
        try {
          await prepareLeagueForecasts({ leagueId, season, range, cachedOnly }, data => {
            const rows = (data.response ?? []).map(predictionRowToFixturePrediction)
              .filter((prediction): prediction is DeskForecast => !!prediction && hasUpcomingKickoff(prediction));
            const readyFixtures = filterBetweenDates(rows.map(prediction => prediction.fixture), fromDate, toDate);
            const included = new Set(readyFixtures.map(fixture => fixture.fixture.id));
            const ready = rows.filter(prediction => included.has(prediction.fixture.fixture.id));
            if (ready.length) {
              ready.forEach(prediction => publishedPredictions.set(prediction.fixture.fixture.id, prediction));
              setEnginePredictions(previous => ({
                ...previous, ...Object.fromEntries(ready.map(prediction => [prediction.fixture.fixture.id, prediction])),
              }));
              setAllFixtures(previous => dedupeFixtures([...previous, ...readyFixtures]));
            }
            const phase = data.preparation;
            if (cachedOnly && phase?.status === 'waiting') needsPreparation.add(leagueId);
            updateProgress(league, phase?.status === 'waiting'
              ? (ready.length ? 'Available forecasts shown · waiting for more' : 'Waiting for forecast preparation')
              : phase?.status === 'failed' ? 'Preparation incomplete'
                : phase?.generated ? 'New forecasts ready'
                  : ready.length ? 'Stored forecasts ready' : 'No eligible fixtures');
          }, isCurrent);
        } catch (error) {
          if (!isCurrent()) return;
          const message = describePredictionsFailure(error);
          runFailures[leagueId] = { league, fixtureSeasons: [], standings: false, messages: [message] };
          updateProgress(league, 'Could not complete');
          if (error instanceof PremiumRequiredError || error instanceof SessionExpiredError || error instanceof SignInRequiredError) {
            accessError = error;
            runLeagues.forEach(other => {
              runFailures[other.league.id] = { league: other, fixtureSeasons: [], standings: false, messages: [message] };
            });
            if (error instanceof PremiumRequiredError) redirectToAccessPass(error);
          }
        }
      };
      const lookupWorker = async () => {
        while (queue.length && isCurrent()) {
          const league = queue.shift();
          if (league) await loadLeague(league, true);
        }
      };
      // Show stored results first. Serialize only the leagues needing work so
      // a customer's own batch doesn't compete for the existing pipeline lock.
      await Promise.all(Array.from({ length: Math.min(2, runLeagues.length) }, lookupWorker));
      for (const league of runLeagues) {
        if (!isCurrent()) break;
        if (needsPreparation.has(league.league.id)) await loadLeague(league, false);
      }
      if (!isCurrentDayRun()) return;
      const prepared = Array.from(publishedPredictions.values());
      predictionWindow.push(...prepared.map(prediction => prediction.fixture));
      mergedAll.push(...prepared.map(prediction => prediction.fixture));

      // Only look up completed matches that are still tracked in this browser.
      // A settlement read can be retried separately from forecast preparation.
      const due = Array.from(new Set(readPaperRecord().selections
        .filter(selection => !selection.settled && selection.kickoff <= Date.now())
        .map(selection => selection.fixtureId))).slice(0, 100);
      if (due.length && !accessError) {
        void getStoredFixturesByIds(due).then(({ data }) => {
          if (!isCurrentDayRun()) return;
          const settledFixtures: FixtureDataModel[] = data.response ?? [];
          const scores = new Map(settledFixtures.filter(fixture => fixture.fixture.status.short === 'FT'
            && Number.isFinite(fixture.goals.home) && Number.isFinite(fixture.goals.away)).map(fixture => [
              fixture.fixture.id, { homeGoals: fixture.goals.home, awayGoals: fixture.goals.away },
            ]));
          const settled = settlePaperRecord(readPaperRecord(), scores);
          if (settled.settledCount) {
            writePaperRecord(settled.record);
            setPaperSelections(settled.record.selections);
          }
        }).catch(() => {
          // Keep unresolved picks for the next canonical result check.
        });
      }
      const now = Date.now();
      predictionWindow.forEach((fixture) => {
        const prediction = publishedPredictions.get(fixture.fixture.id);
        if (prediction) {
          oddsMessages[fixture.fixture.id] = prediction.dataQuality?.oddsAvailable
            ? (prediction.dataQuality?.oddsStale ? 'Stored quotes are stale; treat the value assessment with caution.' : 'Stored quotes available for the priced markets.')
            : 'No stored pre-match quotes are available for this fixture yet.';
        } else if (fixture.fixture.timestamp * 1000 <= now) {
          oddsMessages[fixture.fixture.id] = 'Kickoff has passed; pre-match recommendations are closed.';
        } else {
          oddsMessages[fixture.fixture.id] = 'No published forecast yet; forecasts are generated within 48 hours of kickoff.';
        }
      });
    }
    if (!isCurrentDayRun()) return;
    workspaceOwnerRef.current = runOwner ?? null;
    setOddsLoadMessages(previous => ({ ...previous, ...oddsMessages }));
    setFailedLeagueLoads(previous => {
      const updated = { ...previous };
      runIds.forEach(id => { delete updated[id]; });
      return { ...updated, ...runFailures };
    });

    let engineResultsForCache: DeskForecast[] = [];
    let finalEngineMap = { ...enginePredictions };
    // Statistical engine: calibrated probabilities + explanations for every fixture.
    // Guarded so an unexpected error in the engine cannot break the existing bet flow.
    try {
      const engineResults = predictionWindow
        .map((fixture) => publishedPredictions.get(fixture.fixture.id))
        .filter((prediction): prediction is DeskForecast => Boolean(prediction));
      engineResultsForCache = engineResults;
      if (predictionMode === 'statistical') {
        Object.values(finalEngineMap).forEach(prediction => {
          if (runIds.has(prediction.fixture.league.id) && !runFailures[prediction.fixture.league.id]) {
            delete finalEngineMap[prediction.fixture.fixture.id];
          }
        });
      }
      engineResults.forEach((prediction) => {
        finalEngineMap[prediction.fixture.fixture.id] = prediction;
      });

      // Save every priced market (including rejected ones) once per fixture/market.
      const existingRecord = readPaperRecord();
      const existingKeys = new Set(
        existingRecord.selections.map((selection) => `${selection.fixtureId}:${selection.marketId}`)
      );
      const newPaperSelections = engineResults.flatMap((prediction) => {
        const fixture = prediction.fixture;
        const kickoff = fixture.fixture.timestamp * 1000;
        const odds: MarketOdds[] = prediction.markets
          .filter((market) => typeof market.decimalOdds === 'number' && market.decimalOdds > 1)
          .map((market) => ({ marketId: market.marketId, decimalOdds: market.decimalOdds as number }));
        if (!odds.length || kickoff <= Date.now()) return [];
        return buildPaperSelections({
          fixtureId: fixture.fixture.id,
          kickoff,
          leagueId: fixture.league.id,
          leagueName: fixture.league.name,
          homeTeam: fixture.teams.home.name,
          awayTeam: fixture.teams.away.name,
          markets: prediction.markets,
          odds,
          qualifiedMarketIds: prediction.selections.map((market) => market.marketId),
          capturedAt: Date.now(),
        }).filter((selection) => !existingKeys.has(`${selection.fixtureId}:${selection.marketId}`));
      });
      if (newPaperSelections.length > 0) {
        const updatedRecord = appendPaperSelections(existingRecord, newPaperSelections);
        writePaperRecord(updatedRecord);
        setPaperSelections(updatedRecord.selections);
      }
    } catch (error) {
      console.error('Prediction engine failed; existing predictions are unaffected.', error);
    }

    const mergedPred = [
      ...predictedFixtures.map(entry => ({ ...entry, fixtures: entry.fixtures.filter(fixture => !runIds.has(fixture.league.id) || runFailures[fixture.league.id]) })).filter(entry => entry.fixtures.length),
      ...freshPred,
    ];

    let batchForecasts = engineResultsForCache;
    if (predictionMode === 'statistical') {
      const leaguesWithForecasts = new Set(Array.from(publishedPredictions.values(), prediction => prediction.fixture.league.id));
      const successful = runLeagues.filter(league => leaguesWithForecasts.has(league.league.id));
      if (successful.length) {
        try {
          const response = await savePredictionWorkspace({
            leagues: successful.map(league => ({
              leagueId: league.league.id,
              season: league.seasons.find(season => season.current)?.year ?? league.seasons[0]?.year,
            })), from: fromStr, to: toStr, workspaceDate: workspaceDay,
          });
          if (!isCurrentDayRun()) return;
          const consolidated = response.data.response.map(predictionRowToFixturePrediction)
            .filter((prediction): prediction is DeskForecast => prediction !== null);
          finalEngineMap = Object.fromEntries(consolidated.map(prediction => [prediction.fixture.fixture.id, prediction]));
          setSavedLeagues(response.data.leagues);
          batchForecasts = consolidated.filter(prediction => runIds.has(prediction.fixture.league.id));
          consolidated.forEach(prediction => mergedAll.push(prediction.fixture));
          setWorkspaceError('');
        } catch (error) {
          setWorkspaceError(`Your league selection could not be saved to your account. Retry this run: ${describePredictionsFailure(error)}`);
        }
      }
    }

    // Store the actual displayed forecasts, including runs that reused fixture data.
    if (runLeagues.length > 0) {
      const toWrite = await readPredictionsCache();
      const savedAt = Date.now();
      if (!isCurrentDayRun() || predictionWorkspaceDay(savedAt) !== workspaceDay) return;
      toWrite.items = toWrite.items.filter(item => savedAt >= item.ts && savedAt - item.ts < PREDICTIONS_CACHE_TTL);
      for (const lg of runLeagues) {
        if (runFailures[lg.league.id]) continue; // Do not cache incomplete league data as a fresh success.
        const season = lg.seasons.find(s => s.current === true)?.year || lg.seasons[0]?.year;
        const perLeaguePred = freshPred
          .map(p => ({
            fixtures: p.fixtures.filter(f => f.league.id === lg.league.id && f.league.season === season),
            option: {
              id: p.option.id,
              name: p.option.name,
              shortName: p.option.shortName,
              level: p.option.level,
              description: p.option.description,
            }
          }))
          .filter(p => p.fixtures.length > 0);

        const item: PredictionsCacheItem = {
          leagueId: lg.league.id,
          season,
          from: fromStr,
          to: toStr,
          optionIds,
          fixtures: mergedAll.filter(f => f.league.id === lg.league.id),
          enginePredictions: engineResultsForCache.filter(prediction => prediction.fixture.league.id === lg.league.id),
          oddsMessages: Object.fromEntries(engineResultsForCache.filter(prediction => prediction.fixture.league.id === lg.league.id)
            .map(prediction => [prediction.fixture.fixture.id, oddsMessages[prediction.fixture.fixture.id]])),
          predicted: perLeaguePred,
          ts: savedAt,
        };
        toWrite.items = toWrite.items.filter(it => !cacheKeyMatch(it, lg.league.id, season, fromStr, toStr, optionIds));
        toWrite.items.push(item);
      }
      toWrite.view = { ts: savedAt, from: fromStr, to: toStr, optionIds };
      if (!await writePredictionsCache(toWrite)) {
        setFixtureLoadWarnings(previous => [...previous, predictionMode === 'statistical'
          ? 'Browser snapshot storage is unavailable; account forecasts are restored from the backend.'
          : 'Prediction storage is unavailable or at capacity; forecasts remain on this page but could not be saved for page refresh.']);
      }
    }

    if (!isCurrentDayRun()) return;
    setEnginePredictions(finalEngineMap);
    const finalFixtures = dedupeFixtures(mergedAll);
    const finalFuture = filterFutureFixtures(finalFixtures);
    setAllFixtures(finalFixtures);
    setFutureFixtures(finalFuture);
    setCurrentFixtures(filterBetweenDates(finalFuture, fromDate, toDate));
    setPredictedFixtures(mergedPred);

    // Start cooldown only after the full allowed batch has been fetched.
    if (!retryFailures && fetchedLeagueCount >= MAX_BATCH) {
      setLastBetAt(Date.now());
    }

    const batchFixtureIds = predictionMode === 'statistical'
      ? batchForecasts.map(prediction => prediction.fixture.fixture.id)
      : freshPred.flatMap(entry => entry.fixtures.map(fixture => fixture.fixture.id));
    const fixtures = new Set(batchFixtureIds).size;
    const partial = Object.keys(runFailures).length > 0;
    if (accountRef.current === runOwner && (fixtures > 0 || !partial)) {
      setBatchFeedback({ owner: runOwner, mode: predictionMode, window: predictionRangeLabel, fixtures, partial });
    }

    } catch (error) {
      const message = describeFailure(error);
      setFailedLeagueLoads(previous => ({ ...previous, ...Object.fromEntries(runLeagues.map(league => [league.league.id, {
        league,
        fixtureSeasons: Array.from({ length: Math.max(1, Number(numberOfSeasonsBack || 1)) }, (_, index) => (league.seasons.find(season => season.current)?.year ?? league.seasons[0]?.year) - index),
        standings: true, messages: [message],
      }])) }));
    } finally {
      predictionRunInFlight.current = false;
      setRetryingLeagueIds([]);
      setLoadingBatch(false);
    }
  };

  // Bet Options bar (unchanged)
  const addOrRemoveBetOptions = (id: number) => {
    setSelectedOptions((prev) => {
      const exists = prev.some((o) => o.id === id);
      if (exists) return prev.filter((o) => o.id !== id);
      const found = betOptions.find((o) => o.id === id);
      return found ? [...prev, found] : prev;
    });
  };

  const isFavoritePrediction = (fixtureId: number, optionId: number) =>
    favoritePredictions.some((favorite) => favorite.fixtureId === fixtureId && favorite.optionId === optionId);

  const toggleFavoritePrediction = (fixture: FixtureDataModel, option: betOptionModel) => {
    setFavoritePredictions((prev) => {
      const exists = prev.some((favorite) => favorite.fixtureId === fixture.fixture.id && favorite.optionId === option.id);
      if (exists) {
        return prev.filter((favorite) => !(favorite.fixtureId === fixture.fixture.id && favorite.optionId === option.id));
      }

      const nextFavorite: FavoritePredictionItem = {
        fixtureId: fixture.fixture.id,
        optionId: option.id,
        savedAt: Date.now(),
        fixtureDate: fixture.fixture.date,
        leagueName: fixture.league.name,
        leagueCountry: fixture.league.country,
        homeTeamName: fixture.teams.home.name,
        homeTeamLogo: fixture.teams.home.logo,
        awayTeamName: fixture.teams.away.name,
        awayTeamLogo: fixture.teams.away.logo,
        optionName: option.name,
        optionShortName: option.shortName,
        optionDescription: option.description,
      };

      return [nextFavorite, ...prev].slice(0, 150);
    });
  };

  const openFavoriteFixture = (favorite: FavoritePredictionItem) => {
    const fixture =
      currentFixtures.find((currentFixture) => currentFixture.fixture.id === favorite.fixtureId) ||
      allFixtures.find((allFixture) => allFixture.fixture.id === favorite.fixtureId);

    if (fixture) {
      onFixtureClick(fixture)();
    }
  };

  // Standings/H2H helpers (unchanged)
  const toggleModal = () => {
    setIsModalOpen((v) => !v);
    if (isModalOpen) {
      setSelectedFixtureRow(null);
      setFixtureTeamsStandings(null);
    }
  };
  const getFixtureTeamsStandingsLocal = ({ homeTeamId, awayTeamId, leagueId }:{ homeTeamId:number; awayTeamId:number; leagueId:number; }) => {
    try {
      const selectedLeagueStandings = [...leaguesStandings]
        .find((standings) => standings.response[0]?.league.id === leagueId)
        ?.response[0]?.league.standings[0]
        .filter((standing) => standing.team.id === homeTeamId || standing.team.id === awayTeamId);
      setFixtureTeamsStandings(selectedLeagueStandings || null);
    } catch {
      setFixtureTeamsStandings(null);
    }
  };
  const onFixtureClick = (fx: FixtureDataModel) => () => {
    setSelectedFixtureRow(fx);
    getFixtureTeamsStandingsLocal({ homeTeamId: fx.teams.home.id, awayTeamId: fx.teams.away.id, leagueId: fx.league.id });
    toggleModal();
  };

  const paperSelectionsByKey = new Map(
    paperSelections.map((selection) => [`${selection.fixtureId}:${selection.marketId}`, selection])
  );
  const selectedPaperPicks = selectedStatisticalPickKeys
    .map((key) => paperSelectionsByKey.get(key))
    .filter((selection): selection is PaperSelection => Boolean(selection) && selection?.marketId !== 'btts_no');
  const visibleForecasts = useMemo(() => {
    if (initialising || hasPredictionAccess !== true || workspaceOwnerRef.current !== user?.uid) return [];
    const from = moment(fromDate).format('YYYY-MM-DD');
    const to = moment(toDate).format('YYYY-MM-DD');
    return Object.values(enginePredictions).filter(({ fixture }) => {
      const kickoff = fixture.fixture.timestamp * 1000;
      if (!Number.isFinite(kickoff) || (predictionDeadline !== null && kickoff >= predictionDeadline)) return false;
      const day = predictionWorkspaceDay(kickoff);
      return day >= from && day <= to;
    });
  }, [enginePredictions, fromDate, toDate, predictionDeadline, initialising, hasPredictionAccess, user?.uid]);
  const highlightInputs = useMemo(() => visibleForecasts.map(visibleForecastPrediction), [visibleForecasts]);
  const shortlistInput = useMemo(() => ({
    predictions: visibleForecasts.filter(prediction => prediction.isActionable !== false && hasUpcomingKickoff(prediction))
      .map(visibleForecastPrediction),
    needsCurrentVersions: visibleForecasts.some(prediction => prediction.isActionable === false && hasUpcomingKickoff(prediction)),
  }), [visibleForecasts]);
  const savedLeagueNames = Array.from(new Set(savedLeagues.map(({ leagueId }) =>
    allLeagues?.find(league => league.league.id === leagueId)?.league.name
    ?? visibleForecasts.find(prediction => prediction.fixture.league.id === leagueId)?.fixture.league.name
    ?? `League ${leagueId}`,
  )));
  const statisticalReady = workspaceReady && predictionMode === 'statistical' && hasPredictionAccess === true;
  const analysisReady = statisticalReady && highlightInputs.length > 0;
  const currentHighlights = highlightResult?.predictions === highlightInputs ? highlightResult : undefined;
  const highlightsLoading = analysisReady && !currentHighlights;

  useEffect(() => {
    if (!analysisReady) return;
    const refresh = () => setHighlightAttempt(value => value + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [analysisReady]);

  const forecastIndex = useMemo(() => {
    const highlighted: string[] = [];
    const remaining: string[] = [];
    const byMarket = new Map<FilterMarket, Set<string>>(filterMarkets.map(market => [market, new Set()]));
    for (const prediction of visibleForecasts) {
      const fixtureId = String(prediction.fixture.fixture.id);
      const markets = currentHighlights?.matches[Number(fixtureId)];
      if (markets && Object.values(markets).some(isHighlighted)) {
        highlighted.push(fixtureId);
        for (const market of filterMarkets) {
          if (isHighlighted(markets[market])) byMarket.get(market)?.add(fixtureId);
        }
      } else {
        remaining.push(fixtureId);
      }
    }
    return { ordered: [...highlighted, ...remaining], highlighted, byMarket };
  }, [visibleForecasts, currentHighlights]);
  const allFixtureIds = predictionMode === 'legacy'
    ? Object.keys(groupedData).filter(id => currentFixtures.some(fixture => fixture.fixture.id === Number(id)))
    : forecastIndex.ordered;
  const filterStatus = currentHighlights?.error ? 'unavailable' : currentHighlights ? 'ready' : 'loading';
  const displayedFixtureIds = useMemo(() => {
    if (predictionMode !== 'statistical' || filterStatus !== 'ready' || fixtureFilter === 'all') return allFixtureIds;
    if (fixtureFilter === 'highlighted') return forecastIndex.highlighted;
    return allFixtureIds.filter(id => fixtureFilter.some(market => forecastIndex.byMarket.get(market)?.has(id)));
  }, [allFixtureIds, filterStatus, fixtureFilter, forecastIndex, predictionMode]);


  // Saved versions are kept for review. When one supersedes or expires before
  // kickoff, ask for the current workspace so the single ranked list can still
  // include any eligible replacements across every saved league.
  const refreshedSuggestions = currentSuggestions?.forecasts === visibleForecasts ? currentSuggestions : undefined;
  const loadingSuggestionVersions = statisticalReady && shortlistInput.needsCurrentVersions && !refreshedSuggestions;
  const suggestionPredictions = refreshedSuggestions?.predictions ?? shortlistInput.predictions;

  useEffect(() => {
    if (!statisticalReady || loadingBatch || !shortlistInput.needsCurrentVersions) return;
    let active = true;
    getCurrentPredictionWorkspace({ from: moment(fromDate).format('YYYY-MM-DD'), to: moment(toDate).format('YYYY-MM-DD') })
      .then(response => {
        if (!active) return;
        const predictions = response.data.response.map(predictionRowToFixturePrediction)
          .filter((prediction): prediction is DeskForecast => !!prediction && prediction.isActionable !== false && hasUpcomingKickoff(prediction))
          .map(visibleForecastPrediction);
        setCurrentSuggestions({ forecasts: visibleForecasts, predictions });
      })
      .catch(error => {
        if (active) setCurrentSuggestions({
          forecasts: visibleForecasts, predictions: shortlistInput.predictions, error: describePredictionsFailure(error),
        });
      });
    return () => { active = false; };
  }, [statisticalReady, loadingBatch, shortlistInput, visibleForecasts, fromDate, toDate, suggestionAttempt]);

  useEffect(() => {
    if (!analysisReady || loadingBatch) return;
    const requestId = ++highlightsRequestIdRef.current;
    getHighlightLevels({ predictions: highlightInputs })
      .then((response) => {
        if (highlightsRequestIdRef.current !== requestId) return;
        const matches = Object.fromEntries(response.data.response.map(row => [row.providerFixtureId, row.markets]));
        if (response.data.errors?.length || highlightInputs.some(prediction => !matches[prediction.fixture.fixture.id])) {
          throw new Error('The server returned incomplete forecast highlights.');
        }
        setHighlightResult({
          predictions: highlightInputs, matches,
          additionalFrontendPredictionFilters: response.data.additionalFrontendPredictionFilters,
        });
      })
      .catch((error) => {
        if (highlightsRequestIdRef.current !== requestId) return;
        setHighlightResult({ predictions: highlightInputs, matches: {}, error: describePredictionsFailure(error) });
      });
    return () => { highlightsRequestIdRef.current += 1; };
  }, [highlightInputs, analysisReady, loadingBatch, highlightAttempt]);

  const workspaceRestoring = predictionMode === 'statistical' && (initialising || (
    signedIn && !workspaceError && (hasPredictionAccess === null || (hasPredictionAccess === true && (!cacheReady || !workspaceReady)))
  ));

  const dateRangeValid = Boolean(fromDate && toDate && fromDate <= toDate);
  const canGenerate = canBet && !loadingBatch && !initialising && signedIn && hasPredictionAccess === true && dateRangeValid;
  const atSelectionLimit = selectedBatch.length >= MAX_BATCH;
  const displayedLeagues = searchQuery.trim() ? quickSearchLeagues : popularLeagues;
  const feedback = hasPredictionAccess === true && batchFeedback?.owner === user?.uid &&
    batchFeedback?.mode === predictionMode && batchFeedback?.window === predictionRangeLabel ? batchFeedback : null;
  const generationHint = betDisabledReason
    ?? (hasPredictionAccess === false ? 'Choose an access pass to generate predictions.'
      : hasPredictionAccess === null ? (workspaceError ? 'Retry the access check to continue.' : 'Checking prediction access…')
        : !cacheReady || (predictionMode === 'statistical' && !workspaceReady) ? 'Loading your saved predictions…'
          : !dateRangeValid ? 'Choose an end date on or after the start date.'
            : msLeft > 0 ? `Next request in ${Math.ceil(msLeft / 1000)}s. You can select more leagues now.`
              : selectedBatch.length === 0 ? 'Select at least one league to start.'
                : 'This usually takes about a minute.');

  return (
    <main className="min-h-screen bg-[#0d1626] text-white">
      <header className="border-b border-slate-700">
        <div className="mx-auto max-w-7xl px-4 py-7 sm:px-8 sm:py-10">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">PredictXI Prediction Desk</h1>
            {hasPredictionAccess && <span className="rounded-full border border-emerald-300/30 bg-emerald-300/10 px-3 py-1 text-xs font-bold text-emerald-200">Premium active</span>}
          </div>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base">
            Choose up to {MAX_BATCH} leagues, generate predictions, then review the match probabilities. Add more leagues to build on the results you already have.
          </p>
          {!!allFixtureIds.length && <a href="#prediction-results" className="mt-2 inline-flex min-h-[44px] items-center text-sm font-semibold text-emerald-300 underline underline-offset-4">Jump to predictions</a>}

          {showPredictionGuide && hasPredictionAccess === true && (
            <aside aria-label="How to run predictions" className="mt-4 flex items-start justify-between gap-3 rounded-xl border border-slate-700 bg-[#152136] px-4 py-3">
              <p className="max-w-2xl self-center text-sm text-slate-200">
                Match dates determine which fixtures appear. Saved forecasts show first while missing matches are prepared.
              </p>
              <button type="button" aria-label="Dismiss prediction guide" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-xl hover:bg-slate-700"
                onClick={() => {
                  setShowPredictionGuide(false);
                  try { sessionStorage.setItem('predictxi_prediction_guide_dismissed', 'true'); } catch { /* Use in-memory dismissal. */ }
                }}>×</button>
            </aside>
          )}
          {!initialising && (!signedIn || hasPredictionAccess === false) && (
            <section aria-label="Prediction access" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300/30 bg-emerald-300/10 p-4">
              <div>
                <p className="font-bold">{!signedIn ? 'Sign in to generate predictions' : me?.prediction_access_ends_at ? 'Your premium access has expired' : 'Unlock predictions for your leagues'}</p>
                <p className="mt-1 text-sm text-slate-200">An active prediction pass is required to create a shortlist for your preferred leagues.</p>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Link to="/access" state={{ reason: 'premium-required' }}
                  className="inline-flex min-h-[44px] items-center rounded-lg bg-emerald-300 px-4 text-sm font-bold text-slate-900 hover:bg-emerald-200">
                  View access passes
                </Link>
                {!signedIn && <Link to="#account" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-emerald-200 underline underline-offset-4">Sign in</Link>}
                <Link to="/history" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-emerald-200 underline underline-offset-4">Explore free results</Link>
              </div>
            </section>
          )}
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl items-start gap-5 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,23rem)_minmax(0,1fr)]">
        <aside aria-label="Prediction request" className="min-w-0 space-y-4">
          <section className="rounded-2xl border border-slate-700 bg-[#152136] p-4 sm:p-5" aria-labelledby="league-selection">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="league-selection" className="text-xl font-bold tracking-tight">Select your leagues</h2>
              <p aria-live="polite" className="text-sm font-semibold text-emerald-200">{selectedBatch.length} of {MAX_BATCH} leagues selected</p>
            </div>
            <div aria-hidden="true" className="mt-3 grid grid-cols-4 gap-1.5">
              {Array.from({ length: MAX_BATCH }, (_, index) => (
                <span key={index} className={`h-1 rounded-full ${index < selectedBatch.length ? 'bg-emerald-300' : 'bg-slate-700'}`} />
              ))}
            </div>

            {predictionMode === 'statistical' && hasPredictionAccess === true && savedLeagueNames.length > 0 && (
              <div className="mt-4">
                <h3 className="text-sm font-semibold text-slate-200">Saved leagues</h3>
                <ul aria-label="Saved leagues" className="mt-2 flex flex-wrap gap-1.5">
                  {savedLeagueNames.map(name => <li key={name} className="rounded-full border border-emerald-300/30 px-2.5 py-1 text-xs text-emerald-200">{name}</li>)}
                </ul>
              </div>
            )}
            <div className="mt-4">
              <label htmlFor="league-search" className="text-sm font-semibold text-slate-100">Find a league</label>
              <div className="mt-1.5 flex items-center gap-2">
                <input id="league-search" ref={leagueSearchRef} value={rawSearch} onChange={event => setRawSearch(event.target.value)}
                  placeholder="Search country or league…"
                  className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-slate-500 bg-[#0d1626] px-3 text-sm text-white placeholder:text-slate-400 focus:border-emerald-300" />
                {rawSearch && <button type="button" aria-label="Clear league search" onClick={() => { setRawSearch(''); setSearchQuery(''); }}
                  className="h-11 rounded-lg border border-slate-600 px-3 text-sm text-slate-200 hover:bg-slate-800">Clear</button>}
              </div>
            </div>

            <h3 className="mb-2 mt-4 text-sm font-semibold text-slate-300">{searchQuery.trim() ? 'Search results' : 'Popular leagues'}</h3>
            {leagueLoadFailed && (
              <div className="mb-2 text-sm text-amber-100">
                <p role="alert">Could not load the league catalogue.</p>
                <button type="button" onClick={() => setLeagueLoadAttempt(value => value + 1)}
                  className="min-h-[44px] font-semibold text-emerald-200 underline">Retry loading leagues</button>
              </div>
            )}
            {displayedLeagues.length ? (
              <ul className="max-h-60 space-y-2 overflow-y-auto pr-1">
                {displayedLeagues.map(league => (
                  <li key={league.league.id}>
                    <LeagueOption league={league} selected={isSelected(league.league.id)}
                      disabled={loadingBatch || (atSelectionLimit && !isSelected(league.league.id))}
                      savedStatus={savedStatus(league.league.id)} onToggle={() => toggleLeague(league)} />
                  </li>
                ))}
              </ul>
            ) : !leagueLoadFailed && (
              <p role="status" className="text-sm text-slate-300">{isLoadingLeagues ? 'Loading leagues…' :
                searchQuery.trim() ? 'No leagues match your search.' : 'Search or browse by country to find a league.'}</p>
            )}

            <div className="mt-4 overflow-hidden rounded-xl border border-slate-700 bg-[#111c2e]">
              <button type="button" aria-expanded={!isLeaguesByCountryCollapsed}
                onClick={() => setIsLeaguesByCountryCollapsed(value => !value)}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 text-left text-sm font-semibold hover:bg-slate-800">
                Browse leagues by country <span aria-hidden="true">{isLeaguesByCountryCollapsed ? '+' : '−'}</span>
              </button>
              {!isLeaguesByCountryCollapsed && (
                <div className="max-h-80 overflow-y-auto border-t border-slate-700">
                  {isLoadingLeagues ? (
                    <div className="grid place-items-center py-6"><CircularProgress size={24} aria-label="Loading leagues" /></div>
                  ) : filteredGroups.length === 0 ? (
                    <p className="p-4 text-sm text-slate-300">No leagues found.</p>
                  ) : filteredGroups.map(([country, countryLeagues], index) => (
                    <CountrySection key={country} country={country} leagues={countryLeagues} isOpenDefault={index < 4}
                      isSelected={isSelected} selectionLocked={loadingBatch} atLimit={atSelectionLimit}
                      savedStatus={savedStatus} onToggle={toggleLeague}
                      onSelectAll={() => selectAllInCountry(countryLeagues)} onClearAll={() => clearAllInCountry(countryLeagues)} />
                  ))}
                </div>
              )}
            </div>

            {selectedBatch.length > 0 && (
              <div className="mt-4">
                <ul aria-label="Selected leagues" className="flex flex-wrap gap-2">
                  {selectedBatch.map(league => (
                    <li key={league.league.id}>
                      <button type="button" aria-label={`Remove ${league.league.name}`} disabled={loadingBatch} onClick={() => toggleLeague(league, false)}
                        className="inline-flex min-h-[36px] items-center gap-2 rounded-full border border-emerald-300/40 px-3 text-xs font-semibold text-emerald-200 hover:bg-emerald-300/10">
                        {league.league.name} <span aria-hidden="true">×</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <button type="button" onClick={resetSelection} disabled={loadingBatch}
                  className="min-h-[44px] text-xs font-semibold text-slate-300 underline underline-offset-4 disabled:opacity-50">Clear selected leagues</button>
              </div>
            )}

            <div className="mt-4 border-t border-slate-700 pt-4">
              <h3 className="text-sm font-bold">Match dates</h3>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div className="min-w-0">
                  <label htmlFor="prediction-from" className="mb-1 block text-xs text-slate-300">From</label>
                  <DatePicker id="prediction-from" wrapperClassName="w-full" className="min-h-[44px] w-full rounded-lg border border-slate-500 bg-white px-2 text-sm text-slate-900"
                    disabled={loadingBatch || !cacheReady || predictionMode === 'statistical' && !workspaceReady}
                    selected={fromDate} maxDate={maxPredictionDate} onChange={(date: Date | null) => { if (date) setFromDate(date); }} />
                </div>
                <div className="min-w-0">
                  <label htmlFor="prediction-to" className="mb-1 block text-xs text-slate-300">To</label>
                  <DatePicker id="prediction-to" wrapperClassName="w-full" className="min-h-[44px] w-full rounded-lg border border-slate-500 bg-white px-2 text-sm text-slate-900"
                    disabled={loadingBatch || !cacheReady || predictionMode === 'statistical' && !workspaceReady}
                    selected={toDate} maxDate={maxPredictionDate} onChange={(date: Date | null) => { if (date) setToDate(date); }} />
                </div>
              </div>
              {me && predictionDeadline !== null && hasPredictionAccess && (
                <p className="mt-2 text-xs leading-relaxed text-slate-300">
                  Eligible kickoffs must be before {new Date(predictionDeadline).toLocaleString()}. Your pass expiry or the seven-day limit applies, whichever is sooner.
                </p>
              )}
            </div>

            {!aiResearchActive && <><button type="button" onClick={() => handleBet(true)} disabled={!canGenerate} aria-describedby="prediction-request-hint"
              className="mt-5 flex min-h-[48px] w-full items-center justify-center rounded-lg bg-emerald-300 px-4 text-sm font-extrabold text-slate-900 enabled:hover:bg-emerald-200 disabled:bg-slate-700 disabled:text-slate-300">
              {loadingBatch ? 'Preparing forecasts…' : 'Generate Predictions'}
            </button>
            <p id="prediction-request-hint" className="mt-2 text-center text-xs leading-relaxed text-slate-300">
              {loadingBatch ? 'Your request is in progress.' : generationHint}
            </p></>}
          </section>

          <section aria-label="Prediction settings" className="rounded-2xl border border-slate-700 bg-[#152136] p-4">
            <h2 className="text-sm font-bold">Prediction model</h2>
            <div className="mt-2 inline-flex flex-wrap gap-1 rounded-lg border border-slate-600 bg-[#0d1626] p-1" role="group" aria-label="Prediction model">
              {predictionModels.map(mode => (
                <button key={mode} type="button" disabled={loadingBatch} aria-pressed={(aiResearchActive ? 'ai_research' : predictionMode) === mode}
                  onClick={() => changePredictionMode(mode)}
                  className={`min-h-[40px] rounded-md px-3 text-xs font-bold ${(aiResearchActive ? 'ai_research' : predictionMode) === mode ? 'bg-emerald-300/20 text-emerald-200' : 'text-slate-200 hover:bg-slate-800'}`}>
                  {mode === 'ai_research' ? 'AI Research' : mode === 'statistical' ? 'Statistical' : 'Legacy rules'}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {aiResearchActive ? 'Review independent research and suggested selections for stored forecasts.'
                : predictionMode === 'statistical' ? 'Review published model probabilities and suggested selections.'
                  : 'Use the original rule-based filters to find matching fixtures.'}
            </p>
            {predictionMode === 'legacy' && (
              <div className="mt-4 border-t border-slate-700 pt-2">
                <button type="button" aria-expanded={!isBetOptionsCollapsed} onClick={() => setIsBetOptionsCollapsed(value => !value)}
                  className="flex min-h-[44px] w-full items-center justify-between text-left text-sm font-bold">
                  Prediction options <span className="text-xs font-normal text-slate-300">{selectedOptions.length} selected</span>
                </button>
                {!isBetOptionsCollapsed && (
                  <div className="grid max-h-72 gap-2 overflow-y-auto pr-1">
                    {betOptions.map(option => {
                      const selected = selectedOptions.some(entry => entry.id === option.id);
                      return <button key={option.id} type="button" aria-pressed={selected} disabled={loadingBatch}
                        onClick={() => addOrRemoveBetOptions(option.id)}
                        className={`rounded-lg border px-3 py-2 text-left ${selected ? 'border-emerald-300/60 bg-emerald-300/10' : 'border-slate-700 bg-[#0d1626]'}`}>
                        <span className="block text-sm font-semibold">{option.name}</span>
                        <span className="mt-1 block text-xs text-slate-300">{option.description || option.shortName}</span>
                      </button>;
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        </aside>

        {aiResearchActive ? <AIResearchPanel key={user?.uid} start={moment(fromDate).format('YYYY-MM-DD')}
          end={moment(toDate).format('YYYY-MM-DD')} leagues={selectedBatch.map(league => league.league.id)} />
        : <section aria-labelledby="prediction-results" className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="prediction-results" tabIndex={-1} className="scroll-mt-4 text-2xl font-extrabold tracking-tight">Your predictions</h2>
              <p className="mt-1 text-sm text-slate-300">{predictionRangeLabel}</p>
            </div>
            {hasPredictionAccess && (allFixtureIds.length > 0 || feedback) && (
              <button type="button" onClick={addMoreLeagues} disabled={loadingBatch}
                className="min-h-[44px] rounded-lg border border-emerald-300/60 px-4 text-sm font-bold text-emerald-200 hover:bg-emerald-300/10 disabled:opacity-50">
                <span aria-hidden="true">+ </span>Add More Leagues
              </button>
            )}
          </div>
          {feedback && (
            <p role="status" className={`rounded-xl border p-4 text-sm ${feedback.fixtures ? 'border-emerald-300/40 bg-emerald-300/10 text-emerald-100' : 'border-slate-600 bg-[#152136] text-slate-200'}`}>
              {feedback.fixtures ? (
                <><strong>{feedback.partial ? 'Some predictions are ready.' : 'Predictions ready.'}</strong>{' '}
                  {feedback.fixtures} {feedback.fixtures === 1 ? 'match' : 'matches'} in this request. Use Add More Leagues to start another request.</>
              ) : 'This request found no predictions for the selected leagues and dates. Try a different league or date range.'}
            </p>
          )}
          {workspaceRestoring && <WorkspaceRestoreLoader checkingAccess={initialising || hasPredictionAccess === null} />}
          {workspaceError && <div role="alert" className="rounded-xl border border-amber-400/40 p-3 text-sm text-amber-100">
            {workspaceError}
            <button type="button" onClick={() => { setWorkspaceError(''); setRestoreAttempt(value => value + 1); }} className="ml-3 underline">Retry access and saved predictions</button>
          </div>}
          {loadingBatch && <div ref={predictionLoaderRef} className="scroll-mt-4">
            <PredictionLoader leagueCount={requestLeagueCount} statistical={predictionMode === 'statistical'} hasPreviousForecasts={allFixtureIds.length > 0} leagueProgress={Object.values(leagueProgress)} />
          </div>}
          <LeagueLoadErrors failures={Object.values(failedLeagueLoads)} warnings={fixtureLoadWarnings}
            loading={loadingBatch} retryingIds={retryingLeagueIds} onRetry={failures => handleBet(true, failures)} />
          {highlightsLoading && !loadingBatch && <p role="status" className="text-sm text-slate-300">
            <span aria-hidden="true" className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-slate-500 border-t-emerald-300 motion-reduce:animate-none" />
            Checking forecast highlights…
          </p>}
          {currentHighlights?.error && analysisReady && !loadingBatch && <div className="rounded-xl border border-amber-300/40 p-3 text-sm text-amber-100">
            <p role="alert">Forecast highlights could not be loaded. {currentHighlights.error}</p>
            <button type="button" onClick={() => { setHighlightResult(undefined); setHighlightAttempt(value => value + 1); }} className="min-h-[44px] font-semibold underline">
              Retry forecast highlights
            </button>
          </div>}
          {refreshedSuggestions?.error && statisticalReady && !loadingBatch && <div className="rounded-xl border border-amber-300/40 p-3 text-sm text-amber-100">
            <p role="alert">Current forecasts for the suggested list could not be loaded. {refreshedSuggestions.error}</p>
            <button type="button" className="min-h-[44px] font-semibold underline" onClick={() => {
              setCurrentSuggestions(undefined);
              setSuggestionAttempt(value => value + 1);
            }}>Retry current forecasts</button>
          </div>}
          {!workspaceRestoring && <SuggestedBetList
            key={user?.uid ?? 'guest'}
            refresh={highlightAttempt}
            predictions={suggestionPredictions}
            hasSavedForecasts={visibleForecasts.length > 0}
            usesLatestVersions={shortlistInput.needsCurrentVersions && !!refreshedSuggestions && !refreshedSuggestions.error}
            loading={loadingBatch || loadingSuggestionVersions}
            statistical={predictionMode === 'statistical'}
            ready={!initialising && workspaceReady && hasPredictionAccess === true}
            selectedPickKeys={selectedStatisticalPickKeys}
            onReview={prediction => onFixtureClick(prediction.fixture)()}
            onTogglePick={toggleStatisticalPick}
          />}
          <details open aria-busy={loadingBatch || workspaceRestoring} className="rounded-2xl border border-slate-700 bg-[#152136] p-4">
            <summary className="cursor-pointer py-2 text-base font-bold text-white">
              {predictionMode === 'statistical' ? 'All forecasts and market details' : 'Legacy fixture results'} · {workspaceRestoring && allFixtureIds.length === 0 ? 'Loading…' : `${allFixtureIds.length} fixtures`}
            </summary>
            <div className="mb-3 flex justify-end">
              <button type="button" onClick={clearPredictions} disabled={loadingBatch || clearingPredictions || !cacheReady || predictionMode === 'statistical' && !workspaceReady}
                className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-50">Clear predictions</button>
            </div>
            {predictionMode === 'statistical' && allFixtureIds.length > 0 && <ForecastFilters
              value={fixtureFilter}
              onChange={setFixtureFilter}
              total={allFixtureIds.length}
              shown={displayedFixtureIds.length}
              highlighted={forecastIndex.highlighted.length}
              byMarket={forecastIndex.byMarket}
              status={filterStatus}
            />}
            {displayedFixtureIds.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Forecast expansion controls">
                <button type="button" onClick={() => setExpandedForecasts(previous => ({ ...previous, ...Object.fromEntries(displayedFixtureIds.map(id => [id, true])) }))}
                  className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700">Expand all</button>
                <button type="button" onClick={() => setExpandedForecasts(previous => ({ ...previous, ...Object.fromEntries(displayedFixtureIds.map(id => [id, false])) }))}
                  className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700">Collapse all</button>
              </div>
            )}
            {allFixtureIds.length === 0 && (loadingBatch || workspaceRestoring) ? (
              <div aria-hidden="true" className="space-y-3 py-3">
                {[0, 1, 2].map(row => <div key={row} className="rounded-xl border border-slate-700/60 bg-slate-900 p-4 motion-safe:animate-pulse">
                  <div className="mb-3 h-3 w-2/5 rounded bg-slate-700" />
                  <div className="grid grid-cols-3 gap-2">{[0, 1, 2].map(cell => <div key={cell} className="h-12 rounded bg-slate-800" />)}</div>
                </div>)}
              </div>
            ) : allFixtureIds.length === 0 ? (
              <div className="grid place-items-center py-16 text-sm text-slate-400">
                {Object.keys(failedLeagueLoads).length > 0 || fixtureLoadWarnings.length > 0 ? (
                  <p className="max-w-xl text-center text-sm text-slate-200">Some data could not be loaded. See the notice and retry controls above.</p>
                ) : feedback?.fixtures === 0 || (predictionMode === 'statistical' && savedLeagues.length > 0) ? (
                  <div className="max-w-xl text-center text-xs text-slate-300">
                    No forecasts are available in this date range.
                  </div>
                ) : (
                  hasPredictionAccess ? 'Select leagues and generate predictions to see match forecasts here.' : 'Match forecasts appear here when you generate predictions with an active pass.'
                )}
              </div>
            ) : displayedFixtureIds.length === 0 ? (
              <div className="grid justify-items-center gap-2 rounded-xl border border-dashed border-slate-600 bg-[#0d1626] px-4 py-9 text-center">
                <p className="text-sm font-semibold text-slate-200">No fixtures match these highlights.</p>
                <button type="button" onClick={() => setFixtureFilter('all')}
                  className="min-h-[44px] rounded-lg px-3 text-sm font-semibold text-emerald-200 underline underline-offset-4 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
                  Show all fixtures
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {displayedFixtureIds.map((fixtureId) => {
                  const enginePrediction = predictionMode === 'statistical' ? enginePredictions[Number(fixtureId)] : undefined;
                  const currentFixture = enginePrediction?.fixture ?? currentFixtures.find(fixture => String(fixture.fixture.id) === fixtureId);
                  if (!currentFixture) return null;
                  const savedOnly = enginePrediction?.isActionable === false;
                  const expanded = expandedForecasts[fixtureId] === true;
                  const finalScore = currentFixture.fixture.status.short === 'FT' ? currentFixture.score?.fulltime : null;
                  const matchLabel = `${currentFixture.teams.home.name} vs ${currentFixture.teams.away.name}`;
                  const matchingMarkets = enginePrediction && filterStatus === 'ready' && Array.isArray(fixtureFilter)
                    ? fixtureFilter.filter(market => forecastIndex.byMarket.get(market)?.has(fixtureId)) : [];

                  return (
                    <article key={fixtureId} className="rounded-xl border border-slate-700 bg-[#0d1626] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-slate-300">
                        <span className="font-semibold text-emerald-200">{currentFixture.league.name} · {currentFixture.league.country}</span>
                        <time dateTime={currentFixture.fixture.date}>{toMomentDate(currentFixture.fixture.date).format('DD MMM YYYY · HH:mm')}</time>
                      </div>
                      <h3 className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-bold">
                        <span className="flex min-w-0 items-center gap-2">
                          <img src={currentFixture.teams.home.logo} alt="" className="h-7 w-7 shrink-0 rounded bg-slate-800 object-contain p-0.5" />
                          <span className="min-w-0 break-words">{currentFixture.teams.home.name}</span>
                        </span>
                        <span className="text-xs font-normal text-slate-300">vs</span>
                        <span className="flex min-w-0 items-center gap-2">
                          <img src={currentFixture.teams.away.logo} alt="" className="h-7 w-7 shrink-0 rounded bg-slate-800 object-contain p-0.5" />
                          <span className="min-w-0 break-words">{currentFixture.teams.away.name}</span>
                        </span>
                      </h3>
                      {matchingMarkets.length > 0 && <ul aria-label="Matching highlights" className="mt-2 flex flex-wrap gap-1.5">
                        {matchingMarkets.map(market => (
                          <li key={market} className="rounded-full border border-emerald-300/30 bg-emerald-300/10 px-2 py-0.5 text-xs font-medium text-emerald-100">
                            {marketFilterLabel(market)}
                          </li>
                        ))}
                      </ul>}
                      {savedOnly && <p className="mt-2 text-xs text-slate-300">Saved forecast · for review</p>}
                      {finalScore && Number.isFinite(finalScore.home) && Number.isFinite(finalScore.away) && (
                        <p className="mt-2 text-sm font-bold text-slate-200">Final score · {finalScore.home}–{finalScore.away}</p>
                      )}
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" aria-expanded={expanded} aria-controls={`forecast-content-${fixtureId}`}
                          aria-label={`${expanded ? 'Collapse' : 'Expand'} forecast for ${matchLabel}`}
                          onClick={() => setExpandedForecasts(previous => ({ ...previous, [fixtureId]: !expanded }))}
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-600 px-3 text-xs font-bold text-emerald-200 hover:bg-slate-800">
                          {expanded ? 'Hide predictions' : 'Show predictions'}
                          <svg aria-hidden="true" className={`h-4 w-4 ${expanded ? 'rotate-180' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </button>
                        <button type="button" onClick={onFixtureClick(currentFixture)}
                          className="min-h-[44px] rounded-lg px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800">
                          View details
                        </button>
                      </div>

                      <div id={`forecast-content-${fixtureId}`} hidden={!expanded} className="mt-2">
                        {predictionMode === 'statistical' && enginePrediction && (
                          <EnginePredictionPanel
                            prediction={enginePrediction}
                            highlights={currentHighlights?.matches[currentFixture.fixture.id]}
                            additionalFrontendPredictionFilters={currentHighlights?.additionalFrontendPredictionFilters}
                            highlightsLoading={highlightsLoading}
                            savedOnly={savedOnly}
                            oddsMessage={oddsLoadMessages[currentFixture.fixture.id]}
                            onCaptureOdds={capturePaperOdds}
                          />
                        )}

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {predictionMode === 'legacy' && groupedData[currentFixture.fixture.id]?.map((option) => {
                            const favorite = isFavoritePrediction(currentFixture.fixture.id, option.id);
                            return (
                              <div key={option.id} className="rounded-lg border border-sky-400/20 bg-sky-500/10 p-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-semibold text-sky-100">{option.shortName}</span>
                                  <button
                                    onClick={() => toggleFavoritePrediction(currentFixture, option)}
                                    className={`rounded-md px-2 py-1 text-[10px] font-semibold ${
                                      favorite
                                        ? 'border border-cyan-400/50 bg-cyan-500/20 text-cyan-100'
                                        : 'border border-slate-600 bg-slate-800 text-slate-300'
                                    }`}
                                  >
                                    {favorite ? 'Saved' : 'Save'}
                                  </button>
                                </div>
                                <div className="mt-1 text-[10px] text-slate-200">{option.description || option.name}</div>
                                {LEGACY_FORECAST_IDS[option.id] && <div className="mt-1 text-[9px] text-slate-400">Probability unavailable: legacy rules return a match flag, not a probability. No threshold-based highlight.</div>}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </details>
          {selectedPaperPicks.length > 0 && (
            <details className="mb-2 border-t border-slate-700/60 pt-2">
              <summary className="cursor-pointer text-xs font-semibold text-slate-300">
                My saved picks · {selectedPaperPicks.length} selected
              </summary>
                <div className="mt-2 space-y-1.5">
                  {selectedPaperPicks.map((pick) => {
                    const key = `${pick.fixtureId}:${pick.marketId}`;
                    return (
                      <div key={key} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-700 bg-slate-950/70 p-2 text-[10px]">
                        <div className="text-slate-200">
                          <span className="font-semibold">{pick.homeTeam} vs {pick.awayTeam}</span>
                          {' · '}{pick.label}
                          {' · model '}{pct(pick.modelProbability)}
                          {' · odds '}{pick.decimalOdds.toFixed(2)}{pick.bookmaker ? ` ${pick.bookmaker}` : ''}
                          {' · edge '}{pct(pick.edge, 1)}
                          {' · EV '}{pct(pick.expectedValue, 1)}
                          {pick.settled && (
                            <p className="mt-1 font-semibold">
                              {pick.settled.won === null ? 'Push' : pick.settled.won ? 'Won' : 'Lost'} · Final score {pick.settled.homeGoals}–{pick.settled.awayGoals}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const next = selectedStatisticalPickKeys.filter((existing) => existing !== key);
                            setSelectedStatisticalPickKeys(next);
                            try { localStorage.setItem(STATISTICAL_PICKS_KEY, JSON.stringify(next)); } catch {}
                          }}
                          className="rounded border border-slate-600 px-2 py-1 text-slate-300 hover:border-rose-400/50 hover:text-rose-200"
                        >
                          Remove
                        </button>
                      </div>
                    );
                  })}
                  <div className="text-[9px] text-slate-500">Selections from the same match are correlated; this list does not account for combined stake or portfolio risk.</div>
                </div>
            </details>
          )}

          <div className="rounded-2xl border border-slate-700/60 bg-slate-900/80 p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-sm font-semibold text-slate-100">Favorite Predictions</div>
              {favoritePredictions.length > 0 && (
                <button
                  onClick={() => setFavoritePredictions([])}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
                >
                  Clear all
                </button>
              )}
            </div>

            {favoritePredictions.length === 0 ? (
              <div className="py-4 text-xs text-slate-400">Save predictions from fixture cards and they will appear here.</div>
            ) : (
              <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                {favoritePredictions.map((favorite) => (
                  <div key={`${favorite.fixtureId}-${favorite.optionId}`} className="rounded-xl border border-slate-700/60 bg-slate-900 p-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="rounded-md border border-sky-400/30 bg-sky-500/10 px-2 py-1 text-[11px] font-semibold text-sky-100">
                        {favorite.optionShortName}
                      </div>
                      <div className="text-[10px] text-slate-400">Saved {moment(favorite.savedAt).fromNow()}</div>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs text-slate-100">
                        <img src={favorite.homeTeamLogo} alt="" className="h-4 w-4" />
                        <span>{favorite.homeTeamName}</span>
                      </div>
                      <span className="text-[10px] text-slate-500">vs</span>
                      <div className="flex items-center gap-2 text-xs text-slate-100">
                        <span>{favorite.awayTeamName}</span>
                        <img src={favorite.awayTeamLogo} alt="" className="h-4 w-4" />
                      </div>
                    </div>

                    <div className="mt-1 text-[11px] text-slate-300">{favorite.optionDescription}</div>
                    <div className="mt-1 text-[10px] text-slate-400">
                      {favorite.leagueName} ({favorite.leagueCountry}) · {toMomentDate(favorite.fixtureDate).format('DD MMM YYYY HH:mm')}
                    </div>

                    <div className="mt-2 flex items-center gap-2">
                      <button
                        onClick={() => openFavoriteFixture(favorite)}
                        className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20"
                      >
                        View fixture
                      </button>
                      <button
                        onClick={() =>
                          setFavoritePredictions((prev) =>
                            prev.filter(
                              (item) => !(item.fixtureId === favorite.fixtureId && item.optionId === favorite.optionId)
                            )
                          )
                        }
                        className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>


        </section>}
      </div>

      {/* Modal (unchanged) */}
      <Modal
        isOpen={isModalOpen}
        onRequestClose={toggleModal}
        overlayClassName="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
        className="absolute left-1/2 top-10 z-50 h-[80vh] w-[92vw] -translate-x-1/2 overflow-hidden rounded-2xl border border-slate-700/60 bg-slate-900 shadow-2xl outline-none sm:w-[80vw] lg:w-[70vw]"
        contentLabel="Fixture details"
      >
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between border-b border-slate-700/60 px-5 py-3">
            <div className="flex items-center gap-3">
              {selectedFixtureRow && (
                <>
                  <img src={selectedFixtureRow.teams.home.logo} alt="" className="h-6 w-6" />
                  <span className="text-sm font-semibold text-slate-100">{selectedFixtureRow.teams.home.name}</span>
                  <span className="text-xs text-slate-400">vs</span>
                  <span className="text-sm font-semibold text-slate-100">{selectedFixtureRow.teams.away.name}</span>
                  <img src={selectedFixtureRow.teams.away.logo} alt="" className="h-6 w-6" />
                </>
              )}
            </div>
            <button onClick={toggleModal} className="rounded-xl bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-700">Close</button>
          </div>

          <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-5 md:grid-cols-3">
            <div className="rounded-2xl border border-slate-700/60 bg-slate-900 p-3">
              <div className="mb-2 text-sm font-semibold text-slate-100">Head to Head</div>
              <div className="space-y-2">
                {selectedFixtureRow && getH2HFixtures({ teamOneId: selectedFixtureRow.teams.home.id, teamTwoId: selectedFixtureRow.teams.away.id, allFixtures }).map((fx) => (
                  <FixtureRowCompact key={fx.fixture.id} fixture={fx} />
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-700/60 bg-slate-900 p-3">
              <div className="mb-2 text-sm font-semibold text-slate-100">Home Team – Last 5</div>
              <div className="space-y-2">
                {selectedFixtureRow && getLastFiveTeamFixtures({ teamId: selectedFixtureRow.teams.home.id, allFixtures }).map((fx) => (
                  <FixtureRowCompact key={fx.fixture.id} fixture={fx} />
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-700/60 bg-slate-900 p-3">
              <div className="mb-2 text-sm font-semibold text-slate-100">Away Team – Last 5</div>
              <div className="space-y-2">
                {selectedFixtureRow && getLastFiveTeamFixtures({ teamId: selectedFixtureRow.teams.away.id, allFixtures }).map((fx) => {
                  return (
                  <FixtureRowCompact key={fx.fixture.id} fixture={fx} />
                )})}
              </div>
            </div>

            <div className="md:col-span-3">
              <div className="rounded-2xl border border-slate-700/60 bg-slate-900 p-3">
                <div className="mb-2 text-sm font-semibold text-slate-100">League Standings (Both Teams)</div>
                <StandingsHeader />
                <div className="mt-1">
                  {fixtureTeamsStandings && fixtureTeamsStandings.length > 0 ? (
                    fixtureTeamsStandings.map((s) => <StandingsRow key={s.team.id} s={s} />)
                  ) : (
                    <div className="py-6 text-center text-xs text-slate-400">Standings not available for this fixture.</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </Modal>
    </main>
  );
};

export default BetAndFixturesScreen;
