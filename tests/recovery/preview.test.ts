import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertWorkspaceBindingCompatible,
  bindRecoveryWorkspace,
  buildRecoveryPreview,
  classifyHistoricalEvidence,
} from '../../src/recovery/preview.js';
import type { ClaudeSessionTranscript } from '../../src/recovery/types.js';
import { createRepository } from '../helpers.js';

const execFileAsync = promisify(execFile);
const tempRoots: string[] = [];

async function makeTempRepo(): Promise<string> {
  const repo = await createRepository();
  tempRoots.push(repo);
  return repo;
}

function makeTranscript(
  overrides: Partial<ClaudeSessionTranscript> = {},
): ClaudeSessionTranscript {
  return {
    summary: {
      sessionId: 'sess-123',
      sourceMode: 'local-jsonl',
      modifiedAt: '2026-12-10T10:00:00.000Z',
      sourceFingerprint: 'fp-1',
      ...overrides.summary,
    },
    authoredPrompts: overrides.authoredPrompts ?? [
      {
        index: 0,
        text: 'Implement feature X',
        redacted: false,
        truncated: false,
      },
    ],
    toolOutcomes: overrides.toolOutcomes ?? [],
    assistantNotes: overrides.assistantNotes ?? [],
    coverage: {
      status: 'complete',
      reasons: [],
      totalLines: 10,
      parsedRecords: 10,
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
      ...overrides.coverage,
    },
    sourceFingerprint: overrides.sourceFingerprint ?? 'fp-1',
  };
}

