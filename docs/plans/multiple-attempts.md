# Multiple attempts per student

Status: built 2026-12-03 · Written 2026-12-03 · One PR · Builds on step 2 (online exams)

## Goal

Today every online assignment allows **one attempt per student** (fixed; a professor can only *Reset* a
student, which deletes their work). For **practice** assignments, professors want to choose how many
tries students get, and which one counts. **Exams stay at one attempt.**

### Out of scope

Exam-mode assignments (always one attempt), paper exams (one sheet per student, as now),
different questions per attempt (question banks),
LMS grade sync.

---

## Settings (Practice mode only; shown when *Mode* is Practice, editable later)

| Setting | Values | Default |
|---|---|---|
| **Attempts per student** | 1, 2, 3, 5, unlimited | 1 (today's behaviour) |
| **Score that counts** | Highest · Last · Average | Highest |

Raising the number later gives everyone more tries; lowering it never deletes attempts already
made, it only stops new ones.

## For students

- After submitting, while attempts remain: their result for that attempt (per the results rules)
  and a **Try again** button: "Attempt 2 of 3". Unlimited shows "Attempt 4".
- Each attempt is a fresh start: empty answers, its own time limit, question and option order
  shuffled again (so a retry isn't a memory test of positions).
- An unfinished attempt is resumed as today; a new one can only start after submitting the last.
- The exam's window still applies: once it closes, no new attempts.
- With sign-in (Google/school), attempts follow the account on any device; with name + student ID,
  the same ID continues on the device, as today.

## For professors

- **Gradebook:** one row per student with the **score that counts**, how many attempts they used
  ("2 of 3"), and an expandable list of every attempt (score, time, answers). Regrades, extra time
  and written-answer grading apply to each attempt; the counting score updates automatically.
- **Give another attempt** (per student) replaces most uses of *Reset*: it adds one try without
  deleting anything. *Reset* still exists for "start over from scratch".
- **CSV:** the counting score, attempts used, and each attempt's score ("60; 80; 75").
- **Item analysis** uses the score that counts (one attempt per student, so a student who tried
  three times isn't counted three times).
- **Student limit** (*Maximum students*) still counts students, not attempts.

## How it's stored

```
assignments/{id}
  maxAttempts: number | null        // null = unlimited; missing = 1 (existing exams)
  attemptScoring: "highest" | "last" | "average"

assignments/{id}/attempts/{attemptId}
  attemptNumber: 1, 2, …            // missing = 1 (existing attempts)
  // attempt 1 keeps today's id (sha256(assignment:student)); attempt n is "<that id>-n",
  // created with create() so two clicks can't make the same attempt twice
assignments/{id}/attempts/{firstAttemptId}.extraAttempts   // granted by "Give another attempt"
```

Existing exams and attempts keep working unchanged (one attempt, attempt number 1).

## Tests

Unit: counting score (highest/last/average, with pending written answers), attempt limits
including extra grants and unlimited, result visibility between attempts. End-to-end: assign with
2 attempts and "highest"; a student submits, sees *Try again*, retries with a better score; the
gradebook shows "2 of 2" and the higher score; no third attempt; *Give another attempt* allows one
more; CSV columns.

---

## Decisions (2026-12-03)

1. **Practice only.** *Attempts per student* and *Score that counts* appear only for Practice-mode
   assignments. Exams always allow one attempt, as today (switching an assignment from Practice
   to Exam sets it back to one attempt).
2. **Score that counts:** a setting per practice assignment; default **Highest**.
3. **Correct answers:** practice already shows the answer and explanation after each question,
   so nothing changes between attempts.
4. **No waiting time** between attempts.
