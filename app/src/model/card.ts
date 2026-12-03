import { z } from 'zod';
import { MAX_PHOTO_BYTES } from '../protocol/constants';

/** Every shareable field on a digital business card (except the identity fields). */
export const SHAREABLE_FIELDS = [
  'photo',
  'phone',
  'email',
  'company',
  'jobTitle',
  'businessWebsite',
  'personalWebsite',
  'linkedin',
  'instagram',
  'bio',
] as const;
export type ShareableField = (typeof SHAREABLE_FIELDS)[number];

export const FIELD_LABELS: Record<ShareableField, string> = {
  photo: 'Profile photo',
  phone: 'Phone number',
  email: 'Email address',
  company: 'Company',
  jobTitle: 'Job title',
  businessWebsite: 'Business website',
  personalWebsite: 'Personal website',
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
  bio: 'Short bio',
};

const MAX_PHOTO_B64 = Math.ceil(MAX_PHOTO_BYTES / 3) * 4;

const httpUrl = z
  .string()
  .trim()
  .max(300)
  .regex(/^https?:\/\/[^\s/$.?#].[^\s]*$/i, 'Must be an http(s) URL');

const hostUrl = (hosts: string[]) =>
  httpUrl.refine((u) => {
    // Avoid URL.hostname: React Native's URL polyfill does not implement it.
    const m = /^https?:\/\/(?:[^@/?#]*@)?([^/:?#]+)/i.exec(u);
    const h = m?.[1]?.toLowerCase() ?? '';
    return hosts.some((x) => h === x || h.endsWith('.' + x));
  }, `Must be a ${hosts[0]} URL`);

export const photoSchema = z
  .string()
  .max(MAX_PHOTO_B64 + 32)
  .regex(/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/, 'Invalid image');

/** Card fields. All optional except fullName; the sender decides which ones are included. */
export const cardSchema = z
  .object({
    /** Stable random id for this person's card. Used to de-duplicate contacts. */
    cardId: z.string().uuid(),
    fullName: z.string().trim().min(1).max(100),
    photo: photoSchema.optional(),
    phone: z
      .string()
      .trim()
      .max(32)
      .regex(/^\+?[0-9 ()\-.]{4,31}$/, 'Invalid phone number')
      .optional(),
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

/** The full local profile (what the user owns). */
export type Profile = Card;

export type SharingPrefs = Record<ShareableField, boolean>;

export const DEFAULT_SHARING: SharingPrefs = {
  photo: true,
  phone: true,
  email: true,
  company: true,
  jobTitle: true,
  businessWebsite: true,
  personalWebsite: false,
  linkedin: true,
  instagram: false,
  bio: false,
};

/** Build the card actually sent: only fields the user selected AND has filled in. */
export function buildSharedCard(profile: Profile, selected: SharingPrefs): Card {
  const out: Record<string, unknown> = { cardId: profile.cardId, fullName: profile.fullName };
  for (const f of SHAREABLE_FIELDS) {
    const v = profile[f];
    if (selected[f] && typeof v === 'string' && v.trim() !== '') out[f] = v;
  }
  return cardSchema.parse(out);
}

export function presentFields(card: Card): ShareableField[] {
  return SHAREABLE_FIELDS.filter((f) => card[f] !== undefined);
}

export interface SavedContact {
  card: Card;
  /** ISO timestamps */
  firstExchangedAt: string;
  lastExchangedAt: string;
  exchangeCount: number;
}
