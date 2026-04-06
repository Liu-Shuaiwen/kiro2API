import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createRuntime } from "../src/server.js";
import type { AppConfig, AppServices, CredentialSummary, OAuthTaskRecord } from "../src/types.js";

function makeConfig(): AppConfig {
  return {
    host: "127.0.0.1",
    port: 0,
    apiKey: "test-api-key",
    adminToken: "test-admin-token",
    logLevel: "error",
    dataDir: ".",
    defaultCredentialFile: "active-credential.json",
    region: "us-east-1",
    startUrl: "https://view.awsapps.com/start",
    callbackPortStart: 19876,
    callbackPortEnd: 19880,
    requestTimeoutMs: 1000,
    tokenRefreshTimeoutMs: 1000,
    retryBaseDelayMs: 1,
    maxNetworkRetries: 0,
    authServiceEndpoint: "https://prod.us-east-1.auth.desktop.kiro.dev",
    oidcEndpointTemplate: "https://oidc.{{region}}.amazonaws.com",
    baseUrlTemplate: "https://q.{{region}}.amazonaws.com/generateAssistantResponse",
    usageLimitsPathName: "getUsageLimits",
    defaultModel: "claude-sonnet-4-5",
    cloudflared: {
      enabled: false,
      mode: "named",
      autoStart: false,
      logLevel: "info",
      path: "cloudflared",
    },
  };
}

const credentialSummary: CredentialSummary = {
  path: "active-credential.json",
  source: "saved",
  authMethod: "social",
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  region: "us-east-1",
  hasAccessToken: true,
  hasRefreshToken: true,
  hasClientId: false,
  hasClientSecret: false,
};

const taskRecord: OAuthTaskRecord = {
  id: "task_123",
  type: "social",
  status: "waiting",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  authUrl: "https://example.com/auth",
  callbackPort: 19876,
  redirectUri: "http://127.0.0.1:19876/oauth/callback",
};

test("server exposes OpenAI and admin endpoints", async (t) => {
  const services: AppServices = {
    credentialStore: {
      loadCurrentCredential: async () => null,
      saveCredential: async () => ({ credential: {}, source: "saved", path: "active-credential.json" }),
      summarizeCurrentCredential: async () => credentialSummary,
    },
    oauthService: {
      startSocialAuth: async () => taskRecord,
      startBuilderIdAuth: async () => ({ ...taskRecord, type: "builder-id", userCode: "ABCD-1234" }),
      getTask: () => taskRecord,
      refreshCurrentCredential: async () => ({ credential: {}, source: "saved", path: "active-credential.json" }),
    },
    kiroClient: {
      listModels: async () => [{ openAIId: "claude-sonnet-4-5", kiroModelId: "claude-sonnet-4.5", contextWindow: 200000 }],
      generate: async () => ({
        model: "claude-sonnet-4-5",
        text: "visible answer",
        reasoning: "private chain",
        toolCalls: [{ id: "tool_1", name: "run_shell", arguments: '{"cmd":"dir"}' }],
        usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 },
      }),
      streamGenerate: async function* () {
        yield { type: "reasoning", text: "private" } as const;
        yield { type: "text", text: "visible" } as const;
        yield { type: "tool_start", id: "tool_1", name: "run_shell" } as const;
        yield { type: "tool_delta", id: "tool_1", argumentsDelta: '{"cmd":"dir"}' } as const;
        yield { type: "tool_end", id: "tool_1" } as const;
        yield { type: "done", toolCalls: [{ id: "tool_1", name: "run_shell", arguments: '{"cmd":"dir"}' }], usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 } } as const;
      },
      getUsageLimits: async () => ({ usedCount: 1, limitCount: 10 }),
    },
  };

  const runtime = createRuntime(makeConfig(), { services });
  runtime.server.listen(0, runtime.config.host);
  await once(runtime.server, "listening");
  t.after(() => runtime.server.close());

  const address = runtime.server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://${runtime.config.host}:${address.port}`;

  const modelsResponse = await fetch(`${baseUrl}/v1/models`, { headers: { Authorization: "Bearer test-api-key" } });
  assert.equal(modelsResponse.status, 200);
  const modelsBody = await modelsResponse.json() as { data: Array<{ id: string }> };
  assert.equal(modelsBody.data[0]?.id, "claude-sonnet-4-5");

  const chatResponse = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { Authorization: "Bearer test-api-key", "Content-Type": "application/json" },
    body: JSON.stringify({ model: "claude-sonnet-4-5", messages: [{ role: "user", content: "hi" }] }),
  });
  const chatBody = await chatResponse.json() as { choices: Array<{ message: { reasoning_content?: string } }> };
  assert.equal(chatBody.choices[0]?.message.reasoning_content, "private chain");

  const streamResponse = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { Authorization: "Bearer test-api-key", "Content-Type": "application/json" },
    body: JSON.stringify({ model: "claude-sonnet-4-5", stream: true, messages: [{ role: "user", content: "hi" }] }),
  });
  const streamText = await streamResponse.text();
  assert.match(streamText, /reasoning_content/);
  assert.match(streamText, /tool_calls/);
  assert.match(streamText, /\[DONE\]/);

  const responsesResponse = await fetch(`${baseUrl}/v1/responses`, {
    method: "POST",
    headers: { Authorization: "Bearer test-api-key", "Content-Type": "application/json" },
    body: JSON.stringify({ model: "claude-sonnet-4-5", input: "hi" }),
  });
  const responsesBody = await responsesResponse.json() as { output: Array<{ type: string }> };
  assert.equal(responsesBody.output[0]?.type, "reasoning");

  const adminCurrent = await fetch(`${baseUrl}/admin/credentials/current`, { headers: { "X-Admin-Token": "test-admin-token" } });
  assert.equal(adminCurrent.status, 200);
  const adminCurrentBody = await adminCurrent.json() as { credential: CredentialSummary };
  assert.equal(adminCurrentBody.credential.source, "saved");

  const socialStart = await fetch(`${baseUrl}/admin/auth/kiro/social/start`, {
    method: "POST",
    headers: { "X-Admin-Token": "test-admin-token", "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "google" }),
  });
  assert.equal(socialStart.status, 200);
  const socialBody = await socialStart.json() as OAuthTaskRecord;
  assert.equal(socialBody.id, "task_123");
});
