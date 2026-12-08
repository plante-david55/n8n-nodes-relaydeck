import {
  buildFetchVaultSecretRequest,
  buildPreFlightGateRequest,
  buildReadClientConfigRequest,
  buildReleaseHoldRequest,
  buildReportRunRequest,
  buildRequestApprovalRequest,
  normalizeResponseToDataObject,
  type BuiltRelayDeckRequest,
  type RelayDeckAuthMode,
  type RelayDeckCredentials,
} from "../../lib/relaydeck-client";
import type {
  IDataObject,
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
} from "../../types/n8n-compat";

function readAdditionalFields(
  ctx: IExecuteFunctions,
  itemIndex: number
): IDataObject {
  const raw = ctx.getNodeParameter("additionalFields", itemIndex, {});
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as IDataObject;
  }
  return {};
}

function asStringParam(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asBooleanParam(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asOptionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export class RelayDeck implements INodeType {
  description: INodeTypeDescription = {
    displayName: "RelayDeck",
    name: "relayDeck",
    icon: "file:relaydeck.svg",
    group: ["transform"],
    version: 1,
    subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
    description:
      "Pre-flight credit gating, atomic holds, signed run ingestion, HITL approvals, client config, and runtime Vault secrets for RelayDeck.",
    defaults: {
      name: "RelayDeck",
    },
    inputs: ["main"],
    outputs: ["main"],
    credentials: [
      {
        name: "relayDeckApi",
        required: true,
      },
    ],
    properties: [
      // -----------------------------------------------------------------------
      // Resource selector
      // -----------------------------------------------------------------------
      {
        displayName: "Resource",
        name: "resource",
        type: "options",
        noDataExpression: true,
        options: [
          {
            name: "Credit Gate",
            value: "gate",
            description:
              "Check client balance, reserve credit holds, and bundle runtime Vault/Config",
          },
          {
            name: "Workflow Run",
            value: "run",
            description:
              "Report execution telemetry to settle credits or request client HITL approval",
          },
          {
            name: "Client Runtime",
            value: "runtime",
            description:
              "Fetch guardrailed client config variables, knowledge items, or decrypted Vault secrets",
          },
        ],
        default: "gate",
      },

      // -----------------------------------------------------------------------
      // Operation selectors (grouped per resource)
      // -----------------------------------------------------------------------
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        noDataExpression: true,
        displayOptions: {
          show: {
            resource: ["gate"],
          },
        },
        options: [
          {
            name: "Pre-Flight Gate",
            value: "preFlightGate",
            action: "Check credit gate and reserve hold",
            description:
              "Verify client eligibility, optionally place an atomic credit hold, and bundle Vault secrets + Client Config in one round-trip",
          },
          {
            name: "Release Hold",
            value: "releaseHold",
            action: "Release an active credit hold",
            description:
              "Refund an active pre-flight credit reservation when a workflow aborts before reporting a run",
          },
        ],
        default: "preFlightGate",
      },
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        noDataExpression: true,
        displayOptions: {
          show: {
            resource: ["run"],
          },
        },
        options: [
          {
            name: "Report Run",
            value: "reportRun",
            action: "Report a workflow run and settle credits",
            description:
              "Send a signed run telemetry webhook to /api/ingest/{workflowKey}, settling any matching credit hold automatically",
          },
          {
            name: "Request Approval (HITL)",
            value: "requestApproval",
            action: "Request client approval before continuing",
            description:
              "Submit a Human-in-the-Loop draft for client review in the white-label portal with optional webhook resume callback",
          },
        ],
        default: "reportRun",
      },
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        noDataExpression: true,
        displayOptions: {
          show: {
            resource: ["runtime"],
          },
        },
        options: [
          {
            name: "Read Client Config",
            value: "readClientConfig",
            action: "Read client variables and knowledge base",
            description:
              "Fetch typed client operational variables and Markdown knowledge snippets from /api/v1/config/{clientSlug}",
          },
          {
            name: "Fetch Vault Secret",
            value: "fetchVaultSecret",
            action: "Fetch decrypted client Vault credential",
            description:
              "Retrieve a client's decrypted AES-256-GCM integration credential at runtime from /api/v1/vault/{clientSlug}/{providerKey}",
          },
        ],
        default: "readClientConfig",
      },

      // -----------------------------------------------------------------------
      // Shared Workflow Key (gate & run resources)
      // -----------------------------------------------------------------------
      {
        displayName: "Workflow Key",
        name: "workflowKey",
        type: "string",
        required: true,
        default: "",
        placeholder: "wf_lead_qualifier_01",
        description:
          "The RelayDeck workflow key from Agency Console -> Automations.",
        displayOptions: {
          show: {
            resource: ["gate", "run"],
          },
        },
      },

      // -----------------------------------------------------------------------
      // Operation: preFlightGate
      // -----------------------------------------------------------------------
      {
        displayName: "Reserve Credit Hold",
        name: "reserve",
        type: "boolean",
        default: true,
        description:
          "Whether to atomically reserve estimated credits until Report Run settles or Release Hold refunds the hold.",
        displayOptions: {
          show: {
            resource: ["gate"],
            operation: ["preFlightGate"],
          },
        },
      },
      {
        displayName: "Reservation Key",
        name: "reservationKey",
        type: "string",
        default: "",
        placeholder: "={{ $execution.id }}",
        description:
          "Idempotency key tying this credit hold to the subsequent Report Run call (matching externalRunId auto-settles the hold).",
        displayOptions: {
          show: {
            resource: ["gate"],
            operation: ["preFlightGate"],
          },
        },
      },
      {
        displayName: "Include Vault Keys",
        name: "includeVaultKeys",
        type: "string",
        default: "",
        placeholder: "hubspot, openai",
        description:
          "Comma-separated provider keys to decrypt and bundle when allowed === true (requires Agency API Key with vault:read).",
        displayOptions: {
          show: {
            resource: ["gate"],
            operation: ["preFlightGate"],
          },
        },
      },
      {
        displayName: "Include Client Config & Knowledge",
        name: "includeConfig",
        type: "boolean",
        default: false,
        description:
          "Whether to bundle client variables and knowledge snippets when allowed === true (requires Agency API Key with config:read).",
        displayOptions: {
          show: {
            resource: ["gate"],
            operation: ["preFlightGate"],
          },
        },
      },
      {
        displayName: "Additional Fields",
        name: "additionalFields",
        type: "collection",
        placeholder: "Add Field",
        default: {},
        displayOptions: {
          show: {
            resource: ["gate"],
            operation: ["preFlightGate"],
          },
        },
        options: [
          {
            displayName: "Estimated Credits",
            name: "estimatedCredits",
            type: "number",
            typeOptions: {
              minValue: 0,
            },
            default: 1,
            description:
              "Override the workflow's default creditsPerRun for this check/hold.",
          },
          {
            displayName: "Hold TTL (Seconds)",
            name: "ttlSeconds",
            type: "number",
            typeOptions: {
              minValue: 30,
              maxValue: 3600,
            },
            default: 300,
            description:
              "Automatic expiration window (30–3600 seconds) after which an unsettled hold refunds automatically.",
          },
          {
            displayName: "Fail With HTTP Status on Denial",
            name: "failWithHttpStatus",
            type: "boolean",
            default: false,
            description:
              "Return HTTP 402/403/410 instead of HTTP 200 { allowed: false } when denied.",
          },
          {
            displayName: "Authentication Mode",
            name: "authMode",
            type: "options",
            default: "auto",
            options: [
              {
                name: "Auto (Prefer Agency API Key)",
                value: "auto",
              },
              {
                name: "Agency API Key (rd_live_)",
                value: "apiKey",
              },
              {
                name: "Workflow Webhook Secret (whsec_)",
                value: "workflowSecret",
              },
            ],
            description:
              "Choose which credential field to authenticate with. Vault/Config bundling always requires Agency API Key.",
          },
        ],
      },

      // -----------------------------------------------------------------------
      // Operation: releaseHold
      // -----------------------------------------------------------------------
      {
        displayName: "Reservation Key",
        name: "reservationKey",
        type: "string",
        default: "",
        placeholder: "={{ $execution.id }}",
        description:
          "Reservation key passed during Pre-Flight Gate (provide Reservation Key or Reservation ID).",
        displayOptions: {
          show: {
            resource: ["gate"],
            operation: ["releaseHold"],
          },
        },
      },
      {
        displayName: "Reservation ID",
        name: "reservationId",
        type: "string",
        default: "",
        placeholder: "res_...",
        description:
          "RelayDeck reservation ID returned by Pre-Flight Gate (provide Reservation ID or Reservation Key).",
        displayOptions: {
          show: {
            resource: ["gate"],
            operation: ["releaseHold"],
          },
        },
      },
      {
        displayName: "Additional Fields",
        name: "additionalFields",
        type: "collection",
        placeholder: "Add Field",
        default: {},
        displayOptions: {
          show: {
            resource: ["gate"],
            operation: ["releaseHold"],
          },
        },
        options: [
          {
            displayName: "Authentication Mode",
            name: "authMode",
            type: "options",
            default: "auto",
            options: [
              {
                name: "Auto (Prefer Agency API Key)",
                value: "auto",
              },
              {
                name: "Agency API Key (rd_live_)",
                value: "apiKey",
              },
              {
                name: "Workflow Webhook Secret (whsec_)",
                value: "workflowSecret",
              },
            ],
          },
        ],
      },

      // -----------------------------------------------------------------------
      // Operation: reportRun
      // -----------------------------------------------------------------------
      {
        displayName: "External Run ID",
        name: "externalRunId",
        type: "string",
        default: "",
        placeholder: "={{ $execution.id }}",
        description:
          "Stable idempotency ID for this execution. Matching a Pre-Flight Gate reservationKey settles that hold automatically.",
        displayOptions: {
          show: {
            resource: ["run"],
            operation: ["reportRun"],
          },
        },
      },
      {
        displayName: "Status",
        name: "status",
        type: "options",
        default: "success",
        options: [
          { name: "Success", value: "success" },
          { name: "Failed", value: "failed" },
          { name: "Running", value: "running" },
        ],
        description: "Execution outcome reported to the client portal.",
        displayOptions: {
          show: {
            resource: ["run"],
            operation: ["reportRun"],
          },
        },
      },
      {
        displayName: "Summary",
        name: "summary",
        type: "string",
        default: "",
        placeholder: "Qualified inbound lead and booked consultation",
        description:
          "Human-readable summary displayed in the client portal runs feed.",
        displayOptions: {
          show: {
            resource: ["run"],
            operation: ["reportRun"],
          },
        },
      },
      {
        displayName: "Additional Fields",
        name: "additionalFields",
        type: "collection",
        placeholder: "Add Field",
        default: {},
        displayOptions: {
          show: {
            resource: ["run"],
            operation: ["reportRun"],
          },
        },
        options: [
          {
            displayName: "Outcome Count",
            name: "outcomeCount",
            type: "number",
            typeOptions: { minValue: 0 },
            default: 1,
          },
          {
            displayName: "Estimated Value (Cents)",
            name: "estimatedValueCents",
            type: "number",
            typeOptions: { minValue: 0 },
            default: 0,
          },
          {
            displayName: "Hours Saved",
            name: "hoursSaved",
            type: "number",
            typeOptions: { minValue: 0, numberStepSize: 0.25 },
            default: 0,
          },
          {
            displayName: "Duration (ms)",
            name: "durationMs",
            type: "number",
            typeOptions: { minValue: 0 },
            default: 0,
          },
          {
            displayName: "Provider Cost (Cents)",
            name: "providerCostCents",
            type: "number",
            typeOptions: { minValue: 0 },
            default: 0,
          },
          {
            displayName: "Billable Units",
            name: "billableUnits",
            type: "number",
            typeOptions: { minValue: 0 },
            default: 0,
            description:
              "Usage quantity for unit-metered workflows (sent as billableUnits and optionally mirrored onto Unit Field Name).",
          },
          {
            displayName: "Unit Field Name",
            name: "unitField",
            type: "string",
            default: "",
            placeholder: "units",
            description:
              "Optional custom workflow unitField name (e.g. units, emails_sent) to populate with Billable Units.",
          },
          {
            displayName: "Reservation Key",
            name: "reservationKey",
            type: "string",
            default: "",
            description:
              "Explicit Pre-Flight Gate reservationKey to settle if different from External Run ID.",
          },
          {
            displayName: "Reservation ID",
            name: "reservationId",
            type: "string",
            default: "",
            description:
              "Explicit Pre-Flight Gate reservationId to settle with this run.",
          },
          {
            displayName: "Rich Result JSON",
            name: "resultJson",
            type: "json",
            default: "",
            description:
              "Structured action result JSON ({ title, markdown, metrics, table, links }) rendered in the client portal.",
          },
          {
            displayName: "Transcript Text",
            name: "transcriptText",
            type: "string",
            typeOptions: { rows: 4 },
            default: "",
          },
          {
            displayName: "Recording URL",
            name: "recordingUrl",
            type: "string",
            default: "",
            placeholder: "https://recordings.example.com/call.wav",
          },
          {
            displayName: "Sentiment",
            name: "sentiment",
            type: "options",
            default: "",
            options: [
              { name: "None", value: "" },
              { name: "Positive", value: "positive" },
              { name: "Neutral", value: "neutral" },
              { name: "Negative", value: "negative" },
            ],
          },
          {
            displayName: "Disposition",
            name: "disposition",
            type: "string",
            default: "",
            placeholder: "Appointment Booked",
          },
          {
            displayName: "Metadata JSON",
            name: "metadataJson",
            type: "json",
            default: "",
            description:
              "Additional custom JSON object stored under payload metadata.",
          },
        ],
      },

      // -----------------------------------------------------------------------
      // Operation: requestApproval (HITL)
      // -----------------------------------------------------------------------
      {
        displayName: "External Run ID",
        name: "externalRunId",
        type: "string",
        default: "",
        placeholder: "={{ $execution.id }}",
        description:
          "Execution ID so your resumed workflow can report final completion on the same run without double-charging.",
        displayOptions: {
          show: {
            resource: ["run"],
            operation: ["requestApproval"],
          },
        },
      },
      {
        displayName: "Approval Title",
        name: "approvalTitle",
        type: "string",
        required: true,
        default: "",
        placeholder: "Review AI reply before publishing",
        description: "Title displayed in the client's Approval Queue.",
        displayOptions: {
          show: {
            resource: ["run"],
            operation: ["requestApproval"],
          },
        },
      },
      {
        displayName: "Approval Summary",
        name: "approvalSummary",
        type: "string",
        typeOptions: { rows: 3 },
        default: "",
        placeholder:
          "Confirm or edit the drafted response before the automation sends it.",
        description:
          "Context shown to the client reviewer alongside the editable draft fields.",
        displayOptions: {
          show: {
            resource: ["run"],
            operation: ["requestApproval"],
          },
        },
      },
      {
        displayName: "Draft Fields (JSON Array)",
        name: "draftFieldsJson",
        type: "json",
        default: "[]",
        description:
          'JSON array of reviewable fields: [{ "name": "reply", "label": "Draft Reply", "type": "textarea", "value": "...", "editable": true }]',
        displayOptions: {
          show: {
            resource: ["run"],
            operation: ["requestApproval"],
          },
        },
      },
      {
        displayName: "Resume Callback URL",
        name: "callbackUrl",
        type: "string",
        default: "",
        placeholder: "={{ $execution.resumeUrl }}",
        description:
          "Webhook URL RelayDeck POSTs to (signed with X-Relay-Signature) when the client approves or rejects.",
        displayOptions: {
          show: {
            resource: ["run"],
            operation: ["requestApproval"],
          },
        },
      },
      {
        displayName: "Additional Fields",
        name: "additionalFields",
        type: "collection",
        placeholder: "Add Field",
        default: {},
        displayOptions: {
          show: {
            resource: ["run"],
            operation: ["requestApproval"],
          },
        },
        options: [
          {
            displayName: "Run Summary",
            name: "runSummary",
            type: "string",
            default: "",
            description:
              "Optional top-level run summary (defaults to Approval Summary).",
          },
          {
            displayName: "Expires In (Minutes)",
            name: "expiresInMinutes",
            type: "number",
            typeOptions: {
              minValue: 1,
              maxValue: 129600,
            },
            default: 2880,
            description:
              "Minutes until the approval request expires automatically if undecided (converted to expiresInHours for RelayDeck).",
          },
        ],
      },

      // -----------------------------------------------------------------------
      // Shared Client Slug (runtime resource)
      // -----------------------------------------------------------------------
      {
        displayName: "Client Slug",
        name: "clientSlug",
        type: "string",
        required: true,
        default: "",
        placeholder: "brightsmile-dental",
        description: "URL-safe client slug from RelayDeck Agency Console.",
        displayOptions: {
          show: {
            resource: ["runtime"],
          },
        },
      },

      // -----------------------------------------------------------------------
      // Operation: readClientConfig
      // -----------------------------------------------------------------------
      {
        displayName: "Category",
        name: "category",
        type: "options",
        default: "",
        options: [
          { name: "All (Variables & Knowledge)", value: "" },
          { name: "Variables Only", value: "variable" },
          { name: "Knowledge Base Only", value: "knowledge" },
        ],
        description: "Optionally filter config entries by category.",
        displayOptions: {
          show: {
            resource: ["runtime"],
            operation: ["readClientConfig"],
          },
        },
      },
      {
        displayName: "Workflow Key Filter",
        name: "configWorkflowKey",
        type: "string",
        default: "",
        placeholder: "wf_lead_qualifier_01",
        description:
          "Optional workflow key to include workflow-scoped config items alongside global client items.",
        displayOptions: {
          show: {
            resource: ["runtime"],
            operation: ["readClientConfig"],
          },
        },
      },

      // -----------------------------------------------------------------------
      // Operation: fetchVaultSecret
      // -----------------------------------------------------------------------
      {
        displayName: "Provider Key",
        name: "providerKey",
        type: "string",
        required: true,
        default: "",
        placeholder: "hubspot",
        description:
          "Integration provider key configured in the client's RelayDeck Vault (e.g. hubspot, openai, slack).",
        displayOptions: {
          show: {
            resource: ["runtime"],
            operation: ["fetchVaultSecret"],
          },
        },
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const returnData: INodeExecutionData[] = [];

    for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
      let resource = "";
      let operation = "";

      try {
        resource = asStringParam(this.getNodeParameter("resource", itemIndex));
        operation = asStringParam(
          this.getNodeParameter("operation", itemIndex)
        );

        const rawCreds = await this.getCredentials<IDataObject>(
          "relayDeckApi",
          itemIndex
        );
        const credentials: RelayDeckCredentials = {
          baseUrl: asStringParam(rawCreds.baseUrl),
          apiKey: asStringParam(rawCreds.apiKey),
          workflowSecret: asStringParam(rawCreds.workflowSecret),
          useHmacSignature:
            typeof rawCreds.useHmacSignature === "boolean"
              ? rawCreds.useHmacSignature
              : true,
        };

        let built: BuiltRelayDeckRequest;

        if (resource === "gate" && operation === "preFlightGate") {
          const additional = readAdditionalFields(this, itemIndex);
          const rawVaultKeys = this.getNodeParameter(
            "includeVaultKeys",
            itemIndex,
            ""
          );
          const includeVaultKeys = Array.isArray(rawVaultKeys)
            ? rawVaultKeys.map((entry) => String(entry))
            : asStringParam(rawVaultKeys);

          built = buildPreFlightGateRequest(credentials, {
            workflowKey: asStringParam(
              this.getNodeParameter("workflowKey", itemIndex)
            ),
            reserve: asBooleanParam(
              this.getNodeParameter("reserve", itemIndex, true),
              true
            ),
            reservationKey: asStringParam(
              this.getNodeParameter("reservationKey", itemIndex, "")
            ),
            includeVaultKeys,
            includeConfig: asBooleanParam(
              this.getNodeParameter("includeConfig", itemIndex, false),
              false
            ),
            estimatedCredits: asOptionalNumber(additional.estimatedCredits),
            ttlSeconds: asOptionalNumber(additional.ttlSeconds),
            failWithHttpStatus:
              typeof additional.failWithHttpStatus === "boolean"
                ? additional.failWithHttpStatus
                : undefined,
            authMode: asStringParam(
              additional.authMode,
              "auto"
            ) as RelayDeckAuthMode,
          });
        } else if (resource === "gate" && operation === "releaseHold") {
          const additional = readAdditionalFields(this, itemIndex);
          built = buildReleaseHoldRequest(credentials, {
            workflowKey: asStringParam(
              this.getNodeParameter("workflowKey", itemIndex)
            ),
            reservationKey: asStringParam(
              this.getNodeParameter("reservationKey", itemIndex, "")
            ),
            reservationId: asStringParam(
              this.getNodeParameter("reservationId", itemIndex, "")
            ),
            authMode: asStringParam(
              additional.authMode,
              "auto"
            ) as RelayDeckAuthMode,
          });
        } else if (resource === "run" && operation === "reportRun") {
          const additional = readAdditionalFields(this, itemIndex);
          built = buildReportRunRequest(credentials, {
            workflowKey: asStringParam(
              this.getNodeParameter("workflowKey", itemIndex)
            ),
            externalRunId: asStringParam(
              this.getNodeParameter("externalRunId", itemIndex, "")
            ),
            status: asStringParam(
              this.getNodeParameter("status", itemIndex, "success"),
              "success"
            ) as "success" | "failed" | "running",
            summary: asStringParam(
              this.getNodeParameter("summary", itemIndex, "")
            ),
            outcomeCount: asOptionalNumber(additional.outcomeCount),
            estimatedValueCents: asOptionalNumber(
              additional.estimatedValueCents
            ),
            hoursSaved: asOptionalNumber(additional.hoursSaved),
            durationMs: asOptionalNumber(additional.durationMs),
            providerCostCents: asOptionalNumber(additional.providerCostCents),
            billableUnits: asOptionalNumber(additional.billableUnits),
            unitField: asStringParam(additional.unitField),
            reservationKey: asStringParam(additional.reservationKey),
            reservationId: asStringParam(additional.reservationId),
            result: additional.resultJson ?? additional.result,
            transcriptText: asStringParam(additional.transcriptText),
            recordingUrl: asStringParam(additional.recordingUrl),
            sentiment: asStringParam(additional.sentiment) as
              | ""
              | "positive"
              | "neutral"
              | "negative",
            disposition: asStringParam(additional.disposition),
            metadataJson: additional.metadataJson,
          });
        } else if (resource === "run" && operation === "requestApproval") {
          const additional = readAdditionalFields(this, itemIndex);
          built = buildRequestApprovalRequest(credentials, {
            workflowKey: asStringParam(
              this.getNodeParameter("workflowKey", itemIndex)
            ),
            externalRunId: asStringParam(
              this.getNodeParameter("externalRunId", itemIndex, "")
            ),
            title: asStringParam(
              this.getNodeParameter("approvalTitle", itemIndex)
            ),
            summary: asStringParam(
              this.getNodeParameter("approvalSummary", itemIndex, "")
            ),
            draftFields: this.getNodeParameter(
              "draftFieldsJson",
              itemIndex,
              "[]"
            ),
            callbackUrl: asStringParam(
              this.getNodeParameter("callbackUrl", itemIndex, "")
            ),
            runSummary: asStringParam(additional.runSummary),
            expiresInMinutes: asOptionalNumber(additional.expiresInMinutes),
          });
        } else if (resource === "runtime" && operation === "readClientConfig") {
          built = buildReadClientConfigRequest(credentials, {
            clientSlug: asStringParam(
              this.getNodeParameter("clientSlug", itemIndex)
            ),
            category: asStringParam(
              this.getNodeParameter("category", itemIndex, "")
            ) as "" | "variable" | "knowledge",
            workflowKey: asStringParam(
              this.getNodeParameter("configWorkflowKey", itemIndex, "")
            ),
          });
        } else if (resource === "runtime" && operation === "fetchVaultSecret") {
          built = buildFetchVaultSecretRequest(credentials, {
            clientSlug: asStringParam(
              this.getNodeParameter("clientSlug", itemIndex)
            ),
            providerKey: asStringParam(
              this.getNodeParameter("providerKey", itemIndex)
            ),
          });
        } else {
          throw new Error(
            `Unsupported RelayDeck operation "${operation}" for resource "${resource}".`
          );
        }

        const response = await this.helpers.httpRequest(built.requestOptions);
        returnData.push({
          json: normalizeResponseToDataObject(response),
          pairedItem: { item: itemIndex },
        });
      } catch (error) {
        if (this.continueOnFail()) {
          returnData.push({
            json: {
              error: formatErrorMessage(error),
              resource,
              operation,
            },
            pairedItem: { item: itemIndex },
          });
          continue;
        }
        throw error;
      }
    }

    return [returnData];
  }
}
