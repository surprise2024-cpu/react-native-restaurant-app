import { authClient } from "@/services/better-auth/client";
import type { LoginFormData, RegisterFormData } from "@/schemas/auth.schema";
import { Platform } from "react-native";
import { invalidateCartCallbacks, setCartOwner } from "@/features/cart/cart.slice";
import { store } from "@/store/store";

type RegistrationInput = Omit<RegisterFormData, "confirmPassword">;
type BetterAuthSessionData = typeof authClient.$Infer.Session;

export type AuthUser = BetterAuthSessionData["user"];
export type SafeAuthSession = Pick<
  BetterAuthSessionData["session"],
  "id" | "userId" | "expiresAt"
>;

function runSafely<T>(action: () => Promise<T>, message: string): Promise<T> {
  return action().catch(() => {
    throw new Error(message);
  });
}

export function toSafeAuthSession(
  session: BetterAuthSessionData["session"],
): SafeAuthSession {
  return {
    id: session.id,
    userId: session.userId,
    expiresAt: session.expiresAt,
  };
}

export function register(input: RegistrationInput): Promise<void> {
  return runSafely(async () => {
    const response = await authClient.signUp.email({
      name: `${input.firstName} ${input.surname}`,
      firstName: input.firstName,
      surname: input.surname,
      contactNumber: input.contactNumber,
      deliveryAddress: input.deliveryAddress,
      email: input.email,
      password: input.password,
    });

    if (response.error) throw new Error();
  }, "Registration could not be completed. Check your details and try again.");
}

export function login(input: LoginFormData): Promise<void> {
  return runSafely(async () => {
    const response = await authClient.signIn.email({
      email: input.email,
      password: input.password,
    });

    if (response.error) throw new Error();
  }, "Login could not be completed. Check your details and try again.");
}

export function logout(): Promise<void> {
  return runSafely(async () => {
    store.dispatch(invalidateCartCallbacks());
    const { owner, generation } = store.getState().cart;
    const response = await authClient.signOut();
    if (response.error) throw new Error();
    const current = store.getState().cart;
    if (current.owner === owner && current.generation === generation) store.dispatch(setCartOwner(null));
  }, "Logout could not be completed. Check your connection and try again.");
}

export async function requestEmailChange(newEmail: string): Promise<void> {
  const callbackURL = Platform.OS === "web"
    ? new URL("/profile", window.location.origin).href
    : "reactnativerestaurantapp://profile";

  const response = await authClient.changeEmail({ newEmail, callbackURL }).catch(() => null);
  if (response?.error?.code === "CHANGE_EMAIL_DISABLED") {
    throw new Error("Email changes are unavailable because email delivery is not configured.");
  }
  if (!response?.data?.status || response.error) {
    throw new Error("We could not request an email change. Check your address and try again.");
  }
}

export function getCurrentSession(): Promise<{
  user: AuthUser;
  session: SafeAuthSession;
} | null> {
  return runSafely(async () => {
    const response = await authClient.getSession({
      query: { disableCookieCache: true },
    });

    if (response.error) throw new Error();
    if (!response.data) return null;

    return {
      user: response.data.user,
      session: toSafeAuthSession(response.data.session),
    };
  }, "Your session could not be checked. Check your connection and try again.");
}
