# TestMaker

Turn documents into exams. TestMaker reads your material, asks one or more LLMs (OpenAI
and/or Gemini, via [Genkit](https://genkit.dev)) to write multiple-choice and true/false
questions with distractors, explanations and supporting quotes, and lets you review, edit,
take, grade, version and export the test.

## Getting started

```bash
npm install
npm run dev          # http://localhost:3000
```

Create a `.env.local`:

```bash
# Firebase web config (same values as apphosting.yaml)
NEXT_PUBLIC_FIREBASE_API_KEY=...
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=...
NEXT_PUBLIC_FIREBASE_PROJECT_ID=...
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=...
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...
NEXT_PUBLIC_FIREBASE_APP_ID=...

# AI providers
OPENAI_API_KEY=...
GOOGLE_GENAI_API_KEY=...

# Access control
ALLOWED_EMAILS=you@example.com,colleague@example.com
PLATFORM_ADMIN_EMAILS=you@example.com  # Settings → Platform; can create institutions
LEGACY_OWNER_EMAIL=you@example.com   # receives tests created before accounts existed
DAILY_QUESTION_LIMIT=300             # per user, optional
```

The server talks to Firestore with `firebase-admin`, which locally uses Application Default
Credentials: run `gcloud auth application-default login` once.

## Access control

- Users sign in with email and password (and must **verify their email**), or with **Continue
  with Google** (already verified). Both lead to the same account for the same email (Firebase
  links them), and the same access rules apply.
- A verified user gets in if **any** of these is true; everyone else sees "No access":
  - their email is in `ALLOWED_EMAILS`
  - their email is in `_meta/platform.allowedEmails` in Firestore, or `_meta/platform.signupMode` is `"open"`
  - they are a member of an *institution* organization (i.e. someone invited them)
  - their email is in `PLATFORM_ADMIN_EMAILS`
- On first sign-in every user gets a **personal organization** with one course, "My tests".
  Tests belong to a course, and access to a test is decided by the course: organization
  owners and admins see every course in their organization; instructors and assistants see
  the courses they are staff on. Rules live in `src/lib/permissions.ts`.
- Every server action verifies the Firebase ID token, the signup gate and course access.
  The only exceptions are viewing and accepting an invite, which need just a verified
  email (`withVerifiedUser`), because joining an institution is what grants access.
- **Institutions** are created by platform admins (or anyone, once signup is `open`).
  Owners and admins invite people from Settings → Members: the app shows a one-time link
  (`/invite/<token>`) to send yourself. It works only for the invited email, once, for
  14 days; Firestore stores only a hash of the token. Admins can't create, change or
  remove owners, and an organization always keeps at least one owner. Course staff
  (instructors, assistants) are managed in Settings → Courses.
- With several organizations, the navbar's organization switcher picks which one the
  library and generate form show; the choice is remembered.
- Each user can generate at most `DAILY_QUESTION_LIMIT` questions per day (UTC). Failed
  generations are refunded.
- Firestore and Storage security rules deny all browser access; only the server reads data
  (scanned sheets are served to professors through a server action).

In production the allow-list lives in App Hosting secrets (the repo is public):

```bash
firebase apphosting:secrets:set allowed_emails        # comma-separated emails
firebase apphosting:secrets:set legacy_owner_email
firebase apphosting:secrets:set platform_admin_emails  # comma-separated emails
```

Changing a secret takes effect on the next rollout (push to `main`, or
`firebase apphosting:rollouts:create testmaker --git-branch main`).

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server (Turbopack) |
| `npm run build` / `npm start` | Production build / serve |
| `npm run lint` / `npm run typecheck` | ESLint / `tsc --noEmit` |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | End-to-end tests (Playwright + Firebase emulators, needs Java) |
| `npm run emulators` | Start the Auth, Firestore and Storage emulators |
| `npm run genkit:dev` | Genkit developer UI for the AI flow |
| `npx tsx test-models.ts` | Smoke-test each configured model with real API keys |
| `npm run migrate:step1 -- --project=<id>` | Organizations migration (dry run; add `--apply`) |
| `npm run loadtest:exam -- --students=N` | Simulate N students taking an exam at once (emulator only) |

The end-to-end suite runs against a `demo-testmaker` emulator project with a deterministic
fake LLM (`TESTMAKER_FAKE_AI=1`, ignored when `NODE_ENV=production`), so it never touches
production data or spends API credits. First run: `npx playwright install chromium`.

## How it works

- **Upload**: PDF, `.pptx`, `.docx`, `.xlsx`, `.txt`, `.md` and `.csv` are parsed in the
  browser (`src/lib/document-parser.ts`), or paste text directly (max 400k characters).
  PowerPoint slides are read in presentation order with their speaker notes and marked
  `--- Slide N ---`; PDFs are read with pdf.js (loaded only when a PDF is picked) and
  marked `--- Page N ---`. Scanned PDFs (images, no text) get a clear message: text
  recognition isn't supported yet.
- **Generate**:
  - The document is split into ~40k-character chunks.
  - Questions are spread across chunks by length and across the selected models.
  - Each batch is one call to `generateQuestionBatch` (`src/app/actions/generate.ts`), which
    validates the request and checks the quota. It then runs a single Genkit prompt
    (`src/ai/flows/generate-question-set.ts`) that writes question, answer, distractors,
    explanation and a verbatim source quote together.
  - Output is cleaned in `src/ai/normalize.ts`: bad options are dropped and quotes that
    aren't really in the document are discarded.
  - Near-duplicate questions from different models are removed (`src/lib/generation.ts`).
- **Save strategies**
  - *New Version*: creates the test, or archives the current questions and bumps the version.
  - *Append*: adds questions to an existing test.
  - *Re-create*: replaces a test and clears its history.
- **Courses**: the library groups tests by course. Create, rename, archive and delete
  courses (a course must be empty to delete it; the personal "My tests" course can't be
  removed), choose the course when generating, and move tests between courses with their
  history.
- **Settings** (`/settings`): your preferred AI models; organization settings (name,
  allowed AI models, default difficulty, AI instructions, whether instructors can create
  courses, whether assistants can edit) with **locks** that stop courses from overriding a
  setting; and per-course overrides. Every setting is defined once in
  `src/lib/settings/registry.ts` and resolved as *default → organization → course*
  (`src/lib/settings/resolve.ts`). The server enforces them: generation rejects models
  the organization hasn't enabled and adds the organization's and course's instructions
  to the prompt.
- **Questions about figures in documents** (PDF and PowerPoint; *Use figures from the document*,
  on by default when figures are found): the browser finds the pictures, from each PDF page's
  operator list (cut out of the rendered page) or each slide's own image relationships
  (`extractPdfFigures` / `extractPptxFigures` in `src/lib/document-parser.ts`). It drops icons
  (< 120 px), backgrounds (> 70 % of the page) and anything on 3+ pages (logos), keeps up to 12
  (`src/lib/figures.ts`), and shows them as a strip. Each generation batch gets the figures on its
  pages (each figure to one batch only) as images; the AI may write up to about a third of the
  questions about a figure (`figureId` + a description), one per figure. After saving, each used
  figure is uploaded as that question's image; if that fails, the question is removed. Only the
  professor's material goes to the AI.
- **Images on questions** (*Edit & review* → *Add image*: choose, paste or drop; *Replace*,
  *Remove*, optional description for screen readers): one PNG/JPEG/WebP/GIF per question (no SVG),
  up to 10 MB chosen, scaled in the browser to 1600 px (`src/lib/image-upload.ts`); the server
  checks the file's real type and size. Stored in Cloud Storage at
  `question-images/{testId}/{id}.{ext}` with a random download token: a private, unguessable link
  given only to people who can see the question (`src/server/images-store.ts`). Assigning copies
  images to `assignment-images/{assignmentId}/…` with their own links, so replacing a test's image
  never changes an exam. Shown in the editor, *Take test*, online exams and practice (tap to
  enlarge); printed in print/PDF and paper booklets; embedded in Word; linked in GIFT; noted as
  "[Image: …]" in keys; left out of Aiken. Deleted with the test or assignment. Save is disabled
  while an image uploads.
- **Open questions** (*Short answer* and *Essay* in Question types): the student writes the
  answer. The question keeps a **model answer** (stored in `correctAnswer`, no distractors) and a
  **rubric** (`rubric: [{ id, description, points }]`, up to 8 lines) whose points are the
  question's points. The AI writes both (1–2 rubric lines for short answers, 2–4 for essays; a
  missing rubric becomes "Matches the model answer"). *Edit & review* edits the model answer and
  rubric; *Take test* gives a text box and shows the model answer after submitting (not scored).
  Print/Word leave writing lines and put the model answer and rubric in the key; GIFT exports
  them as Moodle essays; Aiken (multiple choice only) leaves them out. They're assigned in
  exams like any other question (see *Grading written answers*).
- **Points and tags**: every question is worth points (default 1; new questions get the
  course's *Default points per question* setting) and has topic tags (the AI suggests 1–3;
  edit them freely). The review header shows the total, *Take test* scores by points, and
  print/Word/text exports show each question's points and the total. GIFT and Aiken have
  no per-question mark, so set points in Moodle.
- **Student view** (`src/lib/student-view.ts`): `toStudentQuestion()` strips the answer,
  explanation, quote, tags, difficulty and model. Anything sent to students must use it.
- **Assignments (online exams)**: from a saved test choose *Assign online*. The assignment is a
  frozen copy of the test's current questions (later edits don't change it), with an optional
  window (opens/closes), time limit, question shuffling, and when students see results.
  Each gets a join link and an 8-character code (no 0/O/1/I/L). Manage them under
  *Assignments* in the navbar. Course/organization settings set the defaults. Students
  take them at `/take/<code>` (or type the code at `/take`).
