import { useCallback, useEffect, useRef, useState } from 'react';

export interface Toast {
  id: string;
  msg: string;
}

const MAX_TOASTS = 5;

export function useToasts(autoDismissMs = 4000) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const addToast = useCallback((msg: string) => {
    const id = crypto.randomUUID();
    setToasts(prev => [...prev.slice(-(MAX_TOASTS - 1)), { id, msg }]);
    const timer = setTimeout(() => {
      timersRef.current.delete(timer);
      setToasts(prev => prev.filter(t => t.id !== id));
    }, autoDismissMs);
    timersRef.current.add(timer);
  }, [autoDismissMs]);

  return { toasts, addToast };
}
