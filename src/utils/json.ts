import type { KiroCredential } from "../types.js";

export function safeJsonParse<T>(value: string): T | null {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

export function repairJson(raw: string): string {
  return raw
    .replace(/,\s*([}\]])/g, "$1")
    .replace(/([{,]\s*)([A-Za-z0-9_]+)\s*:/g, '$1"$2":');
}

export function extractCredentialFields(raw: string): KiroCredential | null {
  const patterns: Record<keyof KiroCredential, RegExp> = {
    accessToken: /"accessToken"\s*:\s*"([^"]+)"/,
    refreshToken: /"refreshToken"\s*:\s*"([^"]+)"/,
    clientId: /"clientId"\s*:\s*"([^"]+)"/,
    clientSecret: /"clientSecret"\s*:\s*"([^"]+)"/,
    profileArn: /"profileArn"\s*:\s*"([^"]+)"/,
    expiresAt: /"expiresAt"\s*:\s*"([^"]+)"/,
    authMethod: /"authMethod"\s*:\s*"([^"]+)"/,
    region: /"region"\s*:\s*"([^"]+)"/,
    idcRegion: /"idcRegion"\s*:\s*"([^"]+)"/,
    startUrl: /"startUrl"\s*:\s*"([^"]+)"/,
    createdAt: /"createdAt"\s*:\s*"([^"]+)"/,
    updatedAt: /"updatedAt"\s*:\s*"([^"]+)"/,
  };

  const partial: KiroCredential = {};
  for (const [key, pattern] of Object.entries(patterns) as Array<[keyof KiroCredential, RegExp]>) {
    const match = raw.match(pattern);
    if (match?.[1]) {
      const candidate = match[1];
      if (typeof candidate === "string") {
        partial[key] = candidate as never;
      }
    }
  }

  if (!partial.refreshToken && !partial.accessToken) {
    return null;
  }

  return partial;
}
