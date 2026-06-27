import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  buildOpenCodeOllamaConfigContent,
  normalizeOllamaBaseUrl,
  OPENCODE_EMPTY_CONFIG_CONTENT,
} from "./openCodeLocalProvider.ts";

const decodeJson = Schema.decodeUnknownSync(Schema.UnknownFromJsonString);

interface ParsedOllamaConfig {
  readonly provider: {
    readonly ollama: {
      readonly npm: string;
      readonly name: string;
      readonly options: { readonly baseURL: string; readonly apiKey: string };
      readonly models: Record<
        string,
        {
          readonly name: string;
          readonly tool_call: boolean;
          readonly reasoning: boolean;
          readonly limit?: { readonly context: number; readonly output: number };
        }
      >;
    };
  };
}

const parseConfig = (json: string): ParsedOllamaConfig => decodeJson(json) as ParsedOllamaConfig;

describe("normalizeOllamaBaseUrl", () => {
  it("defaults blank input to localhost", () => {
    expect(normalizeOllamaBaseUrl(undefined)).toBe("http://localhost:11434");
    expect(normalizeOllamaBaseUrl("   ")).toBe("http://localhost:11434");
  });

  it("strips trailing slashes", () => {
    expect(normalizeOllamaBaseUrl("http://localhost:11434/")).toBe("http://localhost:11434");
    expect(normalizeOllamaBaseUrl(" http://host:1/// ")).toBe("http://host:1");
  });
});

describe("buildOpenCodeOllamaConfigContent", () => {
  it("returns the empty config when there are no models", () => {
    expect(buildOpenCodeOllamaConfigContent({ baseUrl: "", models: [] })).toBe(
      OPENCODE_EMPTY_CONFIG_CONTENT,
    );
  });

  it("registers an OpenAI-compatible ollama provider with the v1 endpoint", () => {
    const config = parseConfig(
      buildOpenCodeOllamaConfigContent({
        baseUrl: "http://localhost:11434",
        models: [{ id: "gemma4:latest", supportsTools: true, supportsReasoning: true }],
      }),
    );
    const ollama = config.provider.ollama;
    expect(ollama.npm).toBe("@ai-sdk/openai-compatible");
    expect(ollama.options.baseURL).toBe("http://localhost:11434/v1");
    expect(typeof ollama.options.apiKey).toBe("string");
    expect(ollama.models["gemma4:latest"]).toEqual({
      name: "gemma4:latest",
      tool_call: true,
      reasoning: true,
    });
  });

  it("maps capabilities and context limits per model", () => {
    const config = parseConfig(
      buildOpenCodeOllamaConfigContent({
        baseUrl: "http://localhost:11434/",
        models: [
          { id: "gemma3:4b", supportsTools: false, supportsReasoning: false, contextLength: 4096 },
        ],
      }),
    );
    const model = config.provider.ollama.models["gemma3:4b"]!;
    expect(model.tool_call).toBe(false);
    expect(model.reasoning).toBe(false);
    expect(model.limit).toEqual({ context: 4096, output: 4096 });
  });

  it("caps the output limit at 8192 for large context windows", () => {
    const config = parseConfig(
      buildOpenCodeOllamaConfigContent({
        baseUrl: "http://localhost:11434",
        models: [
          { id: "big:model", supportsTools: true, supportsReasoning: false, contextLength: 131072 },
        ],
      }),
    );
    expect(config.provider.ollama.models["big:model"]!.limit).toEqual({
      context: 131072,
      output: 8192,
    });
  });

  it("skips blank model ids and degrades to empty config", () => {
    expect(
      buildOpenCodeOllamaConfigContent({
        baseUrl: "http://localhost:11434",
        models: [{ id: "   ", supportsTools: true, supportsReasoning: false }],
      }),
    ).toBe(OPENCODE_EMPTY_CONFIG_CONTENT);
  });
});
