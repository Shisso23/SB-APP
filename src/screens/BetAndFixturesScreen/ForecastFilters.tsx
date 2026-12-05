import React, { useId, useState } from 'react';

import { FORECAST_HIGHLIGHTS } from '../../config/forecast-highlights';
import type { MarketHighlight } from '../../services/predictions';

const groups = [
  { name: 'Match result', markets: ['home_win', 'away_win', 'home_or_draw', 'away_or_draw'] },
  { name: 'Total goals', markets: ['over_2_5', 'over_1_5', 'under_3_5'] },
  { name: 'Team scoring', markets: ['btts_yes', 'home_over_0_5', 'away_over_0_5'] },
] as const;

export type FilterMarket = typeof groups[number]['markets'][number];
export type FixtureFilter = 'all' | 'highlighted' | FilterMarket[];

export const filterMarkets = groups.flatMap<FilterMarket>(({ markets }) => markets);

export const marketFilterLabel = (market: FilterMarket) => {
  if (market === 'home_over_0_5') return 'Home over 0.5';
  if (market === 'away_over_0_5') return 'Away over 0.5';
  return FORECAST_HIGHLIGHTS[market].label;
};

export const isHighlighted = (market?: MarketHighlight) =>
  market?.level === 'suggested' || market?.level === 'strong';

function FilterChoice({ label, count, selected, disabled = false, onClick }: {
  label: string;
  count?: number;
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" aria-pressed={selected} disabled={disabled} onClick={onClick}
      className={`inline-flex min-h-[44px] min-w-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-wait disabled:opacity-60 ${selected
        ? 'border-emerald-300/70 bg-emerald-300/10 text-emerald-100'
        : 'border-slate-600 bg-[#152136] text-slate-200 enabled:hover:border-emerald-300/50 enabled:hover:bg-slate-800'}`}>
      <span>{selected && <span aria-hidden="true" className="mr-1.5 text-emerald-300">✓</span>}{label}</span>
      <span className="min-w-[1.5rem] shrink-0 rounded-md bg-[#0a1220] px-1 py-0.5 text-center text-[11px] tabular-nums text-slate-300">
        {count === undefined ? <span aria-hidden="true">–</span> : <>
          {count}<span className="sr-only"> {count === 1 ? 'fixture' : 'fixtures'}</span>
        </>}
      </span>
    </button>
  );
}

interface ForecastFiltersProps {
  value: FixtureFilter;
  onChange: (filter: FixtureFilter) => void;
  total: number;
  shown: number;
  highlighted: number;
  byMarket: ReadonlyMap<FilterMarket, ReadonlySet<string>>;
  status: 'ready' | 'loading' | 'unavailable';
}

export default function ForecastFilters({ value, onChange, total, shown, highlighted, byMarket, status }: ForecastFiltersProps) {
  const optionsId = useId();
  const [expanded, setExpanded] = useState(false);
  const active = value !== 'all';
  const ready = status === 'ready';
  const selection = Array.isArray(value) ? value : [];
  const activeLabel = value === 'highlighted' ? 'Any highlight'
    : selection.length === 1 ? marketFilterLabel(selection[0]) : `${selection.length} markets selected`;
  const resultLabel = active ? `${activeLabel} · ${shown} of ${total} fixtures` : 'By highlighted market';

  const toggleMarket = (market: FilterMarket) => {
    const next = selection.includes(market) ? selection.filter(item => item !== market) : [...selection, market];
    onChange(next.length ? next : 'all');
  };

  return (
    <div className="mb-4 rounded-xl border border-slate-600/80 bg-[#0d1626]">
      <div className="flex flex-wrap items-center gap-x-2 px-2 sm:flex-nowrap">
        <button type="button" aria-expanded={expanded} aria-controls={optionsId} aria-label="Filter fixtures"
          onClick={() => setExpanded(open => !open)}
          className="my-1 flex min-h-[54px] min-w-0 flex-1 items-center gap-3 rounded-lg px-2 text-left hover:bg-slate-800/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
          <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-content-center gap-1 rounded-lg border border-emerald-300/25 bg-emerald-300/10 text-emerald-200">
            <span className="h-px w-3.5 rounded bg-current" />
            <span className="mx-auto h-px w-2.5 rounded bg-current" />
            <span className="mx-auto h-px w-1.5 rounded bg-current" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-white">Filter fixtures</span>
            <span className={`block text-xs leading-relaxed ${active ? 'text-emerald-200' : 'text-slate-400'}`}>{resultLabel}</span>
          </span>
          <span aria-hidden="true" className={`mr-1 h-2 w-2 shrink-0 border-b-2 border-r-2 border-slate-400 transition-transform motion-reduce:transition-none ${expanded ? '-rotate-[135deg]' : 'rotate-45'}`} />
        </button>
        {active && <button type="button" onClick={() => onChange('all')}
          className="min-h-[44px] rounded-lg px-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
          Clear filters
        </button>}
        <span role="status" className="sr-only">{active ? resultLabel : `Showing all ${total} fixtures`}</span>
      </div>
      <div id={optionsId} hidden={!expanded} className="border-t border-slate-700/80 px-3 pb-4 pt-3 sm:px-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Fixture view">
          <FilterChoice label="All fixtures" count={total} selected={value === 'all'} onClick={() => onChange('all')} />
          <FilterChoice label="Any highlight" count={ready ? highlighted : undefined} selected={value === 'highlighted'}
            disabled={!ready} onClick={() => onChange('highlighted')} />
        </div>
        <p className="mb-3 mt-3 text-xs leading-relaxed text-slate-300">{ready ? 'Show fixtures with any selected market highlighted.'
          : status === 'unavailable' ? 'All fixtures are shown while highlights are unavailable. Retry forecast highlights above.'
            : 'All fixtures are shown while forecast highlights load.'}</p>
        <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
          {groups.map(({ name, markets }) => (
            <div key={name} role="group" aria-label={name}>
              <p className="mb-2 text-xs font-bold text-slate-300">{name}</p>
              <div className="flex flex-wrap gap-1.5 md:flex-col md:items-stretch">
                {markets.map(market => (
                  <FilterChoice key={market} label={marketFilterLabel(market)} count={ready ? byMarket.get(market)?.size ?? 0 : undefined}
                    selected={selection.includes(market)} disabled={!ready} onClick={() => toggleMarket(market)} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
