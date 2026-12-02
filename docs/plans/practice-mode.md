# Practice mode (immediate feedback)

Status: built (2026-12-02) · Written 2026-12-02 · Builds on step 2 (online exams)

## Goal

Students practising want to know right away whether they understood. A professor can assign a
test in **Practice** mode: after each answer the student taps **Check**, sees whether it's right,
can **try again** until they get it, and then sees the explanation.

## Decisions (2026-12-02)

1. **Retries: unlimited.** A wrong answer can be changed and checked again until it's right. The
   **first try is what counts** for the score, so the gradebook still shows real understanding.
2. **Per assignment.** A *Mode* choice in the Assign dialog: **Exam** (today) or **Practice**.
   Not a course setting for now.

## How it works

- **Exam mode is unchanged:** nothing is revealed before results are released.
- **Practice mode, per question:**
  1. The student picks an option and taps **Check**.
  2. The server records the try. The **first try** becomes the graded answer, and later tries
     never change it.
  3. **Wrong:** "Not quite, try again." That option is marked wrong and the correct answer is
     **not** revealed (that would defeat retrying). After a wrong try, **Show answer** reveals
     the answer and ends the question.
  4. **Right (or revealed):** the question locks and shows the correct answer, plus the
     explanation if *Show correct answers and explanations* is on.
- **The answer key stays on the server.** The browser learns whether a try was right only after
  that try is saved, and the explanation only once the question is solved or revealed.
- **Regrades apply:** options a professor accepted in a regrade also count as right when checking.
- **Submitting, deadlines, time limits and results release** work as in Exam mode. For practice,
  "Right after they submit" is the natural default.
- **Gradebook:** a *Practice* badge on the assignment; per question, first-try ✓/✗ as now, plus
  how many tries it took (in the cell's tooltip), and a total *Tries* column in the CSV.

## Data model

```
assignments/{id}
  mode: "exam" | "practice"            // missing = "exam"
assignments/{id}/attempts/{attemptId}
  answers: { [qid]: option }           // first try (graded), as today
  practice: { [qid]: { tries, solved, revealed, wrong: [options] } }
```

## Delivery

One PR, together with two fixes found in the first real test run:

- **Builds no longer download fonts.** App Hosting builds failed twice because the build machine
  couldn't fetch Inter from Google Fonts. The font files are bundled with the app instead.
- **"TestMaker was updated: reload the page".** A page opened before a deploy calls server
  actions that no longer exist. Today it spins forever; it should say what to do (for students
  mid-exam too).
