import http from "node:http";
import { fetch as undiciFetch } from "undici";
import { createHash, randomBytes } from "node:crypto";
import type { AppConfig, CredentialStoreLike, LoadedCredential, OAuthServiceLike, OAuthTaskRecord, SocialAuthSession } from "../types.js";
import { AppError } from "../errors.js";
import { Logger } from "../logger.js";
import { getProxyDispatcher, withProxy } from "../utils/proxy.js";
import { OAuthTaskStore } from "./tasks.js";

function buildHtml(success: boolean, message: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${success ? "Kiro Auth Complete" : "Kiro Auth Failed"}</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f7f7f7; color: #111; display: grid; place-items: center; min-height: 100vh; margin: 0; }
    main { background: white; border-radius: 14px; padding: 32px; max-width: 480px; box-shadow: 0 10px 30px rgba(0,0,0,.08); }
    h1 { margin-top: 0; }
    p { line-height: 1.5; }
  </style>
</head>
<body>
  <main>
    <h1>${success ? "Authorization complete" : "Authorization failed"}</h1>
    <p>${message}</p>
  </main>
</body>
</html>`;
}

function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

function nowPlusSeconds(seconds: number): string {
  return new Date(Date.now() + (seconds * 1000)).toISOString();
}

export class KiroOAuthService implements OAuthServiceLike {
  private readonly sessions = new Map<string, SocialAuthSession>();

  constructor(
    private readonly config: AppConfig,
    private readonly logger: Logger,
    private readonly credentialStore: CredentialStoreLike,
    private readonly taskStore: OAuthTaskStore,
    private readonly fetchImpl: typeof fetch = undiciFetch as unknown as typeof fetch,
  ) {}

  getTask(taskId: string): OAuthTaskRecord | null {
    return this.taskStore.get(taskId);
  }

  async startSocialAuth(options?: { provider?: "Google" | "Github" }): Promise<OAuthTaskRecord> {
    const provider = options?.provider || "Google";
    const task = this.taskStore.create("social", { provider });
    const codeVerifier = randomBytes(32).toString("base64url");
    const state = randomBytes(16).toString("base64url");
    const codeChallenge = sha256Base64Url(codeVerifier);
    const port = await this.findAvailablePort();
    const redirectUri = `http://127.0.0.1:${port}/oauth/callback`;
    const authUrl = `${this.config.authServiceEndpoint}/login?` +
      `idp=${provider}&redirect_uri=${encodeURIComponent(redirectUri)}&` +
      `code_challenge=${codeChallenge}&code_challenge_method=S256&state=${state}&prompt=select_account`;

    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url || "/", `http://127.0.0.1:${port}`);
        if (url.pathname !== "/oauth/callback") {
          res.writeHead(204).end();
          return;
        }

        const error = url.searchParams.get("error");
        const incomingState = url.searchParams.get("state");
        const code = url.searchParams.get("code");

        if (error) {
          this.taskStore.update(task.id, { status: "failed", error: `OAuth error: ${error}` });
          res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
          res.end(buildHtml(false, `OAuth error: ${error}`));
          return;
        }

        if (!code || incomingState !== state) {
          this.taskStore.update(task.id, { status: "failed", error: "State validation failed." });
          res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
          res.end(buildHtml(false, "State validation failed."));
          return;
        }

        const tokenResponse = await this.fetchImpl(`${this.config.authServiceEndpoint}/oauth/token`, withProxy({
          method: "POST",
          headers: {
            "content-type": "application/json",
            "user-agent": "kiro2api/0.1.0",
          },
          body: JSON.stringify({
            code,
            code_verifier: codeVerifier,
            redirect_uri: redirectUri,
          }),
          signal: AbortSignal.timeout(this.config.tokenRefreshTimeoutMs),
        }, getProxyDispatcher(this.config.proxyUrl, this.logger)));

        if (!tokenResponse.ok) {
          const body = await tokenResponse.text();
          this.taskStore.update(task.id, { status: "failed", error: `Token exchange failed: ${body}` });
          res.writeHead(500, { "content-type": "text/html; charset=utf-8" });
          res.end(buildHtml(false, `Token exchange failed (${tokenResponse.status}).`));
          return;
        }

        const tokenData = await tokenResponse.json() as Record<string, unknown>;
        await this.credentialStore.saveCredential({
          accessToken: typeof tokenData.accessToken === "string" ? tokenData.accessToken : undefined,
          refreshToken: typeof tokenData.refreshToken === "string" ? tokenData.refreshToken : undefined,
          profileArn: typeof tokenData.profileArn === "string" ? tokenData.profileArn : undefined,
          expiresAt: nowPlusSeconds(typeof tokenData.expiresIn === "number" ? tokenData.expiresIn : 3600),
          authMethod: "social",
          region: this.config.region,
        });

        const summary = await this.credentialStore.summarizeCurrentCredential();
        this.taskStore.update(task.id, { status: "completed", result: summary || undefined });
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(buildHtml(true, "The Kiro credential has been saved. You can close this window."));
        server.close();
        this.sessions.delete(task.id);
      } catch (callbackError) {
        this.logger.error("Kiro social callback failed.", callbackError);
        this.taskStore.update(task.id, { status: "failed", error: callbackError instanceof Error ? callbackError.message : String(callbackError) });
        res.writeHead(500, { "content-type": "text/html; charset=utf-8" });
        res.end(buildHtml(false, "Callback handling failed."));
      }
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve());
    });

    this.sessions.set(task.id, { taskId: task.id, provider, port, redirectUri, state, codeVerifier, server });
    const updated = this.taskStore.update(task.id, {
      authUrl,
      callbackPort: port,
      redirectUri,
      expiresAt: nowPlusSeconds(600),
    });

    setTimeout(() => {
      if (server.listening) {
        server.close();
      }
      this.sessions.delete(task.id);
    }, 10 * 60 * 1000);

    return updated || task;
  }

  async startBuilderIdAuth(options?: { startUrl?: string }): Promise<OAuthTaskRecord> {
    const region = this.config.region;
    const oidcBase = this.config.oidcEndpointTemplate.replace("{{region}}", region);
    const registerResponse = await this.fetchImpl(`${oidcBase}/client/register`, withProxy({
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "KiroIDE",
      },
      body: JSON.stringify({
        clientName: "Kiro IDE",
        clientType: "public",
        scopes: [
          "codewhisperer:completions",
          "codewhisperer:analysis",
          "codewhisperer:conversations",
        ],
      }),
      signal: AbortSignal.timeout(this.config.requestTimeoutMs),
    }, getProxyDispatcher(this.config.proxyUrl, this.logger)));

    if (!registerResponse.ok) {
      throw new AppError(registerResponse.status, "oauth_register_failed", `OIDC client registration failed: ${await registerResponse.text()}`);
    }

    const registration = await registerResponse.json() as Record<string, unknown>;
    const clientId = typeof registration.clientId === "string" ? registration.clientId : undefined;
    const clientSecret = typeof registration.clientSecret === "string" ? registration.clientSecret : undefined;
    if (!clientId || !clientSecret) {
      throw new AppError(502, "oauth_register_failed", "OIDC registration response is missing clientId or clientSecret.");
    }

    const deviceResponse = await this.fetchImpl(`${oidcBase}/device_authorization`, withProxy({
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        clientId,
        clientSecret,
        startUrl: options?.startUrl || this.config.startUrl,
      }),
      signal: AbortSignal.timeout(this.config.requestTimeoutMs),
    }, getProxyDispatcher(this.config.proxyUrl, this.logger)));

    if (!deviceResponse.ok) {
      throw new AppError(deviceResponse.status, "oauth_device_failed", `OIDC device authorization failed: ${await deviceResponse.text()}`);
    }

    const device = await deviceResponse.json() as Record<string, unknown>;
    const deviceCode = typeof device.deviceCode === "string" ? device.deviceCode : undefined;
    const verificationUri = typeof device.verificationUri === "string" ? device.verificationUri : undefined;
    const verificationUriComplete = typeof device.verificationUriComplete === "string" ? device.verificationUriComplete : verificationUri;
    const userCode = typeof device.userCode === "string" ? device.userCode : undefined;
    const interval = typeof device.interval === "number" ? device.interval : 5;
    const expiresIn = typeof device.expiresIn === "number" ? device.expiresIn : 300;

    if (!deviceCode || !verificationUriComplete || !userCode) {
      throw new AppError(502, "oauth_device_failed", "Device authorization response is missing required fields.");
    }

    const task = this.taskStore.create("builder-id", {
      verificationUri,
      verificationUriComplete,
      userCode,
      authUrl: verificationUriComplete,
      expiresAt: nowPlusSeconds(expiresIn),
    });

    void this.pollDeviceToken(task.id, {
      clientId,
      clientSecret,
      deviceCode,
      interval,
      expiresIn,
      region,
      startUrl: options?.startUrl || this.config.startUrl,
    });

    return this.taskStore.get(task.id) || task;
  }

  async refreshCurrentCredential(): Promise<LoadedCredential> {
    const loaded = await this.credentialStore.loadCurrentCredential();
    if (!loaded || !loaded.credential.refreshToken) {
      throw new AppError(503, "missing_refresh_token", "The active Kiro credential does not contain a refresh token.");
    }

    const authMethod = loaded.credential.authMethod || "social";
    const region = loaded.credential.region || this.config.region;
    let url = `${this.config.authServiceEndpoint.replace(this.config.region, region)}/refreshToken`;
    let payload: Record<string, unknown> = { refreshToken: loaded.credential.refreshToken };

    if (authMethod !== "social") {
      const idcRegion = loaded.credential.idcRegion || region;
      url = `${this.config.oidcEndpointTemplate.replace("{{region}}", idcRegion)}/token`;
      payload = {
        refreshToken: loaded.credential.refreshToken,
        clientId: loaded.credential.clientId,
        clientSecret: loaded.credential.clientSecret,
        grantType: "refresh_token",
      };
    }

    const response = await this.fetchImpl(url, withProxy({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.config.tokenRefreshTimeoutMs),
    }, getProxyDispatcher(this.config.proxyUrl, this.logger)));

    if (!response.ok) {
      throw new AppError(response.status, "refresh_failed", `Kiro token refresh failed: ${await response.text()}`);
    }

    const data = await response.json() as Record<string, unknown>;
    const refreshed = await this.credentialStore.saveCredential({
      ...loaded.credential,
      accessToken: typeof data.accessToken === "string" ? data.accessToken : loaded.credential.accessToken,
      refreshToken: typeof data.refreshToken === "string" ? data.refreshToken : loaded.credential.refreshToken,
      profileArn: typeof data.profileArn === "string" ? data.profileArn : loaded.credential.profileArn,
      expiresAt: nowPlusSeconds(typeof data.expiresIn === "number" ? data.expiresIn : 3600),
      authMethod,
      region,
      idcRegion: authMethod === "social" ? loaded.credential.idcRegion : (loaded.credential.idcRegion || region),
    });

    return refreshed;
  }

  private async pollDeviceToken(
    taskId: string,
    options: {
      clientId: string;
      clientSecret: string;
      deviceCode: string;
      interval: number;
      expiresIn: number;
      region: string;
      startUrl: string;
    },
  ): Promise<void> {
    const oidcBase = this.config.oidcEndpointTemplate.replace("{{region}}", options.region);
    const maxAttempts = Math.ceil(options.expiresIn / options.interval);

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const task = this.taskStore.get(taskId);
      if (!task || task.status !== "waiting") {
        return;
      }

      const response = await this.fetchImpl(`${oidcBase}/token`, withProxy({
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "KiroIDE",
        },
        body: JSON.stringify({
          clientId: options.clientId,
          clientSecret: options.clientSecret,
          deviceCode: options.deviceCode,
          grantType: "urn:ietf:params:oauth:grant-type:device_code",
        }),
        signal: AbortSignal.timeout(this.config.requestTimeoutMs),
      }, getProxyDispatcher(this.config.proxyUrl, this.logger)));

      const data = await response.json() as Record<string, unknown>;
      if (response.ok && typeof data.accessToken === "string") {
        await this.credentialStore.saveCredential({
          accessToken: data.accessToken,
          refreshToken: typeof data.refreshToken === "string" ? data.refreshToken : undefined,
          expiresAt: nowPlusSeconds(typeof data.expiresIn === "number" ? data.expiresIn : 3600),
          authMethod: "builder-id",
          clientId: options.clientId,
          clientSecret: options.clientSecret,
          idcRegion: options.region,
          startUrl: options.startUrl,
        });
        const summary = await this.credentialStore.summarizeCurrentCredential();
        this.taskStore.update(taskId, { status: "completed", result: summary || undefined });
        return;
      }

      if (data.error === "authorization_pending") {
        await new Promise((resolve) => setTimeout(resolve, options.interval * 1000));
        continue;
      }
      if (data.error === "slow_down") {
        await new Promise((resolve) => setTimeout(resolve, (options.interval + 5) * 1000));
        continue;
      }

      this.taskStore.update(taskId, { status: "failed", error: `Builder ID authorization failed: ${String(data.error || "unknown_error")}` });
      return;
    }

    this.taskStore.update(taskId, { status: "failed", error: "Builder ID authorization timed out." });
  }

  private async findAvailablePort(): Promise<number> {
    for (let port = this.config.callbackPortStart; port <= this.config.callbackPortEnd; port += 1) {
      try {
        await new Promise<void>((resolve, reject) => {
          const tester = http.createServer();
          tester.once("error", reject);
          tester.listen(port, "127.0.0.1", () => {
            tester.close(() => resolve());
          });
        });
        return port;
      } catch {
        continue;
      }
    }

    throw new AppError(500, "port_unavailable", "No callback port is available in the configured Kiro range.");
  }
}




