/**
 * Thinking panel expansion policy.
 *
 * The live reasoning block should be readable while the model is thinking and
 * should shrink to a plain one-line header once thinking ends. A manual toggle
 * (ctrl+t or a mouse click) wins until the next reasoning phase starts, so the
 * panel never reopens or collapses under the user's cursor mid-read.
 */
export interface ThinkingExpansionState {
  /** Whether a reasoning phase is currently live. */
  active: boolean;
  /** Whether the user toggled the block by hand during this phase. */
  pinned: boolean;
  /** Current expanded flag. */
  expanded: boolean;
}

export interface ThinkingExpansionInput {
  /** Whether a reasoning phase is live in the render that just happened. */
  active: boolean;
  /** Same value from the previous render; used to detect the phase boundary. */
  wasActive: boolean;
  pinned: boolean;
  expanded: boolean;
  /**
   * Auto-open policy (settings `expandThinking`). When false, a new phase
   * starts collapsed and only a manual toggle opens the block. Defaults to
   * true for callers that do not carry the setting.
   */
  autoOpen?: boolean;
}

export interface ThinkingExpansionResult {
  expanded: boolean;
  pinned: boolean;
}

/**
 * Decide the next expansion state when the "reasoning is live" flag changes.
 *
 * - reasoning starts  -> expand when autoOpen (default), else start
 *   collapsed; either way any stale manual pin is cleared
 * - reasoning ends    -> collapse, unless the user pinned it this phase
 * - no change         -> leave everything untouched
 */
export function nextThinkingExpansion({
  active,
  wasActive,
  pinned,
  expanded,
  autoOpen = true,
}: ThinkingExpansionInput): ThinkingExpansionResult {
  if (active === wasActive) {
    return { expanded, pinned };
  }
  if (active) {
    return { expanded: autoOpen, pinned: false };
  }
  if (pinned) {
    return { expanded, pinned };
  }
  return { expanded: false, pinned };
}
