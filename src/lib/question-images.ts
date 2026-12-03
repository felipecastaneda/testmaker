import type { QuestionData, QuestionImage } from "./types";

/**
 * Images on questions: limits, and one way to read a question's image whether it's new
 * (`image`, in our Storage) or legacy (`imageUrl`, from before accounts).
 */

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
/** Largest file a professor may choose. */
export const MAX_CHOSEN_BYTES = 10 * 1024 * 1024;
/** Images are scaled so their longest side is at most this, in the browser, before upload. */
export const MAX_IMAGE_SIDE = 1600;
/** Largest upload the server accepts (after scaling). */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

export const extensionFor = (type: string) => ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" })[type] ?? "bin";

export interface ShownImage {
  url: string;
  alt: string;
  width?: number;
  height?: number;
}

/** The image to show for a question, if any. */
export function questionImage(q: Pick<QuestionData, "image" | "imageUrl">): ShownImage | null {
  if (q.image) return { url: q.image.url, alt: q.image.alt, width: q.image.width, height: q.image.height };
  if (q.imageUrl) return { url: q.imageUrl, alt: "" };
  return null;
}

/** "Image for question 3" when the professor didn't describe it. */
export const altOr = (img: Pick<ShownImage, "alt">, n: number) => img.alt.trim() || `Image for question ${n}`;

/** Checks a stored image's shape (paths and links are made by the server, never typed in). */
export function isQuestionImage(x: unknown, pathPrefixes: string[], urlPrefixes: string[]): x is QuestionImage {
  const i = x as QuestionImage;
  return (
    !!i &&
    typeof i.id === "string" &&
    /^[A-Za-z0-9-]{8,64}$/.test(i.id) &&
    typeof i.path === "string" &&
    pathPrefixes.some((p) => i.path.startsWith(p)) &&
    !i.path.includes("..") &&
    typeof i.url === "string" &&
    urlPrefixes.some((p) => i.url.startsWith(p)) &&
    (IMAGE_TYPES as readonly string[]).includes(i.contentType) &&
    Number.isFinite(i.width) &&
    Number.isFinite(i.height) &&
    typeof i.alt === "string" &&
    i.alt.length <= 300
  );
}
