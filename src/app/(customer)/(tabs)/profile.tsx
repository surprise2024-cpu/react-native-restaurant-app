import { zodResolver } from "@hookform/resolvers/zod";
import { router } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { ScrollView, StyleSheet, View } from "react-native";

import { AppButton } from "@/components/common/app-button";
import { AppTextInput } from "@/components/common/app-text-input";
import { ThemedText } from "@/components/themed-text";
import { Radius, Spacing } from "@/constants/theme";
import { getCurrentSession, logout } from "@/features/auth/auth.service";
import { EmailChangeForm } from "@/features/auth/email-change-form";
import { loadProfile, saveProfile, type CustomerProfile, type ProfileInput } from "@/features/auth/profile.service";
import { useAuthSession } from "@/hooks/use-auth-session";
import { useTheme } from "@/hooks/use-theme";
import { registrationDetailsSchema } from "@/schemas/auth.schema";

const fields = [
  { name: "firstName", label: "First name" },
  { name: "surname", label: "Surname" },
  { name: "contactNumber", label: "Contact number", keyboardType: "phone-pad" },
  { name: "deliveryAddress", label: "Delivery address" },
] as const;

function formValues(profile: CustomerProfile): ProfileInput {
  return {
    firstName: profile.firstName ?? "",
    surname: profile.surname ?? "",
    contactNumber: profile.contactNumber ?? "",
    deliveryAddress: profile.deliveryAddress ?? "",
  };
}

