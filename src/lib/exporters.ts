import { createZip } from "./zip-writer";
import { formatPoints, isOpen, optionLetter, orderOptions, pointsOf, totalPoints } from "./question-utils";
import { seededShuffle } from "./utils";
import { altOr, questionImage } from "./question-images";
import type { QuestionData } from "./types";

export interface VariantQuestion {
  question: QuestionData;
  options: string[];
  correctIndex: number;
}

export interface TestVariant {
  /** "A", "B", "C", ... */
  label: string;
  questions: VariantQuestion[];
}

/**
 * Build `count` printable versions of a test. Version A keeps the current question
 * order; later versions also shuffle the question order. Every version has its own
 * answer-option order, so neighbours can't copy answers. `seed` makes a different, but
 * still repeatable, set of versions (paper assignments use their own).
 */
export function buildVariants(questions: QuestionData[], count: number, seed = "variant"): TestVariant[] {
  return Array.from({ length: Math.max(1, count) }, (_, v) => {
    const label = optionLetter(v);
    const ordered = v === 0 ? questions : seededShuffle(questions, `${seed}:${label}`);
    return {
      label,
      questions: ordered.map((q) => {
        const options = orderOptions(q, `${seed}:${label}`);
        return { question: q, options, correctIndex: options.indexOf(q.correctAnswer) };
      }),
    };
  });
}

const variantTitle = (title: string, variant: TestVariant, total: number) =>
  total > 1 ? `${title} (Version ${variant.label})` : title;

/** "12 questions · 15 pts" */
const summary = (variant: TestVariant) =>
  `${variant.questions.length} questions · ${formatPoints(totalPoints(variant.questions.map((v) => v.question)))}`;

// ---------------------------------------------------------------------------
// Plain text
// ---------------------------------------------------------------------------

