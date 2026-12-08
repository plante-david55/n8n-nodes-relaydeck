import { createHmac } from "node:crypto";
import type { IDataObject, IHttpRequestOptions } from "../types/n8n-compat";

export type RelayDeckOperation =
  | "preFlightGate"
  | "releaseHold"
  | "reportRun"
  | "requestApproval"
  | "readClientConfig"
  | "fetchVaultSecret";

export type RelayDeckAuthMode = "auto" | "apiKey" | "workflowSecret";

export interface RelayDeckCredentials {
  baseUrl: string;
  apiKey?: string;
  workflowSecret?: string;
  useHmacSignature?: boolean;
}

export interface PreFlightGateInput {
  workflowKey: string;
  estimatedCredits?: number;
  reserve?: boolean;
  reservationKey?: string;
  ttlSeconds?: number;
  includeVaultKeys?: string | string[];
  includeConfig?: boolean;
  failWithHttpStatus?: boolean;
  authMode?: RelayDeckAuthMode;
}

export interface ReleaseHoldInput {
  workflowKey: string;
  reservationId?: string;
  reservationKey?: string;
  authMode?: RelayDeckAuthMode;
}

export interface ReportRunInput {
  workflowKey: string;
  externalRunId?: string;
  status?: "success" | "failed" | "running";
  summary?: string;
  outcomeCount?: number;
  estimatedValueCents?: number;
  hoursSaved?: number;
  durationMs?: number;
  providerCostCents?: number;
  billableUnits?: number;
  unitField?: string;
  reservationKey?: string;
  reservationId?: string;
  result?: unknown;
  transcriptText?: string;
  recordingUrl?: string;
  sentiment?: "" | "positive" | "neutral" | "negative";
  disposition?: string;
  metadataJson?: unknown;
}

export interface ApprovalDraftFieldInput {
  name: string;
  label?: string;
  type?: "text" | "textarea" | "email" | "number" | "select";
  value?: string | number | boolean;
  editable?: boolean;
  options?: string[];
  placeholder?: string;
}

export interface RequestApprovalInput {
  workflowKey: string;
  externalRunId?: string;
  runSummary?: string;
  title: string;
  summary?: string;
  draftFields?: unknown;
  callbackUrl?: string;
  expiresInMinutes?: number;
}

export interface ReadClientConfigInput {
  clientSlug: string;
  category?: "" | "variable" | "knowledge";
  workflowKey?: string;
}

export interface FetchVaultSecretInput {
  clientSlug: string;
  providerKey: string;
}

export interface BuiltRelayDeckRequest {
  operation: RelayDeckOperation;
  requestOptions: IHttpRequestOptions;
  payload?: IDataObject;
  rawBody?: string;
}

const FORBIDDEN_PROPERTY_NAMES = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const MAX_APPROVAL_EXPIRES_IN_MINUTES = 24 * 90 * 60; // 90 days (matches RelayDeck server max)

/**
 * Validates and normalizes a RelayDeck Base URL.
 * Only `http:` and `https:` URLs without embedded credentials or query strings are accepted.
 */
export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!trimmed) {
    throw new Error("RelayDeck Base URL is required.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      `Invalid RelayDeck Base URL "${trimmed}". Provide a valid http:// or https:// URL.`
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Unsupported RelayDeck Base URL protocol "${parsed.protocol}". Only http:// and https:// are allowed.`
    );
  }

  if (parsed.username || parsed.password) {
    throw new Error(
      "RelayDeck Base URL must not contain embedded username or password credentials."
    );
  }

  if (parsed.search || parsed.hash) {
    throw new Error(
      "RelayDeck Base URL must not include query parameters or hash fragments."
    );
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}

/**
 * Computes the RelayDeck webhook HMAC-SHA256 signature header value
 * (`sha256=<lowercase hex digest>`) matching `src/lib/ingestion.ts` verbatim.
 */
export function computeRelayDeckSignature(
  rawBody: string,
  secret: string
): string {
  const trimmedSecret = typeof secret === "string" ? secret.trim() : "";
  if (!trimmedSecret) {
    throw new Error(
      "Workflow Webhook Secret is required to compute X-Relay-Signature."
    );
  }
  const digest = createHmac("sha256", trimmedSecret)
    .update(rawBody, "utf8")
    .digest("hex");
  return `sha256=${digest}`;
}

function requirePathSegment(value: string | undefined, label: string): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) {
    throw new Error(`${label} is required.`);
  }
  return encodeURIComponent(trimmed);
}

