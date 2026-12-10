# Rirei

Pick up a Claude Code task in Codex. Rirei reads the saved session and lets you
review the instructions and Git changes before switching in the same checkout.

## Quick start with Claude recovery

Install the [CLI prerelease](https://github.com/taichizzz/rirei/releases/tag/v0.1.0-alpha.6.0).
You'll need Node.js 22.12 or newer, Git, a saved Claude Code session, and a signed-in Codex CLI.

1. Stop Claude Code and open a terminal in the Git checkout where it was working.
2. Preview the recovered instructions, branch, and changed files.

   ```sh
   relay switch codex --from claude --preview
   ```

3. Run the switch and approve the handoff to let Codex continue.

   ```sh
   relay switch codex --from claude
   ```

If more than one session matches, the interactive switch lets you pick one.
Use `--session <id>` for a preview of a specific session. Rirei sets up the
task after approval. See the [recovery command reference](docs/cli-reference.md#relay-switch-codex---from-claude)
for partial history and explicit session selection.

## Motivation

Many students already have access to Claude, ChatGPT, Gemini, or another AI subscription through a personal or school plan, but cannot afford large API bills. When one coding agent reaches its usage limit, moving to another means explaining the task again and rebuilding its context. That is tedious, and missing details can leave the next agent confused about the work.

Rirei keeps one coding task alive across the officially installed provider CLIs you already use. It preserves project state, decisions, failed approaches, tests, and next steps in a compact provider-independent handoff, so you can switch to another available agent without starting over.

Rirei does not bypass provider limits, combine quotas, or convert subscriptions into API credentials. Each provider CLI remains responsible for its own authentication, billing, and usage policy. Concurrent multi-agent orchestration is also available as an advanced workflow: Rirei gives agents isolated Git worktrees and durable local messaging so they can work safely without overwriting one another.

`relay` is Rirei's scriptable orchestration engine and CLI. Rirei provides both an Electron desktop app on macOS and an interactive cross-platform TUI dashboard (`relay tui`) for Windows Terminal, macOS, and Linux.

Rirei is pre-release software. Review [Security](docs/security.md) and [Publication](docs/publication.md) before distributing builds.

## Quick Start (TUI Dashboard)

The [alpha.6.0 GitHub prerelease](https://github.com/taichizzz/rirei/releases/tag/v0.1.0-alpha.6.0)
includes a compiled CLI tarball and PowerShell installer. See the
[alpha.6.0 update notes](docs/release-0.1.0-alpha.6.0.md) for what changed and how to upgrade.
Follow [Windows installation](docs/windows-install.md#guided-powershell-installer) to install
the downloaded package without cloning or building. Node.js 22.12+ and Git are required;
the installer offers to install missing prerequisites with WinGet.

Once the package is published to npm, registry installation is also available:

```powershell
npm.cmd install --global @taichizzz/rirei@alpha
relay.cmd tui "C:\Projects\my-app"
```

First launch guides project initialization, task creation, and provider setup. Existing active
tasks open directly. See [Windows installation](docs/windows-install.md) for the PowerShell
installer, prerequisites, updates, and removal. macOS/Linux terminals use the same `relay tui`
command.

## What relaying means

Rirei does not transfer a live conversation from one provider to another. It relays the work:

1. `relay start` records the task and Git baseline.
2. `relay run <provider>` launches that provider's official CLI in the selected working tree.
3. `relay note` records short decisions, failed approaches, blockers, questions, and next
   actions with declared provenance and a Git freshness anchor.
4. Checkpoints save bounded local Git metadata and patches without committing anything.
5. `relay switch <provider>` creates a checkpoint, renders a compact handoff from structured
   notes, verified Git facts, and timestamped test history, then launches after a preview.
6. The new provider sees the same files plus the handoff summary. Authentication, hidden
   reasoning, and provider conversation history stay with the original provider.

This makes Rirei closer to a **local control plane and durable harness** than an AI agent itself. It does not choose architecture, write code, or call model APIs on its own.

## Token and cost model

Rirei itself consumes no model tokens and has no provider backend. The official CLI it launches uses your existing subscription or API billing exactly as if you launched it manually.

The only additional model input is the prompt or handoff supplied at launch. Default handoffs are bounded to 1,200 characters and an estimated 300 input tokens using the common four-characters-per-token estimate, and the task request appears exactly once with no note-recording instruction. Full checkpoint patches remain local and are not inserted into handoffs. Every additional provider launch still starts a model turn, so unnecessary switching can cost more than continuing an existing provider session.

The opt-in continuity path adds
a separately bounded 6,000-character evidence postlude; exact retained submissions can repeat
parts of the original brief. Its combined budget/omissions are reported, and M5 policy overhead
uses existing capsule headroom. None of these character estimates is an exact provider token count.

## Manual handoff and Rirei recovery

When Claude stops mid-task, you can skim the latest messages, check `git status` and
`git diff`, and paste a short recap into Codex in the same checkout. For an interrupted
export fix, the note can be brief.

> Keep `row.id` even when `row.key` is present. The updated label is `ready-v2`. I left an
> untracked test at `test/public.test.mjs` that expects the old `ready` label and fails
> against the current `draft` value. Update the implementation and the test to `ready-v2`,
> then run `node --test test/public.test.mjs`.

`relay switch codex --from claude --preview` collects the saved instructions, later
corrections, changed files, and historical tool results for review.
Run `relay switch codex --from claude` and approve the handoff to start Codex in that checkout.

## Handoff benchmarks

In the November 17 offline retrieval fixture, targeted lookups returned 4,782 bytes in two
commands. Reading the history pages and both full files returned 279,936 bytes in five
commands. The requested fields and file ranges were chosen in advance. [Offline benchmark report](benchmarks/continuity/reports/2026-11-17-offline.md)

In the August five-task comparison, Rirei and the full-request baseline both passed all
five tasks. Rirei used 15.5% more non-cached successor tokens and completed the set 3.6%
faster. One task met the benchmark's 20% improvement threshold. [Archived baseline results](docs/benchmarks.md)

Run `npm run benchmark` for the eight-task dry run and `npm run benchmark:continuity` for the
six-fixture continuity check. Both commands run locally with zero provider calls.

## Documentation

Detailed docs live in [`docs/`](docs/README.md):

- [Benchmarks](docs/benchmarks.md) — handoff protocol, archived results, limitations, and safe reproduction commands.
- [Architecture](docs/architecture.md) — module layout and how a command executes end to end.
- [Architecture decisions](docs/architecture-decisions.md) — decision rationale, implementation mechanics, tradeoffs, and source/test evidence.
- [Runtime protocols](docs/runtime-protocols.md) — daemon ownership, IPC, terminal output/control, and recovery.
- [Continuity architecture](docs/continuity-architecture.md) — how opt-in capture, handoffs, retrieval, and verification work.
- [Documentation audit](docs/architecture-audit.md) — coverage, corrected stale claims, and remaining implementation/qualification gaps.
- [CLI reference](docs/cli-reference.md) — every command, its options, and exact behavior.
- [Configuration](docs/configuration.md) — `.relay/config.json` schema and which fields are honored.
- [State and activity](docs/state-and-events.md) — the `RelayState` schema, migrations, and sanitized activity projection.
- [Checkpoints and handoff](docs/checkpoints-and-handoff.md) — snapshot contents and the handoff format.
- [Agent adapters](docs/agents.md) — the adapter contract and exit classification.
- [Desktop app](docs/desktop.md) — the Electron shell and the integrated xterm.js terminal.
- [Security](docs/security.md) — auth boundary, Git safety, path policy, and secret handling.
- [Relay Threads](docs/relay-threads.md) - local multi-agent messaging, limits, and delivery semantics.
- [Development](docs/development.md) — build, test, lint, and packaging.
- [Contributing](CONTRIBUTING.md) — development and safety expectations.
- [License](LICENSE) — MIT license for this repository.

## Development

Alpha.5.5 includes [experimental automatic continuity](docs/continuity-prototype.md)
for task-local Claude hook capture and cited handoffs. Capture is opt-in. Run
`npm run benchmark:continuity` for its six zero-provider fixtures;
recorded pilot/retest results and their limits are linked from the prototype notes. Broader native
capture/platform acceptance and repeatable model-efficiency benefit remain unqualified.

See the [architecture map](docs/architecture.md) for covered-input verification, bounded
inspection, exact source retrieval, and preview-only output and layout profiles.

Requires Node.js 22.12 or newer.

```sh
npm install
npm run dev -- init
npm run dev -- start "Add Google and GitHub OAuth login"
npm run dev -- status
npm run dev -- checkpoint --message "Before handoff"
npm run dev -- note decision "Use PKCE" --reason "Required for public clients"
npm run dev -- note rejected "Store tokens in localStorage" --reason "XSS exposure"
npm run dev -- note next "Add refresh-token rotation tests"
npm run dev -- handoff
npm run dev -- run claude
npm run dev -- switch codex
npm run dev -- finish
npm run dev -- doctor
```

## macOS launcher

Build and install the local command and launcher:

```sh
npm run build
npm run install:local
npm run launcher:build
```

Open `Relay Launcher.app`, choose a Git repository, and Relay will initialize it if needed. Existing Relay state is preserved. The launcher opens Terminal in the selected repository so the normal `relay` commands remain available.

## Rirei desktop app

**Rirei** has a macOS Electron app for the Relay CLI. Task-control commands (`init`, `start`, `status`, `doctor`, `checkpoint`, `handoff`, `finish`) run non-interactively and print their results in the app. Interactive agents (`run`/`switch` for `claude`, `codex`, `gemini`) launch inside an **integrated terminal** built on [xterm.js](https://xtermjs.org): the agent's full-screen TUI renders correctly and accepts keyboard input directly in the window.

Its task dashboard shows live task status, current agent, Git branch and changes, latest checkpoint/test, remaining work, decisions, and blockers from structured `relay status --json` output. A durable agent-session timeline shows every launch for the task, including the
provider, session model/effort overrides, start and end times, duration, and classified exit result. Active sessions update when the dashboard refreshes, and historical sessions remain available after the agent exits or the task completes.

Each agent row also has a persistent session-profile picker. Claude exposes verified aliases and effort levels, Codex loads its live model catalog and model-specific reasoning levels, Antigravity offers a catalog verified against `agy models`, and OpenCode reads live `provider/model` lines from `opencode models`. Auto always preserves the provider's default, and custom model IDs are supported without changing global provider configuration.

After installing development dependencies, use `npm run desktop:dev` or build DMG and ZIP artifacts with `npm run desktop:build`. The existing AppleScript launcher remains available unchanged.

Rirei's Usage panel reports provider plan usage when a supported machine-readable source is available. Claude and Codex show 5-hour and weekly remaining percentages and reset times; stale values are labeled explicitly. Gemini, Antigravity, and OpenCode remain `Unknown` until a verified structured source exists. Rirei never invents percentages or reads provider credentials.

The desktop Usage view also offers opt-in, machine-wide token analytics from bundled ccusage
20.0.24. It shows daily history, agent and model breakdowns, and recent sessions across all five
supported CLIs, including sessions launched outside Rirei. Token counts and subscription quota
remain separate. Collection runs offline, sanitized reports are cached between launches, and
partial history is labelled. The same data is available through `relay usage tokens --json`
and the TUI's token usage tab.

When a provider exits at a detected usage limit, Rirei offers a handoff to another installed
provider. The user reviews and approves the handoff before the next provider launches.

### Integrated terminal internals

Interactive agents run through the shared `node-pty` terminal host, which uses ConPTY on Windows and native PTYs on Unix so provider CLIs behave exactly as they do in a normal terminal. The daemon owns each PTY, streams bounded output to Electron or `relay tui`, forwards keystrokes, and applies live terminal resizes. The previous Python bridge remains only as a compatibility path. xterm.js and its fit addon are vendored under `desktop/renderer/vendor/` (no network fetch at runtime). Relay still handles no provider credentials — the launched CLI owns its own authentication.

## Authentication boundary

Relay does not authenticate with Claude Code, Codex, or Gemini, read their credential files, copy tokens, or reuse provider subscriptions as API credentials. Each official CLI remains responsible for authentication, billing, limits, and permissions.

## Local state

`relay init` creates `.relay/` with restrictive local permissions. The complete `.relay/` directory is machine-local and Git-ignored because it can contain task text, local paths, and working-tree patches. Relay never commits, pushes, resets, cleans, merges, or discards
repository changes.

`relay checkpoint` stores Git metadata, porcelain status, a diff stat, and a bounded patch under `.relay/checkpoints/`. `relay handoff` intentionally omits the full patch. Agent commands launch the official CLI found on `PATH` with inherited terminal I/O. `relay finish` does not run tests unless `--run-tests` is supplied and `tests.command` is configured.

## License

Rirei is licensed under the [MIT License](LICENSE).

Vendored dependencies and asset provenance are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [ASSET_PROVENANCE.md](ASSET_PROVENANCE.md).
