import { AppError } from "../errors.js";
import type { AppServices } from "../types.js";

function normalizeProvider(raw: unknown): "Google" | "Github" {
  if (typeof raw !== "string") {
    return "Google";
  }
  const lower = raw.toLowerCase();
  if (lower === "github") {
    return "Github";
  }
  return "Google";
}

export async function startSocialAuth(services: AppServices, body: unknown) {
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  return await services.oauthService.startSocialAuth({ provider: normalizeProvider(payload.provider) });
}

export async function startBuilderIdAuth(services: AppServices, body: unknown) {
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const startUrl = typeof payload.startUrl === "string" ? payload.startUrl : undefined;
  return await services.oauthService.startBuilderIdAuth({ startUrl });
}

export async function refreshCredential(services: AppServices) {
  await services.oauthService.refreshCurrentCredential();
  return await services.credentialStore.summarizeCurrentCredential();
}

export async function currentCredential(services: AppServices) {
  return await services.credentialStore.summarizeCurrentCredential();
}

export function getTask(services: AppServices, taskId: string) {
  const task = services.oauthService.getTask(taskId);
  if (!task) {
    throw new AppError(404, "task_not_found", `OAuth task ${taskId} was not found.`);
  }
  return task;
}
