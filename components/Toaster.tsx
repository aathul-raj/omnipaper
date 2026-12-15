'use client';
import { createContext, useCallback, useContext, useRef, useState } from 'react';

type ToastAction = { label: string; run: () => void };
type Toast = { id: number; text: string; actions?: ToastAction[] };
type Ctx = { show: (text: string, actions?: ToastAction[], ms?: number) => void };

const ToastContext = createContext<Ctx>({ show: () => {} });
export const useToast = () => useContext(ToastContext);

export function Toaster({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const show = useCallback((text: string, actions?: ToastAction[], ms = 5200) => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-2), { id, text, actions }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
  }, []);
  const dismiss = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));
  return (
    <ToastContext.Provider value={{ show }}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div className="toast" key={t.id}>
            <span>{t.text}</span>
            {t.actions?.map((a) => (
              <button
                key={a.label}
                onClick={() => {
                  a.run();
                  dismiss(t.id);
                }}
              >
                {a.label}
              </button>
            ))}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
