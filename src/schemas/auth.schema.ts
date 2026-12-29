import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(1, "Password is required."),
});

export const registrationDetailsSchema = z.object({
  firstName: z.string().trim().min(2, "Enter at least 2 characters.").max(100, "Use at most 100 characters."),
  surname: z.string().trim().min(2, "Enter at least 2 characters.").max(100, "Use at most 100 characters."),
  contactNumber: z.string().trim().min(7, "Enter at least 7 characters.").max(32, "Use at most 32 characters."),
  deliveryAddress: z.string().trim().min(5, "Enter at least 5 characters.").max(500, "Use at most 500 characters."),
});

export const registerSchema = z
  .object({
    ...registrationDetailsSchema.shape,
    email: z.string().trim().email("Enter a valid email address."),
    password: z.string().min(8, "Password must contain at least 8 characters."),
    confirmPassword: z.string().min(1, "Please confirm your password."),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export type LoginFormData = z.infer<typeof loginSchema>;
export type RegisterFormData = z.infer<typeof registerSchema>;
