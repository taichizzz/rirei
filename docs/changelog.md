# Changelog

This file records user-visible changes made to Relay and its Rirei desktop app. The `relay`
CLI command and `.relay/` state directory retain their existing names when the desktop app
branding changes.

## 0.1.0-alpha.6.0

[Update notes and installation](release-0.1.0-alpha.6.0.md).

- Added recovery for saved Claude Code sessions. Preview the latest instructions and Git
  changes, then continue in Codex in the same checkout.
- Fixed the production dependency audit findings in `cross-spawn` and `ws`.

## 0.1.0-alpha.5.5

[Update notes and installation](release-0.1.0-alpha.5.5.md).

### Automatic continuity prototype

- Added rendering-only handoff profiles for focused receiver output and stable runtime-metadata
  layout, with explicit control fallback when existing budget headroom is insufficient.
- Added offline four-case policy replay, common-byte-prefix diagnostics, balanced AB/BA experiment
  planning, and provider-specific saved-observation analysis; live cache/output benefit is unmeasured.
- Added exact bounded evidence/file windows, deterministic `context find`, and eight-query
  `context batch` retrieval with per-item status and source-bound continuation cursors.
- Preserve Unicode boundaries and file BOM/CRLF text; refuse stale sources, isolate workspace
  lookups, and keep legacy full-record evidence available through `--full`.
- Added `relay context inspect` with bounded text/JSON envelopes, whole-requirement priority,
  snapshot-bound staged/worktree code excerpts, verification freshness, and explicit omissions.
- Enabled handoffs share their covered identity with an on-demand inspection lookup within
  the existing evidence budget. Derived packets are cached only after live identity revalidation.
- Added versioned covered-input snapshots, durable configured-test receipts, and conservative
  verification freshness in handoffs and `relay context verification`; tests are never auto-skipped.
- Recheck an approved complete input identity immediately before a switch launches its provider.
- Added frozen-control archival, host-observed benchmark timings, bounded incremental visible
  traces, local I/O/storage preflight, and one aggregate ledger for explicit recovery.
- Preserve complete submitted instructions ahead of tool output when they fit; require paged
  source retrieval for messages not fully inline and distinguish capture loss from preview omission.
- Include submitted-message pages and the current workspace in `relay context task`; suppress
  historical path-bearing tool/assistant previews while keeping exact sources retrievable.
- Added a zero-provider replay of the real two-way pilot's failed cases. The requirement-first
  retest and later live smoke passed the held-out checks on the tested checkpoints.
- Replaced raw-record postludes with compact, cited briefings: exact long-message excerpts,
  grouped command results, pending-outcome and edit-after-result status, and source lookup.
- Added a byte-frozen previous renderer and controlled before/after benchmark inputs, with
  optional bounded Codex successor sessions and explicit missing lifecycle-cost fields.
- Added task-local opt-in Claude hook capture, source IDs, hash-linked records, replay checks,
  atomic publication, consent revocation, and current-task deletion.
- Added read-only `relay context task`, `history`, and `evidence` commands and coverage
  diagnostics for missing starts/ends, unfinished tools, failed captures, and truncated text.
- Extended handoffs with a bounded cited-evidence postlude and source lookup, keeping agent
  claims distinct from reported tool outcomes and checking context changes before launch.
- Added six interrupted-task fixtures, an offline acceptance grader, and source/compiled CLI
  tests using fake providers. A live lookup-dependent handoff confirmed evidence retrieval and
  fresh verification. The matched T3 Code comparison found equal correctness on one task,
  with a tradeoff between measured completion time and non-cached usage.

## 0.1.0-alpha.5.1 - 2026-10-15

### Windows CLI alpha installation

