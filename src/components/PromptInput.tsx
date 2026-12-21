import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { stripMouseReports } from '../utils/mouse.js';
import { splitPathTokens } from '../utils/path-highlight.js';
import { useTheme } from '../theme.js';
import type { MentionCandidate, MentionCollectionResult } from '../utils/mention-candidates.js';

export interface PromptInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  placeholder?: string;
  isDisabled?: boolean;
  mask?: boolean;
  /** Visible columns. Text soft-wraps at this width and the box grows in rows. */
  width?: number;
  /** How many wrapped rows the composer may grow to before it scrolls. */
  maxRows?: number;
  /** Reports the rendered row count so the layout can reserve the right space. */
  onRowsChange?: (rows: number) => void;
  /**
   * Called for a multi-line or very large paste. Returns the text to insert:
   * the caller may store the body on disk and return a one-line marker.
   */
  onPaste?: (text: string) => Promise<string> | string;
  /**
   * Called for Tab while the caret is inside an `@token`. Returns the completed
   * value and caret, or null to let the keystroke fall through.
   */
  onCompleteMention?: (value: string, cursor: number) => Promise<{ value: string; cursor: number } | null>;
  /**
   * Supplies candidates for the `@token` under the cursor. When provided, a
   * popup opens on `@`, filters as the token grows, and Enter inserts the
   * selected label (a relative path for files, a name for skills).
   */
  onMentionCandidates?: (token: string) => Promise<MentionCollectionResult>;
  /** Click-to-position request from the host: column within the caret row. */
  caretRequest?: { col: number; nonce: number };
}

// Display columns without a dependency: CJK/emoji take two, combining/zero-width take none.
const WIDE = /[\u{1100}-\u{115F}\u{2329}-\u{232A}\u{2E80}-\u{A4CF}\u{AC00}-\u{D7A3}\u{F900}-\u{FAFF}\u{FE10}-\u{FE19}\u{FE30}-\u{FE6F}\u{FF00}-\u{FF60}\u{FFE0}-\u{FFE6}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const ZERO = /[\u0300-\u036F\u200B-\u200F\uFEFF]/;
export const DEFAULT_MAX_ROWS = 6;

export const charWidth = (ch: string): number =>
  ZERO.test(ch) || ch === '\uFE0F' ? 0 : WIDE.test(ch) ? 2 : 1;

/** A visual row: a half-open range of code-point indices in `points`. */
export interface PromptLine {
  start: number;
  end: number;
}

/**
 * Split a value into visual rows: hard breaks at "\n" and soft wraps at
 * `width` display columns. Always returns at least one line so an empty
 * composer still occupies one row.
 */
export function wrapPromptLines(points: string[], width: number): PromptLine[] {
  const limit = Math.max(1, Math.floor(width) || 1);
  if (points.length === 0) return [{ start: 0, end: 0 }];

  const lines: PromptLine[] = [];
  let start = 0;
  let used = 0;
  let i = 0;

  while (i < points.length) {
    const ch = points[i];
    if (ch === '\n') {
      lines.push({ start, end: i });
      start = i + 1;
      used = 0;
      i++;
      continue;
    }
    const w = charWidth(ch);
    // Wrap before this glyph when it would overflow and the row is not empty.
    if (used + w > limit && i > start) {
      lines.push({ start, end: i });
      start = i;
      used = 0;
      continue;
    }
    used += w;
    i++;
  }

  lines.push({ start, end: points.length });
  return lines;
}

/** Offset of the start of the hard line (`\n`-delimited) containing `at`. */
export function lineStartOf(points: string[], at: number): number {
  let i = Math.min(Math.max(at, 0), points.length);
  while (i > 0 && points[i - 1] !== '\n') i--;
  return i;
}

/** Offset of the end of the hard line containing `at` (before its `\n`). */
export function lineEndOf(points: string[], at: number): number {
  let i = Math.min(Math.max(at, 0), points.length);
  while (i < points.length && points[i] !== '\n') i++;
  return i;
}

/** Index of the visible row that contains `cursor` (or the row it ends on). */
export function lineIndexForCursor(lines: PromptLine[], cursor: number): number {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (cursor >= line.start && cursor < line.end) return i;
    if (cursor === line.end) {
      // The cursor sits at the end of a full row: prefer the next row when the
      // value continues (word-wrap boundary), otherwise stay on this one.
      const next = lines[i + 1];
      if (next && next.start === cursor) return i + 1;
      return i;
    }
  }
  return Math.max(0, lines.length - 1);
}

