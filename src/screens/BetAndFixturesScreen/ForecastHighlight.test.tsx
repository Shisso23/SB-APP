import React from 'react';
import { render, screen } from '@testing-library/react';
import { ForecastHighlight } from './ForecastHighlight';
import { FORECAST_HIGHLIGHTS } from '../../config/forecast-highlights';

test('rerenders from current forecast probabilities with inclusive boundaries', () => {
  const { rerender, container } = render(<ForecastHighlight probability={.59999} preference={FORECAST_HIGHLIGHTS.home_win} />);
  expect(container).toBeEmptyDOMElement();
  rerender(<ForecastHighlight probability={.60} preference={FORECAST_HIGHLIGHTS.home_win} />);
  expect(screen.getByText(/meets the 60% suggestion threshold/i).closest('[data-highlight]')).toHaveAttribute('data-highlight', 'suggested');
  rerender(<ForecastHighlight probability={.82} preference={FORECAST_HIGHLIGHTS.home_win} />);
  expect(screen.getByText(/meets the 60% suggestion threshold/i).closest('[data-highlight]')).toHaveAttribute('data-highlight', 'suggested');
  rerender(<ForecastHighlight probability={.81999} preference={FORECAST_HIGHLIGHTS.away_over_0_5} />);
  expect(container).toBeEmptyDOMElement();
  rerender(<ForecastHighlight probability={.82} preference={FORECAST_HIGHLIGHTS.away_over_0_5} />);
  expect(screen.getByText(/meets the 82% suggestion threshold/i).closest('[data-highlight]')).toHaveAttribute('data-highlight', 'suggested');
  rerender(<ForecastHighlight probability={.90} preference={FORECAST_HIGHLIGHTS.home_or_draw} />);
  expect(screen.getByText(/meets the 90% stronger-highlight threshold/i).closest('[data-highlight]')).toHaveAttribute('data-highlight', 'strong');
  rerender(<ForecastHighlight preference={FORECAST_HIGHLIGHTS.home_win} />);
  expect(container).toBeEmptyDOMElement();
});

test('engine decisions render without a local threshold or BTTS prominence', () => {
  const preference = { label: 'BTTS', suggest: null, strong: null };
  const { rerender, container } = render(<ForecastHighlight probability={.61} preference={preference}
    level="suggested" progressive />);
  expect(screen.getByText('Meets the model’s probability rules.')).toBeVisible();
  expect(container.firstChild).not.toHaveAttribute('style');
  rerender(<ForecastHighlight probability={.98} preference={preference} level="none" progressive />);
  expect(container).toBeEmptyDOMElement();
});

test('BTTS prominence increases with probability above 71%', () => {
  const { rerender, container } = render(<ForecastHighlight probability={.71} preference={FORECAST_HIGHLIGHTS.btts_yes} progressive />);
  const initial = Number((container.firstChild as HTMLElement).style.fontWeight);
  rerender(<ForecastHighlight probability={.90} preference={FORECAST_HIGHLIGHTS.btts_yes} progressive />);
  expect(Number((container.firstChild as HTMLElement).style.fontWeight)).toBeGreaterThan(initial);
  expect(screen.getByText(/meets the 71% suggestion threshold/i)).toBeInTheDocument();
});
