import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";
import { z } from "zod";

import { AppButton } from "@/components/common/app-button";
import { AppTextInput } from "@/components/common/app-text-input";
import { ThemedText } from "@/components/themed-text";
import { MaxContentWidth, Radius, Spacing } from "@/constants/theme";
import {
  createFood, createFoodSchema, loadAdminMenu, updateFood, updateFoodSchema,
  type AdminFoodItem, type AdminMenu,
} from "@/features/admin/menu.service";
import { formatRand } from "@/features/menu/menu-model";
import { useTheme } from "@/hooks/use-theme";

const emptyFields = {
  category_id: 0, slug: "", name: "", description: "", image_url: "", price: "", is_available: true,
};
const textFields = [
  { key: "name", label: "Name" },
  { key: "description", label: "Description" },
  { key: "image_url", label: "Image URL (optional)" },
  { key: "price", label: "Price (R)", keyboardType: "decimal-pad" },
] as const;
const validationMessages: Record<string, string> = {
  category_id: "Choose a category.",
  slug: "Use lowercase letters and numbers, with single hyphens between words.",
  name: "Enter a name of 1–100 characters.",
  description: "Enter a description of 1–1,000 characters.",
  image_url: "Enter an HTTP or HTTPS image URL, or leave it blank.",
  price_cents: "Enter a price from R0 to R21,474,836.47 with up to two decimal places.",
};

function validationMessage(error: z.ZodError) {
  return validationMessages[String(error.issues[0]?.path[0])] ?? "Check the food item details.";
}

function randToCents(price: string) {
  const value = price.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return NaN;
  const [rand, cents = ""] = value.split(".");
  return Number(rand + cents.padEnd(2, "0"));
}

