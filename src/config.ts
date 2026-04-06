import path from "node:path";
import process from "node:process";
import { AppError } from "./errors.js";
import type { AppConfig, OpenAIModelId } from "./types.js";

const DEFAULT_MODEL: OpenAIModelId = "claude-sonnet-4-5";

function parseInteger(name: string, value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) {
    throw new AppError(500, "invalid_config", `Environment variable ${name} must be an integer.`);
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  try {
    process.loadEnvFile?.();
  } catch {
    // Ignore missing .env files and rely on process.env directly.
  }

  const dataDir = path.resolve(process.cwd(), env.KIRO_DATA_DIR || ".kiro2api");
  const explicitCredentialFile = env.KIRO_CREDENTIAL_FILE
    ? path.resolve(process.cwd(), env.KIRO_CREDENTIAL_FILE)
    : undefined;
  const region = env.KIRO_REGION || "us-east-1";
  const callbackPortStart = parseInteger("KIRO_CALLBACK_PORT_START", env.KIRO_CALLBACK_PORT_START, 19876);
  const callbackPortEnd = parseInteger("KIRO_CALLBACK_PORT_END", env.KIRO_CALLBACK_PORT_END, 19880);

  if (callbackPortStart > callbackPortEnd) {
    throw new AppError(
      500,
      "invalid_config",
      "KIRO_CALLBACK_PORT_START must be less than or equal to KIRO_CALLBACK_PORT_END.",
    );
  }

  return {
    host: env.HOST || "127.0.0.1",
    port: parseInteger("PORT", env.PORT, 3000),
    apiKey: env.API_KEY || "dev-api-key",
    adminToken: env.ADMIN_TOKEN || "dev-admin-token",
    logLevel: (env.LOG_LEVEL as AppConfig["logLevel"]) || "info",
    dataDir,
    explicitCredentialFile,
    defaultCredentialFile: path.join(dataDir, "active-credential.json"),
    credentialBase64: env.KIRO_CREDENTIAL_BASE64 || undefined,
    proxyUrl: env.KIRO_PROXY_URL || env.HTTPS_PROXY || env.HTTP_PROXY || undefined,
    region,
    startUrl: env.KIRO_START_URL || "https://view.awsapps.com/start",
    callbackPortStart,
    callbackPortEnd,
    requestTimeoutMs: parseInteger("REQUEST_TIMEOUT_MS", env.REQUEST_TIMEOUT_MS, 120000),
    tokenRefreshTimeoutMs: parseInteger("TOKEN_REFRESH_TIMEOUT_MS", env.TOKEN_REFRESH_TIMEOUT_MS, 15000),
    retryBaseDelayMs: parseInteger("RETRY_BASE_DELAY_MS", env.RETRY_BASE_DELAY_MS, 1000),
    maxNetworkRetries: parseInteger("MAX_NETWORK_RETRIES", env.MAX_NETWORK_RETRIES, 2),
    authServiceEndpoint: env.KIRO_AUTH_SERVICE_ENDPOINT || `https://prod.${region}.auth.desktop.kiro.dev`,
    oidcEndpointTemplate: env.KIRO_OIDC_ENDPOINT_TEMPLATE || "https://oidc.{{region}}.amazonaws.com",
    baseUrlTemplate: env.KIRO_BASE_URL_TEMPLATE || "https://q.{{region}}.amazonaws.com/generateAssistantResponse",
    usageLimitsPathName: "getUsageLimits",
    defaultModel: DEFAULT_MODEL,
    cloudflared: {
      enabled: env.CLOUDFLARED_ENABLED === "true",
      mode: (env.CLOUDFLARED_MODE as "quick" | "named") || "named",
      token: env.CLOUDFLARED_TOKEN || undefined,
      path: env.CLOUDFLARED_PATH || "cloudflared",
      autoStart: env.CLOUDFLARED_AUTO_START === "true",
      logLevel: env.CLOUDFLARED_LOG_LEVEL || "info",
    },
  };
}
