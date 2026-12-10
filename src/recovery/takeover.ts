import { access, constants, realpath } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { getAgent } from '../agents/registry.js';
import { initializeProject, startTask } from '../application/project-setup.js';
import { reportExitHandoffSuggestion } from '../cli/handoff-exit.js';
import { workspaceKey } from '../context/store.js';
import {
  discoverRepository,
  ensureRelayLocalExclusion,
  listWorktrees,
} from '../git/repository.js';
import { handoffStateFingerprint } from '../handoff.js';
import { createCheckpoint, launchAgent } from '../lifecycle.js';
import { relayPath } from '../safety/path-policy.js';
import type { RelayState } from '../state/schema.js';
import { readState } from '../state/store.js';
import { resolveWorkspace, updateRegistry } from '../worktrees/registry.js';
import { listClaudeSessions, readClaudeSession } from './claude-sessions.js';
import {
  assertWorkspaceBindingCompatible,
  bindRecoveryWorkspace,
  buildRecoveryPreview,
} from './preview.js';
import type {
  ClaudeSessionLookupOptions,
  ClaudeSessionSummary,
  RecoveryPreview,
} from './types.js';

export async function revalidateRecoveryPreview(
  cwd: string,
  approved: RecoveryPreview,
  options?: ClaudeSessionLookupOptions,
): Promise<{ preview: RecoveryPreview }> {
  const latestTranscript = await readClaudeSession(
    approved.revalidation.sessionId,
    {
      ...options,
      dir: approved.binding.worktreeRoot,
    },
  );
  const latestBinding = await bindRecoveryWorkspace(
    cwd,
    latestTranscript.summary,
    options,
  );
  assertWorkspaceBindingCompatible(latestBinding);
  const latestPreview = buildRecoveryPreview(latestTranscript, latestBinding, {
    request: approved.operatorRequest,
  });

  if (
    latestTranscript.sourceFingerprint !==
    approved.revalidation.sourceFingerprint
  ) {
    throw new Error(
      'Selected Claude session changed after the preview. Run relay switch again to review a fresh recovery preview.',
    );
  }
  if (
    latestBinding.worktreeRoot !== approved.revalidation.worktreeRoot ||
    latestBinding.authorityRoot !== approved.revalidation.authorityRoot
  ) {
    throw new Error(
      'Target worktree changed after the preview. Run relay switch again to review a fresh recovery preview.',
    );
  }
  if (
    latestBinding.branch !== approved.revalidation.branch ||
    latestBinding.commit !== approved.revalidation.commit ||
    latestBinding.gitSnapshot.fingerprint !==
      approved.revalidation.gitFingerprint
  ) {
    throw new Error(
      'Git workspace state changed after the preview. Run relay switch again to review a fresh recovery preview.',
    );
  }
  if (
    latestBinding.coveredSnapshot.identity.id !==
      approved.revalidation.coveredSnapshotId ||
    latestBinding.coveredSnapshot.identity.coverage.status !==
      approved.revalidation.coveredSnapshotStatus
  ) {
    throw new Error(
      'Covered workspace inputs changed after the preview. Run relay switch again to review a fresh recovery preview.',
    );
  }
  if (
    latestPreview.revalidation.previewDigest !==
    approved.revalidation.previewDigest
  ) {
    throw new Error(
      'Recovery preview changed after review. Run relay switch again to review a fresh recovery preview.',
    );
  }

  return { preview: latestPreview };
}

