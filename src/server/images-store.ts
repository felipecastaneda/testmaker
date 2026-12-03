import "server-only";
import { randomUUID } from "node:crypto";
import { adminBucket } from "./admin";
import { UserFacingError } from "./errors";
import { extensionFor, IMAGE_TYPES, isQuestionImage, MAX_UPLOAD_BYTES } from "@/lib/question-images";
import type { QuestionData, QuestionImage } from "@/lib/types";

/*
 * Question images in Cloud Storage (storage.rules stay deny-all for browsers):
 *   question-images/{testId}/{imageId}.{ext}         on tests (and their archived versions)
 *   assignment-images/{assignmentId}/{imageId}.{ext} copies taken when a test is assigned
 * Each file gets a random download token: the link works for whoever holds it (professors with
 * access to the test, students taking the exam) and can't be guessed or listed.
 */

const TEST_PREFIX = "question-images/";
const ASSIGNMENT_PREFIX = "assignment-images/";

function linkBase(): string {
  const emulator = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  return `${emulator ? `http://${emulator}` : "https://firebasestorage.googleapis.com"}/v0/b/${adminBucket().name}/o/`;
}

const linkFor = (path: string, token: string) => `${linkBase()}${encodeURIComponent(path)}?alt=media&token=${token}`;

/** Server-made images only: our paths and our Storage links. */
export const validImage = (x: unknown): x is QuestionImage => isQuestionImage(x, [TEST_PREFIX, ASSIGNMENT_PREFIX], [linkBase()]);

/** Magic bytes: the file really is the image type it claims. */
function sniff(bytes: Buffer): string | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes.toString("ascii", 1, 4) === "PNG") return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.length > 6 && bytes.toString("ascii", 0, 4) === "GIF8") return "image/gif";
  return null;
}

export async function saveTestImage(testId: string, bytes: Buffer, size: { width: number; height: number }): Promise<QuestionImage> {
  const contentType = sniff(bytes);
  if (!contentType || !(IMAGE_TYPES as readonly string[]).includes(contentType)) throw new UserFacingError("Use a PNG, JPEG, WebP or GIF image.");
  if (bytes.length > MAX_UPLOAD_BYTES) throw new UserFacingError("That image is too large even after resizing. Try a smaller one.");
  const id = randomUUID();
  const token = randomUUID();
  const path = `${TEST_PREFIX}${testId}/${id}.${extensionFor(contentType)}`;
  await adminBucket()
    .file(path)
    .save(bytes, { contentType, resumable: false, metadata: { cacheControl: "private, max-age=31536000", metadata: { firebaseStorageDownloadTokens: token } } });
  return { id, path, url: linkFor(path, token), contentType, width: Math.round(size.width), height: Math.round(size.height), alt: "" };
}

/**
 * An exam is a snapshot: copy each question's image to the assignment, with its own link, so
 * replacing or deleting the test's image never changes an exam already given.
 */
export async function copyImagesForAssignment<T extends QuestionData>(assignmentId: string, questions: T[]): Promise<T[]> {
  const bucket = adminBucket();
  return Promise.all(
    questions.map(async (q) => {
      if (!q.image) return q;
      const token = randomUUID();
      const path = `${ASSIGNMENT_PREFIX}${assignmentId}/${q.image.id}.${extensionFor(q.image.contentType)}`;
      try {
        await bucket.file(q.image.path).copy(bucket.file(path));
        await bucket.file(path).setMetadata({ metadata: { firebaseStorageDownloadTokens: token } });
      } catch (error) {
        console.error("Copying a question image failed:", error);
        return { ...q, image: undefined }; // the image is gone from the test: assign without it
      }
      return { ...q, image: { ...q.image, path, url: linkFor(path, token) } };
    })
  );
}

export async function deleteTestImages(testId: string): Promise<void> {
  await adminBucket().deleteFiles({ prefix: `${TEST_PREFIX}${testId}/` });
}

export async function deleteAssignmentImages(assignmentId: string): Promise<void> {
  await adminBucket().deleteFiles({ prefix: `${ASSIGNMENT_PREFIX}${assignmentId}/` });
}
