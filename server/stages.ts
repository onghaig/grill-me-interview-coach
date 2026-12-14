import { isProgressive } from "../prompts/interviewer.ts";
import type { QuestionStage, SystemDesignQuestion, PlannedQuestion } from "../prompts/interviewer.ts";

export { isProgressive };

export const MIN_STAGES = 3;
export const MAX_STAGES = 5;

const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const strList = (v: unknown, maxItems: number, maxLen: number) =>
  (Array.isArray(v) ? v : []).map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems);

/**
 * Turns the model's `stages` into a clean list. A question with fewer than MIN_STAGES usable stages is not
 * progressive: there is nothing to layer on, so it falls back to a single-part question.
 */
export function normalizeStages(raw: unknown): { format: "single" | "progressive"; stages?: QuestionStage[] } {
  const stages = (Array.isArray(raw) ? raw : [])
    .map((s: any) => ({
      title: str(s?.title, 120),
      brief: str(s?.brief, 700),
      requirements: strList(s?.requirements, 4, 240),
      probes: strList(s?.probes, 5, 240),
      advanceWhen: str(s?.advanceWhen, 300),
    }))
    .filter((s) => s.title && s.brief)
    .slice(0, MAX_STAGES);
  return stages.length >= MIN_STAGES ? { format: "progressive", stages } : { format: "single" };
}

/** The stage index to trust: whole number inside the question's stages, otherwise 0. */
export function clampStageIndex(index: unknown, q: Pick<SystemDesignQuestion, "stages">): number {
  const n = Number(index);
  const last = Math.max(0, (q.stages?.length ?? 1) - 1);
  return Number.isInteger(n) ? Math.max(0, Math.min(last, n)) : 0;
}

/** A stage release is only accepted one step forward; repeats and jumps are ignored. */
export function nextStageIndex(current: number, requested: unknown, q: Pick<SystemDesignQuestion, "stages">): number | null {
  const want = Number(requested);
  if (!Number.isInteger(want) || want !== current + 1) return null;
  return want < (q.stages?.length ?? 0) ? want : null;
}

const STAGE_MARKER = /<<\s*STAGE\s+(\d+)\s*>>/gi;

/** Text-chat interviewers (no tool calls) end a reply with <<STAGE n>>. Returns the spoken text and the stage asked for. */
export function extractStageMarker(text: string): { text: string; stage: number | null } {
  let stage: number | null = null;
  const cleaned = text.replace(STAGE_MARKER, (_m, n) => {
    stage = Number(n);
    return "";
  });
  return { text: stage === null ? text : cleaned.replace(/[ \t]+\n/g, "\n").trim(), stage };
}

const TYPES = ["system_design", "low_level_design", "coding", "behavioral"];

/**
 * The one place that decides which fields of a question the server trusts when it comes from the browser.
 * Dropping fields here silently changes the interview (an earlier inline copy lost `type`).
 */
export function sanitizeQuestion(cq: any): SystemDesignQuestion {
  const type = TYPES.includes(cq?.type) ? cq.type : undefined;
  const q: SystemDesignQuestion = {
    id: str(cq?.id, 120) || "custom",
    title: str(cq?.title, 300) || "Custom System Design",
    difficulty: cq?.difficulty || "Hard",
    scale: cq?.scale || "10M DAU",
    description: cq?.description || "",
    suggestedRequirements: cq?.suggestedRequirements || { functional: [], nonFunctional: [] },
    keyComponents: cq?.keyComponents || [],
    questionNotes: cq?.questionNotes || "Probe on scaling and failure modes.",
    rubric: cq?.rubric,
  };
  if (type) q.type = type;
  if (cq?.libraryId) q.libraryId = str(cq.libraryId, 120);
  if (type === "behavioral" && Array.isArray(cq?.plannedQuestions)) {
    q.plannedQuestions = cq.plannedQuestions.slice(0, 12).map(
      (p: any): PlannedQuestion => ({
        competency: str(p?.competency, 200),
        question: str(p?.question, 800),
        followUps: strList(p?.followUps, 4, 400),
        anchor: str(p?.anchor, 300) || undefined,
      })
    );
  }
  if (type === "low_level_design") {
    const { format, stages } = normalizeStages(cq?.stages);
    if (cq?.format === "progressive" && format === "progressive") {
      q.format = format;
      q.stages = stages;
    }
  }
  return q;
}
