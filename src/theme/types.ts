/** Built-in palette names. Order drives the settings cycle. */
export const THEME_NAMES = [
  'black',
  'midnight',
  'dark',
  'light',
  'sand',
  'moss',
  'high-contrast',
] as const;

export type BuiltinThemeName = (typeof THEME_NAMES)[number];

/**
 * A selectable theme: a built-in, or 'custom' when a user theme file was
 * discovered and registered via registerCustomTheme(). 'custom' is only
 * listed in pickers once registered (see selectableThemeNames()).
 */
export type ThemeName = BuiltinThemeName | 'custom';

/**
 * Every palette exposes the same 15 semantic colour keys. Values are hex
 * strings (`#rrggbb`) so they can be handed straight to Ink or converted to
 * ANSI with `utils/session-exit-format.ts`.
 */
export type Theme = {
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  borderFocus: string;
  text: string;
  userText: string;
  userBorder: string;
  placeholder: string;
  muted: string;
  dim: string;
  error: string;
  accent: string;
  success: string;
  info: string;
};
