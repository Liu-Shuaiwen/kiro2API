import os from "node:os";
import { fetch as undiciFetch } from "undici";
import { randomUUID } from "node:crypto";
import { AppError } from "../errors.js";
import { buildKiroRequest } from "../kiro/request-builder.js";
import { parseKiroResponse, RawKiroStreamParser, ThinkingStreamParser } from "../kiro/parser.js";
import { KIRO_MODELS, resolveModelDefinition } from "../kiro/models.js";
import { buildUsage, estimateRequestTokens } from "../utils/tokens.js";
import { getProxyDispatcher, withProxy } from "../utils/proxy.js";
import { Logger } from "../logger.js";
import type {
  AppConfig,
  JsonObject,
  KiroClientLike,
  KiroContentEvent,
  KiroCredential,
  KiroGenerationResult,
  NormalizedRequest,
  ParsedToolCall,
  TokenUsage,
  LoadedCredential,
  CredentialStoreLike,
  OAuthServiceLike,
} from "../types.js";

class HttpResponseError extends Error {
  constructor(
    readonly statusCode: number,
    readonly responseBody: string,
  ) {
    super(`HTTP ${statusCode}: ${responseBody}`);
    this.name = "HttpResponseError";
  }
}

function buildMachineId(credential: KiroCredential): string {
  const seed = credential.profileArn || credential.clientId || credential.refreshToken || "KIRO_DEFAULT_MACHINE";
  return Buffer.from(seed).toString("base64url").slice(0, 32);
}

function formatUserAgent(credential: KiroCredential): string {
  const machineId = buildMachineId(credential);
  const osLabel = `${os.platform()}#${os.release()}`;
  const nodeVersion = process.version.replace(/^v/, "");
  return `aws-sdk-js/1.0.34 ua/2.1 os/${osLabel} lang/js md/nodejs#${nodeVersion} api/codewhispererstreaming#1.0.34 m/E KiroIDE-0.11.63-${machineId}`;
}

function isExpired(expiresAt: string | undefined): boolean {
  if (!expiresAt) {
    return true;
  }
  const timestamp = new Date(expiresAt).getTime();
  return !Number.isFinite(timestamp) || timestamp <= Date.now() + 30_000;
}

function usageFromContextPercentage(
  request: NormalizedRequest,
  text: string,
  reasoning: string,
  toolCalls: ParsedToolCall[],
  percentage: number | undefined,
): TokenUsage {
  const model = resolveModelDefinition(request.model);
  const estimatedInput = estimateRequestTokens(request);
  const usage = buildUsage(estimatedInput, text, reasoning, toolCalls);
  if (!percentage || percentage <= 0) {
    return usage;
  }

  const total = Math.round(model.contextWindow * percentage / 100);
  const input = Math.max(0, total - usage.output_tokens);
  return {
    ...usage,
    input_tokens: input,
    total_tokens: input + usage.output_tokens,
  };
}

export class KiroClient implements KiroClientLike {
  constructor(
    private readonly config: AppConfig,
    private readonly logger: Logger,
    private readonly credentialStore: CredentialStoreLike,
    private readonly oauthService: OAuthServiceLike,
    private readonly fetchImpl: typeof fetch = undiciFetch as unknown as typeof fetch,
  ) {}

  async listModels() {
    return KIRO_MODELS;
  }