- Prepared alpha.5.1 as a public npm CLI package using the `alpha` dist-tag, a compiled entry point, and pinned Windows PTY prebuilds.
- Added a per-user PowerShell installer with explicit prerequisite installation, exact version selection, idempotent PATH setup, diagnostics, and data-preserving uninstall.
- Added GitHub release tarball installation through `-PackageFile`, with the installer and SHA-256 checksums prepared alongside the compiled package.
- Added a manually dispatched release workflow that validates an existing tag on main, tests the same tarball across Windows/macOS/Linux on Node.js 22 and 24, and optionally publishes with npm provenance through trusted publishing.
- Added first-task TUI guidance for project initialization, dirty-baseline acknowledgement, task creation, and official provider setup links; existing active tasks bypass setup.
- Added `relay doctor --installation --json` for native package checks without log scans, and expanded packed-install coverage to global command discovery, reinstall/upgrade, preservation, and removal.
- Closed Windows ConPTY handles after natural terminal exits so output workers do not keep the host process alive.

### Dependency maintenance

- Updated Electron to the 44.x release line, Vitest to 5.x, Zod to 4.6, and the development tooling group.
- Updated transitive dependencies for the Undici, fast-uri, xmldom, js-yaml, brace-expansion, source-map-js, and http-cache-semantics fixes.

## 0.1.0-alpha.5.0 - 2026-10-13

### Machine-wide token usage dashboard and analytics

- Added `relay usage tokens` powered by a pinned `ccusage` (20.0.24) integration to provide machine-wide token analytics across Claude, Codex, Gemini, Antigravity, and OpenCode.
- Replaced the desktop usage modal with a full-stage Usage View containing 10 interactive widgets: range selector (7D/30D/90D), agent filter chips, hero metrics, stat tiles, daily stacked bar chart (with table toggle and keyboard navigation), 13-week activity heatmap, quota remaining cards, by-model breakdown, token component breakdown, and recent sessions table.
- Added TUI subview tab toggle (`T` / `Tab` / `1` / `2`) within the Usage screen to inspect machine-wide token totals, per-agent text bars (`█`), percentage shares, and coverage badges. Opening the Tokens tab with missing or old data starts a scan, `r` on that tab rescans, and turning analytics on starts the first scan; results update the screen in place.
- Implemented privacy-first architecture: offline local log parsing only with neutral working directory, strict username and path stripping via `sanitizeProjectLabel`, explicit user opt-in (`token-usage-opt-in.json`), and 10-minute cache TTL (`token-usage-cache.json`) with single-flight request deduplication.
- Updated Codex quota collector to scan both `sessions/` and `archived_sessions/` directories with capture-timestamp ordering and filename deduplication.
- Documented usage sources, ccusage binary status, and rollout counts in `relay doctor`.
- Fixed coverage being judged against the 180-day collection window instead of the selected range, which marked most agents Partial on every range. Partial now appears only when an agent's logs start after the range begins, and agents with no logs show No activity.
- Days after the last scan now show as not collected instead of zero usage, and the comparison with the previous period explains the real reason when it can't be made.
- A total whose parts fall short by at most 1% is broken down with an explicit Not broken down remainder instead of being dropped from the breakdown.
- Models and sessions now follow the selected range, and the activity heatmap always shows 13 weeks.
- OpenCode sessions no longer get an invented "now" timestamp, and the Codex quota card no longer shows placeholder values when Codex hasn't reported a window.
- Fixed the Task, Agents, and Notes rail entries not leaving the Usage view; only Escape did.
- Fixed the bundled CLI not finding ccusage outside this repository, so refreshes failed whenever another project was open. The binary is now found beside the CLI and is never taken from the opened project's directory.
- A refresh that meets another scan of the same agent now waits for it instead of failing after two seconds, and token usage errors no longer include lock paths, cache paths, or usernames.
- The dashboard's total, availability, and comparison now follow the selected agents; filtering to one agent no longer shows the all-agent change, and selecting only a failed agent shows Unavailable instead of 0.
- The token cache is tied to the timezone it was collected in and is never relabelled for another one.
- Missing token totals in ccusage output are rejected instead of read as zero.
- The Codex quota collector reads active sessions before the archive and, when a rollout file exists in both, keeps whichever copy holds the newest reading.
- "Updated" in the Usage view now shows when the data was last scanned, and a failed session scan shows as unknown instead of zero sessions.
- The Codex quota card now labels old readings "As of <time>" and shows "Reset since last reading" once a window's reset time has passed, instead of presenting weeks-old numbers as current. Quota windows now load in the Usage view even with no project open.

