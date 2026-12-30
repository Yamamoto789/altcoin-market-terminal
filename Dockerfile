FROM node:26-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM rust:1.92.0-slim-bookworm AS core
WORKDIR /core
RUN rustup target add wasm32-unknown-unknown
COPY rust/market-core/Cargo.toml rust/market-core/Cargo.lock ./
COPY rust/market-core/src ./src
RUN cargo build --locked --offline --release --target wasm32-unknown-unknown

COPY --from=dependencies /usr/local/include/node /node-headers
COPY rust/market-core/native ./native
RUN cargo rustc --no-default-features --locked --offline --release --lib --crate-type staticlib \
    && cc -O3 -fPIC -shared -I/node-headers native/addon.c target/release/libmarket_core.a -ldl -lm -lpthread -o market_core.node

FROM node:26-bookworm-slim AS runtime
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=8787 \
    DATABASE_PATH=/app/data/deleveraging-monitor.sqlite
WORKDIR /app
COPY --from=dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node server ./server
COPY --chown=node:node handoff ./handoff
COPY --from=core /core/target/wasm32-unknown-unknown/release/market_core.wasm ./server/compute/market_core.wasm
COPY --from=core /core/market_core.node ./server/compute/market_core.node
RUN mkdir -p /app/data && chown node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||8787)+'/api/health').then(async r=>{const b=await r.json();if(!r.ok||!b.ready||!b.ok||!b.storage?.enabled)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "--import", "tsx", "server/index.ts"]