/** Display column of `cursor` measured from the start of its row. */
function columnInLine(points: string[], line: PromptLine, cursor: number): number {
  const stop = Math.max(line.start, Math.min(cursor, line.end));
  let column = 0;
  for (let i = line.start; i < stop; i++) column += charWidth(points[i]);
  return column;
}

/** Code-point index in `line` closest to display `column` without exceeding it. */
function indexAtColumn(points: string[], line: PromptLine, column: number): number {
  let used = 0;
  for (let i = line.start; i < line.end; i++) {
    const w = charWidth(points[i]);
    if (used + w > column) return i;
    used += w;
  }
  return line.end;
}

/**
 * Move the caret one visual row up/down while keeping its display column.
 * Returns the same index when the caret is already on the first/last row.
 */
export function moveCursorVertically(
  points: string[],
  lines: PromptLine[],
  cursor: number,
  delta: number
): number {
  const current = lineIndexForCursor(lines, cursor);
  const target = current + delta;
  if (target < 0 || target >= lines.length) return cursor;
  const column = columnInLine(points, lines[current], cursor);
  return indexAtColumn(points, lines[target], column);
}

/**
 * The `@token` the caret sits in, or null. Mirrors utils/mentions.ts but stays
 * local so the component has no filesystem dependency.
 */
export function findMentionInValue(value: string, cursor: number): { token: string; start: number } | null {
  const position = Math.min(cursor, value.length);
  for (let index = position - 1; index >= 0; index--) {
    const char = value[index];
    if (char === '@') {
      if (index === 0 || /\s/.test(value[index - 1] ?? '')) {
        return { token: value.slice(index + 1, position), start: index };
      }
      return null;
    }
    if (/\s/.test(char ?? '')) return null;
  }
  return null;
}

/**
 * Composer input.
 *
 * Owned by us instead of @inkjs/ui so control keys (ctrl+a, ctrl+d, …) never
 * get inserted as text, and so the cursor is drawn in our own palette.
 *
 * The field soft-wraps at `width` and grows one row per visual line (up to
 * `maxRows`, then it scrolls), so multi-line prompts stay readable. `enter`
 * submits; `shift+enter`, `alt+enter` and `ctrl+j` insert a newline.
 */
