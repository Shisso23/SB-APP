import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  activateStatisticalModel,
  compareStatisticalModels,
  getStatisticalModelConfiguration,
  regenerateStatisticalPredictions,
  setAdditionalFrontendPredictionFilters,
} from '../../services/admin';
import type {
  StatisticalModel,
  StatisticalModelComparisonResponse,
  StatisticalModelConfigurationResponse,
} from '../../services/admin/types';
import { apiGet, ApiRequestError } from '../../services/api/client';
import type { FixtureDataModel } from '../../models/fixtures';
import { formatLeagueLabel } from '../../config/league-labels';
import { marketDisplayLabel } from '../../services/predictions/market-label';
import { Badge, Feedback, Panel, sastTime } from './admin-ui';

interface FixtureEnvelope {
  response: FixtureDataModel[];
  paging?: { total?: number };
}

const percent = (value: number | null | undefined) =>
  value == null ? '—' : `${(value * 100).toFixed(2)}%`;

const signedPercent = (value: number | null | undefined) =>
  value == null ? '—' : `${value >= 0 ? '+' : ''}${(value * 100).toFixed(2)} pp`;

const describeFailure = (error: unknown) =>
  error instanceof ApiRequestError ? error.message : 'The Statistical model request failed. Please try again.';

export default function StatisticalModelsPanel({ date, configured }: { date: string; configured: number[] }) {
  const [configuration, setConfiguration] = useState<StatisticalModelConfigurationResponse>();
  const [fixtures, setFixtures] = useState<FixtureDataModel[]>([]);
  const [fixtureId, setFixtureId] = useState<number>(0);
  const [selectedFixtureIds, setSelectedFixtureIds] = useState<number[]>([]);
  const [comparison, setComparison] = useState<StatisticalModelComparisonResponse>();
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadConfiguration = useCallback(async () => {
    setError('');
    try {
      setConfiguration((await getStatisticalModelConfiguration()).data);
    } catch (caught) {
      setError(describeFailure(caught));
    }
  }, []);

  const loadFixtures = useCallback(async () => {
    setError('');
    try {
      const all: FixtureDataModel[] = [];
      for (const league of configured) {
        const response = await apiGet<FixtureEnvelope>(`/fixtures/`, {
          params: { date, league, page_size: 100 },
        });
        all.push(...response.data.response.filter(fixture =>
          fixture.fixture.status.short === 'NS' &&
          Date.parse(fixture.fixture.date) > Date.now() &&
          fixture.league?.id === league &&
          Number.isFinite(Date.parse(fixture.fixture.date)),
        ));
      }
      all.sort((a, b) => Date.parse(a.fixture.date) - Date.parse(b.fixture.date));
      setFixtures(all);
      setFixtureId(previous => all.some(fixture => fixture.fixture.id === previous) ? previous : all[0]?.fixture.id ?? 0);
      setSelectedFixtureIds([]);
    } catch (caught) {
      setError(describeFailure(caught));
    }
  }, [configured, date]);

  useEffect(() => { void loadConfiguration(); }, [loadConfiguration]);
  useEffect(() => { void loadFixtures(); }, [loadFixtures]);

  const active = configuration?.active;

  const changeFilters = async (enabled: boolean) => {
    setPending('Saving prediction filters…');
    setError('');
    setMessage('');
    try {
      const { data } = await setAdditionalFrontendPredictionFilters(enabled);
      setConfiguration(data);
      setComparison(undefined);
      setMessage(`Additional Frontend Prediction Filters are ${data.additionalFrontendPredictionFilters ? 'ON' : 'OFF'} for all users.`);
    } catch (caught) {
      setError(describeFailure(caught));
    } finally {
      setPending('');
    }
  };

  const activate = async (model: StatisticalModel) => {
    if (!configuration || model.internalId === active?.internalId) return;
    const warning = model.internalId === 'coherent-candidate'
      ? ' Statistical V2 — Improved Model is experimental: held-out historical accuracy has not been fully established.'
      : '';
    if (!window.confirm(`Activate ${model.label}?${warning}`)) return;
    setPending(`Activating ${model.name}…`);
    setError('');
    setMessage('');
    try {
      const result = await activateStatisticalModel(model.internalId, 'Activated by PredictXI administrator');
      setConfiguration(result.data);
      setMessage(`${model.label} is now active.`);
    } catch (caught) {
      setError(describeFailure(caught));
    } finally {
      setPending('');
    }
  };

  const runComparison = async () => {
    if (!fixtureId) return;
    setPending('Comparing Statistical V1 and V2…');
    setError('');
    setMessage('');
    try {
      setComparison((await compareStatisticalModels(fixtureId)).data);
    } catch (caught) {
      setError(describeFailure(caught));
      setComparison(undefined);
    } finally {
      setPending('');
    }
  };

  const regenerate = async () => {
    if (!selectedFixtureIds.length) return;
    setPending('Regenerating selected predictions…');
    setError('');
    setMessage('');
    try {
      const result = await regenerateStatisticalPredictions(selectedFixtureIds);
      setMessage(`Regenerated or reused ${result.data.generated} prediction snapshot(s) with ${result.data.active.label}.`);
    } catch (caught) {
      setError(describeFailure(caught));
    } finally {
      setPending('');
    }
  };

  const fixtureOptions = useMemo(() => fixtures.map(fixture => ({
    id: fixture.fixture.id,
    label: `${fixture.teams.home.name} vs ${fixture.teams.away.name} · ${formatLeagueLabel(fixture.league.id)} · ${sastTime(fixture.fixture.date)} SAST`,
  })), [fixtures]);

  return <>
    {error && <Feedback error>{error}</Feedback>}
    {message && <Feedback>{message}</Feedback>}
    {pending && <Feedback>{pending}</Feedback>}
    <Panel title="Statistical Model Configuration"
      subtitle="Central activation of the Statistical prediction engine; customer-facing engines remain unchanged.">
      {configuration && <>
        <div className="mb-4 rounded-lg border border-slate-200 p-3">
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-semibold">
            <input type="checkbox" role="switch" className="h-4 w-4 accent-teal-700"
              checked={configuration.additionalFrontendPredictionFilters !== false}
              disabled={Boolean(pending)}
              onChange={event => void changeFilters(event.target.checked)} />
            Additional Frontend Prediction Filters
            <span aria-hidden="true">{configuration.additionalFrontendPredictionFilters === false ? 'OFF' : 'ON'}</span>
          </label>
          <p className="ax-muted text-sm">
            ON applies additional display thresholds and support rules. OFF highlights forecasts that pass the
            model’s probability and scoring checks, even without odds. The setting applies to all users on their next forecast refresh.
          </p>
        </div>
        <div className="ax-detail-grid">
          <div><dt>Active version</dt><dd>{configuration.active.label}</dd></div>
          <div><dt>Internal identifier</dt><dd>{configuration.active.internalId}</dd></div>
          <div><dt>Last changed</dt><dd>{configuration.updatedAt ? sastTime(configuration.updatedAt) : 'Migration default / not changed'}</dd></div>
          <div><dt>Administrator</dt><dd>{configuration.updatedBy ?? 'System migration'}</dd></div>
        </div>
        <div className="ax-grid mt-4">
          {configuration.available.map(model => {
            const selected = model.internalId === active?.internalId;
            return <div className="ax-panel" key={model.internalId}>
              <div className="ax-panel-head">
                <div><h2>{model.label}</h2><p>{model.description}</p></div>
                {selected && <Badge state="active" />}
              </div>
              <p className={`text-sm ${model.internalId === 'coherent-candidate' ? 'text-amber-800' : 'ax-muted'}`}>
                {model.validation}
              </p>
              <button type="button" className={`ax-button mt-3 ${selected ? '' : 'ax-primary'}`}
                disabled={selected || Boolean(pending)}
                onClick={() => void activate(model)}>
                {selected ? 'Currently active' : `Activate ${model.name}`}
              </button>
            </div>;
          })}
        </div>
        <details className="ax-disclosure">
          <summary>Activation history</summary>
          {configuration.history.length ? configuration.history.map((item, index) => <div className="py-2 text-sm" key={`${item.changedAt}-${index}`}>
            <strong>{item.previous.label}</strong> → <strong>{item.active.label}</strong>
            <span className="ax-muted"> · {item.changedBy || 'Administrator'} · {sastTime(item.changedAt)} SAST</span>
            {item.reason && <p className="ax-muted">{item.reason}</p>}
          </div>) : <p className="ax-empty">No administrator activation changes have been recorded.</p>}
        </details>
      </>}
    </Panel>

    <div className="ax-grid">
      <Panel title="V1 / V2 Fixture Comparison"
        subtitle="Uses the same stored fixture data for both versions. Comparison snapshots are not published forecasts.">
        <div className="ax-toolbar">
          <label>Upcoming fixture
            <select value={fixtureId} disabled={!fixtureOptions.length || Boolean(pending)}
              onChange={event => setFixtureId(Number(event.target.value))}>
              {!fixtureOptions.length && <option value={0}>No upcoming fixtures</option>}
              {fixtureOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </label>
          <button type="button" className="ax-button ax-primary" onClick={() => void runComparison()}
            disabled={!fixtureId || Boolean(pending)}>Compare V1 and V2</button>
        </div>
        {comparison && <>
          <div className="ax-detail-grid">
            <div><dt>Statistical V1 expected goals</dt><dd>{comparison.v1.expectedGoals.home.toFixed(2)}–{comparison.v1.expectedGoals.away.toFixed(2)}</dd></div>
            <div><dt>Statistical V2 expected goals</dt><dd>{comparison.v2.expectedGoals.home.toFixed(2)}–{comparison.v2.expectedGoals.away.toFixed(2)}</dd></div>
          </div>
          <div className="ax-table-wrap mt-3" tabIndex={0} role="region" aria-label="Statistical model comparison">
            <table className="ax-table">
              <thead><tr>
                <th scope="col">Market</th><th scope="col">V1 probability</th><th scope="col">V2 probability</th>
                <th scope="col">Difference</th><th scope="col">V1 highlight</th><th scope="col">V2 highlight</th>
              </tr></thead>
              <tbody>{comparison.markets.map(row => <tr key={row.marketId}>
                <td>{marketDisplayLabel(row.marketId, row.marketId.replace(/_/g, ' '))}</td>
                <td>{percent(row.v1)}</td><td>{percent(row.v2)}</td><td>{signedPercent(row.difference)}</td>
                <td>{row.v1Highlight?.level ?? '—'}{row.v1Highlight?.probability != null ? ` · ${percent(row.v1Highlight.probability)}` : ''}</td>
                <td>{row.v2Highlight?.level ?? '—'}{row.v2Highlight?.probability != null ? ` · ${percent(row.v2Highlight.probability)}` : ''}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </>}
      </Panel>

      <Panel title="Regenerate selected fixtures"
        subtitle={`Reuses the active version and existing stored football data for ${date} SAST.`}>
        {fixtureOptions.length ? <fieldset disabled={Boolean(pending)}>
          <legend className="sr-only">Upcoming fixtures to regenerate</legend>
          <div className="ax-scope">
            {fixtureOptions.map(option => <label key={option.id}>
              <input type="checkbox"
                checked={selectedFixtureIds.includes(option.id)}
                onChange={() => setSelectedFixtureIds(previous =>
                  previous.includes(option.id) ? previous.filter(id => id !== option.id) : [...previous, option.id])} />
              {option.label}
            </label>)}
          </div>
          <button type="button" className="ax-button ax-primary mt-3"
            disabled={!selectedFixtureIds.length || Boolean(pending)} onClick={() => void regenerate()}>
            Regenerate selected
          </button>
        </fieldset> : <p className="ax-empty">No upcoming fixtures are available for this date and configured leagues.</p>}
      </Panel>
    </div>
  </>;
}
