import { Command } from 'commander';
import { realpath } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { isDeepStrictEqual } from 'node:util';
import { getAgent, isAgentId } from '../agents/registry.js';
import { inspectGitSnapshot } from '../git/repository.js';
import {
  handoffStateFingerprint,
  hasContinuationNotes,
  type RenderedHandoff,
} from '../handoff.js';
import {
  createCheckpoint,
  launchAgent,
  renderHandoffDocument,
  taskContext,
} from '../lifecycle.js';
import { reportExitHandoffSuggestion } from './handoff-exit.js';
import { runClaudeRecoverySwitch } from '../recovery/takeover.js';
import { readState } from '../state/store.js';
import { resolveWorkspace } from '../worktrees/registry.js';

export async function verifySwitchPreview(
  projectRoot: string,
  approved: RenderedHandoff,
  worktreeRoot = projectRoot,
  workspaceId?: string,
) {
  const [latestState, latestSnapshot] = await Promise.all([
    readState(projectRoot),
    inspectGitSnapshot(worktreeRoot, 1),
  ]);
  if (workspaceId !== undefined) {
    const resolved = await resolveWorkspace(
      projectRoot,
      workspaceId,
      latestState.sessionId,
    );
    const [canonicalExpected, canonicalResolved] = await Promise.all([
      realpath(worktreeRoot),
      realpath(resolved.worktreePath),
    ]);
    if (
      canonicalExpected !== canonicalResolved ||
      resolved.branchLabel !== latestSnapshot.branch
    ) {
      throw new Error(
        'Target workspace changed after the preview. Run relay switch again to review a fresh handoff.',
      );
    }
  }
  const latestHandoff = await renderHandoffDocument(
    projectRoot,
    latestState,
    worktreeRoot,
    latestSnapshot,
  );
  if (!isDeepStrictEqual(latestHandoff, approved))
    throw new Error(
      'Handoff-relevant state or Git changed after the preview. Run relay switch again to review a fresh handoff.',
    );
  return latestState;
}