- **Taking an exam (students, no account)**: name + student ID, one attempt per ID
  (compared ignoring case and spaces). The browser keeps a secret attempt token
  (`<assignment>.<attempt>.<secret>`; only a hash of the secret is stored), so a refresh or a
  closed tab resumes the attempt on that device. Answers autosave; the server rejects them
  after the deadline (+30 s grace) or once the exam is closed, and then submits what was
  saved. Grading happens on the server; students see their score (and, if allowed, correct
  answers and explanations) according to the assignment's results policy. Student actions
  (`src/app/actions/take.ts`) never use Firebase Auth or the professor signup gate, and
  only ever touch the one assignment or attempt they name.
- **Student sign-in (Google)**: a course setting (*How students identify themselves*, lockable by
  the organization, changeable per exam until someone starts) chooses between typed name + ID and
  **Google sign-in**. With Google, the organization's *Student email domains* (e.g. `school.edu`;
  empty = any account) are copied onto the assignment and checked on the server against the
  verified email; the student ID can still be asked (*Ask signed-in students for their student
  ID*). There's one attempt per Google account, and signing in again on another device resumes it
  (the old device's session ends). Students sign in through a separate, in-memory Firebase Auth
  instance (`src/lib/student-auth.ts`), so it never touches a professor's session and nothing
  stays signed in on shared computers; the ID token is used once, to join. Student accounts never
  pass the professor signup gate. The gradebook and CSV show the verified email. Plan:
  [docs/plans/step-4-student-sign-in.md](docs/plans/step-4-student-sign-in.md).
- **School sign-in (SSO)**: institution owners and admins connect their own identity provider
  (OpenID Connect or SAML) in Settings → Organization → *School sign-in*; the page shows the
  redirect/ACS URL and SP entity ID for the school's IT. The provider is registered in Firebase
  Auth (Identity Platform) as `oidc.t-…` / `saml.t-…`; an OIDC client secret goes to Firebase only.
  Config copy: `orgs/{id}/config/sso`, plus `orgs/{id}.studentSso` when it's usable. Professors
  then pick *School sign-in* as the identity method; the provider is copied onto the exam and the
  server only accepts accounts from it (students without an email from the school are asked
  for their ID). **Requires upgrading the project to Identity Platform** (paid beyond 50 SSO
  users a month); until then saving shows a warning. The Auth emulator can't register
  providers, so tests skip that step but sign in through the emulator's pop-up.
- **Grading written answers** (gradebook → *Grade written answers (N)*): one question at a time
  across students, names hidden by default (*Show names*), only ungraded answers by default. Each
  rubric line gets 0 up to its points (*Full* fills it in), plus an optional comment for the
  student; *Give 0 to blank answers* handles empty ones (never paper). Grades are stored per
  attempt as `manual[qid] = { criteria, points, comment, gradedBy, gradedAt }` and folded into the
  score by `gradeAttempt`; until then the question is *pending* (`grade.pending`): the gradebook
  shows "N to grade", the CSV a *To grade* column, and students "Your professor is still grading".
  Students then see rubric points and the comment. Online, answers autosave as students type; in
  practice mode *Check* saves the answer and shows the model answer. On paper, written questions
  have no bubbles ("write in booklet"), booklets get writing lines, typed answers skip them, and
  hand grades survive re-entering or re-scanning the sheet. Item analysis uses the share of points
  on graded answers; KR-20 counts choice questions only.
- **AI grading suggestions** (organization setting *AI grading suggestions*, **off by default**;
  owners/admins turn it on): on *Grade written answers*, *Suggest scores* sends one question's
  ungraded online answers (up to 40 per click, 8 per AI request) to the AI with the question, model
  answer and rubric, under opaque keys ("A1", "A2"): never names, IDs or emails
  (`src/ai/flows/suggest-grades.ts`, `src/server/ai-grading-repo.ts`). Each answer gets points per
  rubric line (clamped to the rubric, in halves), a one-line reason per line and a suggested
  comment, stored as `attempt.aiSuggestion[qid]` (professors only). Cards are pre-filled with the
  suggestion and its reasons; the professor edits and saves, or *Accept N suggestions* saves them
  as they are. A suggestion is never a grade until saved. Cost guard: 400 suggested answers per
  professor per day (`usage/{uid}_{day}.gradingSuggestions`). The prompt treats answers as content,
  not instructions (a "give me full marks" answer doesn't work, and the professor reviews anyway).
- **Item analysis** (gradebook → *Questions*, online and paper exams; `src/lib/item-analysis.ts`):
  per question, **difficulty** (share right), **discrimination** (top 27% minus bottom 27% of
  total scores) and how many chose each option (overall, top and bottom groups), plus the exam's
  mean, median and **KR-20 reliability**. Flags: very hard/easy, low or negative discrimination,
  a wrong option chosen by more top students than the key (often a wrong key), unused wrong
  options. Discrimination, reliability and their flags need 10+ submissions. *Regrade* is one
  click away. Plan: [docs/plans/step-5-open-questions.md](docs/plans/step-5-open-questions.md).
- **Practice mode** (per assignment, *Mode* in the Assign dialog): students tap *Check* after each
  answer, retry until it's right (an option already tried can't be checked again), and then see
  the explanation (if *Show correct answers* is on; then *Show answer* is also offered after a
  wrong try). The **first try is the graded answer**; later tries are kept in
  `attempt.practice[qid] = { tries, solved, revealed, wrong }`, updated in a transaction. The
  answer key stays on the server: a verdict is sent only after the try is saved, the correct
  answer only once the question is over. The gradebook shows tries per question (cell tooltip)
  and the CSV a *Tries* column. Plan: [docs/plans/practice-mode.md](docs/plans/practice-mode.md).
- **Several attempts (practice only)**: *Attempts per student* (1, 2, 3, 5, unlimited) and
  *Score that counts* (highest, last, average) appear when *Mode* is Practice; exams and paper
  always have one. After submitting, students see *Try again* ("Attempt 2 of 3"): a fresh attempt
  with its own time limit and order. Attempt 1 keeps its id; attempt n is `<first id>-n`
  (`retry: true`, `baseAttemptId`, `attemptNumber`), made with `create()` in a transaction, and
  the first attempt holds `latestAttempt` and `extraAttempts`. The gradebook shows one row per
  student with the counting score, "2 of 3 attempts" and each attempt's score; *Give another
  attempt* (+) adds one try; *Reset* deletes all of a student's attempts. Student counts and the
  student limit count students, not attempts. Plan: [docs/plans/multiple-attempts.md](docs/plans/multiple-attempts.md).
- **After a deploy**, a page opened earlier calls server actions the new version no longer has;
  instead of spinning, TestMaker shows "TestMaker was just updated. Reload the page"
  (`src/lib/app-updated.ts`, `UpdateBanner`). The Inter font is bundled
  (`@fontsource-variable/inter` via `next/font/local`), so builds never download fonts.
- **Gradebook** (on each assignment page): one row per student with status, score, % and time,
  and per question ✓/✗/– plus the % of students who got it right. Professors can:
  - **regrade** a question (accept extra options, or give everyone full credit); all
    submitted grades are recalculated and the change is logged on the assignment;
  - give a student **extra time** (it outlasts the closing time, but not *Close now*);
  - **reset** an attempt so the student can start again (switched device, or someone used
    their ID);
  - **release or hide results**;
  - **export CSV** (UTF-8 with BOM for Excel; formula-like text is neutralised).
  Opening the gradebook submits attempts whose time is up.
- **Built for a whole class at once**: students only ever write to their own attempt
  document (no shared counters; started/submitted counts are counted from the attempts), so
  joins and submissions never queue on one document. `npm run loadtest:exam -- --students=300`
  simulates a class against the Firestore emulator (300 and 1,000 students: 0 failures).
  Guards: a per-assignment *maximum students* (default 200), generous per-IP rate limits on
  student actions (per server instance, best-effort: schools often share one IP), and up to
  10 App Hosting instances. Each time a student leaves the exam page is counted and shown in
  the gradebook/CSV as *Left page*: information only, it can't prove or prevent cheating.
- **Paper exams**: in *Assign*, choose *Paper* (the course setting *How exams are given* can allow
  online, paper or both). A paper assignment is a frozen copy like an online one, with 1–4
  versions (A–D) whose question and option order come from a per-assignment seed, so a reprint is
  always identical. Its page prints question booklets (a "Version X" header on every page), bubble
  **answer sheets** pre-marked with their version, and answer keys, all as one document for
  Letter or A4. The sheet (`src/lib/paper-sheet.ts`) is a fixed 190 × 255 mm layout with corner
  markers, a code strip (version + a check of the assignment) and a student-ID grid of A–Z and
  0–9 (or digits only, which leaves room for 100 questions instead of 75). The professor then
  **types each student's answers** (`ABD-C…`, with a live score preview); they're stored as
  ordinary attempts (`source: "paper"`, `variant`), so grading, regrade, item % and CSV work
  unchanged. Re-entering a student ID asks before replacing ([plan](docs/plans/step-3-paper-exams.md)).
- **Scanning paper sheets**: on the paper exam page, drop phone photos or a scanner PDF (one
  sheet per page). Sheets are read **in the browser** (`src/lib/omr.ts`, plain TypeScript, no AI):
  it finds the four corner squares with a local threshold, maps the sheet through a homography
  (tilted, upside-down and sideways photos work), reads the code strip for the version (a sheet
  from another exam is caught), and measures each bubble against the paper right around it, so
  uneven light doesn't matter. Two marks, faint marks and unreadable ID characters are flagged,
  never guessed. The review table shows ID, version and answers (all editable) with a score
  preview; *Check* shows the photo with the counted answers circled. Saved sheets become
  attempts with `entry: "scan"`, and a downscaled JPEG is stored in Cloud Storage
  (`paper-scans/{assignment}/{attempt}.jpg`, server-only) so the professor can *View scan* from
  the gradebook. Images are deleted with the attempt or the assignment.
- **Class list (paper exams, optional)**: paste "ID, name" lines (or "name, ID"; tab or
  semicolon separated works; IDs must contain a digit). Names then fill in from the student ID
  (typed or scanned), an ID that isn't on the list is flagged before saving (usually a misread
  or mistyped ID), and the gradebook lists who has no answers yet. Stored at
  `assignments/{id}/meta/classList`. The gradebook also shows the **average per version**, to
  spot a version that turned out harder.
