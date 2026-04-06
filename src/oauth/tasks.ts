import { randomUUID } from "node:crypto";
import type { OAuthTaskRecord, OAuthTaskType } from "../types.js";

export class OAuthTaskStore {
  private readonly tasks = new Map<string, OAuthTaskRecord>();

  create(type: OAuthTaskType, initial: Partial<OAuthTaskRecord> = {}): OAuthTaskRecord {
    const now = new Date().toISOString();
    const task: OAuthTaskRecord = {
      id: initial.id || `task_${randomUUID().replace(/-/g, "")}`,
      type,
      status: initial.status || "waiting",
      createdAt: now,
      updatedAt: now,
      ...initial,
    };
    this.tasks.set(task.id, task);
    return task;
  }

  update(taskId: string, patch: Partial<OAuthTaskRecord>): OAuthTaskRecord | null {
    const existing = this.tasks.get(taskId);
    if (!existing) {
      return null;
    }
    const updated: OAuthTaskRecord = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.tasks.set(taskId, updated);
    return updated;
  }

  get(taskId: string): OAuthTaskRecord | null {
    return this.tasks.get(taskId) || null;
  }
}