function asTrimmedOptional(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asOptionalFiniteNumber(
  value: unknown,
  fieldName: string
): number | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    throw new Error(`${fieldName} must be a valid finite number.`);
  }
  return numeric;
}

export function parseVaultKeys(
  input: string | string[] | undefined
): string[] {
  if (input === undefined || input === null) {
    return [];
  }
  const rawList = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[\n,]+/)
      : [];

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(cleaned);
    }
  }
  return deduped;
}

export function parseOptionalJsonObject(
  raw: unknown,
  fieldName: string
): IDataObject | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error(`${fieldName} must be valid JSON.`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`${fieldName} must be a JSON object.`);
    }
    return parsed as IDataObject;
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as IDataObject;
  }
  throw new Error(`${fieldName} must be a JSON object.`);
}

export function parseOptionalDraftFields(
  raw: unknown
): ApprovalDraftFieldInput[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("Draft Fields JSON must be a valid JSON array.");
    }
  }
  if (!Array.isArray(parsed)) {
    throw new Error("Draft Fields must be an array of field definitions.");
  }
  const fields: ApprovalDraftFieldInput[] = [];
  for (let i = 0; i < parsed.length; i += 1) {
    const entry = parsed[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`draftFields[${i}] must be a JSON object.`);
    }
    const rec = entry as Record<string, unknown>;
    if (typeof rec.name !== "string" || !rec.name.trim()) {
      throw new Error(`draftFields[${i}].name must be a non-empty string.`);
    }
    fields.push(rec as unknown as ApprovalDraftFieldInput);
  }
  return fields;
}

function buildWorkflowSecretPostRequest(params: {
  operation: RelayDeckOperation;
  url: string;
  payload: IDataObject;
  workflowSecret: string;
  useHmacSignature: boolean;
}): BuiltRelayDeckRequest {
  const rawBody = JSON.stringify(params.payload);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (params.useHmacSignature) {
    headers.Accept = "application/json";
    headers["X-Relay-Signature"] = computeRelayDeckSignature(
      rawBody,
      params.workflowSecret
    );
    return {
      operation: params.operation,
      payload: params.payload,
      rawBody,
      requestOptions: {
        method: "POST",
        url: params.url,
        headers,
        body: rawBody,
        // Keep json: false when sending a pre-serialized raw JSON string so n8n
        // HTTP runtimes never double-stringify the signed payload; responses are
        // parsed safely by normalizeResponseToDataObject().
        json: false,
      },
    };
  }

  headers.Authorization = `Bearer ${params.workflowSecret}`;
  return {
    operation: params.operation,
    payload: params.payload,
    rawBody,
    requestOptions: {
      method: "POST",
      url: params.url,
      headers,
      body: params.payload,
      json: true,
    },
  };
}

function buildApiKeyPostRequest(params: {
  operation: RelayDeckOperation;
  url: string;
  payload: IDataObject;
  apiKey: string;
}): BuiltRelayDeckRequest {
  const rawBody = JSON.stringify(params.payload);
  return {
    operation: params.operation,
    payload: params.payload,
    rawBody,
    requestOptions: {
      method: "POST",
      url: params.url,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: params.payload,
      json: true,
    },
  };
}

function requireApiKey(credentials: RelayDeckCredentials, context: string): string {
  const apiKey = asTrimmedOptional(credentials.apiKey);
  if (!apiKey) {
    throw new Error(
      `Agency API Key (rd_live_...) is required for ${context}. Configure it in your RelayDeck API credentials.`
    );
  }
  return apiKey;
}

function requireWorkflowSecret(
  credentials: RelayDeckCredentials,
  context: string
): string {
  const workflowSecret = asTrimmedOptional(credentials.workflowSecret);
  if (!workflowSecret) {
    throw new Error(
      `Workflow Webhook Secret (whsec_...) is required for ${context}. Configure it in your RelayDeck API credentials.`
    );
  }
  return workflowSecret;
}