export function toPlainText(title: string, variants: TestVariant[]): string {
  return variants
    .map((variant) => {
      const heading = variantTitle(title, variant, variants.length);
      const body = variant.questions
        .map(({ question, options, correctIndex }, i) =>
          isOpen(question)
            ? [
                `Q${i + 1} (${formatPoints(pointsOf(question))}, ${openLabel(question)}): ${question.question}${imageNote(question, i + 1)}`,
                `Model answer: ${question.correctAnswer}`,
                ...(question.rubric?.length ? [`Rubric: ${rubricText(question)}`] : []),
              ].join("\n")
            : [
                `Q${i + 1} (${formatPoints(pointsOf(question))}): ${question.question}${imageNote(question, i + 1)}`,
                ...options.map((opt, idx) => `   ${optionLetter(idx)}) ${opt}`),
                `Answer: ${optionLetter(correctIndex)}) ${question.correctAnswer}`,
                ...(question.explanation ? [`Why: ${question.explanation}`] : []),
              ].join("\n")
        )
        .join("\n\n");
      return `${heading}\n${"=".repeat(heading.length)}\n${summary(variant)}\n\n${body}\n`;
    })
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// Printable HTML (save as PDF from the print dialog)
// ---------------------------------------------------------------------------

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function toPrintableHtml(title: string, variants: TestVariant[]): string {
  const sections = variants
    .map((variant, vIdx) => {
      const heading = escapeHtml(variantTitle(title, variant, variants.length));
      const questionHtml = variant.questions
        .map(
          ({ question, options }, i) => `<section class="q">
            <p class="stem"><strong>${i + 1}.</strong> ${escapeHtml(question.question)} <span class="pts">(${formatPoints(pointsOf(question))})</span></p>
            ${imageHtml(question, i + 1)}
            ${isOpen(question) ? writingLinesHtml(question) : `<ol type="A">${options.map((o) => `<li>${escapeHtml(o)}</li>`).join("")}</ol>`}
          </section>`
        )
        .join("");
      const keyHtml = variant.questions
        .map(
          ({ question, correctIndex }, i) =>
            isOpen(question)
              ? `<li class="open">${i + 1}. <em>${openLabel(question)}</em> — ${escapeHtml(question.correctAnswer)}${question.rubric?.length ? `<br><small>Rubric: ${escapeHtml(rubricText(question))}</small>` : ""}</li>`
              : `<li>${i + 1}. <strong>${optionLetter(correctIndex)}</strong> — ${escapeHtml(question.correctAnswer)}${escapeHtml(imageNote(question, i + 1))}</li>`
        )
        .join("");
      return `<div class="${vIdx > 0 ? "page" : ""}">
          <h1>${heading}</h1>
          <p class="meta">${escapeHtml(summary(variant))} · Name: ______________________ · Date: __________ · Score: ______</p>
          ${questionHtml}
        </div>
        <div class="page key"><h2>Answer Key — ${heading}</h2><ul>${keyHtml}</ul></div>`;
    })
    .join("");

  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
    <style>
      body { font-family: Inter, system-ui, sans-serif; color: #0f172a; max-width: 720px; margin: 40px auto; padding: 0 24px; line-height: 1.5; }
      h1 { font-size: 24px; margin-bottom: 4px; }
      .meta { color: #64748b; font-size: 13px; margin-bottom: 32px; }
      .q { break-inside: avoid; margin-bottom: 20px; }
      .stem { margin: 0 0 6px; }
      .pts { color: #64748b; font-size: 12px; white-space: nowrap; }
      ol { margin: 0; padding-left: 28px; }
      li { margin: 2px 0; }
      .page { break-before: page; }
      .key ul { list-style: none; padding: 0; columns: 2; }
      .key li.open { column-span: all; margin: 6px 0; }
      .lines { margin: 4px 0 0 28px; }
      .line { border-bottom: 1px solid #94a3b8; height: 26px; }
    </style></head><body>${sections}
    <script>window.onload = () => { window.print(); };</script>
    </body></html>`;
}

// ---------------------------------------------------------------------------
// Word (.docx)
// ---------------------------------------------------------------------------

function xml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Strip characters that are illegal in XML 1.0.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

function paragraph(text: string, opts: { bold?: boolean; size?: number; indent?: number; pageBreakBefore?: boolean; spaceAfter?: number } = {}) {
  const pPr = [
    opts.pageBreakBefore ? "<w:pageBreakBefore/>" : "",
    opts.indent ? `<w:ind w:left="${opts.indent}"/>` : "",
    `<w:spacing w:after="${opts.spaceAfter ?? 80}"/>`,
  ].join("");
  const rPr = [opts.bold ? "<w:b/>" : "", opts.size ? `<w:sz w:val="${opts.size}"/>` : ""].join("");
  return `<w:p><w:pPr>${pPr}</w:pPr><w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`;
}

/** A picture embedded in the Word file: relationship id, file in word/media, size in EMU. */
export interface DocxImage {
  rId: string;
  file: string;
  cx: number;
  cy: number;
}

const EMU_PER_PX = 9525;
/** At most 6 in wide and 3.2 in high on the page. */
const MAX_CX = 6 * 914400;
const MAX_CY = 3.2 * 914400;

/** Size an image (pixels) for the page, keeping its proportions. */
export function docxExtent(width: number, height: number): { cx: number; cy: number } {
  const cx = width * EMU_PER_PX;
  const cy = height * EMU_PER_PX;
  const scale = Math.min(1, MAX_CX / cx, MAX_CY / cy);
  return { cx: Math.round(cx * scale), cy: Math.round(cy * scale) };
}

function picture(img: DocxImage, n: number, alt: string): string {
  return `<w:p><w:pPr><w:ind w:left="360"/><w:spacing w:after="80"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${img.cx}" cy="${img.cy}"/><wp:docPr id="${n}" name="Image ${n}" descr="${xml(alt)}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="Image ${n}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${img.rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${img.cx}" cy="${img.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

/** `images`: picture per image URL (from toDocx); questions whose image couldn't be loaded get a note instead. */
export function buildDocxDocumentXml(title: string, variants: TestVariant[], images: Map<string, DocxImage> = new Map()): string {
  const body: string[] = [];
  let pictureId = 1;
  variants.forEach((variant, vIdx) => {
    const heading = variantTitle(title, variant, variants.length);
    body.push(paragraph(heading, { bold: true, size: 36, pageBreakBefore: vIdx > 0, spaceAfter: 120 }));
    body.push(paragraph(`${summary(variant)}    Name: ____________________    Date: __________    Score: ______`, { spaceAfter: 360 }));
    variant.questions.forEach(({ question, options }, i) => {
      body.push(paragraph(`${i + 1}. ${question.question} (${formatPoints(pointsOf(question))})`, { bold: true, spaceAfter: 60 }));
      const img = questionImage(question);
      if (img) {
        const embedded = images.get(img.url);
        body.push(embedded ? picture(embedded, pictureId++, altOr(img, i + 1)) : paragraph(`[Image: ${altOr(img, i + 1)}]`, { indent: 360, spaceAfter: 60 }));
      }
      if (isOpen(question)) {
        for (let l = 0; l < writingLineCount(question); l++) body.push(paragraph("_".repeat(80), { indent: 360, spaceAfter: 120 }));
      } else {
        options.forEach((opt, idx) => body.push(paragraph(`${optionLetter(idx)}) ${opt}`, { indent: 360, spaceAfter: 20 })));
      }
      body.push(paragraph("", { spaceAfter: 120 }));
    });
    body.push(paragraph(`Answer Key — ${heading}`, { bold: true, size: 28, pageBreakBefore: true, spaceAfter: 200 }));
    variant.questions.forEach(({ question, correctIndex }, i) => {
      body.push(
        paragraph(
          (isOpen(question)
            ? `${i + 1}. (${openLabel(question)}) ${question.correctAnswer}${question.rubric?.length ? `  Rubric: ${rubricText(question)}` : ""}`
            : `${i + 1}. ${optionLetter(correctIndex)} — ${question.correctAnswer}`) + imageNote(question, i + 1),
          { spaceAfter: 40 }
        )
      );
    });
  });

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

/** Browser: download each question image once; WebP becomes PNG (older Word can't open WebP). Failures are skipped. */
async function loadDocxImages(variants: TestVariant[]): Promise<{ map: Map<string, DocxImage>; files: { name: string; data: Uint8Array }[] }> {
  const map = new Map<string, DocxImage>();
  const files: { name: string; data: Uint8Array }[] = [];
  const urls = [...new Set(variants.flatMap((v) => v.questions.map((q) => questionImage(q.question)?.url).filter((u): u is string => !!u)))];
  for (const url of urls) {
    try {
      const blob = await (await fetch(url)).blob();
      const bitmap = await createImageBitmap(blob);
      let data: Uint8Array;
      let ext: string;
      if (blob.type === "image/png" || blob.type === "image/jpeg" || blob.type === "image/gif") {
        data = new Uint8Array(await blob.arrayBuffer());
        ext = blob.type === "image/jpeg" ? "jpeg" : blob.type.slice(6);
      } else {
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
        const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!png) continue;
        data = new Uint8Array(await png.arrayBuffer());
        ext = "png";
      }
      const n = files.length + 1;
      const file = `image${n}.${ext}`;
      files.push({ name: `word/media/${file}`, data });
      map.set(url, { rId: `rIdImg${n}`, file, ...docxExtent(bitmap.width, bitmap.height) });
      bitmap.close();
    } catch {
      // Not reachable (deleted, offline): the question gets a text note instead.
    }
  }
  return { map, files };
}

export async function toDocx(title: string, variants: TestVariant[]): Promise<Blob> {
  const { map, files } = await loadDocxImages(variants);
  const relationships = [...map.values()]
    .map((img) => `<Relationship Id="${img.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${img.file}"/>`)
    .join("");
  const zip = await createZip([
    {
      name: "[Content_Types].xml",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    },
    {
      name: "_rels/.rels",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    },
    {
      name: "word/_rels/document.xml.rels",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships}</Relationships>`,
    },
    { name: "word/document.xml", data: buildDocxDocumentXml(title, variants, map) },
    ...files,
  ]);
  return new Blob([zip as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

// ---------------------------------------------------------------------------
// Moodle: GIFT and Aiken
// ---------------------------------------------------------------------------

/** GIFT reserves ~ = # { } : and backslash. */
export function escapeGift(text: string): string {
  return text.replace(/([\\~=#{}:])/g, "\\$1").replace(/\r?\n/g, "\\n");
}

/**
 * GIFT import format (Moodle). Moodle shuffles options itself, so no variants here.
 * GIFT has no per-question mark, so points aren't exported; set them in Moodle.
 */
export function toGift(title: string, questions: QuestionData[]): string {
  const header = `// ${title.replace(/\r?\n/g, " ")}\n// Exported from TestMaker\n\n`;
  return (
    header +
    questions
      .map((q, i) => {
        const name = `::Q${i + 1}::`;
        // With an image, the question text is HTML so Moodle shows the picture (via its link).
        const img = questionImage(q);
        const text = img
          ? `[html]${escapeGift(`${escapeHtml(q.question)}<br><img src="${escapeHtml(img.url)}" alt="${escapeHtml(altOr(img, i + 1))}">`)}`
          : escapeGift(q.question);
        if (isOpen(q)) {
          // Moodle "essay": graded by hand; the model answer and rubric go in the general feedback.
          const notes = [`Model answer: ${q.correctAnswer}`, ...(q.rubric?.length ? [`Rubric: ${rubricText(q)}`] : [])].join(" ");
          return `${name}${text} {####${escapeGift(notes)}}`;
        }
        const feedback = q.explanation ? ` ####${escapeGift(q.explanation)}` : "";
        if (q.type === "true_false") {
          return `${name}${text} {${q.correctAnswer === "True" ? "TRUE" : "FALSE"}${feedback}}`;
        }
        const answers = [`=${escapeGift(q.correctAnswer)}`, ...q.distractors.map((d) => `~${escapeGift(d)}`)];
        return `${name}${text} {\n  ${answers.join("\n  ")}\n ${feedback}\n}`;
      })
      .join("\n\n") +
    "\n"
  );
}

/**
 * Aiken import format (Moodle). Single-line text, at most 26 options, one answer letter.
 * Aiken only knows multiple choice, so written-answer questions are left out (use GIFT for those).
 */
export function toAiken(questions: QuestionData[]): string {
  const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
  return (
    questions
      .filter((q) => !isOpen(q))
      .map((q) => {
        const options = orderOptions(q, "aiken");
        const correct = options.indexOf(q.correctAnswer);
        return [
          oneLine(q.question),
          ...options.map((o, i) => `${optionLetter(i)}. ${oneLine(o)}`),
          `ANSWER: ${optionLetter(correct)}`,
        ].join("\n");
      })
      .join("\n\n") + "\n"
  );
}

// ---------------------------------------------------------------------------
// Browser helpers
// ---------------------------------------------------------------------------

export function fileSafeName(name: string): string {
  return name.trim().replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "") || "TestMaker_Exam";
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

// ---------------------------------------------------------------------------
// Open questions in exports
// ---------------------------------------------------------------------------

export const openLabel = (q: Pick<QuestionData, "type">) => (q.type === "essay" ? "Essay" : "Short answer");

/** "Names ATP (2 pts); Mentions mitochondria (1 pt)". */
export const rubricText = (q: Pick<QuestionData, "rubric">) => (q.rubric ?? []).map((c) => `${c.description} (${formatPoints(c.points)})`).join("; ");

/** Lines left for writing on paper. */
export const writingLineCount = (q: Pick<QuestionData, "type">) => (q.type === "essay" ? 10 : 3);

function writingLinesHtml(q: Pick<QuestionData, "type">): string {
  return `<div class="lines">${'<div class="line"></div>'.repeat(writingLineCount(q))}</div>`;
}

// ---------------------------------------------------------------------------
// Question images in exports
// ---------------------------------------------------------------------------

/** `<img>` for print/PDF and paper booklets (empty when the question has no image). */
export function imageHtml(q: Pick<QuestionData, "image" | "imageUrl">, n: number): string {
  const img = questionImage(q);
  return img ? `<img class="qimg" src="${escapeHtml(img.url)}" alt="${escapeHtml(altOr(img, n))}">` : "";
}

/** "[Image: plant cell diagram]" for answer keys and plain text. */
export function imageNote(q: Pick<QuestionData, "image" | "imageUrl">, n: number): string {
  const img = questionImage(q);
  return img ? ` [Image: ${altOr(img, n)}]` : "";
}
