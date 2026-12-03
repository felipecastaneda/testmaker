import { describe, expect, it } from "vitest";
import { allowedAttempts, nthAttemptId, attemptLabel, countingAttempt, scoringOf } from "@/lib/attempts";
import { attemptInProgress, gradebookCsv, studentRows, type GradebookAttempt } from "@/lib/gradebook";
import type { AssignmentSummary } from "@/lib/types";

const a = (n: number, earned: number | null, possible = 10) => ({
  attemptNumber: n,
  status: earned !== null ? ("submitted" as const) : ("in_progress" as const),
  grade: earned === null ? null : { earned, possible, perQuestion: {} },
});

describe("attempt limits", () => {
  it("exams always allow one; practice uses the setting plus extra grants", () => {
    expect(allowedAttempts({ mode: "exam", maxAttempts: 5 })).toBe(1);
    expect(allowedAttempts({ mode: "practice" })).toBe(1);
    expect(allowedAttempts({ mode: "practice", maxAttempts: 3 })).toBe(3);
    expect(allowedAttempts({ mode: "practice", maxAttempts: 3 }, 2)).toBe(5);
    expect(allowedAttempts({ mode: "practice", maxAttempts: null })).toBe(Infinity);
  });

  it("names attempts", () => {
    expect(nthAttemptId("abc", 1)).toBe("abc");
    expect(nthAttemptId("abc", 3)).toBe("abc-3");
    expect(attemptLabel(2, 3)).toBe("Attempt 2 of 3");
    expect(attemptLabel(4, Infinity)).toBe("Attempt 4");
    expect(scoringOf(undefined)).toBe("highest");
    expect(scoringOf("average")).toBe("average");
  });
});

describe("the score that counts", () => {
  const tries = [a(1, 4), a(2, 9), a(3, 6), a(4, null)];
  it("highest, last or average of submitted attempts", () => {
    expect(countingAttempt(tries, "highest").attemptNumber).toBe(2);
    expect(countingAttempt(tries, "last").attemptNumber).toBe(3);
    const avg = countingAttempt(tries, "average");
    expect(avg.attemptNumber).toBe(3);
    expect(avg.grade!.earned).toBeCloseTo(6.33, 2);
  });

  it("is the attempt in progress when nothing is submitted yet", () => {
    expect(countingAttempt([a(1, null)], "highest").attemptNumber).toBe(1);
  });
});

describe("gradebook rows with several attempts", () => {
  const row = (id: string, base: string, n: number, earned: number | null): GradebookAttempt => ({
    id,
    studentName: base === "a" ? "Ana" : "Bea",
    studentId: "A1",
    status: earned === null ? "in_progress" : "submitted",
    startedAt: "2026-12-01T10:00:00.000Z",
    submittedAt: earned === null ? null : "2026-12-01T10:10:00.000Z",
    submittedBy: earned === null ? null : "student",
    deadline: null,
    extended: false,
    answers: {},
    grade: earned === null ? null : { earned, possible: 10, perQuestion: {} },
    focusLosses: 0,
    tries: {},
    aiSuggestions: {},
    email: null,
    source: "online",
    variant: null,
    entry: null,
    hasScan: false,
    attemptNumber: n,
    baseId: base,
    extraAttempts: base === id ? 1 : 0,
  });
  const all = [row("b", "b", 1, 6), row("a", "a", 1, 4), row("a-2", "a", 2, 9), row("a-3", "a", 3, null)];

  it("one row per student: the counting attempt with the whole history", () => {
    const rows = studentRows(all, "highest");
    expect(rows).toHaveLength(2);
    const ana = rows.find((r) => r.baseId === "a")!;
    expect(ana.id).toBe("a-2");
    expect(ana.extraAttempts).toBe(1); // from the first attempt
    expect(ana.history!.map((h) => h.attemptNumber)).toEqual([1, 2, 3]);
    expect(attemptInProgress(ana)).toBe("a-3");
    expect(studentRows(all, "last").find((r) => r.baseId === "a")!.id).toBe("a-2");
  });

  it("CSV lists attempts used and each score", () => {
    const rows = studentRows(all, "highest");
    const view = {
      assignment: { mode: "practice", maxAttempts: 3, identity: "name_and_id" } as AssignmentSummary,
      questions: [],
      attempts: rows,
      allAttempts: all,
      classList: [],
      aiGrading: false,
    };
    const lines = gradebookCsv(view).replace(/^﻿/, "").trimEnd().split("\r\n");
    const header = lines[0].split(",");
    expect(header).toContain("Attempts");
    const ana = lines.find((l) => l.startsWith("Ana"))!;
    expect(ana).toContain(`3,"40; 90; in progress"`);
  });
});