export function switchCommand(): Command {
  return new Command('switch')
    .description('Checkpoint, preview a handoff, and launch another agent')
    .argument('<agent>', 'claude, codex, gemini, antigravity, or opencode')
    .option('--model <model>', 'override the provider model for this session')
    .option('--effort <level>', 'override reasoning effort when supported')
    .option('--operation-id <id>', 'idempotency key for this provider launch')
    .option('--terminal-id <id>', 'terminal that owns this provider launch')
    .option(
      '--workspace <id>',
      'switch inside a Rirei workspace worktree instead of the main working tree',
    )
    .option('--yes', 'launch without an interactive confirmation')
    .option(
      '--allow-empty-notes',
      'launch even when no continuation notes were recorded',
    )
    .option(
      '--fail-on-exhausted',
      'refuse to launch if the provider reports an exhausted quota',
    )
    .option(
      '--from <provider>',
      'recover an external provider session (currently: claude)',
    )
    .option(
      '--session <id>',
      'explicit external session ID to recover (requires --from)',
    )
    .option(
      '--request <text>',
      'complete task to use when the recovered instructions are incomplete (requires --from)',
    )
    .option(
      '--preview',
      'print the read-only recovery preview without initializing a task or launching (requires --from)',
    )
    .option(
      '--json',
      'output structured JSON for --preview (requires --from --preview)',
    )
    .action(
      async (
        agent: string,
        options: {
          model?: string;
          effort?: string;
          operationId?: string;
          terminalId?: string;
          workspace?: string;
          yes?: boolean;
          allowEmptyNotes?: boolean;
          failOnExhausted?: boolean;
          from?: string;
          session?: string;
          request?: string;
          preview?: boolean;
          json?: boolean;
        },
      ) => {
        if (
          (options.session !== undefined ||
            options.request !== undefined ||
            options.preview ||
            options.json) &&
          options.from === undefined
        ) {
          throw new Error(
            '--session, --request, --preview, and --json require --from <provider>.',
          );
        }
        if (options.json && !options.preview) {
          throw new Error(
            '--json is only supported with --from ... --preview.',
          );
        }
        if (options.from !== undefined) {
          await runClaudeRecoverySwitch({
            targetAgent: agent,
            fromProvider: options.from,
            sessionId: options.session,
            request: options.request,
            previewOnly: options.preview,
            json: options.json,
            yes: options.yes,
            model: options.model,
            effort: options.effort,
            workspace: options.workspace,
            operationId: options.operationId,
            terminalId: options.terminalId,
            failOnExhausted: options.failOnExhausted,
          });
          return;
        }
        if (!isAgentId(agent)) throw new Error(`Unknown agent: ${agent}.`);
        const context = await taskContext();
        const workspace =
          options.workspace === undefined
            ? undefined
            : await resolveWorkspace(
                context.root,
                options.workspace,
                context.state.sessionId,
              );
        const worktreeRoot = workspace?.worktreePath ?? context.root;
        const checkpoint = await createCheckpoint(
          context.root,
          `Switch to ${agent}`,
          worktreeRoot,
          context.state.sessionId,
        );
        const handoff = await renderHandoffDocument(
          context.root,
          checkpoint.state,
          worktreeRoot,
          checkpoint.snapshot,
        );
        const expectedHandoffStateFingerprint = handoffStateFingerprint(
          checkpoint.state,
        );
        const hasNotes =
          hasContinuationNotes(handoff.capsule.notes) ||
          Boolean(handoff.continuity?.useful);
        process.stdout.write(
          `Checkpoint: ${checkpoint.id}\nEstimated handoff: ${handoff.budget.estimatedTokens} tokens (${handoff.budget.usedCharacters} characters)` +
            `${handoff.budget.omittedItems ? `; ${handoff.budget.omittedItems} items omitted` : ''}\n\n${handoff.text}\n`,
        );
        if (!hasNotes && !options.allowEmptyNotes) {
          process.stdout.write(
            '\nNote: this handoff contains only Git-recoverable context; no continuation notes were recorded.\n',
          );
          if (options.yes)
            throw new Error(
              'Refusing to launch with an empty continuation context. Record a relay note (next, blocker, rejected, decision, or question) or rerun with --allow-empty-notes.',
            );
        }
        if (!options.yes) {
          if (!process.stdin.isTTY || !process.stdout.isTTY)
            throw new Error(
              'Switch confirmation requires an interactive terminal. Review the preview and rerun with --yes to launch non-interactively.',
            );
          const prompt = createInterface({
            input: process.stdin,
            output: process.stdout,
          });
          const suffix =
            hasNotes || options.allowEmptyNotes
              ? ''
              : ' (no continuation notes recorded)';
          const answer = await prompt.question(
            `Launch ${agent}? [y/N]${suffix} `,
          );
          prompt.close();
          if (!/^y(?:es)?$/i.test(answer.trim())) {
            process.stdout.write('Launch cancelled; checkpoint retained.\n');
            return;
          }
        }
        const latestState = await verifySwitchPreview(
          context.root,
          handoff,
          worktreeRoot,
          workspace?.id,
        );
        process.stdout.write(`Launching ${agent}...\n`);
        const {
          result,
          state: finalState,
          runId,
        } = await launchAgent(
          context.root,
          latestState,
          getAgent(agent),
          handoff.text,
          {
            model: options.model,
            effort: options.effort,
            workspace,
            operationId: options.operationId,
            terminalId: options.terminalId,
            expectedHandoffStateFingerprint,
            expectedContextFingerprint:
              handoff.continuity?.digest ?? 'disabled',
            expectedCoveredSnapshotId:
              handoff.coveredSnapshot?.coverage.status === 'complete'
                ? handoff.coveredSnapshot.id
                : undefined,
            promptIsHandoff: true,
            failOnExhausted: options.failOnExhausted,
          },
        );
        if (result.exitCode !== 0) {
          process.exitCode = result.exitCode ?? 1;
          await reportExitHandoffSuggestion({
            projectRoot: context.root,
            state: finalState,
            agent,
            runId,
            expectedSessionId: context.state.sessionId,
          });
        }
      },
    );
}
