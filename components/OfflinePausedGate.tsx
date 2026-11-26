import React, { useState } from 'react';
import { PlugZap, FileDown, Play, Loader2 } from 'lucide-react';

/**
 * Overlay que bloqueia o app ONLINE quando o setor está em modo offline
 * (`general_settings.online_pausado`). A edição acontece no app offline de
 * Pessoal; aqui ninguém altera nada até retomar.
 *
 * Quem gerencia o setor (MANAGE_SECTOR_SETTINGS) vê os botões de retomar e de
 * gerar o arquivo de migração; os demais só veem o aviso.
 */
const OfflinePausedGate: React.FC<{
  pausado: boolean;
  podeGerenciar: boolean;
  sectorName?: string;
  onRetomar: () => void | Promise<void>;
  onExportar?: () => void | Promise<void>;
}> = ({ pausado, podeGerenciar, sectorName, onRetomar, onExportar }) => {
  const [retomando, setRetomando] = useState(false);
  const [exportando, setExportando] = useState(false);

  if (!pausado) return null;

  const retomar = async () => { setRetomando(true); try { await onRetomar(); } finally { setRetomando(false); } };
  const exportar = async () => { if (!onExportar) return; setExportando(true); try { await onExportar(); } finally { setExportando(false); } };

  return (
    <div className="fixed inset-0 z-[9998] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="alertdialog" aria-modal="true" aria-labelledby="offline-paused-title">
      <div className="bg-white rounded-xl shadow-2xl max-w-md w-full p-6 text-center">
        <div className="bg-amber-50 text-amber-600 w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4">
          <PlugZap size={28} />
        </div>

        <h2 id="offline-paused-title" className="text-lg font-bold text-slate-800">
          Setor em modo offline
        </h2>
        <p className="text-sm text-slate-600 mt-2">
          A edição online de <b>{sectorName || 'este setor'}</b> está <b>pausada</b>. As
          alterações estão sendo feitas no <b>aplicativo offline de Pessoal</b>. Nada aqui
          seria salvo até a edição online ser retomada.
        </p>

        {podeGerenciar ? (
          <div className="mt-6 space-y-2">
            {onExportar && (
              <button onClick={() => void exportar()} disabled={exportando || retomando}
                className="w-full bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 text-slate-700 font-bold px-4 py-2.5 rounded-lg flex items-center justify-center gap-2 transition-colors">
                {exportando ? <Loader2 size={18} className="animate-spin" /> : <FileDown size={18} />}
                Gerar arquivo de migração
              </button>
            )}
            <button onClick={() => void retomar()} disabled={retomando}
              className="w-full bg-[#007f3f] hover:bg-[#007339] disabled:opacity-60 text-white font-bold px-4 py-3 rounded-lg flex items-center justify-center gap-2 transition-colors">
              {retomando ? <Loader2 size={18} className="animate-spin" /> : <Play size={18} />}
              {retomando ? 'Retomando…' : 'Retomar edição online'}
            </button>
            <p className="text-[11px] text-slate-400 mt-1">
              Retome só depois de aplicar o resultado do app offline (Configurações → Importação).
            </p>
          </div>
        ) : (
          <p className="text-xs text-slate-400 mt-6">
            Procure o responsável pelo setor para retomar a edição online.
          </p>
        )}
      </div>
    </div>
  );
};

export default OfflinePausedGate;
