import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  initializeProject,
  startTask,
} from '../../src/application/project-setup.js';
import { switchCommand } from '../../src/cli/switch.js';
import {
  ensureRecoveryTaskState,
  runClaudeRecoverySwitch,
} from '../../src/recovery/takeover.js';
import type { RecoveryPreview } from '../../src/recovery/types.js';
import { readState, updateState } from '../../src/state/store.js';

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];

async function makeTempGitRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'rirei-takeover-test-'));
  tempDirs.push(dir);
  await execFileAsync('git', ['init'], { cwd: dir });
  await execFileAsync('git', ['config', 'user.email', 'test@example.com'], {
    cwd: dir,
  });
  await execFileAsync('git', ['config', 'user.name', 'Test User'], {
    cwd: dir,
  });
  await writeFile(join(dir, 'README.md'), '# Test\n', 'utf8');
  await execFileAsync('git', ['add', 'README.md'], { cwd: dir });
  await execFileAsync('git', ['commit', '-m', 'Initial commit'], { cwd: dir });
  return dir;
}

function makeMinimalPreview(
  authorityRoot: string,
  originalRequestText = 'Recover the external Claude session',
): RecoveryPreview {
  return {
    schemaVersion: 1,
    sourceProvider: 'claude',
    targetAgent: 'codex',
    session: {
      sessionId: 'claude-session-12345678',
      sourceMode: 'local-jsonl',
      modifiedAt: '2026-12-10T00:00:00.000Z',
      sourceFingerprint: 'fp-session-1',
    },
    binding: {
      worktreeRoot: authorityRoot,
      authorityRoot,
      isPrimaryWorktree: true,
      branch: 'main',
      commit: '0000000000000000000000000000000000000000',
      gitSnapshot: {
        branch: 'main',
        commit: '0000000000000000000000000000000000000000',
        status: '',
        diffStat: '',
        patch: '',
        fingerprint: 'git-fp-1',
      },
      coveredSnapshot: {
        identity: {
          id: 'snap-1',
          coverage: { status: 'complete', reasons: [] },
        } as RecoveryPreview['binding']['coveredSnapshot']['identity'],
      } as RecoveryPreview['binding']['coveredSnapshot'],
      bindingStatus: 'matched',
      bindingDetail: 'Matched primary worktree',
    },
    coverage: {
      status: 'complete',
      reasons: [],
      totalLines: 1,
      parsedRecords: 1,
      malformedLines: 0,
      compacted: false,
      truncatedByLimit: false,
      hasPendingTools: false,
      hasPersistedToolOutputs: false,
      redactedEntries: 0,
      truncatedEntries: 0,
      omittedSidechainRecords: 0,
      omittedThinkingBlocks: 0,
      retainedBlockTypes: ['text'],
    },
    originalRequest: {
      index: 0,
      text: originalRequestText,
      redacted: false,
      truncated: false,
    },
    followUpPrompts: [],
    changedFiles: {
      staged: [],
      unstaged: [],
      untracked: [],
      all: [],
      omittedCount: 0,
    },
    historicalEvidence: [],
    warnings: [],
    launchBlockers: [],
    previewText: 'Recovery preview',
    handoffPrompt: 'Handoff prompt',
    budget: {
      maxCharacters: 6000,
      usedCharacters: 14,
      estimatedTokens: 4,
      omittedPrompts: 0,
      omittedEvidence: 0,
    },
    revalidation: {
      sessionId: 'claude-session-12345678',
      sourceFingerprint: 'fp-session-1',
      worktreeRoot: authorityRoot,
      authorityRoot,
      branch: 'main',
      commit: '0000000000000000000000000000000000000000',
      gitFingerprint: 'git-fp-1',
      coveredSnapshotId: 'snap-1',
      coveredSnapshotStatus: 'complete',
      previewDigest: 'digest-1',
    },
  };
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('runClaudeRecoverySwitch validation', () => {
  it('rejects unsupported --from providers', async () => {
    await expect(
      runClaudeRecoverySwitch({
        targetAgent: 'codex',
        fromProvider: 'gemini',
      }),
    ).rejects.toThrow(
      'External session recovery currently supports --from claude only.',
    );
  });

  it('rejects unsupported target agents with --from claude', async () => {
    await expect(
      runClaudeRecoverySwitch({
        targetAgent: 'claude',
        fromProvider: 'claude',
      }),
    ).rejects.toThrow(
      'External recovery from claude currently supports switching to codex only.',
    );
  });

  it('rejects --workspace with --from claude', async () => {
    await expect(
      runClaudeRecoverySwitch({
        targetAgent: 'codex',
        fromProvider: 'claude',
        workspace: 'ws-1',
      }),
    ).rejects.toThrow(
      'External recovery binds to the current checkout; run relay switch codex --from claude inside the target worktree without --workspace.',
    );
  });
});

describe('switchCommand recovery flag validation', () => {
  it('rejects --session without --from', async () => {
    const cmd = switchCommand();
    cmd.exitOverride();
    await expect(
      cmd.parseAsync(['node', 'switch', 'codex', '--session', 'abc']),
    ).rejects.toThrow(
      '--session, --request, --preview, and --json require --from <provider>.',
    );
  });

  it('rejects --preview without --from', async () => {
    const cmd = switchCommand();
    cmd.exitOverride();
    await expect(
      cmd.parseAsync(['node', 'switch', 'codex', '--preview']),
    ).rejects.toThrow(
      '--session, --request, --preview, and --json require --from <provider>.',
    );
  });

  it('rejects --json without --preview', async () => {
    const cmd = switchCommand();
    cmd.exitOverride();
    await expect(
      cmd.parseAsync(['node', 'switch', 'codex', '--from', 'claude', '--json']),
    ).rejects.toThrow('--json is only supported with --from ... --preview.');
  });
});

describe('ensureRecoveryTaskState', () => {
  it('lazily initializes .relay/ and starts a task with allowDirty when none exists', async () => {
    const repo = await makeTempGitRepo();
    await writeFile(join(repo, 'dirty.txt'), 'untracked change\n', 'utf8');
    const preview = makeMinimalPreview(repo, 'Fix the dirty worktree bug');

    const result = await ensureRecoveryTaskState(repo, preview);
    expect(result.initializedProject).toBe(true);
    expect(result.initializedTask).toBe(true);
    expect(result.preservedExistingTask).toBe(false);
    expect(result.state.task.status).toBe('active');
    expect(result.state.task.originalRequest).toBe(
      'Fix the dirty worktree bug',
    );

    const persisted = await readState(repo);
    expect(persisted.task.originalRequest).toBe('Fix the dirty worktree bug');
  });

  it('preserves an unrelated active task untouched', async () => {
    const repo = await makeTempGitRepo();
    await initializeProject(repo);
    await startTask(repo, 'Existing active task');
    await updateState(repo, (state) => ({
      ...state,
      task: {
        ...state.task,
        title: 'Custom Active Title',
      },
    }));

    const before = await readState(repo);
    const preview = makeMinimalPreview(repo, 'Recovered Claude request');
    await expect(ensureRecoveryTaskState(repo, preview)).rejects.toThrow(
      'An unrelated Relay task is active.',
    );
    expect(await readState(repo)).toEqual(before);
  });

  it('reuses the task already created for the same recovery session and worktree', async () => {
    const repo = await makeTempGitRepo();
    const preview = makeMinimalPreview(repo);
    const first = await ensureRecoveryTaskState(repo, preview);
    const second = await ensureRecoveryTaskState(repo, preview);

    expect(second.initializedTask).toBe(false);
    expect(second.state.sessionId).toBe(first.state.sessionId);
  });
});
