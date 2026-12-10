import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { redactSecrets } from '../safety/redaction.js';
import {
  RECOVERY_MAX_SESSION_BYTES,
  RECOVERY_PROMPT_ENTRY_LIMIT,
  RECOVERY_TOOL_EXCERPT_LIMIT,
  type AuthoredPromptRecord,
  type ClaudeAgentSdkLike,
  type ClaudeAgentSdkMessage,
  type ClaudeAgentSdkSessionInfo,
  type ClaudeSessionCoverage,
  type ClaudeSessionLookupOptions,
  type ClaudeSessionSourceMode,
  type ClaudeSessionSummary,
  type ClaudeSessionTranscript,
  type HistoricalAssistantNote,
  type HistoricalToolRecord,
  type RecoveryCoverageStatus,
  type ToolOutcomeStatus,
} from './types.js';

const SESSION_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/;
const DEFAULT_LIST_LIMIT = 20;
const MAX_SIBLING_PROJECT_DIRS = 200;
const MAX_SDK_MESSAGES = 10_000;

interface RawJsonlRecord {
  type?: unknown;
  subtype?: unknown;
  uuid?: unknown;
  parentUuid?: unknown;
  sessionId?: unknown;
  session_id?: unknown;
  timestamp?: unknown;
  cwd?: unknown;
  gitBranch?: unknown;
  isMeta?: unknown;
  isCompactSummary?: unknown;
  isSidechain?: unknown;
  isVisibleInTranscriptOnly?: unknown;
  message?: unknown;
  toolUseResult?: unknown;
  sourceToolUseID?: unknown;
  customTitle?: unknown;
  aiTitle?: unknown;
  title?: unknown;
  leafUuid?: unknown;
}

interface PendingToolUse {
  toolUseId: string;
  toolName: string;
  timestamp?: string;
  command?: string;
  filePath?: string;
  redacted: boolean;
  truncated: boolean;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function assertValidSessionId(sessionId: string): void {
  if (
    !sessionId ||
    sessionId.includes('..') ||
    sessionId.includes('/') ||
    sessionId.includes('\\') ||
    sessionId.includes('\0') ||
    !SESSION_ID_REGEX.test(sessionId)
  ) {
    throw new Error(`Invalid Claude session ID: ${JSON.stringify(sessionId)}`);
  }
}

export function encodeClaudeProjectDir(directory: string): string {
  return directory.replace(/[^a-zA-Z0-9]/g, '-');
}

export function resolveClaudeConfigDir(options?: {
  claudeConfigDir?: string;
  env?: NodeJS.ProcessEnv;
}): string {
  return (
    options?.claudeConfigDir ??
    options?.env?.CLAUDE_CONFIG_DIR ??
    process.env.CLAUDE_CONFIG_DIR ??
    path.join(homedir(), '.claude')
  );
}

function sanitizeText(
  value: string,
  limit: number,
): { text: string; redacted: boolean; truncated: boolean } {
  const normalized = stripVTControlCharacters(value).replace(/\r\n/g, '\n');
  const cleaned = redactSecrets(normalized);
  const redacted = cleaned.redactions.length > 0;
  const truncated = cleaned.redactedText.length > limit;
  let limited = cleaned.redactedText.slice(0, limit);
  if (limited.length > 0) {
    const last = limited.charCodeAt(limited.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) {
      limited = limited.slice(0, -1);
    }
  }
  return { text: limited, redacted, truncated };
}

function computeFingerprint(parts: Array<string | Buffer>): string {
  const hash = createHash('sha256');
  for (const part of parts) {
    hash.update(part);
  }
  return hash.digest('hex');
}

function fingerprintSessionFile(
  filePath: string,
  file: { rawBytes: Buffer; fileSize: number; modifiedAt: string },
): string {
  return computeFingerprint([
    JSON.stringify([filePath, file.fileSize, file.modifiedAt]),
    file.rawBytes,
  ]);
}

function normalizeModifiedAt(
  value: number | string | undefined,
  fallbackMs?: number,
): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
    return value;
  }
  if (typeof fallbackMs === 'number' && Number.isFinite(fallbackMs)) {
    return new Date(fallbackMs).toISOString();
  }
  return new Date(0).toISOString();
}