export function buildPreFlightGateRequest(
  credentials: RelayDeckCredentials,
  input: PreFlightGateInput
): BuiltRelayDeckRequest {
  const baseUrl = normalizeBaseUrl(credentials.baseUrl);
  const workflowKey = requirePathSegment(input.workflowKey, "Workflow Key");
  const vaultKeys = parseVaultKeys(input.includeVaultKeys);
  const wantsBundle = vaultKeys.length > 0 || input.includeConfig === true;

  const payload: IDataObject = {};

  const estimatedCredits = asOptionalFiniteNumber(
    input.estimatedCredits,
    "Estimated Credits"
  );
  if (estimatedCredits !== undefined) {
    if (!Number.isInteger(estimatedCredits) || estimatedCredits < 0) {
      throw new Error("Estimated Credits must be a non-negative integer.");
    }
    payload.estimatedCredits = estimatedCredits;
  }

  if (input.reserve !== undefined) {
    payload.reserve = Boolean(input.reserve);
  }

  const reservationKey = asTrimmedOptional(input.reservationKey);
  if (reservationKey) {
    payload.reservationKey = reservationKey;
  }

  const ttlSeconds = asOptionalFiniteNumber(input.ttlSeconds, "TTL Seconds");
  if (ttlSeconds !== undefined) {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds < 30 || ttlSeconds > 3600) {
      throw new Error("TTL Seconds must be an integer between 30 and 3600.");
    }
    payload.ttlSeconds = ttlSeconds;
  }

  if (vaultKeys.length > 0) {
    payload.includeVaultKeys = vaultKeys;
  }

  if (input.includeConfig !== undefined) {
    payload.includeConfig = Boolean(input.includeConfig);
  }

  if (input.failWithHttpStatus !== undefined) {
    payload.failWithHttpStatus = Boolean(input.failWithHttpStatus);
  }

  const url = `${baseUrl}/api/v1/gate/${workflowKey}`;
  const authMode: RelayDeckAuthMode = input.authMode ?? "auto";
  const apiKey = asTrimmedOptional(credentials.apiKey);
  const workflowSecret = asTrimmedOptional(credentials.workflowSecret);
  const useHmac = credentials.useHmacSignature !== false;

  if (wantsBundle) {
    if (authMode === "workflowSecret") {
      throw new Error(
        "Bundling Vault secrets or Client Config in Pre-Flight Gate requires Agency API Key authentication."
      );
    }
    return buildApiKeyPostRequest({
      operation: "preFlightGate",
      url,
      payload,
      apiKey: requireApiKey(
        credentials,
        "Pre-Flight Gate with Vault or Config bundling"
      ),
    });
  }

  if (authMode === "apiKey") {
    return buildApiKeyPostRequest({
      operation: "preFlightGate",
      url,
      payload,
      apiKey: requireApiKey(credentials, "Pre-Flight Gate"),
    });
  }

  if (authMode === "workflowSecret") {
    return buildWorkflowSecretPostRequest({
      operation: "preFlightGate",
      url,
      payload,
      workflowSecret: requireWorkflowSecret(credentials, "Pre-Flight Gate"),
      useHmacSignature: useHmac,
    });
  }

  if (apiKey) {
    return buildApiKeyPostRequest({
      operation: "preFlightGate",
      url,
      payload,
      apiKey,
    });
  }

  if (workflowSecret) {
    return buildWorkflowSecretPostRequest({
      operation: "preFlightGate",
      url,
      payload,
      workflowSecret,
      useHmacSignature: useHmac,
    });
  }

  throw new Error(
    "Provide either an Agency API Key (rd_live_...) or a Workflow Webhook Secret (whsec_...) for Pre-Flight Gate."
  );
}

export function buildReleaseHoldRequest(
  credentials: RelayDeckCredentials,
  input: ReleaseHoldInput
): BuiltRelayDeckRequest {
  const baseUrl = normalizeBaseUrl(credentials.baseUrl);
  const workflowKey = requirePathSegment(input.workflowKey, "Workflow Key");
  const reservationId = asTrimmedOptional(input.reservationId);
  const reservationKey = asTrimmedOptional(input.reservationKey);

  if (!reservationId && !reservationKey) {
    throw new Error(
      "Release Hold requires either a Reservation ID or a Reservation Key."
    );
  }

  const payload: IDataObject = {};
  if (reservationId) payload.reservationId = reservationId;
  if (reservationKey) payload.reservationKey = reservationKey;

  const url = `${baseUrl}/api/v1/gate/${workflowKey}/release`;
  const authMode: RelayDeckAuthMode = input.authMode ?? "auto";
  const apiKey = asTrimmedOptional(credentials.apiKey);
  const workflowSecret = asTrimmedOptional(credentials.workflowSecret);
  const useHmac = credentials.useHmacSignature !== false;

  if (authMode === "apiKey") {
    return buildApiKeyPostRequest({
      operation: "releaseHold",
      url,
      payload,
      apiKey: requireApiKey(credentials, "Release Hold"),
    });
  }

  if (authMode === "workflowSecret") {
    return buildWorkflowSecretPostRequest({
      operation: "releaseHold",
      url,
      payload,
      workflowSecret: requireWorkflowSecret(credentials, "Release Hold"),
      useHmacSignature: useHmac,
    });
  }

  if (apiKey) {
    return buildApiKeyPostRequest({
      operation: "releaseHold",
      url,
      payload,
      apiKey,
    });
  }

  if (workflowSecret) {
    return buildWorkflowSecretPostRequest({
      operation: "releaseHold",
      url,
      payload,
      workflowSecret,
      useHmacSignature: useHmac,
    });
  }

  throw new Error(
    "Provide either an Agency API Key (rd_live_...) or a Workflow Webhook Secret (whsec_...) for Release Hold."
  );
}

