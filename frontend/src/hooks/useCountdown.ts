import { useEffect, useRef, useState } from 'react';

export function useCountdown(endsAtMs: number | null | undefined): {
  remaining: number;
  formatted: string;
  isFinished: boolean;
} {
  const [now, setNow] = useState(Date.now());
  const timerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!endsAtMs) return;
    timerRef.current = window.setInterval(() => setNow(Date.now()), 250);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [endsAtMs]);

  if (!endsAtMs) {
    return { remaining: 0, formatted: '--:--', isFinished: false };
  }
  const remaining = Math.max(0, endsAtMs - now);
  const totalSec = Math.ceil(remaining / 1000);
  const m = Math.floor(totalSec / 60).toString().padStart(2, '0');
  const s = (totalSec % 60).toString().padStart(2, '0');
  return { remaining, formatted: `${m}:${s}`, isFinished: remaining === 0 };
}
