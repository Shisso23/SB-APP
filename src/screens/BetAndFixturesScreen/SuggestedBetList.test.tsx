import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SuggestedBetList } from './SuggestedBetList';
import { makeForecastBetPrediction } from '../../prediction-engine/test-support/forecast-bet-builders';
import { FORECAST_FAMILIES, FORECAST_HIGHLIGHTS, ForecastPreference } from '../../config/forecast-highlights';
import { FixturePrediction, MarketId } from '../../prediction-engine/types';
import { BetListSuggestion, getSuggestedBetList } from '../../services/predictions';
import { DEFAULT_PREDICTION_CONFIG } from '../../config/prediction-config';

jest.mock('../../services/predictions', () => ({
  ...jest.requireActual('../../services/predictions'),
  getSuggestedBetList: jest.fn(),
}));
const mockGetSuggestedBetList = getSuggestedBetList as jest.Mock;

/**
 * Builds the SAME wire shape the real backend's `bet_list` operation returns,
 * from a `MarketValue` the real engine (`makeForecastBetPrediction`, via
 * `buildMarketValue`) already computed - so these tests exercise the component
 * against realistic server responses without needing a live backend.
 */
const toSuggestion = (prediction: FixturePrediction, marketId: MarketId): BetListSuggestion => {
  const preference: ForecastPreference = FORECAST_HIGHLIGHTS[marketId as keyof typeof FORECAST_HIGHLIGHTS];
  const market = prediction.markets.find((entry) => entry.marketId === marketId)!;
  const level = preference.strong !== undefined && market.modelProbability >= preference.strong ? 'strong'
    : market.modelProbability >= preference.suggest ? 'suggested' : 'none';
  const hasQuote = market.decimalOdds !== undefined && market.decimalOdds > 1;
  const fresh = hasQuote && !market.oddsStale;
  const checked = fresh && market.qualifies && market.passedEdgeThreshold && market.passedProbabilityThreshold
    && market.expectedValue !== undefined && market.expectedValue > 0;
  const homeSample = Math.max(prediction.dataQuality.homeSampleSize, prediction.homeTeam.overallSampleSize);
  const awaySample = Math.max(prediction.dataQuality.awaySampleSize, prediction.awayTeam.overallSampleSize);
  return {
    providerFixtureId: prediction.fixture.fixture.id,
    marketId,
    marketLabel: preference.label,
    marketLine: '',
    probability: market.modelProbability,
    explanation: preference.meaning,
    level,
    preference: {
      label: preference.label, meaning: preference.meaning, suggest: preference.suggest,
      strong: preference.strong ?? null, isRange: Boolean(preference.range),
    },
    family: FORECAST_FAMILIES[marketId as keyof typeof FORECAST_FAMILIES],
    historyLimited: homeSample < DEFAULT_PREDICTION_CONFIG.minTeamMatches || awaySample < DEFAULT_PREDICTION_CONFIG.minTeamMatches,
    priceStatus: !hasQuote ? 'unpriced' : !fresh ? 'stale' : checked ? 'checked' : 'unqualified',
    decimalOdds: hasQuote ? market.decimalOdds! : null,
    bookmaker: market.bookmaker ?? '',
    oddsTimestamp: market.oddsTimestamp ?? null,
  };
};

/** Mocks the endpoint to resolve with the strongest-qualifying-market-per-fixture
 * suggestion for each given prediction, up to `limit` - mirroring the real
 * `buildForecastBetList`'s "one market per match" behaviour closely enough for
 * these rendering/interaction tests (each test's predictions only ever have one
 * qualifying market per fixture, matching the original test fixtures).
 */
const mockBetList = (predictions: FixturePrediction[]) => {
  mockGetSuggestedBetList.mockImplementation(({ limit }: { predictions: FixturePrediction[]; limit?: number }) => {
    const suggestions = predictions
      .map((prediction) => {
        const market = prediction.markets[0];
        return market ? toSuggestion(prediction, market.marketId) : null;
      })
      .filter((suggestion): suggestion is BetListSuggestion => Boolean(suggestion) && suggestion!.level !== 'none')
      .slice(0, limit ?? 5);
    return Promise.resolve({ data: { errors: [], results: suggestions.length, response: suggestions } });
  });
};

const now = Date.UTC(2026, 10, 7, 10);
const props = { loading: false, statistical: true, selectedPickKeys: [], onReview: jest.fn(), onTogglePick: jest.fn() };
beforeEach(() => { props.onReview.mockClear(); props.onTogglePick.mockClear(); mockGetSuggestedBetList.mockReset(); });