export const PromptInput: React.FC<PromptInputProps> = ({
  value,
  onChange,
  onSubmit,
  placeholder = '',
  isDisabled = false,
  mask = false,
  width,
  maxRows = DEFAULT_MAX_ROWS,
  onRowsChange,
  onPaste,
  onCompleteMention,
  onMentionCandidates,
  caretRequest,
}) => {
  const theme = useTheme();
  // Cursor is a code-point index, not a UTF-16 offset: arrows and backspace
  // must land on whole glyphs (emoji are two UTF-16 units, CJK are two columns).
  const points = useMemo(() => Array.from(value), [value]);
  const [cursor, setCursor] = useState(points.length);
  const offset = Math.min(cursor, points.length);

  // Ink keeps one input listener per render, so an async state update (mention
  // candidates, paste, history) can leave the handler holding an older value.
  // Edits go through refs and update them synchronously; the caret can never
  // point past the text it is editing or submit a stale draft.
  const valueRef = useRef(value);
  valueRef.current = value;
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;

  useEffect(() => {
    if (cursor > points.length) setCursor(points.length);
  }, [cursor, points.length]);

  // A left click in the composer asks the host to move the caret to a column
  // on its current visual row. Map the column through code points so emoji and
  // CJK never get split, and keep the index inside that row.
  useEffect(() => {
    if (!caretRequest) return;
    const chars = pointsRef.current;
    let rowStart = offsetRef.current;
    while (rowStart > 0 && chars[rowStart - 1] !== '\n') rowStart--;
    let rowEnd = rowStart;
    while (rowEnd < chars.length && chars[rowEnd] !== '\n') rowEnd++;
    const next = rowStart + Math.max(0, Math.min(caretRequest.col, rowEnd - rowStart));
    offsetRef.current = next;
    setCursor(next);
  }, [caretRequest?.nonce]);
  // Columns the text may occupy before soft-wrapping.
  const displayWidth = Math.max(1, Math.floor(width && width > 0 ? width : 10_000));

  // `@` suggestion popup. The token is derived from the live value/caret; the
  // candidate list is loaded asynchronously by the caller and can fail without
  // ever blocking typing.
  const mention = useMemo(() => findMentionInValue(value, offset), [value, offset]);
  const mentionToken = mention?.token;
  const [suggestion, setSuggestion] = useState<{
    token: string;
    candidates: MentionCandidate[];
    error?: string;
    index: number;
  } | null>(null);
  const [dismissedToken, setDismissedToken] = useState<string | null>(null);

  useEffect(() => {
    if (!onMentionCandidates || mentionToken === undefined) {
      setSuggestion(null);
      setDismissedToken(null);
      return;
    }
    if (dismissedToken === mentionToken) return;
    let cancelled = false;
    void Promise.resolve(onMentionCandidates(mentionToken))
      .then((result) => {
        if (cancelled) return;
        setSuggestion({ token: mentionToken, candidates: result.candidates, error: result.error, index: 0 });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        setSuggestion({ token: mentionToken, candidates: [], error: `Could not load suggestions: ${message}`, index: 0 });
      });
    return () => { cancelled = true; };
  }, [mentionToken, onMentionCandidates, dismissedToken]);

  const suggestionOpen = Boolean(suggestion && (suggestion.candidates.length > 0 || suggestion.error));
  // Ink keeps one input listener per render; async candidate updates can leave
  // the handler holding an older closure, so read the popup state through refs.
  const suggestionRef = useRef(suggestion);
  suggestionRef.current = suggestion;
  const mentionRef = useRef(mention);
  mentionRef.current = mention;

  /** Single edit path: splice code points, then move the caret with the text. */
  const applyEdit = (start: number, end: number, insert: string): void => {
    const chars = pointsRef.current;
    const from = Math.max(0, Math.min(start, chars.length));
    const to = Math.max(from, Math.min(end, chars.length));
    const head = chars.slice(0, from).join('');
    const next = `${head}${insert}${chars.slice(to).join('')}`;
    const nextCursor = Array.from(`${head}${insert}`).length;
    valueRef.current = next;
    pointsRef.current = Array.from(next);
    offsetRef.current = nextCursor;
    onChange(next);
    setCursor(nextCursor);
  };

  /** Newline that keeps the current line's indentation (lists, code, nested prose). */
  const newlineWithIndent = (): string => {
    const chars = pointsRef.current;
    let lineStart = offsetRef.current;
    while (lineStart > 0 && chars[lineStart - 1] !== '\n') lineStart--;
    const indent = chars.slice(lineStart).join('').match(/^\s*/)?.[0] ?? '';
    return `\n${indent}`;
  };

  const acceptMention = (candidate: MentionCandidate): void => {
    // Recompute the token from the live text: the ref may be newer than the
    // render that produced `mention` when candidates arrived asynchronously.
    const activeMention = findMentionInValue(valueRef.current, offsetRef.current);
    if (!activeMention) return;
    // A trailing space closes the file token so the highlighter keeps colouring
    // only the path while subsequent typing stays plain text.
    applyEdit(activeMention.start, offsetRef.current, `${candidate.label} `);
    setSuggestion(null);
    setDismissedToken(null);
  };

  // Start index of the whitespace-delimited word before `at` (code points).
  // Like readline's word-rubout, trailing whitespace is eaten with the word.
  const wordStartBefore = (at: number): number => {
    const chars = pointsRef.current;
    let i = at;
    while (i > 0 && /\s/.test(chars[i - 1] ?? '')) i--;
    while (i > 0 && !/\s/.test(chars[i - 1] ?? '')) i--;
    return i;
  };

  useInput(
    (input, key) => {
      const currentSuggestion = suggestionRef.current;
      const popupIsOpen = Boolean(currentSuggestion && (currentSuggestion.candidates.length > 0 || currentSuggestion.error));
      // enter submits; the modifier variants insert a line break instead.
      if (key.return) {
        if (key.shift || key.meta || key.ctrl) {
          const at = offsetRef.current;
          applyEdit(at, at, newlineWithIndent());
          return;
        }
        // Enter accepts the highlighted @ candidate instead of submitting.
        if (popupIsOpen && currentSuggestion) {
          const candidate = currentSuggestion.candidates[
            Math.min(currentSuggestion.index, currentSuggestion.candidates.length - 1)
          ];
          if (candidate) {
            acceptMention(candidate);
            return;
          }
        }
        onSubmit(valueRef.current);
        return;
      }
      if (key.escape && popupIsOpen) {
        setSuggestion(null);
        if (mentionRef.current) setDismissedToken(mentionRef.current.token);
        return;
      }
      if (key.leftArrow || key.rightArrow) {
        const at = offsetRef.current;
        const chars = pointsRef.current;
        if (key.ctrl || key.meta) {
          // Word-wise navigation; App reserves only ctrl+up/down for scrolling.
          let next = at;
          if (key.leftArrow) {
            while (next > 0 && /\s/.test(chars[next - 1] ?? '')) next--;
            while (next > 0 && !/\s/.test(chars[next - 1] ?? '')) next--;
          } else {
            while (next < chars.length && !/\s/.test(chars[next] ?? '')) next++;
            while (next < chars.length && /\s/.test(chars[next] ?? '')) next++;
          }
          offsetRef.current = next;
          setCursor(next);
        } else {
          const next = key.leftArrow ? Math.max(0, at - 1) : Math.min(chars.length, at + 1);
          offsetRef.current = next;
          setCursor(next);
        }
        return;
      }
      // Alt/Ctrl+Backspace deletes one whole word, ahead of the single-glyph
      // branch below. Ink reports Alt as `meta`.
      if ((key.backspace || key.delete) && (key.meta || key.ctrl)) {
        const at = offsetRef.current;
        applyEdit(wordStartBefore(at), at, '');
        return;
      }
      // Editing shortcuts run before the modifier guard so they never fall
      // through as text. Ink delivers ctrl/alt+letter as the bare letter.
      if (key.ctrl && (key.upArrow || key.downArrow)) {
        // ctrl+arrow is reserved for transcript scrolling by App.
        return;
      }
      if (key.ctrl || key.meta) {
        switch (input.toLowerCase()) {
          case 'j': {
            // ctrl+j is a line feed in most terminals: treat it as newline.
            const at = offsetRef.current;
            applyEdit(at, at, newlineWithIndent());
            return;
          }
          case 'a': {
            // Line-aware: start of the current hard line, not the whole draft.
            // Ctrl+E / Ctrl+K belong to App (collapse cards / clear input), so
            // they deliberately have no branch here — Ink fires both handlers.
            const start = lineStartOf(pointsRef.current, offsetRef.current);
            offsetRef.current = start;
            setCursor(start);
            return;
          }
          case 'u': {
            const start = lineStartOf(pointsRef.current, offsetRef.current);
            const end = lineEndOf(pointsRef.current, offsetRef.current);
            applyEdit(start, end, '');
            return;
          }
          case 'w': {
            const at = offsetRef.current;
            applyEdit(wordStartBefore(at), at, '');
            return;
          }
          case 'd': {
            const at = offsetRef.current;
            if (at < pointsRef.current.length) applyEdit(at, at + 1, '');
            return;
          }
          default:
            return;
        }
      }
      // shortcut: Ink blanks `input` for both \x7f (the usual Backspace byte)
      // and ESC[3~ (real Delete), so they are indistinguishable here. Treat
      // key.delete as backward — Backspace must work on every terminal;
      // forward-delete needs a raw stdin listener to tell the two apart.
      if (key.backspace || key.delete) {
        const at = offsetRef.current;
        if (at === 0) return;
        applyEdit(at - 1, at, '');
        return;
      }
      // Home/End jump to the first/last candidate while the @ popup is open.
      // Skills are last, so End is the quick route to them in a long list.
      if (popupIsOpen && currentSuggestion && currentSuggestion.candidates.length > 0 &&
          (key.home || key.end || key.pageUp || key.pageDown)) {
        const count = currentSuggestion.candidates.length;
        const page = Math.max(1, MAX_POPUP_ITEMS - 3);
        setSuggestion((prev) => {
          if (!prev) return prev;
          let index = prev.index;
          if (key.home) index = 0;
          else if (key.end) index = count - 1;
          else if (key.pageUp) index = Math.max(0, index - page);
          else index = Math.min(count - 1, index + page);
          return { ...prev, index };
        });
        return;
      }
      // Home/End move the caret within the current line (popup case handled
      // above). App no longer scrolls the transcript for them.
      if (key.home || key.end) {
        const target = key.home
          ? lineStartOf(pointsRef.current, offsetRef.current)
          : lineEndOf(pointsRef.current, offsetRef.current);
        offsetRef.current = target;
        setCursor(target);
        return;
      }
      // Up/down: walk prompt history on a single-row draft, otherwise move the
      // caret between wrapped rows. App skips transcript scrolling for them.
      if (key.upArrow || key.downArrow) {
        if (popupIsOpen && currentSuggestion && currentSuggestion.candidates.length > 0) {
          const delta = key.upArrow ? -1 : 1;
          setSuggestion((prev) => prev
            ? { ...prev, index: (prev.index + delta + prev.candidates.length) % prev.candidates.length }
            : prev);
          return;
        }
        // Prompt history and slash-palette navigation are owned by App, which
        // can see both the draft and the palette. Keeping them out of this
        // handler prevents Up from silently replacing an open `/` draft.
        const chars = pointsRef.current;
        const at = offsetRef.current;
        const rows = wrapPromptLines(chars, displayWidth);
        const next = moveCursorVertically(chars, rows, at, key.upArrow ? -1 : 1);
        if (next !== at) {
          offsetRef.current = next;
          setCursor(next);
        }
        return;
      }
      // Tab completes an @mention when the caret is inside one; otherwise it is
      // left to App (which toggles plan/build mode).
      if (key.tab && !key.shift) {
        if (popupIsOpen && currentSuggestion) {
          const candidate = currentSuggestion.candidates[
            Math.min(currentSuggestion.index, currentSuggestion.candidates.length - 1)
          ];
          if (candidate) {
            acceptMention(candidate);
            return;
          }
        }
        const liveMention = findMentionInValue(valueRef.current, offsetRef.current);
        if (onCompleteMention && liveMention) {
          void Promise.resolve(onCompleteMention(valueRef.current, offsetRef.current)).then((result) => {
            if (!result) return;
            valueRef.current = result.value;
            pointsRef.current = Array.from(result.value);
            offsetRef.current = result.cursor;
            onChange(result.value);
            setCursor(result.cursor);
          });
          return;
        }
      }
      // Ignore every other control/modifier key: they are never text.
      if (key.ctrl || key.meta || key.escape || key.tab) return;

      // Mouse reports arrive as text (Ink strips the leading ESC); never insert them.
      // Pasted text may contain real newlines: keep them so multi-line prompts
      // pasted from elsewhere stay multi-line, but normalise CRLF and drop tabs.
      const text = stripMouseReports(input).replace(/\r\n?/g, '\n').replace(/\t/g, '  ');
      if (!text) return;
      // A big or multi-line paste goes through the caller, which may spill it to
      // disk and hand back a one-line marker instead of hundreds of rows.
      if (onPaste && (text.includes('\n') || text.length >= 2_000)) {
        const at = offsetRef.current;
        void Promise.resolve(onPaste(text)).then((replacement) => {
          const inserted = typeof replacement === 'string' ? replacement : text;
          applyEdit(at, at, inserted);
        });
        return;
      }
      const at = offsetRef.current;
      applyEdit(at, at, text);
    },
    { isActive: !isDisabled }
  );

  // Mask keeps one star per glyph (not per UTF-16 unit), so display and the
  // value share a code-point index and the cursor lands on the right column.
  const display = mask ? '*'.repeat(points.length) : value;
  const displayPoints = useMemo(() => Array.from(display), [display]);

  const lines = wrapPromptLines(displayPoints, displayWidth);
  const cursorLine = lineIndexForCursor(lines, offset);
  const visibleRows = Math.max(1, Math.min(lines.length, Math.max(1, Math.floor(maxRows))));

  // Keep the caret row inside the window, like a scrolling text area.
  let firstRow = 0;
  if (lines.length > visibleRows) {
    firstRow = Math.min(
      Math.max(0, cursorLine - visibleRows + 1),
      lines.length - visibleRows
    );
    if (cursorLine < firstRow) firstRow = cursorLine;
  }
  const windowLines = lines.slice(firstRow, firstRow + visibleRows);

  const rows = Math.max(1, windowLines.length);

  // Suggestion popup geometry. Its rows are included in the reported height so
  // the surrounding layout reserves space instead of clipping the card.
  // Files first, then skills. Both groups stay visible at once (the collector
  // caps files and skills), so a skill title is never hidden below the fold.
  const MAX_POPUP_ITEMS = 10;
  const popupVisible = suggestionOpen && Boolean(suggestion);
  const selected = suggestion ? Math.min(suggestion.index, Math.max(0, suggestion.candidates.length - 1)) : 0;
  const popupStart = suggestion && suggestion.candidates.length > MAX_POPUP_ITEMS
    ? Math.max(0, Math.min(selected - 1, suggestion.candidates.length - MAX_POPUP_ITEMS))
    : 0;
  const visibleCandidates = suggestion?.candidates.slice(popupStart, popupStart + MAX_POPUP_ITEMS) ?? [];
  // Skills are collected first, files/directories after. Insert one heading at
  // each group boundary and count those rows so Ink reserves space for them.
  const candidateGroup = (candidate: MentionCandidate): 'skill' | 'file' =>
    candidate.kind === 'skill' ? 'skill' : 'file';
  const startsGroup = (index: number): boolean =>
    index === 0 ||
    candidateGroup(visibleCandidates[index - 1]) !== candidateGroup(visibleCandidates[index]);
  const headingRows = visibleCandidates.reduce(
    (count, _candidate, index) => count + (startsGroup(index) ? 1 : 0),
    0,
  );
  const skillCount = suggestion?.candidates.filter((candidate) => candidate.kind === 'skill').length ?? 0;
  const fileCount = (suggestion?.candidates.length ?? 0) - skillCount;
  const hiddenAbove = popupStart;
  const hiddenBelow = suggestion ? Math.max(0, suggestion.candidates.length - popupStart - visibleCandidates.length) : 0;
  const popupRows = popupVisible
    ? 4 + visibleCandidates.length + headingRows +
      (hiddenAbove > 0 ? 1 : 0) + (hiddenBelow > 0 ? 1 : 0) + (suggestion?.error ? 1 : 0)
    : 0;
  const totalRows = rows + popupRows;
  const reportedRows = useRef(0);
  useEffect(() => {
    if (reportedRows.current === totalRows) return;
    reportedRows.current = totalRows;
    onRowsChange?.(totalRows);
  }, [totalRows, onRowsChange]);

  // Never force a 24-column popup onto a narrower screen; use the space there
  // is and shorten the legend when it cannot fit.
  const popupWidth = Math.max(1, Math.min(displayWidth, 64));
  const shortPopupHints = popupWidth < 32;
  const rule = '─'.repeat(Math.max(1, popupWidth - 4));
  const kindIcon: Record<MentionCandidate['kind'], string> = {
    file: '▤', directory: '▸', skill: '◈',
  };
  const kindColor: Record<MentionCandidate['kind'], keyof typeof theme> = {
    file: 'muted', directory: 'info', skill: 'accent',
  };

  // Render one visual row: text spans keep their path colour, and the caret is
  // a separate inverse cell to the RIGHT of the text, never painted onto a
  // character. Only when a row is completely full does it fall back to the
  // last cell, so the composer never grows past its width budget.
  const renderFieldRow = (text: string, rel: number | null): React.ReactNode => {
    const spans = splitPathTokens(text || ' ');
    const total = spans.reduce((sum, span) => sum + Array.from(span.text).length, 0);
    const caretAtEnd = rel !== null && rel >= total;
    let consumed = 0;
    const nodes: React.ReactNode[] = spans.map((span, index) => {
      const points = Array.from(span.text);
      const spanStart = consumed;
      consumed += points.length;
      const color = span.path ? theme.accent : theme.text;
      if (rel === null || rel < spanStart || rel >= spanStart + points.length) {
        return <Text key={index} color={color}>{span.text}</Text>;
      }
      const local = rel - spanStart;
      return (
        <Text key={index} color={color}>
          {points.slice(0, local).join('')}
          <Text inverse>{points[local] ?? ' '}</Text>
          {points.slice(local + 1).join('')}
        </Text>
      );
    });
    if (caretAtEnd) {
      const used = Array.from(text).reduce((sum, ch) => sum + charWidth(ch), 0);
      // Append only when the row has a spare column; a completely full row
      // stays within budget and simply shows no separate caret cell.
      if (used < displayWidth) {
        nodes.push(<Text key="caret" inverse>{'▏'}</Text>);
      }
    }
    return nodes;
  };

  const fieldNode = !value ? (
    <Text color={theme.placeholder} wrap="truncate-end">
      {placeholder}
      <Text inverse>{'▏'}</Text>
    </Text>
  ) : (
    <Text color={theme.text} wrap="truncate-end">
      {windowLines.map((line, index) => {
        const text = displayPoints.slice(line.start, line.end).join('');
        const newline = index > 0 ? '\n' : null;
        const rel = firstRow + index === cursorLine
          ? Math.max(0, Math.min(offset - line.start, Array.from(text).length))
          : null;
        return (
          <React.Fragment key={index}>
            {newline}
            {renderFieldRow(text, rel)}
          </React.Fragment>
        );
      })}
    </Text>
  );

  const popupNode = popupVisible && suggestion ? (
    <Box
      flexDirection="column"
      width={popupWidth}
      flexShrink={0}
      borderStyle="round"
      borderColor={theme.border}
      backgroundColor={theme.surface}
      paddingX={1}
      marginBottom={1}
    >
      <Box flexDirection="row" justifyContent="space-between" overflow="hidden">
        <Text color={theme.accent} bold wrap="truncate-end">{'◈ Reference'}</Text>
        <Text color={theme.dim} wrap="truncate-end">
          {shortPopupHints
            ? `${Math.min(selected + 1, suggestion.candidates.length)}/${suggestion.candidates.length} · ↑↓ · ↵ · esc`
            : `${Math.min(selected + 1, suggestion.candidates.length)}/${suggestion.candidates.length} · ↑↓ move · end skills · enter · esc`}
        </Text>
      </Box>
      <Text color={theme.border} wrap="truncate-end">{rule}</Text>
      {hiddenAbove > 0 ? <Text color={theme.dim}>{`  ↑ ${hiddenAbove} more`}</Text> : null}
      {visibleCandidates.map((candidate, index) => {
        const active = popupStart + index === selected;
        const group = candidateGroup(candidate);
        return (
          <React.Fragment key={candidate.id}>
            {startsGroup(index) ? (
              <Box flexDirection="row" justifyContent="space-between" overflow="hidden">
                <Text color={theme.dim} bold wrap="truncate-end">
                  {group === 'skill' ? 'Skills' : 'Files'}
                </Text>
                <Text color={theme.dim} wrap="truncate-end">
                  {` ${group === 'skill' ? skillCount : fileCount}`}
                </Text>
              </Box>
            ) : null}
            <Box flexDirection="row" justifyContent="space-between" overflow="hidden">
              {/* Title is primary and never shrinks away; the description is
                  the part that gives way when the terminal is narrow. */}
              <Box flexShrink={0} flexDirection="row">
                <Text color={active ? theme.accent : theme.dim}>{active ? '› ' : '  '}</Text>
                <Text color={theme[kindColor[candidate.kind]]}>{`${kindIcon[candidate.kind]} `}</Text>
                <Text color={active ? theme.accent : theme.text} bold={active || candidate.kind === 'skill'}>
                  {candidate.label}
                </Text>
              </Box>
              {candidate.detail ? (
                <Box flexShrink={1} minWidth={0} marginLeft={2} overflow="hidden">
                  <Text color={theme.dim} wrap="truncate-end">
                    {candidate.source ? `${candidate.source} · ${candidate.detail}` : candidate.detail}
                  </Text>
                </Box>
              ) : null}
            </Box>
          </React.Fragment>
        );
      })}
      {hiddenBelow > 0 ? <Text color={theme.dim}>{`  ↓ ${hiddenBelow} more`}</Text> : null}
      {suggestion.error ? (
        <Text color={theme.error} wrap="truncate-end">{`⚠ ${suggestion.error}`}</Text>
      ) : null}
    </Box>
  ) : null;

  // A fragment (not a Box) keeps the field's full-width layout: a wrapping Box
  // would measure the Text at its content width and truncate multi-row drafts.
  return (
    <>
      {popupNode}
      {fieldNode}
    </>
  );
};
