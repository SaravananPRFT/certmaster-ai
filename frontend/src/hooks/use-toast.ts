import { useState, useCallback } from "react";

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant?: "default" | "success" | "destructive";
  duration?: number;
}

let _dispatch: ((msg: ToastMessage) => void) | null = null;

export function registerToastDispatch(fn: (msg: ToastMessage) => void) {
  _dispatch = fn;
}

export function toast(msg: Omit<ToastMessage, "id">) {
  if (_dispatch) {
    _dispatch({ ...msg, id: Math.random().toString(36).slice(2) });
  }
}

export function useToastState() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const dispatch = useCallback((msg: ToastMessage) => {
    setToasts((prev) => [...prev.slice(-4), msg]);
    const duration = msg.duration ?? 5000;
    if (duration > 0) {
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== msg.id));
      }, duration);
    }
  }, []);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return { toasts, dispatch, dismiss };
}
