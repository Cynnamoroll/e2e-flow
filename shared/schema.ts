import { z } from 'zod'

export const runIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/)
export const hashSchema = z.string().regex(/^[0-9a-f]{64}$/)
const label = z.string().min(1).max(1024)
const message = z.string().max(4096).optional()
const durationMs = z.number().nonnegative()
const status = z.enum(['passed', 'failed', 'skipped', 'timed-out', 'interrupted', 'flaky', 'blocked', 'cancelled'])

export const brandSchema = z.strictObject({
  colors: z.array(label),
  fonts: z.array(label),
  logos: z.array(label),
})
export const motionSchema = z.strictObject({
  target: label,
  property: label,
  durationMs,
  easing: label,
  delayMs: z.number().optional(),
  startMs: z.number().optional(),
})
export const screenIdSchema = z.string().max(64).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
export const actionSchema = z.string().min(1).max(80)
  .regex(/^[\p{L}\p{M}\p{N} &'’(),!?+–-]+$/u)
  .refine(value => value === value.trim() && /\p{L}/u.test(value))
export const checkpointSchema = z.strictObject({
  name: label,
  screenId: screenIdSchema.optional(),
  action: actionSchema.optional(),
  screenshot: hashSchema.optional(),
  brand: brandSchema.optional(),
  motion: z.array(motionSchema).optional(),
  error: message,
})
export const stepSchema = z.strictObject({
  name: label, status, durationMs, error: message,
  screenshot: hashSchema.optional(),
  checkpoints: z.array(checkpointSchema),
})
export const attemptSchema = z.strictObject({
  status, durationMs, error: message,
  steps: z.array(stepSchema),
  screenshot: hashSchema.optional(),
})
export const flowSchema = z.strictObject({
  id: label, name: label, status, attempts: z.array(attemptSchema),
})
export const runSchema = z.strictObject({
  version: z.literal(1),
  id: runIdSchema,
  startedAt: z.iso.datetime({ offset: true }),
  durationMs, status,
  project: label,
  browser: label.optional(),
  viewport: z.strictObject({ width: z.int().positive(), height: z.int().positive() }).optional(),
  branch: label.optional(),
  commit: label.optional(),
  flows: z.array(flowSchema),
})

export type Run = z.infer<typeof runSchema>
export type Flow = z.infer<typeof flowSchema>
export type Attempt = z.infer<typeof attemptSchema>
export type Step = z.infer<typeof stepSchema>
export type Checkpoint = z.infer<typeof checkpointSchema>
export type Brand = z.infer<typeof brandSchema>
export type Motion = z.infer<typeof motionSchema>
export type Status = z.infer<typeof status>
