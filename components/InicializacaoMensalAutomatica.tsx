import React, { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import {
    AbsenceType, DailyAllocation, Employee, GeneralSettings, ShiftCycle, UsageFeature, UserRole,
    WorkStationConfig, WorkStationWithConfig,
} from '../types';
import { getSectorSystemIds } from '../data';
import { useToast } from './ToastProvider';
import { ALLOCATIONS_QUERY_KEY } from '../hooks/useAllocations';
import { ALLOCATIONS_RANGE_QUERY_KEY, buscarAlocacoesNaFaixa } from '../hooks/useAllocationsInRange';
import { filterActiveEmployees } from '../hooks/useActiveEmployees';
import { auditService } from '../services/AuditService';
import { addDays, getTodayLocal } from '../utils/dateUtils';
import { chaveTurnoPessoa } from '../utils/laborCompliance';
import { logger } from '../utils/logger';
import { hasPermission, Permission } from '../utils/permissions';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';
import { exigirOk } from '../utils/supabaseErro';
import { upsertEmLotes } from '../utils/upsertEmLotes';
import { sanitizeAllocations } from '../utils/validationUtils';
import { mesAlvo, MesAlvo, montarInicializacaoMensal, podeInicializarAutomaticamente } from '../utils/inicializacaoMensal';

/**
 * Inicialização mensal automática ("Limpar e Iniciar" sem clique).
 *
 * Quando hoje + `max_days_future_reinforcement` entra num mês novo, a primeira
 * pessoa com MANAGE_SCHEDULE que abrir o app inicializa esse mês. A trava é a
 * linha de `monthly_init_runs` (PK setor × mês), reivindicada pela RPC — dois
 * gerentes abrindo ao mesmo tempo não montam o mês duas vezes.
 *
 * NÃO passa por `handleUpdateAllocations` (App.tsx): ele decide o que apagar
 * comparando com a janela de ±45 dias da âncora, e com a lista de um mês fora
 * dela apagaria a janela inteira. Por isso este componente busca o próprio mês
 * (com margem para o 7º dia), apaga só as alocações do mês e grava só as novas.
 *
 * Mora fora do App (componente sem tela) para o tique e a conta não
 * re-renderizarem a árvore.
 */

interface Props {
    sectorId: string;
    userId: string;
    userName: string;
    role: UserRole;
    simulando: boolean;
    online: boolean;
    /** Todos os carregamentos iniciais do setor terminaram. */
    dadosProntos: boolean;
    generalSettings: GeneralSettings;
    settingsRowMissing: boolean;
    employees: Employee[];
    workStations: WorkStationWithConfig[];
    adminStations: WorkStationWithConfig[];
    workStationConfigs: WorkStationConfig[];
    shiftCycles: ShiftCycle[];
    absenceTypes: AbsenceType[];
    extraHolidays?: { day: number; month: number; name: string }[];
    sectorChannelRef: React.MutableRefObject<any>;
}

/** Margem antes do mês: o 7º dia consecutivo olha até 6 dias para trás (e o descanso de 35h, mais um). */
const MARGEM_DIAS = 10;
/** Ids por `delete().in()`: a lista vai na URL. */
const LOTE_DELETE = 200;
/** Reavalia a data de hoje com o app aberto de um dia para o outro. */
const TIQUE_MS = 30 * 60 * 1000;
/** Depois de os dados chegarem, antes de começar: deixa a tela pintar. */
const ATRASO_INICIAL_MS = 5000;
const ESPERA_OCIOSO_MS = 10000;

const nomeDoMes = (m: MesAlvo) =>
    new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(new Date(m.year, m.month, 1));

const InicializacaoMensalAutomatica: React.FC<Props> = (props) => {
    const toast = useToast();
    const queryClient = useQueryClient();
    const [hoje, setHoje] = useState(getTodayLocal);
    /** `setor|mês` já tentados nesta sessão — no máximo uma tentativa por sessão. */
    const tentados = useRef(new Set<string>());
    const propsRef = useRef(props);
    propsRef.current = props;

    useEffect(() => {
        const t = setInterval(() => setHoje(getTodayLocal()), TIQUE_MS);
        return () => clearInterval(t);
    }, []);

    const { sectorId, role, simulando, online, dadosProntos, settingsRowMissing } = props;
    const habilitado = props.generalSettings.auto_month_init_enabled;
    const prazo = props.generalSettings.max_days_future_reinforcement;
    const podeMontarEscala = hasPermission(role, Permission.MANAGE_SCHEDULE, sectorId);

    useEffect(() => {
        if (!dadosProntos) return;
        if (!podeInicializarAutomaticamente({ habilitado, settingsRowMissing, podeMontarEscala, simulando, online })) return;
        if (props.shiftCycles.length === 0 || props.workStations.length === 0 || props.employees.length === 0) return;

        const mes = mesAlvo(hoje, prazo);
        const chave = `${sectorId}|${mes.inicio}`;
        if (tentados.current.has(chave)) return;
        tentados.current.add(chave);

        // A conta trava a thread principal por alguns segundos no setor grande, e
        // `dadosProntos` coincide com a primeira pintura da Escala Diária (a rota
        // mais lenta do app). Espera um respiro e um momento ocioso.
        let disparou = false;
        const timer = setTimeout(() => {
            disparou = true;
            const ric = (window as any).requestIdleCallback as ((cb: () => void, o?: { timeout: number }) => void) | undefined;
            if (ric) ric(() => void executar(mes), { timeout: ESPERA_OCIOSO_MS });
            else void executar(mes);
        }, ATRASO_INICIAL_MS);
        return () => {
            // Desmontou antes de começar (troca de setor): libera para a próxima montagem.
            if (disparou) return;
            clearTimeout(timer);
            tentados.current.delete(chave);
        };
        // As listas entram por `propsRef`: o efeito só precisa disparar quando as
        // condições ou o mês mudam, não a cada refetch.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dadosProntos, habilitado, settingsRowMissing, podeMontarEscala, simulando, online, sectorId, hoje, prazo]);

    const executar = async (mes: MesAlvo) => {
        const p = propsRef.current;

        // 1. Já feito (automática ou à mão)? Leitura simples antes da RPC, que escreve.
        const { data: existente, error: erroLeitura } = await supabase
            .from('monthly_init_runs')
            .select('status')
            .eq('sector_id', p.sectorId)
            .eq('month', mes.inicio)
            .maybeSingle();
        if (erroLeitura) {
            // Migração ainda não aplicada (42P01) ou sem acesso: não há trava, então não roda.
            logger.warn('Inicialização automática: não leu monthly_init_runs', { code: erroLeitura.code });
            return;
        }
        if (existente?.status === 'CONCLUIDA') return;

        // 2. Trava.
        const { data: reivindicado, error: erroTrava } = await supabase.rpc('reivindicar_inicializacao_mensal', {
            p_sector_id: p.sectorId, p_month: mes.inicio,
        });
        if (erroTrava || reivindicado !== true) {
            if (erroTrava) logger.warn('Inicialização automática: trava recusada', { code: erroTrava.code });
            return;
        }

        let gravadas = 0;
        try {
            // A conta roda na thread principal (como o botão): avisa antes de a tela travar.
            toast.info(`Inicializando automaticamente a escala de ${nomeDoMes(mes)}…`);
            await new Promise(resolve => setTimeout(resolve, 100));
            gravadas = await montarEGravar(mes, p);
            await exigirOk(supabase.rpc('concluir_inicializacao_mensal', {
                p_sector_id: p.sectorId, p_month: mes.inicio, p_sucesso: true, p_alocacoes: gravadas,
            }), 'registrar a conclusão');
            toast.success(`Escala de ${nomeDoMes(mes)} inicializada automaticamente: ${gravadas} alocações geradas.`);
        } catch (err) {
            logger.error('Inicialização mensal automática falhou', { error: err instanceof Error ? err.message : String(err) });
            await supabase.rpc('concluir_inicializacao_mensal', {
                p_sector_id: p.sectorId, p_month: mes.inicio, p_sucesso: false, p_alocacoes: gravadas,
            });
            toast.error(`A inicialização automática de ${nomeDoMes(mes)} falhou. Será tentada de novo na próxima abertura do app, ou use o botão de Inicialização Mensal.`);
        } finally {
            queryClient.invalidateQueries({ queryKey: [ALLOCATIONS_QUERY_KEY[0], p.sectorId] });
            queryClient.invalidateQueries({ queryKey: [ALLOCATIONS_RANGE_QUERY_KEY[0], p.sectorId] });
            p.sectorChannelRef.current?.send({
                type: 'broadcast',
                event: 'sync-request',
                payload: { table: 'daily_allocations', reason: 'auto-month-init' },
            });
        }
    };

    return null;
};

/** Monta o mês e grava. Devolve quantas alocações novas foram gravadas. */
async function montarEGravar(mes: MesAlvo, p: Props): Promise<number> {
    const ids = getSectorSystemIds(p.sectorId);
    const shifts = (getShiftCycleAt(p.shiftCycles, mes.inicio)?.shiftsConfig || []).map(s => ({ ...s, id: s.id || s.name }));
    if (shifts.length === 0) throw new Error('sem turnos configurados para o mês');

    const { daily, stop } = await buscarAlocacoesNaFaixa(p.sectorId, addDays(mes.inicio, -MARGEM_DIAS), addDays(mes.fim, MARGEM_DIAS));

    const { base, removidas, novas } = montarInicializacaoMensal({
        mes,
        limpar: true,
        preservarReforcos: true,
        alocacoes: daily,
        empregados: filterActiveEmployees(p.employees, p.sectorId, mes.inicio),
        todosEmpregados: p.employees,
        workStations: p.workStations,
        shiftCycles: p.shiftCycles,
        shifts,
        stopAllocations: stop,
        stationReleaseMarkerId: ids.STATION_RELEASE_MARKER,
        workStationConfigs: p.workStationConfigs,
    });

    // Rede de segurança de sempre (`handleUpdateAllocations`): duplicata, ausência,
    // 7º dia e interstício. Sem ninguém para autorizar, a nova que gera exceção
    // trabalhista simplesmente fica de fora.
    const idsNovas = new Set(novas.map(a => a.id));
    const { sanitizedAllocations } = sanitizeAllocations(
        normalizarPosicoes([...base, ...novas]),
        p.employees,
        p.shiftCycles,
        shifts,
        p.absenceTypes,
        p.adminStations,
        p.sectorId,
        { setimoDia: { chavesAnteriores: new Set(base.map(chaveTurnoPessoa)), stopAllocations: stop, extraHolidays: p.extraHolidays } },
    );
    const aGravar = sanitizedAllocations.filter(a => idsNovas.has(a.id));

    // Nada gerado com um mês a limpar: algo está errado nas entradas (escala sem
    // empregados, postos ou turnos). Não apaga nada; vira FALHOU e tenta de novo.
    if (aGravar.length === 0 && removidas.length > 0) {
        throw new Error('nenhuma alocação gerada; a limpeza não foi aplicada');
    }

    for (let i = 0; i < removidas.length; i += LOTE_DELETE) {
        await exigirOk(
            supabase.from('daily_allocations').delete().in('id', removidas.slice(i, i + LOTE_DELETE)),
            'limpar as alocações do mês',
        );
    }

    // Mesmo formato de linha de `handleUpdateAllocations` (App.tsx).
    await upsertEmLotes(
        aGravar.map(a => ({
            id: a.id,
            sector_id: p.sectorId,
            date: a.date,
            shift_name: a.shiftId,
            station_id: a.stationId,
            employee_id: a.employeeId,
            status: a.status,
            position: a.position ?? 0,
            details: a.details || null,
        })),
        lote => supabase.from('daily_allocations').upsert(lote),
        500,
        { tentativas: 3 },
    );

    // `action_type` e `feature` iguais aos do botão (painel de uso e histórico
    // do turno); `automatica` separa as duas origens.
    await auditService.log({
        action_type: 'AUTO_ALLOCATION',
        category: 'DATA',
        table_name: 'daily_allocations',
        user_id: p.userId,
        user_name: p.userName,
        sector_id: p.sectorId,
        details: {
            date: mes.inicio,
            month: mes.inicio,
            count: aGravar.length,
            removidas: removidas.length,
            feature: UsageFeature.AUTO_ALLOCATION_MONTH,
            automatica: true,
            description: `Inicialização mensal automática da escala (${nomeDoMes(mes)}). ${aGravar.length} alocações geradas.`,
        },
    });

    return aGravar.length;
}

/** Posições sem buraco nem duplicata por slot — a mesma conta de `normalizeAllocationPositions` (App.tsx). */
function normalizarPosicoes(allocs: DailyAllocation[]): DailyAllocation[] {
    const slots = new Map<string, DailyAllocation[]>();
    allocs.forEach(a => {
        const key = `${a.date}|${a.shiftId}|${a.stationId}`;
        if (!slots.has(key)) slots.set(key, []);
        slots.get(key)!.push(a);
    });
    const out: DailyAllocation[] = [];
    slots.forEach(lista => {
        lista.sort((a, b) => (a.position || 0) - (b.position || 0)).forEach((a, i) => out.push({ ...a, position: i }));
    });
    return out;
}

export default React.memo(InicializacaoMensalAutomatica);
