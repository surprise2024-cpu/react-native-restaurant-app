import { zodResolver } from "@hookform/resolvers/zod";
import { Link, router, type Href, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import {
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { AppButton } from "@/components/common/app-button";
import { AppTextInput } from "@/components/common/app-text-input";
import { Radius, Spacing, Typography } from "@/constants/theme";
import { getCurrentSession, login } from "@/features/auth/auth.service";
import { useAuthSession } from "@/hooks/use-auth-session";
import { useTheme } from "@/hooks/use-theme";
import { loginSchema, type LoginFormData } from "@/schemas/auth.schema";

const customerBackRoutes = ["/home", "/menu", "/cart", "/orders", "/profile"] as const;

export default function LoginScreen() {
  const theme = useTheme();
  const { returnTo, backTo } = useLocalSearchParams<{ returnTo?: string; backTo?: string }>();
  const destination = returnTo === "/checkout" ? "/checkout" : "/home";
  const backPath = customerBackRoutes.includes(backTo as (typeof customerBackRoutes)[number])
    ? backTo
    : undefined;
  const { refreshSession } = useAuthSession();
  const [authError, setAuthError] = useState<string | null>(null);
  const { control, handleSubmit, formState: { errors, isSubmitting } } = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  const handleBack = useCallback(() => {
    if (backPath) router.replace(backPath as Href);
    else if (router.canGoBack()) router.back();
    else router.replace("/home");
  }, [backPath]);

  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (isSubmitting) return true;
      if (backPath) {
        handleBack();
        return true;
      }
      if (router.canGoBack()) return false;
      router.replace("/home");
      return true;
    });
    return () => subscription.remove();
  }, [backPath, handleBack, isSubmitting]));

  const onSubmit = handleSubmit(async (values) => {
    setAuthError(null);
    try {
      await login(values);
      if (!(await getCurrentSession())) {
        setAuthError("We couldn't confirm your session. Please try again.");
        return;
      }
      await refreshSession();
      router.replace(destination as Href);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Login could not be completed.");
    }
  });

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Pressable accessibilityRole="button" disabled={isSubmitting} onPress={handleBack}>
            <Text style={[Typography.label, { color: theme.primary }]}>‹ Back to browsing</Text>
          </Pressable>
          <Text style={[Typography.title, { color: theme.text }]}>Welcome back</Text>
          <Text style={[Typography.body, { color: theme.textSecondary }]}>
            Log in to continue to Restaurant App.
          </Text>

          <View style={styles.fields}>
            <Controller
              control={control}
              name="email"
              render={({ field: { onChange, value } }) => (
                <AppTextInput
                  label="Email"
                  value={value}
                  onChangeText={onChange}
                  placeholder="you@example.com"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  editable={!isSubmitting}
                  error={errors.email?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="password"
              render={({ field: { onChange, value } }) => (
                <AppTextInput
                  label="Password"
                  value={value}
                  onChangeText={onChange}
                  secureTextEntry
                  autoCapitalize="none"
                  editable={!isSubmitting}
                  error={errors.password?.message}
                />
              )}
            />
          </View>

          {authError ? (
            <Text accessibilityRole="alert" style={[Typography.small, { color: theme.error }]}>
              {authError}
            </Text>
          ) : null}

          <AppButton title="Log in" onPress={onSubmit} loading={isSubmitting} />
          <View style={styles.footer}>
            <Text style={[Typography.small, { color: theme.textSecondary }]}>New to Restaurant App?</Text>
            <Link href={destination === "/checkout"
              ? { pathname: "./register", params: { returnTo: destination, ...(backPath ? { backTo: backPath } : {}) } }
              : "./register"} asChild>
              <Pressable accessibilityRole="link" disabled={isSubmitting}>
                <Text style={[Typography.label, { color: theme.primary }]}>Create an account</Text>
              </Pressable>
            </Link>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    padding: Spacing.three,
  },
  card: {
    width: "100%",
    maxWidth: 440,
    alignSelf: "center",
    gap: Spacing.four,
    padding: Spacing.four,
    borderWidth: 1,
    borderRadius: Radius.large,
  },
  fields: { gap: Spacing.three },
  footer: {
    alignItems: "center",
    gap: Spacing.two,
  },
});