export async function ensureRecoveryTaskState(
  authorityRoot: string,
  preview: RecoveryPreview,
): Promise<{
  state: RelayState;
  initializedProject: boolean;
  initializedTask: boolean;
  preservedExistingTask: boolean;
}> {
  const recoverySource = {
    sessionId: preview.session.sessionId,
    worktreeRoot: preview.binding.worktreeRoot,
  };
  let existingState: RelayState | undefined;
  try {
    existingState = await readState(authorityRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  if (
    existingState &&
    (existingState.task.status === 'active' ||
      existingState.task.status === 'blocked')
  ) {
    const existingSource = existingState.task.recoverySource;
    if (
      existingSource?.sessionId !== recoverySource.sessionId ||
      existingSource.worktreeRoot !== recoverySource.worktreeRoot
    ) {
      throw new Error(
        'An unrelated Relay task is active. Finish or cancel it before taking over an external task.',
      );
    }
    return {
      state: existingState,
      initializedProject: false,
      initializedTask: false,
      preservedExistingTask: true,
    };
  }

  if (preview.binding.registeredWorkspace)
    throw new Error(
      'This worktree is already registered to another Relay task.',
    );

  const taskPrompt = preview.operatorRequest ?? preview.originalRequest?.text;
  if (!taskPrompt?.trim())
    throw new Error(
      'Provide the complete task with --request before takeover.',
    );

  let initializedProject = false;
  try {
    await access(relayPath(authorityRoot, 'config.json'), constants.R_OK);
    await ensureRelayLocalExclusion(authorityRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    await initializeProject(authorityRoot);
    initializedProject = true;
  }

  const state = await startTask(authorityRoot, taskPrompt, {
    allowDirty: true,
    recoverySource,
  });
  return {
    state,
    initializedProject,
    initializedTask: true,
    preservedExistingTask: false,
  };
}

async function resolveRecoveryWorkspace(
  binding: RecoveryPreview['binding'],
  parentTaskId: string,
) {
  if (binding.isPrimaryWorktree) return undefined;
  const { authorityRoot, worktreeRoot, branch, commit, registeredWorkspace } =
    binding;
  if (registeredWorkspace) {
    const resolved = await resolveWorkspace(
      authorityRoot,
      registeredWorkspace.id,
      parentTaskId,
    );
    if (
      (await realpath(resolved.worktreePath)) !== worktreeRoot ||
      resolved.branchLabel !== branch
    ) {
      throw new Error(
        'The registered workspace changed after the recovery preview.',
      );
    }
    return { ...resolved, worktreePath: worktreeRoot };
  }

  const worktrees = await listWorktrees(authorityRoot);
  const currentPaths = await Promise.all(
    worktrees.map(async (worktree) => ({
      path: await realpath(worktree.path).catch(() => undefined),
      branch: worktree.branch,
    })),
  );
  if (
    !currentPaths.some(
      (worktree) =>
        worktree.path === worktreeRoot && worktree.branch === branch,
    )
  ) {
    throw new Error(
      'The linked worktree is no longer registered on the reviewed branch.',
    );
  }

  const id = `external-worktree-${workspaceKey(worktreeRoot).slice(0, 12)}`;
  await updateRegistry(authorityRoot, (registry) => {
    if (registry.workspaces.some((entry) => entry.id === id)) return registry;
    return {
      ...registry,
      workspaces: [
        ...registry.workspaces,
        {
          id,
          parentTaskId,
          repositoryRoot: authorityRoot,
          worktreePath: worktreeRoot,
          branch,
          baseCommit: commit,
          role: 'implement',
          createdAt: new Date().toISOString(),
          status: 'ready',
          external: true,
          terminalIds: [],
        },
      ],
    };
  });
  return resolveWorkspace(authorityRoot, id, parentTaskId);
}

export async function runClaudeRecoverySwitch(options: {
  cwd?: string;
  targetAgent: string;
  fromProvider: string;
  sessionId?: string;
  request?: string;
  previewOnly?: boolean;
  json?: boolean;
  yes?: boolean;
  model?: string;
  effort?: string;
  workspace?: string;
  operationId?: string;
  terminalId?: string;
  failOnExhausted?: boolean;
  lookupOptions?: ClaudeSessionLookupOptions;
  selectSession?: (sessions: ClaudeSessionSummary[]) => Promise<string | null>;
  confirm?: (preview: RecoveryPreview) => Promise<boolean>;
  stdout?: { write(chunk: string): unknown };
  stdinIsTTY?: boolean;
  stdoutIsTTY?: boolean;
}): Promise<{
  preview: RecoveryPreview;
  launched: boolean;
  cancelled?: boolean;
  runId?: string;
  exitCode?: number | null;
  initializedTask?: boolean;
  preservedExistingTask?: boolean;
}> {
  if (options.fromProvider !== 'claude') {
    throw new Error(
      'External session recovery currently supports --from claude only.',
    );
  }
  if (options.targetAgent !== 'codex') {
    throw new Error(
      'External recovery from claude currently supports switching to codex only.',
    );
  }
  if (options.workspace !== undefined) {
    throw new Error(
      'External recovery binds to the current checkout; run relay switch codex --from claude inside the target worktree without --workspace.',
    );
  }

  const cwd = options.cwd ?? process.cwd();
  const stdout = options.stdout ?? process.stdout;
  const stdinIsTTY = options.stdinIsTTY ?? Boolean(process.stdin.isTTY);
  const stdoutIsTTY = options.stdoutIsTTY ?? Boolean(process.stdout.isTTY);

  const currentWorktree = await discoverRepository(cwd);
  if (!currentWorktree) {
    throw new Error('Recovery must be run inside a Git repository.');
  }
  const canonicalWorktree = await realpath(currentWorktree);
  const lookup: ClaudeSessionLookupOptions = {
    ...options.lookupOptions,
    dir: canonicalWorktree,
  };

  let selectedSessionId = options.sessionId;
  if (!selectedSessionId) {
    const sessions = await listClaudeSessions({
      ...lookup,
      includeWorktrees: false,
    });
    if (sessions.length === 0) {
      throw new Error(
        `No Claude Code sessions were found for ${canonicalWorktree}. Pass --session <id> to select one explicitly.`,
      );
    }
    if (options.selectSession) {
      const picked = await options.selectSession(sessions);
      if (!picked) {
        throw new Error(
          'Session selection cancelled; no Relay task was created and no files were modified.',
        );
      }
      selectedSessionId = picked;
    } else if (sessions.length === 1) {
      selectedSessionId = sessions[0]!.sessionId;
    } else if (
      !options.yes &&
      !options.previewOnly &&
      stdinIsTTY &&
      stdoutIsTTY
    ) {
      stdout.write(`Claude Code sessions for ${canonicalWorktree}:\n`);
      for (const [index, session] of sessions.entries()) {
        const label = session.title ?? session.firstPrompt ?? '(no prompt)';
        const branch = session.gitBranch ?? 'unknown';
        stdout.write(
          `  ${index + 1}. ${session.sessionId} (${session.modifiedAt}, ${branch}) - ${label}\n`,
        );
      }
      const prompt = createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      const answer = await prompt.question(
        `Select session [1-${sessions.length}] (or q to cancel): `,
      );
      prompt.close();
      const trimmed = answer.trim();
      if (!trimmed || /^q(?:uit)?$/i.test(trimmed)) {
        throw new Error(
          'Session selection cancelled; no Relay task was created and no files were modified.',
        );
      }
      const index = Number(trimmed);
      if (!Number.isInteger(index) || index < 1 || index > sessions.length) {
        throw new Error(`Invalid session selection: ${trimmed}.`);
      }
      selectedSessionId = sessions[index - 1]!.sessionId;
    } else {
      throw new Error(
        `Multiple Claude Code sessions found for ${canonicalWorktree}: ${sessions.map((s) => s.sessionId).join(', ')}. Rerun with --session <id>.`,
      );
    }
  }

  const transcript = await readClaudeSession(selectedSessionId, lookup);
  const binding = await bindRecoveryWorkspace(cwd, transcript.summary, lookup);
  assertWorkspaceBindingCompatible(binding);
  const preview = buildRecoveryPreview(transcript, binding, {
    request: options.request,
  });

  stdout.write(
    options.json
      ? `${JSON.stringify(preview, null, 2)}\n`
      : `${preview.previewText}\n`,
  );

  if (options.previewOnly) {
    return { preview, launched: false };
  }
  if (preview.launchBlockers.length > 0)
    throw new Error(preview.launchBlockers.join(' '));

  if (!options.yes) {
    let approved = false;
    if (options.confirm) {
      approved = await options.confirm(preview);
    } else {
      if (!stdinIsTTY || !stdoutIsTTY) {
        throw new Error(
          'Recovery confirmation requires an interactive terminal. Review with --preview or rerun with --yes --session <id>.',
        );
      }
      const prompt = createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      const answer = await prompt.question(
        `Approve takeover and launch codex in ${binding.worktreeRoot}? [y/N] `,
      );
      prompt.close();
      approved = /^y(?:es)?$/i.test(answer.trim());
    }
    if (!approved) {
      stdout.write(
        'Takeover cancelled; no Relay task was created and no files were modified.\n',
      );
      return { preview, launched: false, cancelled: true };
    }
  }

  const { preview: latestPreview } = await revalidateRecoveryPreview(
    cwd,
    preview,
    lookup,
  );
  const taskSetup = await ensureRecoveryTaskState(
    latestPreview.binding.authorityRoot,
    latestPreview,
  );

  const workspaceSelection = await resolveRecoveryWorkspace(
    latestPreview.binding,
    taskSetup.state.sessionId,
  );
  const checkpoint = await createCheckpoint(
    latestPreview.binding.authorityRoot,
    'Recover Claude Code session',
    latestPreview.binding.worktreeRoot,
    taskSetup.state.sessionId,
  );

  stdout.write('Launching codex...\n');
  const {
    result,
    state: finalState,
    runId,
  } = await launchAgent(
    latestPreview.binding.authorityRoot,
    checkpoint.state,
    getAgent('codex'),
    latestPreview.handoffPrompt,
    {
      model: options.model,
      effort: options.effort,
      workspace: workspaceSelection,
      operationId: options.operationId,
      terminalId: options.terminalId,
      expectedHandoffStateFingerprint: handoffStateFingerprint(
        checkpoint.state,
      ),
      expectedCoveredSnapshotId:
        latestPreview.revalidation.coveredSnapshotStatus === 'complete'
          ? latestPreview.revalidation.coveredSnapshotId
          : undefined,
      promptIsHandoff: true,
      failOnExhausted: options.failOnExhausted,
    },
  );

  if (result.exitCode !== 0) {
    process.exitCode = result.exitCode ?? 1;
    await reportExitHandoffSuggestion({
      projectRoot: latestPreview.binding.authorityRoot,
      state: finalState,
      agent: 'codex',
      runId,
      expectedSessionId: taskSetup.state.sessionId,
    });
  }

  return {
    preview: latestPreview,
    launched: true,
    runId,
    exitCode: result.exitCode,
    initializedTask: taskSetup.initializedTask,
    preservedExistingTask: taskSetup.preservedExistingTask,
  };
}
