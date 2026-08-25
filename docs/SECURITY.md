# Security and Configuration Boundary

This version collects public market data only. Binance, OKX, Bybit, and
Hyperliquid adapters have no account, position, wallet, order, cancellation,
signature, private-stream, or API-credential method. Hyperliquid's public `/info`
endpoint uses HTTP POST as a read query; it is not an order action.

No trading credentials are required. `.env` and `.env.*` are ignored except the
empty/commented `.env.example`. The Docker build context allowlists source and
lockfiles and does not copy environment files. Frontend configuration is restricted
to `VITE_DATA_SOURCE`, `VITE_API_BASE_URL`, and the development-only
`VITE_PROXY_TARGET`; Vite variables are public browser data and must never contain
credentials.

`npm run test:security` scans tracked and untracked non-ignored repository files for
common credential/private-key signatures without printing candidate values. It also
rejects credential-shaped Vite variables, authenticated venue headers/methods,
order/execution adapter or API surfaces, tracked sensitive filenames, and broad
Docker context copies. Before release, also review the host's runtime environment
and secret manager; repository scanning cannot inspect values injected on a VPS.

The API defaults to `127.0.0.1`. Docker listens inside the container on all
interfaces, while the documented host mapping binds it to localhost. Watchlist and
alert mutation routes do not include application authentication, so a public
deployment must place an authenticated reverse proxy/access policy in front of the
API and restrict port 8787 with a firewall. TLS termination belongs at that proxy.

Operational logs redact credential-shaped keys, bearer strings, and common query
credential values. Do not add raw headers, full environment dumps, private account
payloads, or signed URLs to logs. Public-data response fragments are bounded.

There is deliberately no order placement, portfolio allocation, two-leg execution,
position management, or automated trading. Adding any such capability is a new
product/security scope and is forbidden by the current backend goal.
