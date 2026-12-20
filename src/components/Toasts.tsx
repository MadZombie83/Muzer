import { CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';
import type { ToastMessage } from '../types';

interface ToastsProps {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}

export default function Toasts({ toasts, onDismiss }: ToastsProps) {
  if (!toasts.length) return null;
  return (
    <div className="toasts" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => {
        const Icon = toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? TriangleAlert : Info;
        return (
          <div key={toast.id} className={`toast toast--${toast.tone}`} role="status">
            <Icon size={18} aria-hidden="true" />
            <span>{toast.message}</span>
            <button type="button" className="toast__close" onClick={() => onDismiss(toast.id)} aria-label="Dismiss message">
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
