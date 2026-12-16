import { z } from 'zod';

const text = (bytes) => z.string().min(1).max(bytes)
  .refine(value => value.isWellFormed() && !value.includes('\0') && Buffer.byteLength(value) <= bytes);
const path = text(256).refine(value => /^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)+$/.test(value));
const positive = z.int().positive();
export const token = z.string().regex(/^[!-~]{32,512}$/);
export const id = z.uuidv4();
export const policy = z.strictObject({
  model: z.string().max(128).regex(/^[\w.-]+\/[\w.-]+$/),
  inputTokens: positive.max(32768), outputTokens: positive.max(8192),
  seconds: positive.max(600), jobsPerDay: positive.max(100),
});
export const request = policy.omit({ jobsPerDay: true }).extend({
  id, context: text(1024).refine(value => !/[\x00-\x1f\x7f]/.test(value)),
  files: z.array(z.strictObject({ path, text: text(8192) })).min(1).max(4),
}).refine(({ files }) => new Set(files.map(file => file.path)).size === files.length);

const edits = z.array(z.strictObject({ path, before: text(4096), after: text(4096) })).min(1).max(4);
export const patch = z.strictObject({ edits }).refine(({ edits }) =>
  new Set(edits.map(edit => edit.path)).size === edits.length && edits.every(edit => edit.before !== edit.after));
export const outputSchema = z.toJSONSchema(patch, { target: 'draft-7' });
export const usage = policy.pick({ inputTokens: true, outputTokens: true });
