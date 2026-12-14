import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";

export default function CartScreen() {
  return (
    <ThemedText style={{ padding: Spacing.three }}>
      Your selected meals will appear here.
    </ThemedText>
  );
}
