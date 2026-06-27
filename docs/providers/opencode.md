# OpenCode

This guide is for people who want to run **local models** (via [Ollama](https://ollama.com)) inside
T3 Code through the OpenCode provider.

OpenCode is a coding agent that can drive many model backends. T3 Code uses it as the bridge to local
models: when you enable local models, T3 Code points OpenCode at your running Ollama server and every
installed model shows up in the model picker as `ollama/<model>`.

## Prerequisites

1. Install OpenCode and make sure `opencode --version` works.

   ```bash
   npm install -g opencode-ai
   ```

2. Install [Ollama](https://ollama.com), start it, and pull at least one model:

   ```bash
   ollama pull gemma4          # tool-capable, works as a full coding agent
   ollama pull qwen2.5-coder   # another good local coding model
   ```

   Confirm the daemon is up: `curl http://localhost:11434/api/tags`.

## Enable Local Models

In T3 Code **Settings → OpenCode**:

```text
Local models (Ollama):  on
Ollama URL:             empty   (defaults to http://localhost:11434)
```

That's it. T3 Code queries Ollama for the models you have installed, detects each model's
capabilities (tool calling, reasoning, context length), and registers them with OpenCode. Reopen the
model picker and you'll see entries like:

```text
ollama/gemma4:latest
ollama/qwen2.5-coder:latest
```

Select one and start a thread as usual.

If you pull a new model in Ollama after enabling this, toggle **Local models (Ollama)** off and on
again (or restart T3 Code) so the new model is picked up.

## A Note On Tool Support

T3 Code (through OpenCode) is an *agentic* coding tool: it expects the model to call tools (read /
write files, run commands). Local models differ:

- **Tool-capable models** (e.g. `gemma4`, `qwen2.5-coder`, `llama3.1`) work as full coding agents.
- **Models without tool support** (e.g. `gemma3:4b`) still appear in the picker and are marked as
  non-tool models, but they will error the moment the agent tries to use a tool. Prefer a
  tool-capable model for real work.

T3 Code reads each model's capabilities from Ollama automatically, so this is informational — you
don't have to configure it.

## Using A Remote OpenCode Server Instead

If you point the OpenCode provider at an external `Server URL`, T3 Code connects to that server and
does **not** inject the local Ollama config — configure providers on that server directly. The local
models toggle only applies when T3 Code spawns OpenCode for you.
