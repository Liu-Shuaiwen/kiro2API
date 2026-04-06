import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { promises as fsp } from "node:fs";
import type { AppConfig, CredentialStoreLike, CredentialSummary, KiroCredential, LoadedCredential } from "../types.js";
import { extractCredentialFields, repairJson, safeJsonParse } from "../utils/json.js";
import { Logger } from "../logger.js";

function mergeMissing(primary: KiroCredential, fallback: KiroCredential): KiroCredential {
  const merged: KiroCredential = { ...primary };
  for (const [key, value] of Object.entries(fallback) as Array<[keyof KiroCredential, string | undefined]>) {
    if (merged[key] === undefined && value !== undefined) {
      merged[key] = value as never;
    }
  }
  return merged;
}

export class CredentialStore implements CredentialStoreLike {
  constructor(
    private readonly config: AppConfig,
    private readonly logger: Logger,
  ) {}

  async loadCurrentCredential(): Promise<LoadedCredential | null> {
    if (this.config.explicitCredentialFile) {
      const loaded = await this.loadFromFile(this.config.explicitCredentialFile, "explicit-file");
      if (loaded) {
        return loaded;
      }
    }

    if (this.config.credentialBase64) {
      const decoded = Buffer.from(this.config.credentialBase64, "base64").toString("utf8");
      const parsed = this.parseCredential(decoded);
      if (parsed) {
        return { credential: parsed, source: "base64" };
      }
    }

    const discoveryPaths = [
      this.config.defaultCredentialFile,
      path.join(os.homedir(), ".aws", "sso", "cache", "kiro-auth-token.json"),
      path.join(os.homedir(), ".kiro", "oauth_creds.json"),
    ];

    for (const candidate of [...new Set(discoveryPaths)]) {
      const loaded = await this.loadFromFile(candidate, "discovered");
      if (loaded) {
        return loaded;
      }
    }

    return null;
  }

  async saveCredential(credential: KiroCredential): Promise<LoadedCredential> {
    const targetPath = this.config.explicitCredentialFile || this.config.defaultCredentialFile;
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });

    const existing = await this.loadFromFile(targetPath, "saved");
    const now = new Date().toISOString();
    const merged: KiroCredential = {
      ...(existing?.credential ?? {}),
      ...credential,
      createdAt: existing?.credential.createdAt ?? now,
      updatedAt: now,
    };

    await fsp.writeFile(targetPath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
    return { credential: merged, path: targetPath, source: "saved" };
  }

  async summarizeCurrentCredential(): Promise<CredentialSummary | null> {
    const loaded = await this.loadCurrentCredential();
    if (!loaded) {
      return null;
    }

    return {
      path: loaded.path,
      source: loaded.source,
      authMethod: loaded.credential.authMethod,
      expiresAt: loaded.credential.expiresAt,
      region: loaded.credential.region,
      idcRegion: loaded.credential.idcRegion,
      profileArn: loaded.credential.profileArn,
      hasAccessToken: Boolean(loaded.credential.accessToken),
      hasRefreshToken: Boolean(loaded.credential.refreshToken),
      hasClientId: Boolean(loaded.credential.clientId),
      hasClientSecret: Boolean(loaded.credential.clientSecret),
    };
  }

  private async loadFromFile(filePath: string, source: LoadedCredential["source"]): Promise<LoadedCredential | null> {
    if (!fs.existsSync(filePath)) {
      return null;
    }

    const raw = await fsp.readFile(filePath, "utf8");
    const primary = this.parseCredential(raw);
    if (!primary) {
      return null;
    }

    let merged = primary;
    const directory = path.dirname(filePath);
    const baseName = path.basename(filePath);
    try {
      const entries = await fsp.readdir(directory);
      for (const entry of entries) {
        if (!entry.endsWith(".json") || entry === baseName) {
          continue;
        }
        const siblingPath = path.join(directory, entry);
        const siblingRaw = await fsp.readFile(siblingPath, "utf8");
        const sibling = this.parseCredential(siblingRaw);
        if (sibling) {
          merged = mergeMissing(merged, sibling);
        }
      }
    } catch (error) {
      this.logger.debug("Failed to merge sibling credential files.", error);
    }

    return { credential: merged, path: filePath, source };
  }

  private parseCredential(raw: string): KiroCredential | null {
    const parsedDirect = safeJsonParse<KiroCredential>(raw);
    if (parsedDirect) {
      return parsedDirect;
    }

    const repaired = safeJsonParse<KiroCredential>(repairJson(raw));
    if (repaired) {
      return repaired;
    }

    return extractCredentialFields(raw);
  }
}