test('waits for session readiness and ignores a response after the forecast set is cleared', async () => {
  const prediction = makeForecastBetPrediction({ now });
  let resolve: (value: unknown) => void = () => { throw new Error('Request was not started'); };
  mockGetSuggestedBetList.mockImplementation(() => new Promise(done => { resolve = done; }));
  const { rerender } = render(<SuggestedBetList {...props} predictions={[prediction]} ready={false} />);
  expect(mockGetSuggestedBetList).not.toHaveBeenCalled();
  rerender(<SuggestedBetList {...props} predictions={[prediction]} ready />);
  expect(mockGetSuggestedBetList).toHaveBeenCalledTimes(1);
  rerender(<SuggestedBetList {...props} predictions={[]} ready />);
  resolve({ data: { response: [toSuggestion(prediction, prediction.markets[0].marketId)] } });
  await waitFor(() => expect(screen.getByRole('heading', { name: /Suggested bet list/ })).toHaveTextContent('· 0'));
  expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
});

test('offers up to five distinct matches, adjustable size, and copies a labelled review list', async () => {
  const predictions = Array.from({ length: 8 }, (_, index) => makeForecastBetPrediction({ now, id: index + 1 }));
  mockBetList(predictions);
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<SuggestedBetList {...props} predictions={predictions} />);
  expect(await screen.findAllByRole('listitem')).toHaveLength(5);
  expect(screen.getByText('5 need price review')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Add to my picks' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Suggested bet list size'), { target: { value: '3' } });
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(3));
  fireEvent.click(screen.getByRole('button', { name: 'Copy list' }));
  expect(await screen.findByRole('status')).toHaveTextContent('List copied.');
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Forecast only · odds unavailable'));
  fireEvent.click(screen.getAllByRole('button', { name: 'Review match statistics' })[0]);
  expect(props.onReview).toHaveBeenCalledWith(predictions[0]);
  expect(props.onTogglePick).not.toHaveBeenCalled();
});

test('engine-only suggestions and clipboard text omit frontend cutoffs', async () => {
  const prediction = makeForecastBetPrediction({ now });
  const suggestion = toSuggestion(prediction, prediction.markets[0].marketId);
  mockGetSuggestedBetList.mockResolvedValue({ data: {
    additionalFrontendPredictionFilters: false,
    response: [{ ...suggestion, level: 'suggested', probability: .54,
      preference: { ...suggestion.preference, suggest: null, strong: null } }],
  } });
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<SuggestedBetList {...props} predictions={[prediction]} />);
  expect(await screen.findByText('Meets the model’s probability rules.')).toBeInTheDocument();
  expect(screen.queryByText(/threshold/i)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Copy list' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('54.00%')));
  expect(writeText.mock.calls[0][0]).not.toMatch(/threshold/i);
});

test('collapses the list without losing its size or refetching when reopened', async () => {
  const predictions = Array.from({ length: 5 }, (_, index) => makeForecastBetPrediction({ now, id: index + 1 }));
  mockBetList(predictions);
  render(<SuggestedBetList {...props} predictions={predictions} />);
  expect(await screen.findAllByRole('listitem')).toHaveLength(5);
  fireEvent.change(screen.getByRole('combobox', { name: 'Suggested bet list size' }), { target: { value: '3' } });
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(3));

  const toggle = screen.getByRole('button', { name: 'Collapse suggested bet list' });
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(toggle);
  expect(screen.getByRole('heading', { name: 'Suggested bet list · 3' })).toBeVisible();
  expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Copy list' })).not.toBeInTheDocument();
  const expand = screen.getByRole('button', { name: 'Expand suggested bet list' });
  expect(expand).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(expand);

  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  expect(screen.getByRole('combobox', { name: 'Suggested bet list size' })).toHaveValue('3');
  expect(mockGetSuggestedBetList).toHaveBeenCalledTimes(2);
});

test('adding a price-checked pick requires an explicit click and updates its button', async () => {
  const prediction = makeForecastBetPrediction({ now, odds: [{ marketId: 'home_win', decimalOdds: 2, timestamp: now - 1000 }] });
  mockBetList([prediction]);
  const { rerender } = render(<SuggestedBetList {...props} predictions={[prediction]} />);
  await screen.findByRole('listitem');
  expect(props.onTogglePick).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Add to my picks' }));
  expect(props.onTogglePick).toHaveBeenCalledWith(1, prediction.markets[0]);
  rerender(<SuggestedBetList {...props} predictions={[prediction]} selectedPickKeys={['1:home_win']} />);
  expect(screen.getByRole('button', { name: 'Remove from my picks' })).toBeInTheDocument();
});

