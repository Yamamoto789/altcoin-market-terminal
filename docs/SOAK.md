# Public market soak test

Run from the checkout with Node.js 26 and installed dependencies. The default
duration is 24 hours, with one sample per minute. This is a live collector and
can consume network quota, storage and memory. Keep the machine awake. The
ordinary verification suite uses only the offline checks in `scripts/verify-soak.ts`.

```sh
node --import tsx scripts/soak-monitor.ts --duration-seconds 180 --interval-seconds 15
node --import tsx scripts/soak-monitor.ts
```

Use the first command for a short diagnostic and the second for the sustained
run. Durations range from 10 seconds to 72 hours. Intervals range from 5 to
300 seconds, at most half the duration. A short diagnostic can finish before
the exchanges have supplied enough history to become ready.

## Isolation and limits

The supervisor prints its PID, loopback port, deadline and new private OS
temporary directory. The child uses the installed TypeScript loader, a new
SQLite database in that directory and an explicit environment. The project
`.env`, custom endpoints, trading credentials, proxies and database settings
are not inherited by the backend. Samples use `/api/system/operations` and
verify the PID before accepting an observation. No other API clients are needed.

Press Ctrl+C or send SIGTERM to the printed **supervisor** PID to end a test.
The supervisor requests graceful shutdown and allows 30 seconds before forcing
its own child to stop. The child also exits if its parent IPC channel closes.
The backend log is capped at 8 MiB. Before starting and before each sample the
supervisor checks for at least 2 GiB free and stops at 1 GiB of run files.
These are sampled guards, so writes between probes can exceed the threshold.
The supervisor retains the files for inspection. Copy any needed reports out
of the temporary directory before OS cleanup.

## Interpreting results

- `summary.json` is replaced atomically after every probe. Only a final
  `PASSED` with a clean backend exit confirms a pass. A lingering `RUNNING`
  file after process loss is an incomplete test, even past the deadline.
- `samples.jsonl` records time, disk usage, memory, freshness, rebuilds,
  event ID, coverage, stream states and failure counters. A null metrics row
  records a failed or unavailable probe. Use `backend.log` for diagnosis.
- The first three minutes or half of a short run, whichever is smaller,
  allow for startup. Initial probes can miss the listener. Each subsequent
  probe must have ready data no more than 20 minutes old, at least 80 percent
  loaded coverage, four connected venue feeds, a connected liquidation stream,
  active storage and no recorded write, maintenance or opportunity calculation
  failures. Repeated snapshots must advance across closed 15-minute bars.
- Missing observations, prolonged sampling gaps, stale final results, an early
  child exit or an unclean shutdown fail the test. A user stop produces
  `STOPPED` and exit code 130. Exit code 1 indicates failure. An abrupt loss
  of disk space may prevent writing a final status.
- Outages count sampled non-connected states by venue. Use failure and reconnect
  counters to investigate shorter disruptions between samples. A connected
  liquidation stream alone cannot establish that a liquidation was observed.
