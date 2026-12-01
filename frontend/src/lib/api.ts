import axios from "axios";
import {
  Question,
  QuestionGenerationRequest,
  ExamSession,
  QuestionFeedback,
  StudyProgress,
  ExamBlueprint,
} from "@/types/exam";

function snakeToCamel(s: string): string {
  return s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
}

function toCamelCase(obj: unknown): unknown {
  if (Array.isArray(obj)) return obj.map(toCamelCase);
  if (obj !== null && typeof obj === "object") {
    return Object.fromEntries(
      Object.entries(obj as Record<string, unknown>).map(([k, v]) => [
        snakeToCamel(k),
        toCamelCase(v),
      ])
    );
  }
  return obj;
}

const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/v1",
  headers: { "Content-Type": "application/json" },
  timeout: 300000,
});

api.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    const token = localStorage.getItem("certmaster-token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

api.interceptors.response.use(
  (r) => {
    r.data = toCamelCase(r.data);
    return r;
  },
  (err) => {
    if (err.response?.status === 401 && typeof window !== "undefined") {
      window.location.href = "/login";
    }
    return Promise.reject(err);
  }
);

export const examApi = {
  generateQuestions: (req: QuestionGenerationRequest) =>
    api.post<Question[]>("/questions/generate", req).then((r) => r.data),

  getQuestion: (id: string) =>
    api.get<Question>(`/questions/${id}`).then((r) => r.data),

  getBlueprint: (examCode: string) =>
    api.get<ExamBlueprint>(`/exams/${examCode}/blueprint`).then((r) => r.data),

  startSession: (examCode: string, mode: string, count: number, opts?: { difficulty?: string; domain?: string; questionType?: string }) =>
    api.post<ExamSession>("/sessions/", { exam_code: examCode, mode, count, difficulty: opts?.difficulty, domain: opts?.domain, question_type: opts?.questionType }).then((r) => r.data),

  getSession: (sessionId: string) =>
    api.get<ExamSession>(`/sessions/${sessionId}`).then((r) => r.data),

  submitSession: (sessionId: string, answers: Record<string, string[]>) =>
    api.post(`/sessions/${sessionId}/submit`, { answers }).then((r) => r.data),

  saveAnswer: (sessionId: string, questionId: string, selectedOptions: string[]) =>
    api.patch(`/sessions/${sessionId}/answers/${questionId}`, { selectedOptions }).then((r) => r.data),

  submitFeedback: (feedback: QuestionFeedback) =>
    api.post("/questions/feedback", feedback).then((r) => r.data),

  getProgress: (examCode: string) =>
    api.get<StudyProgress>(`/progress/${examCode}`).then((r) => r.data),

  getExams: () =>
    api.get<ExamBlueprint[]>("/exams/").then((r) => r.data),

  adminGetQuestions: (params?: { status?: string; exam?: string; page?: number }) =>
    api.get("/admin/questions", { params }).then((r) => r.data),

  adminApproveQuestion: (id: string) =>
    api.patch(`/admin/questions/${id}/approve`).then((r) => r.data),

  adminRejectQuestion: (id: string, reason: string) =>
    api.patch(`/admin/questions/${id}/reject`, { reason }).then((r) => r.data),

  adminRegenerateQuestion: (id: string) =>
    api.post(`/admin/questions/${id}/regenerate`).then((r) => r.data),

  adminGetMetrics: () =>
    api.get("/admin/metrics").then((r) => r.data),

  adminIndexDocuments: (formData: FormData) =>
    api.post("/admin/index", formData, { headers: { "Content-Type": "multipart/form-data" } }).then((r) => r.data),

  adminReindex: () =>
    api.post("/admin/reindex").then((r) => r.data),
};

export interface RequestedCertification {
  id: string;
  inputText: string;
  resolvedCode: string | null;
  status: string;
  candidateCodes: string[];
  createdAt: string;
  lifecycleStatus: string;
  lifecycleError: string | null;
  metadataSourceUrl: string | null;
  sourceCount: number;
  indexedChunks: number;
  sources: Array<{ url: string; title: string; status: string; error: string | null }>;
}

export type ContentCategory = "mock_exam" | "pdf_guide" | "url_content" | "course_material" | "notes";

export interface SourceRow {
  id: number;
  code: string;
  url: string;
  title: string;
  status: string;
  error: string | null;
  sourceType: "discovered" | "manual_url" | "uploaded_file";
  contentCategory: ContentCategory | null;
  chunkCount: number;
  fileName: string | null;
  updatedAt: string | null;
}

export interface CoverageCategoryDetail {
  label: string;
  count: number;
  chunks: number;
}

export interface CoverageSummary {
  code: string;
  categories: Record<ContentCategory, CoverageCategoryDetail>;
  completenessScore: number;
  totalChunks: number;
  readyForGeneration: boolean;
}

export const certificationApi = {
  listMine: () =>
    api.get<RequestedCertification[]>("/certifications/").then((r) => r.data),

  addMine: (inputText: string, examCode?: string) =>
    api.post<RequestedCertification>("/certifications/", { input_text: inputText, ...(examCode ? { exam_code: examCode } : {}) }).then((r) => r.data),

  getStatus: (code: string) =>
    api.get<RequestedCertification>(`/certifications/${encodeURIComponent(code)}/status`).then((r) => r.data),

  removeMine: (id: string) =>
    api.delete(`/certifications/${id}`).then((r) => r.data),

  adminList: () =>
    api.get<{ certifications: Array<{
      code: string;
      name: string;
      provider: string;
      lifecycleStatus: string;
      lifecycleError: string | null;
      metadataSourceUrl: string | null;
      sourceCount: number;
      indexedChunks: number;
    }> }>("/admin/certifications").then((r) => r.data.certifications),

  adminRetry: (code: string) =>
    api.post(`/certifications/${encodeURIComponent(code)}/retry`).then((r) => r.data),

  adminGenerateBlueprint: (code: string) =>
    api.get<{
      domains: Array<{ name: string; weight: number; objectives: string[] }>;
      totalQuestions?: number;
      durationMinutes?: number;
      passingScore?: number;
    }>(
      `/admin/certifications/${encodeURIComponent(code)}/generate-blueprint`
    ).then((r) => r.data),

  adminSetBlueprint: (code: string, payload: {
    domains: Array<{ name: string; weight: number; objectives: string[] }>;
    provider?: string;
    examName?: string;
    totalQuestions?: number;
    durationMinutes?: number;
    passingScore?: number;
    examCost?: number;
    allowedQuestionTypes?: string[];
  }) =>
    api.post(`/admin/certifications/${encodeURIComponent(code)}/set-blueprint`, {
      domains: payload.domains,
      ...(payload.provider ? { provider: payload.provider } : {}),
      ...(payload.examName ? { exam_name: payload.examName } : {}),
      ...(payload.totalQuestions ? { total_questions: payload.totalQuestions } : {}),
      ...(payload.durationMinutes ? { duration_minutes: payload.durationMinutes } : {}),
      ...(payload.passingScore ? { passing_score: payload.passingScore } : {}),
      ...(payload.examCost !== undefined ? { exam_cost: payload.examCost } : {}),
      ...(payload.allowedQuestionTypes?.length ? { allowed_question_types: payload.allowedQuestionTypes } : {}),
    }).then((r) => r.data),

  getSources: (code: string) =>
    api.get<{ sources: SourceRow[] }>(`/admin/certifications/${encodeURIComponent(code)}/sources`).then((r) => r.data.sources),

  addSource: (code: string, url: string, title?: string, category?: ContentCategory) =>
    api.post<SourceRow>(`/admin/certifications/${encodeURIComponent(code)}/sources`, { url, title, category }).then((r) => r.data),

  uploadFiles: (code: string, formData: FormData) =>
    api.post<{ results: Array<{ filename: string; sourceId: number; status: string }> }>(
      `/admin/certifications/${encodeURIComponent(code)}/sources/upload`,
      formData,
      { headers: { "Content-Type": "multipart/form-data" } }
    ).then((r) => r.data),

  getCoverage: (code: string) =>
    api.get<CoverageSummary>(`/admin/certifications/${encodeURIComponent(code)}/coverage`).then((r) => r.data),

  deleteSource: (code: string, sourceId: number) =>
    api.delete(`/admin/certifications/${encodeURIComponent(code)}/sources/${sourceId}`).then((r) => r.data),

  reindexSource: (code: string, sourceId: number) =>
    api.post<{ sourceId: number; status: string }>(`/admin/certifications/${encodeURIComponent(code)}/sources/${sourceId}/reindex`).then((r) => r.data),

  reindexAllSources: (code: string) =>
    api.post<{ queued: number; skipped: number }>(`/admin/certifications/${encodeURIComponent(code)}/sources/reindex-all`).then((r) => r.data),

  clearQuestionCache: (code: string) =>
    api.delete<{ deleted: number; examCode: string }>(`/admin/certifications/${encodeURIComponent(code)}/questions/cache`).then((r) => r.data),

  getQuestionPoolStats: (code: string) =>
    api.get<{ total: number; pending: number; approved: number }>(`/admin/questions`, { params: { exam: code } }).then((r) => r.data),

  getPendingRequests: () =>
    api.get<{ count: number; items: PendingRequestItem[] }>("/admin/requests/pending-count").then((r) => r.data),

  adminGetUserCertRequests: () =>
    api.get<{ requests: AdminUserCertRequest[] }>("/admin/user-cert-requests").then((r) => r.data.requests),
};

export interface PendingRequestItem {
  id: string;
  inputText: string;
  resolvedCode: string | null;
  certName: string | null;
  lifecycleStatus: string;
}

export interface AdminUserCertRequest {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  inputText: string;
  resolvedCode: string | null;
  certName: string | null;
  lifecycleStatus: string;
  createdAt: string;
}

export interface PendingDocumentRequest {
  id: number;
  examCode: string;
  examTitle: string;
  sourceUrls: string[];
  rawNotes: string | null;
  status: "pending" | "approved" | "rejected";
  adminNotes: string | null;
  createdAt: string;
  updatedAt: string | null;
  userEmail?: string;
  userName?: string;
}

export const courseRequestApi = {
  submit: (data: { examCode: string; examTitle: string; sourceUrls: string[]; rawNotes?: string }) =>
    api.post<PendingDocumentRequest>("/courses/request", {
      exam_code: data.examCode,
      exam_title: data.examTitle,
      source_urls: data.sourceUrls,
      raw_notes: data.rawNotes,
    }).then((r) => r.data),

  myRequests: () =>
    api.get<PendingDocumentRequest[]>("/courses/my-requests").then((r) => r.data),

  adminPending: (status?: string) =>
    api.get<PendingDocumentRequest[]>("/courses/pending", { params: status ? { status } : {} }).then((r) => r.data),

  adminReview: (requestId: number, action: "approve" | "reject", adminNotes?: string) =>
    api.post<PendingDocumentRequest>(`/courses/${requestId}/review`, {
      action,
      admin_notes: adminNotes,
    }).then((r) => r.data),
};

export const plannerApi = {
  generatePlan: (req: {
    exam_code: string;
    exam_date: string;
    daily_hours: number;
    experience_level: string;
    weak_domains: string[];
  }) => api.post("/planner/generate", req).then((r) => r.data),
};

export const assistantApi = {
  chat: (req: {
    message: string;
    exam_code?: string;
    conversation_history: { role: string; content: string }[];
  }) => api.post("/assistant/chat", req).then((r) => r.data),
};

export const authApi = {
  login: (email: string, password: string) =>
    api.post("/auth/login", { email, password }).then((r) => r.data),

  register: (name: string, email: string, password: string) =>
    api.post("/auth/register", { name, email, password }).then((r) => r.data),

  me: () => api.get("/auth/me").then((r) => r.data),
};

export default api;
