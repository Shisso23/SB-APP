import React, { useState } from 'react';
import { getPredictionPerformance, getThresholds, saveShadowThreshold } from '../../services/admin';
import type { ForecastMetrics, PerformanceMetrics, ThresholdPolicy } from '../../services/admin/types';
import { describeFailure } from '../../services/api/failures';
import { FORECAST_HIGHLIGHTS, ForecastId } from '../../config/forecast-highlights';
import { Feedback, Panel, sastDate } from './admin-ui';
import useAdminResource from './useAdminResource';

const percent = (v: number | null | undefined) => v == null ? '—' : (v * 100).toFixed(1) + '%';
const marketName = (id: string) => id === 'total_0_3' ? 'Total 0–3 (grid)' :
  FORECAST_HIGHLIGHTS[id as ForecastId]?.label ?? (id === 'btts_no' ? 'BTTS No' : id);
const modelName = (id: string) => id === 'production' ? 'V1' : 'V2';

function Metrics({ label, data }: { label: string; data: ForecastMetrics }) {
  return <tr>
    <th scope="row">{label}</th>
    <td>{data.qualified} / {data.evaluated}<br /><small>{percent(data.qualificationRate)}</small></td>
    <td>{data.wins} / {data.losses}</td>
    <td>{data.pending} / {data.settled} / {data.void}</td>
    <td>{percent(data.hitRate)}<br /><small>n = {data.sample}</small></td>
    <td>{data.interval ? data.interval.map(percent).join(' – ') : '—'}</td>
    <td>{percent(data.mean)}</td>
    <td>{data.brier?.toFixed(4) ?? '—'}</td>
  </tr>;
}

function Trend({ data }: { data: PerformanceMetrics }) {
  return <>
    <div className="ax-table-wrap">
      <table className="ax-table">
        <thead><tr><th>Day (SAST)</th><th>Qualified</th><th>Decided</th><th>Mean forecast</th><th>Hit rate</th><th>Brier</th></tr></thead>
        <tbody>{data.trend.map(day => <tr key={day.date}>
          <td>{day.date}</td><td>{day.qualified}</td><td>{day.sample}</td><td>{percent(day.meanDecided)}</td>
          <td>{percent(day.hitRate)}</td><td>{day.brier?.toFixed(4) ?? '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {data.bands?.length ? <div className="ax-table-wrap mt-3">
      <table className="ax-table">
        <thead><tr><th>Probability band</th><th>Decided</th><th>Mean forecast</th><th>Hit rate</th><th>95% interval</th></tr></thead>
        <tbody>{data.bands.map(band => <tr key={band.band}>
          <td>{band.band}–{band.band + 10}%</td><td>{band.sample}</td><td>{percent(band.mean)}</td>
          <td>{percent(band.hitRate)}</td><td>{band.interval?.map(percent).join(' – ')}</td>
        </tr>)}</tbody>
      </table>
    </div> : null}
  </>;
}

function ShadowEditor({ policy, onSaved }: { policy: ThresholdPolicy; onSaved: () => void }) {
  const threshold = policy.shadow.suggestions?.btts_yes;
  const [value, setValue] = useState(threshold == null ? '' : String(Math.round(threshold * 10000) / 100));
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await saveShadowThreshold(policy, Number(value) / 100, reason.trim());
      onSaved();
    } catch (failure) {
      setError(describeFailure(failure));
    } finally {
      setSaving(false);
    }
  };
  return <details className="ax-disclosure">
    <summary>V2 BTTS {threshold == null ? 'live' : 'shadow'} threshold · {percent(threshold ?? policy.live.suggestions.btts_yes)} · revision {policy.version}</summary>
    <p className="ax-muted my-2 text-sm">Live suggestion {percent(policy.live.suggestions.btts_yes)} ·
      Home and away scoring {percent(policy.live.suggestions.home_over_0_5)} / {percent(policy.live.suggestions.away_over_0_5)} ·
      Priced selection {percent(policy.live.prices.btts_yes)} ·
      Total goals 3–6 {percent(policy.live.suggestions.total_3_6)}</p>
    {threshold != null && <form className="ax-toolbar" onSubmit={submit}>
      <label>Shadow threshold (%)<input type="number" required min="0.01" max="99.99" step="0.01"
        value={value} onChange={e => setValue(e.target.value)} disabled={saving} /></label>
      <label>Reason<input required maxLength={300} value={reason} onChange={e => setReason(e.target.value)} disabled={saving} /></label>
      <button className="ax-button" type="submit" disabled={saving || !reason.trim() || Number(value) / 100 === threshold}>
        {saving ? 'Saving…' : 'Save shadow revision'}
      </button>
    </form>}
    {error && <Feedback error>{error}</Feedback>}
  </details>;
}