afterEach(async () => {
  await Promise.all(
    tempRoots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('recovery preview', () => {
  it('binds matched, subdirectory, sibling worktree, different repo, and missing cwd without creating .relay', async () => {
    const repo = await makeTempRepo();
    const subDir = path.join(repo, 'src');
    await mkdir(subDir, { recursive: true });

    const matched = await bindRecoveryWorkspace(repo, {
      sessionId: 's1',
      cwd: repo,
    });
    expect(matched.bindingStatus).toBe('matched');
    expect(() => assertWorkspaceBindingCompatible(matched)).not.toThrow();

    const subMatched = await bindRecoveryWorkspace(repo, {
      sessionId: 's2',
      cwd: subDir,
    });
    expect(subMatched.bindingStatus).toBe('matched-subdirectory');
    expect(() => assertWorkspaceBindingCompatible(subMatched)).not.toThrow();

    const siblingWt = await mkdtemp(path.join(os.tmpdir(), 'rirei-wt-'));
    tempRoots.push(siblingWt);
    await execFileAsync(
      'git',
      ['worktree', 'add', '-b', 'sibling-branch', siblingWt, 'HEAD'],
      { cwd: repo },
    );

    const siblingBinding = await bindRecoveryWorkspace(repo, {
      sessionId: 's3',
      cwd: siblingWt,
    });
    expect(siblingBinding.bindingStatus).toBe('sibling-worktree-mismatch');
    expect(() => assertWorkspaceBindingCompatible(siblingBinding)).toThrow(
      /sibling-worktree-mismatch/,
    );

    const otherRepo = await makeTempRepo();
    const otherBinding = await bindRecoveryWorkspace(repo, {
      sessionId: 's4',
      cwd: otherRepo,
    });
    expect(otherBinding.bindingStatus).toBe('different-repository-mismatch');
    expect(() => assertWorkspaceBindingCompatible(otherBinding)).toThrow(
      /different-repository-mismatch/,
    );

    const unverifiedBinding = await bindRecoveryWorkspace(repo, {
      sessionId: 's5',
    });
    expect(unverifiedBinding.bindingStatus).toBe('unverified-session-cwd');
    expect(() =>
      assertWorkspaceBindingCompatible(unverifiedBinding),
    ).not.toThrow();

    // Confirm ZERO .relay directory was created
    await expect(lstat(path.join(repo, '.relay'))).rejects.toThrow();
  });

  it('detects staged, unstaged, and untracked files in changedFiles and previewText', async () => {
    const repo = await makeTempRepo();

    // Tracked file, then unstaged modification
    await writeFile(path.join(repo, 'tracked.txt'), 'initial\n', 'utf8');
    await execFileAsync('git', ['add', 'tracked.txt'], { cwd: repo });
    await execFileAsync('git', ['commit', '-m', 'Add tracked file'], {
      cwd: repo,
    });
    await writeFile(path.join(repo, 'tracked.txt'), 'modified\n', 'utf8');

    // Staged file
    await writeFile(path.join(repo, 'staged.txt'), 'staged\n', 'utf8');
    await execFileAsync('git', ['add', 'staged.txt'], { cwd: repo });

    // Untracked file
    await writeFile(path.join(repo, 'untracked.txt'), 'untracked\n', 'utf8');

    const binding = await bindRecoveryWorkspace(repo, {
      sessionId: 's-files',
      cwd: repo,
    });
    const transcript = makeTranscript({
      summary: {
        sessionId: 's-files',
        sourceMode: 'local-jsonl',
        cwd: repo,
        modifiedAt: '2026-12-10T10:00:00.000Z',
        sourceFingerprint: 'fp-files',
      },
    });

    const preview = buildRecoveryPreview(transcript, binding);
    expect(preview.changedFiles.staged).toContain('staged.txt');
    expect(preview.changedFiles.unstaged).toContain('tracked.txt');
    expect(preview.changedFiles.untracked).toContain('untracked.txt');
    expect(preview.previewText).toContain('staged.txt');
    expect(preview.previewText).toContain('tracked.txt');
    expect(preview.previewText).toContain('untracked.txt');
  });

  it('orders original request and follow-up corrections chronologically and warns when prompts are missing', async () => {
    const repo = await makeTempRepo();
    const binding = await bindRecoveryWorkspace(repo, {
      sessionId: 's-prompts',
      cwd: repo,
    });

    const transcript = makeTranscript({
      authoredPrompts: [
        { index: 0, text: 'First request', redacted: false, truncated: false },
        {
          index: 1,
          text: 'Second correction',
          redacted: false,
          truncated: false,
        },
        {
          index: 2,
          text: 'Third correction',
          redacted: false,
          truncated: false,
        },
      ],
    });
    const preview = buildRecoveryPreview(transcript, binding);
    expect(preview.originalRequest?.text).toBe('First request');
    expect(preview.followUpPrompts.map((p) => p.text)).toEqual([
      'Second correction',
      'Third correction',
    ]);
    const idx1 = preview.handoffPrompt.indexOf('First request');
    const idx2 = preview.handoffPrompt.indexOf('Second correction');
    const idx3 = preview.handoffPrompt.indexOf('Third correction');
    expect(idx1).toBeGreaterThan(-1);
    expect(idx2).toBeGreaterThan(idx1);
    expect(idx3).toBeGreaterThan(idx2);

    const emptyPromptsPreview = buildRecoveryPreview(
      makeTranscript({ authoredPrompts: [] }),
      binding,
    );
    expect(emptyPromptsPreview.originalRequest).toBeNull();
    expect(
      emptyPromptsPreview.warnings.some((w) =>
        w.includes('No authored human prompt'),
      ),
    ).toBe(true);
  });

  it('classifies historical evidence freshness accurately with hostObserved: false', async () => {
    const repo = await makeTempRepo();
    const cleanBinding = await bindRecoveryWorkspace(repo, {
      sessionId: 's-ev',
      cwd: repo,
    });

    const transcript = makeTranscript({
      toolOutcomes: [
        {
          toolUseId: 't1',
          toolName: 'Bash',
          command: 'npm test',
          outcome: 'reported_success',
          exitCode: 0,
          hostObserved: false,
          partial: false,
          redacted: false,
          truncated: false,
        },
        {
          toolUseId: 't2',
          toolName: 'Edit',
          filePath: 'src/a.ts',
          outcome: 'reported_success',
          exitCode: 0,
          hostObserved: false,
          partial: false,
          redacted: false,
          truncated: false,
        },
        {
          toolUseId: 't3',
          toolName: 'Bash',
          command: 'npm run lint',
          outcome: 'reported_failure',
          exitCode: 1,
          hostObserved: false,
          partial: false,
          redacted: false,
          truncated: false,
        },
        {
          toolUseId: 't4',
          toolName: 'Bash',
          command: 'npm run build',
          outcome: 'pending',
          exitCode: null,
          hostObserved: false,
          partial: true,
          redacted: false,
          truncated: false,
        },
        {
          toolUseId: 't5',
          toolName: 'Bash',
          command: 'npm run typecheck',
          outcome: 'reported_success',
          exitCode: 0,
          hostObserved: false,
          partial: false,
          redacted: false,
          truncated: false,
        },
      ],
    });

    const items = classifyHistoricalEvidence(transcript, cleanBinding);
    expect(items.every((i) => i.hostObserved === false)).toBe(true);
    expect(items[0]?.freshness).toBe('stale-after-edits');
    expect(items[2]?.freshness).toBe('historical-failure');
    expect(items[3]?.freshness).toBe('unknown-pending');
    expect(items[4]?.freshness).toBe('historical-unverified');

    // Dirty tree makes even the last passing test stale-after-edits
    await writeFile(path.join(repo, 'dirty.txt'), 'dirty\n', 'utf8');
    const dirtyBinding = await bindRecoveryWorkspace(repo, {
      sessionId: 's-ev',
      cwd: repo,
    });
    const dirtyItems = classifyHistoricalEvidence(transcript, dirtyBinding);
    expect(dirtyItems[4]?.freshness).toBe('stale-after-edits');
  });

  it('enforces prompt budget, redacts secrets, and updates previewDigest on Git or transcript changes', async () => {
    const repo = await makeTempRepo();
    const binding = await bindRecoveryWorkspace(repo, {
      sessionId: 's-budget',
      cwd: repo,
    });

    const longFollowUps = Array.from({ length: 10 }, (_, i) => ({
      index: i + 1,
      text: `Follow-up ${i + 1}: ` + 'x'.repeat(200),
      redacted: false,
      truncated: false,
    }));

    const transcript = makeTranscript({
      authoredPrompts: [
        {
          index: 0,
          text: 'Use key sk-ant-abcdefghijklmnopqrstuvwxyz0123456789',
          redacted: false,
          truncated: false,
        },
        ...longFollowUps,
      ],
    });

    const preview = buildRecoveryPreview(transcript, binding, {
      maxPromptCharacters: 900,
    });
    expect(preview.handoffPrompt.length).toBeLessThanOrEqual(900);
    expect(preview.handoffPrompt).not.toContain(
      'sk-ant-abcdefghijklmnopqrstuvwxyz0123456789',
    );
    expect(preview.handoffPrompt).toContain(
      '[REDACTED_SECRET:anthropic_api_key]',
    );
    expect(preview.budget.omittedPrompts).toBeGreaterThan(0);
    expect(preview.launchBlockers.join(' ')).toContain('--request');
    expect(preview.previewText.endsWith(preview.handoffPrompt)).toBe(true);

    // Digest sensitivity to transcript change
    const modifiedTranscript = makeTranscript({
      ...transcript,
      sourceFingerprint: 'fp-2',
    });
    const preview2 = buildRecoveryPreview(modifiedTranscript, binding, {
      maxPromptCharacters: 900,
    });
    expect(preview2.revalidation.previewDigest).not.toBe(
      preview.revalidation.previewDigest,
    );

    // Digest sensitivity to Git change
    await writeFile(path.join(repo, 'new.txt'), 'hello\n', 'utf8');
    const binding2 = await bindRecoveryWorkspace(repo, {
      sessionId: 's-budget',
      cwd: repo,
    });
    const preview3 = buildRecoveryPreview(transcript, binding2, {
      maxPromptCharacters: 900,
    });
    expect(preview3.revalidation.previewDigest).not.toBe(
      preview.revalidation.previewDigest,
    );
  });
});
