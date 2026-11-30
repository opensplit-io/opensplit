import { CheckCircle2, CircleAlert } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from './ui';

interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'error';
  action?: { label: string; run: () => void | Promise<void> };
}

interface ToastApi {
  show: (text: string, options?: { tone?: 'ok' | 'error'; action?: Toast['action'] }) => void;
}

const Context = createContext<ToastApi>({ show: () => undefined });

export const useToast = () => useContext(Context);

/** Short messages at the bottom of the screen. A toast with an action (Undo) stays a little longer. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);

  const show = useCallback<ToastApi['show']>((text, options = {}) => {
    const id = next.current++;
    setToasts((all) => [...all.slice(-2), { id, text, tone: options.tone ?? 'ok', ...(options.action ? { action: options.action } : {}) }]);
  }, []);

  return (
    <Context.Provider value={{ show }}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 sm:bottom-6">
        {toasts.map((toast) => (
          <ToastView key={toast.id} toast={toast} onDone={() => dismiss(toast.id)} />
        ))}
      </div>
    </Context.Provider>
  );
}

function ToastView({ toast, onDone }: { toast: Toast; onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, toast.action ? 7000 : 3500);
    return () => clearTimeout(timer);
  }, [toast, onDone]);
  return (
    <div
      className={cx(
        'pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl px-4 py-3 text-sm shadow-lg',
        toast.tone === 'error' ? 'bg-red-600 text-white' : 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900',
      )}
    >
      {toast.tone === 'error' ? <CircleAlert className="size-4 shrink-0" /> : <CheckCircle2 className="size-4 shrink-0 text-brand-300 dark:text-brand-800" />}
      <span className="flex-1">{toast.text}</span>
      {toast.action && (
        <button
          type="button"
          className="font-semibold text-brand-200 hover:underline dark:text-brand-700"
          onClick={() => {
            void toast.action!.run();
            onDone();
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>
  );
}