async function resolveOptionalSdk(
  options?: ClaudeSessionLookupOptions,
): Promise<ClaudeAgentSdkLike | null> {
  if (options?.sdk !== undefined) {
    return options.sdk;
  }
  const hasCustomConfigDir = Boolean(
    options?.claudeConfigDir ??
    options?.env?.CLAUDE_CONFIG_DIR ??
    process.env.CLAUDE_CONFIG_DIR,
  );
  if (hasCustomConfigDir) {
    return null;
  }
  try {
    const pkg = '@anthropic-ai/' + 'claude-agent-sdk';
    const mod = (await import(pkg)) as ClaudeAgentSdkLike;
    return mod;
  } catch {
    return null;
  }
}

async function getEncodedProjectDirs(
  dir: string | undefined,
): Promise<string[]> {
  if (!dir) return [];
  const resolved = path.resolve(dir);
  const encoded = new Set<string>([encodeClaudeProjectDir(resolved)]);
  try {
    const real = await realpath(resolved);
    encoded.add(encodeClaudeProjectDir(real));
  } catch {
    // Directory may not exist on disk; keep resolved encoding.
  }
  return Array.from(encoded);
}

async function readBoundedFile(filePath: string): Promise<{
  content: string;
  rawBytes: Buffer;
  fileSize: number;
  modifiedAt: string;
  truncatedByLimit: boolean;
} | null> {
  let stat;
  try {
    stat = await lstat(filePath);
  } catch {
    return null;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    return null;
  }

  const fileSize = stat.size;
  const modifiedAt = stat.mtime.toISOString();
  const truncatedByLimit = fileSize > RECOVERY_MAX_SESSION_BYTES;
  const bytesToRead = Math.min(fileSize, RECOVERY_MAX_SESSION_BYTES);

  const handle = await open(
    filePath,
    fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0),
  );
  try {
    const buffer = Buffer.allocUnsafe(bytesToRead);
    let offset = 0;
    while (offset < bytesToRead) {
      const { bytesRead } = await handle.read(
        buffer,
        offset,
        bytesToRead - offset,
        offset,
      );
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    const rawBytes =
      offset === bytesToRead ? buffer : buffer.subarray(0, offset);
    let content = rawBytes.toString('utf8');
    if (truncatedByLimit && !content.endsWith('\n')) {
      const lastNewline = content.lastIndexOf('\n');
      if (lastNewline !== -1) {
        content = content.slice(0, lastNewline + 1);
      }
    }
    return {
      content,
      rawBytes,
      fileSize,
      modifiedAt,
      truncatedByLimit,
    };
  } finally {
    await handle.close();
  }
}

async function findLocalSessionFile(
  sessionId: string,
  options?: ClaudeSessionLookupOptions,
): Promise<string | null> {
  const configDir = resolveClaudeConfigDir(options);
  const projectsDir = path.join(configDir, 'projects');
  const candidateDirs = await getEncodedProjectDirs(options?.dir);

  for (const encoded of candidateDirs) {
    const candidate = path.join(projectsDir, encoded, `${sessionId}.jsonl`);
    try {
      const st = await lstat(candidate);
      if (!st.isSymbolicLink() && st.isFile()) {
        return candidate;
      }
    } catch {
      // Not in this project dir.
    }
  }

  // Fallback: scan sibling directories under <claudeConfigDir>/projects
  let entries;
  try {
    entries = await readdir(projectsDir, { withFileTypes: true });
  } catch {
    return null;
  }

  const checked = new Set(candidateDirs);
  let scanned = 0;
  for (const entry of entries) {
    if (scanned >= MAX_SIBLING_PROJECT_DIRS) break;
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (checked.has(entry.name)) continue;
    scanned++;

    const candidate = path.join(projectsDir, entry.name, `${sessionId}.jsonl`);
    try {
      const st = await lstat(candidate);
      if (!st.isSymbolicLink() && st.isFile()) {
        return candidate;
      }
    } catch {
      // Continue scanning.
    }
  }

  return null;
}

