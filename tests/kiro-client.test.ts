import test from "node:test";
import assert from "node:assert/strict";
import { KiroClient } from "../src/kiro/client.js";
import { Logger } from "../src/logger.js";
import type { AppConfig, CredentialStoreLike, KiroCredential, LoadedCredential, OAuthServiceLike } from "../src/types.js";

function makeConfig(): AppConfig {
  return {
    host: "127.0.0.1",
    port: 3000,
    apiKey: "api",
    adminToken: "admin",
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

function loadedCredential(credential: KiroCredential): LoadedCredential {
  return { credential, source: "saved", path: "active-credential.json" };
}

test("KiroClient refreshes once after a 401 and retries the request", async () => {
  let current = loadedCredential({ accessToken: "old-token", refreshToken: "refresh-token", authMethod: "social", region: "us-east-1", expiresAt: new Date(Date.now() + 60_000).toISOString() });
  const store: CredentialStoreLike = {
    loadCurrentCredential: async () => current,
    saveCredential: async () => current,
    summarizeCurrentCredential: async () => null,
  };

  let refreshCount = 0;
  const oauth: OAuthServiceLike = {
    startSocialAuth: async () => { throw new Error("not implemented"); },
    startBuilderIdAuth: async () => { throw new Error("not implemented"); },
    getTask: () => null,
    refreshCurrentCredential: async () => {
      refreshCount += 1;
      current = loadedCredential({ accessToken: "new-token", refreshToken: "refresh-token", authMethod: "social", region: "us-east-1", expiresAt: new Date(Date.now() + 60_000).toISOString() });
      return current;
    },
  };

  let callCount = 0;
  const fetchImpl: typeof fetch = async (_input, init) => {
    callCount += 1;
    const auth = init && typeof init === "object" && "headers" in init ? (init.headers as Record<string, string>).authorization : undefined;
    if (callCount === 1) {
      assert.equal(auth, "Bearer old-token");
      return new Response("unauthorized", { status: 401 });
    }
    assert.equal(auth, "Bearer new-token");
    return new Response('{"content":"hello"}', { status: 200 });
  };

  const client = new KiroClient(makeConfig(), new Logger("error"), store, oauth, fetchImpl);
  const result = await client.generate({
    source: "chat.completions",
    model: "claude-sonnet-4-5",
    stream: false,
    messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
    tools: [],
    toolChoice: "none",
  });

  assert.equal(result.text, "hello");
  assert.equal(refreshCount, 1);
  assert.equal(callCount, 2);
});
