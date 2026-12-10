import type { AgentId } from '../agents/adapter.js';
import { printHandoffSuggestion } from '../application/handoff-suggestion.js';
import type { RelayState } from '../state/schema.js';

/**
 * Emit a handoff suggestion when a run exits due to a usage or rate limit,
 * preserving the outgoing run ID and workspace ID for `--workspace` guidance.
 */
export async function reportExitHandoffSuggestion(options: {
  projectRoot: string;
  state: RelayState;
  agent: AgentId;
  runId: string;
  expectedSessionId: string;
}): Promise<void> {
  const { projectRoot, state, agent, runId, expectedSessionId } = options;
  if (state.sessionId !== expectedSessionId) return;

  const outgoing = state.agentHistory.find(
    (entry) => entry.id === runId && entry.agent === agent,
  );
  if (
    outgoing?.exitClassification?.reason !== 'usage_limit' &&
    outgoing?.exitClassification?.reason !== 'rate_limit'
  ) {
    return;
  }
  await printHandoffSuggestion(
    projectRoot,
    state,
    agent,
    outgoing.exitClassification,
    outgoing.workspaceId,
  );
}
