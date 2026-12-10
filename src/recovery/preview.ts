import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  containsHistoricalPath,
  HISTORICAL_PATH_NOTICE,
} from '../context/paths.js';
import { inspectCoveredSnapshot } from '../context/snapshot.js';
import {
  discoverRepository,
  discoverRepositoryAuthority,
  inspectGitSnapshot,
  listWorktrees,
} from '../git/repository.js';
import { redactSecrets } from '../safety/redaction.js';
import { readRegistry } from '../worktrees/registry.js';
import {
  RECOVERY_MAX_CHANGED_FILES,
  RECOVERY_PROMPT_MAX_CHARACTERS,
  type AuthoredPromptRecord,
  type ClaudeSessionSummary,
  type ClaudeSessionTranscript,
  type EvidenceFreshness,
  type PreviewEvidenceItem,
  type RecoveryPreview,
  type RecoveryWorkspaceBinding,
} from './types.js';

const EDIT_TOOLS = new Set([
  'Edit',
  'Write',
  'MultiEdit',
  'NotebookEdit',
  'apply_patch',
]);

const EVIDENCE_PRIORITY: Record<EvidenceFreshness, number> = {
  'historical-failure': 0,
  'unknown-pending': 1,
  'stale-after-edits': 2,
  'historical-unverified': 3,
};

function encodeProjectDir(dirPath: string): string {
  return dirPath.replace(/[^a-zA-Z0-9]/g, '-');
}

function truncateSafe(text: string, maxLength: number): string {
  if (maxLength <= 0) return '';
  if (text.length <= maxLength) return text;
  let end = maxLength;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
}

async function resolveExistingRealpath(
  targetPath: string,
): Promise<string | undefined> {
  try {
    return await realpath(targetPath);
  } catch {
    return undefined;
  }
}

