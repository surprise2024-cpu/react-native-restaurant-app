import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { Provider } from "react-redux";
import { useLayoutEffect } from "react";

import { Colors } from "@/constants/theme";
import { setCartOwner } from "@/features/cart/cart.slice";
import { useAuthSession } from "@/hooks/use-auth-session";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { store } from "@/store/store";

export default function RootLayout() {
  const session = useAuthSession();
  const owner = session.isAuthenticated ? session.user?.id ?? null : null;
  useLayoutEffect(() => {
    if (!session.isLoading && !session.error) store.dispatch(setCartOwner(owner));
  }, [owner, session.isLoading, session.error]);

  const isDark = useColorScheme() === "dark";
  const baseTheme = isDark ? DarkTheme : DefaultTheme;
  const colors = isDark ? Colors.dark : Colors.light;
  const navigationTheme = {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      primary: colors.primary,
      background: colors.background,
      card: colors.surface,
      text: colors.text,
      border: colors.border,
      notification: colors.primary,
    },
  };

  return (
    <Provider store={store}>
      <ThemeProvider value={navigationTheme}>
        <Stack screenOptions={{ headerShown: false }} />
      </ThemeProvider>
    </Provider>
  );
}
