import { execFile } from 'node:child_process';
import {
  access,
  appendFile,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runClaudeRecoverySwitch } from '../../src/recovery/takeover.js';
import type { RecoveryPreview } from '../../src/recovery/types.js';
import { readState } from '../../src/state/store.js';
import {
  readRegistry,
  resolveWorkspace,
} from '../../src/worktrees/registry.js';
import { createRepository, removeRepository } from '../helpers.js';

const execFileAsync = promisify(execFile);
const directories: string[] = [];
const dataHomes: string[] = [];
let previousDataHome: string | undefined;

const entrypoint = fileURLToPath(
  new URL('../../src/index.ts', import.meta.url),
);
const tsxLoader = new URL(
  '../../node_modules/tsx/dist/loader.mjs',
  import.meta.url,
).href;

async function relay(
  cwd: string,
  ...args: string[]
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(
    process.execPath,
    ['--import', tsxLoader, entrypoint, ...args],
    {
      cwd,
      encoding: 'utf8',
    },
  );
}

async function relayWithEnv(
  cwd: string,
  env: NodeJS.ProcessEnv,
  ...args: string[]
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(
    process.execPath,
    ['--import', tsxLoader, entrypoint, ...args],
    {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, ...env },
    },
  );
}

async function writeFakeExecutable(
  directory: string,
  name: string,
  script: string,
): Promise<string> {
  if (process.platform === 'win32') {
    const nodeScript = path.join(directory, `${name}.cjs`);
    const executable = path.join(directory, `${name}.cmd`);
    await writeFile(nodeScript, script);
    await writeFile(
      executable,
      `@echo off\r\n"${process.execPath}" "${nodeScript}" %*\r\n`,
    );
    return executable;
  }
  const executable = path.join(directory, name);
  await writeFile(executable, script);
  await chmod(executable, 0o700);
  return executable;
}

function encodeClaudeProjectDir(dir: string): string {
  return dir.replace(/[^a-zA-Z0-9]/g, '-');
}

async function writeClaudeSession(
  claudeConfigDir: string,
  cwd: string,
  sessionId: string,
  records: Array<Record<string, unknown> | string>,
): Promise<string> {
  const canonicalCwd = await realpath(cwd);
  const projectDir = path.join(
    claudeConfigDir,
    'projects',
    encodeClaudeProjectDir(canonicalCwd),
  );
  await mkdir(projectDir, { recursive: true });
  const sessionFile = path.join(projectDir, `${sessionId}.jsonl`);
  const content =
    records
      .map((entry) =>
        typeof entry === 'string' ? entry : JSON.stringify(entry),
      )
      .join('\n') + '\n';
  await writeFile(sessionFile, content, 'utf8');
  return sessionFile;
}

async function setupFakeCodexEnvironment(): Promise<{
  binDir: string;
  codexHome: string;
  claudeConfigDir: string;
  logFile: string;
  env: NodeJS.ProcessEnv;
}> {
  const root = await mkdtemp(path.join(tmpdir(), 'rirei-claude-rec-'));
  directories.push(root);
  const binDir = path.join(root, 'bin');
  const codexHome = path.join(root, 'codex-home');
  const claudeConfigDir = path.join(root, 'claude-config');
  const logFile = path.join(root, 'codex-invocations.jsonl');
  await mkdir(binDir, { recursive: true });
  await mkdir(codexHome, { recursive: true });
  await mkdir(claudeConfigDir, { recursive: true });

  await writeFakeExecutable(
    binDir,
    'codex',
    `#!/usr/bin/env node
const fs = require('node:fs');
const logFile = process.env.FAKE_CODEX_LOG;
const record = {
  pwd: fs.realpathSync(process.cwd()),
  argv: process.argv.slice(2),
  prompt: process.argv[process.argv.length - 1] ?? '',
};
fs.appendFileSync(logFile, JSON.stringify(record) + '\\n', 'utf8');
process.exit(0);
`,
  );

  return {
    binDir,
    codexHome,
    claudeConfigDir,
    logFile,
    env: {
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
      CODEX_HOME: codexHome,
      CLAUDE_CONFIG_DIR: claudeConfigDir,
      FAKE_CODEX_LOG: logFile,
    },
  };
}