export default function AdminMenuScreen() {
  const theme = useTheme();
  const router = useRouter();
  const [menu, setMenu] = useState<AdminMenu | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState<{ item: AdminFoodItem | null; fields: typeof emptyFields } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const saveRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const request = new AbortController();
    async function load() {
      try {
        const data = await loadAdminMenu(request.signal);
        if (!request.signal.aborted) setMenu(data);
      } catch (error) {
        if (!request.signal.aborted) {
          setLoadError(error instanceof Error ? error.message : "Could not load food items.");
        }
      }
    }
    void load();
    return () => request.abort();
  }, [attempt]);

  useEffect(() => () => saveRequest.current?.abort(), []);

  function openForm(item: AdminFoodItem | null) {
    setNotice("");
    setSaveError("");
    setForm({ item, fields: item ? {
      category_id: item.category_id,
      slug: item.slug,
      name: item.name,
      description: item.description,
      image_url: item.image_url ?? "",
      price: (item.price_cents / 100).toFixed(2),
      is_available: item.is_available,
    } : emptyFields });
  }

  function changeFields(changes: Partial<typeof emptyFields>) {
    setSaveError("");
    setForm((current) => current && { ...current, fields: { ...current.fields, ...changes } });
  }

  function reload() {
    setMenu(null);
    setLoadError("");
    setAttempt((previous) => previous + 1);
  }

  async function save() {
    if (!form || !menu || saveRequest.current) return;
    const { item, fields } = form;
    const values = {
      category_id: fields.category_id,
      name: fields.name.trim(),
      description: fields.description.trim(),
      image_url: fields.image_url.trim() || null,
      price_cents: randToCents(fields.price),
      is_available: fields.is_available,
    };
    const changes = Object.fromEntries(
      Object.entries(values).filter(([key, value]) => !item || item[key as keyof typeof values] !== value),
    );
    if (item && Object.keys(changes).length === 0) {
      setSaveError("Change a field before saving.");
      return;
    }
    const operation = item
      ? { kind: "update" as const, id: item.id, result: updateFoodSchema.safeParse(changes) }
      : { kind: "create" as const, result: createFoodSchema.safeParse({ ...values, slug: fields.slug.trim() }) };
    if (!operation.result.success) {
      setSaveError(validationMessage(operation.result.error));
      return;
    }
    if ((!item || item.category_id !== values.category_id)
        && !menu.categories.some((category) => category.id === values.category_id)) {
      setSaveError("Choose an available category.");
      return;
    }

    const request = new AbortController();
    saveRequest.current = request;
    setSaving(true);
    setSaveError("");
    try {
      if (operation.kind === "update") await updateFood(operation.id, operation.result.data, request.signal);
      else await createFood(operation.result.data, request.signal);
      if (request.signal.aborted) return;
      setForm(null);
      setNotice(item ? "Food item updated." : "Food item created.");
      reload();
    } catch (error) {
      if (!request.signal.aborted) {
        setSaveError(error instanceof Error ? error.message : "Could not confirm the save.");
      }
    } finally {
      saveRequest.current = null;
      if (!request.signal.aborted) setSaving(false);
    }
  }

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <AppButton title="Back to dashboard" variant="secondary" onPress={() => router.navigate("/admin")} />
      {notice && <ThemedText accessibilityLiveRegion="polite">{notice}</ThemedText>}
      {loadError ? (
        <>
          <ThemedText themeColor="error" accessibilityRole="alert">{loadError}</ThemedText>
          <AppButton title="Retry" onPress={reload} />
        </>
      ) : !menu ? (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.primary} />
          <ThemedText accessibilityLiveRegion="polite">Loading food items…</ThemedText>
        </View>
      ) : form ? (
        <>
          <ThemedText type="subtitle" accessibilityRole="header">{form.item ? "Edit food item" : "Add food item"}</ThemedText>
          {form.item ? (
            <ThemedText>Slug: {form.item.slug}</ThemedText>
          ) : (
            <AppTextInput
              label="Slug"
              value={form.fields.slug}
              onChangeText={(slug) => changeFields({ slug })}
              editable={!saving}
              autoCapitalize="none"
            />
          )}
          {textFields.map(({ key, label, ...props }) => (
            <AppTextInput
              key={key}
              label={label}
              value={form.fields[key]}
              onChangeText={(value) => changeFields({ [key]: value })}
              editable={!saving}
              {...props}
            />
          ))}
          <ThemedText type="smallBold">Category</ThemedText>
          {form.item && !form.item.category.is_available && (
            <ThemedText>Current category: {form.item.category.name} (unavailable)</ThemedText>
          )}
          {menu.categories.length === 0 && <ThemedText>No available categories.</ThemedText>}
          {menu.categories.map((category) => {
            const selected = form.fields.category_id === category.id;
            return (
              <AppButton
                key={category.id}
                title={category.name}
                selected={selected}
                variant={selected ? "primary" : "secondary"}
                disabled={saving}
                onPress={() => changeFields({ category_id: category.id })}
              />
            );
          })}
          <AppButton
            title={form.fields.is_available ? "Available" : "Unavailable"}
            accessibilityLabel="Available on the customer menu"
            selected={form.fields.is_available}
            variant={form.fields.is_available ? "primary" : "secondary"}
            disabled={saving}
            onPress={() => changeFields({ is_available: !form.fields.is_available })}
          />
          {saveError && <ThemedText themeColor="error" accessibilityRole="alert">{saveError}</ThemedText>}
          {saving && <ThemedText accessibilityLiveRegion="polite">Saving food item…</ThemedText>}
          <AppButton title="Save food item" loading={saving} onPress={() => void save()} />
          <AppButton title="Cancel" variant="secondary" disabled={saving} onPress={() => setForm(null)} />
        </>
      ) : (
        <>
          <AppButton title="Add food item" disabled={menu.categories.length === 0} onPress={() => openForm(null)} />
          {menu.categories.length === 0 && <ThemedText>Add an available category before creating a food item.</ThemedText>}
          {menu.items.length === 0 && <ThemedText>No food items yet.</ThemedText>}
          {menu.items.map((item) => (
            <View key={item.id} style={[styles.card, { backgroundColor: theme.surface }]}>
              <ThemedText type="smallBold">{item.name}</ThemedText>
              <ThemedText>{item.category.name}{item.category.is_available ? "" : " (unavailable category)"}</ThemedText>
              <ThemedText>{item.description}</ThemedText>
              <ThemedText>{formatRand(item.price_cents)} · {item.is_available ? "Available" : "Unavailable"}</ThemedText>
              <AppButton
                title="Edit"
                accessibilityLabel={`Edit ${item.name}`}
                variant="secondary"
                onPress={() => openForm(item)}
              />
            </View>
          ))}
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
  card: { borderRadius: Radius.medium, padding: Spacing.three, gap: Spacing.two },
});