  async generate(request: NormalizedRequest): Promise<KiroGenerationResult> {
    let refreshed = false;
    let throttled = false;
    let networkRetries = 0;

    while (true) {
      const loaded = await this.getReadyCredential();
      try {
        const payload = buildKiroRequest(request, loaded.credential);
        const response = await this.performConversationRequest(payload, loaded.credential, false);
        const raw = await response.text();
        const parsed = parseKiroResponse(raw);
        return {
          model: request.model,
          text: parsed.text,
          reasoning: parsed.reasoning,
          toolCalls: parsed.toolCalls,
          usage: usageFromContextPercentage(request, parsed.text, parsed.reasoning, parsed.toolCalls, parsed.contextUsagePercentage),
        };
      } catch (error) {
        if (error instanceof HttpResponseError) {
          if (error.statusCode === 401 && !refreshed) {
            await this.oauthService.refreshCurrentCredential();
            refreshed = true;
            continue;
          }
          if (error.statusCode === 403 && !refreshed && !error.responseBody.toLowerCase().includes("temporarily is suspended")) {
            await this.oauthService.refreshCurrentCredential();
            refreshed = true;
            continue;
          }
          if (error.statusCode === 402) {
            const usage = await this.safeGetUsageLimits();
            throw new AppError(402, "quota_exceeded", "Kiro rejected the request because the monthly quota is exhausted.", usage);
          }
          if (error.statusCode === 403 && error.responseBody.toLowerCase().includes("temporarily is suspended")) {
            throw new AppError(403, "credential_suspended", "Kiro account is temporarily suspended.", error.responseBody);
          }
          if (error.statusCode === 429 && !throttled) {
            throttled = true;
            await new Promise((resolve) => setTimeout(resolve, this.config.retryBaseDelayMs));
            continue;
          }
          throw new AppError(error.statusCode, "kiro_upstream_error", error.message, error.responseBody);
        }

        if (networkRetries < this.config.maxNetworkRetries) {
          await new Promise((resolve) => setTimeout(resolve, this.config.retryBaseDelayMs * (2 ** networkRetries)));
          networkRetries += 1;
          continue;
        }
        throw error;
      }
    }
  }