### Usage limit detection and reset time surfacing

- Detected provider usage limits from existing usage snapshots across both controller (`SessionManager.finalize()`) and terminal daemon (`finalizeTerminalRun()`) exit paths.
- Differentiated short-window rate limits (`< 3600s`) from plan quota exhaustion (`>= 3600s`), populating `retryAt` reset timestamps on run exit classifications with medium confidence.
- Preserved clean exits (`exitCode === 0`) and user cancellations as non-limit terminations, ensuring zero false positives.
- Surfaced formatted exit reasons and reset timestamps across the desktop UI timeline, TUI session list, and `relay status` (in both text output and structured `--json`).

### Pre-flight usage limit warnings

- Added pre-flight check in `prepareRun` evaluating fresh provider usage telemetry via a shared exhaustion predicate (`isQuotaExhausted`).
- Prompted interactive confirmation before launch when an exhausted quota is detected (`"<Provider> reports 0% remaining until <reset>. Continue?"`).
- Added `--fail-on-exhausted` flag across `relay run`, `relay switch`, and `relay resume` to abort launches against exhausted providers in non-interactive workflows.

### Provider handoff offers on limit exits

- Added `suggestHandoffTargets` and `buildHandoffOffer` (`src/application/handoff-suggestion.ts`) to recommend alternative installed providers when a run exits with `usage_limit` or `rate_limit`.
- Candidates prioritize providers previously used on the active task followed by providers reporting available quota; exhausted alternatives are excluded and unknown usage remains eligible.
- Added desktop task-area handoff banner with Hand off, Choose another, and Dismiss actions.
- Added TUI dashboard handoff offer card with H (Hand off) and D (Dismiss) keybindings.
- Surfaced handoff suggestions in CLI exit outputs (`relay run`, `relay switch`, `relay resume`) and `relay status` (in human-readable text and `--json` via `handoffOffer`).
- Preserved all `relay switch` consent guarantees: all handoffs route through checkpoint creation, handoff preview, continuation gate checks, interactive confirmation, and state fingerprint verification, with zero automatic switching.
- Checked continuation note status up front, warning when no notes are recorded instead of hitting an unexpected switch failure.

### Measurable handoff benchmark (Phase 5)

- Added a three-arm benchmark protocol (`baseline`, `handoff-with-notes`, `handoff-no-notes`) to isolate the specific continuation benefit of recorded notes from prompt framing.
- Captured direct exploration metrics where exposed by provider telemetry: tool calls made, distinct files read, time to first file edit (ms), and turns before first edit, preserving nulls when telemetry omits them.
- Evaluated all three arms with pairwise deltas (`withNotesVsBaseline`, `noNotesVsBaseline`, `withNotesVsNoNotes`) without collapsing comparisons into a single summary.
- Added three harder benchmark tasks where naive baselines fail due to unrecorded decisions or subtle architectural constraints: `json-patch-rollback` (atomic RFC 6902 patch with RFC 6901 pointer unescaping and reverse-order rollback without `JSON.parse` cloning), `cursor-pagination-stream` (async generator keyset stream with URL-safe base64url encoding and deterministic `NULLS LAST` ordering for asc/desc), and `sliding-window-rate-limiter` (segmented ring buffer rate limiter with atomic multi-token rejection and exact retryAfterMs calculation).
- Extended dry-run gate validation to cover all 8 fixtures and all 5 successor conditions without requiring paid provider execution.
- Extended execution and analysis to five successor conditions: baseline, no-notes, and 300/800/2,000-token handoffs. Identical prompts reuse one execution, aliases are excluded from call/failure totals, and reports retain separate budget comparisons.
- Made token-collector error tests platform-independent and isolated missing-binary resolver tests from installed host dependencies.

## 0.1.0-alpha.4.2 - 2026-09-11

### Relay Threads

- Added local, task-scoped coordination threads with authenticated run identities, strict routing,
  conflict-detecting operation IDs, bounded storage, and durable read and acknowledgement receipts.
