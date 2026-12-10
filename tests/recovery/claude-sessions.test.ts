import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  encodeClaudeProjectDir,
  getClaudeSessionInfo,
  listClaudeSessions,
  parseClaudeSessionJsonl,
  readClaudeSession,
  resolveClaudeConfigDir,
} from '../../src/recovery/claude-sessions.js';
import {
  RECOVERY_PROMPT_ENTRY_LIMIT,
  RECOVERY_TOOL_EXCERPT_LIMIT,
  type ClaudeAgentSdkLike,
} from '../../src/recovery/types.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('claude-sessions', () => {
  it('encodes project directories and resolves config dir', () => {
    expect(encodeClaudeProjectDir('/Users/dev/my-app')).toBe(
      '-Users-dev-my-app',
    );
    expect(
      resolveClaudeConfigDir({
        claudeConfigDir: '/custom/claude',
        env: { CLAUDE_CONFIG_DIR: '/env/claude' },
      }),
    ).toBe('/custom/claude');
    expect(
      resolveClaudeConfigDir({
        env: { CLAUDE_CONFIG_DIR: '/env/claude' },
      }),
    ).toBe('/env/claude');
  });

  it('preserves authored prompts verbatim in chronological order and excludes meta/thinking/tool-only records', () => {
    const jsonl = [
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        timestamp: '2026-01-01T00:00:00Z',
        cwd: '/repo',
        gitBranch: 'main',
        message: { role: 'user', content: 'Initial request:\r\nFix login bug' },
      }),
      JSON.stringify({
        type: 'user',
        uuid: 'u-meta',
        parentUuid: 'u1',
        isMeta: true,
        message: { role: 'user', content: 'System meta prompt' },
      }),
      JSON.stringify({
        type: 'user',
        uuid: 'u-vis',
        parentUuid: 'u-meta',
        isVisibleInTranscriptOnly: true,
        message: { role: 'user', content: 'Transcript only note' },
      }),
      JSON.stringify({
        type: 'assistant',
        uuid: 'a1',
        parentUuid: 'u-vis',
        timestamp: '2026-01-01T00:00:05Z',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'Secret internal reasoning' },
            { type: 'text', text: 'Checking auth handler.' },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        uuid: 'u2',
        parentUuid: 'a1',
        timestamp: '2026-01-01T00:01:00Z',
        message: {
          role: 'user',
          content: [{ type: 'text', text: 'Late correction: also add tests' }],
        },
      }),
    ].join('\n');

    const transcript = parseClaudeSessionJsonl(jsonl, {
      sessionId: 'sess-prompts',
    });

    expect(transcript.authoredPrompts.map((p) => p.text)).toEqual([
      'Initial request:\nFix login bug',
      'Late correction: also add tests',
    ]);
    expect(transcript.authoredPrompts.map((p) => p.index)).toEqual([0, 1]);
    expect(transcript.assistantNotes.map((n) => n.text)).toEqual([
      'Checking auth handler.',
    ]);
    expect(transcript.coverage.omittedThinkingBlocks).toBe(1);
    expect(transcript.coverage.status).toBe('complete');
  });

  it('pairs Bash, Edit, and Write tool calls with reported_success, reported_failure, interrupted, and pending outcomes', () => {
    const jsonl = [
      JSON.stringify({
        type: 'user',
        message: { role: 'user', content: 'Run checks and edit' },
      }),
      JSON.stringify({
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 't-bash-ok',
              name: 'Bash',
              input: { command: 'npm test' },
            },
            {
              type: 'tool_use',
              id: 't-bash-fail',
              name: 'Bash',
              input: { command: 'npm run lint' },
            },
            {
              type: 'tool_use',
              id: 't-edit-int',
              name: 'Edit',
              input: { file_path: 'src/a.ts' },
            },
            {
              type: 'tool_use',
              id: 't-write-pend',
              name: 'Write',
              input: { path: 'src/b.ts' },
            },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 't-bash-ok',
              content: 'All tests passed',
            },
            {
              type: 'tool_result',
              tool_use_id: 't-bash-fail',
              is_error: true,
              content: 'Lint error',
            },
          ],
        },
        toolUseResult: { exitCode: 1 },
      }),
      JSON.stringify({
        type: 'user',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 't-edit-int',
              content: 'Interrupted by user',
            },
          ],
        },
        toolUseResult: { interrupted: true },
      }),
    ].join('\n');

    const transcript = parseClaudeSessionJsonl(jsonl, {
      sessionId: 'sess-tools',
    });

    expect(transcript.toolOutcomes).toHaveLength(4);
    const byId = new Map(transcript.toolOutcomes.map((t) => [t.toolUseId, t]));

    expect(byId.get('t-bash-ok')).toMatchObject({
      toolName: 'Bash',
      command: 'npm test',
      outcome: 'reported_failure', // shared toolUseResult.exitCode: 1 on that record
      hostObserved: false,
    });
    expect(byId.get('t-bash-fail')).toMatchObject({
      toolName: 'Bash',
      outcome: 'reported_failure',
      exitCode: 1,
      hostObserved: false,
    });
    expect(byId.get('t-edit-int')).toMatchObject({
      toolName: 'Edit',
      filePath: 'src/a.ts',
      outcome: 'interrupted',
      hostObserved: false,
    });
    expect(byId.get('t-write-pend')).toMatchObject({
      toolName: 'Write',
      filePath: 'src/b.ts',
      outcome: 'pending',
      exitCode: null,
      hostObserved: false,
    });
    expect(transcript.coverage.hasPendingTools).toBe(true);
    expect(transcript.coverage.status).toBe('partial');
  });

  it('detects partial coverage signals: compaction, malformed lines, persistedOutputPath, truncation, redaction, and empty session', () => {
    const secretPrompt =
      'Use key sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456 ' +
      'x'.repeat(RECOVERY_PROMPT_ENTRY_LIMIT + 50);
    const longOutput = 'y'.repeat(RECOVERY_TOOL_EXCERPT_LIMIT + 100);

    const jsonl = [
      JSON.stringify({
        type: 'system',
        subtype: 'compact_boundary',
      }),
      '{not valid json',
      JSON.stringify({
        type: 'user',
        isCompactSummary: true,
        message: { role: 'user', content: 'Compacted summary' },
      }),
      JSON.stringify({
        type: 'user',
        message: { role: 'user', content: secretPrompt },
      }),
      JSON.stringify({
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 't1',
              name: 'Bash',
              input: { command: 'echo hi' },
            },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        message: {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 't1', content: longOutput },
          ],
        },
        toolUseResult: {
          persistedOutputPath: '/nonexistent/persisted-output.txt',
          persistedOutputSize: 99999,
        },
      }),
    ].join('\n');

    const transcript = parseClaudeSessionJsonl(jsonl, {
      sessionId: 'sess-partial',
    });

    expect(transcript.coverage.compacted).toBe(true);
    expect(transcript.coverage.malformedLines).toBe(1);
    expect(transcript.coverage.hasPersistedToolOutputs).toBe(true);
    expect(transcript.coverage.redactedEntries).toBeGreaterThanOrEqual(1);
    expect(transcript.coverage.truncatedEntries).toBeGreaterThanOrEqual(2);
    expect(transcript.coverage.status).toBe('partial');
    expect(transcript.authoredPrompts[0]?.text).toContain(
      '[REDACTED_SECRET:anthropic_api_key]',
    );
    expect(transcript.authoredPrompts[0]?.text.length).toBeLessThanOrEqual(
      RECOVERY_PROMPT_ENTRY_LIMIT,
    );
    expect(transcript.toolOutcomes[0]?.partial).toBe(true);

    const emptyTranscript = parseClaudeSessionJsonl('', {
      sessionId: 'sess-empty',
    });
    expect(emptyTranscript.coverage.status).toBe('empty');
  });

  it('resolves parentUuid active branch and falls back on broken chain', () => {
    const branchedJsonl = [
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        message: { role: 'user', content: 'Root prompt' },
      }),
      JSON.stringify({
        type: 'user',
        uuid: 'u-abandoned',
        parentUuid: 'u1',
        message: { role: 'user', content: 'Abandoned rewind branch' },
      }),
      JSON.stringify({
        type: 'user',
        uuid: 'u2',
        parentUuid: 'u1',
        message: { role: 'user', content: 'Active branch prompt' },
      }),
      JSON.stringify({
        type: 'last-prompt',
        leafUuid: 'u2',
      }),
    ].join('\n');

    const branched = parseClaudeSessionJsonl(branchedJsonl, {
      sessionId: 'sess-branch',
    });
    expect(branched.authoredPrompts.map((p) => p.text)).toEqual([
      'Root prompt',
      'Active branch prompt',
    ]);
    expect(branched.coverage.reasons).not.toContain('broken-parent-chain');

    const brokenJsonl = [
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        parentUuid: 'missing-parent',
        message: { role: 'user', content: 'Orphaned prompt' },
      }),
    ].join('\n');

    const broken = parseClaudeSessionJsonl(brokenJsonl, {
      sessionId: 'sess-broken',
    });
    expect(broken.authoredPrompts.map((p) => p.text)).toEqual([
      'Orphaned prompt',
    ]);
    expect(broken.coverage.reasons).toContain('broken-parent-chain');
    expect(broken.coverage.status).toBe('partial');
  });

  it('lists, inspects, and reads sessions from temp CLAUDE_CONFIG_DIR, including sibling worktree discovery, symlink rejection, traversal rejection, and SDK preference', async () => {
    const configDir = await makeTempDir('claude-cfg-');
    const repoDir = await makeTempDir('repo-main-');
    const siblingDir = await makeTempDir('repo-sibling-');

    const mainProjDir = path.join(
      configDir,
      'projects',
      encodeClaudeProjectDir(path.resolve(repoDir)),
    );
    const siblingProjDir = path.join(
      configDir,
      'projects',
      encodeClaudeProjectDir(path.resolve(siblingDir)),
    );
    await mkdir(mainProjDir, { recursive: true });
    await mkdir(siblingProjDir, { recursive: true });

    const mainSessionFile = path.join(mainProjDir, 'sess-main.jsonl');
    await writeFile(
      mainSessionFile,
      JSON.stringify({
        type: 'user',
        cwd: repoDir,
        message: { role: 'user', content: 'Main worktree prompt' },
      }) + '\n',
      'utf8',
    );

    const siblingSessionFile = path.join(siblingProjDir, 'sess-sib.jsonl');
    await writeFile(
      siblingSessionFile,
      JSON.stringify({
        type: 'user',
        cwd: siblingDir,
        message: { role: 'user', content: 'Sibling worktree prompt' },
      }) + '\n',
      'utf8',
    );

    const symlinkFile = path.join(mainProjDir, 'sess-link.jsonl');
    if (process.platform !== 'win32')
      await symlink(mainSessionFile, symlinkFile);

    const listed = await listClaudeSessions({
      dir: repoDir,
      claudeConfigDir: configDir,
    });
    expect(listed.map((s) => s.sessionId)).toEqual(['sess-main']);

    const sibInfo = await getClaudeSessionInfo('sess-sib', {
      dir: repoDir,
      claudeConfigDir: configDir,
    });
    expect(sibInfo?.cwd).toBe(siblingDir);

    const sibTranscript = await readClaudeSession('sess-sib', {
      dir: repoDir,
      claudeConfigDir: configDir,
    });
    expect(sibTranscript.authoredPrompts[0]?.text).toBe(
      'Sibling worktree prompt',
    );

    await expect(
      readClaudeSession('sess-link', {
        dir: repoDir,
        claudeConfigDir: configDir,
      }),
    ).rejects.toThrow(/not found/i);

    await expect(
      readClaudeSession('../escape', {
        dir: repoDir,
        claudeConfigDir: configDir,
      }),
    ).rejects.toThrow(/Invalid Claude session ID/);

    const mockSdk: ClaudeAgentSdkLike = {
      listSessions: vi.fn(async () => [
        {
          sessionId: 'sess-main',
          cwd: repoDir,
          firstPrompt: 'From SDK',
          lastModified: 1700000000000,
        },
      ]),
      getSessionInfo: vi.fn(async () => ({
        sessionId: 'sess-main',
        cwd: repoDir,
        customTitle: 'SDK Title',
      })),
      getSessionMessages: vi.fn(async () => [
        {
          type: 'user',
          message: { role: 'user', content: 'SDK message prompt' },
        },
      ]),
    };

    const sdkList = await listClaudeSessions({
      dir: repoDir,
      claudeConfigDir: configDir,
      sdk: mockSdk,
    });
    expect(sdkList[0]?.sourceMode).toBe('agent-sdk');
    expect(mockSdk.listSessions).toHaveBeenCalledTimes(1);

    const sdkRead = await readClaudeSession('sess-main', {
      dir: repoDir,
      claudeConfigDir: configDir,
      sdk: mockSdk,
    });
    expect(sdkRead.summary.sourceMode).toBe('agent-sdk');
    expect(sdkRead.summary.title).toBe('SDK Title');
    expect(sdkRead.authoredPrompts[0]?.text).toBe('SDK message prompt');
  });
});
