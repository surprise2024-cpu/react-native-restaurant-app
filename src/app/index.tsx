import { Redirect } from "expo-router";

export default function Index() {
  // Open Home directly until session-based navigation is added.
  return <Redirect href="/home" />;
}
