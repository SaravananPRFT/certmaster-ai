"use client";

import React, { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { certificationApi, RequestedCertification } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/hooks/use-toast";
import { CheckCircle2, Loader2, ExternalLink, X, Clock, CheckCircle } from "lucide-react";

const ADMIN_REVIEW_STATUSES = new Set([
  "source_discovery_failed",
  "provider_unsupported",
  "sources_not_found",
  "indexing_failed",
]);

const STEPS = ["Requested", "Admin notified", "In progress", "Ready"] as const;

function getStepIndex(status: string): number {
  if (status === "ready") return 3;
  if (["discovering_sources", "ingesting_sources", "metadata_pending"].includes(status)) return 2;
  if (ADMIN_REVIEW_STATUSES.has(status)) return 1;
  return 0;
}

const ADMIN_REVIEW_MESSAGES: Record<string, string> = {
  provider_unsupported:
    "Our team has been notified and will manually add study materials for this certification. You'll get a notification when it's ready to practice.",
  source_discovery_failed:
    "We couldn't automatically locate official study materials. Our admin team has been notified and will resolve this shortly.",
  sources_not_found:
    "No matching study materials were found automatically. Our admin team will add them manually.",
  indexing_failed:
    "Study materials were found but couldn't be indexed. Our admin team is looking into it.",
};

const PROCESSING_MESSAGES: Record<string, string> = {
  metadata_pending: "Content indexed — admin is configuring the exam structure.",
  queued: "Queued for processing…",
  discovery_pending: "Searching for official study materials…",
  discovering_sources: "Searching for official study materials…",
  ingesting_sources: "Indexing content…",
};

export function CertificationRequests() {
  const { isAuthenticated } = useAuth();
  const [input, setInput] = useState("");
  const [examCode, setExamCode] = useState("");
  const [requests, setRequests] = useState<RequestedCertification[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const prevStatusRef = useRef<Record<string, string>>({});

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const refresh = async () => {
      try {
        const result = await certificationApi.listMine();
        if (!active) return;

        // Detect transitions to "ready" and fire a notification
        result.forEach((item) => {
          const prev = prevStatusRef.current[item.id];
          if (prev && prev !== "ready" && item.lifecycleStatus === "ready") {
            toast({
              variant: "success",
              title: `✓ ${item.inputText} is ready!`,
              description: "Your certification content has been indexed. You can now start practice.",
              duration: 8000,
            });
          }
        });
        prevStatusRef.current = Object.fromEntries(result.map((r) => [r.id, r.lifecycleStatus]));

        setRequests(result);
        const processing = result.some((item) =>
          ["queued", "discovery_pending", "discovering_sources", "ingesting_sources"].includes(item.lifecycleStatus)
        );
        if (processing && attempts < 120) {
          attempts += 1;
          timeout = setTimeout(() => void refresh(), 5000);
        }
      } catch {
        if (active) setError("Could not load your certification list.");
      }
    };
    void refresh();
    return () => {
      active = false;
      if (timeout) clearTimeout(timeout);
    };
  }, [isAuthenticated, refreshKey]);

  if (!isAuthenticated) return null;

  const handleAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = input.trim();
    if (!value) return;

    setSaving(true);
    setError(null);
    try {
      const request = await certificationApi.addMine(value, examCode.trim() || undefined);
      setRequests((current) => [
        request,
        ...current.filter((item) => item.id !== request.id),
      ]);
      setRefreshKey((current) => current + 1);
      setInput("");
      setExamCode("");
    } catch {
      setError("Could not save that certification. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (id: string) => {
    setError(null);
    try {
      await certificationApi.removeMine(id);
      setRequests((current) => current.filter((item) => item.id !== id));
    } catch {
      setError("Could not remove that certification.");
    }
  };

  return (
    <Card className="mb-6">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">My Required Certifications</CardTitle>
        <p className="text-sm text-muted-foreground">
        Enter a certification code, name, or both. New entries are matched to official learning sources and indexed before practice is enabled.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={handleAdd} className="space-y-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <label htmlFor="certification-input" className="sr-only">Certification name</label>
            <input
              id="certification-input"
              className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              maxLength={255}
              placeholder="e.g. Azure Administrator Associate"
            />
            <label htmlFor="exam-code-input" className="sr-only">Exam code (optional)</label>
            <input
              id="exam-code-input"
              className="h-10 w-full sm:w-36 rounded-md border border-input bg-background px-3 text-sm font-mono uppercase"
              value={examCode}
              onChange={(event) => setExamCode(event.target.value.toUpperCase())}
              maxLength={40}
              placeholder="Code e.g. AZ-104"
            />
            <Button type="submit" disabled={saving || input.trim().length < 2}>
              {saving ? "Saving..." : "Add"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Enter the exam code if known (e.g. AZ-104, CCAR-F) — this ensures the correct certification is matched.
          </p>
        </form>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        {requests.length > 0 ? (
          <ul className="space-y-3">
            {requests.map((request) => (
              request.lifecycleStatus === "ready" && request.resolvedCode ? (
                <li key={request.id} className="rounded-md border border-green-500/40 bg-green-500/5 p-4">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="h-5 w-5 text-green-400 mt-0.5 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold">{request.inputText}</p>
                      <p className="text-sm text-muted-foreground mt-0.5">Your practice exam content is ready.</p>
                      <div className="flex flex-wrap items-center gap-3 mt-3">
                        <Link href={`/exams/${encodeURIComponent(request.resolvedCode)}`}>
                          <Button size="sm" variant="azure" className="gap-1.5">
                            Start Practice
                            <span className="text-xs opacity-75">→</span>
                          </Button>
                        </Link>
                        <span className="text-xs text-muted-foreground bg-muted px-2 py-1 rounded font-mono">
                          {request.resolvedCode}
                        </span>
                        {request.metadataSourceUrl && (
                          <a
                            href={request.metadataSourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                          >
                            Official source <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-3">
                        Dismissing this card removes it from your list. You can still access the exam from the Exams page anytime.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRemove(request.id)}
                      className="shrink-0 text-muted-foreground hover:text-foreground p-1 rounded hover:bg-muted transition-colors"
                      title="Dismiss"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              ) : (
                <li key={request.id} className="rounded-md border border-border bg-muted/20 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="font-medium mb-3">{request.inputText}</p>

                      {/* Step progress */}
                      <ol className="flex items-center gap-0 mb-3">
                        {STEPS.map((label, i) => {
                          const step = getStepIndex(request.lifecycleStatus);
                          const done = i < step;
                          const active = i === step;
                          return (
                            <React.Fragment key={label}>
                              <li className="flex flex-col items-center">
                                <span
                                  className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold
                                    ${done ? "bg-green-500 text-white" : active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground border border-border"}`}
                                >
                                  {done ? <CheckCircle className="h-3.5 w-3.5" /> : i + 1}
                                </span>
                                <span className={`mt-1 text-[10px] whitespace-nowrap ${active ? "text-foreground font-medium" : "text-muted-foreground"}`}>
                                  {label}
                                </span>
                              </li>
                              {i < STEPS.length - 1 && (
                                <div className={`h-px flex-1 mx-1 mb-4 ${done ? "bg-green-500" : "bg-border"}`} />
                              )}
                            </React.Fragment>
                          );
                        })}
                      </ol>

                      {/* Status message */}
                      <div className={`flex items-start gap-2 rounded-md p-2 text-sm
                        ${ADMIN_REVIEW_STATUSES.has(request.lifecycleStatus)
                          ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                          : "bg-muted text-muted-foreground"}`}
                      >
                        {ADMIN_REVIEW_STATUSES.has(request.lifecycleStatus) ? (
                          <Clock className="h-4 w-4 mt-0.5 shrink-0" />
                        ) : (
                          <Loader2 className="h-4 w-4 mt-0.5 shrink-0 animate-spin" />
                        )}
                        <span>
                          {ADMIN_REVIEW_MESSAGES[request.lifecycleStatus]
                            ?? PROCESSING_MESSAGES[request.lifecycleStatus]
                            ?? request.lifecycleStatus.replaceAll("_", " ")}
                          {!ADMIN_REVIEW_STATUSES.has(request.lifecycleStatus) && request.indexedChunks > 0
                            && ` · ${request.indexedChunks} chunks indexed`}
                        </span>
                      </div>

                      {request.metadataSourceUrl && (
                        <a
                          className="inline-flex items-center gap-1 text-xs text-muted-foreground underline mt-2"
                          href={request.metadataSourceUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Official source <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRemove(request.id)}
                      className="shrink-0 text-muted-foreground hover:text-foreground p-1 rounded hover:bg-muted transition-colors"
                      title="Remove"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              )
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No required certifications saved yet.</p>
        )}
      </CardContent>
    </Card>
  );
}
