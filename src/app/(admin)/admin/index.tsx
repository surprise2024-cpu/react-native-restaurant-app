import { useRouter, type Href } from "expo-router";
import { View } from "react-native";

import { AppButton } from "@/components/common/app-button";
import { Spacing } from "@/constants/theme";

export default function AdminDashboardScreen() {
  const router = useRouter();

  return (
    <View style={{ padding: Spacing.three, gap: Spacing.two }}>
      <AppButton title="Restaurant Information" onPress={() => router.push("/admin/restaurant" as Href)} />
      <AppButton title="Food Management" onPress={() => router.push("/admin/menu" as Href)} />
      <AppButton title="Order History" onPress={() => router.push("/admin/orders" as Href)} />
      <AppButton title="Analytics" onPress={() => router.push("/admin/analytics" as Href)} />
    </View>
  );
}
