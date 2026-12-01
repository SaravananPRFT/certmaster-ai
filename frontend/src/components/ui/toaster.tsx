"use client";

import React, { useEffect } from "react";
import { X, CheckCircle2, AlertCircle, Info } from "lucide-react";
import { useToastState, registerToastDispatch, ToastMessage } from "@/hooks/use-toast";

function ToastItem({ msg, onDismiss }: { msg: ToastMessage; onDismiss: (id: string) => void }) {
  const Icon =
    msg.variant === "success" ? CheckCircle2 :
    msg.variant === "destructive" ? AlertCircle :
    Info;

  const color =
    msg.variant === "success" ? "text-green-400" :
    msg.variant === "destructive" ? "text-destructive" :
    "text-primary";

  return (
    <div
      className="flex items-start gap-3 rounded-lg border border-border bg-background shadow-lg px-4 py-3 w-80 animate-in slide-in-from-right-5"
      role="alert"
    >
      <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${color}`} />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium">{msg.title}</p>
        {msg.description && (
          <p className="text-xs text-muted-foreground mt-0.5">{msg.description}</p>
        )}
      </div>
      <button
        onClick={() => onDismiss(msg.id)}
        className="shrink-0 text-muted-foreground hover:text-foreground"
        aria-label="Dismiss"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function Toaster() {
  const { toasts, dispatch, dismiss } = useToastState();

  useEffect(() => {
    registerToastDispatch(dispatch);
  }, [dispatch]);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 pointer-events-none">
      {toasts.map((msg) => (
        <div key={msg.id} className="pointer-events-auto">
          <ToastItem msg={msg} onDismiss={dismiss} />
        </div>
      ))}
    </div>
  );
}
