"use client";
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, PieChart, Pie, Legend } from "recharts";
import {
  Database, FileText, CheckCircle, RefreshCw, Eye,
  BarChart3, AlertTriangle, Upload, Shield, Zap, Activity, Users,
  TrendingUp, Search, ThumbsUp, ThumbsDown, Lock, LogIn, BookOpen, ExternalLink,
  Sparkles, Loader2, X, Plus, Trash2,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { certificationApi, courseRequestApi, examApi, AdminUserCertRequest, PendingDocumentRequest, PendingRequestItem, SourceRow, ContentCategory, CoverageSummary } from "@/lib/api";
import { toast } from "@/hooks/use-toast";

interface LiveQuestion {
  questionId: string;
  exam: string;
  objective: string;
  difficulty: string;
  type: string;
  status: string;
  qualityScore: number | null;
  grounding: { groundingScore: number; citationCoverage?: number } | null;
}

interface AdminMetrics {
  totalQuestions: number;
  approved: number;
  pending: number;
  flagged: number;
  userCount: number;
}

const INDEX_DOCS = [
  { name: "Azure AI Services Documentation", docs: 1240, status: "indexed", lastSync: "2 hours ago" },
  { name: "Microsoft Learn - AI-102 Path", docs: 384, status: "indexed", lastSync: "1 day ago" },
  { name: "Azure OpenAI Documentation", docs: 512, status: "indexed", lastSync: "3 hours ago" },
  { name: "Azure Architecture Center", docs: 892, status: "indexing", lastSync: "In progress..." },
];

const CATEGORY_LABELS: Record<string, string> = {
  mock_exam: "Mock Exam",
  pdf_guide: "PDF",
  url_content: "URL",
  course_material: "Course",
  notes: "Notes",
};

const CATEGORY_OPTIONS: { value: string; label: string }[] = [
  { value: "mock_exam", label: "Mock Exam Questions" },
  { value: "pdf_guide", label: "Official PDF Guide" },
  { value: "url_content", label: "URL Content" },
  { value: "course_material", label: "Course Material" },
  { value: "notes", label: "Study Notes" },
];

export default function AdminPage() {
  const { isAuthenticated, role } = useAuth();
  const [liveQuestions, setLiveQuestions] = useState<LiveQuestion[]>([]);
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null);
  const [userCertRequests, setUserCertRequests] = useState<AdminUserCertRequest[]>([]);
  const [reindexing, setReindexing] = useState(false);
  const [certifications, setCertifications] = useState<Awaited<ReturnType<typeof certificationApi.adminList>>>([]);
  const [certificationError, setCertificationError] = useState<string | null>(null);
  const [certificationRefresh, setCertificationRefresh] = useState(0);
  const [courseRequests, setCourseRequests] = useState<PendingDocumentRequest[]>([]);
  const [courseRequestsFilter, setCourseRequestsFilter] = useState<string>("pending");
  const [courseRequestsError, setCourseRequestsError] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<number | null>(null);
  const [rejectNotes, setRejectNotes] = useState("");

  const [blueprintModal, setBlueprintModal] = useState<{
    code: string;
    examName: string;
    totalQuestions: number;
    durationMinutes: number;
    passingScore: number;
    examCost: number;
    allowedQuestionTypes: string[];
    domains: { name: string; weight: number; objectives: string[] }[];
  } | null>(null);
  const [generatingBlueprint, setGeneratingBlueprint] = useState(false);
  const [savingBlueprint, setSavingBlueprint] = useState(false);
  const [blueprintError, setBlueprintError] = useState<string | null>(null);

  const [sourcesModal, setSourcesModal] = useState<{ code: string; sources: SourceRow[] } | null>(null);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [reindexingAll, setReindexingAll] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [clearingCacheCode, setClearingCacheCode] = useState<string | null>(null);
  const [addUrlInput, setAddUrlInput] = useState("");
  const [addingUrl, setAddingUrl] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [urlCategory, setUrlCategory] = useState<ContentCategory>("url_content");
  const [uploadCategory, setUploadCategory] = useState<ContentCategory>("pdf_guide");
  const [coverage, setCoverage] = useState<CoverageSummary | null>(null);
  const [pendingRequestsBadge, setPendingRequestsBadge] = useState(0);
  const prevPendingIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!isAuthenticated || role !== "admin") return;
    let active = true;
    const poll = async () => {
      try {
        const data = await certificationApi.getPendingRequests();
        if (!active) return;
        const currentIds = new Set(data.items.map((i: PendingRequestItem) => i.id));
        // Fire a toast for each new ID that wasn't in the previous poll
        data.items.forEach((item: PendingRequestItem) => {
          if (!prevPendingIdsRef.current.has(item.id)) {
            const label = item.certName
              ? `${item.resolvedCode} — ${item.certName}`
              : item.inputText;
            toast({
              variant: "default",
              title: "New certification requested",
              description: label,
              duration: 8000,
            });
          }
        });
        prevPendingIdsRef.current = currentIds;
        setPendingRequestsBadge(data.count);
      } catch {
        // non-critical — skip silently
      }
    };
    void poll();
    const interval = setInterval(() => void poll(), 20000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [isAuthenticated, role]);

  useEffect(() => {
    if (!isAuthenticated || role !== "admin") return;
    examApi.adminGetMetrics().then((data) => {
      setMetrics({
        totalQuestions: data.totalQuestions ?? 0,
        approved: data.approved ?? 0,
        pending: data.pending ?? 0,
        flagged: data.flagged ?? 0,
        userCount: data.userCount ?? 0,
      });
    }).catch(() => {});
  }, [isAuthenticated, role]);

  useEffect(() => {
    if (!isAuthenticated || role !== "admin") return;
    examApi.adminGetQuestions().then((data: { questions: LiveQuestion[]; total: number }) => {
      setLiveQuestions(data.questions ?? []);
    }).catch(() => {});
  }, [isAuthenticated, role]);

  useEffect(() => {
    if (!isAuthenticated || role !== "admin") return;
    certificationApi.adminGetUserCertRequests().then(setUserCertRequests).catch(() => {});
  }, [isAuthenticated, role]);

  useEffect(() => {
    if (!isAuthenticated || role !== "admin") return;
    let active = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const items = await certificationApi.adminList();
        if (!active) return;
        setCertifications(items);
        setCertificationError(null);
        if (items.some((item) =>
          ["queued", "discovering_sources", "ingesting_sources"].includes(item.lifecycleStatus)
        )) {
          timeout = setTimeout(() => void refresh(), 5000);
        }
      } catch (error: unknown) {
        console.error("[Admin] Failed to load certification lifecycle status:", error);
        if (active) setCertificationError("Could not load certification lifecycle status.");
      }
    };
    void refresh();
    return () => {
      active = false;
      if (timeout) clearTimeout(timeout);
    };
  }, [isAuthenticated, role, certificationRefresh]);

  useEffect(() => {
    if (!isAuthenticated || role !== "admin") return;
    courseRequestApi.adminPending(courseRequestsFilter === "all" ? undefined : courseRequestsFilter)
      .then(setCourseRequests)
      .catch(() => setCourseRequestsError("Could not load course requests."));
  }, [isAuthenticated, role, courseRequestsFilter]);

  const handleCourseApprove = async (id: number) => {
    try {
      const updated = await courseRequestApi.adminReview(id, "approve");
      setCourseRequests((prev) => prev.map((r) => r.id === id ? updated : r));
    } catch {
      setCourseRequestsError("Failed to approve request.");
    }
  };

  const handleCourseReject = async (id: number) => {
    try {
      const updated = await courseRequestApi.adminReview(id, "reject", rejectNotes || undefined);
      setCourseRequests((prev) => prev.map((r) => r.id === id ? updated : r));
      setRejectingId(null);
      setRejectNotes("");
    } catch {
      setCourseRequestsError("Failed to reject request.");
    }
  };

  const handleOpenBlueprintModal = async (code: string) => {
    setBlueprintError(null);
    // Pre-populate with current blueprint if it exists
    try {
      const existing = await examApi.getBlueprint(code);
      setBlueprintModal({
        code,
        examName: existing.examName ?? "",
        totalQuestions: existing.totalQuestions ?? 40,
        durationMinutes: existing.durationMinutes ?? 100,
        passingScore: existing.passingScore ?? 700,
        examCost: (existing as { examCost?: number }).examCost ?? 0,
        allowedQuestionTypes: existing.allowedQuestionTypes ?? [],
        domains: (existing.domains ?? []).map(d => ({
          name: d.name,
          weight: d.weight,
          objectives: d.objectives ?? [],
        })),
      });
    } catch {
      setBlueprintModal({ code, examName: "", totalQuestions: 40, durationMinutes: 100, passingScore: 700, examCost: 0, allowedQuestionTypes: [], domains: [] });
    }
  };

  const handleGenerateBlueprint = async () => {
    if (!blueprintModal) return;
    setGeneratingBlueprint(true);
    setBlueprintError(null);
    try {
      const data = await certificationApi.adminGenerateBlueprint(blueprintModal.code);
      setBlueprintModal((prev) => prev ? {
        ...prev,
        domains: data.domains,
        ...(data.totalQuestions ? { totalQuestions: data.totalQuestions } : {}),
        ...(data.durationMinutes ? { durationMinutes: data.durationMinutes } : {}),
        ...(data.passingScore ? { passingScore: data.passingScore } : {}),
      } : prev);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setBlueprintError(msg ?? "Failed to generate blueprint. Check LLM config.");
    } finally {
      setGeneratingBlueprint(false);
    }
  };

  const updateDomain = (i: number, field: "name" | "weight" | "objectives", value: string | number | string[]) => {
    setBlueprintModal((prev) => {
      if (!prev) return prev;
      const domains = [...prev.domains];
      domains[i] = { ...domains[i], [field]: value };
      return { ...prev, domains };
    });
  };

  const addDomain = () =>
    setBlueprintModal((prev) => prev ? { ...prev, domains: [...prev.domains, { name: "", weight: 0, objectives: [""] }] } : prev);

  const removeDomain = (i: number) =>
    setBlueprintModal((prev) => {
      if (!prev || prev.domains.length <= 1) return prev;
      return { ...prev, domains: prev.domains.filter((_, idx) => idx !== i) };
    });

  const handleSaveBlueprint = async () => {
    if (!blueprintModal) return;
    setSavingBlueprint(true);
    setBlueprintError(null);
    try {
      await certificationApi.adminSetBlueprint(blueprintModal.code, {
        domains: blueprintModal.domains,
        examName: blueprintModal.examName,
        totalQuestions: blueprintModal.totalQuestions,
        durationMinutes: blueprintModal.durationMinutes,
        passingScore: blueprintModal.passingScore,
        examCost: blueprintModal.examCost,
        allowedQuestionTypes: blueprintModal.allowedQuestionTypes,
      });
      setBlueprintModal(null);
      setCertificationRefresh((c) => c + 1);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setBlueprintError(msg ?? "Failed to save blueprint.");
    } finally {
      setSavingBlueprint(false);
    }
  };

  const openSourcesModal = async (code: string) => {
    setSourcesLoading(true);
    setSourcesModal({ code, sources: [] });
    setCoverage(null);
    try {
      const [sources, cov] = await Promise.all([
        certificationApi.getSources(code),
        certificationApi.getCoverage(code).catch(() => null),
      ]);
      setSourcesModal({ code, sources });
      setCoverage(cov);
    } catch {
      setSourcesModal({ code, sources: [] });
    } finally {
      setSourcesLoading(false);
    }
  };

  const handleAddUrl = async () => {
    if (!sourcesModal || !addUrlInput.trim()) return;
    setAddingUrl(true);
    try {
      const source = await certificationApi.addSource(sourcesModal.code, addUrlInput.trim(), undefined, urlCategory);
      setSourcesModal((prev) => prev ? { ...prev, sources: [...prev.sources, source] } : prev);
      setAddUrlInput("");
      certificationApi.getCoverage(sourcesModal.code).then(setCoverage).catch(() => {});
    } catch {
      // keep input for retry
    } finally {
      setAddingUrl(false);
    }
  };

  const handleDeleteSource = async (sourceId: number) => {
    if (!sourcesModal) return;
    await certificationApi.deleteSource(sourcesModal.code, sourceId);
    setSourcesModal((prev) => prev ? { ...prev, sources: prev.sources.filter((s) => s.id !== sourceId) } : prev);
    setCertificationRefresh((c) => c + 1);
  };

  const handleReindexSource = async (sourceId: number) => {
    if (!sourcesModal) return;
    await certificationApi.reindexSource(sourcesModal.code, sourceId);
    setSourcesModal((prev) => prev ? {
      ...prev,
      sources: prev.sources.map((s) => s.id === sourceId ? { ...s, status: "ingesting" } : s),
    } : prev);
  };

  const handleReindexAllSources = async () => {
    if (!sourcesModal) return;
    setReindexingAll(true);
    try {
      await certificationApi.reindexAllSources(sourcesModal.code);
      setSourcesModal((prev) => prev ? {
        ...prev,
        sources: prev.sources.map((s) =>
          s.sourceType === "manual_url" || s.sourceType === "uploaded_file"
            ? { ...s, status: "ingesting" }
            : s
        ),
      } : prev);
      setCertificationRefresh((c) => c + 1);
    } catch {
      // non-critical, user can retry
    } finally {
      setReindexingAll(false);
    }
  };

  const handleClearQuestionCache = async () => {
    if (!sourcesModal) return;
    setClearingCache(true);
    try {
      const result = await certificationApi.clearQuestionCache(sourcesModal.code);
      toast({ title: `Question cache cleared (${result.deleted} questions removed)`, description: "Next session will regenerate fresh questions from current content.", duration: 5000 });
    } catch {
      toast({ variant: "destructive", title: "Failed to clear question cache" });
    } finally {
      setClearingCache(false);
    }
  };

  const handleClearCacheForCode = async (code: string) => {
    setClearingCacheCode(code);
    try {
      const result = await certificationApi.clearQuestionCache(code);
      toast({ title: `${code} question cache cleared`, description: `${result.deleted} questions removed. Next session will regenerate fresh questions.`, duration: 5000 });
    } catch {
      toast({ variant: "destructive", title: `Failed to clear cache for ${code}` });
    } finally {
      setClearingCacheCode(null);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!sourcesModal || !e.target.files?.length) return;
    setUploadingFile(true);
    try {
      const formData = new FormData();
      Array.from(e.target.files).forEach((f) => formData.append("files", f));
      formData.append("category", uploadCategory);
      await certificationApi.uploadFiles(sourcesModal.code, formData);
      const [sources, cov] = await Promise.all([
        certificationApi.getSources(sourcesModal.code),
        certificationApi.getCoverage(sourcesModal.code).catch(() => null),
      ]);
      setSourcesModal((prev) => prev ? { ...prev, sources } : prev);
      setCoverage(cov);
      setCertificationRefresh((c) => c + 1);
    } catch {
      // silent, user can retry
    } finally {
      setUploadingFile(false);
      e.target.value = "";
    }
  };

  // These hooks must live before any early returns (Rules of Hooks)
  const examData = React.useMemo(() => {
    const byExam: Record<string, { exam: string; questions: number; approved: number; pending: number; flagged: number }> = {};
    liveQuestions.forEach((q) => {
      if (!byExam[q.exam]) byExam[q.exam] = { exam: q.exam, questions: 0, approved: 0, pending: 0, flagged: 0 };
      byExam[q.exam].questions++;
      if (q.status === "approved") byExam[q.exam].approved++;
      else if (q.status === "pending") byExam[q.exam].pending++;
      else if (q.status === "flagged") byExam[q.exam].flagged++;
    });
    return Object.values(byExam);
  }, [liveQuestions]);

  const difficultyData = React.useMemo(() => {
    const counts = { Easy: 0, Medium: 0, Hard: 0 };
    liveQuestions.forEach((q) => {
      if (q.difficulty in counts) counts[q.difficulty as keyof typeof counts]++;
    });
    return [
      { name: "Easy", count: counts.Easy, fill: "#22c55e" },
      { name: "Medium", count: counts.Medium, fill: "#f59e0b" },
      { name: "Hard", count: counts.Hard, fill: "#ef4444" },
    ];
  }, [liveQuestions]);

  if (!isAuthenticated) {
    return (
      <div className="flex items-center justify-center min-h-[calc(100vh-56px)]">
        <Card className="max-w-md w-full text-center">
          <CardContent className="pt-8 pb-8 space-y-4">
            <Lock className="h-12 w-12 text-muted-foreground mx-auto" />
            <h2 className="text-xl font-bold">Admin Access Required</h2>
            <p className="text-sm text-muted-foreground">Sign in with an admin account to access this page.</p>
            <Link href="/login"><Button variant="azure" className="gap-2"><LogIn className="h-4 w-4" /> Sign In</Button></Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (role !== "admin") {
    return (
      <div className="flex items-center justify-center min-h-[calc(100vh-56px)]">
        <Card className="max-w-md w-full text-center">
          <CardContent className="pt-8 pb-8 space-y-4">
            <Shield className="h-12 w-12 text-muted-foreground mx-auto" />
            <h2 className="text-xl font-bold">Insufficient Permissions</h2>
            <p className="text-sm text-muted-foreground">Your account does not have admin privileges.</p>
            <Link href="/dashboard"><Button variant="outline">Go to Dashboard</Button></Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleApprove = async (id: string) => {
    try {
      await examApi.adminApproveQuestion(id);
      setLiveQuestions((prev) => prev.map((q) => q.questionId === id ? { ...q, status: "approved" } : q));
    } catch { /* silent */ }
  };
  const handleReject = async (id: string) => {
    try {
      await examApi.adminRejectQuestion(id, "");
      setLiveQuestions((prev) => prev.map((q) => q.questionId === id ? { ...q, status: "rejected" } : q));
    } catch { /* silent */ }
  };

  const handleReindex = async () => {
    setReindexing(true);
    setTimeout(() => setReindexing(false), 3000);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Shield className="h-6 w-6 text-[#0078d4]" /> Admin Dashboard
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">Question management, knowledge indexing, and platform analytics</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={handleReindex} disabled={reindexing}>
            <RefreshCw className={`h-4 w-4 ${reindexing ? "animate-spin" : ""}`} />
            {reindexing ? "Reindexing..." : "Reindex"}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <AdminStat icon={<FileText className="h-5 w-5 text-blue-400" />} label="Total Questions" value={metrics ? String(metrics.totalQuestions) : "—"} delta="in knowledge base" />
        <AdminStat icon={<CheckCircle className="h-5 w-5 text-green-400" />} label="Approved" value={metrics ? String(metrics.approved) : "—"} delta={metrics && metrics.totalQuestions > 0 ? `${Math.round(metrics.approved / metrics.totalQuestions * 100)}% approval rate` : "—"} />
        <AdminStat icon={<AlertTriangle className="h-5 w-5 text-yellow-400" />} label="Pending Review" value={metrics ? String(metrics.pending) : "—"} delta="Needs attention" />
        <AdminStat icon={<Users className="h-5 w-5 text-purple-400" />} label="Registered Users" value={metrics ? String(metrics.userCount) : "—"} delta="on platform" />
      </div>

      <Tabs defaultValue="questions">
        <TabsList className="grid grid-cols-5 w-full max-w-2xl">
          <TabsTrigger value="questions">Questions</TabsTrigger>
          <TabsTrigger value="index" className="gap-1.5">
            Knowledge Index
            {pendingRequestsBadge > 0 && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-500 px-1 text-[10px] font-bold text-white">
                {pendingRequestsBadge}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="analytics">Analytics</TabsTrigger>
          <TabsTrigger value="generation">Generation</TabsTrigger>
          <TabsTrigger value="requests" className="gap-1.5">
            Course Requests
            {courseRequests.filter((r) => r.status === "pending").length > 0 && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-yellow-500 px-1 text-[10px] font-bold text-white">
                {courseRequests.filter((r) => r.status === "pending").length}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="questions" className="space-y-4 mt-4">
          <div className="flex gap-2 flex-wrap">
            <Badge variant="outline" className="cursor-pointer">All ({metrics?.totalQuestions ?? liveQuestions.length})</Badge>
            <Badge variant="warning" className="cursor-pointer">Pending ({metrics?.pending ?? 0})</Badge>
            <Badge variant="success" className="cursor-pointer">Approved ({metrics?.approved ?? 0})</Badge>
            <Badge variant="destructive" className="cursor-pointer">Flagged ({metrics?.flagged ?? 0})</Badge>
          </div>

          {liveQuestions.length === 0 && (
            <Card>
              <CardContent className="py-8 text-center text-sm text-muted-foreground">
                <FileText className="h-8 w-8 mx-auto mb-2 opacity-40" />
                No questions generated yet. Questions appear here after you start a practice session.
              </CardContent>
            </Card>
          )}

          <div className="space-y-3">
            {liveQuestions.map((q) => (
              <Card key={q.questionId} className={`border-l-4 ${q.status === "approved" ? "border-l-green-500" : q.status === "flagged" ? "border-l-red-500" : q.status === "rejected" ? "border-l-gray-500" : "border-l-yellow-500"}`}>
                <CardContent className="py-3">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <Badge variant="info">{q.exam}</Badge>
                        <Badge variant="outline">{q.type}</Badge>
                        <Badge variant={q.difficulty === "Easy" ? "success" : q.difficulty === "Medium" ? "warning" : "destructive"}>{q.difficulty}</Badge>
                        <Badge variant={q.status === "approved" ? "success" : q.status === "flagged" ? "destructive" : q.status === "rejected" ? "secondary" : "warning"}>
                          {q.status}
                        </Badge>
                      </div>
                      <p className="text-sm text-muted-foreground truncate">{q.objective}</p>
                      <div className="flex items-center gap-4 mt-2 text-xs text-muted-foreground">
                        {q.qualityScore != null && (
                          <span>Quality: <span className={q.qualityScore > 0.8 ? "text-green-400" : "text-yellow-400"}>{Math.round(q.qualityScore * 100)}%</span></span>
                        )}
                        {q.grounding?.groundingScore != null && (
                          <span>Grounding: <span className={q.grounding.groundingScore > 0.85 ? "text-green-400" : "text-yellow-400"}>{Math.round(q.grounding.groundingScore * 100)}%</span></span>
                        )}
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <Button variant="ghost" size="icon" className="h-7 w-7 hover:text-blue-400">
                        <Eye className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7 hover:text-purple-400" onClick={() => void examApi.adminRegenerateQuestion(q.questionId)}>
                        <RefreshCw className="h-3.5 w-3.5" />
                      </Button>
                      {q.status === "pending" && (
                        <>
                          <Button variant="ghost" size="icon" className="h-7 w-7 hover:text-green-400" onClick={() => void handleApprove(q.questionId)}>
                            <ThumbsUp className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7 hover:text-red-400" onClick={() => void handleReject(q.questionId)}>
                            <ThumbsDown className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="index" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Certification Lifecycle</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {certificationError && <p className="text-sm text-destructive" role="alert">{certificationError}</p>}
              {(() => {
                const needsSetup = certifications.filter((c) =>
                  ["provider_unsupported", "source_discovery_failed", "sources_not_found", "indexing_failed"].includes(c.lifecycleStatus)
                );
                if (needsSetup.length === 0) return null;
                return (
                  <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                    <span>
                      <strong>{needsSetup.length} certification{needsSetup.length > 1 ? "s" : ""} need manual setup</strong>
                      {" — "}use <strong>Sources → Upload File</strong> or <strong>Add URL</strong> to add study materials, then set the exam blueprint.
                    </span>
                  </div>
                );
              })()}
              {certifications.map((certification) => {
                const needsSetup = ["provider_unsupported", "source_discovery_failed", "sources_not_found", "indexing_failed"].includes(certification.lifecycleStatus);
                const statusLabel: Record<string, string> = {
                  ready: "Ready",
                  metadata_pending: "Needs Blueprint",
                  provider_unsupported: "Needs Manual Setup",
                  source_discovery_failed: "Needs Manual Setup",
                  sources_not_found: "Needs Manual Setup",
                  indexing_failed: "Index Failed",
                  discovering_sources: "Discovering…",
                  ingesting_sources: "Indexing…",
                  queued: "Queued",
                  discovery_pending: "Pending",
                };
                return (
                <div key={certification.code} className={`flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 ${needsSetup ? "border-amber-500/40 bg-amber-500/5" : ""}`}>
                  <div className="min-w-0">
                    <p className="font-medium">{certification.code} · {certification.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {certification.provider} · {certification.sourceCount} sources · {certification.indexedChunks} indexed chunks
                    </p>
                    {needsSetup && (
                      <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                        Upload study materials via Sources, then set the exam blueprint to mark as ready.
                      </p>
                    )}
                    {!needsSetup && certification.lifecycleError && (
                      <p className="mt-1 text-xs text-destructive">{certification.lifecycleError}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant={certification.lifecycleStatus === "ready" ? "success" : needsSetup ? "warning" : "default"}>
                      {statusLabel[certification.lifecycleStatus] ?? certification.lifecycleStatus.replaceAll("_", " ")}
                    </Badge>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5 text-purple-400 border-purple-400/30 hover:bg-purple-400/10"
                      onClick={() => void handleOpenBlueprintModal(certification.code)}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {certification.lifecycleStatus === "ready" ? "Edit Blueprint" : "Set Blueprint"}
                    </Button>
                    {needsSetup && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="gap-1.5 text-blue-400 border-blue-400/30 hover:bg-blue-400/10"
                        onClick={() => void openSourcesModal(certification.code)}
                      >
                        <Database className="h-3.5 w-3.5" /> Add Sources
                      </Button>
                    )}
                    {!["ready", "provider_unsupported", "source_discovery_failed", "sources_not_found", "indexing_failed", "metadata_pending"].includes(certification.lifecycleStatus) && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          try {
                            await certificationApi.adminRetry(certification.code);
                            setCertificationRefresh((current) => current + 1);
                          } catch (error) {
                            console.error("[Admin] Failed to retry certification lifecycle:", error);
                            setCertificationError(`Could not retry ${certification.code}.`);
                          }
                        }}
                      >
                        Retry
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5 text-orange-400 border-orange-400/30 hover:bg-orange-400/10"
                      disabled={clearingCacheCode === certification.code}
                      onClick={() => void handleClearCacheForCode(certification.code)}
                      title="Delete cached questions — next session regenerates fresh ones"
                    >
                      {clearingCacheCode === certification.code
                        ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        : <Trash2 className="h-3.5 w-3.5" />}
                      Clear Q Cache
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      onClick={() => void openSourcesModal(certification.code)}
                    >
                      <Database className="h-3.5 w-3.5" /> Sources
                    </Button>
                  </div>
                </div>
              );
              })}
              {certifications.length === 0 && !certificationError && (
                <p className="text-sm text-muted-foreground">No certification catalog entries found.</p>
              )}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
            <AdminStat icon={<Database className="h-5 w-5 text-blue-400" />} label="Total Documents" value="3,028" delta="Across all sources" />
            <AdminStat icon={<Search className="h-5 w-5 text-green-400" />} label="Vector Chunks" value="84,192" delta="text-embedding-3-large" />
            <AdminStat icon={<Activity className="h-5 w-5 text-yellow-400" />} label="Search Quality" value="0.91" delta="Avg semantic score" />
          </div>

          <p className="text-xs text-muted-foreground mb-4">To upload study materials for a specific certification, use the <strong>Sources</strong> button on the certification card above.</p>

          <div className="space-y-3">
            {INDEX_DOCS.map((doc) => (
              <Card key={doc.name}>
                <CardContent className="py-3 flex items-center justify-between">
                  <div className="flex items-center gap-3 min-w-0">
                    <Database className="h-4 w-4 text-muted-foreground shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{doc.name}</p>
                      <p className="text-xs text-muted-foreground">{doc.docs.toLocaleString()} documents · Last sync: {doc.lastSync}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant={doc.status === "indexed" ? "success" : "warning"}>
                      {doc.status === "indexing" && <RefreshCw className="h-2.5 w-2.5 animate-spin mr-1" />}
                      {doc.status}
                    </Badge>
                    <Button variant="ghost" size="sm" className="text-xs">Reindex</Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="analytics" className="space-y-4 mt-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Questions by Exam</CardTitle></CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={examData}>
                    <XAxis dataKey="exam" tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8 }} />
                    <Bar dataKey="approved" fill="#22c55e" radius={[2, 2, 0, 0]} name="Approved" />
                    <Bar dataKey="pending" fill="#f59e0b" radius={[2, 2, 0, 0]} name="Pending" />
                    <Bar dataKey="flagged" fill="#ef4444" radius={[2, 2, 0, 0]} name="Flagged" />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Difficulty Distribution</CardTitle></CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={200}>
                  <PieChart>
                    <Pie data={difficultyData} dataKey="count" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={({ name, value }) => `${name}: ${value}`}>
                      {difficultyData.map((entry, i) => <Cell key={i} fill={entry.fill} />)}
                    </Pie>
                    <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8 }} />
                  </PieChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-sm">Flagged Questions</CardTitle></CardHeader>
            <CardContent>
              {liveQuestions.filter((q) => q.status === "flagged").length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">No flagged questions.</p>
              ) : (
                <div className="space-y-3">
                  {liveQuestions.filter((q) => q.status === "flagged").map((q) => (
                    <div key={q.questionId} className="flex items-center gap-3 text-sm">
                      <AlertTriangle className="h-4 w-4 text-red-400 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <span className="font-medium">{q.exam}</span>
                        <span className="text-muted-foreground mx-1">·</span>
                        <span className="text-muted-foreground truncate">{q.objective}</span>
                      </div>
                      {q.qualityScore != null && (
                        <span className="text-red-400 font-medium shrink-0">{Math.round(q.qualityScore * 100)}% quality</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="requests" className="space-y-6 mt-4">

          {/* ── Section 1: User Certification Requests (automatic lifecycle) ── */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">User Certification Requests</h3>
              <Button variant="ghost" size="sm" onClick={() => certificationApi.adminGetUserCertRequests().then(setUserCertRequests).catch(() => {})}>
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
            {userCertRequests.length === 0 ? (
              <Card>
                <CardContent className="py-6 text-center text-sm text-muted-foreground">
                  <Users className="h-8 w-8 mx-auto mb-2 opacity-40" />
                  No user certification requests yet.
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-2">
                {userCertRequests.map((req) => (
                  <Card key={req.id} className={`border-l-4 ${req.lifecycleStatus === "ready" ? "border-l-green-500" : req.lifecycleStatus === "failed" ? "border-l-red-500" : "border-l-blue-500"}`}>
                    <CardContent className="py-3">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap mb-1">
                            {req.resolvedCode && <Badge variant="info">{req.resolvedCode}</Badge>}
                            <Badge variant={req.lifecycleStatus === "ready" ? "success" : req.lifecycleStatus === "failed" ? "destructive" : "warning"}>
                              {req.lifecycleStatus.replaceAll("_", " ")}
                            </Badge>
                            <span className="text-sm font-medium truncate">{req.inputText}</span>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {req.userEmail} ({req.userName}) · {new Date(req.createdAt).toLocaleDateString()}
                          </p>
                          {req.certName && req.certName !== req.inputText && (
                            <p className="text-xs text-muted-foreground mt-0.5">Matched: {req.certName}</p>
                          )}
                        </div>
                        {req.resolvedCode && req.lifecycleStatus === "ready" && (
                          <Link href={`/exams/${encodeURIComponent(req.resolvedCode)}`}>
                            <Button size="sm" variant="outline" className="gap-1 text-xs shrink-0">
                              View exam <ExternalLink className="h-3 w-3" />
                            </Button>
                          </Link>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>

          {/* ── Section 2: Structured Course Requests (HITL approval) ── */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Structured Course Requests</h3>
              <div className="flex gap-2">
                {["pending", "approved", "rejected", "all"].map((f) => (
                  <Button
                    key={f}
                    variant={courseRequestsFilter === f ? "default" : "outline"}
                    size="sm"
                    className="capitalize"
                    onClick={() => setCourseRequestsFilter(f)}
                  >
                    {f}
                  </Button>
                ))}
                <Button variant="ghost" size="sm" onClick={() => setCourseRequestsFilter((prev) => prev)}>
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            {courseRequestsError && <p className="text-sm text-destructive" role="alert">{courseRequestsError}</p>}

            {courseRequests.length === 0 && !courseRequestsError && (
              <Card>
                <CardContent className="py-6 text-center text-sm text-muted-foreground">
                  <BookOpen className="h-8 w-8 mx-auto mb-2 opacity-40" />
                  No structured course requests with status &quot;{courseRequestsFilter}&quot;.
                </CardContent>
              </Card>
            )}

          <div className="space-y-3">
            {courseRequests.map((req) => (
              <Card key={req.id} className={`border-l-4 ${req.status === "approved" ? "border-l-green-500" : req.status === "rejected" ? "border-l-gray-500" : "border-l-yellow-500"}`}>
                <CardContent className="py-3 space-y-2">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <Badge variant="info">{req.examCode}</Badge>
                        <Badge variant={req.status === "approved" ? "success" : req.status === "rejected" ? "secondary" : "warning"}>
                          {req.status}
                        </Badge>
                        <span className="text-sm font-medium truncate">{req.examTitle}</span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {req.userEmail ?? "Unknown user"} · {new Date(req.createdAt).toLocaleDateString()}
                      </p>
                      {req.rawNotes && <p className="text-xs text-muted-foreground mt-1 italic">&quot;{req.rawNotes}&quot;</p>}
                      {req.adminNotes && (
                        <p className="text-xs text-muted-foreground mt-1">
                          <span className="font-medium">Admin note:</span> {req.adminNotes}
                        </p>
                      )}
                      <details className="mt-2">
                        <summary className="text-xs text-muted-foreground cursor-pointer hover:text-foreground">
                          {req.sourceUrls.length} source URL{req.sourceUrls.length !== 1 ? "s" : ""}
                        </summary>
                        <ul className="mt-1 space-y-1 pl-3">
                          {req.sourceUrls.map((url, i) => (
                            <li key={i} className="flex items-center gap-1">
                              <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-400 hover:underline truncate max-w-xs">
                                {url}
                              </a>
                              <ExternalLink className="h-2.5 w-2.5 shrink-0 text-blue-400" />
                            </li>
                          ))}
                        </ul>
                      </details>
                    </div>

                    {req.status === "pending" && (
                      <div className="flex gap-1.5 shrink-0">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 hover:text-green-400"
                          title="Approve"
                          onClick={() => void handleCourseApprove(req.id)}
                        >
                          <ThumbsUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 hover:text-red-400"
                          title="Reject"
                          onClick={() => { setRejectingId(req.id); setRejectNotes(""); }}
                        >
                          <ThumbsDown className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>

                  {rejectingId === req.id && (
                    <div className="flex gap-2 items-center mt-2">
                      <input
                        type="text"
                        placeholder="Optional rejection reason..."
                        value={rejectNotes}
                        onChange={(e) => setRejectNotes(e.target.value)}
                        className="flex-1 h-8 rounded-md border border-border bg-background px-3 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                      <Button size="sm" variant="destructive" onClick={() => void handleCourseReject(req.id)}>
                        Confirm Reject
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setRejectingId(null)}>
                        Cancel
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
          </div>
        </TabsContent>

        <TabsContent value="generation" className="space-y-4 mt-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <AdminStat icon={<Zap className="h-5 w-5 text-yellow-400" />} label="Generated Today" value="47" delta="via API requests" />
            <AdminStat icon={<Shield className="h-5 w-5 text-green-400" />} label="Grounding Avg" value="0.93" delta="Above threshold (0.75)" />
            <AdminStat icon={<AlertTriangle className="h-5 w-5 text-red-400" />} label="Blocked (Low Confidence)" value="5" delta="Below 0.75 threshold" />
          </div>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-sm">Generation Pipeline Status</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {[
                { step: "Azure AI Search Retrieval", status: "healthy", latency: "142ms", docs: "Top-5 chunks retrieved" },
                { step: "Context Compression", status: "healthy", latency: "8ms", docs: "Max 4096 tokens" },
                { step: "GPT-4o Generation", status: "healthy", latency: "2.1s", docs: "Question + Answer + Explanation" },
                { step: "Grounding Validator", status: "healthy", latency: "15ms", docs: "Threshold: 0.75" },
                { step: "Quality Scorer", status: "healthy", latency: "12ms", docs: "Blueprint alignment check" },
                { step: "Duplicate Detector", status: "healthy", latency: "35ms", docs: "Cosine similarity > 0.92 blocked" },
              ].map((s) => (
                <div key={s.step} className="flex items-center justify-between text-sm">
                  <div className="flex items-center gap-2">
                    <div className={`w-2 h-2 rounded-full ${s.status === "healthy" ? "bg-green-400" : "bg-red-400"}`} />
                    <span className="font-medium">{s.step}</span>
                  </div>
                  <div className="flex items-center gap-3 text-muted-foreground text-xs">
                    <span>{s.docs}</span>
                    <span className="text-primary">{s.latency}</span>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ── Blueprint Modal ─────────────────────────────────────────── */}
      {blueprintModal && (() => {
        const totalWeight = blueprintModal.domains.reduce((s, d) => s + (Number(d.weight) || 0), 0);
        const weightOk = totalWeight >= 95 && totalWeight <= 105;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setBlueprintModal(null)}>
            <div className="bg-card border border-border rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between px-5 py-4 border-b border-border">
                <div>
                  <h2 className="font-semibold text-base flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-purple-400" />
                    {blueprintModal.domains.length > 0 ? "Edit Blueprint" : "Set Certification Blueprint"}
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">{blueprintModal.code}</p>
                </div>
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setBlueprintModal(null)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>

              <div className="overflow-y-auto flex-1 px-5 py-4 space-y-4">
                {/* ── Exam Metadata ── */}
                <div className="space-y-3">
                  <div>
                    <label className="text-xs font-medium text-muted-foreground mb-1 block">Exam Name</label>
                    <input
                      type="text"
                      value={blueprintModal.examName}
                      onChange={(e) => setBlueprintModal((prev) => prev ? { ...prev, examName: e.target.value } : prev)}
                      placeholder="e.g. Microsoft Certified: AI Engineer Associate"
                      className="w-full h-8 rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-1 block">Total Questions</label>
                      <input
                        type="number"
                        value={blueprintModal.totalQuestions}
                        min={1}
                        max={300}
                        onChange={(e) => setBlueprintModal((prev) => prev ? { ...prev, totalQuestions: Number(e.target.value) } : prev)}
                        className="w-full h-8 rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-1 block">Duration (minutes)</label>
                      <input
                        type="number"
                        value={blueprintModal.durationMinutes}
                        min={1}
                        onChange={(e) => setBlueprintModal((prev) => prev ? { ...prev, durationMinutes: Number(e.target.value) } : prev)}
                        className="w-full h-8 rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-1 block">Passing Score (out of 1000)</label>
                      <input
                        type="number"
                        value={blueprintModal.passingScore}
                        min={0}
                        max={1000}
                        onChange={(e) => setBlueprintModal((prev) => prev ? { ...prev, passingScore: Number(e.target.value) } : prev)}
                        className="w-full h-8 rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-1 block">Exam Cost (USD)</label>
                      <input
                        type="number"
                        value={blueprintModal.examCost}
                        min={0}
                        onChange={(e) => setBlueprintModal((prev) => prev ? { ...prev, examCost: Number(e.target.value) } : prev)}
                        className="w-full h-8 rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
                      Question Types <span className="font-normal">(leave empty = all types allowed)</span>
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {["MultipleChoiceSingle","MultipleChoiceMultiple","DragAndDrop","CaseStudy","Hotspot","YesNo","MatchFollowing","BestAnswer","ScenarioArchitecture","BuildList"].map((qt) => {
                        const active = blueprintModal.allowedQuestionTypes.includes(qt);
                        return (
                          <button
                            key={qt}
                            type="button"
                            onClick={() => setBlueprintModal((prev) => {
                              if (!prev) return prev;
                              const types = active
                                ? prev.allowedQuestionTypes.filter((t) => t !== qt)
                                : [...prev.allowedQuestionTypes, qt];
                              return { ...prev, allowedQuestionTypes: types };
                            })}
                            className={`rounded-full px-2.5 py-0.5 text-xs border transition-colors ${
                              active
                                ? "bg-purple-500/20 border-purple-500/50 text-purple-300"
                                : "bg-muted/30 border-border text-muted-foreground hover:border-purple-500/30 hover:text-foreground"
                            }`}
                          >
                            {qt.replace(/([A-Z])/g, " $1").trim()}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="border-t border-border/50 pt-1">
                  <p className="text-xs font-semibold text-muted-foreground mb-3 uppercase tracking-wide">Exam Domains</p>
                  <div className="flex items-center gap-3">
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5 text-purple-400 border-purple-400/30 hover:bg-purple-400/10"
                      onClick={() => void handleGenerateBlueprint()}
                      disabled={generatingBlueprint}
                    >
                      {generatingBlueprint ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                      {generatingBlueprint ? "Analysing content…" : "Auto-generate domains with AI"}
                    </Button>
                    <span className="text-xs text-muted-foreground">or add manually below</span>
                  </div>
                </div>

                {blueprintError && <p className="text-sm text-destructive" role="alert">{blueprintError}</p>}

                {blueprintModal.domains.length === 0 && !generatingBlueprint && (
                  <p className="text-sm text-muted-foreground text-center py-4 border border-dashed border-border rounded-lg">
                    Click &quot;Auto-generate domains with AI&quot; or add domains manually.
                  </p>
                )}

                <div className="space-y-3">
                  {blueprintModal.domains.map((domain, i) => (
                    <div key={i} className="rounded-lg border border-border p-3 space-y-2">
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={domain.name}
                          onChange={(e) => updateDomain(i, "name", e.target.value)}
                          placeholder="Domain name"
                          className="flex-1 h-8 rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                        />
                        <input
                          type="number"
                          value={domain.weight}
                          min={0}
                          max={100}
                          onChange={(e) => updateDomain(i, "weight", Number(e.target.value))}
                          className="w-16 h-8 rounded-md border border-border bg-background px-2 text-sm text-center focus:outline-none focus:ring-1 focus:ring-ring"
                        />
                        <span className="text-xs text-muted-foreground self-center">%</span>
                        <Button variant="ghost" size="icon" className="h-8 w-8 hover:text-red-400 shrink-0" onClick={() => removeDomain(i)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                      <textarea
                        value={domain.objectives.join("\n")}
                        onChange={(e) => updateDomain(i, "objectives", e.target.value.split("\n").filter(Boolean))}
                        placeholder={"Objective 1\nObjective 2\nObjective 3"}
                        rows={3}
                        className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring resize-none"
                      />
                    </div>
                  ))}
                </div>

                <Button variant="ghost" size="sm" className="gap-1.5 text-xs" onClick={addDomain}>
                  <Plus className="h-3.5 w-3.5" /> Add Domain
                </Button>
              </div>

              <div className="border-t border-border px-5 py-3 flex items-center justify-between gap-3">
                <span className={`text-xs font-medium ${weightOk ? "text-green-400" : "text-yellow-400"}`}>
                  Total weight: {totalWeight}% {weightOk ? "✓" : "(must be ~100)"}
                </span>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setBlueprintModal(null)}>Cancel</Button>
                  <Button
                    variant="azure"
                    size="sm"
                    disabled={!weightOk || blueprintModal.domains.length === 0 || savingBlueprint}
                    onClick={() => void handleSaveBlueprint()}
                    className="gap-1.5"
                  >
                    {savingBlueprint ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />}
                    {savingBlueprint ? "Saving…" : "Save Blueprint"}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {sourcesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setSourcesModal(null)}>
          <div className="bg-background border border-border rounded-xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-border">
              <div>
                <h2 className="text-sm font-semibold">Manage Sources</h2>
                <p className="text-xs text-muted-foreground mt-0.5">{sourcesModal.code}</p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 text-xs"
                  disabled={reindexingAll || sourcesLoading}
                  onClick={() => void handleReindexAllSources()}
                  title="Re-ingest all sources into the search index (use after renaming a cert code)"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${reindexingAll ? "animate-spin" : ""}`} />
                  {reindexingAll ? "Queuing…" : "Reindex All"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 text-xs text-orange-400 border-orange-400/30 hover:bg-orange-400/10"
                  disabled={clearingCache}
                  onClick={() => void handleClearQuestionCache()}
                  title="Clear cached questions — next session will regenerate fresh questions from current content"
                >
                  <Trash2 className={`h-3.5 w-3.5 ${clearingCache ? "animate-pulse" : ""}`} />
                  {clearingCache ? "Clearing…" : "Clear Q Cache"}
                </Button>
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setSourcesModal(null)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div className="overflow-y-auto flex-1 px-5 py-3 space-y-3">
              {sourcesLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              ) : sourcesModal.sources.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">No sources yet. Add a URL or upload a file below.</p>
              ) : (
                <div className="space-y-2">
                  {sourcesModal.sources.map((source) => (
                    <div key={source.id} className="rounded-md border border-border p-2.5 flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                          <Badge variant={source.status === "indexed" ? "success" : source.status === "failed" || source.status === "index_failed" ? "destructive" : "warning"} className="text-[10px]">
                            {source.status}
                          </Badge>
                          <Badge variant="outline" className="text-[10px]">
                            {source.sourceType === "manual_url" ? "URL" : source.sourceType === "uploaded_file" ? "File" : "Auto"}
                          </Badge>
                          {source.contentCategory && (
                            <Badge variant="secondary" className="text-[10px]">
                              {CATEGORY_LABELS[source.contentCategory] ?? source.contentCategory}
                            </Badge>
                          )}
                          {source.chunkCount > 0 && (
                            <span className="text-[10px] text-muted-foreground">{source.chunkCount} chunks</span>
                          )}
                        </div>
                        <p className="text-xs font-medium truncate">{source.title || source.fileName || source.url}</p>
                        {source.url !== source.title && source.sourceType !== "uploaded_file" && (
                          <p className="text-[10px] text-muted-foreground truncate">{source.url}</p>
                        )}
                        {source.error && <p className="text-[10px] text-destructive mt-0.5 line-clamp-2">{source.error}</p>}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {(source.sourceType === "manual_url" || source.sourceType === "uploaded_file") && (
                          <Button variant="ghost" size="icon" className="h-6 w-6" title="Reindex" onClick={() => void handleReindexSource(source.id)}>
                            <RefreshCw className="h-3 w-3" />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive hover:text-destructive" title="Delete" onClick={() => void handleDeleteSource(source.id)}>
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {coverage && (
              <div className="border-t border-border px-5 py-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold">Content Coverage</span>
                  <span className="text-xs font-bold text-primary">{coverage.completenessScore}%</span>
                </div>
                <Progress value={coverage.completenessScore} className="h-1.5 mb-2" />
                <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
                  {(Object.entries(coverage.categories) as [ContentCategory, { label: string; count: number; chunks: number }][]).map(([cat, detail]) => (
                    <div key={cat} className="flex items-center justify-between text-[10px]">
                      <span className={detail.count > 0 ? "text-foreground font-medium" : "text-muted-foreground"}>{detail.label}</span>
                      <span className={detail.count > 0 ? "text-foreground" : "text-muted-foreground"}>
                        {detail.count > 0 ? `${detail.count} src · ${detail.chunks} chunks` : "—"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="border-t border-border px-5 py-3 space-y-2">
              <div className="flex gap-2">
                <select
                  value={urlCategory}
                  onChange={(e) => setUrlCategory(e.target.value as ContentCategory)}
                  className="rounded-md border border-border bg-background px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                >
                  {CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="https://... (add URL)"
                  value={addUrlInput}
                  onChange={(e) => setAddUrlInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void handleAddUrl()}
                  className="flex-1 rounded-md border border-border bg-background px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                />
                <Button size="sm" onClick={() => void handleAddUrl()} disabled={addingUrl || !addUrlInput.trim()}>
                  {addingUrl ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Add
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value as ContentCategory)}
                  className="rounded-md border border-border bg-background px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring shrink-0"
                >
                  {CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
                <label className="flex items-center gap-2 cursor-pointer flex-1">
                  <div className="border border-dashed border-border rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:border-primary/50 transition-colors flex items-center gap-2 flex-1">
                    {uploadingFile ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                    {uploadingFile ? "Uploading…" : "Upload files (PDF, DOCX, TXT, HTML)"}
                  </div>
                  <input type="file" multiple accept=".pdf,.docx,.txt,.html,.htm,.md" className="hidden" onChange={(e) => void handleFileUpload(e)} disabled={uploadingFile} />
                </label>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function AdminStat({ icon, label, value, delta }: { icon: React.ReactNode; label: string; value: string; delta: string }) {
  return (
    <Card>
      <CardContent className="pt-6 flex items-center gap-3">
        <div className="p-2 rounded-lg bg-muted/50 shrink-0">{icon}</div>
        <div>
          <div className="text-2xl font-bold">{value}</div>
          <div className="text-xs text-muted-foreground">{label}</div>
          <div className="text-xs text-muted-foreground mt-0.5">{delta}</div>
        </div>
      </CardContent>
    </Card>
  );
}
