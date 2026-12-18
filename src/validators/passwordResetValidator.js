import { z } from 'zod';

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email('Please enter a valid email address')),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1).max(2000),
  password: z.string().min(8, 'Password must be at least 8 characters long').max(200, 'Password must be 200 characters or fewer'),
});
