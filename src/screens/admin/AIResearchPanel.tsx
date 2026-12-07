import React, { useEffect, useMemo, useState } from 'react';
import { ApiRequestError } from '../../services/api/client';
import {
  categories, Category, Claim, Cost, Dashboard, Detail, Fixture, Limits, Market,
  Performance, PerformanceReport, RefreshQuote, Run, Scope, Source,
  estimateRefresh, forceRefresh, generate, getFixture, getPerformance, getResearch,
  getRun, getRuns, rebuild, updateLimits,
} from '../../services/ai-research';

const labels: Record<string, string> = {
  not_researched: 'Not researched', queued: 'Queued', running: 'Researching', completed: 'Completed',
  partial: 'Partially completed', failed: 'Failed', uncertain: 'Provider submission needs review',
  budget_limit: 'Daily limit reached', expired: 'Expired for pre-match use', missing_forecast: 'Statistical forecast needed', kickoff_too_close: 'Too close to kickoff for new research',
  positive_value: 'Positive model expected value', non_positive_value: 'Non-positive model expected value',
  stale: 'Historical price', missing: 'Price unavailable',
};
const categoryIds = Object.keys(categories) as Category[];
const money = (value?: Cost | null) => value == null ? 'Unavailable' : '$' + Number(value).toFixed(3);
const percent = (value: number | null) => value == null ? 'Unavailable' : (100 * value).toFixed(1) + '%';
const formatter = new Intl.DateTimeFormat('en-ZA', {
  timeZone: 'Africa/Johannesburg', dateStyle: 'medium', timeStyle: 'short',
});
const matchDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit',
});
const emptySelection: number[] = [];
const dateTime = (value: string) => formatter.format(new Date(value)) + ' SAST';
const name = (fixture: Fixture) => fixture.home.name + ' vs ' + fixture.away.name;
const status = (value: string) => labels[value] ?? value.replace(/_/g, ' ');
const isActive = (value: string) => value === 'queued' || value === 'running';
const button = 'rounded-lg border border-current px-3 py-2 text-sm font-semibold disabled:opacity-40';
const block = 'rounded-xl border border-slate-500/40 p-4';

function Items({ title, values }: { title: string; values: string[] }) {
  return values.length ? <div><strong>{title}</strong>
    <ul className="ml-5 list-disc">{values.map((line, index) => <li key={index}>{line}</li>)}</ul></div> : null;
}

function Citation({ source, url }: { source?: Source; url: string }) {
  return <a className="font-semibold underline underline-offset-4" href={url} target="_blank" rel="noreferrer">
    {source?.title ?? url}</a>;
}

function Claims({ title, rows, sources }: { title: string; rows: Claim[]; sources: Source[] }) {
  return <div><strong>{title}</strong>{rows.length ?
    <ul className="ml-5 list-disc">{rows.map((claim, index) => <li key={index}>{claim.text}
      {claim.external_probability != null ? ' · Published probability ' + percent(claim.external_probability) : ''}
      {' · '}<Citation url={claim.url} source={sources.find(source => source.url === claim.url)} /></li>)}</ul> : <p>Unavailable.</p>}</div>;
}

