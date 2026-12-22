import { z } from 'zod'

export const runIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/)
export const hashSchema = z.string().regex(/^[0-9a-f]{64}$/)
const label = z.string().min(1).max(1024)
const message = z.string().max(4096).optional()
const durationMs = z.number().nonnegative()
const status = z.enum(['passed', 'failed', 'skipped', 'timed-out', 'interrupted', 'flaky', 'blocked', 'cancelled'])

const viewportSchema = z.strictObject({ width: z.int().positive(), height: z.int().positive() })

export const targetSchema = z.strictObject({
  platform: label,
  engine: label.optional(),
  device: label.optional(),
  os: label.optional(),
  app: label.optional(),
})
export const findingBoxSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
  unit: z.enum(['px', 'norm']).optional(),
})
export const findingSchema = z.strictObject({
  id: label,
  source: z.enum(['deterministic', 'vision-ai']),
  category: z.enum(['overlap', 'brand-drift', 'failing-ui', 'layout', 'accessibility']),
  severity: z.enum(['blocker', 'issue', 'polish']),
  title: label,
  detail: z.string().min(1).max(4096),
  box: findingBoxSchema.optional(),
  rule: label.optional(),
  screenshot: hashSchema.optional(),
  confidence: z.number().min(0).max(1).optional(),
})
export const verdictSchema = z.enum(['ready', 'ready-with-polish', 'ready-with-issues', 'failed', 'inconclusive'])
export const brandProfileSchema = z.strictObject({
  name: label.optional(),
  colors: z.array(label).optional(),
  fonts: z.array(label).optional(),
  logos: z.array(label).optional(),
  theme: z.enum(['dark', 'light', 'any']).optional(),
  rules: z.array(label).optional(),
  referenceImages: z.array(label).optional(),
})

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
export const screenIdSchema = z.string().max(64).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*)*$/)
export const actionSchema = z.string().min(1).max(80)
  .regex(/^[\p{L}\p{M}\p{N} &'’(),!?+–-]+$/u)
  .refine(value => value === value.trim() && /\p{L}/u.test(value))
export const accessibilitySummarySchema = z.strictObject({
  nodeCount: z.int().nonnegative(),
  interactiveCount: z.int().nonnegative(),
  roles: z.array(label).max(32),
  truncated: z.boolean().optional(),
})
export const checkpointSchema = z.strictObject({
  name: label,
  screenId: screenIdSchema.optional(),
  action: actionSchema.optional(),
  screenshot: hashSchema.optional(),
  viewport: viewportSchema.optional(),
  brand: brandSchema.optional(),
  motion: z.array(motionSchema).optional(),
  accessibilitySummary: accessibilitySummarySchema.optional(),
  findings: z.array(findingSchema).optional(),
  error: message,
})
export const nativeApiSchema = z.string().max(128).regex(/^[a-zA-Z]\w*(?:\.[a-zA-Z]\w*)*$/)
export const stepSchema = z.strictObject({
  name: label, status, durationMs, error: message,
  screenshot: hashSchema.optional(),
  viewport: viewportSchema.optional(),
  checkpoints: z.array(checkpointSchema),
  findings: z.array(findingSchema).optional(),
  native: z.strictObject({
    index: z.int().nonnegative(),
    parent: z.int().nonnegative().optional(),
    kind: z.string().max(32).regex(/^[a-z][a-z-]*$/),
    api: nativeApiSchema.optional(),
    id: label.optional(),
    site: hashSchema.optional(),
    contextHash: hashSchema.optional(),
  }).refine(step => step.parent === undefined || step.parent < step.index).optional(),
  screenshotSource: z.enum(['actual', 'project-reference']).optional(),
})
export const observationSchema = z.strictObject({
  action: z.enum([
    'Open', 'Back', 'Click', 'Double click', 'Tap', 'Secondary tap',
    'Hover', 'Fill', 'Clear', 'Type', 'Press', 'Swipe', 'Scroll',
    'Check', 'Uncheck', 'Select', 'Focus', 'Capture limit',
  ]),
  screenshot: hashSchema.optional(),
  viewport: viewportSchema.optional(),
  error: z.enum(['Screenshot unavailable', 'Origin not approved or page changed', 'Additional observations omitted']).optional(),
}).refine(item => !!item.screenshot !== !!item.error &&
  (item.action === 'Capture limit') === (item.error === 'Additional observations omitted'))
export const attemptObservationsSchema = z.array(observationSchema).min(1).max(24).refine(rows =>
  rows.every((item, i) => item.action === 'Capture limit' ? i === rows.length - 1 : i < 23))
export const attemptSchema = z.strictObject({
  status, durationMs, error: message,
  steps: z.array(stepSchema),
  screenshot: hashSchema.optional(),
  observations: attemptObservationsSchema.optional(),
  findings: z.array(findingSchema).optional(),
  sourceAttemptId: label.optional(),
  expectedFailure: z.boolean().optional(),
})
export const flowSchema = z.strictObject({
  id: label, name: label, status, attempts: z.array(attemptSchema),
  testId: z.string().min(1).max(16384).optional(),
  targetId: label.optional(),
  target: targetSchema.optional(),
})
export const runSchema = z.strictObject({
  version: z.literal(1),
  id: runIdSchema,
  startedAt: z.iso.datetime({ offset: true }),
  durationMs, status,
  project: label,
  browser: label.optional(),
  viewport: viewportSchema.optional(),
  target: targetSchema.optional(),
  branch: label.optional(),
  commit: label.optional(),
  job: label.optional(),
  sourceRunId: label.optional(),
  verdict: verdictSchema.optional(),
  findings: z.array(findingSchema).optional(),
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
export type Target = z.infer<typeof targetSchema>
export type FindingBox = z.infer<typeof findingBoxSchema>
export type Finding = z.infer<typeof findingSchema>
export type Verdict = z.infer<typeof verdictSchema>
export type BrandProfile = z.infer<typeof brandProfileSchema>
export type AccessibilitySummary = z.infer<typeof accessibilitySummarySchema>
