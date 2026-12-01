"use client";
import React, { useEffect, useState } from "react";
import { useParams, useSearchParams, useRouter } from "next/navigation";
import { ExamBlueprint, ExamMode, Difficulty, QuestionType } from "@/types/exam";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { Clock, Target, BookOpen, Zap, Play, Lock, Pencil, CheckCircle2, DollarSign, AlertTriangle } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { examApi } from "@/lib/api";

/* ── Question types ─────────────────────────────────────────────────────────── */
const ALL_QUESTION_TYPES: Array<{ value: QuestionType; label: string }> = [
  { value: "MultipleChoiceSingle",   label: "Multiple Choice (Single)" },
  { value: "MultipleChoiceMultiple", label: "Multiple Choice (Multi-select)" },
  { value: "DragAndDrop",            label: "Drag & Drop" },
  { value: "CaseStudy",              label: "Case Study" },
  { value: "YesNo",                  label: "Yes / No" },
  { value: "MatchFollowing",         label: "Match the Following" },
  { value: "BestAnswer",             label: "Best Answer" },
  { value: "BuildList",              label: "Build List / Order Steps" },
  { value: "ScenarioArchitecture",   label: "Scenario / Architecture" },
  { value: "Hotspot",                label: "Hotspot" },
];

/* ── Helpers ─────────────────────────────────────────────────────────────────── */
interface ExamMeta {
  totalQuestions: number;
  durationMinutes: number;
  passingScore: number;
  examCost: number;
  allowedQuestionTypes: QuestionType[];
}

const META_KEY = (code: string) => `certmaster-exam-meta-${code}`;

function loadMeta(code: string, blueprint: ExamBlueprint): { meta: ExamMeta; confirmed: boolean } {
  try {
    const raw = localStorage.getItem(META_KEY(code));
    if (raw) {
      return { meta: { ...defaultMeta(blueprint), ...JSON.parse(raw) }, confirmed: true };
    }
  } catch { /* ignore */ }
  return { meta: defaultMeta(blueprint), confirmed: false };
}

function defaultMeta(bp: ExamBlueprint): ExamMeta {
  return {
    totalQuestions: bp.totalQuestions,
    durationMinutes: bp.durationMinutes,
    passingScore: bp.passingScore,
    examCost: bp.examCost ?? 0,
    allowedQuestionTypes: (bp.allowedQuestionTypes ?? []) as QuestionType[],
  };
}

function isLikelyGeneric(meta: ExamMeta): boolean {
  return meta.totalQuestions === 40 && meta.durationMinutes === 100;
}

/** Builds a sensible set of count options for the given mode and confirmed total. */
function generateCountOptions(total: number, mode: ExamMode): number[] {
  if (mode === "certification") return [total];
  const fractions = [0.1, 0.2, 0.25, 0.33, 0.5, 0.67, 0.75, 1.0];
  const fixed = [5, 10, 15, 20, 25, 30, 40, 50];
  const pool = new Set<number>([
    ...fractions.map(f => Math.round(total * f)),
    ...fixed,
    total,
  ]);
  return Array.from(pool)
    .filter(n => n >= 5 && n <= total)
    .sort((a, b) => a - b)
    .filter((n, i, arr) => i === 0 || n - arr[i - 1] >= 3); // de-dup near-duplicates
}

