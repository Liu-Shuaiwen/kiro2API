import type { KiroClientLike } from "../types.js";

export async function buildModelsResponse(client: KiroClientLike) {
  const models = await client.listModels();
  return {
    object: "list",
    data: models.map((model) => ({
      id: model.openAIId,
      object: "model",
      created: 0,
      owned_by: "kiro",
      context_window: model.contextWindow,
    })),
  };
}
