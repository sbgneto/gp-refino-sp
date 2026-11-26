import React, { createContext, useContext, useState, useCallback } from 'react';
import { CheckCircle, Info, AlertCircle, X } from 'lucide-react';

export type ToastType = 'success' | 'info' | 'error';

interface ToastEntry {
  id: string;
  message: string;
  type?: ToastType;
}

type ToastContextType = {
  success: (msg: string) => void;
  info: (msg: string) => void;
  error: (msg: string) => void;
};

const ToastContext = createContext<ToastContextType | null>(null);

export const useToast = (): ToastContextType => {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast deve ser usado dentro de um ToastProvider');
  return ctx;
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);

  const push = useCallback((message: string, type: ToastType = 'info') => {
    const id = crypto.randomUUID();
    setToasts(prev => [...prev, { id, message, type }]);

    // Auto dispensar
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4000);
  }, []);

  const api: ToastContextType = {
    success: (m) => push(m, 'success'),
    info: (m) => push(m, 'info'),
    error: (m) => push(m, 'error')
  };

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* Container de Toast */}
      <div className="fixed top-4 right-4 z-[100] flex flex-col gap-2 items-end">
        {toasts.map(t => (
          <div key={t.id} className={`w-96 max-w-full p-4 rounded-lg shadow-2xl flex items-start gap-3 text-sm text-white animate-fade-in border-l-4 ${t.type === 'success' ? 'bg-[#007f3f] border-[#ffc632]' :
            t.type === 'error' ? 'bg-red-700 border-red-900' :
              'bg-[#007f3f] border-[#ffc632]'
            }`}>
            <div className="mt-0.5 text-[#ffc632]">{t.type === 'success' ? <CheckCircle size={20} /> : t.type === 'error' ? <AlertCircle size={20} /> : <Info size={20} />}</div>
            <div className="flex-1">{t.message}</div>
            <button onClick={() => setToasts(prev => prev.filter(o => o.id !== t.id))} className="text-white/80 hover:text-white p-1">
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};
