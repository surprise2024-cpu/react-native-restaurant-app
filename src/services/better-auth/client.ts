import { expoClient } from "@better-auth/expo/client";
import { inferAdditionalFields } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const authBasePath = "/api/auth";
const appScheme = "reactnativerestaurantapp";

function getAuthBaseUrl(value: string | undefined) {
  const input = value?.trim();
  const setting = Platform.OS === "web"
    ? "EXPO_PUBLIC_WEB_API_URL or EXPO_PUBLIC_API_URL"
    : "EXPO_PUBLIC_API_URL";
  if (!input) {
    throw new Error(`Set ${setting} to the backend URL to use Better Auth.`);
  }

  let url: URL | undefined;
  try {
    url = new URL(input);
  } catch {
    // Report configuration errors without including the supplied value.
  }

  const path = url?.pathname.replace(/\/$/, "");
  if (!url || !/^https?:\/\//i.test(input) ||
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username || url.password || input.includes("?") || input.includes("#") ||
      (path !== "" && path !== authBasePath)) {
    throw new Error(`${setting} must be an HTTP or HTTPS backend URL with an optional /api/auth path.`);
  }
  if (!__DEV__ && url.protocol !== "https:") {
    throw new Error(`${setting} must use HTTPS outside development.`);
  }
  return `${url.origin}${authBasePath}`;
}

const apiUrl = Platform.OS === "web"
  ? process.env.EXPO_PUBLIC_WEB_API_URL?.trim() || process.env.EXPO_PUBLIC_API_URL
  : process.env.EXPO_PUBLIC_API_URL;
const baseURL = getAuthBaseUrl(apiUrl);
export const apiOrigin = new URL(baseURL).origin;
const userFields = inferAdditionalFields({
  user: {
    role: { type: "string", input: false, required: false },
    firstName: { type: "string", required: false },
    surname: { type: "string", required: false },
    contactNumber: { type: "string", required: false },
    deliveryAddress: { type: "string", required: false },
  },
});

export const authClient = createAuthClient({
  baseURL,
  basePath: authBasePath,
  // Let the browser manage cookies on web. Store native cookies in SecureStore.
  plugins: [
    userFields,
    ...(Platform.OS === "web" ? [] : [
      expoClient({ scheme: appScheme, storage: SecureStore }),
    ]),
  ],
});
