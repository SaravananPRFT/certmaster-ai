"use client";

import React, { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { certificationApi, RequestedCertification } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/hooks/use-toast";
import { CheckCircle2, Loader2, ExternalLink, X, AlertCircle } from "lucide-react";

const FAILED_STATUSES = new Set([
  "source_discovery_failed",
  "provider_unsupported",
  "sources_not_found",
  "indexing_failed",
]);

const FRIENDLY_STATUS: Record<string, string> = {
  source_discovery_failed: "Could not find official study materials for this certification.",
  provider_unsupported: "Automatic source discovery is not supported for this provider. An admin can add materials manually.",
  sources_not_found: "No relevant study materials were found for this certification.",
  indexing_failed: "Content was found but could not be indexed. Contact your admin.",
  metadata_pending: "Content indexed — waiting for admin to configure exam structure.",
  queued: "Queued for processing...",
  discovery_pending: "Discovering sources...",
  discovering_sources: "Discovering sources...",
  ingesting_sources: "Indexing content...",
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
                <li key={request.id} className={`flex flex-wrap items-start justify-between gap-3 rounded-md border p-3 ${FAILED_STATUSES.has(request.lifecycleStatus) ? "border-destructive/40 bg-destructive/5" : ""}`}>
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    {FAILED_STATUSES.has(request.lifecycleStatus) ? (
                      <AlertCircle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
                    ) : (
                      <Loader2 className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0 animate-spin" />
                    )}
                    <div className="min-w-0">
                      <p className="font-medium">{request.inputText}</p>
                      <p className="text-sm text-muted-foreground">
                        {FRIENDLY_STATUS[request.lifecycleStatus] ?? request.lifecycleStatus.replaceAll("_", " ")}
                        {!FAILED_STATUSES.has(request.lifecycleStatus) && request.indexedChunks > 0 && ` · ${request.indexedChunks} chunks`}
                      </p>
                      {request.metadataSourceUrl && (
                        <a
                          className="inline-flex items-center gap-1 text-xs text-muted-foreground underline mt-1"
                          href={request.metadataSourceUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Official source <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {request.candidateCodes.length > 1 && (
                        <p className="text-xs text-muted-foreground mt-1">Matches: {request.candidateCodes.join(", ")}</p>
                      )}
                    </div>
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={() => void handleRemove(request.id)}>
                    Remove
                  </Button>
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
