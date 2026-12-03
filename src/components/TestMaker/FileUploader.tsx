"use client";

import React, { useEffect, useState } from "react";
import { Upload, FileText, X, AlertCircle, Sparkles, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { listTests } from "@/app/actions/tests";
import { useAuth } from "@/components/auth/AuthProvider";
import { useCourses } from "@/hooks/use-courses";
import { extractTextFromFile, SUPPORTED_EXTENSIONS } from "@/lib/document-parser";
import { extractFigures } from "@/lib/figure-extract";
import type { DocumentFigure } from "@/lib/figures";
import { MAX_DOCUMENT_CHARS } from "@/lib/generation";
import { AVAILABLE_MODELS } from "@/ai/models";
import type { DifficultySetting, QuestionType, SaveMode } from "@/lib/types";

export interface GenerateRequest {
  content: string;
  /** Course to save into; undefined means the user's default course. */
  courseId?: string;
  testName: string;
  saveMode: SaveMode;
  questionCount: number;
  recommendations: string;
  difficulty: DifficultySetting;
  questionTypes: QuestionType[];
  /** Models to use: the user's choice, limited to what the course's organization allows. */
  models: string[];
  /** Pictures from the uploaded PDF/PowerPoint that questions may be about (empty when off or none). */
  figures: DocumentFigure[];
}

interface FileUploaderProps {
  onContentReady: (request: GenerateRequest) => void;
  /** The user's model choice from the navbar. */
  selectedModels: string[];
}

const MIN_CONTENT_LENGTH = 50;

const DIFFICULTIES: { id: DifficultySetting; label: string }[] = [
  { id: "mixed", label: "Mixed" },
  { id: "easy", label: "Easy" },
  { id: "medium", label: "Medium" },
  { id: "hard", label: "Hard" },
];

const QUESTION_TYPES: { id: QuestionType; label: string }[] = [
  { id: "multiple_choice", label: "Multiple choice" },
  { id: "true_false", label: "True / False" },
  { id: "short_answer", label: "Short answer" },
  { id: "essay", label: "Essay" },
];

const SAVE_MODES: { id: SaveMode; label: string; help: string; activeClass: string }[] = [
  {
    id: "new_version",
    label: "New Version",
    help: "Saves under this name. If the test already exists, its current questions are archived and the version number goes up.",
    activeClass: "bg-primary text-white shadow-md",
  },
  {
    id: "append",
    label: "Append",
    help: "Adds these questions to the selected existing test.",
    activeClass: "bg-primary text-white shadow-md",
  },
  {
    id: "recreate",
    label: "Re-create",
    help: "Wipes the selected test (including archived versions) and replaces it with these questions.",
    activeClass: "bg-rose-500 text-white shadow-md",
  },
];

export function FileUploader({ onContentReady, selectedModels }: FileUploaderProps) {
  const [content, setContent] = useState("");
  const [testName, setTestName] = useState("");
  const [saveMode, setSaveMode] = useState<SaveMode>("new_version");
  const [questionCount, setQuestionCount] = useState(5);
  const [recommendations, setRecommendations] = useState("");
  const [existingTests, setExistingTests] = useState<{ name: string; courseId: string }[]>([]);
  const [pickedCourseId, setPickedCourseId] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [figures, setFigures] = useState<DocumentFigure[]>([]);
  const [useFigures, setUseFigures] = useState(true);
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [pickedDifficulty, setDifficulty] = useState<DifficultySetting | null>(null);
  const [questionTypes, setQuestionTypes] = useState<QuestionType[]>(["multiple_choice"]);
  const { callAction } = useAuth();
  const { overview, activeCourses } = useCourses();
  // Courses in the active organization the user can save into; the default course sorts first.
  const saveTargets = activeCourses.filter((c) => c.canEdit && !c.archived);
  const courseId = pickedCourseId ?? saveTargets[0]?.id;
  const orgName = (orgId: string) => overview?.orgs.find((o) => o.id === orgId)?.name;
  const multipleOrgs = new Set(saveTargets.map((c) => c.orgId)).size > 1;
  const course = saveTargets.find((c) => c.id === courseId);
  // Until the user picks one, use the course's default difficulty.
  const difficulty = pickedDifficulty ?? course?.generation.defaultDifficulty ?? "mixed";
  const allowedModels = course?.generation.allowedModels;
  const models = allowedModels ? selectedModels.filter((m) => allowedModels.includes(m)) : selectedModels;
  const modelLabel = (id: string) => AVAILABLE_MODELS.find((m) => m.id === id)?.label ?? id;
  const skippedModels = selectedModels.filter((m) => !models.includes(m));
  const existingTestNames = Array.from(
    new Set(existingTests.filter((t) => !courseId || t.courseId === courseId).map((t) => t.name))
  );

  useEffect(() => {
    let cancelled = false;
    callAction(listTests).then((result) => {
      if (cancelled || !result.success) return;
      setExistingTests(result.data?.map((t) => ({ name: t.name, courseId: t.courseId })) ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [callAction]);

  const toggleType = (type: QuestionType) => {
    setQuestionTypes((prev) => {
      if (prev.includes(type)) return prev.length > 1 ? prev.filter((t) => t !== type) : prev;
      return [...prev, type];
    });
  };

  const targetsExistingTest = saveMode === "append" || saveMode === "recreate";

  const handleModeChange = (mode: SaveMode) => {
    setSaveMode(mode);
    // A free-typed name rarely matches an existing test exactly; make the user pick one.
    if (mode !== "new_version" && !existingTestNames.includes(testName)) {
      setTestName("");
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    // Reset so selecting the same file again still fires onChange.
    input.value = "";
    if (!file) return;

    setParseError(null);
    setIsParsing(true);
    try {
      const text = await extractTextFromFile(file);
      if (!text.trim()) {
        throw new Error("No readable text was found in this file.");
      }
      setContent(text);
      // Figures are optional: a failure here never blocks generating from the text.
      setFigures(await extractFigures(file));
      setFileName(file.name);
      if (!testName && saveMode === "new_version") {
        setTestName(file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "));
      }
    } catch (error) {
      console.error("Failed to read file:", error);
      setParseError(error instanceof Error ? error.message : "Couldn't read this file.");
      setFileName(null);
    } finally {
      setIsParsing(false);
    }
  };

  const clearFile = () => {
    setFileName(null);
    setContent("");
    setParseError(null);
    setFigures([]);
  };

  const trimmedContent = content.trim();
  const missingTarget = targetsExistingTest && !testName;
  const tooLong = trimmedContent.length > MAX_DOCUMENT_CHARS;
  // Never fall back to another organization's course behind the user's back.
  const noSaveTarget = !!overview && saveTargets.length === 0;
  const canGenerate =
    trimmedContent.length >= MIN_CONTENT_LENGTH && !tooLong && !missingTarget && !isParsing && models.length > 0 && !noSaveTarget;

  const submit = () => {
    if (!canGenerate) return;
    onContentReady({
      content: trimmedContent,
      courseId,
      testName: testName.trim() || "Untitled Test",
      saveMode,
      questionCount,
      recommendations: recommendations.trim(),
      difficulty,
      questionTypes,
      models,
      figures: useFigures ? figures : [],
    });
  };

  const activeMode = SAVE_MODES.find((m) => m.id === saveMode)!;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <h2 className="text-xl font-semibold font-headline">1. Provide Test Name & Content</h2>
          <p className="text-sm text-muted-foreground">Give your test a title and upload your material</p>
        </div>

        <div className="space-y-3 p-4 bg-slate-50/50 rounded-2xl border border-slate-100">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-sm font-semibold text-slate-700">Save Strategy</span>
            <div role="radiogroup" aria-label="Save strategy" className="flex p-1 bg-white border border-slate-200 rounded-xl gap-1 shadow-sm w-full sm:w-auto">
              {SAVE_MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  role="radio"
                  aria-checked={saveMode === mode.id}
                  onClick={() => handleModeChange(mode.id)}
                  className={`flex-1 sm:flex-none px-2 sm:px-4 py-1.5 text-[10px] sm:text-xs font-bold rounded-lg transition-all ${saveMode === mode.id ? mode.activeClass : "text-slate-500 hover:text-slate-700"}`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>
          <p className="text-xs text-slate-500 italic">{activeMode.help}</p>
        </div>

        {saveTargets.length > 1 && (
          <div className="space-y-2">
            <label htmlFor="course" className="text-sm font-medium">
              Course
            </label>
            <select
              id="course"
              className="w-full p-3 rounded-lg border border-slate-200 focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all bg-white"
              value={courseId}
              onChange={(e) => {
                setPickedCourseId(e.target.value);
                setDifficulty(null);
                if (targetsExistingTest) setTestName("");
              }}
            >
              {saveTargets.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.code ? ` · ${c.code}` : ""}
                  {multipleOrgs ? ` (${orgName(c.orgId)})` : ""}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <label htmlFor="test-name" className="text-sm font-medium">
              {targetsExistingTest ? "Target Test" : "Test Name"}
            </label>
            {targetsExistingTest ? (
              <>
                <select
                  id="test-name"
                  className="w-full p-3 rounded-lg border border-slate-200 focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all bg-white disabled:opacity-60"
                  value={testName}
                  onChange={(e) => setTestName(e.target.value)}
                  disabled={existingTestNames.length === 0}
                >
                  <option value="">
                    {existingTestNames.length === 0 ? "No saved tests yet" : `Select a test to ${saveMode === "append" ? "append to" : "re-create"}...`}
                  </option>
                  {existingTestNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                {existingTestNames.length === 0 && (
                  <p className="text-xs text-amber-600">No existing tests found. Use &quot;New Version&quot; to create one.</p>
                )}
              </>
            ) : (
              <input
                id="test-name"
                type="text"
                placeholder="e.g., Biology Midterm 2026"
                className="w-full p-3 rounded-lg border border-slate-200 focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all"
                value={testName}
                onChange={(e) => setTestName(e.target.value)}
                maxLength={120}
              />
            )}
          </div>

          <div className="space-y-2 p-4 bg-primary/5 rounded-2xl border border-primary/10">
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-1">
                <label htmlFor="question-count" className="text-sm font-bold text-slate-800">
                  Exam Length
                </label>
                <p className="text-[11px] text-slate-500">How many questions should we generate?</p>
              </div>
              <div className="flex items-center gap-2 sm:gap-4">
                <input
                  id="question-count"
                  type="range"
                  min="1"
                  max="100"
                  value={questionCount}
                  onChange={(e) => setQuestionCount(parseInt(e.target.value, 10))}
                  className="w-24 sm:w-32 h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-primary"
                />
                <input
                  type="number"
                  aria-label="Number of questions"
                  min={1}
                  max={100}
                  value={questionCount}
                  onChange={(e) => {
                    const n = parseInt(e.target.value, 10);
                    if (Number.isFinite(n)) setQuestionCount(Math.min(100, Math.max(1, n)));
                  }}
                  className="bg-primary text-white font-bold px-1 py-1 rounded-lg text-xs sm:text-sm w-[3.25rem] text-center shadow-sm outline-none focus:ring-2 focus:ring-primary/40 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <span className="text-sm font-bold text-slate-800">Difficulty</span>
            <div role="radiogroup" aria-label="Difficulty" className="flex p-1 bg-white border border-slate-200 rounded-xl gap-1">
              {DIFFICULTIES.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  role="radio"
                  aria-checked={difficulty === d.id}
                  onClick={() => setDifficulty(d.id)}
                  className={`flex-1 px-2 py-1.5 text-xs font-bold rounded-lg transition-all ${difficulty === d.id ? "bg-primary text-white shadow" : "text-slate-500 hover:text-slate-700"}`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <span className="text-sm font-bold text-slate-800">Question types</span>
            <div role="group" aria-label="Question types" className="grid grid-cols-2 p-1 bg-white border border-slate-200 rounded-xl gap-1">
              {QUESTION_TYPES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={questionTypes.includes(t.id)}
                  onClick={() => toggleType(t.id)}
                  className={`flex-1 px-2 py-1.5 text-xs font-bold rounded-lg transition-all ${questionTypes.includes(t.id) ? "bg-primary text-white shadow" : "text-slate-500 hover:text-slate-700"}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-3 p-5 bg-indigo-50/50 rounded-2xl border border-indigo-100">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-indigo-500" />
            <label htmlFor="recommendations" className="text-sm font-bold text-slate-800">
              AI Recommendations & Personalization
            </label>
          </div>
          <Textarea
            id="recommendations"
            placeholder='e.g., "Use Travelogis as a company example", "Focus on technical implementation", "Make questions challenging"'
            className="bg-white border-indigo-100 text-sm min-h-[80px]"
            value={recommendations}
            onChange={(e) => setRecommendations(e.target.value)}
            maxLength={2000}
          />
          {course?.generation.hasInstructions && (
            <p className="text-xs text-indigo-700" data-testid="instructions-note">
              Your organization&apos;s and course&apos;s AI instructions are added automatically.
            </p>
          )}
        </div>

        {noSaveTarget && (
          <Alert variant="default" className="bg-amber-50 border-amber-200">
            <AlertCircle className="h-4 w-4 text-amber-600" />
            <AlertTitle className="text-amber-800">No course to save into</AlertTitle>
            <AlertDescription className="text-amber-700">
              You can&apos;t add tests to any course in {orgName(overview.activeOrgId) ?? "this organization"} yet. Create a course in
              the library, ask to be added to one, or switch organization in the top bar.
            </AlertDescription>
          </Alert>
        )}

        {skippedModels.length > 0 && (
          <Alert variant="default" className="bg-amber-50 border-amber-200">
            <AlertCircle className="h-4 w-4 text-amber-600" />
            <AlertTitle className="text-amber-800">
              {models.length === 0 ? "None of your selected AI models are enabled here" : "Some AI models will be skipped"}
            </AlertTitle>
            <AlertDescription className="text-amber-700">
              {skippedModels.map(modelLabel).join(" and ")} {skippedModels.length === 1 ? "isn't" : "aren't"} enabled for this
              course&apos;s organization.
              {models.length === 0 && " Select another model in the top bar."}
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-6 md:grid-cols-2">
          <Card className="p-6 border-dashed border-2 flex flex-col items-center justify-center text-center space-y-4 hover:border-primary/50 transition-colors bg-white">
            <div className="bg-primary/10 p-4 rounded-full">
              {isParsing ? <Loader2 className="h-8 w-8 text-primary animate-spin" /> : <Upload className="h-8 w-8 text-primary" />}
            </div>
            <div className="space-y-2">
              <p className="font-medium">{isParsing ? "Reading document..." : "Upload Document"}</p>
              <p className="text-xs text-muted-foreground">Supports PDF, PowerPoint (.pptx), Word (.docx), Excel (.xlsx), .txt, .md, .csv</p>
            </div>
            <input
              type="file"
              id="file-upload"
              className="hidden"
              onChange={handleFileChange}
              accept={SUPPORTED_EXTENSIONS.map((ext) => `.${ext}`).join(",")}
              disabled={isParsing}
            />
            <Button asChild variant="outline" size="sm" className="cursor-pointer" disabled={isParsing}>
              <label htmlFor="file-upload">Choose File</label>
            </Button>
            {fileName && (
              <div className="flex items-center gap-2 bg-secondary px-3 py-1 rounded-full text-xs animate-in fade-in slide-in-from-top-1">
                <FileText className="h-3 w-3" />
                <span className="truncate max-w-[150px]" title={fileName}>
                  {fileName}
                </span>
                <button type="button" onClick={clearFile} className="hover:text-destructive" aria-label="Remove file">
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </Card>

          {figures.length > 0 && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3" data-testid="document-figures">
              <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                <input type="checkbox" checked={useFigures} onChange={(e) => setUseFigures(e.target.checked)} />
                Use figures from the document
                <span className="text-xs font-normal text-muted-foreground">
                  {figures.length} {figures.length === 1 ? "figure" : "figures"} found
                </span>
              </label>
              <div className={`flex gap-2 overflow-x-auto pb-1 ${useFigures ? "" : "opacity-40"}`}>
                {figures.map((f) => (
                  // eslint-disable-next-line @next/next/no-img-element -- a local preview (data: URL)
                  <img
                    key={f.id}
                    src={`data:image/jpeg;base64,${f.base64}`}
                    alt={`Figure on page ${f.page}`}
                    title={`Page ${f.page}`}
                    className="h-16 w-auto rounded border border-slate-200 object-contain bg-slate-50"
                  />
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Some questions (up to about a third) will be about these pictures, with the picture attached. Logos and backgrounds are left out.
              </p>
            </div>
          )}

          <div className="space-y-2">
            <label htmlFor="content" className="text-sm font-medium mb-1 flex items-center gap-2">
              <FileText className="h-4 w-4" />
              Or Paste Content Directly
            </label>
            <Textarea
              id="content"
              placeholder="Paste the text here..."
              className="min-h-[220px] bg-white text-sm"
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
            {content.length > 0 && (
              <p className="text-[11px] text-right text-muted-foreground">{content.length.toLocaleString()} characters</p>
            )}
          </div>
        </div>
      </div>

      {parseError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Couldn&apos;t read that file</AlertTitle>
          <AlertDescription>{parseError}</AlertDescription>
        </Alert>
      )}

      {trimmedContent.length > 0 && trimmedContent.length < MIN_CONTENT_LENGTH && (
        <Alert variant="default" className="bg-amber-50 border-amber-200">
          <AlertCircle className="h-4 w-4 text-amber-600" />
          <AlertTitle className="text-amber-800">Content too short</AlertTitle>
          <AlertDescription className="text-amber-700">
            Please provide at least {MIN_CONTENT_LENGTH} characters of text so the AI has enough material to work with.
          </AlertDescription>
        </Alert>
      )}

      {tooLong && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Document too long</AlertTitle>
          <AlertDescription>
            The limit is {MAX_DOCUMENT_CHARS.toLocaleString()} characters ({trimmedContent.length.toLocaleString()} provided). Trim it to the relevant sections.
          </AlertDescription>
        </Alert>
      )}

      <div className="flex flex-col sm:flex-row items-center justify-end gap-3">
        {missingTarget && trimmedContent.length >= MIN_CONTENT_LENGTH && (
          <p className="text-xs text-amber-600">Select a target test above to continue.</p>
        )}
        <Button
          type="button"
          onClick={submit}
          disabled={!canGenerate}
          className="px-8 bg-primary hover:bg-primary/90 text-white font-semibold rounded-full shadow-lg transition-all hover:scale-105"
        >
          Generate Questions
        </Button>
      </div>
    </div>
  );
}