function resolveActiveBranchRecords(
  records: RawJsonlRecord[],
  lastPromptLeafUuid: string | undefined,
): { activeRecords: RawJsonlRecord[]; brokenChain: boolean } {
  const uuidMap = new Map<string, RawJsonlRecord>();
  let latestLeafUuid: string | undefined;

  for (const rec of records) {
    const uuid = asString(rec.uuid);
    if (!uuid) continue;
    uuidMap.set(uuid, rec);
    if (rec.type === 'user' || rec.type === 'assistant') {
      latestLeafUuid = uuid;
    }
  }

  const hasParentLinks = records.some(
    (rec) => typeof rec.parentUuid === 'string' && rec.parentUuid.length > 0,
  );
  if (uuidMap.size === 0 || !latestLeafUuid || !hasParentLinks) {
    return { activeRecords: records, brokenChain: false };
  }

  const startUuid =
    lastPromptLeafUuid && uuidMap.has(lastPromptLeafUuid)
      ? lastPromptLeafUuid
      : latestLeafUuid;

  const branchSet = new Set<RawJsonlRecord>();
  const visited = new Set<string>();
  let currentUuid: string | undefined = startUuid;
  let brokenChain = false;

  while (currentUuid) {
    if (visited.has(currentUuid)) {
      brokenChain = true;
      break;
    }
    visited.add(currentUuid);
    const rec = uuidMap.get(currentUuid);
    if (!rec) {
      brokenChain = true;
      break;
    }
    branchSet.add(rec);
    const parent = asString(rec.parentUuid);
    currentUuid = parent && parent.length > 0 ? parent : undefined;
  }

  if (brokenChain) {
    return { activeRecords: records, brokenChain: true };
  }

  // Keep records in the active branch, plus non-uuid metadata records in original order
  const activeRecords = records.filter(
    (rec) => !asString(rec.uuid) || branchSet.has(rec),
  );
  return { activeRecords, brokenChain: false };
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      const obj = asObject(block);
      if (obj.type === 'text' && typeof obj.text === 'string') {
        parts.push(obj.text);
      }
    }
    return parts.join('\n');
  }
  return '';
}

function extractToolResultExcerpt(
  block: Record<string, unknown>,
  toolUseResult: Record<string, unknown>,
): string {
  const parts: string[] = [];
  const blockText = extractTextFromContent(block.content);
  if (blockText) parts.push(blockText);
  const stdout = asString(toolUseResult.stdout);
  if (stdout) parts.push(stdout);
  const stderr = asString(toolUseResult.stderr);
  if (stderr) parts.push(stderr);
  const error = asString(toolUseResult.error);
  if (error) parts.push(error);
  return parts.join('\n').trim();
}