export async function bindRecoveryWorkspace(
  cwd: string,
  session: Pick<
    ClaudeSessionSummary,
    'sessionId' | 'cwd' | 'gitBranch' | 'filePath'
  >,
  _options?: { claudeConfigDir?: string },
): Promise<RecoveryWorkspaceBinding> {
  void _options;
  const discovered = await discoverRepository(cwd);
  if (!discovered) {
    throw new Error('Recovery must be run inside a Git repository.');
  }

  const worktreeRoot = await realpath(discovered);
  const authority =
    (await discoverRepositoryAuthority(worktreeRoot)) ?? worktreeRoot;
  const authorityRoot = await realpath(authority);
  const isPrimaryWorktree = worktreeRoot === authorityRoot;

  const [gitSnapshot, coveredSnapshot] = await Promise.all([
    inspectGitSnapshot(worktreeRoot, 1),
    inspectCoveredSnapshot(
      worktreeRoot,
      {},
      { inspection: { includeText: false } },
    ),
  ]);

  let registeredWorkspace: RecoveryWorkspaceBinding['registeredWorkspace'];
  try {
    const registry = await readRegistry(authorityRoot);
    for (const entry of registry.workspaces) {
      const entryRealpath = await resolveExistingRealpath(entry.worktreePath);
      if (entryRealpath === worktreeRoot) {
        registeredWorkspace = {
          id: entry.id,
          worktreePath: entry.worktreePath,
          branchLabel: entry.branch,
          role: entry.role,
        };
        break;
      }
    }
  } catch {
    // Ignore missing or unreadable workspace registry in read-only preview.
  }

  let sessionCanonicalCwd: string | undefined;
  let sessionWorktreeRoot: string | undefined;
  let sessionAuthorityRoot: string | undefined;
  let bindingStatus: RecoveryWorkspaceBinding['bindingStatus'];
  let bindingDetail: string;

  const sessionDirName = session.filePath
    ? path.basename(path.dirname(session.filePath))
    : undefined;

  const findSiblingWorktreeByEncodedDir = async (): Promise<
    string | undefined
  > => {
    if (!sessionDirName) return undefined;
    const worktrees = await listWorktrees(authorityRoot).catch(() => []);
    for (const wt of worktrees) {
      const wtCanonical = (await resolveExistingRealpath(wt.path)) ?? wt.path;
      if (
        wtCanonical !== worktreeRoot &&
        encodeProjectDir(wtCanonical) === sessionDirName
      ) {
        return wtCanonical;
      }
    }
    return undefined;
  };

  if (session.cwd) {
    sessionCanonicalCwd = await resolveExistingRealpath(session.cwd);
    if (sessionCanonicalCwd) {
      const sessionDiscovered = await discoverRepository(sessionCanonicalCwd);
      if (sessionDiscovered) {
        sessionWorktreeRoot = await realpath(sessionDiscovered);
        const sessionAuth =
          (await discoverRepositoryAuthority(sessionWorktreeRoot)) ??
          sessionWorktreeRoot;
        sessionAuthorityRoot = await realpath(sessionAuth);
      }

      if (sessionWorktreeRoot === worktreeRoot) {
        if (sessionCanonicalCwd === worktreeRoot) {
          bindingStatus = 'matched';
          bindingDetail = `Session CWD matches current worktree root (${worktreeRoot}).`;
        } else {
          bindingStatus = 'matched-subdirectory';
          bindingDetail = `Session CWD (${sessionCanonicalCwd}) is a subdirectory of current worktree (${worktreeRoot}).`;
        }
      } else if (sessionAuthorityRoot === authorityRoot) {
        bindingStatus = 'sibling-worktree-mismatch';
        bindingDetail = `Session CWD belongs to sibling worktree (${sessionWorktreeRoot ?? sessionCanonicalCwd}) of the same repository.`;
      } else {
        bindingStatus = 'different-repository-mismatch';
        bindingDetail = `Session CWD (${sessionCanonicalCwd}) belongs to a different repository or directory outside ${worktreeRoot}.`;
      }
    } else {
      bindingStatus = 'unverified-session-cwd';
      bindingDetail = `Session CWD (${session.cwd}) could not be resolved to a current worktree.`;
    }
  } else {
    const siblingWt = await findSiblingWorktreeByEncodedDir();
    if (siblingWt) {
      sessionWorktreeRoot = siblingWt;
      sessionAuthorityRoot = authorityRoot;
      bindingStatus = 'sibling-worktree-mismatch';
      bindingDetail = `Session CWD was not recorded, and session file matches sibling worktree (${siblingWt}).`;
    } else {
      bindingStatus = 'unverified-session-cwd';
      bindingDetail =
        'Session CWD was not recorded in the Claude transcript; workspace match is unverified.';
    }
  }

  return {
    worktreeRoot,
    authorityRoot,
    isPrimaryWorktree,
    branch: gitSnapshot.branch,
    commit: gitSnapshot.commit,
    gitSnapshot,
    coveredSnapshot,
    registeredWorkspace,
    sessionCanonicalCwd,
    sessionWorktreeRoot,
    sessionAuthorityRoot,
    bindingStatus,
    bindingDetail,
  };
}

export function assertWorkspaceBindingCompatible(
  binding: RecoveryWorkspaceBinding,
): void {
  if (
    binding.bindingStatus === 'sibling-worktree-mismatch' ||
    binding.bindingStatus === 'different-repository-mismatch'
  ) {
    const recorded =
      binding.sessionWorktreeRoot ?? binding.sessionCanonicalCwd ?? 'unknown';
    throw new Error(
      `Workspace binding mismatch (${binding.bindingStatus}): current worktree is ${binding.worktreeRoot}, but session was recorded in ${recorded}. Run recovery inside the matching checkout.`,
    );
  }
}

