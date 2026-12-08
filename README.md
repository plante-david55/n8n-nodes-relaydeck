# n8n-nodes-relaydeck

Official [RelayDeck](https://relaydeck.calyro.io) community node for n8n ([integration guide](https://relaydeck.calyro.io/integrations/n8n) · built by [Calyro](https://calyro.io)).

Connect your n8n workflows directly to RelayDeck for pre-flight credit gating, atomic credit holds, HMAC-signed run ingestion, Human-in-the-Loop (HITL) client approvals, guardrailed client config & knowledge base reads, and runtime Vault credential fetches.

## Installation

### In n8n Community Nodes UI

1. Open **Settings → Community Nodes** in your n8n instance.
2. Select **Install a community node**.
3. Enter `n8n-nodes-relaydeck` and confirm installation.

### Via npm (Self-Hosted n8n)

```bash
npm install n8n-nodes-relaydeck
```

## Credential Setup (`RelayDeck API`)

Create a **RelayDeck API** credential in n8n with:

| Field | Description | Required For |
| --- | --- | --- |
| **RelayDeck Base URL** | Root URL of your RelayDeck deployment (default `https://relaydeck.calyro.io`). Trailing slashes are stripped automatically. | All operations |
| **Agency API Key** | Scoped `rd_live_...` token created in **Agency Console → Settings & API → API Keys**. | `Read Client Config`, `Fetch Vault Secret`, and `Pre-Flight Gate` with Vault/Config bundling (Pro/Scale). Also enables credential connection testing (`GET /api/v1/clients?limit=1`). |
| **Workflow Webhook Secret** | Per-workflow `whsec_...` signing secret from **Agency Console → Automations**. | `Report Run`, `Request Approval (HITL)`, and workflow-secret-only `Pre-Flight Gate` / `Release Hold` calls (any plan). |
| **Sign Requests with HMAC-SHA256** | Enabled by default. Computes `X-Relay-Signature: sha256=<hmac>` over the exact raw JSON body whenever authenticating with **Workflow Webhook Secret**. | Recommended for all signed webhook calls |

## Operations

### Resource: Credit Gate (`gate`)

- **Pre-Flight Gate (`preFlightGate`)** — `POST /api/v1/gate/{workflowKey}`
  - Checks client active/archived status, workflow status, and credit balance before running expensive LLM or tool calls.
  - Supports atomic credit holds (`reserve`, `reservationKey`, `ttlSeconds`, `estimatedCredits`), optional HTTP failure status (`failWithHttpStatus`), and single-round-trip bundling of `includeVaultKeys` and `includeConfig` (requires Agency API Key with `vault:read` / `config:read`).
- **Release Hold (`releaseHold`)** — `POST /api/v1/gate/{workflowKey}/release`
  - Atomically refunds an active credit hold by `reservationKey` or `reservationId` when a workflow aborts before reporting a run.

### Resource: Workflow Run (`run`)

- **Report Run (`reportRun`)** — `POST /api/ingest/{workflowKey}`
  - Reports run telemetry (`externalRunId`, `status`, `summary`, `outcomeCount`, `estimatedValueCents`, `hoursSaved`, `durationMs`, `providerCostCents`, `billableUnits`, optional `unitField`, `reservationKey`, rich `result` JSON, voice fields `transcriptText` / `recordingUrl` / `sentiment` / `disposition`, and custom `metadataJson`).
  - Always authenticates with **Workflow Webhook Secret** (HMAC-SHA256 by default) and automatically settles matching credit holds without double-charging.
- **Request Approval (`requestApproval`)** — `POST /api/ingest/{workflowKey}`
  - Submits a Human-in-the-Loop draft (`status: "awaiting_approval"`) with editable review fields, expiration (`expiresInMinutes`), and resume `callbackUrl` (e.g. `={{ $execution.resumeUrl }}`).

### Resource: Client Runtime (`runtime`)

- **Read Client Config (`readClientConfig`)** — `GET /api/v1/config/{clientSlug}`
  - Reads guardrailed client variables and Markdown knowledge snippets with optional `category` (`variable` | `knowledge`) and `workflowKey` filters (requires `config:read`).
- **Fetch Vault Secret (`fetchVaultSecret`)** — `GET /api/v1/vault/{clientSlug}/{providerKey}`
  - Fetches a decrypted AES-256-GCM integration credential on demand at runtime (requires `vault:read`).

## Building Locally

```bash
npm run build
```

Outputs CommonJS modules, TypeScript declarations, and the `relaydeck.svg` node icon into `dist/`.
