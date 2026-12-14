# gomodel-admin-mcp

[MCP](https://modelcontextprotocol.io) server for the
[GoModel](https://github.com/ENTERPILOT/GoModel) admin REST API.

Gradual-discovery group tools for the whole admin surface (the same
operations the dashboard UI uses), live documentation tools that search the
GoModel docs straight from GitHub, a TTL read cache that spares the Admin
API, and an opt-in HTTP host mode so the server can run as a container
anywhere. Runs on [Bun](https://bun.sh) or Node ≥ 18.

[![Release CI](https://github.com/weselben/gomodel-admin-mcp/actions/workflows/release.yml/badge.svg)](https://github.com/weselben/gomodel-admin-mcp/actions/workflows/release.yml)
[![Latest release](https://img.shields.io/github/v/release/weselben/gomodel-admin-mcp)](https://github.com/weselben/gomodel-admin-mcp/releases)
[![MCP](https://img.shields.io/badge/MCP-compatible-blue)](https://modelcontextprotocol.io)
[![Runtime](https://img.shields.io/badge/runtime-Bun-f472b6)](https://bun.sh)

## Architecture: grouped tools, gradual discovery

Instead of exposing 79 individual tools (~12k tokens of passive context),
the server registers **one tool per area** — the same grouping as the list
below (~5k tokens total). Each area tool takes:

```
{ "operation": "<name>", "params": { ...operation arguments } }
```

Discovery ladder, harness-agnostic (plain tools/calls, no protocol exotics):

1. The server `instructions` teach the generic call pattern once.
2. Omit `operation` → the area returns its operation list.
3. An unknown `operation` errors with the valid list.
4. Invalid `params` error with field-level messages (`Unrecognized key(s)`,
   type mismatches) — correct the call and retry; a wrong guess costs one
   failed call, not a re-read of the docs.

Areas: `admin_runtime`, `admin_runtime_control`, `admin_usage`,
`admin_usage_control`, `admin_audit`, `admin_cache`, `admin_models`,
`admin_providers`, `admin_provider_control`, `admin_governance`,
`admin_governance_control`, `admin_auth_keys`, `admin_virtual_models`,
`admin_pricing_overrides`, `admin_rate_limits`, `admin_workflows`,
`admin_workflows_control`, `admin_mcp_servers`, `admin_mcp_servers_control`
— plus `docs_index`, `docs_search`, `docs_get`, `get_server_info`.

### What the areas cover

- **runtime** — feature flags, dashboard settings, provider health
- **runtime_control** — update settings, trigger runtime refresh
- **usage** — summary, daily, by model / user path / label / session, pivot
  breakdown, per-endpoint aggregates, per-user benchmark, invoice export, log,
  token throughput
- **usage_control** — recalculate recorded usage pricing
- **audit** — request logs (canonical), sessions, stats, detail, conversation,
  live SSE stream; the deprecated `/admin/audit/*` aliases stay available
- **cache** — semantic/exact cache overview
- **models** — registry, categories, virtual models, pricing overrides
- **providers** / **provider_control** — credentials (redacted) and their
  types; upsert / delete credentials
- **governance** — budgets, rate limits, tagging, guardrails, failover,
  auth keys, users, plugins
- **governance_control** — budget/rate-limit/tagging/guardrail/user/failover
  mutations
- **auth_keys** — create keys, labels, allowed models, dashboard access,
  deactivate
- **virtual_models** — upsert (alias / load-balanced / access policy) and
  delete
- **pricing_overrides** — USD pricing by selector scope (`/`, `provider/`,
  `model`, `provider/model`)
- **rate_limits** — upsert, delete, reset counters
- **workflows** / **workflows_control** — list/get, create, deactivate
- **mcp_servers** / **mcp_servers_control** — list, per-server and
  cross-server tool catalogs, virtual servers; upsert, delete, reconnect,
  OAuth sign-in/out, virtual-server upsert/delete
- **docs_*** — live GoModel docs from GitHub (Mintlify navigation index,
  ripgrep-style search, page fetch; anonymous reads, 15-minute cache)

The full API contract is in [`spec/admin-swagger.json`](spec/admin-swagger.json).

## Read cache

Read results are cached in memory for `GOMODEL_CACHE_TTL_SECONDS` (default
30s) so repeated audits/usage queries don't hammer the Admin API. Pass
`"params": { "cache_bypass": true }` to skip the cache for one call. Any
write invalidates the whole cache.

## Compression-friendly output

JSON responses are homogenized before they reach the client: arrays of
objects are rewritten to a uniform, sorted key set with missing keys padded
as `null` (values are never changed, but absent and `null` become
indistinguishable). The output stays plain valid JSON for any client; on
gateways with GoModel Pro prompt compression this shape is what the
reversible JSON-table encoding rewrites, cutting repeated key names from
every row of large list responses.

Complete responses are capped at `GOMODEL_MAX_OUTPUT_BYTES` (default 256 KiB)
before they leave the server; oversized payloads end with a truncation marker.
Some MCP clients cap tool results far lower and cut mid-JSON — set the
variable to just under your client's limit so the server does the cutting.
For list endpoints, page with `limit`/`offset` params where supported.

## Playground (opt-in)

`admin_playground` mirrors the dashboard Playground page for AI agents. It is
**default-off**: set `GOMODEL_PLAYGROUND=1` (plus the admin key) to register
it. Two operations:

- `context` — what the UI's model picker knows: the effective user-path
  header name (from `GET /admin/runtime/config`), the model inventory, and
  virtual models with their `user_paths` access policies.
- `send` — one inference request through the gateway's **public** API
  (`/v1/chat/completions`, `/v1/responses`, or `/v1/messages`), using the
  configured admin key. Instead of the raw API response, the tool finds the
  request's request-log entry (`GET /admin/request-logs` →
  `GET /admin/request-logs/detail`) and returns one object —
  `{audit_id, status, latency, usage, request_body, response_body,
  request_headers, response_headers}` — byte-equivalent to the dashboard
  JSON panel. If the gateway has `LOGGING_LOG_BODIES=false` or the entry
  cannot be found within a short window, the direct API response is returned
  with `source: "direct"` and a warning naming the missing data. Bodies over
  the 1 MB capture cap surface as `*_body_too_big_to_handle` flags, like the
  request-log trail.

Behavior details:

- User path: if the target model's virtual-model policy declares
  `user_paths`, the first entry is sent automatically (the UI's prefill).
  The `user_path` param overrides it. The user path is only settable through
  that param — never through headers. Auto-resolution is a client-side lookup
  in `GET /admin/virtual-models`, independent of the auth key's own
  `user_path`; if the lookup finds nothing (model unlisted, no policy, lookup
  error), NO user-path header is sent and the result is annotated with
  `user_path_auto_resolution` (e.g. `none (no user_paths policy matched the
  model)`). On a non-2xx response the error names the auto-resolved path so
  access-denied failures are debuggable.
- Header rules: credential headers (`authorization`, `proxy-authorization`,
  `cookie`, `set-cookie`, `x-api-key`, `api-key`, `x-goog-api-key`,
  `x-auth-token`, `x-access-token`, `x-gomodel-key` — the gateway's
  `internal/core/credential_headers.go` list, matched case-insensitively),
  the configured user-path header, and caller-supplied `content-type` are
  rejected with field-level errors. `Authorization` is always set by the
  tool from its configured key; `Content-Type` is forced per dialect
  (`application/json` on all three).
- `stream: true` assembles the SSE stream into the non-streaming shape, like
  the UI does.
- `send` respects `GOMODEL_READ_ONLY`: on a read-only server it refuses;
  `context` still works.
- Concurrent same-model `send` calls are not safe: the request-log reassembly
  filters by `model` + `path` within a ~1-second window and takes the first
  match. Two concurrent `send` calls with the same model and endpoint can
  each reassemble the other call's bodies. Serialize concurrent calls, or
  use distinct models per concurrent call, until per-request correlation
  is added.

## Modes and passive token cost

<!-- CI-generated: bun run measure-tokens rewrites the rows below on release. Do not edit them by hand. -->

Measured from `tools/list` (JSON payload, tokens ≈ bytes / 4):

| Mode | Tools | Schema bytes | ~tokens |
| ------------------------- | ----: | -----------: | ------: |
| Full (default, key set) | 23 | 22,117 | ~5.5k |
| `GOMODEL_READ_ONLY=1` | 13 | 12,490 | ~3.1k |
| Docs-only (no admin key) | 4 | 2,579 | ~645 |

| Mode | Condition | What registers |
| ---- | --------- | -------------- |
| Full | key set | all areas incl. writes |
| Read-only | key set + `GOMODEL_READ_ONLY=1` | read areas + docs + info |
| Docs-only | no `GOMODEL_ADMIN_API_KEY` | `docs_*` + `get_server_info` only |

## Configuration

| Variable                | Required | Default                 | Description                                     |
| ----------------------- | -------- | ----------------------- | ----------------------------------------------- |
| `GOMODEL_ADMIN_API_KEY` | no       | —                       | Admin API key; without it the server is docs-only |
| `GOMODEL_BASE_URL`      | no       | `http://localhost:8080` | Gateway root; the admin API is served under `{base}/admin`, so this is not the `/v1` OpenAI-compatible prefix |
| `GOMODEL_READ_ONLY`     | no       | unset (writes enabled)  | `1`/`true` registers read areas only            |
| `GOMODEL_PLAYGROUND`    | no       | unset (playground off)  | `1`/`true` registers the `admin_playground` area (requires admin key; `send` respects `GOMODEL_READ_ONLY`) |
| `GOMODEL_HTTP_TOKEN`    | no       | —                       | Set to serve streamable-HTTP MCP on `/mcp`; clients must send it as bearer |
| `HOST`                  | no       | `127.0.0.1`             | HTTP bind address (HTTP mode); `0.0.0.0` for containers only |
| `PORT`                  | no       | `3000`                  | HTTP port (HTTP mode)                           |
| `GOMODEL_CACHE_TTL_SECONDS` | no   | `30`                    | Read-cache TTL                                  |
| `GOMODEL_MAX_OUTPUT_BYTES`  | no       | `262144`                | Tool-result byte cap (1024–8 MiB); set below your client's limit |
| `GOMODEL_DOCS_REPO`     | no       | `ENTERPILOT/GoModel`    | GitHub repo the docs tools read from            |
| `GOMODEL_DOCS_REF`      | no       | `main`                  | Branch/ref the docs tools read from             |
| `GOMODEL_DOCS_CACHE_TTL_SECONDS` | no | `1800`           | Docs index/page cache TTL (60–86400); 30 min because GitHub degrades often enough that stale docs beat no docs |

## Run it

Local (Bun):

```bash
bun install
bun run build
GOMODEL_ADMIN_API_KEY=sk_gom_... bun run start     # stdio
GOMODEL_HTTP_TOKEN=$(openssl rand -hex 32) bun run start   # HTTP host mode on :3000
```

Via bunx straight from a GitHub tag (no clone, no npm account):

```bash
GOMODEL_ADMIN_API_KEY=sk_gom_... bunx github:weselben/gomodel-admin-mcp#v0.0.4
```

Docker (image published to GHCR on every release):

```bash
docker run -d --name gomodel-admin-mcp \
  -e GOMODEL_HTTP_TOKEN=$(openssl rand -hex 32) \
  -e GOMODEL_ADMIN_API_KEY=sk_gom_... \
  -e GOMODEL_BASE_URL=https://your-gateway.example \
  -p 3000:3000 \
  ghcr.io/weselben/gomodel-admin-mcp:latest
```

The image is distroless (no shell, non-root); HTTP mode only starts when
`GOMODEL_HTTP_TOKEN` is set — without it the process never binds a port.

Security notes for host mode:

- The bind address defaults to `127.0.0.1`. Only containers need
  `HOST=0.0.0.0` (the image sets it), because a published port cannot
  reach a process bound to container loopback.
- The MCP endpoint is plaintext HTTP with bearer auth. Put anything
  internet-facing behind a TLS-terminating proxy; never publish port
  3000 directly.
- Generate the HTTP token (`openssl rand -hex 32`); a guessable token is
  the only thing standing between the internet and your admin API.

## Wiring it up

stdio clients (`mcp.json`), see [`mcp.json.example`](mcp.json.example) for
all variants — local build, `bunx`, docs-only, HTTP URL:

```json
{
  "mcpServers": {
    "gomodel-admin": {
      "command": "bunx",
      "args": ["github:weselben/gomodel-admin-mcp#v0.0.4"],
      "env": {
        "GOMODEL_BASE_URL": "http://localhost:8080",
        "GOMODEL_ADMIN_API_KEY": "sk_gom_..."
      }
    }
  }
}
```

GoModel's own MCP feature (Admin UI → MCP servers) can consume this server
both ways:

- command transport: command `bunx`, args
  `["github:weselben/gomodel-admin-mcp#v0.0.4"]`, env as above
- URL transport: url `http://your-host:3000/mcp`, transport `streamable`,
  headers `Authorization: Bearer <GOMODEL_HTTP_TOKEN>`

Keep every key/token out of version control — `mcp.json` lives in local
client config.

## Development

```bash
bun install
bun run dev     # watch mode from source
bun run build   # tsc → dist/
bun test        # bun:test against the swagger-derived mock server
```

The mock server (`tests/mock-server.mjs`) generates routes from
`spec/admin-swagger.json` plus hand-added endpoints mirroring upstream
GoModel admin handlers — param validation, scope checks, fault injection
via `MOCK_FAULT`/`MOCK_HUGE` env vars. Run `bun test` to verify every
tool against it before opening a PR. When upstream admin routes change,
regenerate `spec/admin-swagger.json` and keep coverage green.

Optional live docs gate: `DOCS_E2E=1 bun test`.

### E2e test suite

The e2e suite exercises the server through its transports:

- **stdio tests** — `tests/modes.test.ts` verifies mode gating (full /
  read-only / docs-only), tool counts, and `get_server_info` payloads.
- **dispatch tests** — `tests/dispatch.test.ts` exercises the group-tool
  dispatch layer: operation listing, unknown-op errors, field-level Zod
  validation, cache_bypass stripping, SSE live logs, path-param routes.
- **error tests** — `tests/errors.test.ts` covers fault injection
  (`MOCK_FAULT`), auth failures (wrong key → 401, scoped key → 403),
  connection refused, huge-response truncation (`MOCK_HUGE`), and 404
  resource-not-found via path params.
- **cache tests** — `tests/cache.test.ts` verifies in-memory TTL caching
  (hit on repeat, bypass when requested, write invalidation).
- **coverage sweep** — `tests/coverage.test.ts` walks every path+method
  in `spec/admin-swagger.json`, maps it to exactly one group operation,
  calls it through the MCP server against the mock, and checks the
  reverse: every group operation has a route in spec or the known
  hand-added extras. This is the sync guard when upstream routes change.
- **http-host tests** — `tests/http-host.test.ts` spawns the MCP server
  in HTTP host mode (`GOMODEL_HTTP_TOKEN` set) and tests the streamable
  HTTP transport: 401 on wrong bearer, 404 off-path, authorized
  `initialize` → `tools/call` on separate requests, and the no-token
  case (no port opened, child still running in stdio mode).
- **live docs gate** — `tests/docs.test.ts` is skipped unless
  `DOCS_E2E=1`; it exercises `docs_index`/`docs_search` against the live
  GitHub repo (`GOMODEL_DOCS_REPO`).

Harness helpers live in `tests/helpers.mjs` (mock server starter, stdio
JSON-RPC client, HTTP RPC client) and `tests/mock-server.mjs` (route
table, error envelope, fault injection). All tests use `bun:test` with
no external dependencies. Run a single file:

```bash
bun test tests/http-host.test.ts
```

## CI / Releases

`.github/workflows/release.yml` runs on every push to `main` touching a
watched path (source, manifests, docs, tests, CI itself). The full flow —
constraints, failure modes, and operations — is documented in
[`.github/agents.md`](.github/agents.md); the short version:

1. Build, lint, `bun test`, and a README token-table refresh run first.
2. The next patch tag is computed and the version bump travels through an
   **auto-merged `chore(release): vX.Y.Z` pull request** — direct pushes
   to `main` are blocked by the branch ruleset, so nothing bypasses it.
3. When that PR merges, the workflow tags the merge commit, publishes the
   GitHub Release, and pushes the `ghcr.io/weselben/gomodel-admin-mcp`
   image (tags `vX.Y.Z`, `latest`, sha).

No npm publishing — install from GitHub tags (`#vX.Y.Z`) or GHCR. The
whole flow needs no PAT or bypass: `GITHUB_TOKEN` creates the release
branch and PR (auto-merge waits for the Copilot review; merging the
release PR manually also works), and tags plus `release/*` branches are
not ruleset-guarded. All steps tolerate no-ops and force-replace tags, so
a re-run always completes a partial release.
