import type { LoginFormData, RegisterFormData } from "@/schemas/auth.schema";
import { supabase } from "@/services/supabase/client";

export function registerWithEmail(data: RegisterFormData) {
  return supabase.auth.signUp({
    email: data.email,
    password: data.password,
    options: {
      data: {
        first_name: data.name,
        last_name: data.surname,
      },
    },
  });
}

export function loginWithEmail(data: LoginFormData) {
  return supabase.auth.signInWithPassword({
    email: data.email,
    password: data.password,
  });
}

export function logout() {
  return supabase.auth.signOut();
}

export function sendPasswordResetEmail(email: string) {
  return supabase.auth.resetPasswordForEmail(email);
}