- Added secret detection, explicit redaction, control-character escaping, and capability revocation
  so message bodies remain untrusted user context and never enter lifecycle or activity metadata.
- Added operator and run inbox commands plus desktop and TUI thread lists, replies, unread attention,
  context cards, receipt metadata, and session labels.

### Reliable session shutdown

- Added confirmed **Stop Session** and **Stop All** controls to desktop and TUI clients.
- Stop escalation now leaves the Relay controller alive while provider descendants exit, then
  falls back to a bounded process-tree kill when necessary.
- Daemon final status publication now retries failed state synchronization and idempotently
  completes run history, releases worktree leases, and clears live activity without manual
  recovery.

### Portable terminal attachment

- Added `relay attach <terminal-id>` with read-only observation, explicit control takeover,
  bounded replay, and safe restoration of the caller terminal on every exit path.
- Added daemon-enforced single-writer ownership while retaining multiple viewers, including
  control revocation and release on detach, disconnect, finalization, and forget.
- TUI launches now remain on the dashboard and provide a portable attach command; Electron
  restores write control after daemon reconnect or switches the terminal to viewer-only mode.
- Replaced whole-buffer PTY output rebuilding with bounded chunks and moved provider-state
  synchronization through a persistent, versioned, frame-bounded bridge worker.

### 3a desktop layout

- Rebuilt the Rirei window on the **3a** design: a 105px labelled icon rail (Task, Agents,
  Notes, Threads, Usage, plus Finish), a 57px top bar carrying the project name, branch and
  dirtiness, and task status, a command bar for the task input, a five-column metrics strip,
  and a full-width terminal.
- The agent launcher and task record moved into a 290px overlay drawer that floats over the
  terminal instead of shrinking it. The top bar's **Relay** button and the drawer's own close
  control toggle it; the rail's Task, Agents, and Notes entries open it scrolled to their
  section. The drawer clears the terminal tab strip so Shell/Stop/Clear stay reachable.
- Per-agent Resume, Switch, and Fork Latest actions collapsed into a disclosure menu beside
  each Run button; the session commands (Initialize, Status, Doctor, Handoff) and the
  checkpoint field moved into the drawer.
- The palette is unchanged. Every colour in the new layout resolves to a token that already
  existed in `:root`, and no token values were edited.

## 0.1.0-alpha.4.1 - 2026-08-31

### Provider-aware control room hardening

- Added a skippable desktop first-run flow that validates the selected Git repository and
  reports installed CLIs, sign-in checks, installation probe failures, and each provider's
  verified usage-reporting capability.
- Added visible model-catalog discovery states to desktop onboarding, launch dialogs, profiles,
  and TUI startup/refresh so slow provider probes no longer look like a frozen interface.
- Added provider-aware model and effort selectors to desktop and TUI launches, including custom
  model IDs and backend validation of model-specific effort levels.
- Rebuilt `relay tui` as a responsive, mouse-capable control room with clickable launch/session
  actions, bounded session lists, safe alternate-screen cleanup, and raw attach/detach behavior.
- Added a dedicated TUI usage view and clearer desktop plan cards that show remaining capacity,
  stale/read-error/unsupported states, exact capture times, and exact quota reset times.
- Hardened detached terminal startup against duplicate worktree claims, shutdown races, delayed
  lifecycle reports, and premature bridge updates; bridge registration now uses bounded retry.
- Improved Windows behavior by hiding helper process windows and retaining ConPTY-safe process,
  port, shell, and daemon handling across CLI and desktop launch paths.
- Added packed lifecycle wrappers for Claude-adjacent hooks, Codex, and OpenCode, plus integration
  tests for TUI interaction payloads, desktop provider presentation, and daemon forwarding.
- Bundled the JSX runtime required by packaged desktop CLI launches and added an isolated packaged
  CLI smoke check so the app does not depend on the development `node_modules` tree.

## 0.1.0-alpha.4 - 2026-08-26

### Cross-platform terminal dashboard