- **Review**:
  - *Edit & review* mode shows the answer key, explanations and quotes. Edits, deletes and
    re-ordering are saved per question.
  - *Take test* mode hides the answers until you submit.
  - *History* lists archived versions and restores any of them. The current version is
    archived first, so nothing is lost.
- **Export**:
  - Print/PDF, Word (.docx) and plain text, each with up to four shuffled versions (A–D)
    and an answer key per version.
  - Moodle GIFT and Aiken formats for LMS import.

### Data model

```
users/{uid}                                  email, personalOrgId, defaultCourseId, …
orgs/{orgId}                                 name, kind ("personal" | "institution"), settings
orgs/{orgId}/members/{uid}                   uid, email, orgKind, role (owner | admin | instructor | assistant)
courses/{courseId}                           orgId, name, staff {uid: role}, staffUids, settings
tests/{testId}                               ownerId, orgId, courseId, name, nameKey, version, questionCount, …
tests/{testId}/questions/{questionId}        question fields + position
tests/{testId}/versions/v{n}                 archived version metadata
tests/{testId}/versions/v{n}/questions/{id}  archived questions
invites/{sha256(token)}                      orgId, email, role, expiresAt, acceptedAt?, revokedAt?
usage/{uid}_{yyyy-mm-dd}                     daily question count
assignments/{id}                             options (incl. identity, allowedDomains), delivery (online | paper), paper {versions, idLength, idCharset, seed}, status, joinCode, testVersion, ...
assignments/{id}/questions/{qid}             frozen questions (incl. answer key; server-only)
assignments/{id}/meta/classList              entries [{id, name}] (paper exams, optional)
assignments/{id}/attempts/{attemptId}        tokenHash, student name/ID (+ uid, email with sign-in), deadline, order, answers, grade (paper: source, variant, entry, letters)
joinCodes/{code}                             assignmentId
Storage: paper-scans/{assignmentId}/{attemptId}.jpg   scanned answer sheet (paper exams)
Storage: question-images/{testId}/{id}.{ext}, assignment-images/{assignmentId}/{id}.{ext}   question images
orgs/{orgId}/config/sso                      school sign-in config (no secrets)
_meta/platform                               signupMode, allowedEmails
```

Questions live in subcollections, so tests aren't limited by Firestore's 1 MB document size,
and editing one question never overwrites another.

Deploy rule and index changes with `firebase deploy --only firestore:rules,firestore:indexes,storage`.

### Migrating to organizations (step 1)

Existing data needs personal organizations and courses. The app creates them lazily on each
user's next sign-in, but you can migrate everyone at once. Run this **before** deploying,
after deploying the indexes:

```bash
gcloud firestore export gs://<bucket>/backups/pre-step1   # backup
npm run migrate:step1 -- --project=testmaker-3fa6b            # dry run: shows what would change
npm run migrate:step1 -- --project=testmaker-3fa6b --apply
```

The script only adds documents and fields, and running it again does nothing new.
See [docs/plans/step-1-foundation.md](docs/plans/step-1-foundation.md) for the full plan.
