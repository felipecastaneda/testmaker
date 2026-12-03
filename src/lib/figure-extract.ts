import { extractPdfFigures, extractPptxFigures, getExtension, type RawFigure } from "./document-parser";
import { FIGURE_SIDE, selectFigures, type DocumentFigure } from "./figures";

/*
 * Browser only: find the figures in an uploaded PDF or PowerPoint, drop logos and decoration, and
 * turn the rest into small JPEGs for the AI (and, if a question uses one, for that question).
 */

/** 16×16 grayscale average hash: equal pictures give equal strings. */
function fingerprint(canvas: HTMLCanvasElement): string {
  const small = document.createElement("canvas");
  small.width = 16;
  small.height = 16;
  const ctx = small.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(canvas, 0, 0, 16, 16);
  const { data } = ctx.getImageData(0, 0, 16, 16);
  const gray: number[] = [];
  for (let i = 0; i < data.length; i += 4) gray.push(data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11);
  const mean = gray.reduce((a, b) => a + b, 0) / gray.length;
  return gray.map((g) => (g > mean ? "1" : "0")).join("");
}

function toJpeg(canvas: HTMLCanvasElement): { base64: string; width: number; height: number } {
  const scale = Math.min(1, FIGURE_SIDE / Math.max(canvas.width, canvas.height));
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(canvas.width * scale));
  out.height = Math.max(1, Math.round(canvas.height * scale));
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  const url = out.toDataURL("image/jpeg", 0.85);
  return { base64: url.slice(url.indexOf(",") + 1), width: out.width, height: out.height };
}

/** Figures worth asking about, in reading order (empty for other file types or on any error). */
export async function extractFigures(file: File): Promise<DocumentFigure[]> {
  const ext = getExtension(file.name);
  if (ext !== "pdf" && ext !== "pptx") return [];
  let raw: RawFigure[];
  try {
    const buffer = await file.arrayBuffer();
    raw = ext === "pdf" ? await extractPdfFigures(buffer) : await extractPptxFigures(buffer);
  } catch (error) {
    console.warn("Couldn't read figures:", error);
    return [];
  }
  const keep = selectFigures(
    raw.map((r) => ({ page: r.page, top: r.top, pageShare: r.pageShare, width: r.canvas.width, height: r.canvas.height, hash: fingerprint(r.canvas) }))
  );
  return keep.map((i, n) => ({ id: `f${n + 1}`, page: raw[i].page, ...toJpeg(raw[i].canvas) }));
}
