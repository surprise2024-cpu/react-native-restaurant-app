import {
  toSafeAuthSession,
} from "@/features/auth/auth.service";
import { authClient } from "@/services/better-auth/client";

export function useAuthSession() {
  const { data, isPending, isRefetching, error, refetch } = authClient.useSession();

  return {
    user: data?.user ?? null,
    session: data?.session ? toSafeAuthSession(data.session) : null,
    isAuthenticated: Boolean(data?.user && data?.session),
    isLoading: isPending,
    isRefetching,
    error: error
      ? "Your session could not be checked. Check your connection and try again."
      : null,
    refreshSession: async () => {
      await refetch({ query: { disableCookieCache: true } });
    },
  };
}
