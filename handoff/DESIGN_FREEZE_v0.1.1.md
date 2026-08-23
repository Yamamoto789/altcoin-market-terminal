# Design Freeze — v0.1.1 UI/UX patch

**Status: FROZEN.** Approved 2026-08-23. This document and the artboards it
names are the visual source of truth for the v0.1.1 implementation.

Implementation reproduces this design. It does not reinterpret it. Where this
document and an opinion disagree, this document wins; where this document and
the artboards disagree, the artboards win.

| | |
|---|---|
| Spec ID | `design-v0.1.1` |
| Spec hash | `89f338e8b01cc205c489f3f50b6ffcf428081139f8a42b897bbb3c81a894e3fc` |
| Manifest | [`design/v0.1.1/FROZEN.json`](../design/v0.1.1/FROZEN.json) |
| Canvas | https://claude.ai/code/artifact/935fe432-6a86-47f4-b67b-343f57b6dbf9 |
| Scope | UI/UX only |
| Companion | [`UI_ARCHITECTURE.md`](./UI_ARCHITECTURE.md) — still current, not superseded |

---

## 1. What is frozen

Nine artboards under `design/v0.1.1/`, each hashed in `FROZEN.json`:

| Artboard | Screen | Page |
|---|---|---|
| `Main.dc.html` | Overview — NO_ACTIVE_EVENT | States · EN |
| `Initializing.dc.html` | Overview — INITIALIZING | States · EN |
| `ErrorState.dc.html` | Overview — ERROR | States · EN |
| `Rotation.dc.html` | Rotation — NO_ACTIVE_EVENT | States · EN |
| `MarketMap.dc.html` | Market Map — NO_ACTIVE_EVENT | States · EN |
| `OverviewZh.dc.html` | 總覽 — 目前沒有活躍的去槓桿事件 | 繁體中文 |
| `Glossary.dc.html` | Locale contract, en / zh-TW | 繁體中文 |
| `Shell.dc.html` | Global shell, top bar, state contract | Shell |
| `ActiveEvent.dc.html` | Overview — ACTIVE_EVENT, v0.1.0 | Shell |

Verify at any time:

```bash
node -e "const c=require('./design/v0.1.1/FROZEN.json'),h=require('crypto'),f=require('fs');let ok=true;for(const a of c.artboards){const s=h.createHash('sha256').update(f.readFileSync('design/v0.1.1/'+a.file)).digest('hex');if(s!==a.sha256){console.error('DRIFT',a.file);ok=false}}console.log(ok?'design freeze intact':'DESIGN FREEZE VIOLATED')"
```

---

## 2. The state contract

This is the patch. Evaluated top to bottom, first match wins, read from
`GET /api/health` and `GET /api/events/active`.

| `ready` | `building` | `lastError` | `event.data` | State | Skeletons | Feed dot |
|---|---|---|---|---|---|---|
| `false` | * | `null` | — | `INITIALIZING` | **yes** | per feed |
| `true` | `true` | `null` | — | `INITIALIZING` | **yes** | per feed |
| `true` | `false` | `null` | `null` | `NO_ACTIVE_EVENT` | **no** | green |
| `true` | `false` | `null` | object | `ACTIVE_EVENT` | **no** | green |
| * | * | string | * | `ERROR` | **no** | red |

Three rules that are not negotiable:

1. **`modelReady === false` is never, on its own, a reason to show loading.**
   It is the expected consequence of having no event. The v0.1.0 defect was
   [`OverviewPage.tsx:412`](../src/pages/OverviewPage.tsx) — `!event` in the
   skeleton condition — which made a healthy no-event backend render
   "Computing recovery metrics from 15m klines…" indefinitely.
2. **Feed health, event state and recovery-model status are three separate
   facts.** They are never collapsed, never derived from one another, and each
   has its own display slot in the top bar. A green feed with `event = null` is
   the normal healthy state.
3. **`ERROR` reports `EVENT UNKNOWN`, never `EVENT NONE`.** A feed failure is
   not evidence about market stress.

### NO_ACTIVE_EVENT is not loading

The distinction is carried by four independent signals, all of them required:

| | `INITIALIZING` | `NO_ACTIVE_EVENT` |
|---|---|---|
| Motion | `.sk` / `.sk2` pulse | **none — fully static** |
| Labels | hidden behind skeleton bars | all rendered |
| Absent values | grey bars | em-dash `—` at `#3A424D` |
| Duration | bounded, determinate progress | indefinite by design |
| Status word | `INITIALIZING` | `MONITORING` |

`.sk` / `.sk2` must not appear on any `NO_ACTIVE_EVENT` surface.

---

## 3. Change budget

### Preserved exactly — do not touch

- Design tokens. Verified zero drift against `src/index.css`; the artboards
  and the stylesheet agree on every value.
- Shell geometry: 40px top bar, 176px nav rail, 24px status bar.
- Overview bands: 108px header, 62px strip below it.
- Panel widths: 604 / flex / flex, then 754 / flex, then 904 / flex.
- Badge system, `.b-*` classes, EMA20 purple `#9B7BE0`, EMA200 white `#E4EAF2`.
- Nav rail groups, order, counts and the chart-legend footer.

