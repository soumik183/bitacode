import test from 'node:test';
import assert from 'node:assert/strict';
import { nextThinkingExpansion } from '../src/utils/thinking-expansion.js';
import { thinkingBlockHeight } from '../src/components/ThinkingBlock.js';

test('thinking expands automatically when reasoning starts', () => {
  const result = nextThinkingExpansion({ active: true, wasActive: false, pinned: false, expanded: false });
  assert.deepEqual(result, { expanded: true, pinned: false });
});

test('with autoOpen off a new phase starts collapsed, pin cleared', () => {
  const result = nextThinkingExpansion({ active: true, wasActive: false, pinned: true, expanded: true, autoOpen: false });
  assert.deepEqual(result, { expanded: false, pinned: false });
});

test('with autoOpen off a manual toggle still wins when reasoning ends', () => {
  // User clicked the block open mid-phase (pinned), then thinking ends.
  const result = nextThinkingExpansion({ active: false, wasActive: true, pinned: true, expanded: true, autoOpen: false });
  assert.deepEqual(result, { expanded: true, pinned: true });
});

test('with autoOpen off an untouched block stays collapsed at phase end', () => {
  const result = nextThinkingExpansion({ active: false, wasActive: true, pinned: false, expanded: false, autoOpen: false });
  assert.deepEqual(result, { expanded: false, pinned: false });
});

test('thinking collapses to the plain header when reasoning ends', () => {
  const result = nextThinkingExpansion({ active: false, wasActive: true, pinned: false, expanded: true });
  assert.deepEqual(result, { expanded: false, pinned: false });
});

test('a manual toggle wins when reasoning ends', () => {
  const result = nextThinkingExpansion({ active: false, wasActive: true, pinned: true, expanded: true });
  assert.deepEqual(result, { expanded: true, pinned: true });
});

test('a new reasoning phase clears a stale manual pin', () => {
  const result = nextThinkingExpansion({ active: true, wasActive: false, pinned: true, expanded: false });
  assert.deepEqual(result, { expanded: true, pinned: false });
});

test('nothing changes while the phase state is stable', () => {
  const expandedResult = nextThinkingExpansion({ active: true, wasActive: true, pinned: true, expanded: false });
  assert.deepEqual(expandedResult, { expanded: false, pinned: true });

  const idleResult = nextThinkingExpansion({ active: false, wasActive: false, pinned: false, expanded: true });
  assert.deepEqual(idleResult, { expanded: true, pinned: false });
});

test('expanded thinking height counts every line that fits the terminal', () => {
  const text = Array.from({ length: 40 }, (_, i) => `line ${i} with some content here`).join('\n');
  // Roomy terminal: header + marginTop + 40 content rows + marginBottom.
  assert.equal(thinkingBlockHeight(text, true, 80, 60), 43);
  // 24-row terminal: content is capped at rows-4 = 20 (plus header/margins 3),
  // leaving the rest to the "more chars" footer instead of eating the frame.
  assert.equal(thinkingBlockHeight(text, true, 80, 24), 23);
});

test('thinking height tracks collapsed, short and empty blocks', () => {
  // Collapsed shows the first line: header + 1 content row + marginBottom.
  assert.equal(thinkingBlockHeight('a short thought', false, 80, 24), 3);
  // One short line expanded: header + marginTop + 1 content row + marginBottom.
  assert.equal(thinkingBlockHeight('a short thought', true, 80, 24), 4);
  // Whitespace-only text takes no rows.
  assert.equal(thinkingBlockHeight('   ', true, 80, 24), 0);
});