export function classifyHistoricalEvidence(
  transcript: ClaudeSessionTranscript,
  binding: RecoveryWorkspaceBinding,
): PreviewEvidenceItem[] {
  let lastEditIndex = -1;
  for (let i = transcript.toolOutcomes.length - 1; i >= 0; i -= 1) {
    const rec = transcript.toolOutcomes[i];
    if (rec && EDIT_TOOLS.has(rec.toolName)) {
      lastEditIndex = i;
      break;
    }
  }

  const isDirty = binding.gitSnapshot.status.trim().length > 0;
  const branchDrift = Boolean(
    transcript.summary.gitBranch &&
    transcript.summary.gitBranch !== binding.branch,
  );

  return transcript.toolOutcomes.map((record, index) => {
    const label = record.command ?? record.filePath ?? record.toolName;
    let freshness: EvidenceFreshness;
    let reason: string;

    if (record.outcome === 'pending' || record.outcome === 'unknown') {
      freshness = 'unknown-pending';
      reason = 'Tool outcome is pending or unknown in the imported transcript.';
    } else if (
      record.outcome === 'reported_failure' ||
      record.outcome === 'interrupted'
    ) {
      freshness = 'historical-failure';
      reason =
        'Tool reported a failure or interruption in the historical session.';
    } else {
      const laterEdits = index < lastEditIndex;
      if (laterEdits || isDirty || branchDrift) {
        freshness = 'stale-after-edits';
        const causes: string[] = [];
        if (laterEdits) causes.push('later edits in session');
        if (isDirty) causes.push('uncommitted changes in current worktree');
        if (branchDrift) causes.push('branch drift');
        reason = `Potentially stale due to ${causes.join(', ')}; NOT verified for current tree.`;
      } else {
        freshness = 'historical-unverified';
        reason =
          'Imported historical session claim on a clean worktree; NOT a host-observed receipt.';
      }
    }

    return {
      toolUseId: record.toolUseId,
      toolName: record.toolName,
      label,
      outcome: record.outcome,
      exitCode: record.exitCode,
      freshness,
      hostObserved: false,
      reason,
      outputExcerpt: record.outputExcerpt,
      timestamp: record.timestamp,
    };
  });
}

function extractChangedFiles(
  binding: RecoveryWorkspaceBinding,
  maxChangedFiles: number,
): RecoveryPreview['changedFiles'] {
  const inspection = binding.coveredSnapshot.inspection;
  if (!inspection) {
    return parsePorcelainStatus(binding.gitSnapshot.status, maxChangedFiles);
  }
  const staged: string[] = [];
  const unstaged: string[] = [];
  const untracked: string[] = [];
  const allSet = new Set<string>();

  for (const entry of inspection) {
    if (entry.worktree === 'untracked') {
      untracked.push(entry.path);
      allSet.add(entry.path);
      continue;
    }
    if (entry.staged !== 'none') {
      staged.push(entry.path);
      allSet.add(entry.path);
    }
    if (entry.worktree !== 'none') {
      unstaged.push(entry.path);
      allSet.add(entry.path);
    }
  }

  staged.sort();
  unstaged.sort();
  untracked.sort();
  const allUnique = Array.from(allSet).sort();
  const all = allUnique.slice(0, maxChangedFiles);
  const omittedCount = Math.max(0, allUnique.length - all.length);

  return {
    staged,
    unstaged,
    untracked,
    all,
    omittedCount,
  };
}

function parsePorcelainStatus(
  statusOutput: string,
  maxChangedFiles: number,
): RecoveryPreview['changedFiles'] {
  const staged: string[] = [];
  const unstaged: string[] = [];
  const untracked: string[] = [];
  const allSet = new Set<string>();

  for (const line of statusOutput.split('\n')) {
    if (line.length < 4) continue;
    const x = line[0];
    const y = line[1];
    const filePath = line.slice(3);
    allSet.add(filePath);

    if (x === '?' && y === '?') {
      untracked.push(filePath);
    } else {
      if (x !== ' ' && x !== '?') staged.push(filePath);
      if (y !== ' ' && y !== '?') unstaged.push(filePath);
    }
  }

  const allUnique = Array.from(allSet);
  const all = allUnique.slice(0, maxChangedFiles);
  const omittedCount = Math.max(0, allUnique.length - all.length);

  return {
    staged,
    unstaged,
    untracked,
    all,
    omittedCount,
  };
}