/* ══════════════════════════════════════════════════════════════════════════════
   Metadata confirmation panel
══════════════════════════════════════════════════════════════════════════════ */
function MetaPanel({
  meta, confirmed, blueprint,
  onSave,
}: {
  meta: ExamMeta;
  confirmed: boolean;
  blueprint: ExamBlueprint;
  onSave: (m: ExamMeta) => void;
}) {
  const [editing, setEditing] = useState(!confirmed || isLikelyGeneric(meta));
  const [draft, setDraft] = useState<ExamMeta>(meta);

  const field = (
    label: string,
    key: keyof Omit<ExamMeta, "allowedQuestionTypes">,
    suffix?: string,
    prefix?: string,
  ) => (
    <div className="space-y-1">
      <label className="text-xs text-muted-foreground">{label}</label>
      {editing ? (
        <div className="flex items-center gap-1">
          {prefix && <span className="text-sm text-muted-foreground">{prefix}</span>}
          <input
            type="number"
            min={1}
            value={draft[key] as number}
            onChange={e => setDraft(d => ({ ...d, [key]: Number(e.target.value) }))}
            className="w-24 h-8 rounded-md border border-input bg-background px-2 text-sm"
          />
          {suffix && <span className="text-sm text-muted-foreground">{suffix}</span>}
        </div>
      ) : (
        <p className="text-sm font-medium">
          {prefix}{draft[key] as number}{suffix}
          {key === "examCost" && draft.examCost === 0 && (
            <span className="text-muted-foreground font-normal"> (unknown)</span>
          )}
        </p>
      )}
    </div>
  );

  const handleSave = () => {
    setEditing(false);
    onSave(draft);
  };

  return (
    <Card className={`mb-6 ${!confirmed || isLikelyGeneric(meta) ? "border-amber-500/40 bg-amber-500/5" : "border-green-500/30 bg-green-500/5"}`}>
      <CardHeader className="pb-2 flex flex-row items-start justify-between">
        <div>
          <CardTitle className="text-sm flex items-center gap-2">
            {confirmed && !isLikelyGeneric(meta)
              ? <CheckCircle2 className="h-4 w-4 text-green-400" />
              : <AlertTriangle className="h-4 w-4 text-amber-400" />}
            Exam Details
          </CardTitle>
          {(!confirmed || isLikelyGeneric(meta)) && (
            <p className="text-xs text-amber-600 dark:text-amber-400 mt-0.5">
              {isLikelyGeneric(meta)
                ? "These look like default values — please confirm the actual exam details so session limits are accurate."
                : "Confirm these details before starting a session."}
            </p>
          )}
        </div>
        {!editing && (
          <Button variant="ghost" size="sm" className="gap-1 text-xs" onClick={() => setEditing(true)}>
            <Pencil className="h-3 w-3" /> Edit
          </Button>
        )}
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-4">
          {field("Total Questions", "totalQuestions", " questions")}
          {field("Duration", "durationMinutes", " min")}
          {field("Passing Score", "passingScore", "/1000")}
          {field("Exam Cost", "examCost", "", "$")}
        </div>

        <div className="space-y-1 mb-4">
          <label className="text-xs text-muted-foreground">Question Types (leave blank = all types)</label>
          {editing ? (
            <div className="flex flex-wrap gap-2 mt-1">
              {ALL_QUESTION_TYPES.map(t => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setDraft(d => ({
                    ...d,
                    allowedQuestionTypes: d.allowedQuestionTypes.includes(t.value)
                      ? d.allowedQuestionTypes.filter(v => v !== t.value)
                      : [...d.allowedQuestionTypes, t.value],
                  }))}
                  className={`text-xs px-2 py-1 rounded-md border transition-colors ${
                    draft.allowedQuestionTypes.includes(t.value)
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:border-primary/50"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap gap-1 mt-1">
              {(draft.allowedQuestionTypes.length > 0 ? draft.allowedQuestionTypes : ALL_QUESTION_TYPES.map(t => t.value)).map(v => (
                <Badge key={v} variant="outline" className="text-xs">
                  {ALL_QUESTION_TYPES.find(t => t.value === v)?.label ?? v}
                </Badge>
              ))}
            </div>
          )}
        </div>

        {editing && (
          <div className="flex gap-2">
            <Button size="sm" onClick={handleSave} className="gap-1">
              <CheckCircle2 className="h-3.5 w-3.5" /> Confirm & Save
            </Button>
            {confirmed && (
              <Button size="sm" variant="outline" onClick={() => { setDraft(meta); setEditing(false); }}>
                Cancel
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/* ══════════════════════════════════════════════════════════════════════════════
   Page
══════════════════════════════════════════════════════════════════════════════ */
export default function ExamDetailPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const examCode = String(params.examCode);
  const initialMode = (searchParams.get("mode") || "practice") as ExamMode;

  const [blueprint, setBlueprint] = useState<ExamBlueprint | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [mode, setMode] = useState<ExamMode>(initialMode);
  const [meta, setMeta] = useState<ExamMeta | null>(null);
  const [metaConfirmed, setMetaConfirmed] = useState(false);
  const [questionCount, setQuestionCount] = useState(20);
  const [difficulty, setDifficulty] = useState<Difficulty | "Mixed">("Mixed");
  const [selectedDomain, setSelectedDomain] = useState<string>("All");
  const [selectedType, setSelectedType] = useState<QuestionType | "Mixed">("Mixed");

  const { isGuest } = useAuth();

  /* Load blueprint */
  useEffect(() => {
    let active = true;
    examApi.getBlueprint(examCode).then((result) => {
      if (!active) return;
      setBlueprint(result);
      const { meta: m, confirmed } = loadMeta(examCode, result);
      setMeta(m);
      setMetaConfirmed(confirmed);
      // Default count: 20 or half of total, whichever is smaller
      setQuestionCount(Math.min(20, m.totalQuestions));
    }).catch((error: unknown) => {
      console.error(`[ExamSetup] Failed to load blueprint ${examCode}:`, error);
      if (active) setCatalogError("Could not load this certification blueprint.");
    }).finally(() => {
      if (active) setCatalogLoading(false);
    });
    return () => { active = false; };
  }, [examCode]);

  /* When mode switches to certification, lock count to totalQuestions */
  useEffect(() => {
    if (!meta) return;
    if (mode === "certification") {
      setQuestionCount(meta.totalQuestions);
    } else {
      const opts = generateCountOptions(meta.totalQuestions, mode);
      if (!opts.includes(questionCount)) setQuestionCount(opts[Math.floor(opts.length / 3)] ?? opts[0]);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, meta?.totalQuestions]);

  if (catalogLoading) {
    return <div className="p-8 text-center text-muted-foreground">Loading certification details…</div>;
  }
  if (!blueprint || !meta) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16 text-center">
        <h1 className="text-2xl font-bold mb-4">{catalogError || "Exam Not Found"}</h1>
        <Link href="/exams"><Button variant="outline">← Back to Exams</Button></Link>
      </div>
    );
  }

  const countOptions = isGuest ? [5] : generateCountOptions(meta.totalQuestions, mode);
  const effectiveCount = isGuest ? 5 : (mode === "certification" ? meta.totalQuestions : questionCount);

  const availableTypes = meta.allowedQuestionTypes.length > 0
    ? ALL_QUESTION_TYPES.filter(t => meta.allowedQuestionTypes.includes(t.value))
    : ALL_QUESTION_TYPES;

  const handleMetaSave = (updated: ExamMeta) => {
    try { localStorage.setItem(META_KEY(examCode), JSON.stringify(updated)); } catch { /* ignore */ }
    setMeta(updated);
    setMetaConfirmed(true);
    if (mode === "certification") setQuestionCount(updated.totalQuestions);
    else {
      const opts = generateCountOptions(updated.totalQuestions, mode);
      if (!opts.includes(questionCount)) setQuestionCount(opts[Math.floor(opts.length / 3)] ?? opts[0]);
    }
  };

  const handleStart = () => {
    const params = new URLSearchParams({
      mode,
      count: String(effectiveCount),
      difficulty,
      domain: selectedDomain,
      type: selectedType,
    });
    router.push(`/exam/${examCode}?${params.toString()}`);
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="mb-6">
        <Link href="/exams" className="text-sm text-muted-foreground hover:text-foreground">← Back to Exams</Link>
        <div className="flex items-center gap-3 mt-3">
          <Badge variant="info" className="text-base px-3">{blueprint.examCode}</Badge>
          <h1 className="text-2xl font-bold">{blueprint.examName}</h1>
        </div>
        <div className="flex items-center gap-4 mt-2 text-sm text-muted-foreground flex-wrap">
          <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{meta.durationMinutes} min</span>
          <span className="flex items-center gap-1"><Target className="h-3 w-3" />{meta.totalQuestions} questions</span>
          <span className="flex items-center gap-1"><BookOpen className="h-3 w-3" />Pass: {meta.passingScore}/1000</span>
          {meta.examCost > 0 && (
            <span className="flex items-center gap-1"><DollarSign className="h-3 w-3" />Cost: ${meta.examCost}</span>
          )}
        </div>
      </div>

      {/* Guest banner */}
      {isGuest && (
        <div className="mb-6 p-3 rounded-lg border border-yellow-500/30 bg-yellow-500/5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm">
            <Lock className="h-3.5 w-3.5 text-yellow-400 flex-shrink-0" />
            <span className="text-muted-foreground">
              <strong className="text-foreground">Guest mode:</strong> Limited to <strong className="text-foreground">5 practice questions</strong> per session.
            </span>
          </div>
          <Link href="/login">
            <Button variant="outline" size="sm" className="flex-shrink-0 text-xs whitespace-nowrap">Sign In for More</Button>
          </Link>
        </div>
      )}

      {/* Exam metadata confirmation */}
      <MetaPanel
        meta={meta}
        confirmed={metaConfirmed}
        blueprint={blueprint}
        onSave={handleMetaSave}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Mode */}
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-sm">Exam Mode</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-3 gap-3">
              {(["study", "practice", "certification"] as ExamMode[]).map(m => (
                <ModeCard key={m} mode={m} selected={mode === m} onSelect={() => setMode(m)} />
              ))}
            </CardContent>
          </Card>

          {/* Session config */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Session Configuration</CardTitle>
              {mode === "certification" && (
                <p className="text-xs text-muted-foreground mt-0.5">
                  Exam Simulation uses the full question count and timed duration from the confirmed exam details above.
                </p>
              )}
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-4">
              {/* Question count */}
              <div className="space-y-2">
                <label className="text-xs text-muted-foreground">Number of Questions</label>
                {isGuest ? (
                  <div className="flex items-center gap-2 h-10 px-3 rounded-md border border-border bg-muted/30">
                    <Lock className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                    <span className="text-sm flex-1">5 questions</span>
                    <span className="text-xs text-muted-foreground">Guest limit</span>
                  </div>
                ) : mode === "certification" ? (
                  <div className="flex items-center gap-2 h-10 px-3 rounded-md border border-border bg-muted/30">
                    <Target className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                    <span className="text-sm flex-1">{meta.totalQuestions} questions</span>
                    <span className="text-xs text-muted-foreground">Full exam</span>
                  </div>
                ) : (
                  <Select value={String(questionCount)} onValueChange={v => setQuestionCount(Number(v))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {countOptions.map(n => (
                        <SelectItem key={n} value={String(n)}>
                          {n} questions{n === meta.totalQuestions ? " (full exam)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>

              {/* Difficulty */}
              <div className="space-y-2">
                <label className="text-xs text-muted-foreground">Difficulty</label>
                <Select value={difficulty} onValueChange={v => setDifficulty(v as Difficulty | "Mixed")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Mixed">Mixed</SelectItem>
                    <SelectItem value="Easy">Easy</SelectItem>
                    <SelectItem value="Medium">Medium</SelectItem>
                    <SelectItem value="Hard">Hard</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Domain */}
              <div className="space-y-2">
                <label className="text-xs text-muted-foreground">Domain</label>
                <Select value={selectedDomain} onValueChange={setSelectedDomain}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="All">All Domains</SelectItem>
                    {blueprint.domains.map(d => (
                      <SelectItem key={d.id} value={d.name}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Question type */}
              <div className="space-y-2">
                <label className="text-xs text-muted-foreground">Question Type</label>
                <Select value={selectedType} onValueChange={v => setSelectedType(v as QuestionType | "Mixed")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Mixed">Mixed Types</SelectItem>
                    {availableTypes.map(t => (
                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Summary + Start */}
        <div className="space-y-4">
          <Card className="border-primary/20 bg-primary/5">
            <CardContent className="pt-6 space-y-3">
              <div className="text-center">
                <div className="text-3xl font-bold text-primary">{effectiveCount}</div>
                <div className="text-xs text-muted-foreground">Questions</div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-center text-xs">
                <div className="p-2 rounded bg-background border border-border">
                  <div className="font-semibold">
                    {mode === "certification" ? meta.durationMinutes : mode === "study" ? "∞" : "Optional"}
                  </div>
                  <div className="text-muted-foreground">Minutes</div>
                </div>
                <div className="p-2 rounded bg-background border border-border">
                  <div className="font-semibold">{difficulty}</div>
                  <div className="text-muted-foreground">Difficulty</div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-center text-xs">
                <div className="p-2 rounded bg-background border border-border">
                  <div className="font-semibold">{meta.passingScore}</div>
                  <div className="text-muted-foreground">Pass Score</div>
                </div>
                <div className="p-2 rounded bg-background border border-border">
                  <div className="font-semibold">
                    {Math.round((effectiveCount / meta.totalQuestions) * 100)}%
                  </div>
                  <div className="text-muted-foreground">of Exam</div>
                </div>
              </div>
              <Button variant="azure" className="w-full gap-2" size="lg" onClick={handleStart}>
                <Play className="h-4 w-4" /> Start {mode.charAt(0).toUpperCase() + mode.slice(1)}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-sm">Domain Breakdown</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {blueprint.domains.map(d => (
                <div key={d.id}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-muted-foreground truncate">{d.name}</span>
                    <span className="text-foreground font-medium">{d.weight}%</span>
                  </div>
                  <Progress value={d.weight} className="h-1" />
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function ModeCard({ mode, selected, onSelect }: { mode: ExamMode; selected: boolean; onSelect: () => void }) {
  const config = {
    study:       { icon: <BookOpen className="h-5 w-5" />, label: "Study",    desc: "Instant explanations, no limit", color: "text-green-400" },
    practice:    { icon: <Zap       className="h-5 w-5" />, label: "Practice", desc: "Optional timer, choose count",   color: "text-yellow-400" },
    certification: { icon: <Target   className="h-5 w-5" />, label: "Exam Sim", desc: "Full exam · timed · all questions", color: "text-[#0078d4]" },
  };
  const c = config[mode];
  return (
    <button
      onClick={onSelect}
      className={`p-4 rounded-lg border text-left transition-all ${selected ? "border-primary bg-primary/10" : "border-border hover:border-primary/50"}`}
    >
      <div className={`mb-2 ${c.color}`}>{c.icon}</div>
      <div className="font-medium text-sm">{c.label}</div>
      <div className="text-xs text-muted-foreground">{c.desc}</div>
    </button>
  );
}