function ProfileForm({ userId, sessionBlocked, refreshSession }: {
  userId: string;
  sessionBlocked: boolean;
  refreshSession: () => Promise<void>;
}) {
  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [operation, setOperation] = useState<"save" | "verify" | "logout" | null>(null);
  const operationInProgress = useRef(false);
  const mounted = useRef(false);
  const loggingOut = operation === "logout";

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // The profile service hides HTTP status codes. Check the session separately on failure.
  const recoverSession = useCallback(async () => {
    try {
      const current = await getCurrentSession();
      if (current?.user.id === userId) return false;
      if (mounted.current) setNeedsSignIn(true);
      return true;
    } catch {
      return false;
    }
  }, [userId]);

  const recoveryRefreshStarted = useRef(false);
  useEffect(() => {
    if (!needsSignIn || recoveryRefreshStarted.current) return;
    recoveryRefreshStarted.current = true;
    void refreshSession();
  }, [needsSignIn, refreshSession]);

  const refreshEmail = useCallback(async () => {
    if (!mounted.current || sessionBlocked || operationInProgress.current || needsSignIn) {
      throw new Error("Profile refresh is temporarily unavailable.");
    }
    operationInProgress.current = true;
    setOperation("verify");
    try {
      const latest = await loadProfile();
      if (mounted.current) setProfile((current) => current && { ...current, email: latest.email });
    } catch (failure) {
      if (mounted.current) await recoverSession();
      throw failure;
    } finally {
      operationInProgress.current = false;
      if (mounted.current) setOperation(null);
    }
  }, [needsSignIn, recoverSession, sessionBlocked]);
  const { control, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<ProfileInput>({
    resolver: zodResolver(registrationDetailsSchema),
  });

  useEffect(() => {
    let active = true;
    if (sessionBlocked || needsSignIn || profile) return;
    loadProfile().then((data) => {
      if (!active) return;
      setProfile(data);
      reset(formValues(data));
      setError("");
    }).catch(async () => {
      if (!active) return;
      const expired = await recoverSession();
      if (active && !expired) setError("We could not load your profile. Please try again.");
    });
    return () => { active = false; };
  }, [loadAttempt, needsSignIn, profile, recoverSession, reset, sessionBlocked]);

  const save = () => handleSubmit(async (input) => {
    if (!mounted.current || sessionBlocked || operationInProgress.current || needsSignIn) return;
    operationInProgress.current = true;
    setOperation("save");
    setNotice("");
    setError("");
    try {
      const data = await saveProfile(input);
      if (!mounted.current) return;
      setProfile(data);
      reset(formValues(data));
      setNotice("Profile saved.");
    } catch {
      if (!mounted.current) return;
      const expired = await recoverSession();
      if (mounted.current && !expired) setError("We could not save your profile. Please try again.");
    } finally {
      operationInProgress.current = false;
      if (mounted.current) setOperation(null);
    }
  })();

  async function signOut() {
    if (!mounted.current || operationInProgress.current || (!profile && !error)) return;
    operationInProgress.current = true;
    setError("");
    setNotice("");
    setOperation("logout");
    try {
      await logout();
    } catch {
      if (mounted.current) setError("Logout could not be completed. Please try again.");
    } finally {
      operationInProgress.current = false;
      if (mounted.current) setOperation(null);
    }
  }

  if (needsSignIn) return (
    <>
      <ThemedText accessibilityRole="alert">Your session ended. Sign in again to access your profile.</ThemedText>
      <AppButton title="Sign in" disabled={sessionBlocked} onPress={() => router.push("/login")} />
    </>
  );

  return (
    <>
      {profile ? (
        <>
          <ThemedText type="small" themeColor="textSecondary">Email</ThemedText>
          <ThemedText>{profile.email}</ThemedText>
          {fields.map((field) => (
            <Controller
              key={field.name}
              control={control}
              name={field.name}
              render={({ field: { value, onChange } }) => (
                <AppTextInput
                  label={field.label}
                  value={value}
                  onChangeText={(text) => { setNotice(""); onChange(text); }}
                  keyboardType={"keyboardType" in field ? field.keyboardType : "default"}
                  editable={!isSubmitting && !loggingOut && !sessionBlocked}
                  error={errors[field.name]?.message}
                />
              )}
            />
          ))}
          <AppButton title="Save profile" onPress={save} loading={isSubmitting}
            disabled={operation !== null || sessionBlocked} />
          <View pointerEvents={loggingOut || sessionBlocked ? "none" : "auto"}>
            <EmailChangeForm email={profile.email} refresh={refreshEmail} />
          </View>
        </>
      ) : error ? (
        <AppButton title="Try again" disabled={loggingOut || sessionBlocked} onPress={() => {
          setError("");
          setLoadAttempt((attempt) => attempt + 1);
        }} />
      ) : <ThemedText>Loading profile…</ThemedText>}
      {notice ? <ThemedText accessibilityLiveRegion="polite">{notice}</ThemedText> : null}
      {error ? <ThemedText accessibilityRole="alert" themeColor="error">{error}</ThemedText> : null}
      <AppButton title="Log out" onPress={signOut} loading={loggingOut}
        disabled={isSubmitting || operation !== null || (!profile && !error)} />
    </>
  );
}

export default function ProfileScreen() {
  const theme = useTheme();
  const { user, isAuthenticated, isLoading, isRefetching, error, refreshSession } = useAuthSession();
  const checking = isLoading || isRefetching;

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
    >
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <ThemedText type="title">Your profile</ThemedText>
        {checking ? <ThemedText accessibilityLiveRegion="polite">Checking your session…</ThemedText> : error ? (
          <>
            <ThemedText accessibilityRole="alert">{error}</ThemedText>
            <AppButton title="Try again" onPress={() => void refreshSession()} />
            {!user ? <AppButton title="Sign in" variant="secondary" onPress={() => router.push("/login")} /> : null}
          </>
        ) : null}
        {isAuthenticated && user ? (
          <ProfileForm key={user.id} userId={user.id} refreshSession={refreshSession}
            sessionBlocked={checking || Boolean(error)} />
        ) : !checking && !error ? (
          <>
            <ThemedText>Sign in to view or update your profile.</ThemedText>
            <AppButton title="Sign In" onPress={() => router.push("/login")} />
            <AppButton title="Create Account" onPress={() => router.push("/register")} />
          </>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, padding: Spacing.three },
  card: {
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
    gap: Spacing.four,
    padding: Spacing.four,
    borderWidth: 1,
    borderRadius: Radius.large,
  },
});