- Added `relay tui`, an interactive dashboard for Windows Terminal, macOS, and Linux with
  active-session status, recent projects and worktrees, provider usage gauges, and keyboard
  launch shortcuts.
- Added raw terminal passthrough with resize synchronization and `Ctrl+]` detachment, allowing
  sessions to continue under the background daemon and be reattached later.
- Added `relay daemon --internal` and platform-aware daemon supervision so the TUI can start,
  reconnect to, and safely stop terminal sessions independently of Electron.
- Replaced the default Python PTY bridge with `node-pty`, using ConPTY on Windows and native
  PTYs on Unix while retaining the existing daemon protocol and bounded output replay.
- Added cross-platform runtime paths, Windows named pipes, `%PATHEXT%` executable discovery,
  shell selection, process-tree cleanup, and TCP port discovery.
- Added Windows, macOS, and Linux CI coverage with packed-install, daemon startup, PTY,
  package-content, and production-audit release gates.

## 0.1.0-alpha.3 - 2026-08-25

### Translucent window material

- Rirei's window is now translucent on macOS. The window requests a clear background with
  `vibrancy: 'under-window'`, so macOS composites its own blurred material behind the app.
  Other platforms keep the previous opaque background.
- Renderer surfaces became graduated translucent scrims (`--chrome`, `--rail`, `--stage`,
  `--terminal`, `--field`). The terminal stays the densest surface at 88% so agent output
  remains readable over any desktop; macOS supplies the blur, so no surface uses
  `backdrop-filter` for it.
- Dialogs are unchanged in contrast. New opaque `--panel` / `--panel-inset` tokens keep modal
  panels, checkpoint patches, and profile previews solid, and the modal veil was raised to 88%
  to cover what the translucent window now lets through.
- The terminal canvas is created with `allowTransparency: true`, which gives up xterm's opaque
  background fast path; `docs/desktop.md` records how to trade the look back for throughput.
- Added a `prefers-reduced-transparency` fallback that restores the opaque palette when macOS
  "Reduce transparency" is enabled, and the window now waits for `ready-to-show` so it no
  longer paints before first frame.

## 2026-08-24

### Daemon-authoritative provider lifecycle

- Added state schema v8 and activity schema v3 with normalized provider lifecycle, explicit
  permission/input attention, monotonic daemon-owned active runtime, and stale-observation
  rejection. Waiting time is never inferred as work.
- Added terminal-scoped authenticated lifecycle reporting. Claude uses official generated
  hooks; Codex uses a capability-token-authenticated app-server observer while retaining its
  native TUI; OpenCode uses an authenticated, byte-bounded loopback SSE/REST observer while
  retaining its native TUI. Observers cannot answer permissions, questions, or execute terminal
  input.
- Added complete daemon-inventory reconciliation. Live terminals are adopted after restart;
  absent terminals are orphaned without releasing their worktrees. Recent hash-verified terminal
  journals let an empty daemon inventory reconcile projects that have no live terminal.
- Updated Rirei Notch's activity decoder and collapsed status policy for schema v3, OpenCode,
  permission waits, input waits, orphan attention, and paused active-runtime display.

## 2026-08-13

### OpenCode adapter, controller identity, and orphan bidding

- Added an `opencode` agent adapter (`OfficialCliAdapter`): interactive launch seeds the TUI
  composer via `--prompt`, model overrides use `provider/model` names from `opencode models`,
  resume targets are `--continue` / `--session <id>` with fork support, and authentication
  detection reads configured providers from `opencode auth list`. The adapter is inert until
  the `opencode` binary is installed, which this build does not bundle.
- Persisted schema v7: every run lease now stores a boot-qualified controller identity
  (kind, instance ID, PID, boot ID), bridge identity and lifecycle status. Ordered v5→v6→v7
  migrations preserve existing leases and normalize canonical ownership IDs.
- Terminal-owning hosts and CLI launches now prove liveness with a heartbeat that stamps
  `lastSeenAt`; leases whose owner fails the heartbeat are orphaned without a coordinator.
  The CLI claims orphaned runs by priority-one bid before recovery.
