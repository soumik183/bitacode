import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import React, { useCallback, useRef } from 'react';
import { Box, Text, useInput } from 'ink';
import { Select } from '@inkjs/ui';
import { LeftBar } from './LeftBar.js';
import { useTheme } from '../theme.js';
const OPTIONS = [
    { label: 'Approve once', value: 'approve_once' },
    { label: 'Approve session', value: 'approve_session' },
    { label: 'Reject', value: 'reject' },
];
/** Cut a label to a display-column budget (approval options must stay one row). */
function fit(text, max) {
    const limit = Math.max(1, Math.floor(Number.isFinite(max) ? max : 80));
    const single = text.replace(/\s+/g, ' ').trim();
    if (single.length <= limit)
        return single;
    if (limit === 1)
        return '…';
    return `${single.slice(0, limit - 1)}…`;
}
/**
 * Interactive approval prompt. Select owns arrows/enter; this component owns
 * the 1/2/3 and Esc shortcuts. App ignores every key while approval is pending.
 */
export const ApprovalPrompt = ({ request, columns = 80, compact = false, rows = 24, embedded = false, onRespond, }) => {
    const theme = useTheme();
    // A digit and Enter can arrive in one burst; settle at most once per prompt.
    const settledRef = useRef(false);
    const respond = useCallback((response) => {
        if (settledRef.current)
            return;
        settledRef.current = true;
        onRespond(response);
    }, [onRespond]);
    const cols = Number.isFinite(columns) ? Math.max(1, Math.floor(columns)) : 80;
    const height = Number.isFinite(rows) ? Math.max(1, Math.floor(rows)) : 24;
    const showNumbers = cols >= 28;
    // LeftBar gutter (2) + Select pointer/padding (2) + the "1. " number prefix.
    const labelWidth = Math.max(1, cols - 4 - (showNumbers ? 3 : 0));
    // On a very short terminal the three-option list cannot fit; fold it into a
    // single numbered row so the command/path being approved stays visible.
    const tinyOptions = height <= 4;
    const optionRows = tinyOptions ? 1 : OPTIONS.length;
    const showHint = !embedded && height >= 5;
    // Header + options + hint are fixed; the detail area always gets at least
    // one row, otherwise short terminals hid the only line that matters.
    const detailRows = Math.max(1, Math.min(compact ? 1 : 2, height - 1 - optionRows - (showHint ? 1 : 0)));
    const detailWidth = Math.max(1, cols - 2);
    const description = request.description.replace(/\s+/g, ' ').trim();
    const details = String(request.detail ?? '')
        .split('\n')
        .map((line) => line.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
    // One row cannot hold both: the command/path being approved always wins —
    // it is the thing the user is actually consenting to.
    const detailLines = detailRows === 1
        ? [details[0] ?? description]
        : [description, ...details];
    const shownDetail = detailLines.slice(0, detailRows).map((line) => fit(line, detailWidth));
    if (detailRows > 0 && detailLines.length > detailRows) {
        shownDetail[detailRows - 1] = fit(`${shownDetail[detailRows - 1]}…`, detailWidth);
    }
    // Keep the hint on one row even on phone-width terminals.
    const hint = cols >= 32
        ? '↑↓/1-3 · enter · esc reject'
        : cols >= 24
            ? '↑↓ · enter · esc reject'
            : '↑↓ · enter · esc';
    useInput((input, key) => {
        if (/^[1-3]$/.test(input)) {
            respond(OPTIONS[Number(input) - 1].value);
            return;
        }
        if (key.escape)
            respond('reject');
    });
    return (_jsx(LeftBar, { color: theme.accent, children: _jsxs(Box, { flexDirection: "column", children: [!embedded && (_jsx(Text, { color: theme.text, bold: true, wrap: "truncate-end", children: showHint ? 'Approval Required' : `Approval Required · ${hint}` })), shownDetail.map((line, index) => (_jsx(Text, { color: index === 0 ? theme.muted : theme.dim, wrap: "truncate-end", children: line }, index))), tinyOptions ? (_jsx(Text, { color: theme.muted, wrap: "truncate-end", children: OPTIONS.map((option, index) => (_jsxs(React.Fragment, { children: [index > 0 ? _jsx(Text, { color: theme.dim, children: ' · ' }) : null, _jsx(Text, { color: theme.accent, children: `${index + 1}.` }), _jsx(Text, { children: ` ${fit(option.label, Math.max(1, Math.floor(cols / 3) - 2))}` })] }, option.value))) })) : (_jsx(Select, { options: OPTIONS.map((option, index) => ({
                        value: option.value,
                        label: `${showNumbers ? `${index + 1}. ` : ''}${fit(option.label, labelWidth)}`,
                    })), 
                    // Enter must land on the safe choice: Reject holds focus until the
                    // user explicitly moves up to an approve option.
                    defaultValue: "reject", onChange: (value) => respond(value) })), showHint && (_jsx(Text, { color: theme.dim, wrap: "truncate-end", children: hint }))] }) }));
};
