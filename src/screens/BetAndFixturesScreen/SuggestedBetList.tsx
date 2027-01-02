import React, { useEffect, useId, useRef, useState } from 'react';
import moment from 'moment';
import { FixturePrediction, MarketValue } from '../../prediction-engine/types';
import { BetListSuggestion, getSuggestedBetList } from '../../services/predictions';
import { marketDisplayLabel, selectionAlternativeLabel } from '../../services/predictions/market-label';
import { ForecastHighlight } from './ForecastHighlight';
import { ProbabilityTrack } from './ProbabilityTrack';

export const DEFAULT_BET_LIST_SIZE = 5;

/** Display-only strings, matching the backend's `priceStatus`/`family` enum
 * values. Zero decision logic lives here - which status/family a suggestion
 * gets is computed server-side; this just turns the resulting code into
 * readable text. */
const PRICE_STATUS_LABELS: Record<BetListSuggestion['priceStatus'], string> = {
  checked: 'Price checks passed',
  unqualified: 'Priced · value checks not met',
  stale: 'Stale quote · refresh needed',
  unpriced: 'Forecast only · odds unavailable',
};
const FORECAST_FAMILY_LABELS: Record<string, string> = {
  result: 'Match result',
  team_scoring: 'Team to score',
  btts: 'Both teams to score',
  totals: 'Goal totals',
  total_ranges: 'Total goal ranges',
  team_goals: 'Team goal totals and ranges',
};

const formatSuggestionsForClipboard = (
  suggestions: BetListSuggestion[],
  predictionsById: Map<number, FixturePrediction>,
) => [
  'Suggested bet list — one market per match',
  'Forecast-based suggestions; outcomes and profit are not guaranteed. Review each entry individually.',
  ...suggestions.map((suggestion, index) => {
    const prediction = predictionsById.get(suggestion.providerFixtureId);
    const fixture = prediction?.fixture;
    const quote = suggestion.priceStatus === 'unpriced' ? 'No available odds'
      : `Odds ${suggestion.decimalOdds?.toFixed(2)}${suggestion.bookmaker ? ` (${suggestion.bookmaker})` : ''}`;
    const marketLabel = marketDisplayLabel(suggestion.marketId, suggestion.marketLabel);
    const header = fixture
      ? `${index + 1}. ${fixture.teams.home.name} vs ${fixture.teams.away.name} | ${fixture.league.name} | ${fixture.fixture.date}`
      : `${index + 1}. ${marketLabel}`;
    const threshold = suggestion.preference.suggest === null
      ? 'Meets the model’s probability rules'
      : `Threshold ${(suggestion.preference.suggest * 100).toFixed(0)}%`;
    return `${header}\n${marketLabel} | Forecast ${(suggestion.probability * 100).toFixed(2)}% | ${threshold}\n${suggestion.explanation}\n${quote} | ${PRICE_STATUS_LABELS[suggestion.priceStatus]}${suggestion.preference.isRange ? '\nSource: base scoreline model, separate from prior-blended totals.' : ''}${suggestion.historyLimited ? '\nLimited team history; inspect the statistics.' : ''}${suggestion.impliedBy && suggestion.preference.suggest !== null ? '\nQualifies via combined markets that already passed their own thresholds.' : ''}${suggestion.diversityAlternative ? `\nChosen for variety; strongest qualifying option for this match: ${selectionAlternativeLabel(suggestion.diversityAlternative.label)} (${(suggestion.diversityAlternative.probability * 100).toFixed(2)}%).` : ''}`;
  }),
].join('\n\n');

