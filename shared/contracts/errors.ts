import { z } from 'zod';

/** Body of every non-2xx response from our own /api handlers (not /api/auth). */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    /** ISO 8601 UTC instant when a quota resets; only on quota_exceeded (429), and only when known. */
    resetsAt: z.iso.datetime().optional(),
  }),
});

export type ApiError = z.infer<typeof apiErrorSchema>;
