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
import { getCurrentSession, register } from "@/features/auth/auth.service";
import { useAuthSession } from "@/hooks/use-auth-session";
import { useTheme } from "@/hooks/use-theme";
import { registerSchema, type RegisterFormData } from "@/schemas/auth.schema";

const customerBackRoutes = ["/home", "/menu", "/cart", "/orders", "/profile"] as const;

export default function RegisterScreen() {
  const theme = useTheme();
  const { returnTo, backTo } = useLocalSearchParams<{ returnTo?: string; backTo?: string }>();
  const destination = returnTo === "/checkout" ? "/checkout" : "/home";
  const backPath = customerBackRoutes.includes(backTo as (typeof customerBackRoutes)[number])
    ? backTo
    : undefined;
  const { refreshSession } = useAuthSession();
  const [authError, setAuthError] = useState<string | null>(null);
  const { control, handleSubmit, formState: { errors, isSubmitting } } = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      firstName: "",
      surname: "",
      contactNumber: "",
      deliveryAddress: "",
      email: "",
      password: "",
      confirmPassword: "",
    },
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

  const onSubmit = handleSubmit(async ({ firstName, surname, email, password, contactNumber, deliveryAddress }) => {
    setAuthError(null);
    try {
      await register({ firstName, surname, email, password, contactNumber, deliveryAddress });
      if (!(await getCurrentSession())) {
        setAuthError("We couldn't confirm your session. Please try again.");
        return;
      }
      await refreshSession();
      router.replace(destination as Href);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Registration could not be completed.");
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
          <Text style={[Typography.title, { color: theme.text }]}>Create an account</Text>
          <Text style={[Typography.body, { color: theme.textSecondary }]}>
            Register to order from Restaurant App.
          </Text>

          <View style={styles.fields}>
            <Controller
              control={control}
              name="firstName"
              render={({ field: { onChange, value } }) => (
                <AppTextInput label="First name" value={value} onChangeText={onChange}
                  autoCapitalize="words" editable={!isSubmitting} error={errors.firstName?.message} />
              )}
            />
            <Controller
              control={control}
              name="surname"
              render={({ field: { onChange, value } }) => (
                <AppTextInput label="Surname" value={value} onChangeText={onChange}
                  autoCapitalize="words" editable={!isSubmitting} error={errors.surname?.message} />
              )}
            />
            <Controller
              control={control}
              name="email"
              render={({ field: { onChange, value } }) => (
                <AppTextInput label="Email" value={value} onChangeText={onChange}
                  placeholder="you@example.com" keyboardType="email-address"
                  autoCapitalize="none" editable={!isSubmitting} error={errors.email?.message} />
              )}
            />
            <Controller
              control={control}
              name="contactNumber"
              render={({ field: { onChange, value } }) => (
                <AppTextInput label="Contact number" value={value} onChangeText={onChange}
                  keyboardType="phone-pad" editable={!isSubmitting} error={errors.contactNumber?.message} />
              )}
            />
            <Controller
              control={control}
              name="deliveryAddress"
              render={({ field: { onChange, value } }) => (
                <AppTextInput label="Delivery address" value={value} onChangeText={onChange}
                  editable={!isSubmitting} error={errors.deliveryAddress?.message} />
              )}
            />
            <Controller
              control={control}
              name="password"
              render={({ field: { onChange, value } }) => (
                <AppTextInput label="Password" value={value} onChangeText={onChange}
                  secureTextEntry autoCapitalize="none" editable={!isSubmitting}
                  error={errors.password?.message} />
              )}
            />
            <Controller
              control={control}
              name="confirmPassword"
              render={({ field: { onChange, value } }) => (
                <AppTextInput label="Confirm password" value={value} onChangeText={onChange}
                  secureTextEntry autoCapitalize="none" editable={!isSubmitting}
                  error={errors.confirmPassword?.message} />
              )}
            />
          </View>

          {authError ? (
            <Text accessibilityRole="alert" style={[Typography.small, { color: theme.error }]}>
              {authError}
            </Text>
          ) : null}

          <AppButton title="Create account" onPress={onSubmit} loading={isSubmitting} />
          <View style={styles.footer}>
            <Text style={[Typography.small, { color: theme.textSecondary }]}>Already have an account?</Text>
            <Link href={destination === "/checkout"
              ? { pathname: "./login", params: { returnTo: destination, ...(backPath ? { backTo: backPath } : {}) } }
              : "./login"} asChild>
              <Pressable accessibilityRole="link" disabled={isSubmitting}>
                <Text style={[Typography.label, { color: theme.primary }]}>Log in</Text>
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
    maxWidth: 480,
    alignSelf: "center",
    gap: Spacing.four,
    padding: Spacing.four,
    borderWidth: 1,
    borderRadius: Radius.large,
  },
  fields: { gap: Spacing.three },
  footer: { alignItems: "center", gap: Spacing.two },
});
