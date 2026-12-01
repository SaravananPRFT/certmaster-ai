"use client";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { courseRequestApi, PendingDocumentRequest } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BookOpen, Plus, Trash2, Send, Lock, LogIn, Loader2 } from "lucide-react";

export default function CourseRequestPage() {
  const { isAuthenticated } = useAuth();

  const [examCode, setExamCode] = useState("");
  const [examTitle, setExamTitle] = useState("");
  const [sourceUrls, setSourceUrls] = useState<string[]>([""]);
  const [rawNotes, setRawNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  const [myRequests, setMyRequests] = useState<PendingDocumentRequest[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) return;
    setLoadingRequests(true);
    courseRequestApi
      .myRequests()
      .then(setMyRequests)
      .finally(() => setLoadingRequests(false));
  }, [isAuthenticated, submitSuccess]);

  if (!isAuthenticated) {
    return (
      <div className="flex items-center justify-center min-h-[calc(100vh-56px)]">
        <Card className="max-w-md w-full text-center">
          <CardContent className="pt-8 pb-8 space-y-4">
            <Lock className="h-12 w-12 text-muted-foreground mx-auto" />
            <h2 className="text-xl font-bold">Sign In Required</h2>
            <p className="text-sm text-muted-foreground">Please sign in to request a new certification course.</p>
            <Link href="/login">
              <Button variant="azure" className="gap-2">
                <LogIn className="h-4 w-4" /> Sign In
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const addUrlRow = () => setSourceUrls((prev) => [...prev, ""]);
  const removeUrlRow = (i: number) =>
    setSourceUrls((prev) => prev.length === 1 ? [""] : prev.filter((_, idx) => idx !== i));
  const updateUrl = (i: number, val: string) =>
    setSourceUrls((prev) => prev.map((u, idx) => idx === i ? val : u));

  const validateUrls = (): string | null => {
    const filled = sourceUrls.filter((u) => u.trim());
    if (!filled.length) return "Add at least one source URL.";
    for (const url of filled) {
      try {
        const parsed = new URL(url.trim());
        if (!["http:", "https:"].includes(parsed.protocol))
          return `URL must start with http or https: ${url}`;
      } catch {
        return `Invalid URL: ${url}`;
      }
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (!examCode.trim()) { setSubmitError("Exam code is required."); return; }
    if (!examTitle.trim()) { setSubmitError("Exam title is required."); return; }
    const urlErr = validateUrls();
    if (urlErr) { setSubmitError(urlErr); return; }

    setSubmitting(true);
    try {
      await courseRequestApi.submit({
        examCode: examCode.trim().toUpperCase(),
        examTitle: examTitle.trim(),
        sourceUrls: sourceUrls.map((u) => u.trim()).filter(Boolean),
        rawNotes: rawNotes.trim() || undefined,
      });
      setSubmitSuccess((v) => !v);
      setExamCode("");
      setExamTitle("");
      setSourceUrls([""]);
      setRawNotes("");
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setSubmitError(msg ?? "Failed to submit request. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const statusVariant = (status: string) => {
    if (status === "approved") return "success";
    if (status === "rejected") return "destructive";
    return "warning";
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-8">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <BookOpen className="h-6 w-6 text-[#0078d4]" /> Request a New Course
        </h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Submit source URLs for a certification exam. An admin will review and approve your request before indexing begins.
        </p>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Course Details</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Exam Code *
                </label>
                <input
                  type="text"
                  value={examCode}
                  onChange={(e) => setExamCode(e.target.value.toUpperCase())}
                  placeholder="e.g. AZ-204"
                  className="w-full h-9 rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Exam Title *
                </label>
                <input
                  type="text"
                  value={examTitle}
                  onChange={(e) => setExamTitle(e.target.value)}
                  placeholder="e.g. Developing Solutions for Microsoft Azure"
                  className="w-full h-9 rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Source URLs *
                </label>
                <Button type="button" variant="ghost" size="sm" onClick={addUrlRow} className="h-6 text-xs gap-1">
                  <Plus className="h-3 w-3" /> Add URL
                </Button>
              </div>
              <div className="space-y-2">
                {sourceUrls.map((url, i) => (
                  <div key={i} className="flex gap-2">
                    <input
                      type="url"
                      value={url}
                      onChange={(e) => updateUrl(i, e.target.value)}
                      placeholder="https://learn.microsoft.com/..."
                      className="flex-1 h-9 rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 hover:text-red-400 shrink-0"
                      onClick={() => removeUrlRow(i)}
                      aria-label="Remove URL"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Notes (optional)
              </label>
              <textarea
                value={rawNotes}
                onChange={(e) => setRawNotes(e.target.value)}
                placeholder="Any context for the reviewer..."
                rows={3}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
              />
            </div>

            {submitError && (
              <p className="text-sm text-destructive" role="alert">{submitError}</p>
            )}

            <Button type="submit" variant="azure" disabled={submitting} className="gap-2">
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {submitting ? "Submitting..." : "Submit Request"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">My Requests</h2>
        {loadingRequests && (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}
        {!loadingRequests && myRequests.length === 0 && (
          <p className="text-sm text-muted-foreground">No requests yet.</p>
        )}
        {myRequests.map((req) => (
          <Card key={req.id} className={`border-l-4 ${req.status === "approved" ? "border-l-green-500" : req.status === "rejected" ? "border-l-gray-500" : "border-l-yellow-500"}`}>
            <CardContent className="py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <Badge variant="info">{req.examCode}</Badge>
                    <Badge variant={statusVariant(req.status)}>{req.status}</Badge>
                    <span className="text-sm font-medium">{req.examTitle}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {req.sourceUrls.length} URL{req.sourceUrls.length !== 1 ? "s" : ""} · Submitted {new Date(req.createdAt).toLocaleDateString()}
                  </p>
                  {req.adminNotes && (
                    <p className="text-xs text-muted-foreground mt-1">
                      <span className="font-medium">Admin:</span> {req.adminNotes}
                    </p>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