function buildTranscriptFromRecords(
  records: RawJsonlRecord[],
  meta: {
    sessionId: string;
    sourceMode: ClaudeSessionSourceMode;
    filePath?: string;
    modifiedAt?: string;
    fileSize?: number;
    fallbackCwd?: string;
    truncatedByLimit?: boolean;
    totalLines: number;
    malformedLines: number;
    sourceFingerprint: string;
  },
): ClaudeSessionTranscript {
  let omittedSidechainRecords = 0;
  let lastPromptLeafUuid: string | undefined;
  let title: string | undefined;
  let cwd: string | undefined = meta.fallbackCwd;
  let gitBranch: string | undefined;

  let compacted = false;
  const nonSidechainRecords: RawJsonlRecord[] = [];
  for (const rec of records) {
    if (rec.isSidechain === true) {
      omittedSidechainRecords++;
      continue;
    }
    if (
      (rec.type === 'system' && rec.subtype === 'compact_boundary') ||
      (rec.type === 'user' && rec.isCompactSummary === true)
    ) {
      compacted = true;
    }
    if (rec.type === 'last-prompt' && asString(rec.leafUuid)) {
      lastPromptLeafUuid = asString(rec.leafUuid);
    }
    if (rec.type === 'custom-title' || rec.type === 'ai-title') {
      const t =
        asString(rec.customTitle) ??
        asString(rec.aiTitle) ??
        asString(rec.title);
      if (t) title = sanitizeText(t, RECOVERY_TOOL_EXCERPT_LIMIT).text;
    }
    if (!cwd && asString(rec.cwd)) cwd = asString(rec.cwd);
    if (!gitBranch && asString(rec.gitBranch))
      gitBranch = asString(rec.gitBranch);
    nonSidechainRecords.push(rec);
  }

  const { activeRecords, brokenChain } = resolveActiveBranchRecords(
    nonSidechainRecords,
    lastPromptLeafUuid,
  );

  const authoredPrompts: AuthoredPromptRecord[] = [];
  const assistantNotes: HistoricalAssistantNote[] = [];
  const pendingTools = new Map<string, PendingToolUse>();
  const toolOutcomes: HistoricalToolRecord[] = [];
  const retainedBlockTypes = new Set<string>();

  let hasPersistedToolOutputs = false;
  let redactedEntries = 0;
  let truncatedEntries = 0;
  let omittedThinkingBlocks = 0;

  for (const rec of activeRecords) {
    const recType = asString(rec.type);
    const timestamp = asString(rec.timestamp);
    const uuid = asString(rec.uuid);

    if (recType === 'system' && rec.subtype === 'compact_boundary') {
      compacted = true;
      continue;
    }

    if (recType === 'user') {
      if (rec.isCompactSummary === true) {
        compacted = true;
        continue;
      }

      const message = asObject(rec.message);
      const rawContent = message.content;
      const toolUseResult = asObject(rec.toolUseResult);
      const hasPersisted = Boolean(
        toolUseResult.persistedOutputPath ?? toolUseResult.persistedOutputSize,
      );
      if (hasPersisted) {
        hasPersistedToolOutputs = true;
      }

      let hasToolResult = false;
      if (Array.isArray(rawContent)) {
        for (const item of rawContent) {
          const block = asObject(item);
          if (block.type === 'tool_result') {
            hasToolResult = true;
            retainedBlockTypes.add('tool_result');
            const toolUseId =
              asString(block.tool_use_id) ??
              asString(rec.sourceToolUseID) ??
              '';
            const pending = pendingTools.get(toolUseId);
            if (pending) {
              pendingTools.delete(toolUseId);
            }

            const rawExit = toolUseResult.code ?? toolUseResult.exitCode;
            const exitCode = Number.isInteger(rawExit)
              ? (rawExit as number)
              : null;

            let outcome: ToolOutcomeStatus = 'reported_success';
            if (toolUseResult.interrupted === true) {
              outcome = 'interrupted';
            } else if (
              block.is_error === true ||
              toolUseResult.success === false ||
              (exitCode !== null && exitCode !== 0)
            ) {
              outcome = 'reported_failure';
            }

            const rawExcerpt = extractToolResultExcerpt(block, toolUseResult);
            const sanitizedExcerpt = rawExcerpt
              ? sanitizeText(rawExcerpt, RECOVERY_TOOL_EXCERPT_LIMIT)
              : { text: '', redacted: false, truncated: false };

            const isRedacted = Boolean(
              pending?.redacted || sanitizedExcerpt.redacted,
            );
            const isTruncated = Boolean(
              pending?.truncated || sanitizedExcerpt.truncated,
            );
            if (isRedacted) redactedEntries++;
            if (isTruncated) truncatedEntries++;

            toolOutcomes.push({
              toolUseId: toolUseId || `unknown-${toolOutcomes.length}`,
              toolName: pending?.toolName ?? 'unknown',
              timestamp: timestamp ?? pending?.timestamp,
              command: pending?.command,
              filePath: pending?.filePath,
              outputExcerpt: sanitizedExcerpt.text || undefined,
              outcome,
              exitCode,
              hostObserved: false,
              partial: isTruncated || hasPersisted,
              redacted: isRedacted,
              truncated: isTruncated,
            });
          }
        }
      }

      const isOnlyToolResults =
        hasToolResult && extractTextFromContent(rawContent).trim().length === 0;

      if (
        rec.isMeta === true ||
        rec.isVisibleInTranscriptOnly === true ||
        isOnlyToolResults
      ) {
        continue;
      }

      const promptText = extractTextFromContent(rawContent);
      if (promptText.trim().length === 0) {
        continue;
      }

      const sanitized = sanitizeText(promptText, RECOVERY_PROMPT_ENTRY_LIMIT);
      if (sanitized.redacted) redactedEntries++;
      if (sanitized.truncated) truncatedEntries++;

      authoredPrompts.push({
        index: authoredPrompts.length,
        uuid,
        timestamp,
        text: sanitized.text,
        redacted: sanitized.redacted,
        truncated: sanitized.truncated,
      });
      continue;
    }

    if (recType === 'assistant') {
      const message = asObject(rec.message);
      const rawContent = message.content;
      if (typeof rawContent === 'string') {
        if (rawContent.trim().length > 0) {
          retainedBlockTypes.add('text');
          const sanitized = sanitizeText(
            rawContent,
            RECOVERY_TOOL_EXCERPT_LIMIT,
          );
          if (sanitized.redacted) redactedEntries++;
          if (sanitized.truncated) truncatedEntries++;
          assistantNotes.push({
            uuid,
            timestamp,
            text: sanitized.text,
            redacted: sanitized.redacted,
            truncated: sanitized.truncated,
          });
        }
        continue;
      }

      if (Array.isArray(rawContent)) {
        for (const item of rawContent) {
          const block = asObject(item);
          const blockType = asString(block.type);
          if (blockType === 'thinking') {
            omittedThinkingBlocks++;
            continue;
          }
          if (blockType === 'text') {
            const text = asString(block.text);
            if (text && text.trim().length > 0) {
              retainedBlockTypes.add('text');
              const sanitized = sanitizeText(text, RECOVERY_TOOL_EXCERPT_LIMIT);
              if (sanitized.redacted) redactedEntries++;
              if (sanitized.truncated) truncatedEntries++;
              assistantNotes.push({
                uuid,
                timestamp,
                text: sanitized.text,
                redacted: sanitized.redacted,
                truncated: sanitized.truncated,
              });
            }
            continue;
          }
          if (blockType === 'tool_use') {
            const id = asString(block.id);
            const name = asString(block.name) ?? 'unknown';
            if (!id) continue;
            retainedBlockTypes.add('tool_use');
            const input = asObject(block.input);
            const rawCmd = asString(input.command);
            const cmdSanitized = rawCmd
              ? sanitizeText(rawCmd, RECOVERY_TOOL_EXCERPT_LIMIT)
              : undefined;
            const rawFilePath =
              asString(input.file_path) ?? asString(input.path);
            const fileSanitized = rawFilePath
              ? sanitizeText(rawFilePath, RECOVERY_TOOL_EXCERPT_LIMIT)
              : undefined;

            pendingTools.set(id, {
              toolUseId: id,
              toolName: name,
              timestamp,
              command: cmdSanitized?.text,
              filePath: fileSanitized?.text,
              redacted: Boolean(
                cmdSanitized?.redacted || fileSanitized?.redacted,
              ),
              truncated: Boolean(
                cmdSanitized?.truncated || fileSanitized?.truncated,
              ),
            });
          }
        }
      }
    }
  }

  let hasPendingTools = false;
  for (const pending of pendingTools.values()) {
    hasPendingTools = true;
    toolOutcomes.push({
      toolUseId: pending.toolUseId,
      toolName: pending.toolName,
      timestamp: pending.timestamp,
      command: pending.command,
      filePath: pending.filePath,
      outcome: 'pending',
      exitCode: null,
      hostObserved: false,
      partial: true,
      redacted: pending.redacted,
      truncated: pending.truncated,
    });
  }

  const reasons: string[] = [];
  if (brokenChain) reasons.push('broken-parent-chain');
  if (compacted) reasons.push('session-compacted');
  if (meta.malformedLines > 0) reasons.push('malformed-jsonl-lines');
  if (meta.truncatedByLimit) reasons.push('truncated-by-byte-limit');
  if (hasPendingTools) reasons.push('pending-tool-calls');
  if (hasPersistedToolOutputs) reasons.push('persisted-tool-outputs-omitted');
  if (redactedEntries > 0) reasons.push('secrets-redacted');
  if (truncatedEntries > 0) reasons.push('entries-truncated');
  if (authoredPrompts.length === 0 && toolOutcomes.length > 0) {
    reasons.push('no-authored-prompts');
  }

  let status: RecoveryCoverageStatus;
  if (authoredPrompts.length === 0 && toolOutcomes.length === 0) {
    status = 'empty';
  } else if (
    compacted ||
    meta.malformedLines > 0 ||
    Boolean(meta.truncatedByLimit) ||
    hasPendingTools ||
    hasPersistedToolOutputs ||
    redactedEntries > 0 ||
    truncatedEntries > 0 ||
    authoredPrompts.length === 0 ||
    brokenChain
  ) {
    status = 'partial';
  } else {
    status = 'complete';
  }

  const summary: ClaudeSessionSummary = {
    sessionId: meta.sessionId,
    sourceMode: meta.sourceMode,
    filePath: meta.filePath,
    cwd,
    gitBranch,
    firstPrompt: authoredPrompts[0]?.text,
    title,
    modifiedAt: meta.modifiedAt ?? new Date(0).toISOString(),
    fileSize: meta.fileSize,
    sourceFingerprint: meta.sourceFingerprint,
  };

  const coverage: ClaudeSessionCoverage = {
    status,
    reasons,
    totalLines: meta.totalLines,
    parsedRecords: nonSidechainRecords.length,
    malformedLines: meta.malformedLines,
    compacted,
    truncatedByLimit: Boolean(meta.truncatedByLimit),
    hasPendingTools,
    hasPersistedToolOutputs,
    redactedEntries,
    truncatedEntries,
    omittedSidechainRecords,
    omittedThinkingBlocks,
    retainedBlockTypes: Array.from(retainedBlockTypes),
  };

  return {
    summary,
    authoredPrompts,
    toolOutcomes,
    assistantNotes,
    coverage,
    sourceFingerprint: meta.sourceFingerprint,
  };
}

