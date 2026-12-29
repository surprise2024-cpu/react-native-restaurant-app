import { router } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, ScrollView, StyleSheet, View } from "react-native";

import { AppButton } from "@/components/common/app-button";
import { AppTextInput } from "@/components/common/app-text-input";
import { ThemedText } from "@/components/themed-text";
import { Radius, Spacing } from "@/constants/theme";
import { formatRand } from "@/features/menu/menu-model";
import { loadCategories, loadItems } from "@/features/menu/menu.service";
import { MealImage, MenuStatus } from "@/features/menu/menu-ui";
import { useMenuRequest } from "@/features/menu/use-menu-request";
import { useTheme } from "@/hooks/use-theme";

export default function MenuScreen() {
  const theme = useTheme();
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const categories = useMenuRequest(loadCategories);
  const fetchItems = useCallback((signal: AbortSignal) => loadItems(categoryId, search, signal), [categoryId, search]);
  const items = useMenuRequest(fetchItems, 250);

  return (
    <FlatList
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      data={items.data?.items ?? []}
      keyExtractor={(item) => String(item.id)}
      ListHeaderComponent={
        <View style={styles.contentHeader}>
          <AppTextInput label="Search by meal name" value={search}
            onChangeText={(text) => setSearch(text.slice(0, 100))} />
          <MenuStatus {...categories} />
          <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.filters}>
            <AppButton title="All" variant={categoryId === null ? "primary" : "secondary"}
              selected={categoryId === null}
              onPress={() => setCategoryId(null)} />
            {categories.data?.categories.map((category) => (
              <AppButton key={category.id} title={category.name}
                variant={categoryId === category.id ? "primary" : "secondary"}
                selected={categoryId === category.id}
                onPress={() => setCategoryId(category.id)} />
            ))}
          </ScrollView>
        </View>
      }
      ListEmptyComponent={<MenuStatus {...items} empty={
        categoryId !== null || search.trim() ? "No meals match your search or category." : "No meals are available."
      } />}
      renderItem={({ item }) => (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <MealImage url={item.imageUrl} name={item.name} slug={item.slug} />
          <ThemedText type="subtitle">{item.name}</ThemedText>
          <ThemedText>{item.description}</ThemedText>
          <ThemedText type="smallBold">{formatRand(item.priceCents)}</ThemedText>
          <AppButton title={`View ${item.name}`}
            onPress={() => router.push({ pathname: "/meal/[id]", params: { id: String(item.id) } })} />
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: Spacing.three, gap: Spacing.three },
  contentHeader: { gap: Spacing.three },
  filters: { gap: Spacing.two },
  card: { borderWidth: 1, borderRadius: Radius.large, padding: Spacing.three, gap: Spacing.two },
});
