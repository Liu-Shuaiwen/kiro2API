import type { KiroModelDefinition, OpenAIModelId } from "../types.js";

export const KIRO_MODELS: KiroModelDefinition[] = [
  // Claude 系列
  { openAIId: "claude-haiku-4-5", kiroModelId: "claude-haiku-4.5", contextWindow: 200000 },
  { openAIId: "claude-opus-4-6", kiroModelId: "claude-opus-4.6", contextWindow: 1000000 },
  { openAIId: "claude-sonnet-4-6", kiroModelId: "claude-sonnet-4.6", contextWindow: 200000 },
  { openAIId: "claude-opus-4-5", kiroModelId: "claude-opus-4.5", contextWindow: 1000000 },
  { openAIId: "claude-opus-4-5-20251101", kiroModelId: "claude-opus-4.5", contextWindow: 1000000 },
  { openAIId: "claude-sonnet-4-5", kiroModelId: "claude-sonnet-4.5", contextWindow: 200000 },
  { openAIId: "claude-sonnet-4-5-20250929", kiroModelId: "claude-sonnet-4.5", contextWindow: 200000 },
  { openAIId: "claude-sonnet-4-20250514", kiroModelId: "claude-sonnet-4.5", contextWindow: 200000 },
  { openAIId: "claude-3-7-sonnet-20250219", kiroModelId: "claude-sonnet-4.5", contextWindow: 200000 },
  
  // DeepSeek 系列
  { openAIId: "deepseek-v3-2", kiroModelId: "deepseek-v3.2", contextWindow: 128000 },
  
  // MiniMax 系列
  { openAIId: "minimax-m2-5", kiroModelId: "minimax-m2.5", contextWindow: 128000 },
  { openAIId: "minimax-m2-1", kiroModelId: "minimax-m2.1", contextWindow: 128000 },
  
  // GLM 系列
  { openAIId: "glm-5", kiroModelId: "glm-5", contextWindow: 128000 },
  
  // Qwen 系列
  { openAIId: "qwen3-coder-next", kiroModelId: "qwen3-coder-next", contextWindow: 128000 }
];

const MODEL_MAP = new Map(KIRO_MODELS.map((model) => [model.openAIId, model]));

export function isSupportedModel(model: string): model is OpenAIModelId {
  return MODEL_MAP.has(model as OpenAIModelId);
}

export function resolveModelDefinition(model: string, fallback: OpenAIModelId = "claude-sonnet-4-5"): KiroModelDefinition {
  return MODEL_MAP.get((MODEL_MAP.has(model as OpenAIModelId) ? model : fallback) as OpenAIModelId) ?? KIRO_MODELS[5]!;
}