test('empty, legacy, loading and changed forecasts do not manufacture entries', async () => {
  const prediction = makeForecastBetPrediction({ now });
  mockBetList([prediction]);
  const { rerender } = render(<SuggestedBetList {...props} predictions={[prediction]} />);
  expect(await screen.findAllByRole('listitem')).toHaveLength(1);
  rerender(<SuggestedBetList {...props} predictions={[]} />);
  expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  expect(screen.getByText(/Load match forecasts to see suggested selections/)).toBeInTheDocument();
  rerender(<SuggestedBetList {...props} predictions={[prediction]} statistical={false} />);
  expect(screen.getByText(/Legacy rules do not supply forecast probabilities/)).toBeInTheDocument();
  expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  rerender(<SuggestedBetList {...props} predictions={[prediction]} loading />);
  expect(screen.getByRole('button', { name: 'Copy list' })).toBeDisabled();
  expect(screen.getByText(/Preparing the suggested list/)).toBeInTheDocument();
});

test('retries the suggested list with the same available forecasts', async () => {
  const prediction = makeForecastBetPrediction({ now });
  mockBetList([prediction]);
  mockGetSuggestedBetList.mockRejectedValueOnce(new Error('Request timed out'));
  render(<SuggestedBetList {...props} predictions={[prediction]} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Request timed out');
  fireEvent.click(screen.getByRole('button', { name: 'Retry suggested list' }));
  expect(await screen.findByRole('listitem')).toBeInTheDocument();
  expect(mockGetSuggestedBetList).toHaveBeenLastCalledWith({ predictions: [prediction], limit: 5 });
});

test('a qualifying forecast remains listed with limited history and no model selection', async () => {
  const prediction = makeForecastBetPrediction({ now, markets: { home_win: .6 } });
  prediction.selections = [];
  prediction.homeTeam.overallSampleSize = 1;
  prediction.awayTeam.overallSampleSize = 1;
  mockBetList([prediction]);
  render(<SuggestedBetList {...props} predictions={[prediction]} />);
  expect(await screen.findAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByText(/Limited team history/)).toBeInTheDocument();
  expect(screen.getByText(/meets the 60% suggestion threshold/i)).toBeInTheDocument();
});

test('always uses the strongest qualifying forecast per match and can return fewer matches', async () => {
  const predictions = [1, 2, 3].map(id => makeForecastBetPrediction({ now, id, markets: { home_win: .8, btts_yes: .75, over_2_5: .8 } }));
  mockBetList(predictions);
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<SuggestedBetList {...props} predictions={predictions} />);
  expect(await screen.findByText('1 market type')).toBeInTheDocument();
  expect(screen.getByText(/Suggestions use the configured market thresholds/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Copy list' }));
  expect(await screen.findByRole('status')).toHaveTextContent('List copied.');
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  expect(screen.getAllByText('Home win · 80.00%')).toHaveLength(3);
  expect(props.onTogglePick).not.toHaveBeenCalled();
});

test('requesting ten matches keeps ten qualifying entries even when their bet option repeats', async () => {
  const predictions = Array.from({ length: 10 }, (_, index) => makeForecastBetPrediction({ now, id: index + 1 }));
  mockBetList(predictions);
  render(<SuggestedBetList {...props} predictions={predictions} />);
  await screen.findAllByRole('listitem');
  fireEvent.change(screen.getByLabelText('Suggested bet list size'), { target: { value: '10' } });
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(10));
  expect(screen.getAllByText('Home win · 80.00%')).toHaveLength(10);
  expect(screen.getByText('10 of up to 10 matches')).toBeInTheDocument();
});

test('keeps a successful list after a failed consolidated update and clears it on a successful empty retry', async () => {
  const first = makeForecastBetPrediction({ now });
  const second = makeForecastBetPrediction({ now, id: 2 });
  const firstBatch = [first];
  const secondBatch = [first, second];
  mockBetList(firstBatch);
  const { rerender } = render(<SuggestedBetList {...props} predictions={firstBatch} />);
  await screen.findByRole('listitem');
  mockGetSuggestedBetList.mockRejectedValueOnce(new Error('Temporary network error.'));
  rerender(<SuggestedBetList {...props} predictions={secondBatch} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Your previous selections are shown below.');
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  mockGetSuggestedBetList.mockResolvedValueOnce({ data: { response: [], results: 0, errors: [] } });
  fireEvent.click(screen.getByRole('button', { name: 'Retry suggested list' }));
  expect(await screen.findByText('No upcoming matches meet your suggestion thresholds.')).toBeInTheDocument();
  expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
});
