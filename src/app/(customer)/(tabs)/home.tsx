import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";

export default function HomeScreen() {
  return (
    <ThemedText style={{ padding: Spacing.three }}>
      Welcome to Restaurant App.
    </ThemedText>
  );
}
