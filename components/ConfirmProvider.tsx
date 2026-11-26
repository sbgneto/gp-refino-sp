import React, { createContext, useContext, useState, useRef } from 'react';
import { X, Check } from 'lucide-react';

type ConfirmOptions = {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmOnly?: boolean;
  isDanger?: boolean;
};

type ConfirmFn = (opts: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export const useConfirm = (): ConfirmFn => {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm deve ser usado dentro de um ConfirmProvider');
  return ctx;
};

export const ConfirmProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [open, setOpen] = useState(false);
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolveRef = useRef<any>(null);

  const confirm: ConfirmFn = (options) => {
    setOpts(options);
    setOpen(true);

    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
    });
  };

  const handleClose = (result: boolean) => {
    setOpen(false);
    if (resolveRef.current) resolveRef.current(result);
    resolveRef.current = null;
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {open && opts && (
        <div className="fixed inset-0 z-[20000] flex items-center justify-center bg-black/40">
          <div className="bg-white rounded-lg shadow-lg p-4 w-[90%] sm:w-[420px]">
            <div className="flex items-start gap-3">
              <div className="flex-1">
                {opts.title && <div className="text-sm text-slate-700 font-bold mb-1">{opts.title}</div>}
                <div className="text-slate-600 text-sm whitespace-pre-wrap">{opts.message}</div>
              </div>
              <button onClick={() => handleClose(false)} className="text-slate-400 hover:text-slate-600 p-1 ml-2">
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              {!opts.confirmOnly && (
                <button onClick={() => handleClose(false)} className="px-3 py-1 border border-slate-300 rounded hover:bg-slate-100">{opts.cancelLabel || 'Cancelar'}</button>
              )}

              <button
                onClick={() => handleClose(true)}
                className={`px-3 py-1 rounded text-white flex items-center transition-all ${opts.isDanger ? 'bg-red-700 hover:bg-red-800' : 'bg-[#007f3f] hover:bg-[#006633] active:scale-95 shadow-md shadow-emerald-900/20'}`}
              >
                <span className="mr-2"><Check size={14} /></span>
                {opts.confirmLabel || 'Ok'}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
};