export function buildReportRunRequest(
  credentials: RelayDeckCredentials,
  input: ReportRunInput
): BuiltRelayDeckRequest {
  const baseUrl = normalizeBaseUrl(credentials.baseUrl);
  const workflowKey = requirePathSegment(input.workflowKey, "Workflow Key");
  const workflowSecret = requireWorkflowSecret(credentials, "Report Run");
  const useHmac = credentials.useHmacSignature !== false;

  const status = input.status ?? "success";
  if (status !== "success" && status !== "failed" && status !== "running") {
    throw new Error(
      `Invalid run status "${String(status)}". Expected success, failed, or running.`
    );
  }

  const payload: IDataObject = {
    status,
  };

  const externalRunId = asTrimmedOptional(input.externalRunId);
  if (externalRunId) payload.externalRunId = externalRunId;

  const summary = asTrimmedOptional(input.summary);
  if (summary) payload.summary = summary;

  const outcomeCount = asOptionalFiniteNumber(
    input.outcomeCount,
    "Outcome Count"
  );
  if (outcomeCount !== undefined) payload.outcomeCount = outcomeCount;

  const estimatedValueCents = asOptionalFiniteNumber(
    input.estimatedValueCents,
    "Estimated Value (Cents)"
  );
  if (estimatedValueCents !== undefined) {
    payload.estimatedValueCents = estimatedValueCents;
  }

  const hoursSaved = asOptionalFiniteNumber(input.hoursSaved, "Hours Saved");
  if (hoursSaved !== undefined) payload.hoursSaved = hoursSaved;

  const durationMs = asOptionalFiniteNumber(input.durationMs, "Duration (ms)");
  if (durationMs !== undefined) payload.durationMs = durationMs;

  const providerCostCents = asOptionalFiniteNumber(
    input.providerCostCents,
    "Provider Cost (Cents)"
  );
  if (providerCostCents !== undefined) {
    payload.providerCostCents = providerCostCents;
  }

  const billableUnits = asOptionalFiniteNumber(
    input.billableUnits,
    "Billable Units"
  );
  if (billableUnits !== undefined) {
    payload.billableUnits = billableUnits;
    const unitField = asTrimmedOptional(input.unitField);
    if (unitField && unitField !== "billableUnits") {
      if (FORBIDDEN_PROPERTY_NAMES.has(unitField)) {
        throw new Error(`Invalid unit field name "${unitField}".`);
      }
      payload[unitField] = billableUnits;
    }
  }

  const reservationKey = asTrimmedOptional(input.reservationKey);
  if (reservationKey) payload.reservationKey = reservationKey;

  const reservationId = asTrimmedOptional(input.reservationId);
  if (reservationId) payload.reservationId = reservationId;

  const richResult = parseOptionalJsonObject(input.result, "Result JSON");
  if (richResult) payload.result = richResult;

  const transcriptText = asTrimmedOptional(input.transcriptText);
  if (transcriptText) payload.transcriptText = transcriptText;

  const recordingUrl = asTrimmedOptional(input.recordingUrl);
  if (recordingUrl) payload.recordingUrl = recordingUrl;

  const sentiment = asTrimmedOptional(input.sentiment);
  if (sentiment) {
    if (
      sentiment !== "positive" &&
      sentiment !== "neutral" &&
      sentiment !== "negative"
    ) {
      throw new Error(
        `Invalid sentiment "${sentiment}". Expected positive, neutral, or negative.`
      );
    }
    payload.sentiment = sentiment;
  }

  const disposition = asTrimmedOptional(input.disposition);
  if (disposition) payload.disposition = disposition;

  const metadata = parseOptionalJsonObject(
    input.metadataJson,
    "Metadata JSON"
  );
  if (metadata) payload.metadata = metadata;

  return buildWorkflowSecretPostRequest({
    operation: "reportRun",
    url: `${baseUrl}/api/ingest/${workflowKey}`,
    payload,
    workflowSecret,
    useHmacSignature: useHmac,
  });
}

