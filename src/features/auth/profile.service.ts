import { Platform } from "react-native";
import { z } from "zod";

import { registrationDetailsSchema } from "@/schemas/auth.schema";
import { apiOrigin, authClient } from "@/services/better-auth/client";

export type ProfileInput = z.infer<typeof registrationDetailsSchema>;

const profileSchema = z.object({
  firstName: z.string().nullable(),
  surname: z.string().nullable(),
  email: z.string().email(),
  contactNumber: z.string().nullable(),
  deliveryAddress: z.string().nullable(),
});

export type CustomerProfile = z.infer<typeof profileSchema>;

async function requestProfile(input?: ProfileInput): Promise<CustomerProfile> {
  try {
    const headers = new Headers({ Accept: "application/json" });
    if (input) headers.set("Content-Type", "application/json");
    if (Platform.OS !== "web") {
      const cookie = await authClient.getCookie();
      if (cookie) headers.set("Cookie", cookie);
    }
    const response = await fetch(`${apiOrigin}/api/profile`, {
      method: input ? "PATCH" : "GET",
      headers,
      credentials: Platform.OS === "web" ? "include" : "omit",
      body: input ? JSON.stringify(input) : undefined,
    });
    if (!response.ok) throw new Error();
    return profileSchema.parse(await response.json());
  } catch {
    throw new Error(input ? "We could not save your profile." : "We could not load your profile.");
  }
}

export const loadProfile = () => requestProfile();
export const saveProfile = (input: ProfileInput) => requestProfile(input);
