import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";

export default function OrdersScreen() {
  return (
    <ThemedText style={{ padding: Spacing.three }}>
      Your order history and status will appear here.
    </ThemedText>
  );
}
