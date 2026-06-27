# Fork maintenance (for future agents)

> **Read this before doing update/release work in this repo.**
> This is a **fork** of Theo's `pingdotgg/t3code` with one custom feature added.
> Your job, when asked to "update", is to pull Theo's latest changes **without
> losing the custom feature**, then rebuild the desktop app.

## What this fork adds

**Local models via Ollama**, surfaced through the **OpenCode** provider. When
the user enables *Settings → OpenCode → Local models (Ollama)*, the server
detects models installed in a local Ollama daemon and injects them into the
OpenCode runtime config so they appear in the model picker as `ollama/<model>`
(e.g. `ollama/gemma4:latest`) and run fully locally.

How it works (one injection point): T3 Code launches the OpenCode server with
`OPENCODE_CONFIG_CONTENT` (see `apps/server/src/provider/opencodeRuntime.ts`,
which otherwise forces `{}`). The feature resolves an Ollama provider config and
passes it through that env var.

### Files the feature touches

New:
- `apps/server/src/provider/openCodeLocalProvider.ts` — pure config builder +
  Ollama probe (`/api/tags` + `/api/show` for capabilities). The unit-tested core.
- `apps/server/src/provider/openCodeLocalProvider.test.ts`
- `docs/providers/opencode.md` — user-facing guide.

Modified:
- `packages/contracts/src/settings.ts` — adds `enableOllama` + `ollamaBaseUrl`
  to `OpenCodeSettings` and its patch schema. (UI auto-renders from the schema.)
- `apps/server/src/provider/Drivers/OpenCodeDriver.ts` — resolves the config once
  per instance (with `HttpClient`) and threads it to the three consumers below.
- `apps/server/src/provider/Layers/OpenCodeAdapter.ts` — session server uses it.
- `apps/server/src/provider/Layers/OpenCodeProvider.ts` — status/snapshot uses it.
- `apps/server/src/textGeneration/OpenCodeTextGeneration.ts` — text-gen uses it.
- `apps/server/src/provider/opencodeRuntime.ts` — `start/connect…Server` accept
  an optional `configContent` (defaults to the empty config).
- Plus test fixtures: `OpenCodeProvider.test.ts`,
  `ProviderInstanceRegistryLive.test.ts`, `serverSettings.test.ts`.

**Conflict resolution tip:** during a rebase, conflicts will almost always be in
the modified files above. Keep both sides: upstream's changes *and* the
`configContent` threading / new settings fields. The new files are purely
additive (take "ours").

## Branch model

- `main` — kept as a **clean mirror of `upstream/main`** (Theo's repo). Do not
  put fork changes here; it exists so rebases stay clean.
- `feat/local-models` — `main` + the feature + this tooling. This is the branch
  you build and install from.
- `origin` = the user's fork `RyanTL/t3code`. `upstream` = `pingdotgg/t3code`.

## Updating from upstream

Preferred: run the script (handles remotes, rebase, deps, typecheck, rebuild):

```bash
scripts/update-from-upstream.sh            # full update + rebuild .dmg
scripts/update-from-upstream.sh --no-build # just update the branch
```

Manual equivalent:

```bash
export PATH="/opt/homebrew/bin:$PATH"      # see toolchain note below
git remote add upstream https://github.com/pingdotgg/t3code.git  # once
git fetch upstream
git checkout feat/local-models
git rebase upstream/main                    # resolve conflicts if any
vp i
vp run dist:desktop:dmg:arm64
```

## Toolchain gotchas on this machine

- **Node:** two installs exist. `/opt/homebrew/bin/node` is v25 (use this);
  `/usr/local/bin/node` is v20 and **breaks `vp`** (`styleText` SyntaxError).
  Always `export PATH="/opt/homebrew/bin:$PATH"` first.
- **`vp`:** install with `npm i -g vite-plus@0.2.1` (the `curl https://vite.plus`
  installer is blocked by the sandbox). Provides `vp`, `oxlint`, `oxfmt`.
- **`typescript`:** the production `.dmg` build generates `.d.ts` and needs
  `typescript` resolvable by the global `vp`. Install once: `npm i -g typescript@6.0.3`.
- **Tests:** `vp test` is broken in this environment (every test file fails at
  collection: `Cannot read properties of undefined (reading 'config')`). Rely on
  **`vp run --filter <pkg> typecheck`** (and CI) instead. To smoke-test the
  feature, run a small Effect script (see git history of `verify-ollama.ts`, a
  throwaway that drove `resolveOpenCodeConfigContent` + `checkOpenCodeProviderStatus`).

## Rebuilding & installing the desktop app

```bash
export PATH="/opt/homebrew/bin:$PATH"
vp run dist:desktop:dmg:arm64        # → release/T3-Code-<ver>-arm64.dmg
```

The app is an **ad-hoc-signed local build with no update feed**, so it will
**not** auto-update (it won't get overwritten by Theo's official release, and it
won't pull his fixes — that's what this script is for). To install: quit T3 Code,
open the `.dmg`, drag the app into `/Applications` (replace), and on first launch
right-click → Open (Gatekeeper) or `xattr -cr "/Applications/T3 Code (Alpha).app"`.

## Runtime prerequisites for the feature

- `opencode` CLI installed and on PATH (`npm i -g opencode-ai`).
- Ollama running (`http://localhost:11434`) with at least one **tool-capable**
  model pulled (e.g. `gemma4`, `qwen2.5-coder`, `llama3.1`). Tool-less models
  like `gemma3:4b` appear but error on tool use — the feature detects this from
  Ollama's `/api/show` capabilities.
- The OpenCode provider detects Ollama **when its instance is created**, so if
  Ollama starts after the app (or the toggle was just flipped), restart T3 Code
  or toggle the setting off/on to re-detect.
