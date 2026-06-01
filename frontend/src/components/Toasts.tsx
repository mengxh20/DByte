import { useCallback, useState } from 'react';

export interface Toast {
  id: number;
  type: 'success' | 'warn' | 'danger' | 'info';
  message: string;
}

let nextId = 1;

export function useToasts(maxAlive = 4) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback(
    (type: Toast['type'], message: string, durationMs = 2500) => {
      const id = nextId++;
      setToasts((curr) => {
        const next = [...curr, { id, type, message }];
        return next.slice(-maxAlive);
      });
      window.setTimeout(() => {
        setToasts((curr) => curr.filter((t) => t.id !== id));
      }, durationMs);
    },
    [maxAlive],
  );
  return { toasts, push };
}

export function ToastStack({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toast-stack">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.type}`}>
          {t.message}
        </div>
      ))}
    </div>
  );
}
