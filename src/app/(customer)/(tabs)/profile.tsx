import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";

export default function ProfileScreen() {
  return (
    <ThemedText style={{ padding: Spacing.three }}>
      Your account details will appear here.
    </ThemedText>
  );
}
