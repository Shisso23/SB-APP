import { ApiRequestError } from '../../services/api/client';
import { getPredictionsByLeagueSeason, PredictionsPayload } from '../../services/predictions';

const retryWindowMs = 50_000;

/** Retry the league the server reports as waiting, preserving rows returned on each pass. */
export default async function prepareLeagueForecasts(
  scope: Parameters<typeof getPredictionsByLeagueSeason>[0],
  onResponse: (data: PredictionsPayload) => void,
  isCurrent: () => boolean,
) {
  const started = Date.now();
  for (let attempt = 0; attempt < 6 && isCurrent(); attempt += 1) {
    let data: PredictionsPayload | undefined;
    try {
      ({ data } = await getPredictionsByLeagueSeason(scope));
    } catch (error) {
      if (!(error instanceof ApiRequestError) || error.status !== undefined && ![502, 503, 504].includes(error.status)) throw error;
      if (attempt === 5 || Date.now() - started >= retryWindowMs) throw error;
    }
    if (!isCurrent()) return;
    if (data) onResponse(data);
    const preparation = data?.preparation;
    if (preparation?.status === 'failed') {
      if (preparation.reason === 'provider_budget') {
        throw new ApiRequestError('Football data requests have reached their limit. Please retry shortly.');
      }
      throw new ApiRequestError('Some match forecasts could not be prepared. You can retry this league.');
    }
    if (scope.cachedOnly && data) return;
    if (data && preparation?.status !== 'waiting') return;
    if (preparation?.reason === 'provider_quota' && preparation.retryAfter == null) break;
    const delay = Math.max(700 * 2 ** attempt, (preparation?.retryAfter ?? 0) * 1000) + Math.random() * 200;
    if (attempt === 5 || Date.now() - started + delay > retryWindowMs) break;
    await new Promise<void>(resolve => window.setTimeout(resolve, delay));
  }
  if (isCurrent()) throw new ApiRequestError('Forecast preparation is still busy. You can retry this league.');
}
