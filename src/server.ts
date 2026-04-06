import http, { type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fetch as undiciFetch } from "undici";
import { loadConfig } from "./config.js";
import { Logger } from "./logger.js";
import { AppError } from "./errors.js";
import { CredentialStore } from "./credentials/store.js";
import { OAuthTaskStore } from "./oauth/tasks.js";
import { KiroOAuthService } from "./oauth/kiro-oauth.js";
import { KiroClient } from "./kiro/client.js";
import { buildModelsResponse } from "./openai/models.js";
import { buildChatCompletionResponse, streamChatCompletion } from "./openai/chat.js";
import { buildResponsesResponse, streamResponses } from "./openai/responses.js";
import { normalizeChatRequest, normalizeResponsesRequest } from "./openai/normalize.js";
import { getTask, currentCredential, refreshCredential, startBuilderIdAuth, startSocialAuth } from "./admin/handlers.js";
import { endSse, getBearerToken, openSse, readJsonBody, sendJson, writeSse } from "./utils/http.js";
import { CloudflaredService } from "./utils/cloudflared.js";
import type { AppConfig, AppServices } from "./types.js";

export interface Runtime {
  config: AppConfig;
  logger: Logger;
  services: AppServices;
  server: Server;
  cloudflaredService?: CloudflaredService;
}

function resolveAdminToken(req: IncomingMessage): string | null {
  const fromHeader = req.headers["x-admin-token"];
  if (typeof fromHeader === "string") {
    return fromHeader;
  }
  return getBearerToken(req);
}

function setCors(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Admin-Token");
}

function sendError(res: ServerResponse, error: unknown): void {
  if (error instanceof AppError) {
    sendJson(res, error.statusCode, {
      error: {
        code: error.code,
        message: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
    });
    return;
  }

  const message = error instanceof Error ? error.message : String(error);
  sendJson(res, 500, { error: { code: "internal_error", message } });
}

async function serveStaticFile(res: ServerResponse, filePath: string): Promise<void> {
  try {
    const content = await readFile(filePath);
    const ext = filePath.split('.').pop()?.toLowerCase();
    const contentTypes: Record<string, string> = {
      'html': 'text/html; charset=utf-8',
      'js': 'application/javascript; charset=utf-8',
      'css': 'text/css; charset=utf-8',
      'json': 'application/json; charset=utf-8',
      'png': 'image/png',
      'jpg': 'image/jpeg',
      'jpeg': 'image/jpeg',
      'gif': 'image/gif',
      'svg': 'image/svg+xml',
    };
    
    res.writeHead(200, {
      'content-type': contentTypes[ext || 'html'] || 'application/octet-stream',
      'content-length': content.length,
    });
    res.end(content);
  } catch (error) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('File not found');
  }
}