export function buildRequestApprovalRequest(
  credentials: RelayDeckCredentials,
  input: RequestApprovalInput
): BuiltRelayDeckRequest {
  const baseUrl = normalizeBaseUrl(credentials.baseUrl);
  const workflowKey = requirePathSegment(input.workflowKey, "Workflow Key");
  const workflowSecret = requireWorkflowSecret(credentials, "Request Approval");
  const useHmac = credentials.useHmacSignature !== false;

  const title = asTrimmedOptional(input.title);
  if (!title) {
    throw new Error("Approval Title is required.");
  }

  const approvalSummary = asTrimmedOptional(input.summary);
  const draftFields = parseOptionalDraftFields(input.draftFields);
  const callbackUrl = asTrimmedOptional(input.callbackUrl);
  const expiresInMinutes = asOptionalFiniteNumber(
    input.expiresInMinutes,
    "Expires In Minutes"
  );

  const approval: IDataObject = {
    title,
  };

  if (approvalSummary) {
    approval.summary = approvalSummary;
  }

  if (draftFields && draftFields.length > 0) {
    approval.fields = draftFields;
  }

  if (callbackUrl) {
    approval.callbackUrl = callbackUrl;
  }

  if (expiresInMinutes !== undefined) {
    if (
      expiresInMinutes <= 0 ||
      expiresInMinutes > MAX_APPROVAL_EXPIRES_IN_MINUTES
    ) {
      throw new Error(
        `Expires In Minutes must be between 1 and ${MAX_APPROVAL_EXPIRES_IN_MINUTES}.`
      );
    }
    approval.expiresInHours = Number((expiresInMinutes / 60).toFixed(4));
  }

  const payload: IDataObject = {
    status: "awaiting_approval",
    approval,
  };

  const externalRunId = asTrimmedOptional(input.externalRunId);
  if (externalRunId) payload.externalRunId = externalRunId;

  const runSummary = asTrimmedOptional(input.runSummary) ?? approvalSummary;
  if (runSummary) payload.summary = runSummary;

  return buildWorkflowSecretPostRequest({
    operation: "requestApproval",
    url: `${baseUrl}/api/ingest/${workflowKey}`,
    payload,
    workflowSecret,
    useHmacSignature: useHmac,
  });
}

export function buildReadClientConfigRequest(
  credentials: RelayDeckCredentials,
  input: ReadClientConfigInput
): BuiltRelayDeckRequest {
  const baseUrl = normalizeBaseUrl(credentials.baseUrl);
  const clientSlug = requirePathSegment(input.clientSlug, "Client Slug");
  const apiKey = requireApiKey(credentials, "Read Client Config");

  const qs: Record<string, string> = {};
  const category = asTrimmedOptional(input.category);
  if (category) {
    if (category !== "variable" && category !== "knowledge") {
      throw new Error(
        `Invalid config category "${category}". Expected variable or knowledge.`
      );
    }
    qs.category = category;
  }

  const workflowKey = asTrimmedOptional(input.workflowKey);
  if (workflowKey) {
    qs.workflowKey = workflowKey;
  }

  const requestOptions: IHttpRequestOptions = {
    method: "GET",
    url: `${baseUrl}/api/v1/config/${clientSlug}`,
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    json: true,
    ...(Object.keys(qs).length > 0 ? { qs } : {}),
  };

  return {
    operation: "readClientConfig",
    requestOptions,
  };
}

export function buildFetchVaultSecretRequest(
  credentials: RelayDeckCredentials,
  input: FetchVaultSecretInput
): BuiltRelayDeckRequest {
  const baseUrl = normalizeBaseUrl(credentials.baseUrl);
  const clientSlug = requirePathSegment(input.clientSlug, "Client Slug");
  const providerKey = requirePathSegment(input.providerKey, "Provider Key");
  const apiKey = requireApiKey(credentials, "Fetch Vault Secret");

  return {
    operation: "fetchVaultSecret",
    requestOptions: {
      method: "GET",
      url: `${baseUrl}/api/v1/vault/${clientSlug}/${providerKey}`,
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      json: true,
    },
  };
}

export function normalizeResponseToDataObject(response: unknown): IDataObject {
  if (typeof response === "string") {
    const trimmed = response.trim();
    if (!trimmed) {
      return { ok: true };
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as IDataObject;
      }
      return { data: parsed };
    } catch {
      return { raw: response };
    }
  }

  if (response && typeof response === "object" && !Array.isArray(response)) {
    return response as IDataObject;
  }

  return { data: response };
}