function MarketCard({ market, sources = market.sources ?? [] }: { market: Market; sources?: Source[] }) {
  const citations = sources.filter(source => market.source_urls.includes(source.url));
  return <div className="text-sm leading-relaxed">
    <p><strong>{market.label}</strong> · Statistical probability {percent(market.probability)}</p>
    <p>Research confidence {market.confidence} · External agreement {market.external_agreement} · Evidence score {market.evidence_score}/100</p>
    <p>{market.highlight === 'none' ? 'Originally unhighlighted' : 'Originally highlighted'} · {market.quote
      ? <>{market.quote.decimal.toFixed(2)} at {market.quote.bookmaker} · {status(market.quote_status)}</>
      : 'Price unavailable'}</p>
    <details className="mt-2 rounded-md border border-slate-500/40 p-2">
      <summary className="cursor-pointer font-semibold">Research analysis</summary>
      <div className="mt-2 space-y-2">
        <Items title="Why this market was assessed" values={market.support} />
        <Items title="Statistical evidence" values={market.statistical_evidence} />
        <Items title="Conflicting evidence" values={market.conflicts} />
        <Items title="Risks and data quality" values={Array.from(new Set([...market.risks, ...market.integrity_warnings]))} />
        <Items title="Original Statistical rejection reasons" values={market.statistical_checks.rejectReasons ?? []} />
        {market.reconsideration && <p><strong>Why it was reconsidered</strong> {market.reconsideration}</p>}
        {citations.length > 0 && <div><strong>External evidence</strong>
          <ul className="ml-5 list-disc">{citations.map(source => <li key={source.url}>
            <Citation source={source} url={source.url} /><Items title="Findings" values={source.evidence} />
          </li>)}</ul></div>}
      </div>
    </details>
  </div>;
}

const limitLabels = {
  batch_size: 'Fixtures per request', max_new_fixtures_per_day: 'Daily new fixture limit',
  max_requests_per_day: 'Daily generation request limit', max_web_searches_per_request: 'Web searches per request',
  max_concurrent_requests: 'Concurrent requests', max_retries: 'Automatic retries', daily_budget_usd: 'Daily estimated USD budget',
} as const;

function LimitForm({ current, onSave, disabled }: { current: Limits; onSave: (limits: Limits) => void; disabled: boolean }) {
  const [draft, setDraft] = useState(current);
  return <form className="mt-3 space-y-3" onSubmit={event => { event.preventDefault(); onSave(draft); }}>
    <div className="grid gap-2 sm:grid-cols-2">{(Object.keys(limitLabels) as Array<keyof typeof limitLabels>).map(key =>
      <label key={key} className="flex flex-col gap-1">{limitLabels[key]}
        <input className="rounded border px-2 py-1 text-slate-900" type="number" min="0"
          step={key === 'daily_budget_usd' ? '0.01' : '1'} required value={draft[key]}
          onChange={event => setDraft(previous => ({ ...previous,
            [key]: key === 'daily_budget_usd' ? event.target.value : Number(event.target.value),
          }))} /></label>)}</div>
    {categoryIds.map(category => <fieldset key={category} className="border border-slate-500/40 p-2">
      <legend>{categories[category]}</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {['List size', 'Probability', 'Evidence', 'Agreement', 'Data quality', 'Value'].map((label, index) =>
          <label key={label} className="flex flex-col">{label}
            <input type="number" min={index ? 0 : 1} max={index ? 1 : 12} step={index ? .01 : 1}
              className="rounded border px-2 py-1 text-slate-900"
              value={index ? draft.categories[category].weights[index - 1] : draft.categories[category].size}
              onChange={event => {
                const value = Number(event.target.value);
                setDraft(previous => {
                  const options = previous.categories[category];
                  return { ...previous, categories: { ...previous.categories, [category]: index
                    ? { ...options, weights: options.weights.map((weight, i) => i === index - 1 ? value : weight) }
                    : { ...options, size: value } } };
                });
              }} /></label>)}
      </div>
    </fieldset>)}
    <p>Ranking weights within each category must add up to 1.</p>
    <button type="submit" disabled={disabled} className={button}>Save research limits</button>
  </form>;
}

function PerformanceTable({ rows }: { rows: Record<string, Performance> }) {
  return <div className="overflow-auto"><table className="w-full text-left">
    <thead><tr>{['Group', 'Settled sample', 'Priced sample', 'Accuracy', 'Mean probability', 'Brier score', 'Flat-stake return'].map(
      title => <th scope="col" className="p-2" key={title}>{title}</th>,
    )}</tr></thead>
    <tbody>{Object.entries(rows).map(([group, row]) => <tr key={group} className="border-t border-slate-500/40">
      <th scope="row" className="p-2">{status(group)}</th><td>{row.sample_size} / {row.selections}</td>
      <td>{row.priced_sample_size}</td><td>{percent(row.accuracy)}</td><td>{percent(row.mean_probability)}</td>
      <td>{row.brier_score?.toFixed(4) ?? '—'}</td><td>{percent(row.flat_stake_roi)}</td>
    </tr>)}</tbody>
  </table></div>;
}

