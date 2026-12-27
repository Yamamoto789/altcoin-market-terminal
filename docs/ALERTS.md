# Alert Core

Alerts are durable monitoring records, not order instructions. No notification
provider, trading credential, or execution endpoint is part of this module.

## Rule types

- `MARKET_STRESS_EVENT_DETECTED`
- `SYMBOL_CROSSES_EMA200` with `parameters.direction = ABOVE | BELOW`
- `SYMBOL_RECOVERY_THRESHOLD` with `parameters.recoveryPctGte`
- `WATCHLIST_CONDITION` with `parameters.condition = ENTER | LEAVE`
- `FUNDING_EXTREME` with `parameters.absoluteRateGte`
- `OI_REGIME_CHANGE` with `parameters.absoluteChangePctGte`
- `CROSS_EXCHANGE_OPPORTUNITY` with `parameters.netEdgePctGte` and optional
  `parameters.actionableOnly` (default `true`)

Market stress/new event, EMA crossings, event-relative recovery thresholds, current
funding extremes, and aligned OI changes are evaluated after each atomic market
snapshot. Watchlist entry/exit rules are evaluated inside the transactional
watchlist write. Cross-exchange rules consume cached scanner rows and trigger only
when net edge crosses the threshold or an eligible quote first becomes actionable above it. By default a theoretical
row cannot alert. Unavailable values remain `null`.

Market stress alerts use the rule and the stable event ID, including the pending
period. Other triggers use the rule, evaluation time and trigger key. Funding and
OI thresholds fire on entry. A persistent extreme does not trigger on every bar.

## API

- `GET /api/alerts/rules`
- `POST /api/alerts/rules`
- `PUT /api/alerts/rules/:id`
- `DELETE /api/alerts/rules/:id`
- `GET /api/alerts/events?status=&limit=`
- `POST /api/alerts/events/:id/acknowledge`

Deleting a rule does not erase its audit events. Their `ruleId` becomes `null` while
the event type, payload, trigger time, and acknowledgement remain durable.

During a scanner session, missing quotes, stale books and unknown net edges
preserve the last measurable crossing state. Restoring depth alone does not
repeat an alert. A measured loss of eligibility can rearm the next crossing.
