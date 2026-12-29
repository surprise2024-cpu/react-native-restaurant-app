import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, AppState } from "react-native";
import { z } from "zod";

import { AppButton } from "@/components/common/app-button";
import { AppTextInput } from "@/components/common/app-text-input";
import { ThemedText } from "@/components/themed-text";
import { useAuthSession } from "@/hooks/use-auth-session";
import { requestEmailChange } from "./auth.service";

const emailSchema = z.string().trim().email("Enter a valid email address.");

export function EmailChangeForm({ email, refresh }: { email: string; refresh: () => Promise<void> }) {
  const [input, setInput] = useState("");
  const [pendingEmail, setPendingEmail] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const requestInProgress = useRef(false);
  const syncedEmail = useRef("");
  const { refreshSession } = useAuthSession();
  const complete = pendingEmail !== "" && email.toLowerCase() === pendingEmail;

  const checkEmail = useCallback(async () => {
    if (!pendingEmail || complete || requestInProgress.current) return;
    requestInProgress.current = true;
    setError("");
    setChecking(true);
    try {
      await refresh();
    } catch {
      setError("Could not refresh your email. Please try again.");
    } finally {
      requestInProgress.current = false;
      setChecking(false);
    }
  }, [complete, pendingEmail, refresh]);

  useEffect(() => {
    if (!pendingEmail || complete) return;
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void checkEmail();
    });
    return () => listener.remove();
  }, [checkEmail, complete, pendingEmail]);

  useEffect(() => {
    if (!complete || syncedEmail.current === pendingEmail) return;
    syncedEmail.current = pendingEmail;
    void refreshSession().catch(() => setError("Could not refresh your session. Reopen your profile to try again."));
  }, [complete, pendingEmail, refreshSession]);

  useEffect(() => {
    if (fieldError) AccessibilityInfo.announceForAccessibility(fieldError);
  }, [fieldError]);

  async function submit() {
    if (requestInProgress.current) return;
    setError("");
    const parsed = emailSchema.safeParse(input);
    if (!parsed.success) return setFieldError(parsed.error.issues[0].message);
    const nextEmail = parsed.data.toLowerCase();
    if (nextEmail === email.toLowerCase()) return setFieldError("Enter a different email address.");
    setFieldError("");
    requestInProgress.current = true;
    setSending(true);
    try {
      await requestEmailChange(nextEmail);
      syncedEmail.current = "";
      setPendingEmail(nextEmail);
      setInput("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not request an email change.");
    } finally {
      requestInProgress.current = false;
      setSending(false);
    }
  }

  return (
    <>
      <AppTextInput label="New email" value={input} onChangeText={(text) => {
        setInput(text);
        setFieldError("");
      }} keyboardType="email-address" autoCapitalize="none" editable={!sending}
        error={fieldError} />
      <AppButton title="Request email change" onPress={submit} loading={sending} disabled={checking} />
      {complete ? <ThemedText accessibilityLiveRegion="polite">Email updated.</ThemedText> : pendingEmail ? (
        <>
          <ThemedText accessibilityLiveRegion="polite">
            Verification pending. If a verification link arrives in the new inbox, follow it to confirm the change.
            Your current email stays active until verified.
          </ThemedText>
          <AppButton title="Check verification" onPress={checkEmail} loading={checking} disabled={sending} />
        </>
      ) : null}
      {error ? <ThemedText accessibilityRole="alert" themeColor="error">{error}</ThemedText> : null}
    </>
  );
}