export default function PredictionPerformance() {
  const [filters, setFilters] = useState({
    start: sastDate(new Date(Date.now() - 29 * 86400000)), end: sastDate(), model: '', market: '',
  });
  const [revision, setRevision] = useState(0);
  const valid = filters.start && filters.end && filters.start <= filters.end;
  const resource = useAdminResource(valid ? JSON.stringify([filters, revision]) : null, () =>
    getPredictionPerformance({ start: filters.start, end: filters.end,
      model: filters.model || undefined, market: filters.market || undefined }));
  const policies = useAdminResource(String(revision), getThresholds);
  const v2 = policies.data?.policies.find(policy => policy.model === 'coherent-candidate');
  const markets = resource.data?.markets ?? Object.keys(FORECAST_HIGHLIGHTS);
  const refresh = () => setRevision(previous => previous + 1);
  return <>
    <Panel title="Forecast results" subtitle="Kickoff dates in SAST. Hit rates exclude voids and draws refunded on draw no bet.">
      <div className="ax-toolbar">
        <label>From<input type="date" value={filters.start} onChange={e => setFilters({ ...filters, start: e.target.value })} /></label>
        <label>To<input type="date" value={filters.end} onChange={e => setFilters({ ...filters, end: e.target.value })} /></label>
        <label>Market<select value={filters.market} onChange={e => setFilters({ ...filters, market: e.target.value })}>
          <option value="">All markets</option>
          {markets.map(id => <option key={id} value={id}>{marketName(id)}</option>)}
        </select></label>
        <label>Model<select value={filters.model} onChange={e => setFilters({ ...filters, model: e.target.value })}>
          <option value="">All models</option><option value="production">V1</option><option value="coherent-candidate">V2</option>
        </select></label>
        <button className="ax-button" type="button" onClick={refresh}>Refresh</button>
      </div>
      {v2 && <ShadowEditor key={v2.version} policy={v2} onSaved={refresh} />}
      {policies.error && <Feedback error>{policies.error}</Feedback>}
      {!valid && <Feedback error>Choose a valid date range.</Feedback>}
      {resource.loading && <Feedback>Loading performance…</Feedback>}
      {resource.error && <Feedback error>{resource.error}</Feedback>}
      {resource.data?.alerts.map(alert => <Feedback key={alert} error>{alert}</Feedback>)}
      {resource.data?.rows.length === 0 && <p className="ax-empty">No evaluations for these filters.</p>}
    </Panel>
    {resource.data?.rows.map(row => {
      const routes: [string, PerformanceMetrics | undefined][] = [
        ['Live suggestion', row.suggestion], ['Shadow suggestion', row.shadow],
        ['Priced selection', row.priced], ['Shadow price', row.shadowPriced],
        ['All forecasts', row.all], ['Calibrated shadow', row.calibrated],
      ];
      return <Panel key={JSON.stringify([row.model, row.version, row.market, row.retrospective])}
        title={marketName(row.market)}
        subtitle={`${modelName(row.model)} · Revision ${row.version} · ${row.retrospective ? 'Historical replay' : 'Recorded before kickoff'}${row.calibrationVersion ? ' · ' + row.calibrationVersion : ''}`}>
        <div className="ax-table-wrap"><table className="ax-table">
          <thead><tr><th>Rule</th><th>Qualified / evaluated</th><th>Won / lost</th><th>Pending / settled / void</th>
            <th>Hit rate</th><th>95% interval</th><th>Mean forecast</th><th>Brier</th></tr></thead>
          <tbody>{routes.map(([label, data]) => data && <Metrics key={label}
            label={data.threshold == null ? label : label + ' ' + percent(data.threshold)} data={data} />)}</tbody>
        </table></div>
        {routes.map(([label, data]) => data && <details key={label} className="ax-disclosure">
          <summary>{label} · daily results{data.bands?.length ? ' and calibration' : ''}</summary>
          <Trend data={data} />
        </details>)}
      </Panel>;
    })}
  </>;
}
