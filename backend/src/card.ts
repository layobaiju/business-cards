import { z } from 'zod';

/**
 * Server copy of the card schema. MUST match app/src/model/card.ts — the server re-validates
 * everything it stores and never trusts the client.
 */
export const SHAREABLE_FIELDS = [
  'photo', 'phone', 'email', 'company', 'jobTitle',
  'businessWebsite', 'personalWebsite', 'linkedin', 'instagram', 'bio',
] as const;

const MAX_PHOTO_B64 = Math.ceil((24 * 1024) / 3) * 4;
const httpUrl = z.string().trim().max(300).regex(/^https?:\/\/[^\s/$.?#].[^\s]*$/i);
const hostUrl = (hosts: string[]) =>
  httpUrl.refine((u) => {
    const h = /^https?:\/\/(?:[^@/?#]*@)?([^/:?#]+)/i.exec(u)?.[1]?.toLowerCase() ?? '';
    return hosts.some((x) => h === x || h.endsWith('.' + x));
  });

export const cardSchema = z
  .object({
    cardId: z.string().uuid(),
    fullName: z.string().trim().min(1).max(100),
    photo: z.string().max(MAX_PHOTO_B64 + 32).regex(/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/).optional(),
    phone: z.string().trim().max(32).regex(/^\+?[0-9 ()\-.]{4,31}$/).optional(),
    email: z.string().trim().max(254).email().optional(),
    company: z.string().trim().min(1).max(100).optional(),
    jobTitle: z.string().trim().min(1).max(100).optional(),
    businessWebsite: httpUrl.optional(),
    personalWebsite: httpUrl.optional(),
    linkedin: hostUrl(['linkedin.com']).optional(),
    instagram: hostUrl(['instagram.com']).optional(),
    bio: z.string().trim().min(1).max(280).optional(),
  })
  .strict();

export type Card = z.infer<typeof cardSchema>;

export const sharingSchema = z.object(
  Object.fromEntries(SHAREABLE_FIELDS.map((f) => [f, z.boolean()])) as Record<(typeof SHAREABLE_FIELDS)[number], z.ZodBoolean>,
).strict();