- Added a bounded project-keyed application-support journal recording terminal lifecycle events
  (created/attached/status/resized/interrupted/stopped/closed/exit/recovered) so a frontend
  can reconcile its terminal inventory after a restart.
- `relay run` and `relay switch` now accept `opencode` as an agent. OpenCode appears in the
  desktop agent deck and launch provider selector.

## 2026-08-10

### Compact, evidence-labelled handoffs

- Added schema-version-4 handoff notes for completed work, next actions, decisions, rejected
  approaches, blockers, and questions, with declared user/agent provenance and Git anchors.
- Added `relay note`, note resolution, status compatibility projections, and searchable task
  history without exposing note text to the sanitized activity snapshot.
- Replaced final-string truncation with priority-aware rendering under a 4,000-character and
  estimated 1,000-token default budget. Full patches remain local.
- Added a versioned JSON handoff capsule, Git freshness labels, changed-file limits, checkpoint
  fingerprints, estimated token output, and interactive switch confirmation.

## 2026-08-11

### Handoff V2: compact prompts and reliable note capture

- Rendered handoffs now use a compact default contract of at most 1,200 characters and 300
  estimated tokens (200-300 or less in practice, never padded). The task request appears
  exactly once; `done` notes, passed tests, changed-file lists, and full Git details stay in
  the structured JSON capsule instead of the prompt.
- Removed successor note-recording instructions from rendered handoffs; note capture is a
  source-side lifecycle responsibility.
- Added `relay note import --stdin` for atomic, schema-validated batch note capture (one Git
  snapshot, one transaction, provenance only from CLI options, 16 KiB / 20-item bounds,
  reject-all-on-any-invalid-item).
- Unsupported note types now fail with the canonical type list and `next`/`done` guidance
  instead of silent remapping.
- `relay switch` now refuses non-interactive launches when no unresolved continuation note
  exists, unless `--allow-empty-notes` is given; interactive previews state the gap explicitly.
- `.relay/` is excluded from ordinary `git status` via the repository-local `info/exclude`
  file, installed by `relay init` and repaired automatically for older initialized
  repositories. Existing exclude contents and file modes are preserved; symlinked exclude
  files are rejected; linked worktrees are supported.
- Benchmark protocol V2 physically removes Relay state from successor repositories, validates
  predecessor note capture before any successor call, and asserts repository equality and
  prompt integrity before provider execution.
- The first five-task V2 execution is preserved as pre-hardening historical evidence in
  `benchmarks/handoff/reports/2026-08-11-v2.*`: 5/5 correct on both conditions and handoffs at
  211-274 estimated tokens. It improved on V1 handoffs (benchmark-defined non-cached tokens
  78,402 vs 132,270; wall time 348,853 ms vs 373,642 ms; 5/5 vs 4/5 correct) but did not reach
  the predeclared >=20% reduction versus the strong full-request baseline in 3/5 tasks (2/5
  reached it). The publication files redact private paths and state that a fresh run is required
  after the full HEAD/index/diff and pre-call hash gates.
- The final hardened five-task run is archived under
  `benchmarks/handoff/reports/2026-08-12-v2.*`. Both conditions were correct on 5/5 tasks, all
  15 calls completed without retry, all five captures and exact treatment prompt hashes passed,
  and no successor exposed Relay state. Treatment was 10,835 ms faster overall but used 13,553
  more benchmark-defined non-cached tokens; only 1/5 tasks reached the >=20% threshold, so the
  predeclared decision rule did not pass.

## 2026-07-26

### Multi-terminal UI and worktree integration

- The desktop app now supports launching and running up to four concurrent terminal sessions in isolated Git worktree workspaces.
- Replaced the single terminal and resize handlers with `TerminalTabsModel` and a robust multi-container terminal architecture.
- Replaced the hard-coded Map in the Electron main process with a `TerminalManager` that validates leases, captures outputs into per-tab bounded buffers, and survives renderer reloads transparently.
- Added a seamless launch dialog with integrated workspace creation options natively inside the Rirei desktop UI.

## 2026-07-25

### Multi-run leases

