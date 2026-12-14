import { Platform, StyleSheet, Text, type TextProps } from 'react-native';

import { Fonts, type ThemeColor, Typography } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type ThemedTextProps = TextProps & {
  type?: 'default' | 'title' | 'small' | 'smallBold' | 'subtitle' | 'link' | 'linkPrimary' | 'code';
  themeColor?: ThemeColor;
};

export function ThemedText({ style, type = 'default', themeColor, ...rest }: ThemedTextProps) {
  const theme = useTheme();

  const color = themeColor ?? (type === 'linkPrimary' ? 'primary' : 'text');

  return <Text style={[{ color: theme[color] }, styles[type], style]} {...rest} />;
}

const styles = StyleSheet.create({
  small: Typography.small,
  smallBold: { ...Typography.small, fontWeight: '700' },
  default: Typography.body,
  title: Typography.title,
  subtitle: Typography.subtitle,
  link: Typography.small,
  linkPrimary: { ...Typography.small, textDecorationLine: 'underline' },
  code: {
    ...Typography.caption,
    fontFamily: Fonts.mono,
    fontWeight: Platform.select({ android: 700 }) ?? 500,
  },
});