export function createRuntime(
  config: AppConfig = loadConfig(),
  options: {
    fetchImpl?: typeof fetch;
    logger?: Logger;
    services?: Partial<AppServices>;
  } = {},
): Runtime {
  const logger = options.logger || new Logger(config.logLevel);
  const fetchImpl = (options.fetchImpl || undiciFetch) as typeof fetch;
  const taskStore = new OAuthTaskStore();
  const credentialStore = options.services?.credentialStore || new CredentialStore(config, logger);
  const oauthService = options.services?.oauthService || new KiroOAuthService(config, logger, credentialStore, taskStore, fetchImpl);
  const kiroClient = options.services?.kiroClient || new KiroClient(config, logger, credentialStore, oauthService, fetchImpl);
  
  // Initialize Cloudflared service if enabled
  const cloudflaredService = config.cloudflared.enabled 
    ? new CloudflaredService(config.cloudflared, config.port, logger)
    : undefined;
  
  const services: AppServices = { credentialStore, oauthService, kiroClient, cloudflaredService };
  const server = http.createServer(async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host || `${config.host}:${config.port}`}`);
    try {
      if (req.method === "GET" && url.pathname === "/health") {
        sendJson(res, 200, { status: "ok", provider: "kiro", timestamp: new Date().toISOString() });
        return;
      }

      // 静态文件服务
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        await serveStaticFile(res, join(process.cwd(), "public", "index.html"));
        return;
      }
      
      if (req.method === "GET" && url.pathname.startsWith("/app.")) {
        await serveStaticFile(res, join(process.cwd(), "public", url.pathname));
        return;
      }

      if (url.pathname.startsWith("/admin/")) {
        if (resolveAdminToken(req) !== config.adminToken) {
          throw new AppError(401, "unauthorized", "Admin token is invalid or missing.");
        }

        if (req.method === "POST" && url.pathname === "/admin/auth/kiro/social/start") {
          sendJson(res, 200, await startSocialAuth(services, await readJsonBody(req)));
          return;
        }
        if (req.method === "POST" && url.pathname === "/admin/auth/kiro/builder-id/start") {
          sendJson(res, 200, await startBuilderIdAuth(services, await readJsonBody(req)));
          return;
        }
        if (req.method === "GET" && url.pathname.startsWith("/admin/auth/tasks/")) {
          const taskId = url.pathname.slice("/admin/auth/tasks/".length);
          sendJson(res, 200, getTask(services, taskId));
          return;
        }
        if (req.method === "GET" && url.pathname === "/admin/credentials/current") {
          sendJson(res, 200, { credential: await currentCredential(services) });
          return;
        }
        if (req.method === "POST" && url.pathname === "/admin/credentials/refresh") {
          sendJson(res, 200, { credential: await refreshCredential(services) });
          return;
        }
        if (req.method === "GET" && url.pathname === "/admin/usage") {
          const usage = await services.kiroClient.getUsageLimits();
          sendJson(res, 200, usage);
          return;
        }
        if (req.method === "POST" && url.pathname === "/admin/cloudflared/start") {
          if (!cloudflaredService) {
            throw new AppError(400, "cloudflared_disabled", "Cloudflared is not enabled");
          }
          const status = await cloudflaredService.start();
          sendJson(res, 200, status);
          return;
        }
        if (req.method === "POST" && url.pathname === "/admin/cloudflared/stop") {
          if (!cloudflaredService) {
            throw new AppError(400, "cloudflared_disabled", "Cloudflared is not enabled");
          }
          await cloudflaredService.stop();
          sendJson(res, 200, { success: true });
          return;
        }
        if (req.method === "GET" && url.pathname === "/admin/cloudflared/status") {
          if (!cloudflaredService) {
            throw new AppError(400, "cloudflared_disabled", "Cloudflared is not enabled");
          }
          const status = cloudflaredService.getStatus();
          sendJson(res, 200, status);
          return;
        }

        throw new AppError(404, "not_found", "Admin endpoint not found.");
      }

      if (url.pathname.startsWith("/v1/")) {
        if (getBearerToken(req) !== config.apiKey) {
          throw new AppError(401, "unauthorized", "API key is invalid or missing.");
        }

        if (req.method === "GET" && url.pathname === "/v1/models") {
          sendJson(res, 200, await buildModelsResponse(services.kiroClient));
          return;
        }

        if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
          const body = await readJsonBody<Record<string, unknown>>(req);
          const normalized = normalizeChatRequest(body);
          if (normalized.stream) {
            openSse(res);
            try {
              const includeUsage = typeof body.stream_options === "object" && body.stream_options !== null && (body.stream_options as Record<string, unknown>).include_usage === true;
              for await (const event of streamChatCompletion(services.kiroClient, normalized, includeUsage)) {
                writeSse(res, event);
              }
              endSse(res);
            } catch (streamError) {
              writeSse(res, { error: { message: streamError instanceof Error ? streamError.message : String(streamError) } });
              res.end();
            }
            return;
          }

          sendJson(res, 200, await buildChatCompletionResponse(services.kiroClient, normalized));
          return;
        }

        if (req.method === "POST" && url.pathname === "/v1/responses") {
          const body = await readJsonBody<Record<string, unknown>>(req);
          const normalized = normalizeResponsesRequest(body);
          if (normalized.stream) {
            openSse(res);
            try {
              for await (const event of streamResponses(services.kiroClient, normalized)) {
                writeSse(res, event);
              }
              endSse(res);
            } catch (streamError) {
              writeSse(res, { error: { message: streamError instanceof Error ? streamError.message : String(streamError) } });
              res.end();
            }
            return;
          }

          sendJson(res, 200, await buildResponsesResponse(services.kiroClient, normalized));
          return;
        }

        throw new AppError(404, "not_found", "API endpoint not found.");
      }

      throw new AppError(404, "not_found", "Endpoint not found.");
    } catch (error) {
      sendError(res, error);
    }
  });

  return { config, logger, services, server, cloudflaredService };
}




