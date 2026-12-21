import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import React from 'react';
import { Box, Text, useInput } from 'ink';
import { useTheme } from '../theme.js';
import { logger } from '../utils/logger.js';
/** Functional fallback so the error card can read the active palette. */
const Fallback = ({ message, onRetry }) => {
    const theme = useTheme();
    useInput((input) => {
        if (input.toLowerCase() === 'r')
            onRetry();
    });
    // The boundary sits outside ThemeProvider, so `theme` is the default dark
    // palette: painting the card bg keeps it readable on light terminals.
    return (_jsxs(Box, { flexDirection: "column", paddingX: 2, paddingY: 1, backgroundColor: theme.bg, children: [_jsx(Text, { color: theme.error, bold: true, children: "Bitacode hit an unexpected UI error." }), _jsx(Text, { color: theme.muted, wrap: "truncate-end", children: String(message ?? '').replace(/\s+/g, ' ').trim() }), _jsx(Text, { color: theme.dim, children: "Press r to retry. Completed turns are already saved; ctrl+c quits." })] }));
};
/**
 * Last line of defence for render errors. Without it React unmounts the whole
 * TUI (which looks like the CLI quitting after a request); here the terminal
 * stays open and ctrl+c still exits.
 */
export class ErrorBoundary extends React.Component {
    state = { error: null };
    static getDerivedStateFromError(error) {
        return { error };
    }
    componentDidCatch(error, info) {
        logger.error('UI render error', {
            error: error.message,
            stack: error.stack,
            componentStack: info.componentStack,
        });
    }
    render() {
        if (!this.state.error)
            return this.props.children;
        return _jsx(Fallback, { message: this.state.error.message, onRetry: () => this.setState({ error: null }) });
    }
}