  async *streamGenerate(request: NormalizedRequest): AsyncIterable<KiroContentEvent> {
    let refreshed = false;
    let throttled = false;

    while (true) {
      const loaded = await this.getReadyCredential();
      try {
        const payload = buildKiroRequest(request, loaded.credential);
        const response = await this.performConversationRequest(payload, loaded.credential, true);
        if (!response.body) {
          throw new AppError(502, "kiro_stream_error", "Kiro returned an empty stream body.");
        }

        const parser = new RawKiroStreamParser();
        const thinkingParser = new ThinkingStreamParser(Boolean(request.thinking));
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let aggregateText = "";
        let aggregateReasoning = "";
        let contextUsagePercentage: number | undefined;
        const toolCalls = new Map<string, ParsedToolCall>();

        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }

          const chunk = decoder.decode(value, { stream: true });
          for (const event of parser.pushChunk(chunk)) {
            if (event.type === "content") {
              for (const piece of thinkingParser.push(event.content)) {
                if (piece.type === "reasoning") {
                  aggregateReasoning += piece.text;
                  yield { type: "reasoning", text: piece.text };
                } else {
                  aggregateText += piece.text;
                  yield { type: "text", text: piece.text };
                }
              }
              continue;
            }

            if (event.type === "tool_start") {
              toolCalls.set(event.id, { id: event.id, name: event.name, arguments: "" });
              yield { type: "tool_start", id: event.id, name: event.name };
              continue;
            }

            if (event.type === "tool_delta") {
              const current = toolCalls.get(event.id);
              if (current) {
                current.arguments += event.argumentsDelta;
              }
              yield { type: "tool_delta", id: event.id, argumentsDelta: event.argumentsDelta };
              continue;
            }

            if (event.type === "tool_end") {
              yield { type: "tool_end", id: event.id };
              continue;
            }

            if (event.type === "context_usage") {
              contextUsagePercentage = event.percentage;
            }
          }
        }

        const trailing = decoder.decode();
        if (trailing) {
          for (const event of parser.pushChunk(trailing)) {
            if (event.type === "content") {
              for (const piece of thinkingParser.push(event.content)) {
                if (piece.type === "reasoning") {
                  aggregateReasoning += piece.text;
                  yield { type: "reasoning", text: piece.text };
                } else {
                  aggregateText += piece.text;
                  yield { type: "text", text: piece.text };
                }
              }
            }
          }
        }

        for (const remainder of thinkingParser.flush()) {
          if (remainder.type === "reasoning") {
            aggregateReasoning += remainder.text;
            yield { type: "reasoning", text: remainder.text };
          } else {
            aggregateText += remainder.text;
            yield { type: "text", text: remainder.text };
          }
        }

        const usage = usageFromContextPercentage(request, aggregateText, aggregateReasoning, [...toolCalls.values()], contextUsagePercentage);
        yield { type: "done", toolCalls: [...toolCalls.values()], usage };
        return;
      } catch (error) {
        if (error instanceof HttpResponseError) {
          if (error.statusCode === 401 && !refreshed) {
            await this.oauthService.refreshCurrentCredential();
            refreshed = true;
            continue;
          }
          if (error.statusCode === 403 && !refreshed && !error.responseBody.toLowerCase().includes("temporarily is suspended")) {
            await this.oauthService.refreshCurrentCredential();
            refreshed = true;
            continue;
          }
          if (error.statusCode === 402) {
            const usage = await this.safeGetUsageLimits();
            throw new AppError(402, "quota_exceeded", "Kiro rejected the stream because the monthly quota is exhausted.", usage);
          }
          if (error.statusCode === 403 && error.responseBody.toLowerCase().includes("temporarily is suspended")) {
            throw new AppError(403, "credential_suspended", "Kiro account is temporarily suspended.", error.responseBody);
          }
          if (error.statusCode === 429 && !throttled) {
            throttled = true;
            await new Promise((resolve) => setTimeout(resolve, this.config.retryBaseDelayMs));
            continue;
          }
          throw new AppError(error.statusCode, "kiro_upstream_error", error.message, error.responseBody);
        }
        throw error;
      }
    }
  }

  async getUsageLimits(): Promise<JsonObject> {
    const loaded = await this.getReadyCredential();
    const usageUrl = this.resolveUrl(this.config.baseUrlTemplate, loaded.credential.region || this.config.region)
      .replace("generateAssistantResponse", this.config.usageLimitsPathName);
    const url = new URL(usageUrl);
    url.searchParams.set("isEmailRequired", "true");
    url.searchParams.set("origin", "AI_EDITOR");
    url.searchParams.set("resourceType", "AGENTIC_REQUEST");
    if (loaded.credential.authMethod === "social" && loaded.credential.profileArn) {
      url.searchParams.set("profileArn", loaded.credential.profileArn);
    }

    const response = await this.fetchImpl(url, withProxy({
      method: "GET",
      headers: this.buildHeaders(loaded.credential),
    }, getProxyDispatcher(this.config.proxyUrl, this.logger)));
    if (!response.ok) {
      throw new HttpResponseError(response.status, await response.text());
    }
    return await response.json() as JsonObject;
  }

  private async safeGetUsageLimits(): Promise<JsonObject | null> {
    try {
      return await this.getUsageLimits();
    } catch (error) {
      this.logger.warn("Failed to fetch Kiro usage limits.", error);
      return null;
    }
  }

  private async getReadyCredential(): Promise<LoadedCredential> {
    const loaded = await this.credentialStore.loadCurrentCredential();
    if (!loaded) {
      throw new AppError(503, "missing_credential", "No Kiro credential file could be found.");
    }

    if ((!loaded.credential.accessToken || isExpired(loaded.credential.expiresAt)) && loaded.credential.refreshToken) {
      return await this.oauthService.refreshCurrentCredential();
    }

    if (!loaded.credential.accessToken) {
      throw new AppError(503, "missing_access_token", "The active Kiro credential does not contain an access token.");
    }

    return loaded;
  }

  private async performConversationRequest(
    payload: JsonObject,
    credential: KiroCredential,
    stream: boolean,
  ): Promise<Response> {
    const modelRegion = credential.region || this.config.region;
    const url = this.resolveUrl(this.config.baseUrlTemplate, modelRegion);
    const response = await this.fetchImpl(url, withProxy({
      method: "POST",
      headers: this.buildHeaders(credential),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.config.requestTimeoutMs),
    }, getProxyDispatcher(this.config.proxyUrl, this.logger)));

    if (!response.ok) {
      throw new HttpResponseError(response.status, await response.text());
    }

    if (stream && !response.body) {
      throw new AppError(502, "kiro_stream_error", "Kiro returned no response body for a stream request.");
    }

    return response;
  }

  private buildHeaders(credential: KiroCredential): HeadersInit {
    const invocationId = randomUUID();
    return {
      authorization: `Bearer ${credential.accessToken}`,
      "content-type": "application/json",
      accept: "application/json",
      "amz-sdk-invocation-id": invocationId,
      "amz-sdk-request": "attempt=1; max=3",
      "x-amzn-codewhisperer-optout": "true",
      "x-amzn-kiro-agent-mode": "vibe",
      "x-amz-user-agent": `aws-sdk-js/1.0.34 KiroIDE-0.11.63-${buildMachineId(credential)}`,
      "user-agent": formatUserAgent(credential),
    };
  }

  private resolveUrl(template: string, region: string): string {
    return template.replace("{{region}}", region);
  }
}