export function parseClaudeSessionJsonl(
  content: string,
  meta: {
    sessionId: string;
    filePath?: string;
    modifiedAt?: string;
    fileSize?: number;
    fallbackCwd?: string;
    truncatedByLimit?: boolean;
  },
): ClaudeSessionTranscript {
  const lines = content.split(/\r?\n/);
  const records: RawJsonlRecord[] = [];
  let totalLines = 0;
  let malformedLines = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    totalLines++;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        records.push(parsed as RawJsonlRecord);
      } else {
        malformedLines++;
      }
    } catch {
      malformedLines++;
    }
  }

  const sourceFingerprint = computeFingerprint([
    meta.filePath ?? meta.sessionId,
    content,
  ]);

  return buildTranscriptFromRecords(records, {
    sessionId: meta.sessionId,
    sourceMode: 'local-jsonl',
    filePath: meta.filePath,
    modifiedAt: meta.modifiedAt,
    fileSize: meta.fileSize,
    fallbackCwd: meta.fallbackCwd,
    truncatedByLimit: meta.truncatedByLimit,
    totalLines,
    malformedLines,
    sourceFingerprint,
  });
}

function mapSdkInfoToSummary(
  info: ClaudeAgentSdkSessionInfo,
  filePath?: string,
  fileRawBytes?: Buffer,
): ClaudeSessionSummary {
  const sourceFingerprint =
    filePath && fileRawBytes
      ? computeFingerprint([filePath, fileRawBytes])
      : computeFingerprint([JSON.stringify(info)]);

  const rawTitle = info.customTitle ?? info.summary;
  return {
    sessionId: info.sessionId,
    sourceMode: 'agent-sdk',
    filePath,
    cwd: info.cwd,
    gitBranch: info.gitBranch,
    firstPrompt: info.firstPrompt
      ? sanitizeText(info.firstPrompt, RECOVERY_PROMPT_ENTRY_LIMIT).text
      : undefined,
    title: rawTitle
      ? sanitizeText(rawTitle, RECOVERY_TOOL_EXCERPT_LIMIT).text
      : undefined,
    modifiedAt: normalizeModifiedAt(info.lastModified ?? info.mtime),
    fileSize: info.fileSize,
    sourceFingerprint,
  };
}

