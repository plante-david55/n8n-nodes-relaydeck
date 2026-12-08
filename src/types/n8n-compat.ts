/**
 * Structural TypeScript interfaces compatible with `n8n-workflow` (>= 1.0.0).
 *
 * Kept self-contained so `n8n-nodes-relaydeck` compiles cleanly both as a
 * standalone community node package and inside the RelayDeck monorepo without
 * adding external runtime or build-time dependencies.
 */

export type IDataObject = {
  [key: string]: unknown;
};

export type NodePropertyTypes =
  | "boolean"
  | "collection"
  | "fixedCollection"
  | "json"
  | "multiOptions"
  | "notice"
  | "number"
  | "options"
  | "string";

export type NodeConnectionType = "main";

export type IHttpRequestMethod =
  | "DELETE"
  | "GET"
  | "HEAD"
  | "PATCH"
  | "POST"
  | "PUT";

export interface IDisplayOptions {
  show?: Record<string, Array<string | number | boolean>>;
  hide?: Record<string, Array<string | number | boolean>>;
}

export interface INodePropertyTypeOptions {
  password?: boolean;
  rows?: number;
  minValue?: number;
  maxValue?: number;
  numberStepSize?: number;
  multipleValues?: boolean;
  alwaysOpenEditWindow?: boolean;
}

export interface INodePropertyOptions {
  name: string;
  value: string | number | boolean;
  description?: string;
  action?: string;
}

export interface INodePropertyCollection {
  name: string;
  displayName: string;
  values: INodeProperties[];
}

export interface INodeProperties {
  displayName: string;
  name: string;
  type: NodePropertyTypes;
  default: unknown;
  required?: boolean;
  description?: string;
  placeholder?: string;
  hint?: string;
  noDataExpression?: boolean;
  displayOptions?: IDisplayOptions;
  typeOptions?: INodePropertyTypeOptions;
  options?: Array<
    INodePropertyOptions | INodeProperties | INodePropertyCollection
  >;
}

export interface IAuthenticateGeneric {
  type: "generic";
  properties: {
    headers?: Record<string, string>;
    qs?: Record<string, string>;
    body?: Record<string, unknown>;
  };
}

export interface ICredentialTestRequest {
  request: {
    baseURL?: string;
    url: string;
    method?: IHttpRequestMethod;
    headers?: Record<string, string>;
    qs?: Record<string, string | number | boolean>;
  };
  rules?: Array<{
    type: string;
    properties: Record<string, unknown>;
  }>;
}

export interface ICredentialType {
  name: string;
  displayName: string;
  documentationUrl?: string;
  properties: INodeProperties[];
  authenticate?: IAuthenticateGeneric;
  test?: ICredentialTestRequest;
}

export type ICredentialDataDecryptedObject = Record<
  string,
  string | number | boolean | undefined
>;

export interface IHttpRequestOptions {
  url: string;
  method?: IHttpRequestMethod;
  headers?: Record<string, string>;
  qs?: Record<string, string | number | boolean>;
  body?: unknown;
  json?: boolean;
  returnFullResponse?: boolean;
  ignoreHttpStatusErrors?: boolean;
}

export interface IPairedItemData {
  item: number;
  input?: number;
}

export interface INodeExecutionData {
  json: IDataObject;
  pairedItem?: IPairedItemData | IPairedItemData[] | number;
}

export interface INodeCredentialDescription {
  name: string;
  required?: boolean;
}

export interface INodeTypeDescription {
  displayName: string;
  name: string;
  icon?: string;
  group: string[];
  version: number | number[];
  subtitle?: string;
  description: string;
  defaults: {
    name: string;
  };
  inputs: NodeConnectionType[];
  outputs: NodeConnectionType[];
  credentials?: INodeCredentialDescription[];
  properties: INodeProperties[];
}

export interface IExecuteFunctions {
  getInputData(inputIndex?: number): INodeExecutionData[];
  getNodeParameter(
    parameterName: string,
    itemIndex: number,
    fallbackValue?: unknown
  ): unknown;
  getCredentials<T extends IDataObject = ICredentialDataDecryptedObject>(
    type: string,
    itemIndex?: number
  ): Promise<T>;
  continueOnFail(): boolean;
  getNode?(): {
    name: string;
    type: string;
  };
  helpers: {
    httpRequest(options: IHttpRequestOptions): Promise<unknown>;
  };
}

export interface INodeType {
  description: INodeTypeDescription;
  execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]>;
}