- Replaced the single `currentAgent`/`currentRunId` pair with an authoritative `runs` array of
  explicit run leases (schema version 3). Each lease records the run, agent, working tree,
  workspace, controller, and status. `currentAgent`/`currentRunId` remain as derived mirrors so
  existing frontends keep working.
- Enforced the core concurrency invariant: **at most one writing run per working tree**. Several
  agents may now run in one repository at the same time, as long as their worktrees differ.
  Acquire and release are idempotent, so a retried launch or duplicate exit cannot double-record.
- Added `relay run --workspace <id>`, which launches the provider with its working directory set
  to that workspace's worktree instead of the main tree.
- `relay workspace cleanup` now reports the active run holding a workspace and blocks cleanup
  while a lease is held. `relay status` lists active runs.
- Migrating a v2 state with an in-flight run produces an `orphaned` lease rather than a running
  one: after an upgrade the owning process is gone, and Relay does not claim to know whether the
  provider still runs.

### Worktree workspaces

- Added `relay workspace create`, which gives a concurrent agent an isolated Git branch and
  linked worktree via `git worktree add -b rirei/<slug>-<role>-<id>`. This is Relay's first and
  only Git-mutating command: it is previewed, additive, never touches the main working tree, and
  never merges, resets, force-deletes, rebases, or pushes. Worktrees live outside the repository
  under the Rirei data home (`~/.local/share/rirei/worktrees/`, overridable with
  `RIREI_DATA_HOME`).
- Added `relay workspace list` and `relay workspace cleanup <id>`. Cleanup is inspection-only:
  it reports dirty/untracked files, commits ahead of base, and unpushed commits, then prints
  copyable `git worktree remove` / `git branch -d` commands. Relay does not run them, and blocks
  nothing destructively because it removes nothing.
- Workspaces are recorded in a lock-protected `.relay/workspaces.json` registry; creation runs
  under the repository writer lock and reports exactly what was created if a step fails.

### State revision, writer lock, and schema migrations

- Added a monotonic `revision` to persisted Relay state and a repository-scoped writer lock
  (atomic `.relay/state.lock` directory) so concurrent terminals cannot clobber each other.
  A lock left behind by a crashed process is reclaimed; a live lock makes the caller wait and
  then fail loudly rather than overwrite.
- Routed every read-modify-write through a single locked `updateState()` path with optional
  `expectedRevision` optimistic-concurrency and `opId` idempotency guards. Launching an agent
  now acquires a single run lease under the lock, and run finalization is idempotent, so a
  retry or duplicate exit callback cannot double-record a run.
- Added an ordered schema-migration chain. Older `state.json` files are upgraded on read
  (bumping to schema version 2), the pre-migration file is backed up under `.relay/backups/`
  before the first upgraded write, and a `schemaVersion` newer than the running build is
  refused with an actionable message. Persistent schema versions stay separate from `--json`
  API versions.
- Abandoned state temp files are swept safely after validating their name and location.

## 2026-07-21

### Resume, history, usage, notifications, and checkpoints

- Added native Claude and Codex session resume through provider pickers, latest-session
  selection, exact IDs, and Claude session forks. New Claude runs receive a durable provider
  session ID, while Relay continues to launch each resume in a fresh PTY.
- Added project-scoped searchable task metadata history. Completed tasks are archived under
  `.relay/tasks/` before a new task replaces them; prompts, responses, and terminal transcripts
  are not indexed.
- Moved sanitized Claude plan usage to `~/.relay/provider-usage/claude.json`, removed false
  timer-based freshness, bounded Claude/Codex collection, and added per-window freshness.
- Added in-app-lifetime native notifications for agent exits, task completion, manual
  checkpoints, and critical usage thresholds, with fixed privacy-safe text and reset-cycle
  deduplication.
- Added a read-only checkpoint history and diff viewer plus safe `relay checkpoints` and
  `relay checkpoint-diff` commands. Viewing saved artifacts never changes Git state.
- Added `relay recover --force` for explicitly clearing abandoned run state after confirming
  the provider process has stopped.

## 2026-07-14

### Agent session timeline

