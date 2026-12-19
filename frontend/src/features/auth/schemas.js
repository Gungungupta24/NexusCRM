// Client-side validation mirrors the backend rules for instant feedback.
// The backend still validates everything; these are a convenience, not a security layer.
import { z } from 'zod'

export const email = z.string().trim().toLowerCase().min(1, 'Email is required').pipe(z.email('Enter a valid email address'))

// bcrypt reads only the first 72 BYTES, so the backend refuses longer passwords.
export const fitsBcrypt = (value) => new TextEncoder().encode(value).length <= 72

// Rules for a NEW password (register, reset), same as the backend's newPasswordSchema.
// The live checklist under the password field shows the same list.
export const PASSWORD_RULES = [
  { label: 'At least 8 characters', message: 'Password must be at least 8 characters', test: (value) => value.length >= 8 },
  {
    label: 'A letter and a number',
    message: 'Password must contain a letter and a number',
    test: (value) => /[A-Za-z]/.test(value) && /\d/.test(value),
  },
]

const newPassword = PASSWORD_RULES.reduce(
  (schema, rule) => schema.refine(rule.test, rule.message),
  z.string().refine(fitsBcrypt, 'Password is too long'),
)

// Login only checks that a password was typed: old passwords must keep working.
export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required'),
})

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100, 'Name is too long'),
  email,
  password: newPassword,
})

export const forgotPasswordSchema = z.object({ email })

export const resetPasswordSchema = z
  .object({
    password: newPassword,
    confirmPassword: z.string().min(1, 'Repeat the new password'),
  })
  .refine((values) => values.password === values.confirmPassword, {
    path: ['confirmPassword'],
    message: 'The passwords do not match',
  })
