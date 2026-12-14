// Client-side validation mirrors the backend rules for instant feedback.
// The backend still validates everything; these are a convenience, not a security layer.
import { z } from 'zod'

export const email = z.string().trim().toLowerCase().min(1, 'Email is required').pipe(z.email('Enter a valid email address'))

const fitsBcrypt = (value) => new TextEncoder().encode(value).length <= 72

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required'),
})

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100, 'Name is too long'),
  email,
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .refine(fitsBcrypt, 'Password is too long')
    .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), 'Password must contain a letter and a number'),
})
