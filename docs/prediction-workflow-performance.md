# Prediction workflow performance and reliability

## What the investigation found

The statistical desk previously loaded multiple seasons of fixtures and standings before it requested stored forecasts. The statistical run also evaluated browser-side legacy rules even though the statistical cards use the private runner's published output. The actual forecast reads then ran sequentially by league.

Admin, automation and customer forecasts already share Postgres `Prediction` rows. The old server shortcut considered a league ready as soon as it found one fresh forecast. Missing matches in a partially processed league could therefore remain missing. A cold league always entered the fixture and standings refresh command even if those inputs were already fresh. The synchronous refresh and prediction commands also contended for one PostgreSQL worker lock. A busy lock and several processing failures could return the same empty response as a date with no matches.

The 29 November 2026 read-only production inspection sampled the latest 500 worker records. Of 119 prediction jobs, 75 completed and 44 failed with `IngestionError`. The latest stored fixture observation exceeded the existing 15-minute limit in all 44 failed jobs. Its median age at job start was 134.83 minutes. Completed prediction jobs had a 15.23-second median and a 40.84-second P95. The same sample had 155 completed odds jobs, three odds `ProviderError` failures and three odds budget failures. The four identifiable inline jobs that reached the bounded prediction phase completed, with a 4.80-second median. Attempts that lost the lock before creating a job and browser-side failures leave no worker record, so the sample cannot establish their production frequency.

## Changes

- The desk first reads the requested competitions and SAST dates with `GET /api/v1/predictions/?prepare=cached`. Cached reads run through two browser lanes. Available forecasts can render while the missing leagues are prepared one at a time through the same route with `prepare=true`. Each response distinguishes ready, empty, waiting and failed. Transport recovery and worker waits are bounded and apply to the affected league.
- A reusable forecast matches the latest canonical fixture payload, the running engine and configuration, the existing expiry and the customer's exact entitlement horizon. Forecasts remain canonical shared records. Successful and partially successful leagues still save into the existing account workspace. Once the batch settles, highlights and the suggested list use the consolidated forecasts. The legacy rules continue to load their own fixture and standings inputs.
- Preparation uses stored fixtures, completed matches and standings under the existing freshness rules. The runner derives team history and head-to-head form from the stored match observations. There is no additional team or head-to-head feed in this workflow. Missing or stale odds are fetched only for unprepared matches inside the existing two-day odds ingestion window. A successful empty odds response has the same observation freshness window. The desk checks completed scores for locally tracked picks with one narrow, authenticated read.
- A shared league lock coordinates on-demand work with admin prediction operations. The existing worker lock, job records and quota budgets remain in use. The worker refreshes stale fixture inputs before calculating and preserves its completed fixture checkpoint when resuming. The job definitions and scheduled times are preserved. Provider retries use exponential delay and jitter for transient failures and use `Retry-After` when supplied. Long waits are returned to the desk instead of extending a provider retry inside the web request. [API-Football rate limit documentation](https://www.api-football.com/news/post/how-ratelimit-works)
- Fixture ingestion uses bounded bulk writes. Each optimized league run shares its build metadata and fixture observations across its missing matches. Migration `0020_prediction_fixture_latest` creates a concurrent index for the latest forecast by fixture. Performance logs report status, league, duration, lookup and model time, reused and generated counts, provider calls, retries and failure categories.

## Controlled benchmark

Four leagues with two upcoming matches each, disposable PostgreSQL, the real private forecast runner, and the same deterministic provider responses with a 45 ms simulated request delay. Counts cover Django SQL and logical provider requests. Times are local backend totals across the four leagues and exclude Firebase and browser-to-server network latency. The fully warm browser previously needed up to 12 fixture requests and four standings requests in addition to its forecast reads and workspace save. The new warm path uses the four forecast reads and the workspace save, with one optional narrow results request for already tracked matches.

| Scenario | Backend total before → after | Provider calls before → after | SQL statements before → after | Forecasts returned before → after |
| --- | ---: | ---: | ---: | ---: |
| Forecasts cached, process ready | 23 → 24 ms | 0 → 0 | 12 → 12 | 8 → 8 |
| Forecasts cached, first read in process | 94 → 127 ms | 0 → 0 | 12 → 12 | 8 → 8 |
| Two leagues partly cached, inputs stored | 853 → 427 ms | 4 → 0 | 901 → 214 | 6 → 8 |
| No forecasts, fresh inputs stored | 1,648 → 492 ms | 8 → 0 | 1,787 → 240 | 8 → 8 |
| Fully cold, history and odds absent | 1,553 → 2,004 ms | 8 → 20 | 2,107 → 759 | 8 → 8 |

The first optimized read in a new process pays for one private configuration read. Each subsequent warm read uses the cached configuration. The original fully cold run skipped past-season inputs and odds. The new cold benchmark includes eight historical requests and four odds requests that the original run omitted. It still ran fewer SQL statements. Warming the shared inputs through the existing ingestion workflow is the best way to keep this cost off the first customer request.

## Verification

- All 463 backend tests passed on disposable PostgreSQL. The added cases cover shared admin forecasts, partial league coverage, expired odds, concurrent customers, stale worker fixtures, permissions and provider retry timing. A frozen-input comparison verified that the reused runner produces the same output for the same inputs and clock.
- All 406 frontend tests passed. The Prediction Desk cases cover early display of cached forecasts, serialized cold leagues, targeted retries, exact access constraints, consolidated suggestions and reload restoration.
- TypeScript, lint, Django system checks, migration drift and both production builds passed. Existing lint and build warnings remain in the application. Local Chromium with mocked services verified the four-league workflow at mobile and desktop widths, including zero browser fixture or standings requests for the fresh statistical workspace.

## Release and ongoing checks

Apply backend migration `0020_prediction_fixture_latest` and deploy the backend before the frontend starts sending the new query modes. Exercise the cached, partly cached and cold paths in staging. Compare the production preparation logs and worker error categories after release. The shared worker still serializes cold processing, and upstream latency, the existing rate budget and provider availability remain limiting factors for a cold league. The production investigation used aggregate reads only. Production wall-clock improvement and the incidence of edge timeouts need post-release observation.
