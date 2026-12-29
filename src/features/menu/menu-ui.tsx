import { useState } from "react";
import { ActivityIndicator, Image, StyleSheet, View, type ImageSourcePropType } from "react-native";

import { AppButton } from "@/components/common/app-button";
import { ThemedText } from "@/components/themed-text";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

const bundledImages = new Map<string, ImageSourcePropType>([
  ["classic-burger", require("../../../assets/images/menu/classic-burger.webp")],
  ["margherita-pizza", require("../../../assets/images/menu/margherita-pizza.webp")],
  ["regular-fries", require("../../../assets/images/menu/regular-fries.webp")],
  ["cola", require("../../../assets/images/menu/cola.webp")],
]);

export function MealImage({ url, name, slug }: { url: string | null; name: string; slug?: string }) {
  const bundled = slug ? bundledImages.get(slug) : undefined;
  const source = bundled ?? (url ? { uri: url } : undefined);
  return <MealImageContent key={bundled ? slug : url} source={source} name={name} />;
}

function MealImageContent({ source, name }: { source?: ImageSourcePropType; name: string }) {
  const [failed, setFailed] = useState(false);
  const theme = useTheme();
  if (source && !failed) {
    return <Image source={source} style={styles.image} accessibilityLabel={name}
      onError={() => setFailed(true)} />;
  }
  return <View style={[styles.image, styles.placeholder, { backgroundColor: theme.beige }]}>
    <ThemedText type="small" themeColor="textSecondary">No photo available</ThemedText>
  </View>;
}

export function MenuStatus({ loading, error, retry, empty }: {
  loading: boolean; error?: string; retry: () => void; empty?: string;
}) {
  const theme = useTheme();
  if (loading) return <ActivityIndicator color={theme.primary} accessibilityLabel="Loading menu" />;
  if (error) return <View style={styles.status}>
    <ThemedText accessibilityRole="alert" themeColor="error">{error}</ThemedText>
    <AppButton title="Try again" onPress={retry} />
  </View>;
  return empty ? <ThemedText>{empty}</ThemedText> : null;
}

const styles = StyleSheet.create({
  image: { width: "100%", height: 160, borderRadius: Radius.medium },
  placeholder: { alignItems: "center", justifyContent: "center" },
  status: { gap: Spacing.two },
});
