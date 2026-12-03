# Images on questions (diagrams, charts, photos)

Status: built (2026-12-03) · Written 2026-12-03 · One PR

## Goal

A professor can add **one image to a question**: a diagram, chart, map, photo or screenshot. The
question then asks about it ("Label the part marked B", "What does the graph show at t = 3?").
The image goes everywhere the question goes: editing, *Take test*, online exams, practice mode,
print/PDF, Word, paper booklets and Moodle export.

### Out of scope

The AI reading figures in uploaded documents and writing questions about them (a possible later
step), images inside answer options, drawing tools, more than one image per question.

---

## How it works

**Adding an image (Edit & review):**
- *Add image* on a question: choose a file, **paste** a screenshot, or drag one in. *Replace* and
  *Remove* once it has one.
- PNG, JPEG, WebP or GIF (no SVG: SVG files can carry scripts). Up to **10 MB** as chosen; the
  browser scales anything larger than **1600 px** down before uploading, keeping PNG for diagrams
  (sharp lines) and JPEG for photos, so most images end up around 100–500 KB.
- A short **description** (alt text) for screen readers, e.g. "Diagram of a plant cell with parts
  A–D labelled". It's also printed in the answer key so you know which image a question had.

**Storage and access:**
- Files live in the project's Cloud Storage: `question-images/{testId}/{imageId}.{ext}`.
- Each image gets a **private, unguessable link** (a random token, the standard Firebase way):
  anyone holding the link can see the image, nobody can list or guess others, and browser access
  to Storage otherwise stays closed. This is what lets `<img>` tags, print views and Word
  exports load images without a sign-in.
- Links are only handed to people who can see the question: professors with access to the test,
  and students taking an exam that includes it.

**Exams are snapshots, so images are too:**
- Assigning a test **copies** its images to `assignment-images/{assignmentId}/…`, so editing or
  deleting the test's image later never changes an exam already given. They're deleted with the
  assignment.
- Test history keeps working: an archived version keeps pointing at its image; test images are
  deleted when the test is deleted.

**Where images appear:**

| Place | How |
|---|---|
| Edit & review, *Take test* | Above the options (as today's old images) |
| Online exams, practice mode | Above the options, tap to enlarge |
| Print/PDF and paper booklets | Printed above the options (max ~8 cm high) |
| Word (.docx) | Embedded picture |
| Moodle GIFT | An `<img>` with the link (Moodle shows it while the link works) |
| Aiken | Can't hold images: the question is exported without it (noted in the dialog) |
| Answer key | "[Image: description]" next to the question |

**Old tests:** the few questions from before accounts that already have an image keep working
unchanged; they can now also be replaced.

---

## Data model

```
QuestionData
  image?: { id, path, url, contentType, width, height, alt }   // new
  imageUrl?: string                                             // legacy, read-only
assignments/{id}/questions/{qid}.image                          // copy pointing at assignment-images/…
```

## Tests

Unit: image checks (type, size), export output (print `<img>`, Word picture parts, GIFT, key text).
End-to-end (Storage emulator): add an image by upload, see it in the editor and *Take test*,
assign, a student sees it in the exam, replace it on the test and the exam keeps the old one,
print view includes it.

---

## Decisions (2026-12-03)

1. **Access:** private unguessable links (Firebase download tokens). Only people who can see the
   question get the link.
2. **Description (alt text):** optional, encouraged; pre-filled with "Image for question N".
3. **Size:** up to 10 MB per chosen file, scaled to 1600 px in the browser before upload.