async function readCodexInvocations(
  logFile: string,
): Promise<Array<{ pwd: string; argv: string[]; prompt: string }>> {
  try {
    const raw = await readFile(logFile, 'utf8');
    return raw
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(
        (line) =>
          JSON.parse(line) as { pwd: string; argv: string[]; prompt: string },
      );
  } catch {
    return [];
  }
}

async function exists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

beforeEach(async () => {
  previousDataHome = process.env.RIREI_DATA_HOME;
  const home = await mkdtemp(path.join(tmpdir(), 'rirei-cli-rec-'));
  dataHomes.push(home);
  process.env.RIREI_DATA_HOME = home;
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (previousDataHome === undefined) delete process.env.RIREI_DATA_HOME;
  else process.env.RIREI_DATA_HOME = previousDataHome;
  await Promise.all([
    ...directories
      .splice(0, directories.length)
      .map((dir) => removeRepository(dir)),
    ...dataHomes
      .splice(0, dataHomes.length)
      .map((dir) => rm(dir, { recursive: true, force: true })),
  ]);
});

describe('relay switch --from claude end-to-end recovery', () => {
  it('1. initializes .relay/ only on takeover when no prior Rirei task exists and launches fake codex in repo realpath', async () => {
    const repo = await createRepository();
    directories.push(repo);
    const canonicalRepo = await realpath(repo);
    const harness = await setupFakeCodexEnvironment();
    const sessionId = 'session-no-prior-task';

    await writeClaudeSession(harness.claudeConfigDir, repo, sessionId, [
      {
        type: 'user',
        uuid: 'u1',
        sessionId,
        timestamp: '2026-04-01T10:00:00.000Z',
        cwd: canonicalRepo,
        message: {
          role: 'user',
          content: 'Implement the health check endpoint.',
        },
      },
    ]);

    expect(await exists(path.join(repo, '.relay'))).toBe(false);

    await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      sessionId,
      '--yes',
    );

    expect(await exists(path.join(repo, '.relay'))).toBe(true);
    const invocations = await readCodexInvocations(harness.logFile);
    expect(invocations).toHaveLength(1);
    expect(invocations[0]?.pwd).toBe(canonicalRepo);
    expect(invocations[0]?.prompt).toContain(
      'Implement the health check endpoint.',
    );
    expect(invocations[0]?.prompt.length).toBeLessThanOrEqual(6_000);
  });

  it('2. preserves initial request and late correction in chronological order in preview and codex prompt', async () => {
    const repo = await createRepository();
    directories.push(repo);
    const canonicalRepo = await realpath(repo);
    const harness = await setupFakeCodexEnvironment();
    const sessionId = 'session-late-correction';

    await writeClaudeSession(harness.claudeConfigDir, repo, sessionId, [
      {
        type: 'user',
        uuid: 'u1',
        sessionId,
        timestamp: '2026-04-01T10:00:00.000Z',
        cwd: canonicalRepo,
        message: {
          role: 'user',
          content: 'Use XML format for the config output.',
        },
      },
      {
        type: 'assistant',
        uuid: 'a1',
        sessionId,
        timestamp: '2026-04-01T10:00:30.000Z',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'I will use XML.' }],
        },
      },
      {
        type: 'user',
        uuid: 'u2',
        sessionId,
        timestamp: '2026-04-01T10:01:00.000Z',
        cwd: canonicalRepo,
        message: {
          role: 'user',
          content: 'Actually, switch to JSON instead of XML.',
        },
      },
    ]);

    const { stdout: previewOut } = await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      sessionId,
      '--preview',
      '--json',
    );
    const preview = JSON.parse(previewOut) as RecoveryPreview;
    expect(preview.originalRequest?.text).toContain(
      'Use XML format for the config output.',
    );
    expect(preview.followUpPrompts.map((p) => p.text)).toContain(
      'Actually, switch to JSON instead of XML.',
    );

    await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      sessionId,
      '--yes',
    );

    const invocations = await readCodexInvocations(harness.logFile);
    expect(invocations).toHaveLength(1);
    const prompt = invocations[0]?.prompt ?? '';
    const firstIdx = prompt.indexOf('Use XML format for the config output.');
    const secondIdx = prompt.indexOf(
      'Actually, switch to JSON instead of XML.',
    );
    expect(firstIdx).toBeGreaterThanOrEqual(0);
    expect(secondIdx).toBeGreaterThan(firstIdx);
  });

  it('3. lists staged, unstaged, and untracked files and preserves their exact contents and git status after preview and launch', async () => {
    const repo = await createRepository();
    directories.push(repo);
    const canonicalRepo = await realpath(repo);
    const harness = await setupFakeCodexEnvironment();
    const sessionId = 'session-dirty-worktree';

    const stagedContent = 'export const staged = 1;\n';
    const unstagedContent = '# Test\nunstaged edit\n';
    const untrackedContent = 'untracked notes\n';

    await writeFile(path.join(repo, 'staged.ts'), stagedContent, 'utf8');
    await execFileAsync('git', ['add', 'staged.ts'], { cwd: repo });
    await writeFile(path.join(repo, 'README.md'), unstagedContent, 'utf8');
    await writeFile(path.join(repo, 'untracked.txt'), untrackedContent, 'utf8');

    const { stdout: statusBefore } = await execFileAsync(
      'git',
      ['status', '--porcelain'],
      { cwd: repo, encoding: 'utf8' },
    );

    await writeClaudeSession(harness.claudeConfigDir, repo, sessionId, [
      {
        type: 'user',
        uuid: 'u1',
        sessionId,
        timestamp: '2026-04-01T10:00:00.000Z',
        cwd: canonicalRepo,
        message: { role: 'user', content: 'Keep working on dirty files.' },
      },
    ]);

    const { stdout: previewOut } = await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      sessionId,
      '--preview',
      '--json',
    );
    const preview = JSON.parse(previewOut) as RecoveryPreview;
    expect(preview.changedFiles.staged).toContain('staged.ts');
    expect(preview.changedFiles.unstaged).toContain('README.md');
    expect(preview.changedFiles.untracked).toContain('untracked.txt');

    const { stdout: statusAfterPreview } = await execFileAsync(
      'git',
      ['status', '--porcelain'],
      { cwd: repo, encoding: 'utf8' },
    );
    expect(statusAfterPreview).toBe(statusBefore);

    await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      sessionId,
      '--yes',
    );

    const { stdout: statusAfterLaunch } = await execFileAsync(
      'git',
      ['status', '--porcelain'],
      { cwd: repo, encoding: 'utf8' },
    );
    expect(statusAfterLaunch).toBe(statusBefore);
    expect(await readFile(path.join(repo, 'staged.ts'), 'utf8')).toBe(
      stagedContent,
    );
    expect(await readFile(path.join(repo, 'README.md'), 'utf8')).toBe(
      unstagedContent,
    );
    expect(await readFile(path.join(repo, 'untracked.txt'), 'utf8')).toBe(
      untrackedContent,
    );
  });

  it('4. surfaces failed Bash tool_use as historical failure with hostObserved: false', async () => {
    const repo = await createRepository();
    directories.push(repo);
    const canonicalRepo = await realpath(repo);
    const harness = await setupFakeCodexEnvironment();
    const sessionId = 'session-tool-failure';

    await writeClaudeSession(harness.claudeConfigDir, repo, sessionId, [
      {
        type: 'user',
        uuid: 'u1',
        sessionId,
        timestamp: '2026-04-01T10:00:00.000Z',
        cwd: canonicalRepo,
        message: { role: 'user', content: 'Run the linter.' },
      },
      {
        type: 'assistant',
        uuid: 'a1',
        sessionId,
        timestamp: '2026-04-01T10:00:10.000Z',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_fail_1',
              name: 'Bash',
              input: { command: 'npm run lint' },
            },
          ],
        },
      },
      {
        type: 'user',
        uuid: 'u2',
        sessionId,
        timestamp: '2026-04-01T10:00:15.000Z',
        cwd: canonicalRepo,
        toolUseResult: { code: 2, stderr: 'Lint failed on src/app.ts' },
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_fail_1',
              is_error: true,
              content: 'Lint failed on src/app.ts (exit 2)',
            },
          ],
        },
      },
    ]);

    const { stdout: previewOut } = await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      sessionId,
      '--preview',
      '--json',
    );
    const preview = JSON.parse(previewOut) as RecoveryPreview;
    const failedItem = preview.historicalEvidence.find(
      (item) => item.toolUseId === 'toolu_fail_1',
    );
    expect(failedItem).toBeDefined();
    expect(failedItem?.freshness).toBe('historical-failure');
    expect(failedItem?.hostObserved).toBe(false);
    expect(failedItem?.exitCode).toBe(2);

    await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      sessionId,
      '--yes',
    );
    const invocations = await readCodexInvocations(harness.logFile);
    expect(invocations).toHaveLength(1);
    expect(invocations[0]?.prompt).toContain('npm run lint');
    expect(invocations[0]?.prompt.toLowerCase()).toContain('fail');
  });

  it('5. marks older passing test as stale-after-edits with hostObserved: false and imports no verificationReceipts or tests into state.json', async () => {
    const repo = await createRepository();
    directories.push(repo);
    const canonicalRepo = await realpath(repo);
    const harness = await setupFakeCodexEnvironment();
    const sessionId = 'session-stale-test';

    await writeClaudeSession(harness.claudeConfigDir, repo, sessionId, [
      {
        type: 'user',
        uuid: 'u1',
        sessionId,
        timestamp: '2026-04-01T10:00:00.000Z',
        cwd: canonicalRepo,
        message: { role: 'user', content: 'Run tests and then edit.' },
      },
      {
        type: 'assistant',
        uuid: 'a1',
        sessionId,
        timestamp: '2026-04-01T10:00:05.000Z',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_test_pass',
              name: 'Bash',
              input: { command: 'npm test' },
            },
          ],
        },
      },
      {
        type: 'user',
        uuid: 'u2',
        sessionId,
        timestamp: '2026-04-01T10:00:10.000Z',
        cwd: canonicalRepo,
        toolUseResult: { code: 0, stdout: 'All tests passed' },
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_test_pass',
              is_error: false,
              content: 'All tests passed',
            },
          ],
        },
      },
      {
        type: 'assistant',
        uuid: 'a2',
        sessionId,
        timestamp: '2026-04-01T10:00:20.000Z',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_edit_later',
              name: 'Edit',
              input: { file_path: 'README.md' },
            },
          ],
        },
      },
    ]);

    const { stdout: previewOut } = await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      sessionId,
      '--preview',
      '--json',
    );
    const preview = JSON.parse(previewOut) as RecoveryPreview;
    const testItem = preview.historicalEvidence.find(
      (item) => item.toolUseId === 'toolu_test_pass',
    );
    expect(testItem).toBeDefined();
    expect(testItem?.freshness).toBe('stale-after-edits');
    expect(testItem?.hostObserved).toBe(false);

    await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      sessionId,
      '--yes',
    );

    const invocations = await readCodexInvocations(harness.logFile);
    expect(invocations[0]?.prompt.toLowerCase()).toContain('stale');

    const state = await readState(repo);
    expect(state?.verificationReceipts ?? []).toHaveLength(0);
    expect(state?.tests ?? []).toHaveLength(0);
  });

  it('6. --preview, --preview --json, and interactive confirm=false create no .relay/ and do not run fake codex', async () => {
    const repo = await createRepository();
    directories.push(repo);
    const canonicalRepo = await realpath(repo);
    const harness = await setupFakeCodexEnvironment();
    const sessionId = 'session-preview-cancel';

    await writeClaudeSession(harness.claudeConfigDir, repo, sessionId, [
      {
        type: 'user',
        uuid: 'u1',
        sessionId,
        timestamp: '2026-04-01T10:00:00.000Z',
        cwd: canonicalRepo,
        message: { role: 'user', content: 'Preview only test.' },
      },
    ]);

    const textPreview = await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      sessionId,
      '--preview',
    );
    expect(textPreview.stdout).toContain('Preview only test.');
    expect(await exists(path.join(repo, '.relay'))).toBe(false);
    expect(await readCodexInvocations(harness.logFile)).toHaveLength(0);

    const jsonPreview = await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      sessionId,
      '--preview',
      '--json',
    );
    const parsed = JSON.parse(jsonPreview.stdout) as RecoveryPreview;
    expect(parsed.session.sessionId).toBe(sessionId);
    expect(await exists(path.join(repo, '.relay'))).toBe(false);
    expect(await readCodexInvocations(harness.logFile)).toHaveLength(0);

    const cancelResult = await runClaudeRecoverySwitch({
      cwd: repo,
      targetAgent: 'codex',
      fromProvider: 'claude',
      sessionId,
      lookupOptions: {
        claudeConfigDir: harness.claudeConfigDir,
        sdk: null,
      },
      stdout: { write: () => true },
      confirm: async () => false,
    });
    expect(cancelResult.launched).toBe(false);
    expect(cancelResult.cancelled).toBe(true);
    expect(await exists(path.join(repo, '.relay'))).toBe(false);
    expect(await readCodexInvocations(harness.logFile)).toHaveLength(0);
  });

  it('7. registers and launches in the existing linked worktree', async () => {
    const repo = await createRepository();
    directories.push(repo);
    const harness = await setupFakeCodexEnvironment();

    const wtRoot = await mkdtemp(path.join(tmpdir(), 'rirei-wt-a-'));
    directories.push(wtRoot);
    const wtA = path.join(wtRoot, 'wt-a');
    await execFileAsync('git', ['worktree', 'add', '-b', 'feat/wt-a', wtA], {
      cwd: repo,
    });
    const canonicalWtA = await realpath(wtA);

    const sessionId = 'session-wt-a';
    await writeClaudeSession(harness.claudeConfigDir, wtA, sessionId, [
      {
        type: 'user',
        uuid: 'u1',
        sessionId,
        timestamp: '2026-04-01T10:00:00.000Z',
        cwd: canonicalWtA,
        message: { role: 'user', content: 'Work inside wt-a.' },
      },
    ]);

    await relayWithEnv(
      wtA,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      sessionId,
      '--yes',
    );

    const invocations = await readCodexInvocations(harness.logFile);
    expect(invocations).toHaveLength(1);
    expect(invocations[0]?.pwd).toBe(canonicalWtA);

    const state = await readState(repo);
    const { workspaces } = await readRegistry(repo);
    expect(workspaces).toHaveLength(1);
    const workspace = workspaces[0]!;
    expect(workspace.external).toBe(true);
    expect(
      await resolveWorkspace(repo, workspace.id, state.sessionId),
    ).toMatchObject({
      worktreePath: canonicalWtA,
      branchLabel: 'feat/wt-a',
    });
    expect(state.agentHistory.at(-1)?.workspaceId).toBe(workspace.id);
    expect(await exists(path.join(wtA, '.relay'))).toBe(false);
  });

  it('8. rejects wrong sibling worktree without creating .relay/ or launching fake codex', async () => {
    const repo = await createRepository();
    directories.push(repo);
    const harness = await setupFakeCodexEnvironment();

    const wtRoot = await mkdtemp(path.join(tmpdir(), 'rirei-wt-pair-'));
    directories.push(wtRoot);
    const wtA = path.join(wtRoot, 'wt-a');
    const wtB = path.join(wtRoot, 'wt-b');
    await execFileAsync('git', ['worktree', 'add', '-b', 'feat/wt-a', wtA], {
      cwd: repo,
    });
    await execFileAsync('git', ['worktree', 'add', '-b', 'feat/wt-b', wtB], {
      cwd: repo,
    });
    const canonicalWtB = await realpath(wtB);

    const sessionId = 'session-wt-b';
    await writeClaudeSession(harness.claudeConfigDir, wtB, sessionId, [
      {
        type: 'user',
        uuid: 'u1',
        sessionId,
        timestamp: '2026-04-01T10:00:00.000Z',
        cwd: canonicalWtB,
        message: { role: 'user', content: 'Belongs to wt-b.' },
      },
    ]);

    await expect(
      relayWithEnv(
        wtA,
        harness.env,
        'switch',
        'codex',
        '--from',
        'claude',
        '--session',
        sessionId,
        '--yes',
      ),
    ).rejects.toThrow(/sibling-worktree-mismatch/i);

    expect(await exists(path.join(repo, '.relay'))).toBe(false);
    expect(await readCodexInvocations(harness.logFile)).toHaveLength(0);
  });

  it('9. aborts if Claude JSONL source or Git state changes during approval', async () => {
    const repo = await createRepository();
    directories.push(repo);
    const canonicalRepo = await realpath(repo);
    const harness = await setupFakeCodexEnvironment();
    const sessionId = 'session-revalidation';

    const sessionFile = await writeClaudeSession(
      harness.claudeConfigDir,
      repo,
      sessionId,
      [
        {
          type: 'user',
          uuid: 'u1',
          sessionId,
          timestamp: '2026-04-01T10:00:00.000Z',
          cwd: canonicalRepo,
          message: { role: 'user', content: 'Initial prompt.' },
        },
      ],
    );

    await expect(
      runClaudeRecoverySwitch({
        cwd: repo,
        targetAgent: 'codex',
        fromProvider: 'claude',
        sessionId,
        lookupOptions: {
          claudeConfigDir: harness.claudeConfigDir,
          sdk: null,
        },
        stdout: { write: () => true },
        confirm: async () => {
          await appendFile(
            sessionFile,
            JSON.stringify({
              type: 'user',
              uuid: 'u2',
              sessionId,
              timestamp: '2026-04-01T10:05:00.000Z',
              cwd: canonicalRepo,
              message: { role: 'user', content: 'Appended during approval.' },
            }) + '\n',
            'utf8',
          );
          return true;
        },
      }),
    ).rejects.toThrow(/Selected Claude session changed/i);

    expect(await exists(path.join(repo, '.relay'))).toBe(false);
    expect(await readCodexInvocations(harness.logFile)).toHaveLength(0);

    await expect(
      runClaudeRecoverySwitch({
        cwd: repo,
        targetAgent: 'codex',
        fromProvider: 'claude',
        sessionId,
        lookupOptions: {
          claudeConfigDir: harness.claudeConfigDir,
          sdk: null,
        },
        stdout: { write: () => true },
        confirm: async () => {
          await writeFile(
            path.join(repo, 'changed-during-confirm.txt'),
            'dirty\n',
            'utf8',
          );
          return true;
        },
      }),
    ).rejects.toThrow(
      /Git workspace state changed|Covered workspace inputs changed/i,
    );

    expect(await exists(path.join(repo, '.relay'))).toBe(false);
    expect(await readCodexInvocations(harness.logFile)).toHaveLength(0);
  });

  it('10. surfaces partial-coverage warnings, redacts secrets, and flags zero-prompt sessions', async () => {
    const repo = await createRepository();
    directories.push(repo);
    const canonicalRepo = await realpath(repo);
    const harness = await setupFakeCodexEnvironment();
    const partialSessionId = 'session-partial-secret';
    const fakeSecret = 'sk-ant-api03-secret1234567890abcdef';

    await writeClaudeSession(harness.claudeConfigDir, repo, partialSessionId, [
      {
        type: 'system',
        subtype: 'compact_boundary',
        timestamp: '2026-04-01T10:00:00.000Z',
      },
      '{malformed-json-line',
      {
        type: 'user',
        uuid: 'u1',
        sessionId: partialSessionId,
        timestamp: '2026-04-01T10:00:05.000Z',
        cwd: canonicalRepo,
        message: {
          role: 'user',
          content: `Use token ${fakeSecret} to authenticate.`,
        },
      },
      {
        type: 'assistant',
        uuid: 'a1',
        sessionId: partialSessionId,
        timestamp: '2026-04-01T10:00:10.000Z',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_pending_1',
              name: 'Bash',
              input: { command: 'npm run build' },
            },
          ],
        },
      },
      {
        type: 'user',
        uuid: 'u2',
        sessionId: partialSessionId,
        timestamp: '2026-04-01T10:00:15.000Z',
        cwd: canonicalRepo,
        toolUseResult: {
          persistedOutputPath: '/tmp/claude-persisted-output.txt',
        },
        message: {
          role: 'user',
          content: [],
        },
      },
    ]);

    const { stdout: partialOut } = await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      partialSessionId,
      '--preview',
      '--json',
    );
    const partialPreview = JSON.parse(partialOut) as RecoveryPreview;
    expect(partialPreview.coverage.status).toBe('partial');
    expect(partialPreview.warnings.length).toBeGreaterThan(0);
    expect(partialPreview.previewText).not.toContain(fakeSecret);
    expect(partialPreview.handoffPrompt).not.toContain(fakeSecret);
    expect(partialPreview.handoffPrompt).toContain('[REDACTED_SECRET:');

    const emptySessionId = 'session-zero-prompts';
    await writeClaudeSession(harness.claudeConfigDir, repo, emptySessionId, [
      {
        type: 'assistant',
        uuid: 'a1',
        sessionId: emptySessionId,
        timestamp: '2026-04-01T10:00:00.000Z',
        cwd: canonicalRepo,
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'Only assistant output.' }],
        },
      },
    ]);

    const { stdout: emptyOut } = await relayWithEnv(
      repo,
      harness.env,
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      emptySessionId,
      '--preview',
      '--json',
    );
    const emptyPreview = JSON.parse(emptyOut) as RecoveryPreview;
    expect(emptyPreview.originalRequest).toBeNull();
    expect(emptyPreview.warnings.length).toBeGreaterThan(0);
    expect(emptyPreview.launchBlockers.join(' ')).toContain('--request');
    const launchArgs = [
      'switch',
      'codex',
      '--from',
      'claude',
      '--session',
      emptySessionId,
      '--yes',
    ];
    await expect(
      relayWithEnv(repo, harness.env, ...launchArgs),
    ).rejects.toThrow('Pass --request <text>');
    expect(await exists(path.join(repo, '.relay'))).toBe(false);
    await relayWithEnv(
      repo,
      harness.env,
      ...launchArgs,
      '--request',
      'Complete the interrupted change and exercise its regression test.',
    );
    const invocations = await readCodexInvocations(harness.logFile);
    expect(invocations).toHaveLength(1);
    expect(invocations[0]?.prompt).toContain(
      'Complete the interrupted change and exercise its regression test.',
    );
  });

  it('11. preserves ordinary relay switch codex --yes without --from', async () => {
    const repo = await createRepository();
    directories.push(repo);
    const canonicalRepo = await realpath(repo);
    const harness = await setupFakeCodexEnvironment();

    await relay(repo, 'init');
    await relay(repo, 'start', 'Ordinary relay switch task');
    await relay(repo, 'note', 'next', 'Continue ordinary switch');
    await relayWithEnv(repo, harness.env, 'switch', 'codex', '--yes');

    const invocations = await readCodexInvocations(harness.logFile);
    expect(invocations).toHaveLength(1);
    expect(invocations[0]?.pwd).toBe(canonicalRepo);
    expect(invocations[0]?.prompt).toContain('Ordinary relay switch task');
  });
});
