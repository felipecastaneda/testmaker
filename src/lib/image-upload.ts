import { IMAGE_TYPES, MAX_CHOSEN_BYTES, MAX_IMAGE_SIDE, MAX_UPLOAD_BYTES } from "./question-images";

/*
 * Browser only: check a chosen or pasted image and make it a sensible size before upload.
 * Small images are sent as they are (keeping GIF animation and WebP); bigger ones are scaled so
 * the longest side is MAX_IMAGE_SIDE, as PNG for PNG/GIF sources (sharp diagram lines) and JPEG
 * for photos, falling back to JPEG when a PNG is still too heavy.
 */

export interface PreparedImage {
  base64: string;
  width: number;
  height: number;
}

const toBase64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

const encode = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't process that image."))), type, quality));

export async function prepareImage(file: Blob): Promise<PreparedImage> {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) throw new Error("Use a PNG, JPEG, WebP or GIF image.");
  if (file.size > MAX_CHOSEN_BYTES) throw new Error("That image is over 10 MB. Choose a smaller one.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("Couldn't open that image.");
  }
  const { width, height } = bitmap;
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(width, height));
  if (scale === 1 && file.size <= MAX_UPLOAD_BYTES) {
    bitmap.close();
    return { base64: await toBase64(file), width, height };
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't process images.");
  const lineArt = file.type === "image/png" || file.type === "image/gif";
  if (!lineArt) {
    ctx.fillStyle = "#fff"; // JPEG has no transparency
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let blob = lineArt ? await encode(canvas, "image/png") : await encode(canvas, "image/jpeg", 0.88);
  if (blob.size > MAX_UPLOAD_BYTES) blob = await encode(canvas, "image/jpeg", 0.85);
  if (blob.size > MAX_UPLOAD_BYTES) blob = await encode(canvas, "image/jpeg", 0.7);
  if (blob.size > MAX_UPLOAD_BYTES) throw new Error("That image is too detailed to upload. Try a smaller one.");
  return { base64: await toBase64(blob), width: canvas.width, height: canvas.height };
}

/** The first image in a paste or drop, if any. */
export function imageFrom(items: DataTransferItemList | FileList | null | undefined): File | null {
  if (!items) return null;
  for (const item of Array.from(items as ArrayLike<DataTransferItem | File>)) {
    const file = item instanceof File ? item : item.kind === "file" ? item.getAsFile() : null;
    if (file && file.type.startsWith("image/")) return file;
  }
  return null;
}
