/**
 * Local-model (Ollama) support for the OpenCode provider.
 *
 * T3 Code launches the OpenCode server with `OPENCODE_CONFIG_CONTENT` so it
 * fully controls OpenCode's runtime config (see {@link ./opencodeRuntime.ts}).
 * When the OpenCode provider has `enableOllama` turned on, this module builds
 * a config that registers a local Ollama server as an OpenAI-compatible
 * provider named `ollama`, enumerating the models currently installed in
 * Ollama. OpenCode then reports those models via `provider.list`, so they flow
 * into T3 Code's model picker as `ollama/<model>` with no further setup.
 *
 * The config builder is pure and unit-tested; the only IO is a best-effort
 * query against the local Ollama HTTP API. Any failure degrades to the empty
 * OpenCode config (`{}`) — exactly the behavior when local models are disabled
 * — so a stopped Ollama daemon never breaks the OpenCode provider.
 *
 * @module provider/openCodeLocalProvider
 */
import type { OpenCodeSettings } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/unstable/http";

/** OpenCode config content used when there is nothing to inject. */
export const OPENCODE_EMPTY_CONFIG_CONTENT = "{}";

/** Default Ollama endpoint used when no URL is configured. */
export const DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434";

/**
 * The npm package OpenCode loads for a generic OpenAI-compatible endpoint.
 * Ollama exposes an OpenAI-compatible API under `/v1`, so this driver is the
 * supported way to register it as a custom provider.
 */
const OPENAI_COMPATIBLE_NPM = "@ai-sdk/openai-compatible";

const OLLAMA_PROVIDER_ID = "ollama";
const OLLAMA_PROVIDER_NAME = "Ollama (local)";
const OLLAMA_API_TIMEOUT_MS = 2_000;
const MAX_OLLAMA_OUTPUT_TOKENS = 8_192;

const encodeConfigJson = Schema.encodeUnknownSync(Schema.UnknownFromJsonString);

/** Capability summary for a single locally-installed Ollama model. */
export interface OllamaModelInfo {
  readonly id: string;
  readonly supportsTools: boolean;
  readonly supportsReasoning: boolean;
  readonly contextLength?: number | undefined;
}

/**
 * Normalize a user-entered Ollama base URL to an origin without a trailing
 * slash. Empty / whitespace input falls back to {@link DEFAULT_OLLAMA_BASE_URL}.
 */
export function normalizeOllamaBaseUrl(input: string | undefined): string {
  const trimmed = input?.trim();
  if (!trimmed) return DEFAULT_OLLAMA_BASE_URL;
  return trimmed.replace(/\/+$/, "");
}

/**
 * Build the `OPENCODE_CONFIG_CONTENT` JSON string registering the Ollama
 * provider and the given models. Returns the empty config when there are no
 * models, so callers can pass the result straight through to the runtime.
 *
 * Pure: no IO, deterministic output. This is the unit-tested core.
 */
export function buildOpenCodeOllamaConfigContent(input: {
  readonly baseUrl: string;
  readonly models: ReadonlyArray<OllamaModelInfo>;
}): string {
  const baseUrl = normalizeOllamaBaseUrl(input.baseUrl);
  const models: Record<string, Record<string, unknown>> = {};
  for (const model of input.models) {
    const id = model.id.trim();
    if (id.length === 0) continue;
    models[id] = {
      name: id,
      tool_call: model.supportsTools,
      reasoning: model.supportsReasoning,
      ...(model.contextLength && model.contextLength > 0
        ? {
            limit: {
              context: model.contextLength,
              output: Math.min(model.contextLength, MAX_OLLAMA_OUTPUT_TOKENS),
            },
          }
        : {}),
    };
  }

  if (Object.keys(models).length === 0) {
    return OPENCODE_EMPTY_CONFIG_CONTENT;
  }

  return encodeConfigJson({
    provider: {
      [OLLAMA_PROVIDER_ID]: {
        npm: OPENAI_COMPATIBLE_NPM,
        name: OLLAMA_PROVIDER_NAME,
        // Ollama ignores the key but @ai-sdk/openai-compatible requires a
        // non-empty value, and OpenCode only treats a provider as "connected"
        // once it carries credentials.
        options: { baseURL: `${baseUrl}/v1`, apiKey: "ollama" },
        models,
      },
    },
  });
}

