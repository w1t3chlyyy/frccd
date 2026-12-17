import { randomToken } from './util.ts';
import { settingsGet, settingsSet } from './db.ts';

export type SiteReview = {
  id: string;
  authorLine: string;
  text: string;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  imageBase64: string;
  createdAt: string;
};

const REVIEWS_KEY = 'site_reviews';
const MAX_REVIEWS = 40;

export async function listSiteReviews(): Promise<SiteReview[]> {
  const value = await settingsGet<SiteReview[]>(REVIEWS_KEY);
  if (!Array.isArray(value)) return [];
  return value.filter((review) =>
    review &&
    typeof review.id === 'string' &&
    typeof review.authorLine === 'string' &&
    typeof review.text === 'string' &&
    typeof review.imageBase64 === 'string' &&
    ['image/jpeg', 'image/png', 'image/webp'].includes(review.mime),
  );
}

export async function addSiteReview(
  authorLine: string,
  text: string,
  mime: SiteReview['mime'],
  image: Buffer,
): Promise<SiteReview> {
  const review: SiteReview = {
    id: randomToken(10),
    authorLine: authorLine.trim().slice(0, 160),
    text: text.trim().slice(0, 1200),
    mime,
    imageBase64: image.toString('base64'),
    createdAt: new Date().toISOString(),
  };
  const reviews = await listSiteReviews();
  await settingsSet(REVIEWS_KEY, [review, ...reviews].slice(0, MAX_REVIEWS));
  return review;
}

export async function getSiteReview(id: string): Promise<SiteReview | null> {
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(id)) return null;
  return (await listSiteReviews()).find((review) => review.id === id) || null;
}