import React from 'react';
import { Box, Text, useInput } from 'ink';
import { useTheme } from '../theme.js';
import { logger } from '../utils/logger.js';

/** Functional fallback so the error card can read the active palette. */
const Fallback: React.FC<{ message: string; onRetry: () => void }> = ({ message, onRetry }) => {
  const theme = useTheme();
  useInput((input) => {
    if (input.toLowerCase() === 'r') onRetry();
  });
  // The boundary sits outside ThemeProvider, so `theme` is the default dark
  // palette: painting the card bg keeps it readable on light terminals.
  return (
    <Box flexDirection="column" paddingX={2} paddingY={1} backgroundColor={theme.bg}>
      <Text color={theme.error} bold>
        Bitacode hit an unexpected UI error.
      </Text>
      {/* Keep the raw error to one clipped row: stacks and multi-line messages
          used to push the fallback card past the terminal. */}
      <Text color={theme.muted} wrap="truncate-end">
        {String(message ?? '').replace(/\s+/g, ' ').trim()}
      </Text>
      <Text color={theme.dim}>
        Press r to retry. Completed turns are already saved; ctrl+c quits.
      </Text>
    </Box>
  );
};

interface Props {
  children: React.ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Last line of defence for render errors. Without it React unmounts the whole
 * TUI (which looks like the CLI quitting after a request); here the terminal
 * stays open and ctrl+c still exits.
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    logger.error('UI render error', {
      error: error.message,
      stack: error.stack,
      componentStack: info.componentStack,
    });
  }

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children;
    return <Fallback message={this.state.error.message} onRetry={() => this.setState({ error: null })} />;
  }
}