const OllamaTagsResponse = Schema.Struct({
  models: Schema.optional(
    Schema.Array(
      Schema.Struct({
        model: Schema.optional(Schema.String),
        name: Schema.optional(Schema.String),
      }),
    ),
  ),
});

const OllamaShowResponse = Schema.Struct({
  capabilities: Schema.optional(Schema.Array(Schema.String)),
  model_info: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});

const decodeTags = Schema.decodeUnknownEffect(OllamaTagsResponse);
const decodeShow = Schema.decodeUnknownEffect(OllamaShowResponse);

function pickContextLength(
  modelInfo: Readonly<Record<string, unknown>> | undefined,
): number | undefined {
  if (!modelInfo) return undefined;
  for (const [key, value] of Object.entries(modelInfo)) {
    if (key.endsWith(".context_length") && typeof value === "number" && value > 0) {
      return value;
    }
  }
  return undefined;
}

const requestOllamaJson = <A>(
  request: HttpClientRequest.HttpClientRequest,
  decode: (value: unknown) => Effect.Effect<A, unknown>,
): Effect.Effect<A | null, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client
      .execute(request.pipe(HttpClientRequest.setHeader("accept", "application/json")))
      .pipe(
        Effect.timeoutOption(OLLAMA_API_TIMEOUT_MS),
        Effect.orElseSucceed(() => Option.none()),
      );
    if (Option.isNone(response)) return null;
    const httpResponse = response.value;
    if (httpResponse.status < 200 || httpResponse.status >= 300) return null;
    return yield* httpResponse.json.pipe(
      Effect.flatMap(decode),
      Effect.orElseSucceed(() => null),
    );
  });

/**
 * Query the local Ollama daemon for its installed models and each model's
 * capabilities (tool calling, reasoning, context length). Best-effort: a
 * stopped or unreachable daemon yields an empty list rather than an error.
 */
export const fetchOllamaModels = (
  baseUrl: string,
): Effect.Effect<ReadonlyArray<OllamaModelInfo>, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const origin = normalizeOllamaBaseUrl(baseUrl);
    const tags = yield* requestOllamaJson(HttpClientRequest.get(`${origin}/api/tags`), decodeTags);
    const ids = (tags?.models ?? [])
      .map((entry) => (entry.model ?? entry.name ?? "").trim())
      .filter((id) => id.length > 0);
    if (ids.length === 0) return [];

    return yield* Effect.forEach(
      ids,
      (id) =>
        requestOllamaJson(
          HttpClientRequest.post(`${origin}/api/show`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ model: id }),
          ),
          decodeShow,
        ).pipe(
          Effect.map((show): OllamaModelInfo => {
            const capabilities = new Set(show?.capabilities ?? []);
            return {
              id,
              supportsTools: capabilities.has("tools"),
              supportsReasoning: capabilities.has("thinking"),
              contextLength: pickContextLength(show?.model_info),
            };
          }),
        ),
      { concurrency: 4 },
    );
  });

/**
 * Resolve the `OPENCODE_CONFIG_CONTENT` for an OpenCode instance. Returns the
 * empty config unless local models are enabled, in which case it injects the
 * detected Ollama models. Never fails — a missing Ollama degrades to `{}`.
 */
export const resolveOpenCodeConfigContent = (
  settings: OpenCodeSettings,
): Effect.Effect<string, never, HttpClient.HttpClient> =>
  settings.enableOllama
    ? fetchOllamaModels(settings.ollamaBaseUrl).pipe(
        Effect.map((models) =>
          buildOpenCodeOllamaConfigContent({ baseUrl: settings.ollamaBaseUrl, models }),
        ),
      )
    : Effect.succeed(OPENCODE_EMPTY_CONFIG_CONTENT);
