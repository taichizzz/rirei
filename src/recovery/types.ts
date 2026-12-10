import type { SnapshotIdentity } from '../context/snapshot-schema.js';
import type { CoveredSnapshot } from '../context/snapshot.js';
import type { GitSnapshot } from '../git/repository.js';

export const RECOVERY_PROMPT_MAX_CHARACTERS = 6_000;
export const RECOVERY_TOOL_EXCERPT_LIMIT = 600;
export const RECOVERY_PROMPT_ENTRY_LIMIT = 16_000;
export const RECOVERY_MAX_SESSION_BYTES = 16 * 1024 * 1024;
export const RECOVERY_MAX_CHANGED_FILES = 50;

export type ExternalSourceProvider = 'claude';
export type RecoveryCoverageStatus = 'complete' | 'partial' | 'empty';
export type ClaudeSessionSourceMode = 'agent-sdk' | 'local-jsonl';

export interface ClaudeAgentSdkSessionInfo {
  sessionId: string;
  summary?: string;
  customTitle?: string;
  firstPrompt?: string;
  cwd?: string;
  gitBranch?: string;
  fileSize?: number;
  lastModified?: number | string;
  mtime?: number | string;
}

export interface ClaudeAgentSdkMessage {
  type: 'user' | 'assistant' | string;
  uuid?: string;
  parentUuid?: string | null;
  sessionId?: string;
  session_id?: string;
  timestamp?: string;
  cwd?: string;
  gitBranch?: string;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  isSidechain?: boolean;
  isVisibleInTranscriptOnly?: boolean;
  message?: unknown;
  toolUseResult?: unknown;
}

export interface ClaudeAgentSdkLike {
  listSessions?: (options?: {
    dir?: string;
    limit?: number;
    includeWorktrees?: boolean;
  }) => Promise<ClaudeAgentSdkSessionInfo[]>;
  getSessionInfo?: (
    sessionId: string,
    options?: { dir?: string },
  ) => Promise<ClaudeAgentSdkSessionInfo | undefined>;
  getSessionMessages?: (
    sessionId: string,
    options?: { dir?: string; limit?: number; offset?: number },
  ) => Promise<ClaudeAgentSdkMessage[]>;
}

export interface ClaudeSessionLookupOptions {
  dir?: string;
  claudeConfigDir?: string;
  limit?: number;
  includeWorktrees?: boolean;
  sdk?: ClaudeAgentSdkLike | null;
  env?: NodeJS.ProcessEnv;
}

export interface ClaudeSessionSummary {
  sessionId: string;
  sourceMode: ClaudeSessionSourceMode;
  filePath?: string;
  cwd?: string;
  gitBranch?: string;
  firstPrompt?: string;
  title?: string;
  modifiedAt: string;
  fileSize?: number;
  sourceFingerprint: string;
}

export interface AuthoredPromptRecord {
  index: number;
  uuid?: string;
  timestamp?: string;
  text: string;
  redacted: boolean;
  truncated: boolean;
}

export type ToolOutcomeStatus =
  | 'reported_success'
  | 'reported_failure'
  | 'interrupted'
  | 'pending'
  | 'unknown';

export interface HistoricalToolRecord {
  toolUseId: string;
  toolName: string;
  timestamp?: string;
  command?: string;
  filePath?: string;
  outputExcerpt?: string;
  outcome: ToolOutcomeStatus;
  exitCode: number | null;
  hostObserved: false;
  partial: boolean;
  redacted: boolean;
  truncated: boolean;
}

export interface HistoricalAssistantNote {
  uuid?: string;
  timestamp?: string;
  text: string;
  redacted: boolean;
  truncated: boolean;
}

export interface ClaudeSessionCoverage {
  status: RecoveryCoverageStatus;
  reasons: string[];
  totalLines: number;
  parsedRecords: number;
  malformedLines: number;
  compacted: boolean;
  truncatedByLimit: boolean;
  hasPendingTools: boolean;
  hasPersistedToolOutputs: boolean;
  redactedEntries: number;
  truncatedEntries: number;
  omittedSidechainRecords: number;
  omittedThinkingBlocks: number;
  retainedBlockTypes: string[];
}

export interface ClaudeSessionTranscript {
  summary: ClaudeSessionSummary;
  authoredPrompts: AuthoredPromptRecord[];
  toolOutcomes: HistoricalToolRecord[];
  assistantNotes: HistoricalAssistantNote[];
  coverage: ClaudeSessionCoverage;
  sourceFingerprint: string;
}

export type EvidenceFreshness =
  | 'historical-unverified'
  | 'stale-after-edits'
  | 'historical-failure'
  | 'unknown-pending';

export interface PreviewEvidenceItem {
  toolUseId: string;
  toolName: string;
  label: string;
  outcome: ToolOutcomeStatus;
  exitCode: number | null;
  freshness: EvidenceFreshness;
  hostObserved: false;
  reason: string;
  outputExcerpt?: string;
  timestamp?: string;
}

export type WorktreeBindingStatus =
  | 'matched'
  | 'matched-subdirectory'
  | 'unverified-session-cwd'
  | 'sibling-worktree-mismatch'
  | 'different-repository-mismatch';

export interface RecoveryWorkspaceBinding {
  worktreeRoot: string;
  authorityRoot: string;
  isPrimaryWorktree: boolean;
  branch: string;
  commit: string;
  gitSnapshot: GitSnapshot;
  coveredSnapshot: CoveredSnapshot;
  registeredWorkspace?: {
    id: string;
    worktreePath: string;
    branchLabel: string;
    role: 'implement' | 'review' | 'verify' | 'investigate';
  };
  sessionCanonicalCwd?: string;
  sessionWorktreeRoot?: string;
  sessionAuthorityRoot?: string;
  bindingStatus: WorktreeBindingStatus;
  bindingDetail: string;
}

export interface RecoveryPreview {
  schemaVersion: 1;
  sourceProvider: 'claude';
  targetAgent: 'codex';
  session: ClaudeSessionSummary;
  binding: RecoveryWorkspaceBinding;
  coverage: ClaudeSessionCoverage;
  originalRequest: AuthoredPromptRecord | null;
  followUpPrompts: AuthoredPromptRecord[];
  operatorRequest?: string;
  changedFiles: {
    staged: string[];
    unstaged: string[];
    untracked: string[];
    all: string[];
    omittedCount: number;
  };
  historicalEvidence: PreviewEvidenceItem[];
  warnings: string[];
  launchBlockers: string[];
  previewText: string;
  handoffPrompt: string;
  budget: {
    maxCharacters: number;
    usedCharacters: number;
    estimatedTokens: number;
    omittedPrompts: number;
    omittedEvidence: number;
  };
  revalidation: {
    sessionId: string;
    sourceFingerprint: string;
    worktreeRoot: string;
    authorityRoot: string;
    branch: string;
    commit: string;
    gitFingerprint: string;
    coveredSnapshotId: string;
    coveredSnapshotStatus: SnapshotIdentity['coverage']['status'];
    previewDigest: string;
  };
}