export async function listClaudeSessions(
  options?: ClaudeSessionLookupOptions,
): Promise<ClaudeSessionSummary[]> {
  const limit = options?.limit ?? DEFAULT_LIST_LIMIT;
  const sdk = await resolveOptionalSdk(options);

  if (sdk?.listSessions) {
    try {
      const sdkSessions = await sdk.listSessions({
        dir: options?.dir,
        limit,
        includeWorktrees: options?.includeWorktrees,
      });
      if (Array.isArray(sdkSessions)) {
        const summaries: ClaudeSessionSummary[] = [];
        for (const info of sdkSessions.slice(0, limit)) {
          const localPath = await findLocalSessionFile(info.sessionId, options);
          const fileData = localPath ? await readBoundedFile(localPath) : null;
          summaries.push(
            mapSdkInfoToSummary(
              info,
              localPath ?? undefined,
              fileData?.rawBytes,
            ),
          );
        }
        return summaries;
      }
    } catch {
      // Fall back to local JSONL discovery.
    }
  }

  const configDir = resolveClaudeConfigDir(options);
  const projectsDir = path.join(configDir, 'projects');
  const dirsToScan: string[] = [];

  if (options?.dir && options.includeWorktrees !== true) {
    const encodedDirs = await getEncodedProjectDirs(options.dir);
    for (const encoded of encodedDirs) {
      dirsToScan.push(path.join(projectsDir, encoded));
    }
  } else {
    try {
      const entries = await readdir(projectsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory() && !entry.isSymbolicLink()) {
          dirsToScan.push(path.join(projectsDir, entry.name));
        }
      }
    } catch {
      return [];
    }
  }

  const candidateMap = new Map<
    string,
    {
      filePath: string;
      sessionId: string;
      mtimeMs: number;
    }
  >();
  for (const dirPath of dirsToScan) {
    let entries;
    try {
      entries = await readdir(dirPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.name.endsWith('.jsonl')) continue;
      const sessionId = entry.name.slice(0, -'.jsonl'.length);
      if (!SESSION_ID_REGEX.test(sessionId)) continue;
      const fullPath = path.join(dirPath, entry.name);
      try {
        const st = await lstat(fullPath);
        if (st.isSymbolicLink() || !st.isFile()) continue;
        const existing = candidateMap.get(sessionId);
        if (!existing || st.mtimeMs > existing.mtimeMs) {
          candidateMap.set(sessionId, {
            filePath: fullPath,
            sessionId,
            mtimeMs: st.mtimeMs,
          });
        }
      } catch {
        continue;
      }
    }
  }

  const candidates = Array.from(candidateMap.values());
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const summaries: ClaudeSessionSummary[] = [];
  for (const item of candidates.slice(0, limit)) {
    const fileData = await readBoundedFile(item.filePath);
    if (!fileData) continue;
    const transcript = parseClaudeSessionJsonl(fileData.content, {
      sessionId: item.sessionId,
      filePath: item.filePath,
      modifiedAt: fileData.modifiedAt,
      fileSize: fileData.fileSize,
      truncatedByLimit: fileData.truncatedByLimit,
    });
    const sourceFingerprint = fingerprintSessionFile(item.filePath, fileData);
    summaries.push({
      ...transcript.summary,
      sourceFingerprint,
    });
  }

  return summaries;
}

