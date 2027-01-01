import { useRouter } from "expo-router";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";

import { AppButton } from "@/components/common/app-button";
import { AppTextInput } from "@/components/common/app-text-input";
import { ThemedText } from "@/components/themed-text";
import { MaxContentWidth, Spacing } from "@/constants/theme";
import { loadRestaurant, restaurantSchema, saveRestaurant, type Restaurant } from "@/features/admin/restaurant.service";
import { useTheme } from "@/hooks/use-theme";

const emptyRestaurant: Restaurant = { name: "", address: "", contact_number: "" };
const fields = [
  { name: "name", label: "Restaurant name" },
  { name: "address", label: "Address" },
  { name: "contact_number", label: "Contact number", keyboardType: "phone-pad" },
] as const;

export default function AdminRestaurantScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { control, handleSubmit, reset } = useForm<Restaurant>({
    defaultValues: emptyRestaurant,
    resolver: zodResolver(restaurantSchema),
  });
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const saveRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const request = new AbortController();
    async function load() {
      try {
        const restaurant = await loadRestaurant(request.signal);
        if (!request.signal.aborted) reset(restaurant ?? emptyRestaurant);
      } catch (error) {
        if (!request.signal.aborted) {
          setLoadError(error instanceof Error ? error.message : "Could not load restaurant information.");
        }
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => request.abort();
  }, [attempt, reset]);

  useEffect(() => () => saveRequest.current?.abort(), []);

  async function save(input: Restaurant) {
    if (saveRequest.current) return;
    const request = new AbortController();
    saveRequest.current = request;
    setSaving(true);
    setMessage("");
    setSaveError("");

    try {
      const saved = await saveRestaurant(input, request.signal);
      if (request.signal.aborted) return;
      reset(saved);
      setMessage("Restaurant information saved.");

      try {
        const reloaded = await loadRestaurant(request.signal);
        if (request.signal.aborted) return;
        if (!reloaded) throw new Error();
        reset(reloaded);
      } catch {
        if (!request.signal.aborted) {
          setSaveError("Could not reload the record. The form shows the values returned by Save.");
        }
      }
    } catch (error) {
      if (!request.signal.aborted) {
        setSaveError(error instanceof Error ? error.message : "Could not confirm the save.");
      }
    } finally {
      saveRequest.current = null;
      if (!request.signal.aborted) setSaving(false);
    }
  }

  function retry() {
    setLoading(true);
    setLoadError("");
    setAttempt((previous) => previous + 1);
  }

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <AppButton title="Back to dashboard" variant="secondary" onPress={() => router.navigate("/admin")} />
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.primary} />
          <ThemedText accessibilityLiveRegion="polite">Loading restaurant information…</ThemedText>
        </View>
      ) : loadError ? (
        <>
          <ThemedText themeColor="error" accessibilityRole="alert">{loadError}</ThemedText>
          <AppButton title="Retry" onPress={retry} />
        </>
      ) : (
        <>
          {fields.map((field) => (
            <Controller
              key={field.name}
              control={control}
              name={field.name}
              render={({ field: { value, onChange }, fieldState: { error } }) => (
                <AppTextInput
                  label={field.label}
                  value={value}
                  onChangeText={onChange}
                  error={error?.message}
                  editable={!saving}
                  keyboardType={"keyboardType" in field ? field.keyboardType : undefined}
                />
              )}
            />
          ))}
          <AppButton title="Save restaurant information" loading={saving} onPress={() => void handleSubmit(save)()} />
          {saving && <ThemedText accessibilityLiveRegion="polite">Saving restaurant information…</ThemedText>}
          {message && <ThemedText accessibilityLiveRegion="polite">{message}</ThemedText>}
          {saveError && <ThemedText themeColor="error" accessibilityRole="alert">{saveError}</ThemedText>}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    width: "100%",
    maxWidth: MaxContentWidth,
    alignSelf: "center",
    padding: Spacing.three,
    gap: Spacing.three,
  },
  loading: { alignItems: "center", gap: Spacing.two },
});
