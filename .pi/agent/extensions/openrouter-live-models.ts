const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const PI_CATALOG_URL =
  "https://pi.dev/api/models/providers/openrouter?types=chat,image,classifier";
const REQUEST_TIMEOUT_MS = 15_000;

function credentialKey(credential: any): string | undefined {
  if (!credential) return undefined;
  return credential.type === "oauth" ? credential.access : credential.key;
}

function pricePerMillion(value: unknown): number {
  const parsed = typeof value === "string" ? Number(value) : 0;
  return Number.isFinite(parsed) ? parsed * 1_000_000 : 0;
}

function modelCost(pricing: any) {
  return {
    input: pricePerMillion(pricing?.prompt),
    output: pricePerMillion(pricing?.completion),
    cacheRead: pricePerMillion(pricing?.input_cache_read),
    cacheWrite: pricePerMillion(pricing?.input_cache_write),
  };
}

function isChatModel(model: any): boolean {
  return model.type === undefined || model.type === "chat";
}

function supportsTextOutput(model: any): boolean {
  const outputs = model.architecture?.output_modalities;
  return !Array.isArray(outputs) || outputs.includes("text");
}

// Pi sends maxTokens as max_tokens on every request, and OpenRouter reserves credit for all of it.
// Provider ceilings like 943,718 (gemini-4-carbon) caused 402s on 2026-11-19; cap at a working size.
const MAX_OUTPUT_TOKENS = 65_536;
function capOutput(tokens: unknown): number {
  const n = typeof tokens === "number" && Number.isFinite(tokens) && tokens > 0 ? tokens : 16_384;
  return Math.min(n, MAX_OUTPUT_TOKENS);
}

// ":batch" variants only work on the batch API; chat/completions returns 404 for them.
function isBatchOnly(id: unknown): boolean {
  return typeof id === "string" && id.endsWith(":batch");
}

function liveChatModel(model: any) {
  const contextWindow =
    model.top_provider?.context_length || model.context_length || 131_072;
  const maxTokens =
    capOutput(model.top_provider?.max_completion_tokens || Math.min(contextWindow, 16_384));
  const inputs = Array.isArray(model.architecture?.input_modalities)
    ? model.architecture.input_modalities
    : ["text"];

  return {
    provider: "openrouter",
    id: model.id,
    name: model.name || model.id,
    api: "openai-completions",
    baseUrl: OPENROUTER_BASE_URL,
    reasoning:
      model.supported_parameters?.includes("reasoning") ||
      model.supported_parameters?.includes("include_reasoning") ||
      false,
    input: inputs.includes("image") ? ["text", "image"] : ["text"],
    cost: modelCost(model.pricing),
    contextWindow,
    maxTokens,
  };
}

export default function (pi: any) {
  pi.registerProvider("openrouter", {
    async refreshModels(context: any) {
      if (!context.allowNetwork || context.signal.aborted) return undefined as any;

      const key = credentialKey(context.credential);
      if (!key) return undefined as any;

      const signal = AbortSignal.any([
        context.signal,
        AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ]);

      const [catalogResponse, userResponse] = await Promise.all([
        fetch(PI_CATALOG_URL, {
          headers: { accept: "application/json" },
          signal,
        }),
        fetch(`${(context.baseUrl || OPENROUTER_BASE_URL).replace(/\/+$/, "")}/models/user`, {
          headers: {
            accept: "application/json",
            authorization: `Bearer ${key}`,
          },
          signal,
        }),
      ]);

      if (!catalogResponse.ok) {
        throw new Error(`Pi OpenRouter catalog request failed: ${catalogResponse.status}`);
      }
      if (!userResponse.ok) {
        throw new Error(`OpenRouter model list request failed: ${userResponse.status}`);
      }

      const catalogBody = await catalogResponse.json();
      const userBody = await userResponse.json();
      const catalog = Array.isArray(catalogBody)
        ? catalogBody
        : Array.isArray(catalogBody?.models)
          ? catalogBody.models
          : Object.values(catalogBody || {});
      const userModels = Array.isArray(userBody?.data) ? userBody.data : [];
      const userById = new Map(userModels.map((model: any) => [model.id, model]));

      const models = catalog.flatMap((model: any) => {
        if (!isChatModel(model)) return [model];
        const live = userById.get(model.id) as any;
        if (!live || isBatchOnly(model.id)) return [];
        return [{
          ...model,
          contextWindow:
            live.top_provider?.context_length ||
            live.context_length ||
            model.contextWindow,
          maxTokens:
            capOutput(live.top_provider?.max_completion_tokens || model.maxTokens),
          cost: live.pricing ? modelCost(live.pricing) : model.cost,
        }];
      });

      const knownIds = new Set(models.map((model: any) => model.id));
      for (const model of userModels) {
        if (!knownIds.has(model.id) && !isBatchOnly(model.id) && supportsTextOutput(model)) {
          models.push(liveChatModel(model));
          knownIds.add(model.id);
        }
      }

      await context.publish({
        persist: { models, checkedAt: Date.now() },
      });
      return models;
    },
  });
}
