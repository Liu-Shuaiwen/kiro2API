import type { KiroModelDefinition, OpenAIModelId } from "../types.js";

export const KIRO_MODELS: KiroModelDefinition[] = [
  { openAIId: "claude-haiku-4-5", kiroModelId: "claude-haiku-4.5", contextWindow: 200000 },
  { openAIId: "claude-opus-4-6", kiroModelId: "claude-opus-4.6", contextWindow: 1000000 },
  { openAIId: "claude-sonnet-4-6", kiroModelId: "claude-sonnet-4.6", contextWindow: 200000 },
  { openAIId: "claude-opus-4-5", kiroModelId: "claude-opus-4.5", contextWindow: 1000000 },
  { openAIId: "claude-opus-4-5-20251101", kiroModelId: "claude-opus-4.5", contextWindow: 1000000 },
  { openAIId: "claude-sonnet-4-5", kiroModelId: "claude-sonnet-4.5", contextWindow: 200000 },
  { openAIId: "claude-sonnet-4-5-20250929", kiroModelId: "claude-sonnet-4.5", contextWindow: 200000 },
  { openAIId: "claude-sonnet-4-20250514", kiroModelId: "claude-sonnet-4.5", contextWindow: 200000 },
  { openAIId: "claude-3-7-sonnet-20250219", kiroModelId: "claude-sonnet-4.5", contextWindow: 200000 }
];

const MODEL_MAP = new Map(KIRO_MODELS.map((model) => [model.openAIId, model]));

export function isSupportedModel(model: string): model is OpenAIModelId {
  return MODEL_MAP.has(model as OpenAIModelId);
}

export function resolveModelDefinition(model: string, fallback: OpenAIModelId = "claude-sonnet-4-5"): KiroModelDefinition {
  return MODEL_MAP.get((MODEL_MAP.has(model as OpenAIModelId) ? model : fallback) as OpenAIModelId) ?? KIRO_MODELS[5]!;
}
