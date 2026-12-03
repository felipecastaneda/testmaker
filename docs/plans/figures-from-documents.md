# Questions about figures in uploaded documents

Status: built (2026-12-03) · Written 2026-12-03 · Builds on "Images on questions" (question-images.md)

## Goal

When a professor uploads a PDF or PowerPoint with diagrams, photos or charts, TestMaker should
**see the figures too**: the AI writes some questions that are about a figure ("¿Qué tipo de lente
muestra la imagen?", "Which zone of the progressive lens is used for reading?"), and each such
question comes **with that figure attached**, exactly as if the professor had pasted it.

Example (SPEECH ALPI STORE.pdf): the lenses going from clear to dark (Alpi Photo), the two
windshields (polarized), the progressive-lens zones circle, the four blue-light symptom icons.

### Out of scope

Scanned PDFs with no text (still unsupported), Word/Excel images, reading text that only exists
inside images (OCR), editing or cropping figures in TestMaker (the professor can still replace an
image by hand).

---

## How it works

### 1. Finding the figures (in the browser, before generating)

- **PDF:** pdf.js already reads the text. It also tells us where each embedded picture is drawn on
  the page, so each page is rendered once and every picture is **cut out** of it at its position
  (vector drawings without an embedded picture aren't detected: rare in slides exported to PDF).
- **PowerPoint (.pptx):** pictures are separate files inside the deck; each slide says which ones
  it uses, so they're taken directly, in slide order (shapes/SmartArt drawn by PowerPoint itself
  aren't pictures and are skipped).
- **Noise is filtered out:** tiny images (icons under ~120 px), and anything that appears on 3 or
  more pages/slides (logos, backgrounds; e.g. the ALPI logo on every slide).
- At most **12 figures** per document, scaled to 1024 px (JPEG), so a request stays small.
- Each figure keeps its page/slide number, so it travels with the text of that page.

### 2. Writing questions

- Each generation batch sends its text **plus the figures from those pages** to the AI (both GPT and
  Gemini accept images). The prompt explains: some questions may be about a figure; such a question
  must name the figure it uses (`figureId`), be answerable by looking at the figure together with
  the material, and only say "la imagen/the image" when one is attached.
- **At most one question per figure, and at most about a third of the questions** use figures, so
  the test still covers the text.
- Everything else (difficulty, types including written answers, quotes, tags, dedupe) is unchanged.

### 3. Attaching the figures

- Once the test is saved, each figure used by a question is uploaded as that question's image
  (same storage, private links, descriptions) with a description from the AI (e.g. "Cinco lentes
  del más claro al más oscuro"), editable like any image.
- If a figure can't be uploaded, the question that needs it is removed rather than left pointing
  at a missing picture.

### Controls

- A checkbox in the generate form: **Use figures from the document** (shown only when figures were
  found, with how many: "5 figures found"). See decisions for the default.
- A small preview strip of the figures found, so the professor sees what will be sent.

## Privacy and cost

- Only the professor's own teaching material goes to the AI (the slides/pages); no student data.
- Images cost more than text: roughly 1 cent or less per figure per generation with current
  models. The daily question limit applies as today; figures don't count extra.

## Tests

Unit: logo/size filtering, page assignment, PPTX media mapping, figure references in normalized
output (unknown ids dropped, one question per figure). End-to-end with the fake AI: upload a PDF with
an embedded picture → "1 figure found" → generate → a question has that image attached → it's in
the exam and print view.

---

## Decisions (2026-12-03)

1. **Default:** *Use figures from the document* is **on** when figures are found; the professor can
   untick it.
2. **Share:** at most one question per figure, and **up to about a third** of the test.
