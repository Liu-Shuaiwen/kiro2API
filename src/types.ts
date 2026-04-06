import type { Server } from "node:http";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface CloudflaredConfig {
  enabled: boolean;
  mode: "quick" | "named";
  token?: string;
  path?: string;
  autoStart: boolean;
  logLevel: string;
}

export interface AppConfig {
  host: string;
  port: number;
  apiKey: string;
  adminToken: string;
  logLevel: LogLevel;
  dataDir: string;
  explicitCredentialFile?: string;
  defaultCredentialFile: string;
  credentialBase64?: string;
  proxyUrl?: string;
  region: string;
  startUrl: string;
  callbackPortStart: number;
  callbackPortEnd: number;
  requestTimeoutMs: number;
  tokenRefreshTimeoutMs: number;
  retryBaseDelayMs: number;
  maxNetworkRetries: number;
  authServiceEndpoint: string;
  oidcEndpointTemplate: string;
  baseUrlTemplate: string;
  usageLimitsPathName: string;
  defaultModel: OpenAIModelId;
  cloudflared: CloudflaredConfig;
}

export interface JsonObject {
  [key: string]: JsonValue;
}

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonObject
  | JsonValue[];

export type OpenAIModelId =
  | "claude-haiku-4-5"
  | "claude-opus-4-6"
  | "claude-sonnet-4-6"
  | "claude-opus-4-5"
  | "claude-opus-4-5-20251101"
  | "claude-sonnet-4-5"
  | "claude-sonnet-4-5-20250929"
  | "claude-sonnet-4-20250514"
  | "claude-3-7-sonnet-20250219"
  | "deepseek-v3-2"
  | "minimax-m2-5"
  | "minimax-m2-1"
  | "glm-5"
  | "qwen3-coder-next";

export interface KiroModelDefinition {
  openAIId: OpenAIModelId;
  kiroModelId: string;
  contextWindow: number;
}

export interface KiroCredential {
  accessToken?: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  profileArn?: string;
  expiresAt?: string;
  authMethod?: "social" | "builder-id";
  region?: string;
  idcRegion?: string;
  startUrl?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface LoadedCredential {
  credential: KiroCredential;
  path?: string;
  source: "explicit-file" | "base64" | "discovered" | "saved";
}

export interface CredentialSummary {
  path?: string;
  source?: string;
  authMethod?: string;
  expiresAt?: string;
  region?: string;
  idcRegion?: string;
  profileArn?: string;
  hasAccessToken: boolean;
  hasRefreshToken: boolean;
  hasClientId: boolean;
  hasClientSecret: boolean;
}

export type OAuthTaskType = "social" | "builder-id";
export type OAuthTaskStatus = "waiting" | "completed" | "failed";

export interface OAuthTaskRecord {
  id: string;
  type: OAuthTaskType;
  status: OAuthTaskStatus;
  createdAt: string;
  updatedAt: string;
  authUrl?: string;
  callbackPort?: number;
  redirectUri?: string;
  verificationUri?: string;
  verificationUriComplete?: string;
  userCode?: string;
  provider?: string;
  error?: string;
  result?: CredentialSummary;
  expiresAt?: string;
}

export interface CanonicalTextBlock {
  type: "text";
  text: string;
}

export interface CanonicalImageBlock {
  type: "image";
  mediaType: string;
  data: string;
}

export interface CanonicalToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: JsonObject;
}

export interface CanonicalToolResultBlock {
  type: "tool_result";
  toolUseId: string;
  content: string;
}

export interface CanonicalThinkingBlock {
  type: "thinking";
  thinking: string;
}

export type CanonicalContentBlock =
  | CanonicalTextBlock
  | CanonicalImageBlock
  | CanonicalToolUseBlock
  | CanonicalToolResultBlock
  | CanonicalThinkingBlock;

export interface CanonicalMessage {
  role: "user" | "assistant";
  content: CanonicalContentBlock[];
}

export interface CanonicalTool {
  name: string;
  description: string;
  parameters: JsonObject;
}

export type ToolChoice = "auto" | "none" | "required" | { type: "function"; name: string };

export interface ThinkingConfig {
  type: "enabled" | "adaptive";
  budget_tokens?: number;
  effort?: "low" | "medium" | "high";
}

export interface NormalizedRequest {
  source: "chat.completions" | "responses";
  model: OpenAIModelId;
  stream: boolean;
  system?: string;
  messages: CanonicalMessage[];
  tools: CanonicalTool[];
  toolChoice: ToolChoice;
  thinking?: ThinkingConfig;
  maxOutputTokens?: number;
}

export interface UsageDetails {
  reasoning_tokens?: number;
  cached_tokens?: number;
}

export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  input_tokens_details?: UsageDetails;
  output_tokens_details?: UsageDetails;
}

export interface ParsedToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface KiroGenerationResult {
  model: OpenAIModelId;
  text: string;
  reasoning: string;
  toolCalls: ParsedToolCall[];
  usage: TokenUsage;
}

export type KiroContentEvent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool_start"; id: string; name: string }
  | { type: "tool_delta"; id: string; argumentsDelta: string }
  | { type: "tool_end"; id: string }
  | { type: "done"; toolCalls: ParsedToolCall[]; usage: TokenUsage };

export interface KiroResponseEnvelope {
  text: string;
  reasoning: string;
  toolCalls: ParsedToolCall[];
  contextUsagePercentage?: number;
}

export interface CloudflaredStatus {
  running: boolean;
  url?: string;
  mode?: "quick" | "named";
  startedAt?: string;
  error?: string;
}

export interface CloudflaredServiceLike {
  start(): Promise<CloudflaredStatus>;
  stop(): Promise<void>;
  getStatus(): CloudflaredStatus;
  isRunning(): boolean;
}

export interface AppServices {
  credentialStore: CredentialStoreLike;
  oauthService: OAuthServiceLike;
  kiroClient: KiroClientLike;
  cloudflaredService?: CloudflaredServiceLike;
}

export interface CredentialStoreLike {
  loadCurrentCredential(): Promise<LoadedCredential | null>;
  saveCredential(credential: KiroCredential): Promise<LoadedCredential>;
  summarizeCurrentCredential(): Promise<CredentialSummary | null>;
}

export interface OAuthServiceLike {
  startSocialAuth(options?: { provider?: "Google" | "Github" }): Promise<OAuthTaskRecord>;
  startBuilderIdAuth(options?: { startUrl?: string }): Promise<OAuthTaskRecord>;
  getTask(taskId: string): OAuthTaskRecord | null;
  refreshCurrentCredential(): Promise<LoadedCredential>;
}

export interface KiroClientLike {
  listModels(): Promise<KiroModelDefinition[]>;
  generate(request: NormalizedRequest): Promise<KiroGenerationResult>;
  streamGenerate(request: NormalizedRequest): AsyncIterable<KiroContentEvent>;
  getUsageLimits(): Promise<JsonObject>;
}

export interface BrowserOpenResult {
  attempted: boolean;
  succeeded: boolean;
  command?: string;
}

export interface SocialAuthSession {
  taskId: string;
  provider: "Google" | "Github";
  port: number;
  redirectUri: string;
  state: string;
  codeVerifier: string;
  server: Server;
}