function errorMessage(error: unknown) {
  const data = error instanceof ApiRequestError ? error.validationErrors : undefined;
  if (Array.isArray(data)) return data.filter(value => typeof value === 'string').join(' ');
  if (data && typeof data === 'object') {
    const fields = Object.values(data).flat().filter(value => typeof value === 'string');
    if (fields.length) return fields.join(' ');
  }
  return error instanceof ApiRequestError ? error.message : 'Research request failed. Please try again.';
}

export default function AIResearchPanel({ start, end, leagues, adminTools = false }: {
  start: string; end: string; leagues: number[]; adminTools?: boolean;
}) {
  const leagueKey = [...leagues].sort((a, b) => a - b).join(',');
  const base = useMemo<Scope>(() => ({ start, end, leagues: leagueKey ? leagueKey.split(',').map(Number) : [] }),
    [start, end, leagueKey]);
  const dateKey = start + '/' + end;
  const [selection, setSelection] = useState<{ dateKey: string; ids: number[] }>();
  const ids = selection?.dateKey === dateKey ? selection.ids : emptySelection;
  const [filterDate, setFilterDate] = useState('');
  const [filterLeague, setFilterLeague] = useState('');
  const [filterTeam, setFilterTeam] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const scope = useMemo(() => ({ ...base, fixture_ids: ids }), [base, ids]);
  const [snapshot, setSnapshot] = useState<{ base: Scope; scope: Scope; data: Dashboard }>();
  const data = snapshot?.scope === scope ? snapshot.data : undefined;
  const inventory = snapshot?.base === base ? snapshot.data : undefined;
  const limit = inventory?.selection_limit ?? 30;
  const writeScope = { start, end, leagues: [], fixture_ids: ids };
  const [run, setRun] = useState<Run>();
  const [history, setHistory] = useState<Run[]>();
  const [performance, setPerformance] = useState<PerformanceReport>();
  const [detail, setDetail] = useState<Detail>();
  const [quote, setQuote] = useState<RefreshQuote & { id: number }>();
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const [pending, setPending] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let lastDashboard = 0;
    let previousProgress = '';
    let scopeActive = false;
    const load = async () => {
      try {
        const progress = run?.id ? (await getRun(run.id)).data : undefined;
        if (cancelled) return;
        if (progress) setRun(progress);
        const mark = progress ? JSON.stringify([progress.status, progress.batches, progress.batches_finished,
          progress.available, progress.counts]) : '';
        if (!lastDashboard || mark !== previousProgress || Date.now() - lastDashboard >= 30000) {
          const quoteRequested = !lastDashboard;
          const result = await getResearch(scope, run?.id, quoteRequested);
          if (cancelled) return;
          lastDashboard = Date.now();
          previousProgress = mark;
          scopeActive = result.data.summary.active > 0;
          setSnapshot(previous => {
            const data = result.data;
            if (!quoteRequested && previous?.scope === scope && previous.data.summary.new === data.summary.new &&
                previous.data.summary.requests === data.summary.requests && data.summary.estimated_usd == null) {
              return { base, scope, data: { ...data, summary: { ...data.summary, estimated_usd: previous.data.summary.estimated_usd } } };
            }
            return { base, scope, data };
          });
        }
        setReadError('');
        const monitoring = scopeActive || Boolean(progress && isActive(progress.status));
        timer = window.setTimeout(load, monitoring && !document.hidden ? 5000 : 30000);
      } catch (failure) {
        if (!cancelled) {
          setReadError(errorMessage(failure));
          timer = window.setTimeout(load, 15000);
        }
      }
    };
    // Combine rapid checkbox changes into one read-only preview.
    if (ids.length) timer = window.setTimeout(load, 150);
    else void load();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [base, scope, ids.length, run?.id, revision]);

  const act = async (label: string, action: () => Promise<void>) => {
    setError('');
    setPending(label);
    try { await action(); } catch (failure) { setError(errorMessage(failure)); }
    finally { setPending(''); }
  };
  const reload = () => setRevision(value => value + 1);
  const startRun = () => act('Queuing research…', async () => {
    if (!ids.length || ids.length > limit) return;
    setRun((await generate(writeScope)).data);
    reload();
  });
  const viewFixture = (id: number, version?: number) => act('Loading fixture research…', async () => {
    setDetail((await getFixture(id, version)).data);
  });
  const inLeagues = (inventory?.fixtures ?? []).filter(row => base.leagues.includes(row.fixture.league_id));
  const leagueNames = new Map(inLeagues.map(row => [row.fixture.league_id,
    row.fixture.league ?? 'League ' + row.fixture.league_id] as const));
  const visible = inLeagues.filter(row =>
    (!filterDate || matchDate.format(new Date(row.fixture.kickoff)) === filterDate) &&
    (!filterLeague || !leagueNames.has(Number(filterLeague)) || row.fixture.league_id === Number(filterLeague)) &&
    (!filterTeam.trim() || name(row.fixture).toLowerCase().includes(filterTeam.trim().toLowerCase())) &&
    (!filterStatus || (filterStatus === 'saved' ? Boolean(row.research) : row.status === filterStatus)));
  const selectable = (row: Dashboard['fixtures'][number]) => row.eligible &&
    (Boolean(row.research) || (row.has_forecast && row.status !== 'kickoff_too_close'));
  const selectedAndVisible = Array.from(new Set([...ids, ...visible.filter(selectable).map(row => row.fixture.id)]));
  const setIds = (next: number[]) => {
    if (next.length <= limit) setSelection({ dateKey, ids: next });
  };

  return <section className="space-y-4" aria-label="AI Research">
    <div><h2 className="text-xl font-bold">AI Research</h2>
      <p className="text-sm">Review independent football research and the original Statistical probabilities. Evidence scores rank research quality on a 0–100 scale.</p></div>
    {(error || readError) && <p role="alert" className="rounded border border-rose-500 p-2">{error || readError}</p>}
    {pending && <p role="status">{pending}</p>}
    {!base.leagues.length && <p>Select leagues and a date range to view fixtures.</p>}
    {!inventory && !readError && <p role="status">Loading research records…</p>}
    {inventory && <article className={block}>
      <h3 className="font-bold">Available fixtures</h3>
      <div className="my-3 grid gap-2 sm:grid-cols-2">
        <label>Filter by date<input className="block rounded border p-1 text-slate-900" type="date" min={start} max={end}
          value={filterDate} onChange={event => setFilterDate(event.target.value)} /></label>
        <label>Filter by league<select className="block rounded border p-1 text-slate-900"
          value={leagueNames.has(Number(filterLeague)) ? filterLeague : ''} onChange={event => setFilterLeague(event.target.value)}>
          <option value="">All available leagues</option>
          {Array.from(leagueNames, ([id, league]) => <option key={id} value={id}>{league}</option>)}
        </select></label>
        <label>Filter by team<input className="block rounded border p-1 text-slate-900" type="search"
          value={filterTeam} onChange={event => setFilterTeam(event.target.value)} /></label>
        <label>Filter by research status<select className="block rounded border p-1 text-slate-900" value={filterStatus}
          onChange={event => setFilterStatus(event.target.value)}>
          <option value="">All statuses</option><option value="saved">Saved research</option>
          {['not_researched', 'queued', 'running', 'failed', 'budget_limit', 'uncertain', 'missing_forecast', 'kickoff_too_close', 'expired']
            .map(value => <option key={value} value={value}>{status(value)}</option>)}
        </select></label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={selectedAndVisible.length === ids.length || selectedAndVisible.length > limit}
          onClick={() => setIds(selectedAndVisible)}>Select all visible fixtures</button>
        <button type="button" className={button} disabled={!ids.length} onClick={() => setIds(emptySelection)}>Clear selection</button>
        <p role="status">{ids.length} of {limit} fixtures selected</p>
      </div>
      {selectedAndVisible.length > limit && <p>Narrow the filters or deselect fixtures before selecting more.</p>}
      <ul className="divide-y divide-slate-500/40">{visible.map(row => {
        const id = row.fixture.id;
        const checked = ids.includes(id);
        return <li key={id} className="space-y-1 py-2">
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" aria-label={'Choose ' + name(row.fixture)} checked={checked}
              disabled={!checked && (!selectable(row) || ids.length >= limit)}
              onChange={() => setIds(checked ? ids.filter(value => value !== id) : [...ids, id])} />{name(row.fixture)}
          </label>
          <p className="text-sm">{dateTime(row.fixture.kickoff)} · {status(row.status)} · {row.forecast_status === 'complete'
            ? 'Complete Statistical forecast' : row.forecast_status === 'incomplete'
              ? 'Incomplete Statistical forecast' : 'Statistical forecast missing'}
            {' · '}{row.research ? 'Saved AI Research' : 'No saved AI Research'}</p>
          <Items title="Possibly outdated" values={row.outdated} />
          {row.error && row.status !== 'completed' && <p className="text-sm">{status(row.error)}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {row.research && <button type="button" className={button} disabled={Boolean(pending)}
              onClick={() => void viewFixture(id)}>Inspect fixture research</button>}
            {row.research && row.has_forecast && row.eligible && inventory.force_refresh_enabled &&
              !isActive(row.status) && row.status !== 'uncertain' &&
              <button type="button" className={button} disabled={Boolean(pending)} onClick={() => void act(
                'Estimating refresh cost…', async () => setQuote({ id, ...(await estimateRefresh(id)).data }),
              )}>Force refresh</button>}
          </div>
        </li>;
      })}</ul>
      {!visible.length && <p>No stored fixtures match the current filters.</p>}
    </article>}
    {inventory && !data && <p role="status">Updating the selected fixtures…</p>}
    {data && <>
      <div className={block}>
        <h3 className="font-bold">Selected fixtures</h3>
        <p>{data.summary.selected} selected · {data.summary.cached} cached · {data.summary.new} need research · {data.summary.active} in progress</p>
        <p>{data.summary.excluded} excluded from pre-match use · {data.summary.missing_forecasts} lack complete Statistical forecasts</p>
        {data.summary.unresearched > 0 && <p>{data.summary.unresearched} selected fixtures are excluded from suggested lists until research is saved.</p>}
        {!ids.length ? <p>Choose fixtures to preview research and suggested lists.</p> : data.summary.requests === 0 ?
          <p>No new OpenAI generation requests are needed for the selected fixtures.</p> :
          <p>Estimated {data.summary.requests} new requests · {money(data.summary.estimated_usd)}</p>}
        <p>{money(data.usage.remaining_usd)} remaining today · {Math.max(0, data.limits.max_requests_per_day - data.usage.generation_requests)} generation attempts available
          {' · '}{Math.max(0, data.limits.max_new_fixtures_per_day - data.usage.new_fixtures_dispatched)} new fixtures available under the daily limit</p>
        {!data.generation_available && <p>Generation requires an OpenAI API key and pricing for the configured model.</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={button} type="button" onClick={() => void startRun()} disabled={Boolean(pending) || !ids.length || !data.generation_available || !data.summary.new}>
            Generate AI Research</button>
          <button className={button} type="button" onClick={reload}>View cached research</button>
          <button className={button} type="button" disabled={Boolean(pending) || !ids.length || !data.summary.cached} onClick={() => void act(
            'Rebuilding lists…', async () => { await rebuild(writeScope); reload(); },
          )}>Regenerate Suggested Lists</button>
        </div>
        {run && <div className="mt-3" role="status">
          <strong>Run {run.id} · {status(run.status)}</strong>
          <p>{run.available} of {run.fixture_ids.length} fixtures available · {run.cached} loaded from cache · {run.new} assigned for research</p>
          <p>{run.batches_finished} of {run.batches} submitted batches finished
            {Object.entries(run.counts).map(([state, count]) => ' · ' + count + ' ' + status(state).toLowerCase())}</p>
          {!!run.counts.budget_limit && <p>Daily usage or estimated spending limit reached. Completed research is available below.</p>}
        </div>}
        {!run && data.summary.active > 0 && <p role="status">Research is in progress. Results update here as they become available.</p>}
      </div>
      {detail && <article className={block} aria-label="Fixture research detail">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-bold">{name(detail.fixture)}</h3>
          <button type="button" className={button} onClick={() => setDetail(undefined)}>Close fixture research</button>
        </div>
        <p>{dateTime(detail.researched_at)} · {status(detail.completeness)} external evidence · {detail.model} · Prompt v{detail.prompt_version}</p>
        {detail.expired && <p>Historical snapshot. Expired for pre-match use.</p>}
        <label>Research version <select className="ml-2 rounded border text-slate-900" value={detail.version}
          onChange={event => void viewFixture(detail.fixture.id, Number(event.target.value))}>
          {detail.versions.map(version => <option value={version.version} key={version.version}>
            Version {version.version}{version.current ? ' (current)' : ''}</option>)}
        </select></label>
        <div className="my-3 space-y-2">
          <p>{detail.assessment}</p>
          <Items title="Internal findings" values={detail.analysis.internal_findings} />
          <Items title="Supporting evidence" values={detail.analysis.supporting_evidence} />
          <Items title="Conflicting evidence" values={detail.analysis.conflicting_evidence} />
          <Items title="Data-quality warnings" values={detail.warnings} />
          <Claims title="External findings" rows={detail.analysis.external_findings} sources={detail.sources} />
          <Claims title="Team news" rows={detail.analysis.team_news} sources={detail.sources} />
        </div>
        <h4 className="font-bold">All researched markets</h4>
        <ol className="space-y-2">{detail.markets.map(market => <li key={market.market_id} className={block}>
          <MarketCard market={market} sources={detail.sources} />
        </li>)}</ol>
      </article>}
      {quote && <div className={block} role="region" aria-label="Confirm force refresh">
        <h3 className="font-bold">Confirm force refresh</h3>
        <p>Fixture {quote.id} · Estimated cost {money(quote.estimated_usd)} · Remaining {money(quote.remaining_usd)}</p>
        <p>The current version stays available until a refresh succeeds.</p>
        <button type="button" className={button} disabled={Boolean(pending) || !quote.can_refresh || quote.estimated_usd == null}
          onClick={() => void act('Queuing refresh…', async () => {
            setRun((await forceRefresh(quote.id, quote.version)).data);
            setQuote(undefined);
            reload();
          })}>Confirm refresh</button>{' '}
        <button type="button" className={button} onClick={() => setQuote(undefined)}>Cancel</button>
      </div>}
      {categoryIds.map(category => {
        const list = data.lists[category];
        return <article key={category} className={block + (category === 'aggressive_balanced' ? ' border-2 border-teal-500' : '')}>
          <h3 className="text-lg font-bold">{categories[category]}</h3>
          <p>{list.selection_count} selections{list.average_evidence_score == null ? '' :
            ' · Average evidence score ' + list.average_evidence_score + '/100'}</p>
          {list.independence_probability != null && <p>Independence-based probability estimate {percent(list.independence_probability)}</p>}
          {list.combined_odds && <p>Combined price {list.combined_odds.decimal.toFixed(2)} at {list.combined_odds.bookmaker}</p>}
          {!list.selection_count && <p>No eligible markets met this category’s evidence criteria.</p>}
          <ol className="mt-2 divide-y divide-slate-500/40">{list.selections.map(pick => <li key={pick.fixture.id} className="py-3">
            <h4 className="font-bold">{name(pick.fixture)}</h4>
            <p className="text-sm">{pick.fixture.league ?? 'League ' + pick.fixture.league_id} · {dateTime(pick.fixture.kickoff)}</p>
            <p className="text-sm">{pick.origin === 'new' ? 'Newly researched' : 'Cached research'} · {dateTime(pick.researched_at)}
              {pick.shared ? ' · Fixture also appears in another list' : ''}</p>
            <MarketCard market={pick.market} />
          </li>)}</ol>
        </article>;
      })}
      {adminTools && <article className={block}>
        <h3 className="font-bold">Daily usage and history</h3>
        <p>{data.usage.day} SAST · {data.usage.generation_requests}/{data.limits.max_requests_per_day} generation requests · {data.usage.retrieval_requests} background retrievals</p>
        <p>{data.usage.new_fixtures_completed} first-time results · {data.usage.new_fixtures_dispatched}/{data.limits.max_new_fixtures_per_day} new fixtures dispatched · {data.usage.web_search_calls} web tool calls · {data.usage.retries} retries</p>
        <p>{money(data.usage.estimated_usd)} estimated spending · {money(data.usage.reserved_usd)} reserved · {money(data.usage.remaining_usd)} remaining</p>
        <p>Cache hit rate {percent(data.usage.cache_hit_rate)} · {data.usage.cache_hits} hits · {data.usage.cache_misses} misses · {data.usage.failed} failures</p>
        <p>{data.usage.input_tokens} input tokens ({data.usage.cached_input_tokens} cached) · {data.usage.output_tokens} output tokens ({data.usage.reasoning_tokens} reasoning)</p>
        <p className="text-sm">Reservations enforce an estimated spending limit. In-flight usage can exceed its estimate.</p>
        <details className="my-3"><summary className="cursor-pointer font-bold">Configure research limits and ranking</summary>
          <LimitForm key={JSON.stringify(data.limits)} current={data.limits} disabled={Boolean(pending)} onSave={value => void act(
            'Saving research limits…', async () => { await updateLimits(value); reload(); },
          )} /></details>
        <button type="button" className={button} onClick={() => void act('Loading research history…', async () => {
          setHistory((await getRuns()).data.runs);
        })}>Research history</button>{' '}
        <button type="button" className={button} onClick={() => void act('Loading performance…', async () => {
          setPerformance((await getPerformance()).data);
        })}>Historical performance</button>
        {history && <ul className="my-2 space-y-2">{history.length ? history.map(item => <li key={item.id}>
          <strong>Run {item.id} · {status(item.status)}</strong> · {dateTime(item.created_at)} · {item.available}/{item.fixture_ids.length} available
          {' · '}{item.generation_requests} generations · {money(item.estimated_usd)}{item.force_refresh ? ' · Refresh' : ''}
          {' '}<button type="button" className="underline" onClick={() => setRun(item)}>View progress</button>
        </li>) : <li>No research runs yet.</li>}</ul>}
        {performance && <div className="mt-3 space-y-2">
          <h4 className="font-bold">Pre-match paper selections</h4>
          <PerformanceTable rows={{ Overall: performance.overall }} />
          {(['market', 'league', 'probability', 'confidence', 'highlight', 'category'] as const).map(dimension =>
            <details key={dimension}><summary className="cursor-pointer font-semibold">By {dimension}</summary>
              <PerformanceTable rows={performance[dimension]} /></details>)}
        </div>}
      </article>}
    </>}
  </section>;
}
