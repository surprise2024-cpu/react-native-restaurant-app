import '@/global.css';

import { Platform } from 'react-native';

const light = {
  background: '#FFF8F0',
  surface: '#FFFFFF',
  beige: '#F3E4D4',
  primary: '#B8492D',
  onPrimary: '#FFFFFF',
  text: '#352219',
  textSecondary: '#765F52',
  border: '#E8D6C5',
  error: '#B42318',
} as const;

const dark = {
  background: '#1C1410',
  surface: '#2A1E18',
  beige: '#3D2D24',
  primary: '#F28B68',
  onPrimary: '#1C1410',
  text: '#FFF3E8',
  textSecondary: '#CBB5A5',
  border: '#503A2E',
  error: '#FF8A80',
} as const;

// Keep the existing background names available to Expo screens and tabs.
export const Colors = {
  light: { ...light, backgroundElement: light.surface, backgroundSelected: light.beige },
  dark: { ...dark, backgroundElement: dark.surface, backgroundSelected: dark.beige },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Typography = {
  title: { fontSize: 32, lineHeight: 40, fontWeight: '700' },
  subtitle: { fontSize: 24, lineHeight: 32, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  label: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
  caption: { fontSize: 12, lineHeight: 18, fontWeight: '400' },
} as const;

export const Radius = {
  small: 8,
  medium: 14,
  large: 24,
  pill: 999,
} as const;

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  compact: 12,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