### Added by this patch

- Top bar: `Event` and `Recovery Model` chips; an explicit state word on the
  feed cell beside its dot.
- Overview header band: the six stat cells become
  `STATUS · FEED · UNIVERSE · LOADED · FAILED · LATEST STRESS CANDIDATE`.
  Cell count and geometry are unchanged.
- Overview 62px slot: the regime track becomes the monitor strip when no event
  is active. The regime track returns unchanged under `ACTIVE_EVENT`.
- Overview 754px slot: `Latest Stress Candidate` — the live candidate against
  the real `-15.00%` trigger from
  [`server/config/model.ts`](../server/config/model.ts), plus the 2-of-4
  criteria list.
- Status bar: `LAST EVENT CALC` → `LAST POLL` when no event is active.
- Global `EN | 繁中` selector.

### Two approved departures from v0.1.0 vocabulary

Both were raised at approval and accepted:

- An `INACTIVE` badge variant on sector rows, `#4A525E` on `#0D1116` with a
  `#20262E` border. New to the badge set.
- The CJK label metric: micro-labels drop `text-transform: uppercase` and
  `.12em` tracking and grow `8.5px → 9.5px`; body copy goes `1.6 → 1.75`
  line-height. Applies to `zh-TW` only.

### Data honesty rules

- `-9.55%` renders in base ink `--ink`, **never** `--down` red. It is a
  measurement, not a signal. Its label is `Latest Stress Candidate`.
- The three breadth conditions display `not published` / `未發布`, because
  `noEventCandidate` carries only `{ at, medianDrawdownPct }`. Do not
  fabricate values for them, and do not add a backend field to supply them.
- Rotation shows no fake rows, no skeleton and no blank infinite table.
- Market Map shows no scatter points.

---

## 4. ACTIVE_EVENT preservation

`ActiveEvent.dc.html` is byte-identical to the v0.1.0 root `Main.dc.html`:

```
7888ed08fdc8204facb78482b4ef7a75219943497d1b599df20ca142bfc0378b
```

**Nothing in v0.1.1 changes the active-event path.** When `event` is non-null,
Overview, Rotation, Market Map and Symbol Detail render exactly as they do in
v0.1.0 — event header, regime track, breadth, both distributions, sector
matrix, phase log, all of it.

The only active-event difference permitted by this freeze is the top bar's new
chips and the language selector, which are global shell, not screen content.

Before shipping, diff the running active-event UI against this artboard. Any
other divergence is a regression and blocks release.

---

## 5. Locale contract

Locale IDs `en` (default) and `zh-TW`. The selector lives in the top bar's
right cluster, between the last status cell and the feed cell, on every route.
Two segments, no dropdown, no modal, no navigation, no reload, no lost scroll
position. Keyboard: `Tab` reaches each segment, `← →` moves between them,
`↵` / `Space` selects. Marked up as a two-button group with `aria-pressed`.
Choice persists to local storage.

**Translated:** navigation, panel titles, labels, empty-state copy, status
words, tooltips.

**Never translated:** backend enum values, ticker symbols, `BTC` `ETH` `USDT`
`Binance` `EMA20` `EMA200` `T25` `T50` `T80` `T100` `OI` `Funding` `UTC`,
interval codes (`15m`), contract types (`USDT-M PERP`).

`EMA200_REJECTED` stays `EMA200_REJECTED` on the wire, in every sort, filter
and payload. Only its display string is localised — `EMA200 Rejected` /
`EMA200 受阻回落`. Display maps live in the front end only.

Every string both locales need is on `Glossary.dc.html`, ready to lift into a
resource file.

---

## 6. Prohibited in v0.1.1

- Any change to `server/config/model.ts` thresholds.
- Any change to `server/domain/eventDetector.ts`.
- Any change under `server/research/`.
- Any change to `research/specs/frozen-v1.json` or the Frozen V1 integrity
  artifacts.
- Any ACTIVE_EVENT visual change not present in this design.
- v0.2 features: open interest, funding, liquidation feeds, arbitrage.

The backend is correct. The `{"data": null}` response from
`/api/events/active` and `modelReady: false` from `/api/health` are healthy
states that the UI was misreading. The fix is entirely in the front end.

---

## 7. Release checklist

- [ ] `design freeze intact` — the hash check in §1 passes.
- [ ] All four states reachable and visually distinct.
- [ ] No `.sk` / `.sk2` element renders under `NO_ACTIVE_EVENT`.
- [ ] Feed dot is green with `event = null` and a healthy backend.
- [ ] `ACTIVE_EVENT` diffed against `ActiveEvent.dc.html` — no regression.
- [ ] Both locales on every route; no layout shift between them.
- [ ] No backend file in the diff.
- [ ] 1440px and 1280px verified; no new horizontal overflow.
- [ ] Focus visible on the language selector; every status carries a word as
      well as a colour.
