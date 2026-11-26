import React, { useState } from 'react';
import { CalendarPlus, Copy, Link2Off, RefreshCw } from 'lucide-react';
import {
    googleCalendarDoCalendario, urlDoCalendario, useCalendarFeed, useCalendarFeedMutations, webcalDoCalendario,
} from '../hooks/useCalendarFeed';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';

/**
 * "Escala no calendário do celular": gera um link de assinatura .ics pessoal.
 *
 * O token só existe em claro na resposta de "gerar" — fica neste estado até a
 * tela fechar, de propósito (não vai para localStorage: quem tem o link vê a
 * escala). Perdeu o link, gera outro; o anterior para de valer na hora.
 */
const CalendarFeedSettings: React.FC<{ sectorId: string }> = ({ sectorId }) => {
    const toast = useToast();
    const confirm = useConfirm();
    const { data: feed, isLoading, isError } = useCalendarFeed(sectorId);
    const { gerar, revogar } = useCalendarFeedMutations(sectorId);
    const [token, setToken] = useState<string | null>(null);

    const gerarLink = async () => {
        if (feed) {
            const ok = await confirm({
                title: 'Gerar novo link',
                message: 'O link atual vai parar de funcionar. Você vai precisar adicionar o calendário de novo nos aparelhos onde ele já está. Continuar?',
                confirmLabel: 'Gerar novo link',
            });
            if (!ok) return;
        }
        try {
            setToken(await gerar.mutateAsync());
        } catch (err: any) {
            toast.error(err?.message || 'Não foi possível gerar o link.');
        }
    };

    const revogarLink = async () => {
        const ok = await confirm({
            title: 'Desligar calendário',
            message: 'O calendário para de atualizar em todos os aparelhos onde foi adicionado. Continuar?',
            confirmLabel: 'Desligar', isDanger: true,
        });
        if (!ok) return;
        try {
            await revogar.mutateAsync();
            setToken(null);
            toast.success('Link desligado.');
        } catch (err: any) {
            toast.error(err?.message || 'Não foi possível desligar o link.');
        }
    };

    const copiar = async () => {
        if (!token) return;
        try {
            await navigator.clipboard.writeText(urlDoCalendario(token));
            toast.success('Link copiado.');
        } catch {
            toast.error('Não foi possível copiar. Selecione o link e copie à mão.');
        }
    };

    const ocupado = gerar.isPending || revogar.isPending;

    return (
        <div className="bg-violet-50 p-4 rounded-lg border border-violet-200 mb-6 select-text">
            <h3 className="text-violet-900 font-bold mb-2 flex items-center gap-2">
                <CalendarPlus size={20} /> Escala no calendário do celular
            </h3>
            <p className="text-sm text-violet-800 mb-3">
                Seus turnos e dias de ADM (1 ano para trás e 90 dias para frente) aparecem no Google Agenda, no Calendário do iPhone ou
                no Outlook, e se atualizam sozinhos quando a escala muda — o app de calendário é quem decide a
                frequência, em geral de algumas horas. O link é pessoal: quem tiver o link vê a sua escala.
            </p>

            {isError && !token && (
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-2 mb-2">
                    Não foi possível verificar se você já tem um link ativo. Tente de novo mais tarde — gerar agora
                    poderia desligar um calendário que já está em uso sem avisar.
                </p>
            )}

            {token ? (
                <div className="space-y-3">
                    <div className="bg-white border border-violet-200 rounded p-2 text-xs font-mono break-all text-slate-700">
                        {urlDoCalendario(token)}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <a href={webcalDoCalendario(token)}
                            className="px-3 py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold rounded flex items-center gap-1">
                            <CalendarPlus size={14} /> Adicionar ao calendário
                        </a>
                        <a href={googleCalendarDoCalendario(token)} target="_blank" rel="noopener noreferrer"
                            className="px-3 py-1.5 bg-white border border-violet-300 text-violet-700 hover:bg-violet-50 text-xs font-bold rounded">
                            Google Agenda
                        </a>
                        <button onClick={copiar}
                            className="px-3 py-1.5 bg-white border border-violet-300 text-violet-700 hover:bg-violet-50 text-xs font-bold rounded flex items-center gap-1">
                            <Copy size={14} /> Copiar link
                        </button>
                    </div>
                    <p className="text-xs text-violet-700">
                        Guarde ou adicione agora: por segurança, este link não aparece de novo. Se perder, gere outro.
                    </p>
                </div>
            ) : feed ? (
                <p className="text-sm text-violet-800">
                    Calendário ativo desde {new Date(feed.createdAt).toLocaleDateString('pt-BR')}
                    {feed.lastAccessAt
                        ? ` · última atualização pelo app de calendário em ${new Date(feed.lastAccessAt).toLocaleString('pt-BR')}`
                        : ' · ainda não foi acessado por nenhum app de calendário'}.
                </p>
            ) : null}

            <div className="flex flex-wrap gap-2 mt-3">
                <button onClick={gerarLink} disabled={ocupado || isLoading || isError}
                    className="px-3 py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold rounded flex items-center gap-1 disabled:bg-slate-400">
                    {feed ? <><RefreshCw size={14} /> Gerar novo link</> : <><CalendarPlus size={14} /> Gerar link do calendário</>}
                </button>
                {feed && (
                    <button onClick={revogarLink} disabled={ocupado}
                        className="px-3 py-1.5 bg-white border border-red-300 text-red-600 hover:bg-red-50 text-xs font-bold rounded flex items-center gap-1 disabled:opacity-50">
                        <Link2Off size={14} /> Desligar
                    </button>
                )}
            </div>
        </div>
    );
};

export default CalendarFeedSettings;
