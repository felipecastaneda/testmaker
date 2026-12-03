# Step 5: Open-ended questions, AI-assisted grading, item analysis

Status: built (2026-12-03): parts 1–4 · Written 2026-12-03 · Builds on steps 2–4 (online and paper exams, gradebook, practice mode)

## Goal

Today every question is multiple choice or true/false, so grading is automatic. Professors also
want questions where students **write** the answer, and help grading them without giving up
control:

1. **Open questions** in tests: *short answer* (a sentence or two) and *essay* (longer, graded with
   a rubric). The AI can write them, with a model answer and a rubric.
2. **Students answer them** online (and on paper), and those questions wait for grading.
3. **Grading by question, across students**, which is faster and fairer than grading student by
   student. Optionally the **AI suggests** a score per rubric criterion with a short reason; the
   professor accepts or adjusts. **The professor always makes the final call.**
4. **Item analysis** for every exam: how hard each question was, whether it separates strong and
   weak students, and which wrong options attracted students, with flags for questions that look
   broken (a common cause: a wrong answer key).

### Out of scope for step 5

Handwriting recognition on paper scans (open answers on paper are graded by looking at the
sheet), plagiarism detection, partial credit on multiple choice, LTI/LMS (step 6).

---

## Principles

1. **The professor decides every open-question score.** AI output is a suggestion, shown with its
   reasoning, never a grade until someone accepts it.
2. **Rubrics make grading consistent.** A rubric is a list of criteria with points (e.g. "names
   the two reactants, 2 pts"). Short answers can use a single criterion: "matches the model
   answer".
3. **Minimal data to the AI.** If AI suggestions are on, only the question, rubric, model answer
   and the answer text are sent: never the student's name, ID or email.
4. **Existing behaviour doesn't change.** Multiple choice and true/false stay auto-graded; a test
   without open questions works exactly as today.

---

## Data model (additions)

```
QuestionData
  type: "multiple_choice" | "true_false" | "short_answer" | "essay"
  modelAnswer?: string                  // open questions: what a full-marks answer says
  rubric?: { id, description, points }[]  // open questions; points add up to the question's points
  maxLength?: number                    // characters (default 500 short answer, 5000 essay)

attempts/{attemptId}
  answers[qid]: string                  // open questions: the text written
  grade.perQuestion[qid]: { correct, points, status: "auto" | "pending" | "graded",
                            criteria?: { [criterionId]: points }, comment?: string,
                            gradedBy?, gradedAt?, ai?: { suggested: {...}, reasons: {...}, model } }
  grade.pending: number                 // open questions not graded yet
```

`gradeAttempt` keeps grading choice questions automatically and marks open ones *pending*. An
attempt's score is final only when nothing is pending.

## Professor flow

- **Generate:** a new question-type option, *Open questions*. The AI writes the question, a model
  answer and a 2–4 criterion rubric from the document (with the supporting quote, as today).
- **Edit:** model answer and rubric are editable in *Edit & review*.
- **Grade (new tab on an assignment):** pick a question → each student's answer in turn (names
  hidden by default to reduce bias) → tick rubric criteria / enter points, optional comment →
  next. With AI suggestions on: *Suggest scores* for that question pre-fills each answer with
  suggested criteria and a one-line reason; *Accept* or change, one by one or *Accept all
  shown*.
- **Gradebook:** open questions show *pending* until graded; the score shows "12 / 20 + 2
  pending". CSV gets the per-question points as today.

## Student flow

- **Online:** a text box (with a character counter) instead of options; autosaves like answers.
- **Results:** while anything is pending, students see "Your professor is still grading some
  answers"; once graded (and released), they see points per criterion and the comment.
- **Practice mode:** *Check* on an open question shows the model answer to compare with; it
  stays *pending* for the professor.
- **Paper:** booklets print open questions with lines to write on; the bubble sheet covers choice
  questions only; open answers are graded from the stored scan or the paper itself, in the same
  grading view.

## Item analysis (every exam, online and paper)

Per question, from submitted attempts: **difficulty** (% correct, or average % of points for open
questions), **discrimination** (how much better the top 27% did than the bottom 27%), and the
**choice distribution** per option. Flags: *very hard* (< 20%), *very easy* (> 95%), *negative
discrimination* (strong students got it wrong more often: often a wrong key), *an unchosen
distractor*. Links straight to regrade.

---

## Delivery: four parts (one PR each)

| Part | Content |
|---|---|
| 1 | **Item analysis** for existing exams (no new question types needed, useful immediately): stats panel per assignment, flags, link to regrade. |
| 2 | **Open questions in tests**: types, model answer, rubric; AI generation; editing; print/Word/GIFT exports; *Take test* self mode. |
| 3 | **Open questions in exams + manual grading**: text answers online and on paper, pending status, grading view by question with rubric, results with feedback, CSV. |
| 4 | **AI-suggested grading**: suggestions per rubric criterion with reasons, accept/adjust, setting to turn on, privacy as above, cost guard. |

---

## Decisions (2026-12-03)

1. **Question kinds:** both short answer and essay (with rubric).
2. **AI grading suggestions:** an organization setting, **off by default**; an owner or admin turns
   it on. Only answer text is sent, never names, IDs or emails.
3. **Paper exams** may include open questions, graded by hand (from the scan or the paper) in the
   same grading view.
4. **Order:** item analysis first (part 1).