export async function getClaudeSessionInfo(
  sessionId: string,
  options?: ClaudeSessionLookupOptions,
): Promise<ClaudeSessionSummary | undefined> {
  assertValidSessionId(sessionId);
  const sdk = await resolveOptionalSdk(options);

  if (sdk?.getSessionInfo) {
    try {
      const info = await sdk.getSessionInfo(sessionId, { dir: options?.dir });
      if (info) {
        const localPath = await findLocalSessionFile(sessionId, options);
        const fileData = localPath ? await readBoundedFile(localPath) : null;
        return mapSdkInfoToSummary(
          info,
          localPath ?? undefined,
          fileData?.rawBytes,
        );
      }
    } catch {
      // Fall back to local JSONL.
    }
  }

  const localPath = await findLocalSessionFile(sessionId, options);
  if (!localPath) return undefined;
  const fileData = await readBoundedFile(localPath);
  if (!fileData) return undefined;

  const transcript = parseClaudeSessionJsonl(fileData.content, {
    sessionId,
    filePath: localPath,
    modifiedAt: fileData.modifiedAt,
    fileSize: fileData.fileSize,
    truncatedByLimit: fileData.truncatedByLimit,
  });

  return {
    ...transcript.summary,
    sourceFingerprint: fingerprintSessionFile(localPath, fileData),
  };
}