export function buildRecoveryPreview(
  transcript: ClaudeSessionTranscript,
  binding: RecoveryWorkspaceBinding,
  options?: {
    maxPromptCharacters?: number;
    maxChangedFiles?: number;
    request?: string;
  },
): RecoveryPreview {
  assertWorkspaceBindingCompatible(binding);

  const maxChangedFiles =
    options?.maxChangedFiles ?? RECOVERY_MAX_CHANGED_FILES;
  const maxCharacters =
    options?.maxPromptCharacters ?? RECOVERY_PROMPT_MAX_CHARACTERS;

  const changedFiles = extractChangedFiles(binding, maxChangedFiles);

  const originalRequest: AuthoredPromptRecord | null =
    transcript.authoredPrompts[0] ?? null;
  const followUpPrompts: AuthoredPromptRecord[] =
    transcript.authoredPrompts.slice(1);
  const operatorRequest =
    options?.request === undefined
      ? undefined
      : redactSecrets(options.request.trim()).redactedText;
  if (operatorRequest === '')
    throw new Error('Provide a nonempty recovery task with --request.');
  const historicalEvidence = classifyHistoricalEvidence(transcript, binding);

  const warnings: string[] = [];
  const launchBlockers: string[] = [];
  if (transcript.coverage.status !== 'complete') {
    warnings.push(
      `Session coverage is ${transcript.coverage.status}: ${transcript.coverage.reasons.join('; ') || 'incomplete transcript'}.`,
    );
  }
  if (!originalRequest && !operatorRequest) {
    warnings.push(
      'No authored human prompt was retained in this session; review and supply instructions before launch.',
    );
  }
  if (binding.bindingStatus === 'unverified-session-cwd') {
    launchBlockers.push(
      'The saved session could not be matched to this worktree.',
    );
  }
  if (
    transcript.summary.gitBranch &&
    transcript.summary.gitBranch !== binding.branch
  ) {
    warnings.push(
      `Branch drift detected: session recorded ${transcript.summary.gitBranch}, current worktree is on ${binding.branch}.`,
    );
  }
  if (transcript.coverage.hasPendingTools) {
    warnings.push('Session has pending tool calls without recorded results.');
  }
  if (transcript.coverage.hasPersistedToolOutputs) {
    warnings.push(
      'Session contains persisted tool outputs that were not fully inlined.',
    );
  }
  if (transcript.coverage.redactedEntries > 0) {
    warnings.push(
      `Redacted ${transcript.coverage.redactedEntries} sensitive/unsupported entries.`,
    );
  }
  if (transcript.coverage.truncatedEntries > 0) {
    warnings.push(
      `Truncated ${transcript.coverage.truncatedEntries} oversized entries.`,
    );
  }
  if (transcript.coverage.malformedLines > 0) {
    warnings.push(
      `Skipped ${transcript.coverage.malformedLines} malformed JSONL lines.`,
    );
  }
  if (transcript.coverage.compacted) {
    warnings.push(
      'Session history was compacted by Claude Code; earlier context may be summarized.',
    );
  }
  if (binding.coveredSnapshot.identity.coverage.status !== 'complete') {
    warnings.push(
      `Covered workspace snapshot is ${binding.coveredSnapshot.identity.coverage.status}.`,
    );
  }
  if (
    historicalEvidence.some((item) => item.freshness === 'stale-after-edits')
  ) {
    warnings.push(
      'One or more passing tool claims are stale due to later edits, dirty tree, or branch drift.',
    );
  }
  if (
    historicalEvidence.some((item) => item.freshness === 'historical-failure')
  ) {
    warnings.push(
      'One or more historical tool calls failed or were interrupted.',
    );
  }

  const shortCommit = binding.commit.slice(0, 8);
  const snapshotIdPrefix = binding.coveredSnapshot.identity.id.slice(0, 12);

  const previewLines: string[] = [
    'External Recovery Preview (claude -> codex) [READ-ONLY; nothing modified yet]',
    '',
    'Workspace:',
    `  Worktree: ${binding.worktreeRoot}`,
    `  Git: ${binding.branch}@${shortCommit}`,
    ...(binding.registeredWorkspace
      ? [`  Registered workspace: ${binding.registeredWorkspace.id}`]
      : []),
    `  Covered snapshot: ${binding.coveredSnapshot.identity.coverage.status} (${snapshotIdPrefix})`,
    `  Changed files: staged=${changedFiles.staged.length}, unstaged=${changedFiles.unstaged.length}, untracked=${changedFiles.untracked.length}`,
    ...changedFiles.all.map((f) => `    - ${f}`),
    ...(changedFiles.omittedCount > 0
      ? [`    ... (${changedFiles.omittedCount} more omitted)`]
      : []),
    '',
    'Session:',
    `  Session ID: ${transcript.summary.sessionId}`,
    `  Modified: ${transcript.summary.modifiedAt}`,
    `  Source mode: ${transcript.summary.sourceMode}`,
    `  Recorded CWD: ${transcript.summary.cwd ?? 'unknown'}`,
    `  Recorded branch: ${transcript.summary.gitBranch ?? 'unknown'}`,
    `  Coverage: ${transcript.coverage.status}${transcript.coverage.reasons.length > 0 ? ` (${transcript.coverage.reasons.join('; ')})` : ''}`,
  ];

  const isDirty = binding.gitSnapshot.status.trim().length > 0;
  const headerBlock = [
    'External Recovery Handoff (claude -> codex)',
    HISTORICAL_PATH_NOTICE,
    `Current workspace: ${binding.worktreeRoot}`,
    `Git: ${binding.branch}@${shortCommit}; ${isDirty ? 'dirty' : 'clean'}`,
    'Inspect the current working tree and preserve existing staged, unstaged, and untracked files in place.',
  ].join('\n');

  let promptBody = headerBlock;
  let omittedPrompts = 0;
  let omittedEvidence = 0;

  const tryAppend = (addition: string): boolean => {
    const candidate = `${promptBody}\n\n${addition}`;
    if (redactSecrets(candidate).redactedText.length <= maxCharacters) {
      promptBody = candidate;
      return true;
    }
    return false;
  };

  if (operatorRequest) {
    if (
      !tryAppend(
        `Current request supplied by the operator:\n${operatorRequest}`,
      )
    ) {
      launchBlockers.push('The --request text exceeds the handoff budget.');
    }
  } else if (originalRequest) {
    const origBlock = `Original request:\n${originalRequest.text}`;
    if (!tryAppend(origBlock)) {
      omittedPrompts += 1;
    }
  }

  if (!operatorRequest && followUpPrompts.length > 0) {
    const keptFollowUps: string[] = [];
    // Always preserve latest corrections first if budget is tight
    for (let i = followUpPrompts.length - 1; i >= 0; i -= 1) {
      const fp = followUpPrompts[i];
      if (!fp) continue;
      const line = `- [#${fp.index}] ${fp.text}`;
      const candidateSection = `Follow-up corrections:\n${[line, ...keptFollowUps].join('\n')}`;
      if (
        redactSecrets(`${promptBody}\n\n${candidateSection}`).redactedText
          .length <= maxCharacters
      ) {
        keptFollowUps.unshift(line);
      } else {
        omittedPrompts += 1;
      }
    }
    if (keptFollowUps.length > 0) {
      tryAppend(`Follow-up corrections:\n${keptFollowUps.join('\n')}`);
    }
  }

  const { coverage } = transcript;
  if (
    !operatorRequest &&
    (!originalRequest ||
      omittedPrompts > 0 ||
      transcript.authoredPrompts.some(
        (prompt) => prompt.redacted || prompt.truncated,
      ) ||
      coverage.compacted ||
      coverage.malformedLines > 0 ||
      coverage.truncatedByLimit ||
      coverage.reasons.includes('broken-parent-chain'))
  ) {
    launchBlockers.push(
      'The handoff cannot include the complete original user instructions. Pass --request <text> with the full task to continue.',
    );
  }

  if (changedFiles.all.length > 0) {
    tryAppend(
      `Changed files (${changedFiles.all.length}${changedFiles.omittedCount > 0 ? ` + ${changedFiles.omittedCount} omitted` : ''}): ${changedFiles.all.map((file) => JSON.stringify(file)).join(', ')}`,
    );
  }

  if (historicalEvidence.length > 0) {
    const prioritized = [...historicalEvidence].sort(
      (a, b) => EVIDENCE_PRIORITY[a.freshness] - EVIDENCE_PRIORITY[b.freshness],
    );
    const keptEvidence: string[] = [];
    for (const item of prioritized) {
      const exitInfo = item.exitCode !== null ? ` exit=${item.exitCode}` : '';
      const snippet =
        item.freshness === 'historical-failure' &&
        item.outputExcerpt &&
        !containsHistoricalPath(item.outputExcerpt)
          ? ` — ${JSON.stringify(truncateSafe(item.outputExcerpt.replace(/\s+/g, ' ').trim(), 160))}`
          : '';
      const label = containsHistoricalPath(item.label)
        ? '(path-bearing historical command)'
        : JSON.stringify(item.label);
      const line = `- [${item.freshness}] ${JSON.stringify(item.toolName)}: ${label} (${item.outcome}${exitInfo})${snippet}`;
      const candidateSection = `Historical evidence (imported Claude claims; NOT host-observed receipts):\n${[...keptEvidence, line].join('\n')}`;
      if (
        redactSecrets(`${promptBody}\n\n${candidateSection}`).redactedText
          .length <= maxCharacters
      ) {
        keptEvidence.push(line);
      } else {
        omittedEvidence += 1;
      }
    }
    if (keptEvidence.length > 0) {
      tryAppend(
        `Historical evidence (imported Claude claims; NOT host-observed receipts):\n${keptEvidence.join('\n')}`,
      );
    }
  }

  if (warnings.length > 0) {
    const warningSection = `Coverage & warnings:\n${warnings.map((w) => `- ${w}`).join('\n')}`;
    tryAppend(warningSection);
  }

  const redacted = redactSecrets(promptBody).redactedText;
  const handoffPrompt = truncateSafe(redacted, maxCharacters);
  previewLines.push(
    ...[...warnings, ...launchBlockers].map((warning) => `  - ${warning}`),
    '',
    'Prompt for Codex:',
  );
  const previewText = `${redactSecrets(previewLines.join('\n')).redactedText}\n${handoffPrompt}`;

  const previewDigest = createHash('sha256')
    .update(
      JSON.stringify({
        sessionId: transcript.summary.sessionId,
        sourceFingerprint: transcript.sourceFingerprint,
        worktreeRoot: binding.worktreeRoot,
        authorityRoot: binding.authorityRoot,
        branch: binding.branch,
        commit: binding.commit,
        gitFingerprint: binding.gitSnapshot.fingerprint,
        coveredSnapshotId: binding.coveredSnapshot.identity.id,
        coveredSnapshotStatus: binding.coveredSnapshot.identity.coverage.status,
        bindingStatus: binding.bindingStatus,
        registeredWorkspace: binding.registeredWorkspace,
        launchBlockers,
        handoffPrompt,
      }),
    )
    .digest('hex');

  return {
    schemaVersion: 1,
    sourceProvider: 'claude',
    targetAgent: 'codex',
    session: transcript.summary,
    binding,
    coverage: transcript.coverage,
    originalRequest,
    followUpPrompts,
    ...(operatorRequest ? { operatorRequest } : {}),
    changedFiles,
    historicalEvidence,
    warnings,
    launchBlockers,
    previewText,
    handoffPrompt,
    budget: {
      maxCharacters,
      usedCharacters: handoffPrompt.length,
      estimatedTokens: Math.ceil(handoffPrompt.length / 4),
      omittedPrompts,
      omittedEvidence,
    },
    revalidation: {
      sessionId: transcript.summary.sessionId,
      sourceFingerprint: transcript.sourceFingerprint,
      worktreeRoot: binding.worktreeRoot,
      authorityRoot: binding.authorityRoot,
      branch: binding.branch,
      commit: binding.commit,
      gitFingerprint: binding.gitSnapshot.fingerprint,
      coveredSnapshotId: binding.coveredSnapshot.identity.id,
      coveredSnapshotStatus: binding.coveredSnapshot.identity.coverage.status,
      previewDigest,
    },
  };
}
