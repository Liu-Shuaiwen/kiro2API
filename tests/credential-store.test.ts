import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { promises as fsp } from "node:fs";
import { CredentialStore } from "../src/credentials/store.js";
import { Logger } from "../src/logger.js";
import type { AppConfig } from "../src/types.js";

function makeConfig(tempDir: string, overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    host: "127.0.0.1",
    port: 3000,
    apiKey: "api",
    adminToken: "admin",
    logLevel: "error",
    dataDir: tempDir,
    defaultCredentialFile: path.join(tempDir, "active-credential.json"),
    region: "us-east-1",
    startUrl: "https://view.awsapps.com/start",
    callbackPortStart: 19876,
    callbackPortEnd: 19880,
    requestTimeoutMs: 1000,
    tokenRefreshTimeoutMs: 1000,
    retryBaseDelayMs: 10,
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
    ...overrides,
  };
}

test("CredentialStore prefers explicit file over base64 and discovery", async () => {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "kiro2api-store-"));
  const explicit = path.join(tempDir, "explicit.json");
  await fsp.writeFile(explicit, JSON.stringify({ accessToken: "explicit-token", refreshToken: "explicit-refresh" }));
  const config = makeConfig(tempDir, {
    explicitCredentialFile: explicit,
    credentialBase64: Buffer.from(JSON.stringify({ accessToken: "base64-token" })).toString("base64"),
  });

  const store = new CredentialStore(config, new Logger("error"));
  const loaded = await store.loadCurrentCredential();
  assert.equal(loaded?.credential.accessToken, "explicit-token");
  assert.equal(loaded?.source, "explicit-file");
});

test("CredentialStore falls back to base64 when explicit file is absent", async () => {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "kiro2api-store-"));
  const config = makeConfig(tempDir, {
    explicitCredentialFile: path.join(tempDir, "missing.json"),
    credentialBase64: Buffer.from(JSON.stringify({ accessToken: "base64-token", refreshToken: "refresh" })).toString("base64"),
  });

  const store = new CredentialStore(config, new Logger("error"));
  const loaded = await store.loadCurrentCredential();
  assert.equal(loaded?.credential.accessToken, "base64-token");
  assert.equal(loaded?.source, "base64");
});
