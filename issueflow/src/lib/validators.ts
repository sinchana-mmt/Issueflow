import { z } from "zod";
import { ISSUE_STATUSES, PRIORITIES, ROLES, SHARE_PERMISSIONS } from "@/lib/constants";
import { workEmail } from "@/lib/email";
import { AppError } from "@/lib/errors";

const due = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const passwordSchema = z.string().min(8).max(128);

const companyKey = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, "Use 2–10 letters or numbers, starting with a letter");

const compId = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{1,30}$/, "Use 2–31 letters, numbers, or hyphens");

export const userCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().max(200).transform((value, ctx) => {
    const email = workEmail(value);
    if (!email) {
      ctx.addIssue({ code: "custom", message: "Use a real company email address" });
      return z.NEVER;
    }
    return email;
  }),
  password: passwordSchema,
  role: z.enum(ROLES).default("HANDLER"),
});

export const userPatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  email: z.string().trim().max(200).optional().refine((value) => value === undefined || workEmail(value) !== null, "Use a real company email address"),
  role: z.enum(ROLES).optional(),
  active: z.boolean().optional(),
});

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});

export const companyCreateSchema = z.object({
  compId,
  name: z.string().trim().min(1).max(120),
  key: companyKey,
  description: z.string().trim().max(2000).optional().nullable(),
  contact: z.string().trim().max(500).optional().nullable(),
});

export const companyPatchSchema = z.object({
  compId: compId.optional(),
  name: z.string().trim().min(1).max(120).optional(),
  key: companyKey.optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  contact: z.string().trim().max(500).nullable().optional(),
  archived: z.boolean().optional(),
});

// Either YYYY-MM-DDTHH:mm from a datetime-local input (organisation timezone) or a full ISO time.
const reportedAt = z.string().trim().min(16).max(40);

export const branchCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/, "Use 1–20 letters, numbers, or hyphens");

export const branchCreateSchema = z.object({
  code: branchCode,
  name: z.string().trim().min(1).max(120),
  contact: z.string().trim().max(500).optional().nullable(),
});

export const branchPatchSchema = z.object({
  code: branchCode.optional(),
  name: z.string().trim().min(1).max(120).optional(),
  contact: z.string().trim().max(500).nullable().optional(),
  archived: z.boolean().optional(),
});

export const issueCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(100_000).optional().nullable(),
  companyId: z.string().min(1),
  branchId: z.string().min(1).nullable().optional(),
  reportedAt: reportedAt.nullable().optional(),
  status: z.enum(ISSUE_STATUSES).default("OPEN"),
  priority: z.enum(PRIORITIES).default("P3"),
  assigneeId: z.string().min(1).nullable().optional(),
  dueDate: due.nullable().optional(),
});

export const issuePatchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(100_000).nullable().optional(),
  status: z.enum(ISSUE_STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  dueDate: due.nullable().optional(),
  branchId: z.string().min(1).nullable().optional(),
  reportedAt: reportedAt.optional(),
  archived: z.boolean().optional(),
  updatedAt: z.string().min(10).max(40).optional(),
});

export const assignSchema = z.object({
  assigneeId: z.string().min(1).nullable(),
});

export const escalateSchema = z.object({
  toUserId: z.string().min(1),
  reason: z.string().trim().min(1).max(2000),
});

export const commentSchema = z.object({
  body: z.string().trim().min(1).max(20_000),
  authorName: z.string().trim().min(1).max(80).optional(),
  // true keeps the comment staff-only. false shares it with the customer on the
  // company's share links. Staff comments default to staff-only.
  internal: z.boolean().optional(),
});

export const settingsSchema = z.object({
  organizationName: z.string().trim().min(1).max(80),
  timezone: z.string().trim().min(1).max(80),
});

export const shareCreateSchema = z.object({
  permission: z.enum(SHARE_PERMISSIONS),
  expiresAt: z.string().datetime().nullable().optional(),
  // Leave empty for the old behaviour (anyone holding the link can open it).
  // Provide one or more addresses to require a matching email before it opens.
  recipients: z.array(z.string().trim().toLowerCase().email()).max(50).optional(),
  // Generate a one-time access code that visitors must enter as well.
  accessCode: z.boolean().optional(),
});

export const shareRecipientSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});

// What a visitor submits to open a gated link: the email, the code, or both, depending on the link.
export const shareVerifySchema = z.object({
  email: z.string().trim().toLowerCase().email().optional(),
  code: z.string().trim().max(32).optional(),
});

export function parseBody<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError(400, "VALIDATION_ERROR", result.error.issues[0]?.message || "Invalid request");
  }
  return result.data;
}
