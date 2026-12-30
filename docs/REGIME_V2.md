# Market Regime Engine V2

The terminal answers three separate questions. Which price patterns are visible across the current sample? How far has a previous drawdown recovered? Which individual contracts have additional supporting evidence? Different answers can coexist. A contract can rebound today while still having recovered less than 20% of an older loss.

## Current market

The browser and the API use the same deterministic rules in [marketRegime.ts](../server/domain/marketRegime.ts). The current observation ends at the latest closed 15-minute bar. Only contracts with uninterrupted valid candles ending at that exact close participate. The reference universe is the requested ranking, excluding benchmark symbols. The Pages sample is capped at 48 contracts and can change on reload.

Each horizon uses 1, 4, 16 or 96 bars. Each contract needs the current window and 4 to 24 preceding non-overlapping windows, plus the opening reference close. A daily reading needs at least 481 bars. The terminal reports the smallest number of prior windows used across the sample. The current interval contributes no observations to its baseline.

- The adaptive threshold in percentage points is the larger of 0.6 × √(bar count) and 2.5 × the median absolute prior return. The panel displays the median of the contract thresholds.
- Returns compare closing prices. Volume compares the current quote turnover with its own historical median. A zero denominator gives no ratio. Market volume uses the median of available ratios and requires the configured coverage among eligible contracts.
- A window needs at least three contracts and the configured coverage of the ranking (80% by default). Inadequate coverage returns `INSUFFICIENT_DATA`. Adequate coverage without an active rule returns `NEUTRAL`. Lack of BTC or volume data suppresses only dependent rules.

| Observation | Default rule |
| --- | --- |
| Broad or concentrated selloff | A contract is in shock when its close falls from the window high, including the opening reference close, by at least max(5%, 1.5 × its threshold). At least 35% of contracts means broad. Smaller positive shares mean concentrated. |
| Broad strength or risk off | At least 70% of contracts move in that direction and the median return clears the positive or negative median threshold. |
| Broad rebound | At least 60% begin a threshold or more below the previous window high and rise at least half their own threshold. |
| Breakout | At least 60% exceed the prior high and gain at least their threshold. Median turnover ratio must reach 1.5×. |
| Overheating | At least 80% advance, the median gain reaches twice the median threshold and median turnover reaches 2×. |
| Compression | At least 70% have a high-to-low range no larger than 60% of their positive historical median absolute return. |
| Altcoin leadership | At least 60% advance. The median gain is positive and leads BTC by at least the median threshold. |
| Sector rotation | A named sector needs at least three members and three contracts outside the sector. At least 60% of its members advance and its positive median leads the market median by at least the median threshold. Show the strongest qualifying sector. |

The selected window shows all matching tags. Coverage, measured breadth and reference length describe the observations. They do not represent calibrated probabilities.

## Drawdown episodes

The existing stress detector still opens episodes. With defaults, adequate coverage and two conditions among median drawdown ≤ −15%, at least 35% down 10%, at least 15% down 15% and at least 8% down 20% can trigger detection. Meeting either of the first two conditions marks a broad episode. Otherwise pressure is concentrated. This scope describes the detection close and can differ from the current selloff share.

The recovery sample includes contracts with sufficient pre-event history and a qualifying confirmed structural low. The recovery median uses this smaller sample. Its four ranges are below 20%, [20%, 50%), [50%, 80%) and 80% or higher. Phase starts and ends are close timestamps. A return to a range creates another entry. A new low only changes the reference after the configured number of higher closes. The default closure rule requires 24 consecutive closes at or above 95% median recovery with at least 80% sample coverage.

The history is reconstructed from the retained cohort. Changes to the available contracts or detected episode can change that cohort. It cannot stand in for a point-in-time trading backtest. Pre-confirmation intervals, unavailable EMA readings, empty sectors and empty filtered medians have no measured value. Existing archives keep their original observations.

## Contract observations

The Node API attaches evidence from cached observations to the market status response. Counts refer to eligible contracts for each source. These windows are independent of the selected price horizon. The standalone Pages view has no such synchronized feed and returns a null evidence section. The order book page retains its independent feeds.

- Price and open interest must each fall at least 1% for possible deleveraging. Require a matching bar close, current evaluation, funding, taker flow and complete critical inputs. Reject future and stale observations. Existing structure rules also supply risk rebuilding, leveraged chase, short covering and failed recovery.
- A liquidation cluster needs continuous window coverage, at least three observed prints, a price move of at least 2%, open interest down at least 1% and dominant-side notional at least 0.1% of aligned turnover. Falling prices with long liquidations and rising prices with short liquidations are separate tags. Continuous collection can still miss individual prints on sampled feeds.
- Matched spot and perpetual quotes must share venue, base and quote currency. Both observations must advance and be at most five seconds apart. The spot move must reach 0.5% and lead a positive perpetual return by at least 0.25 percentage points.
- A liquidity shock needs two live books for the same instrument with at least five levels per side. Combined top-five quantity must fall at least 50% and the relative spread must at least double. Comparisons expire across missed or invalid observations.

These rules describe co-occurrence. They cannot establish the cause of a market-wide move.

## Verification

Run `npm run test:regimes` for synthetic snapshots, a chronological 41-close replay, map, bucket and factor counterexamples. Run `npm run test:market-structure-state` and `npm run test:venue-feeds` for source alignment. The native and Wasm comparisons run when the built modules are present. CI builds both before verification.

These checks exercise the implementation. Independent validation requires a labelled history of candles, interest and liquidations. No real-market precision, recall, profitability or new out-of-sample result is asserted. Frozen V1 results remain separate.