export const SuggestedBetList: React.FC<{
  predictions: FixturePrediction[];
  refresh?: number;
  hasSavedForecasts?: boolean;
  usesLatestVersions?: boolean;
  loading: boolean;
  statistical: boolean;
  ready?: boolean;
  selectedPickKeys: string[];
  onReview: (prediction: FixturePrediction) => void;
  onTogglePick: (fixtureId: number, market: MarketValue) => void;
}> = ({ predictions, refresh, hasSavedForecasts, usesLatestVersions, loading, statistical, ready = true, selectedPickKeys, onReview, onTogglePick }) => {
  const [expanded, setExpanded] = useState(true);
  const contentId = useId();
  const [limit, setLimit] = useState(DEFAULT_BET_LIST_SIZE);
  const [copyMessage, setCopyMessage] = useState('');
  const [result, setResult] = useState<{
    suggestions: BetListSuggestion[];
    additionalFrontendPredictionFilters: boolean;
    predictionsById: Map<number, FixturePrediction>;
    limit: number;
  }>();
  const [attempt, setAttempt] = useState(0);
  const [fetchError, setFetchError] = useState('');
  const [completedRequest, setCompletedRequest] = useState<{ predictions: FixturePrediction[]; limit: number; attempt: number }>();
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!ready || !statistical || (!loading && !predictions.length)) {
      setResult(undefined);
      setFetchError('');
      setCompletedRequest(undefined);
      return;
    }
    if (loading) return;
    const requestId = ++requestIdRef.current;
    setFetchError('');
    const request = { predictions, limit, attempt };
    getSuggestedBetList({ predictions, limit })
      .then((response) => {
        if (requestIdRef.current !== requestId) return;
        if (!Array.isArray(response.data.response) || response.data.errors?.length) {
          throw new Error('The server returned an incomplete suggested bet list.');
        }
        setResult({
          suggestions: response.data.response,
          additionalFrontendPredictionFilters: response.data.additionalFrontendPredictionFilters,
          predictionsById: new Map(predictions.map(prediction => [prediction.fixture.fixture.id, prediction])),
          limit,
        });
        setCompletedRequest(request);
      })
      .catch((error) => {
        if (requestIdRef.current !== requestId) return;
        setFetchError(error instanceof Error ? error.message : 'Could not load the suggested bet list.');
        setCompletedRequest(request);
      });
    return () => { requestIdRef.current += 1; };
  }, [predictions, limit, statistical, ready, attempt, loading, refresh]);

  const currentResult = ready && statistical && (loading || predictions.length > 0) ? result : undefined;
  const suggestions = currentResult?.suggestions ?? [];
  const engineOnly = currentResult?.additionalFrontendPredictionFilters === false;
  const analysisPending = predictions.length > 0 && (completedRequest?.predictions !== predictions
    || completedRequest.limit !== limit || completedRequest.attempt !== attempt);
  const isLoading = ready && statistical && (loading || analysisPending);
  const showError = ready && statistical && !isLoading && !!fetchError;
  const familyCount = new Set(suggestions.map((suggestion) => suggestion.family)).size;
  const checkedCount = suggestions.filter((suggestion) => suggestion.priceStatus === 'checked').length;
  const copyList = async () => {
    try {
      if (!currentResult) return;
      await navigator.clipboard.writeText(formatSuggestionsForClipboard(suggestions, currentResult.predictionsById));
      setCopyMessage('List copied.');
    } catch { setCopyMessage('Copy is unavailable in this browser. You can select the list text below.'); }
  };

  return <section aria-label="Suggested bet list" className="rounded-2xl border border-slate-700 bg-[#152136] p-4 sm:p-5">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-lg font-bold text-white">Suggested bet list <span className="text-cyan-200">· {suggestions.length}</span></h2>
      <button type="button" aria-expanded={expanded} aria-controls={contentId}
        aria-label={expanded ? 'Collapse suggested bet list' : 'Expand suggested bet list'}
        onClick={() => setExpanded(open => !open)}
        className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-lg border border-slate-600 px-3 text-xs font-semibold text-cyan-100 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300">
        {expanded ? 'Collapse' : 'Expand'}
        <span aria-hidden="true" className={`h-2 w-2 border-b-2 border-r-2 border-cyan-200 transition-transform motion-reduce:transition-none ${expanded ? '-rotate-[135deg]' : 'rotate-45'}`} />
      </button>
    </div>
    <div id={contentId} hidden={!expanded}>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-md text-xs text-slate-300">One qualifying prediction per upcoming match. See the model’s estimate and the status of available prices.</p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-slate-300">Up to{' '}
            <select aria-label="Suggested bet list size" disabled={loading} value={limit} onChange={event => { setLimit(Number(event.target.value)); setCopyMessage(''); }} className="rounded-lg border border-slate-600 bg-slate-800 px-2 py-1.5 text-slate-100">
              {[3, 5, 8, 10].map(size => <option key={size} value={size}>{size} matches</option>)}
            </select>
          </label>
          <button type="button" disabled={isLoading || !suggestions.length} onClick={copyList} className="rounded-lg border border-cyan-400/40 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/10 disabled:cursor-not-allowed disabled:opacity-50">Copy list</button>
        </div>
      </div>
      {usesLatestVersions && <p className="mt-2 text-xs text-slate-300">Suggestions use the latest eligible forecasts. Saved cards retain the version you generated.</p>}
      <p className="mt-2 text-xs text-slate-400">{engineOnly ? 'The model’s price checks determine which highlighted forecasts can appear here.'
        : 'Suggestions use the configured market thresholds.'} Open the analysis to see why a market was selected.</p>
      <p className="mt-2 text-xs text-amber-200">Percentages estimate the likelihood of specific match outcomes. They are separate from historical performance.</p>
      {copyMessage && <p role="status" className="mt-2 text-xs text-slate-200">{copyMessage}</p>}
      {isLoading && <p aria-live="polite" className="mt-3 text-sm text-cyan-100">
        <span aria-hidden="true" className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-slate-500 border-t-cyan-200 motion-reduce:animate-none" />
        {suggestions.length ? 'Updating the suggested list. Your previous selections are shown below.' : 'Preparing the suggested list…'}
      </p>}
      {showError && (
        <div className="mt-3 rounded-lg border border-amber-300/40 p-3">
          <p role="alert" className="text-sm text-amber-200">Suggested list could not be updated. {fetchError}{suggestions.length > 0 && ' Your previous selections are shown below.'}</p>
          <button type="button" disabled={loading} onClick={() => setAttempt(value => value + 1)}
            className="min-h-[44px] text-sm font-semibold text-emerald-200 underline underline-offset-4 disabled:opacity-50">Retry suggested list</button>
        </div>
      )}
      {!statistical ? <p className="mt-3 text-sm text-slate-300">Switch to Statistical to generate this list. Legacy rules do not supply forecast probabilities.</p>
        : !suggestions.length ? (!showError && <p className="mt-3 text-sm text-slate-300">{isLoading ? 'Your suggested list will appear when forecasts are ready.' : !ready ? 'An active pass and match forecasts are needed to build a suggested list.' : predictions.length
          ? (engineOnly ? 'No upcoming matches passed the model’s price checks.' : 'No upcoming matches meet your suggestion thresholds.') : hasSavedForecasts ? 'Saved forecasts are available below. Suggestions use current pre-match forecasts.' : 'Load match forecasts to see suggested selections.'}</p>)
        : <>
          <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-300">
            <span>{suggestions.length} of up to {currentResult?.limit ?? limit} matches</span><span>·</span><span>{familyCount} market {familyCount === 1 ? 'type' : 'types'}</span><span>·</span><span>{checkedCount} with price checks passed</span><span>·</span><span>{suggestions.length - checkedCount} need price review</span>
          </div>
          <ol className="mt-3 space-y-3">
            {suggestions.map((suggestion, index) => {
              const { marketId, marketLabel, preference, probability, priceStatus, historyLimited, impliedBy, diversityAlternative, family, decimalOdds, bookmaker } = suggestion;
              const label = marketDisplayLabel(marketId, marketLabel);
              const prediction = currentResult?.predictionsById.get(suggestion.providerFixtureId);
              if (!prediction) return null;
              const fixture = prediction.fixture;
              const market = prediction.markets.find((entry) => entry.marketId === marketId);
              const key = `${suggestion.providerFixtureId}:${marketId}`;
              const picked = selectedPickKeys.includes(key);
              return <li key={key} className="rounded-xl border border-slate-700 bg-[#0d1626] p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">{index + 1}. {fixture.teams.home.name} vs {fixture.teams.away.name}</h3>
                    <p className="mt-1 text-xs text-slate-400">{fixture.league.name} · {moment(fixture.fixture.date).format('DD MMM HH:mm')}</p>
                  </div>
                  <span className={`rounded-full border px-2 py-1 text-[10px] font-semibold ${priceStatus === 'checked' ? 'border-emerald-400/40 text-emerald-200' : 'border-amber-400/30 text-amber-200'}`}>{PRICE_STATUS_LABELS[priceStatus]}</span>
                </div>
                <div className="mt-3 font-bold text-emerald-200">{label} · {(probability * 100).toFixed(2)}%</div>
                <ProbabilityTrack value={probability} />
                <details className="mt-3 rounded-lg border border-slate-700 px-3">
                  <summary className="cursor-pointer py-2.5 text-sm font-semibold text-slate-200">Selection analysis</summary>
                  <div className="space-y-1 pb-3">
                    <p className="text-xs text-slate-300">{FORECAST_FAMILY_LABELS[family] ?? family}</p>
                    {impliedBy && !engineOnly && <p className="mt-2 text-xs text-cyan-200">Qualifies via combined markets that already passed their own thresholds.</p>}
                    {diversityAlternative && <p className="mt-2 text-xs text-cyan-200">Chosen for variety. Strongest qualifying option for this match: {selectionAlternativeLabel(diversityAlternative.label)} ({(diversityAlternative.probability * 100).toFixed(2)}%).</p>}
                    <ForecastHighlight probability={probability} preference={{ ...preference, label }} progressive={marketId === 'btts_yes'} level={suggestion.level}
                      note={impliedBy && !engineOnly ? 'Qualified using related markets that passed their thresholds.' : undefined} />
                    <p className="mt-2 text-xs text-slate-300">{suggestion.explanation}</p>
                    {preference.isRange && <p className="mt-1 text-xs text-slate-400">Base scoreline model; separate from prior-blended totals. This range model is unvalidated.</p>}
                    {!preference.isRange && market && prediction.dataQuality.weakMarkets.includes(market.marketId) && <p className="mt-1 text-xs text-amber-200">Weak or unvalidated market model.</p>}
                    <p className="mt-1 text-xs text-slate-400">Team history: home {prediction.homeTeam.overallSampleSize}, away {prediction.awayTeam.overallSampleSize} matches.</p>
                    {historyLimited && <p className="mt-1 text-xs text-amber-200">Limited team history; inspect the statistics before deciding.</p>}
                    {priceStatus !== 'unpriced' && <p className="mt-2 text-xs text-slate-200">Odds {decimalOdds?.toFixed(2)}{bookmaker ? ` · ${bookmaker}` : ''}
                      {priceStatus === 'checked' && market?.expectedValue !== undefined ? ` · model-estimated EV ${(market.expectedValue * 100).toFixed(1)}%` : ''}</p>}
                    {priceStatus === 'unqualified' && <p className="mt-1 text-xs text-amber-200">{market?.rejectReasons.slice(0, 2).join(' ') || 'The forecast qualifies for highlighting, but does not pass the existing probability, edge and positive-EV price checks.'}</p>}
                    {priceStatus === 'unpriced' && <p className="mt-2 text-xs text-slate-400">Review this forecast against an available price before deciding.</p>}
                  </div>
                </details>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={() => onReview(prediction)} className="min-h-[44px] rounded-lg border border-slate-600 px-3 text-xs text-slate-200 hover:bg-slate-800">Review match statistics</button>
                  {priceStatus === 'checked' && market && <button type="button" disabled={isLoading} onClick={() => onTogglePick(fixture.fixture.id, market)} className="min-h-[44px] rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-100 disabled:opacity-50">{picked ? 'Remove from my picks' : 'Add to my picks'}</button>}
                </div>
              </li>;
            })}
          </ol>
        </>}
    </div>
  </section>;
};
