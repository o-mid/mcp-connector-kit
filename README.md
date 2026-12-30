# MCP Connector Kit

MCP Connector Kit is a TypeScript monorepo for running [Model Context Protocol](https://modelcontextprotocol.io) tools against third-party HTTP APIs. One gateway process loads source packages (Wikipedia, weather, GitHub, and others), validates tool input and upstream JSON with Zod, and applies host allowlists, rate limits, retries, caching, and structured errors.

CI replays recorded contract fixtures with HTTP mocks. `pnpm eval` runs a second offline suite: tool input rejection, unknown tools, fixture failure codes, contract replay, schema drift, and allowlist blocks. Both run without API keys.

<p align="center">
  <a href="https://mck-web-production.up.railway.app/">
    <img src="docs/assets/readme-hero.png" alt="Gateway hub linked to Wikipedia, weather, rates, papers, books, and earthquakes" width="720" />
  </a>
</p>

<p align="center">
  <a href="https://mck-web-production.up.railway.app/">Marketing site</a> ·
  <a href="https://mck-web-production.up.railway.app/connect">Connect</a> ·
  <a href="https://mck-web-production.up.railway.app/sources">Sources</a> ·
  <a href="https://mck-web-production.up.railway.app/pricing">Pricing</a> ·
  <a href="https://mck-web-production.up.railway.app/status">Status</a> ·
  <a href="https://mcp-connector-kit-production.up.railway.app/mcp">Live MCP endpoint</a> ·
  <a href="https://mcp-connector-kit-production.up.railway.app/healthz">Gateway health</a>
</p>

Social preview image: https://mck-web-production.up.railway.app/opengraph-image

---

## What this repo does

An MCP client needs tools such as search, page fetch, or GitHub lookup. Each upstream repeats the same work: timeouts, retries, rate limits, input and output checks, and detection when the vendor JSON changes.

The kit splits that work across:

1. **`@mck/core`** — HTTP client with allowlists, breaker, token bucket, cache, Zod validation, structured errors.
2. **`@mck/server`** — MCP over stdio or Streamable HTTP (`POST`/`GET`/`DELETE` `/mcp`), plus `/healthz`, `/readyz`, `/metrics`, optional OAuth metadata.
3. **`@mck/gateway`** — One process that loads many sources and exposes them as MCP tools, with free vs paid SKU filtering.
4. **`sources/*`** — Adapters per upstream. Each ships `fixtures/*.contract.json` replayed in CI via `@mck/testing`.

Add a new upstream by defining tools and recording fixtures.

## Who is this for?

| You are… | You might use… |
|----------|----------------|
| An agent builder | Point your MCP client at the hosted gateway or run `apps/gateway` locally. |
| A platform engineer | Deploy `@mck/gateway` on Railway (or your stack) with env-based source lists and API keys. |
| An open-source contributor | Add or harden a `@mck/source-*` package; `pnpm mck check` and contract fixtures gate merges. |

## Architecture

```text
MCP client
  -> stdio or Streamable HTTP (/mcp)
    -> apps/gateway (profile + SKU filter)
      -> @mck/server (session, optional API key / OAuth)
        -> source registry
          -> Zod input check
          -> tool.run()
            -> allowlisted HTTP (limit, retry, breaker)
              -> upstream API
          -> Zod output check
          -> metrics / logs / source health
```

The same registry path runs in production and in CI contract replay (undici mocks + recorded fixtures). See [Architecture](docs/architecture.md).

## Trust-tier sources (today)

| Source | Example tools | SKU |
|--------|----------------|-----|
| Fixture | `echo` (CI smoke) | free |
| Wikipedia | `wiki_search`, `wiki_summary` | free |
| Open-Meteo | `weather_forecast` | free |
| Frankfurter | `fx_latest` | free |
| OpenAlex | `paper_search` | free |
| Open Library | `book_search` | free |
| Hacker News | `hn_search` | free |
| USGS | `recent_quakes` | free |
| World Bank | `country_profile` | free |
| GitHub | repo / issue search | paid |
| Brave / Exa / Tavily | web search variants | paid |
| Web reader | `fetch_page` (host allowlist) | paid |

Details: [Trust tier](docs/trust-tier.md) · [Hosted gateway SKU](docs/hosted-gateway.md)

---

## Quick start

**Prerequisites:** Node 22+, [pnpm](https://pnpm.io) 10.6.5 (`packageManager` in the root `package.json`).

From a clone of this repo:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm check
```

`pnpm check` runs build, lint, typecheck, tests, and the offline MCP eval.

## Known limits

- `@mck/core`, `@mck/server`, `@mck/gateway`, and `@mck/cli` are not on the public npm registry. Install from this clone.
- Live upstream calls need network access. CI and `pnpm eval` stay offline (`MCK_LIVE=0`) and use fixtures plus dummy keys for paid sources.
- Paid tools (`github`, Brave, Exa, Tavily, web reader) need the matching env keys, and web reader needs `MCK_WEB_READER_ALLOWLIST`.
- `MCK_WEB_READER_ALLOWLIST` entries must be full `http://` or `https://` URLs. A bare hostname such as `example.com` now throws when the gateway boots. On `main`, that value was kept as-is.
- `/metrics` has no auth. `/readyz` returns HTTP 200 with per-source health strings; it does not fail the probe when a source is `degraded` or `failing`.
- When `MCK_CORS_ORIGINS` is empty, the HTTP app reflects any request `Origin`.
- OpenTelemetry packages stay on the 0.57 line, and Zod stays on v3. Those majors still carry published advisories; this pass did not take the major upgrades.

**Local gateway (stdio, free sources):**

```bash
MCK_SOURCE_PROFILE=default node apps/gateway/dist/cli.js
```

**Named toolkits** (`research` = Wikipedia + OpenAlex + Open Library, `geo` = Open-Meteo + USGS + World Bank, `daily` = Frankfurter + HN + Open-Meteo):

```bash
MCK_SOURCE_PROFILE=research node apps/gateway/dist/cli.js
```

**Trust profile (paid SKU — needs upstream API keys in env):**

```bash
MCK_SOURCE_PROFILE=trust MCK_SKU=paid node apps/gateway/dist/cli.js
```

**HTTP transport (Streamable MCP at `POST /mcp`).** New installs use canonical tool names (`wikipedia.wiki_search`). Set `MCK_LEGACY_TOOL_NAMES=true` only if an existing client still calls bare names (`wiki_search`). The Docker image keeps legacy names on so existing hosted client configs keep working; see [Trust tier](docs/trust-tier.md#tool-names-canonical-vs-legacy).

```bash
MCK_SOURCE_PROFILE=default MCK_TRANSPORT=http PORT=8080 node apps/gateway/dist/cli.js
```

**Health checks:** `GET /healthz` · **Readiness:** `GET /readyz` · **Prometheus:** `GET /metrics`

**Public demo** (no API key; free SKU sources):

```bash
MCK_PUBLIC_DEMO=true MCK_TRANSPORT=http PORT=8080 node apps/gateway/dist/cli.js
```

`POST /demo/mcp` · `GET /demo/healthz`. `/mcp` is unchanged and still requires `MCK_API_KEYS` when that variable is set.

`@mck/core`, `@mck/server`, `@mck/gateway`, and `@mck/cli` are the package names the release workflow publishes. They are not on the public npm registry yet. Install from a clone of this repo. Registry metadata for the hosted URL is [`registry/server.json`](registry/server.json); submit it with [`mcp-publisher`](https://github.com/modelcontextprotocol/registry).

### Streamable HTTP client config

Hosted gateway (bearer token required):

```json
{
  "mcpServers": {
    "mck": {
      "url": "https://mcp-connector-kit-production.up.railway.app/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_GATEWAY_KEY"
      }
    }
  }
}
```

Public demo, once `MCK_PUBLIC_DEMO=true` is set on the gateway:

```json
{
  "mcpServers": {
    "mck-wikipedia": {
      "url": "https://mcp-connector-kit-production.up.railway.app/demo/mcp"
    }
  }
}
```

Desktop and LangChain snippets: [Connect](https://mck-web-production.up.railway.app/connect).

**Marketing site (Next.js):**

```bash
pnpm web:dev   # http://localhost:3000
```

Environment variables: see [`.env.example`](.env.example) (`MCK_SOURCES`, `MCK_SOURCE_PROFILE`, `MCK_SKU`, `MCK_TRANSPORT`, `MCK_LEGACY_TOOL_NAMES`, and upstream keys).

---

## Packages

| Package | Role |
|---------|------|
| `@mck/core` | HTTP client, cache, errors, `defineSource` / `defineTool` |
| `@mck/catalog` | Shared source ids, tiers, demo presets (gateway + site) |
| `@mck/server` | MCP SDK server, stdio + Streamable HTTP, OAuth metadata |
| `@mck/gateway` | Deployable multi-source server (free/paid SKU) |
| `@mck/source-*` | Trust-tier connectors (Wikipedia, GitHub, …) |
| `@mck/cli` | `mck new source`, `mck check`, `mck record` |
| `@mck/testing` | Contract replay and drift helpers for CI |

---

## Documentation

| Topic | Link |
|-------|------|
| Add a connector | [Adding a source](docs/adding-a-source.md) |
| File-by-file tour | [Codebase walkthrough](docs/codebase-walkthrough.md) |
| Architecture | [architecture.md](docs/architecture.md) |
| Production deploy | [production.md](docs/production.md) · [Railway](docs/railway.md) |
| MCP Registry / npm | [registry.md](docs/registry.md) · [npm publish](docs/npm-publish.md) |
| OAuth | [oauth.md](docs/oauth.md) |
| Secrets & release ops | [secrets-one-time-ops.md](docs/secrets-one-time-ops.md) |
| Drift runbook | [drift-runbook.md](docs/drift-runbook.md) |
| Security & SBOM | [security.md](docs/security.md) · [supply-chain.md](docs/supply-chain.md) |
| SLOs / Grafana | [slo.md](docs/slo.md) |
| Private sources | [private-sources.md](docs/private-sources.md) |
| Web app | [apps/web/README.md](apps/web/README.md) |

---

## License

MIT · [o-mid/mcp-connector-kit](https://github.com/o-mid/mcp-connector-kit)