export async function readClaudeSession(
  sessionId: string,
  options?: ClaudeSessionLookupOptions,
): Promise<ClaudeSessionTranscript> {
  assertValidSessionId(sessionId);
  const sdk = await resolveOptionalSdk(options);
  const localPath = await findLocalSessionFile(sessionId, options);
  const localFileData = localPath ? await readBoundedFile(localPath) : null;

  if (sdk?.getSessionMessages) {
    try {
      const messages: ClaudeAgentSdkMessage[] = await sdk.getSessionMessages(
        sessionId,
        { dir: options?.dir, limit: MAX_SDK_MESSAGES + 1 },
      );
      if (Array.isArray(messages) && messages.length > 0) {
        const info = sdk.getSessionInfo
          ? await sdk
              .getSessionInfo(sessionId, { dir: options?.dir })
              .catch(() => undefined)
          : undefined;
        const fileFingerprint =
          localPath && localFileData
            ? fingerprintSessionFile(localPath, localFileData)
            : '';
        const retainedMessages = messages.slice(0, MAX_SDK_MESSAGES);
        const sourceFingerprint = computeFingerprint([
          fileFingerprint,
          JSON.stringify(info ?? null),
          JSON.stringify(retainedMessages),
        ]);

        const transcript = buildTranscriptFromRecords(
          retainedMessages as RawJsonlRecord[],
          {
            sessionId,
            sourceMode: 'agent-sdk',
            filePath: localPath ?? undefined,
            modifiedAt: info
              ? normalizeModifiedAt(info.lastModified ?? info.mtime)
              : localFileData?.modifiedAt,
            fileSize: info?.fileSize ?? localFileData?.fileSize,
            fallbackCwd: info?.cwd,
            truncatedByLimit:
              messages.length > MAX_SDK_MESSAGES ||
              localFileData?.truncatedByLimit,
            totalLines: messages.length,
            malformedLines: 0,
            sourceFingerprint,
          },
        );
        const rawTitle = info?.customTitle ?? info?.summary;
        if (rawTitle) {
          transcript.summary.title = sanitizeText(
            rawTitle,
            RECOVERY_TOOL_EXCERPT_LIMIT,
          ).text;
        }
        transcript.summary.gitBranch ??= info?.gitBranch;
        return transcript;
      }
    } catch {
      // Fall back to local JSONL if available.
    }
  }

  if (!localPath || !localFileData) {
    throw new Error(`Claude session not found: ${sessionId}`);
  }

  const transcript = parseClaudeSessionJsonl(localFileData.content, {
    sessionId,
    filePath: localPath,
    modifiedAt: localFileData.modifiedAt,
    fileSize: localFileData.fileSize,
    truncatedByLimit: localFileData.truncatedByLimit,
  });

  const sourceFingerprint = fingerprintSessionFile(localPath, localFileData);

  return {
    ...transcript,
    summary: {
      ...transcript.summary,
      sourceFingerprint,
    },
    sourceFingerprint,
  };
}
