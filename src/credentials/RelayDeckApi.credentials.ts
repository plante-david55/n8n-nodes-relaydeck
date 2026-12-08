import type {
  IAuthenticateGeneric,
  ICredentialTestRequest,
  ICredentialType,
  INodeProperties,
} from "../types/n8n-compat";

export class RelayDeckApi implements ICredentialType {
  name = "relayDeckApi";
  displayName = "RelayDeck API";
  documentationUrl = "https://relaydeck.calyro.io/integrations/n8n";

  properties: INodeProperties[] = [
    {
      displayName: "RelayDeck Base URL",
      name: "baseUrl",
      type: "string",
      default: "https://relaydeck.calyro.io",
      required: true,
      placeholder: "https://relaydeck.calyro.io",
      description:
        "Root URL of your RelayDeck instance (trailing slashes are removed automatically).",
    },
    {
      displayName: "Agency API Key",
      name: "apiKey",
      type: "string",
      typeOptions: {
        password: true,
      },
      default: "",
      placeholder: "rd_live_...",
      description:
        "Scoped Agency API key (rd_live_...) required for Read Client Config, Fetch Vault Secret, and Pre-Flight Gate bundling (Vault + Config). Optional if only calling workflow-secret operations.",
    },
    {
      displayName: "Workflow Webhook Secret",
      name: "workflowSecret",
      type: "string",
      typeOptions: {
        password: true,
      },
      default: "",
      placeholder: "whsec_...",
      description:
        "Workflow signing secret (whsec_...) used for Report Run, Request Approval, and workflow-secret-only Pre-Flight Gate / Release Hold calls. Optional if only calling Agency API key operations.",
    },
    {
      displayName: "Sign Requests with HMAC-SHA256",
      name: "useHmacSignature",
      type: "boolean",
      default: true,
      description:
        "When authenticating with Workflow Webhook Secret, send an X-Relay-Signature: sha256=<hmac> header computed over the exact raw JSON body instead of an Authorization Bearer token.",
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: "generic",
    properties: {
      headers: {
        Authorization:
          '={{$credentials.apiKey ? "Bearer " + $credentials.apiKey : ""}}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "")}}',
      url: "/api/v1/clients",
      method: "GET",
      qs: {
        limit: 1,
      },
    },
  };
}
