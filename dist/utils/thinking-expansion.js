/**
 * Decide the next expansion state when the "reasoning is live" flag changes.
 *
 * - reasoning starts  -> expand when autoOpen (default), else start
 *   collapsed; either way any stale manual pin is cleared
 * - reasoning ends    -> collapse, unless the user pinned it this phase
 * - no change         -> leave everything untouched
 */
export function nextThinkingExpansion({ active, wasActive, pinned, expanded, autoOpen = true, }) {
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