- Added a Sessions counter and newest-first timeline to Rirei's task dashboard.
- Added per-session provider, relative launch time, start/end timestamps, calculated duration,
  active/completed/cancelled/failure styling, classified exit reason, and exit code.
- Persisted explicit model and effort overrides with each new agent-run record. Missing values
  are displayed as Auto and correctly mean Relay delegated selection to the provider.
- Exposed the complete chronological `agentHistory` through `relay status --json`; the normal
  human-readable status remains compact.
- Added stable run IDs plus model/effort metadata to `agent_started` events and the same run ID
  to `agent_ended`, making repeated launches correlatable in the append-only audit log.
- Kept schema-version-1 compatibility by making the new run fields optional, so existing task
  state needs no migration.
- Added lifecycle coverage proving launch-profile metadata reaches state, structured status,
  and the event log.
- Documented timeline rendering, refresh behavior, exit classification, Auto semantics,
  persistence, backward compatibility, and the no-transcript privacy boundary.

## 2026-07-13

### Application icon

- Added `AppIcon.icns` as the Rirei macOS application and Dock icon through the app bundle.
- Configured Electron Builder and the installed local bundle to use the same icon resource.

### Model and effort profiles

- Added a persistent per-agent model and effort picker to Rirei.
- Added live Codex model/reasoning discovery through `codex debug models` and an Antigravity
  catalog verified through `agy models`.
- Added verified Claude aliases and effort levels plus custom model ID support.
- Added `relay agents --json` for machine-readable adapter capabilities.
- Added `--model` and `--effort` session overrides to `relay run` and `relay switch` without
  changing provider-global configuration.

### Task dashboard

- Added structured `relay status --json` output for desktop and future integrations.
- Added a compact Rirei dashboard with task/status, active agent, Git state, latest
  checkpoint/test, remaining work, decisions, and blockers.
- Added automatic dashboard refresh after commands, project selection, agent launch/exit, and
  application startup.

### Provider plan usage

- Replaced the observed-runtime Usage panel with provider plan usage remaining.
- Added Claude Code 5-hour and 7-day used/remaining percentages and reset times through the
  official status-line `rate_limits` JSON fields.
- Added a generated, session-only Claude settings file and collector under `.relay/runtime/`.
- Persisted only sanitized percentages and reset timestamps under `.relay/provider-usage/`;
  the full status payload and provider credentials are never stored.
- Added Codex plan usage from numeric `rate_limits` events in local Codex rollout telemetry.
- Marked provider data stale after 15 minutes or after its reset window passes.
- Kept Gemini and Antigravity `Unknown` until a verified structured integration is available;
  Rirei does not infer or invent percentages.

### Reliability and packaging

- Unified local and packaged CLI execution on one self-contained `dist/index.cjs` artifact.
- Locked project and task controls while an interactive agent is running and added a
  **Show terminal** recovery action.
- Added stable IDs to agent-run records and merge agent exit results into the newest state so
  checkpoints or task completion cannot be overwritten by a stale pre-launch snapshot.
- Added explicit stale/live provider usage states and corrected usage card layout/status dots.
- Excluded generated app bundles, OS metadata, Python caches, and release output from Git.

### Rirei desktop name

- Renamed the Electron desktop product from Relay to **Rirei**.
- Updated the window title, visible wordmark, macOS product name, and bundle identifier.
- Kept the standalone command as `relay` and local task state under `.relay/` for compatibility.
- Kept `Relay Launcher.app` unchanged because it is the separate AppleScript Terminal launcher.

### Observed activity windows (superseded)

This first interpretation of "usage" was replaced by **Provider plan usage** above after the
product requirement was clarified.

- Added rolling **last 5 hours** and **last 7 days** activity to `relay usage --json`.
- Added aggregate run counts and active time for both windows.
- Added per-agent window totals and clipping for runs that cross a window boundary.
- Redesigned Rirei's Usage panel with summary cards and relative activity bars.
- Clarified that the panel reports only runs observed by Relay for the current task; it does
  not expose provider quota, token consumption, or remaining subscription allowance.
- Added automated coverage for completed and currently running sessions across both windows.
