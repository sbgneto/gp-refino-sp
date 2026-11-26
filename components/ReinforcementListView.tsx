
import React, { useMemo, useState, useEffect, useCallback } from 'react';
import { ArrowLeft, Calendar, Clock, Users, HardHat, AlertCircle, ChevronRight, ChevronLeft, Filter, Search, X, CheckCircle2, XCircle, AlertTriangle, Unlock, Lock, MousePointer2, RotateCcw, HandHeart, CornerUpLeft } from 'lucide-react';
import { Employee, WorkStationWithConfig, DailyAllocation, ShiftConfig, ShiftCycle, GeneralSettings, ShiftGroupConfig, EmployeeRecord, SectorUser, UserRole, ReinforcementJustification, Sector, StopAllocation, MaintenanceStop, WorkStationConfig, AllocationUpdateOptions, UsageFeature } from '../types';
import { toLocalISOString, getBrazilianHoliday, isNonWorkingDay, getTodayLocal } from '../utils/dateUtils';
import { calculateShiftGroup, getEffectiveGroupOnDate, isEmployeeAvailableForGroup, getUsefulReinforcementSkills, isEmployeeAbsentOnDate, getOriginalGroupOnDate, calculateMonthReinforcementHours, isGroupBlockedByAdjacentShift } from '../utils/scheduleUtils';
import BotaoVagasObrigatorias from './BotaoVagasObrigatorias';
import { useSoVagasObrigatorias } from '../hooks/useSoVagasObrigatorias';
import { calculateReinforcementNeeds, podeAssumirReforco, podeAssumirPostoUtil, textoCoberturaInterna } from '../utils/reinforcementUtils';
import { autoAllocateShift } from '../utils/autoAllocation';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';
import { resolveWorkStationsForDate } from '../utils/workstationConfigUtils';
import { getSectorSystemIds } from '../data';
import { hasPermission, Permission } from '../utils/permissions';
import { useConfirm } from './ConfirmProvider';
import ReinforcementOpportunityAccept from './ReinforcementOpportunityAccept';
import ReinforcementOpportunityCardBadge, { AnnouncedVacancyView } from './ReinforcementOpportunityCardBadge';
import ReinforcementOpportunityPush from './PushAdmin/ReinforcementOpportunityPush';
import { useMyReinforcementOpportunities } from '../hooks/useReinforcementOpportunity';
import { useAnnouncedVacancies } from '../hooks/useAnnouncedVacancies';
import { validateReforcoLogic } from '../utils/validationUtils'; // Importar validateReforcoLogic
import { ContextoCandidatura, candidaturasPorVaga, chaveVaga, exigeLiberacao, faixaDaCandidatura, modoCandidatura, motivoBaseDeInelegibilidade, motivoDeInelegibilidade } from '../utils/candidaturaReforco';
import { useAllocationsInRange } from '../hooks/useAllocationsInRange';
import ReinforcementApplicationSelfPanel, { EMOJI_CANDIDATURA } from './ReinforcementApplicationSelfPanel';
import { pedirAberturaDasCandidaturas, useReinforcementApplications } from '../hooks/useReinforcementApplications';

interface ReinforcementListViewProps {
    employees: Employee[];
    workStations: WorkStationWithConfig[];
    adminStations: WorkStationWithConfig[];
    allocations: DailyAllocation[];
    shifts: ShiftConfig[];
    shiftCycles: ShiftCycle[];
    shiftGroups: ShiftGroupConfig[]; // Adicionar shiftGroups
    onBack: () => void;
    onNavigateToDate: (date: Date, shiftId: string) => void;
    onUpdateEmployees: (employees: Employee[]) => void;
    onUpdateAllocations: (allocations: DailyAllocation[], options?: AllocationUpdateOptions) => void;
    generalSettings: GeneralSettings;
    currentUser: SectorUser | null;
    stopAllocations?: StopAllocation[];
    maintenanceStops?: MaintenanceStop[];
    reinforcementJustifications: ReinforcementJustification[];
    extraHolidays?: { day: number; month: number; name: string }[];
    initialReinforcementGroup?: string;
    workStationConfigs?: WorkStationConfig[];
    /** Setor, para o aceite de oportunidade (não derivar de employees[0]). */
    sectorId?: string;
    /** Slug do setor, para montar a URL de destino da notificação. */
    sectorSlug?: string;
    /** `?op=` da notificação de oportunidade — habilita o aceite pelo empregado. */
    opportunityMessageId?: string | null;
}

const ReinforcementListView: React.FC<ReinforcementListViewProps> = ({
    sectorId: sectorIdProp, sectorSlug, opportunityMessageId,
    employees, workStations, adminStations, allocations, shifts, shiftCycles, shiftGroups, onBack, onNavigateToDate,
    onUpdateEmployees, onUpdateAllocations, generalSettings, currentUser, stopAllocations = [], maintenanceStops = [],
    reinforcementJustifications = [],
    extraHolidays,
    initialReinforcementGroup = 'ALL',
    workStationConfigs
}) => {
    const [filterGroup, setFilterGroup] = useState<string>('ALL');
    const [filterReinforcementGroup, setFilterReinforcementGroup] = useState<string>(initialReinforcementGroup);
    const [filterShift, setFilterShift] = useState<string>('ALL');
    const [selectedStations, setSelectedStations] = useState<string[]>([]);
    const [hoveredEmployeeId, setHoveredEmployeeId] = useState<string | null>(null);
    const [hoveredNeedId, setHoveredNeedId] = useState<string | null>(null);
    const [selectedNeedId, setSelectedNeedId] = useState<string | null>(null);
    // "Obrigatórias" esconde a vaga inteiramente remanejável e conta
    // só o que sobra; a mesma escolha da barra da Escala Diária.
    const [soVagasObrigatorias, alternarSoVagasObrigatorias] = useSoVagasObrigatorias();
    const vagasVisiveis = useCallback(
        (need: { vacancies: number; vagasInternas: number }) =>
            soVagasObrigatorias ? Math.max(0, need.vacancies - need.vagasInternas) : need.vacancies,
        [soVagasObrigatorias]
    );
    const [soMinhasOportunidades, setSoMinhasOportunidades] = useState(false);
    const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(null);
    const [activeMobileTab, setActiveMobileTab] = useState<'needs' | 'employees'>('needs');

    const [currentTime, setCurrentTime] = useState(new Date());

    useEffect(() => {
        const timer = setInterval(() => setCurrentTime(new Date()), 1000);
        return () => clearInterval(timer);
    }, []);

    const formatCountdown = (seconds: number) => {
        if (seconds <= 0) return 'Liberando...';
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        const s = seconds % 60;
        return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    };

    const confirm = useConfirm();
    const sectorId = useMemo(() => sectorIdProp || employees[0]?.sectorId || '1', [sectorIdProp, employees]);
    const canManage = useMemo(() => currentUser && hasPermission(currentUser.role, Permission.MANAGE_SCHEDULE, sectorId), [currentUser, sectorId]);
    const halfPeriodDays = useMemo(() => {
        const days = generalSettings.autoReleaseReinforcementDays || 0;
        return days > 0 ? Math.floor(days / 2) : 0;
    }, [generalSettings.autoReleaseReinforcementDays]);
    const canManageHalfPeriod = useMemo(() =>
        currentUser ? hasPermission(currentUser.role, Permission.MANAGE_HALF_PERIOD_RECORDS, sectorId) : false,
        [currentUser, sectorId]);
    const isDateWithinHalfPeriod = (dateStr: string): boolean => {
        if (halfPeriodDays <= 0) return false;
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const target = new Date(dateStr + 'T00:00:00');
        target.setHours(0, 0, 0, 0);
        const diffDays = Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
        return diffDays >= 0 && diffDays <= halfPeriodDays;
    };
    const sectorSystemIds = useMemo(() => getSectorSystemIds(sectorId), [sectorId]);
    const hasAnyReinforcement = useMemo(() => shiftCycles.some(c => c.hasReinforcement), [shiftCycles]);

    // Efeito para sincronizar o filtro inicial quando a prop muda (ex: vindo do DailySchedule)
    useEffect(() => {
        if (initialReinforcementGroup && initialReinforcementGroup !== filterReinforcementGroup) {
            setFilterReinforcementGroup(initialReinforcementGroup);
        }
    }, [initialReinforcementGroup]);

    const reinforcementNeeds = useMemo(() => {
        return calculateReinforcementNeeds(
            employees,
            workStations,
            allocations,
            shiftCycles,
            new Date(),
            generalSettings.max_days_future_reinforcement || 30,
            generalSettings.autoReleaseReinforcementDays || 0,
            reinforcementJustifications,
            {
                enabled: generalSettings.sudden_vacancy_countdown_enabled || false,
                percentage: generalSettings.sudden_vacancy_countdown_percentage || 0.3
            },
            workStationConfigs
        );
    }, [employees, workStations, allocations, shiftCycles, generalSettings.max_days_future_reinforcement, generalSettings.autoReleaseReinforcementDays, reinforcementJustifications, generalSettings.sudden_vacancy_countdown_enabled, generalSettings.sudden_vacancy_countdown_percentage, workStationConfigs]);

    // Só postos ativos hoje ou com vigência futura. O cadastro guarda também os
    // encerrados (VOLANTE, cuja última versão terminou em 28/09/2026), que não
    // geram vaga: escolhê-los no filtro só esvaziava a lista.
    const postosAtivosEFuturos = useMemo(() => {
        const hoje = toLocalISOString(new Date());
        const ativosHoje = new Set(resolveWorkStationsForDate(workStations, workStationConfigs, hoje).map(ws => ws.id));
        const temConfigs = !!workStationConfigs && workStationConfigs.length > 0;
        return workStations.filter(ws => {
            if (ativosHoje.has(ws.id)) return true;
            if (ws.endDate && ws.endDate < hoje) return false;
            // Futuro: começa depois de hoje, ou tem versão de configuração que começa depois de hoje.
            if (ws.startDate && ws.startDate > hoje) {
                return !temConfigs || workStationConfigs!.some(c => c.workStationId === ws.id && (!c.effectiveUntil || c.effectiveUntil >= ws.startDate!));
            }
            return temConfigs && workStationConfigs!.some(c => c.workStationId === ws.id && c.effectiveFrom > hoje);
        });
    }, [workStations, workStationConfigs]);

    // Oportunidades divulgadas para o usuário atual. Uma consulta só: com 82
    // cards na tela, buscar por card seriam 82 requisições.
    const { data: minhasOportunidades = [] } = useMyReinforcementOpportunities(sectorId);

    // Visão de quem gerencia: quais vagas estão anunciadas, para quantos, e se
    // alguém já assumiu. Só carrega com MANAGE_SCHEDULE.
    const { data: vagasAnunciadas = [] } = useAnnouncedVacancies(sectorId, !!canManage);

    const anunciadasPorVaga = useMemo(() => {
        // A RPC devolve `stationId`; o nome do posto só existe aqui. Sem ele, os
        // anúncios do mesmo card ficariam indistinguíveis um do outro.
        const nomePorPosto = new Map([...workStations, ...adminStations].map(s => [s.id, s.name]));
        const mapa = new Map<string, AnnouncedVacancyView[]>();
        vagasAnunciadas.forEach(v => {
            const chave = `${v.date}-${v.shiftId}`;
            const item: AnnouncedVacancyView = {
                ...v,
                stationLabel: v.stationId ? (nomePorPosto.get(v.stationId) || 'posto removido') : null,
            };
            mapa.set(chave, [...(mapa.get(chave) || []), item]);
        });
        return mapa;
    }, [vagasAnunciadas, workStations, adminStations]);

    // A oportunidade é (data, turno, posto, posição) e o card é (data, turno) —
    // o casamento possível é pelos dois primeiros, e um card pode ter mais de uma.
    const oportunidadesPorVaga = useMemo(() => {
        const mapa = new Map<string, typeof minhasOportunidades>();
        minhasOportunidades.forEach(o => {
            const chave = `${o.date}-${o.shiftId}`;
            const atual = mapa.get(chave) || [];
            mapa.set(chave, [...atual, o]);
        });
        return mapa;
    }, [minhasOportunidades]);

    // --- CANDIDATURA A REFORÇO 🙋🏽 ---
    // O empregado vê as vagas a que pode se candidatar; quem gerencia vê, no
    // card, quantos se candidataram — e o 🙋🏽 leva à Escala Diária, onde a
    // autorização passa pelas regras trabalhistas.
    const hojeCandidatura = getTodayLocal();
    // Modo do setor (Configurações): OFF esconde a seção 🙋🏽; TODAS aceita vaga
    // não liberada para o grupo prioritário.
    const modoDoSetor = modoCandidatura(generalSettings);
    const { data: candidaturas = [] } = useReinforcementApplications(sectorId, hojeCandidatura);
    const filaPorVaga = useMemo(() => candidaturasPorVaga(candidaturas, hojeCandidatura), [candidaturas, hojeCandidatura]);
    const meuEmpregado = useMemo(() => {
        const id = (currentUser as any)?.employeeId as string | undefined;
        return id ? employees.find(e => e.id === id) || null : null;
    }, [currentUser, employees]);
    // A janela de `allocations` segue a âncora do App, não hoje: as vagas e as
    // regras da candidatura leem a própria faixa (hoje..prazo + margem do 7º dia).
    const faixaCandidatura = useMemo(
        () => faixaDaCandidatura(hojeCandidatura, generalSettings.max_days_future_reinforcement || 30),
        [hojeCandidatura, generalSettings.max_days_future_reinforcement],
    );
    const { data: alocacoesCandidatura } = useAllocationsInRange(
        meuEmpregado && modoDoSetor !== 'OFF' ? sectorId : undefined, faixaCandidatura.inicio, faixaCandidatura.fim,
    );
    const needsCandidatura = useMemo(() => {
        if (!meuEmpregado || !alocacoesCandidatura || modoDoSetor === 'OFF') return undefined;
        return calculateReinforcementNeeds(
            employees, workStations, alocacoesCandidatura.daily, shiftCycles, new Date(),
            generalSettings.max_days_future_reinforcement || 30,
            generalSettings.autoReleaseReinforcementDays || 0,
            reinforcementJustifications,
            { enabled: generalSettings.sudden_vacancy_countdown_enabled || false, percentage: generalSettings.sudden_vacancy_countdown_percentage || 0.3 },
            workStationConfigs,
            { identificarCoberturaInterna: false },
        );
    }, [meuEmpregado, alocacoesCandidatura, modoDoSetor, employees, workStations, shiftCycles, generalSettings.max_days_future_reinforcement,
        generalSettings.autoReleaseReinforcementDays, reinforcementJustifications, generalSettings.sudden_vacancy_countdown_enabled,
        generalSettings.sudden_vacancy_countdown_percentage, workStationConfigs]);
    const contextoCandidatura = useMemo<ContextoCandidatura>(() => ({
        sectorId,
        shifts, shiftCycles, shiftGroups,
        allocations: alocacoesCandidatura?.daily || [], stopAllocations: alocacoesCandidatura?.stop || [],
        extraHolidays,
        hoje: hojeCandidatura,
        prazoDias: generalSettings.max_days_future_reinforcement || 30,
        limiteHorasExtras: generalSettings.max_reinforcement_hours_per_month || 40,
        horasReforcoAdm: generalSettings.admin_reinforcement_hours_default || 8,
        exigirLiberacao: exigeLiberacao(modoDoSetor),
    }), [sectorId, shifts, shiftCycles, shiftGroups, alocacoesCandidatura, extraHolidays, hojeCandidatura, modoDoSetor,
        generalSettings.max_days_future_reinforcement, generalSettings.max_reinforcement_hours_per_month, generalSettings.admin_reinforcement_hours_default]);

    const filteredNeeds = useMemo(() => {
        const selectedEmp = selectedEmployeeId ? employees.find(e => e.id === selectedEmployeeId) : null;
        const minhasDoSelecionado = selectedEmp ? allocations.filter(a => a.employeeId === selectedEmp.id) : [];
        // A janela da própria Lista: é dela que saem as vagas mostradas.
        const ctxFiltroPorNome: ContextoCandidatura = {
            ...contextoCandidatura,
            allocations,
            stopAllocations,
            stationTrainingId: sectorSystemIds.STATION_TRAINING,
        };

        return reinforcementNeeds.filter(need => {
            if (filterGroup !== 'ALL' && need.scheduledGroup !== filterGroup) return false;

            if (filterReinforcementGroup !== 'ALL') {
                // Mostrar se for o grupo prioritário OU se estiver liberado (aberto)
                if (need.reinforcementGroup !== filterReinforcementGroup && !need.isReleased) return false;

                // Liberar a vaga abre para todos os grupos, mas não revoga a
                // interjornada: o grupo escalado num turno colado a este não tem
                // como assumi-lo. Sem isto, filtrar por G3 trazia a noite de
                // 11/08 — que termina 07:45 do dia 12, quando o G3 entra.
                if (isGroupBlockedByAdjacentShift(filterReinforcementGroup, need.dateObj, need.shift.id, shifts, shiftCycles)) return false;
            }

            if (filterShift !== 'ALL') {
                const needShiftName = (need.shift.name || '').toUpperCase();
                if (needShiftName !== filterShift) return false;
            }
            if (selectedStations.length > 0 && !need.usefulSkills.some((s: any) => selectedStations.includes(s.stationId))) return false;

            // Filtro por Empregado Selecionado: as mesmas regras da candidatura
            // (`motivoDeInelegibilidade`) — grupo EFETIVO (PHTT), conhecimento e VS,
            // ausência, ADM em dia útil, já escalado, 7º dia, interstício e HE —,
            // com a regra de grupo da supervisão: vaga liberada ou grupo prioritário.
            if (selectedEmp && motivoDeInelegibilidade(selectedEmp, need, ctxFiltroPorNome, minhasDoSelecionado, { exigirLiberacao: false }) !== null) return false;

            if (soMinhasOportunidades && !oportunidadesPorVaga.has(`${need.date}-${need.shift.id}`)) {
                return false;
            }

            if (vagasVisiveis(need) <= 0) return false;

            return true;
        });
    }, [reinforcementNeeds, filterGroup, filterReinforcementGroup, filterShift, selectedStations, selectedEmployeeId, employees, sectorSystemIds, shiftCycles, shifts, allocations, stopAllocations, contextoCandidatura, soMinhasOportunidades, oportunidadesPorVaga, vagasVisiveis]);

    // A seleção é pelo índice em filteredNeeds: trocar o modo muda os índices.
    useEffect(() => { setSelectedNeedId(null); }, [soVagasObrigatorias]);

    const totalVacancies = useMemo(() => {
        return filteredNeeds.reduce((sum, need) => sum + vagasVisiveis(need), 0);
    }, [filteredNeeds, vagasVisiveis]);

    /** Das vagas acima, quantas são remanejáveis (gente do turno no treinamento/extras). */
    const totalVagasInternas = useMemo(() => {
        return filteredNeeds.reduce((sum, need) => sum + need.vagasInternas, 0);
    }, [filteredNeeds]);

    const nomeDoEmpregado = useCallback(
        (id: string) => employees.find(e => e.id === id)?.shortName || id,
        [employees]
    );

    const availableGroups = useMemo(() => {
        const groupSet = new Set<string>();
        shiftCycles.forEach(cycle => {
            cycle.groups.forEach(g => groupSet.add(g.code));
        });
        return Array.from(groupSet).sort();
    }, [shiftCycles]);

    const groupEmployees = useMemo(() => {
        const today = new Date();
        const selectedNeed = selectedNeedId ? filteredNeeds.find((n, i) => `${n.date}-${n.shift.id}-${i}` === selectedNeedId) : null;
        
        // Identificar o posto SUPERVISOR para exclusão
        const supervisorStation = workStations.find(ws => ws.name.toUpperCase() === 'SUPERVISOR');

        return employees
            .filter(emp => {
                if (emp.isSupport || emp.status === 'INACTIVE' || emp.id === sectorSystemIds.EMPLOYEE_SYSTEM || emp.name === 'SYSTEM' || emp.shortName === 'SYS' || emp.shortName === 'SYSTEM') return false;

                // Filtro de Grupo de Reforço (Usar grupo original PHT/PHTT)
                const currentGroup = getOriginalGroupOnDate(emp, today, undefined, true);
                if (filterReinforcementGroup !== 'ALL' && currentGroup !== filterReinforcementGroup) return false;

                // Filtro de Disponibilidade para o Reforço Selecionado
                if (selectedNeed) {
                    const isAlreadyWorkingInShift = allocations.some(a =>
                        a.date === selectedNeed.date &&
                        a.shiftId === selectedNeed.shift.id &&
                        a.employeeId === emp.id &&
                        a.stationId !== sectorSystemIds.STATION_RELEASE_MARKER
                    );

                    const isWorkingInADM = allocations.some(a =>
                        a.date === selectedNeed.date &&
                        a.shiftId === 'ADM' &&
                        a.employeeId === emp.id &&
                        a.stationId !== sectorSystemIds.STATION_RELEASE_MARKER
                    );

                    // Grupo EFETIVO (PHTT), como no AllocationModal: quem está em
                    // PHTT para o ADM trabalha 08–17 em dia útil.
                    const empGroup = getOriginalGroupOnDate(emp, selectedNeed.dateObj);

                    // Se estiver no ADM em dia útil (alocado ou agendado), não pode ser reforço
                    if ((isWorkingInADM || empGroup === 'ADM') && !isNonWorkingDay(selectedNeed.dateObj, extraHolidays)) return false;

                    if (isAlreadyWorkingInShift) return false;
                    
                    // Excluir empregados alocados no posto SUPERVISOR: eles não podem trocar de posto
                    // para evitar que o posto de supervisor fique vago para outro supervisor com piores critérios
                    if (supervisorStation) {
                        const isAllocatedToSupervisor = allocations.some(a =>
                            a.date === selectedNeed.date &&
                            a.shiftId === selectedNeed.shift.id &&
                            a.employeeId === emp.id &&
                            a.stationId === supervisorStation.id
                        );
                        if (isAllocatedToSupervisor) return false;
                    }
                }

                return true;
            })
            .map(emp => {
                const reinforcements = (emp.history?.records || [])
                    .filter(r => r.type === 'REFORCO' && r.value !== 'PERMUTA')
                    .sort((a, b) => {
                        const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
                        const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
                        return dateB - dateA;
                    });

                const lastReinforcement = reinforcements[0];
                let lastReinforcementShiftId = '';
                if (lastReinforcement?.details) {
                    try {
                        const d = JSON.parse(lastReinforcement.details);
                        lastReinforcementShiftId = d.shiftId;
                    } catch (e) { }
                }

                // Pegar a data maior do campo create_at dos eventos REJEICAO (somente rejeições determinam a posição no ranking)
                const relevantRecords = (emp.history?.records || [])
                    .filter(r => r.type === 'REJEICAO')
                    .sort((a, b) => {
                        const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
                        const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
                        return dateB - dateA;
                    });

                const latestRecord = relevantRecords[0];

                // Calcular se é Dobra para o reforço selecionado
                let isDoubleShift = false;
                if (selectedNeed && shifts.length > 0) {
                    const currentShiftIndex = shifts.findIndex(s => s.id === selectedNeed.shift.id);
                    let prevShiftId = '';
                    let prevShiftDate = new Date(selectedNeed.date + 'T00:00:00');

                    if (currentShiftIndex > 0) {
                        prevShiftId = shifts[currentShiftIndex - 1].id;
                    } else {
                        prevShiftId = shifts[shifts.length - 1].id;
                        prevShiftDate.setDate(prevShiftDate.getDate() - 1);
                    }

                    const prevShiftDateStr = toLocalISOString(prevShiftDate);
                    const hasAllocationInPrevShift = allocations.some(a =>
                        a.date === prevShiftDateStr &&
                        a.shiftId === prevShiftId &&
                        a.employeeId === emp.id &&
                        a.stationId !== sectorSystemIds.STATION_RELEASE_MARKER
                    );

                    const empGroup = getOriginalGroupOnDate(emp, selectedNeed.dateObj);
                    const previousShiftGroup = calculateShiftGroup(prevShiftDate, prevShiftId, false, shiftCycles);

                    isDoubleShift = ((empGroup === previousShiftGroup) || hasAllocationInPrevShift) &&
                        !isEmployeeAbsentOnDate(emp, prevShiftDate, shiftCycles, shifts);
                }

                // Calcular horas extras no mês atual
                const now = new Date();
                const currentMonth = now.getMonth();
                const currentYear = now.getFullYear();

                const monthlyOvertimeHours = calculateMonthReinforcementHours(
                    (emp.history?.records || []),
                    shifts,
                    currentMonth,
                    currentYear,
                    generalSettings.admin_reinforcement_hours_default || 8,
                    allocations,
                    reinforcementJustifications,
                    employees[0]?.sectorId || '1',
                    emp.id,
                    stopAllocations,
                    shiftCycles,
                    emp,
                    maintenanceStops
                );

                return {
                    ...emp,
                    lastReinforcementDate: lastReinforcement?.startDate,
                    lastReinforcementCreatedAt: lastReinforcement?.createdAt,
                    lastReinforcementShiftId,
                    latestActivityCreatedAt: latestRecord?.createdAt,
                    latestActivityDate: latestRecord?.startDate,
                    latestActivityType: latestRecord?.type,
                    latestActivityValue: latestRecord?.value,
                    isDoubleShift,
                    monthlyOvertimeHours
                };
            })
            .sort((a, b) => {
                // Ordem crescente pela data da última atividade (quem trabalhou faz mais tempo tem prioridade)
                const timeA = a.latestActivityCreatedAt ? new Date(a.latestActivityCreatedAt).getTime() : 0;
                const timeB = b.latestActivityCreatedAt ? new Date(b.latestActivityCreatedAt).getTime() : 0;

                if (timeA !== timeB) return timeA - timeB;

                // Desempate por nome alfabético
                return a.shortName.localeCompare(b.shortName);
            });
    }, [employees, filterReinforcementGroup, selectedNeedId, filteredNeeds, allocations, sectorSystemIds, shifts, shiftCycles, generalSettings.admin_reinforcement_hours_default, generalSettings.max_reinforcement_hours_per_month, workStations, extraHolidays]);

    const selectedNeed = useMemo(
        () => (selectedNeedId ? filteredNeeds.find((n, i) => `${n.date}-${n.shift.id}-${i}` === selectedNeedId) : null),
        [selectedNeedId, filteredNeeds],
    );

    /**
     * O empregado tem alguma competência que sirva para esta vaga?
     *
     * `usefulSkills` não é só a lista dos postos abertos: `getUsefulReinforcementSkills`
     * faz o fecho transitivo e inclui também os postos ocupados por quem poderia
     * se mover para os abertos. Então não ter nenhuma delas significa que nem a
     * alocação automática consegue encaixar a pessoa em algo que ela saiba — e a
     * regra do domínio é que ninguém assume posto sem conhecimento.
     */
    const temConhecimentoParaVaga = useCallback((emp: Employee, need: any): boolean => {
        if (!need) return false;
        return podeAssumirReforco(emp, need, sectorSystemIds.STATION_TRAINING);
    }, [sectorSystemIds]);

    /**
     * Quem pode ser avisado da vaga selecionada.
     *
     * É a mesma lista da direita, passada pelas mesmas recusas que `Definir`
     * aplica antes de atribuir o reforço. Avisar quem a própria tela recusaria na
     * hora de alocar transforma a oportunidade em frustração — e, no caso de quem
     * está de férias, em constrangimento.
     */
    const candidatosDaVagaSelecionada = useMemo(() => {
        if (!selectedNeed) return [];
        // Mesmas recusas da candidatura 🙋🏽 (`motivoBaseDeInelegibilidade`):
        // reforço na data, ausência, interjornada com a própria escala,
        // conhecimento útil e grupo PHT/PHTT. Divulgar é convidar, e não se
        // convida para o impossível.
        const ctx = { shifts, shiftCycles, shiftGroups, stationTrainingId: sectorSystemIds.STATION_TRAINING };
        return groupEmployees
            .filter(emp => motivoBaseDeInelegibilidade(emp, selectedNeed, ctx) === null)
            .map(emp => emp.id);
    }, [selectedNeed, groupEmployees, shiftCycles, shifts, shiftGroups, sectorSystemIds]);

    const hoveredEmployee = useMemo(
        () => (hoveredEmployeeId ? employees.find(e => e.id === hoveredEmployeeId) ?? null : null),
        [hoveredEmployeeId, employees],
    );

    const handleReject = async (employeeId: string) => {
        if (!canManage) return;
        if (halfPeriodDays > 0 && !canManageHalfPeriod) {
            await confirm({ title: 'Período Restrito', message: `Você não tem permissão para inserir registros dentro do período restrito (${halfPeriodDays} dias).`, confirmOnly: true, confirmLabel: 'Entendi' });
            return;
        }
        const emp = employees.find(e => e.id === employeeId);
        if (!emp) return;

        const today = new Date();
        const dateStr = toLocalISOString(today);

        const newRecord: EmployeeRecord = {
            id: crypto.randomUUID(),
            sectorId: employees[0]?.sectorId || '',
            type: 'REJEICAO',
            startDate: dateStr,
            endDate: dateStr,
            value: 'REJEICAO',
            createdAt: new Date().toISOString()
        };

        const updatedEmployees = employees.map(e => {
            if (e.id === employeeId) {
                return {
                    ...e,
                    history: {
                        ...e.history,
                        records: [...e.history.records, newRecord]
                    }
                };
            }
            return e;
        });

        onUpdateEmployees(updatedEmployees);
    };

    const handleMarcacao = async (employeeId: string) => {
        if (!canManage) return;
        if (halfPeriodDays > 0 && !canManageHalfPeriod) {
            await confirm({ title: 'Período Restrito', message: `Você não tem permissão para inserir registros dentro do período restrito (${halfPeriodDays} dias).`, confirmOnly: true, confirmLabel: 'Entendi' });
            return;
        }
        const emp = employees.find(e => e.id === employeeId);
        if (!emp) return;

        const today = new Date();
        const dateStr = toLocalISOString(today);

        const newRecord: EmployeeRecord = {
            id: crypto.randomUUID(),
            sectorId: employees[0]?.sectorId || '',
            type: 'REJEICAO',
            startDate: dateStr,
            endDate: dateStr,
            value: 'MARCACAO',
            createdAt: new Date().toISOString()
        };

        const updatedEmployees = employees.map(e => {
            if (e.id === employeeId) {
                return {
                    ...e,
                    history: {
                        ...e.history,
                        records: [...e.history.records, newRecord]
                    }
                };
            }
            return e;
        });

        onUpdateEmployees(updatedEmployees);
    };

    const handleCancelReject = async (employeeId: string) => {
        if (!canManage) return;
        const emp = employees.find(e => e.id === employeeId);
        if (!emp) return;

        const latestRejection = [...(emp.history?.records || [])]
            .filter(r => r.type === 'REJEICAO')
            .sort((a, b) => {
                const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
                const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
                return dateB - dateA;
            })[0];

        if (!latestRejection) return;

        const confirmed = await confirm({
            title: 'Cancelar Rejeição',
            message: `Deseja realmente cancelar a última rejeição de ${emp.shortName}? Isso restaurará sua posição na lista de prioridades.`,
            confirmLabel: 'Sim, cancelar',
            cancelLabel: 'Não',
            isDanger: true
        });

        if (!confirmed) return;

        const updatedEmployees = employees.map(e => {
            if (e.id === employeeId) {
                return {
                    ...e,
                    history: {
                        ...e.history,
                        records: e.history.records.filter(r => r.id !== latestRejection.id)
                    }
                };
            }
            return e;
        });

        onUpdateEmployees(updatedEmployees);
    };

    const handleCancelReinforcement = async (employeeId: string) => {
        if (!canManage) return;
        const emp = employees.find(e => e.id === employeeId);
        if (!emp) return;

        // Buscar o último reforço (que NÃO seja permuta)
        const latestReinforcement = [...(emp.history?.records || [])]
            .filter(r => r.type === 'REFORCO' && r.value !== 'PERMUTA')
            .sort((a, b) => {
                const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
                const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
                return dateB - dateA;
            })[0];

        if (!latestReinforcement) return;

        if (isDateWithinHalfPeriod(latestReinforcement.startDate) && !canManageHalfPeriod) {
            await confirm({ title: 'Período Restrito', message: `Não é possível remover este reforço pois a data (${new Date(latestReinforcement.startDate + 'T00:00:00').toLocaleDateString('pt-BR')}) está dentro do período restrito (${halfPeriodDays} dias).`, confirmOnly: true, confirmLabel: 'Entendi' });
            return;
        }

        const confirmed = await confirm({
            title: 'Desfazer Reforço',
            message: `Deseja realmente remover o último reforço de ${emp.shortName} para o dia ${new Date(latestReinforcement.startDate + 'T00:00:00').toLocaleDateString('pt-BR')}?`,
            confirmLabel: 'Sim, desfazer',
            cancelLabel: 'Não',
            isDanger: true
        });

        if (!confirmed) return;

        const updatedEmployees = employees.map(e => {
            if (e.id === employeeId) {
                return {
                    ...e,
                    history: {
                        ...e.history,
                        records: e.history.records.filter(r => r.id !== latestReinforcement.id)
                    }
                };
            }
            return e;
        });

        onUpdateEmployees(updatedEmployees);
    };

    const handleAssignReinforcement = async (employeeId: string) => {
        if (!canManage || !selectedNeedId) return;

        const need = filteredNeeds.find((n, i) => `${n.date}-${n.shift.id}-${i}` === selectedNeedId);
        const emp = employees.find(e => e.id === employeeId);

        if (!need || !emp) return;

        if (isDateWithinHalfPeriod(need.date) && !canManageHalfPeriod) {
            await confirm({ title: 'Período Restrito', message: `Não é possível atribuir reforço para esta data (${new Date(need.date + 'T00:00:00').toLocaleDateString('pt-BR')}) pois está dentro do período restrito (${halfPeriodDays} dias).`, confirmOnly: true, confirmLabel: 'Entendi' });
            return;
        }

        // --- VALIDAÇÃO DE DUPLICIDADE EM TEMPO REAL ---
        const existingReinforcement = (emp.history?.records || []).find(r => r.type === 'REFORCO' && r.startDate === need.date);
        if (existingReinforcement) {
            await confirm({
                title: 'Reforço já atribuído',
                message: `${emp.shortName} já possui um reforço atribuído para esta mesma data (${new Date(need.date + 'T00:00:00').toLocaleDateString('pt-BR')}).`,
                confirmOnly: true,
                confirmLabel: 'Entendi'
            });
            return;
        }

        // Bloqueio de segurança para ausentes (para o grupo de destino)
        if (isEmployeeAbsentOnDate(emp, need.dateObj, shiftCycles, shifts, undefined, need.scheduledGroup)) {
            await confirm({
                title: 'Empregado Ausente',
                message: `Não é possível alocar ${emp.shortName} pois ele possui um registro de ausência para o dia ${new Date(need.date + 'T00:00:00').toLocaleDateString('pt-BR')}.`,
                confirmOnly: true,
                confirmLabel: 'Entendi'
            });
            return;
        }

        // 1. Identificar postos que possuem vagas (capacidade > ocupação)
        const relevantAllocations = allocations.filter(a => a.date === need.date && a.shiftId === need.shift.id);
        const stationsWithVacancy = workStations.filter(s => {
            const count = relevantAllocations.filter(a => a.stationId === s.id).length;
            const capacity = s.minOperators || 1;
            return count < capacity;
        });

        const empSkills = new Set<string>();
        const todayStr = toLocalISOString(new Date());
        (emp.history?.records || []).forEach(r => {
            if ((r.type === 'CONHECIMENTO' || r.type === 'TREINAMENTO') && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr)) {
                if (r.type === 'TREINAMENTO') {
                    const systemIds = getSectorSystemIds(employees[0]?.sectorId || '');
                    empSkills.add(systemIds.STATION_TRAINING);
                } else {
                    empSkills.add(r.value);
                }
            }
        });

        const usableEmptyStation = stationsWithVacancy.find(s => empSkills.has(s.id) || empSkills.has(s.name));

        let shouldAutoAllocate = false;
        let selectedStationId: string | undefined = undefined;

        if (usableEmptyStation) {
            const proceed = await confirm({
                title: 'Confirmar Reforço',
                message: `Deseja alocar ${emp.shortName} como reforço para o dia ${new Date(need.date + 'T00:00:00').toLocaleDateString('pt-BR')} no turno ${need.shift.name} e já posicioná-lo no posto "${usableEmptyStation.name}"?`,
                confirmLabel: 'Confirmar',
                cancelLabel: 'Cancelar'
            });
            if (!proceed) return;
            selectedStationId = usableEmptyStation.id;
        } else {
            const proceed = await confirm({
                title: 'Requisito de Conhecimento',
                message: `O colaborador ${emp.shortName} não possui conhecimento para os postos vagos nesta data.\n\nDeseja registrar o reforço e realizar uma alocação automática de todo o turno para posicioná-lo corretamente?`,
                confirmLabel: 'Sim, alocar automaticamente',
                cancelLabel: 'Cancelar'
            });
            if (!proceed) return;
            shouldAutoAllocate = true;
        }

        // --- VALIDAÇÃO DE REFORÇO (AGORA NO PONTO DE ATRIBUIÇÃO) ---
        if (need.scheduledGroup && need.scheduledGroup !== 'ADM') {
            const validation = validateReforcoLogic(
                (emp.history?.records || []),
                need.date,
                need.scheduledGroup,
                shiftGroups,
                shiftCycles
            );

            if (!validation.isValid) {
                await confirm({
                    title: 'Erro de Validação',
                    message: validation.message || 'Não foi possível atribuir o reforço devido a um erro de validação.',
                    confirmOnly: true,
                    confirmLabel: 'Entendi'
                });
                return;
            }
        }

        const newRecord: EmployeeRecord = {
            id: crypto.randomUUID(),
            sectorId: employees[0]?.sectorId || '',
            type: 'REFORCO',
            startDate: need.date,
            endDate: need.date,
            value: 'REFORCO',
            createdAt: new Date().toISOString(),
            details: JSON.stringify({
                shiftId: need.shift.id,
                shiftName: need.shift.name,
                group: need.scheduledGroup,
                duration: need.shift.duration || 8
            })
        };

        const updatedEmployees = employees.map(e => {
            if (e.id === employeeId) {
                return {
                    ...e,
                    history: {
                        ...e.history,
                        records: [...e.history.records, newRecord]
                    }
                };
            }
            return e;
        });

        // Atualizar lista inicial de alocações (incluindo a nova se houver)
        let updatedAllocations = [...allocations];
        if (selectedStationId) {
            const newAlloc: DailyAllocation = {
                id: crypto.randomUUID(),
                sectorId: employees[0]?.sectorId || '',
                date: need.date,
                shiftId: need.shift.id,
                employeeId: employeeId,
                stationId: selectedStationId,
                status: 'EXTRA',
                position: 0
            };
            updatedAllocations.push(newAlloc);
        }

        onUpdateEmployees(updatedEmployees);

        if (!shouldAutoAllocate) {
            onUpdateAllocations(updatedAllocations);
        }

        if (shouldAutoAllocate) {
            const dateObj = new Date(need.date + 'T00:00:00');
            const shiftId = need.shift.id;
            const sectorSystemIds = getSectorSystemIds(employees[0]?.sectorId || '');

            // Limpeza do turno (mantendo apenas o marcador de liberação se houver)
            const baseAllocations = allocations.filter(a =>
                !(a.date === need.date && a.shiftId === shiftId && a.stationId !== sectorSystemIds.STATION_RELEASE_MARKER)
            );

            // Coletar todos os funcionários que devem estar neste turno (Grupo Original + Reforços Ativos)
            const targetGroupName = calculateShiftGroup(dateObj, shiftId, false, shiftCycles);

            const shiftEmployees = updatedEmployees.filter(e => {
                if (e.status !== 'ACTIVE' || e.isSupport) return false;

                // 1. É do grupo escalado original?
                const isOriginal = getOriginalGroupOnDate(e, dateObj, undefined, true) === targetGroupName;

                // 2. Tem reforço para hoje/neste turno?
                const isReinforcement = e.history.records.some(r =>
                    r.type === 'REFORCO' &&
                    r.startDate === need.date &&
                    r.details && (JSON.parse(r.details).shiftId === shiftId)
                );

                // 3. Não pode estar ausente
                const isAbsent = isEmployeeAbsentOnDate(e, dateObj, shiftCycles, shifts);

                return (isOriginal || isReinforcement) && !isAbsent;
            });

            const autoAllocated = autoAllocateShift(
                dateObj,
                shiftId,
                shiftEmployees,
                workStations,
                baseAllocations,
                shiftCycles
            );

            if (autoAllocated.length > 0) {
                onUpdateAllocations([...baseAllocations, ...autoAllocated], { method: 'AUTO_ALLOCATION', feature: UsageFeature.AUTO_ALLOCATION_SHIFT });
            } else {
                onUpdateAllocations(baseAllocations, { method: 'AUTO_ALLOCATION', feature: UsageFeature.AUTO_ALLOCATION_SHIFT });
            }
        }

        setSelectedNeedId(null);
    };

    const handleToggleRelease = (dateStr: string, shiftId: string) => {
        if (!canManage) return;

        const sectorSystemIds = getSectorSystemIds(sectorId);

        const existingMarker = allocations.find(a =>
            a.date === dateStr && a.shiftId === shiftId && a.stationId === sectorSystemIds.STATION_RELEASE_MARKER
        );

        if (existingMarker) {
            // Se for um marcador de Vaga Repentina (SUDDEN), ao clicar vamos "Liberar" de verdade (remover flag sudden ou trocar marcador)
            // Para simplificar, se for SUDDEN, vamos deletar o atual e inserir um normal
            if (existingMarker.details?.type === 'SUDDEN') {
                const markerAlloc: DailyAllocation = {
                    id: crypto.randomUUID(),
                    sectorId: sectorId,
                    date: dateStr,
                    shiftId: shiftId,
                    stationId: sectorSystemIds.STATION_RELEASE_MARKER,
                    employeeId: sectorSystemIds.EMPLOYEE_SYSTEM,
                    status: 'NORMAL',
                    position: 0,
                    details: { type: 'MANUAL' } // Forçar tipo normal
                };
                const newAllocations = allocations.filter(a => a.id !== existingMarker.id);
                onUpdateAllocations([...newAllocations, markerAlloc]);
            } else {
                // Se for marcador normal, removemos (volta a ser bloqueado)
                const newAllocations = allocations.filter(a => a.id !== existingMarker.id);
                onUpdateAllocations(newAllocations);
            }
        } else {
            const markerAlloc: DailyAllocation = {
                id: crypto.randomUUID(),
                sectorId: sectorId,
                date: dateStr,
                shiftId: shiftId,
                stationId: sectorSystemIds.STATION_RELEASE_MARKER,
                employeeId: sectorSystemIds.EMPLOYEE_SYSTEM,
                status: 'NORMAL',
                position: 0
            };
            onUpdateAllocations([...allocations, markerAlloc]);
        }
    };

    const getReleaseStatus = (dateStr: string, shiftId: string) => {
        const sectorId = employees[0]?.sectorId || '1';
        const sectorSystemIds = getSectorSystemIds(sectorId);

        const isManualReleased = allocations.some(a =>
            a.date === dateStr && a.shiftId === shiftId && a.stationId === sectorSystemIds.STATION_RELEASE_MARKER
        );

        if (isManualReleased) return { isReleased: true, isManual: true };

        const daysSetting = generalSettings.autoReleaseReinforcementDays;
        if (daysSetting !== undefined && daysSetting > 0) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const target = new Date(dateStr + 'T00:00:00');
            target.setHours(0, 0, 0, 0);

            const diffTime = target.getTime() - today.getTime();
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

            if (diffDays <= daysSetting) return { isReleased: true, isManual: false };
        }

        return { isReleased: false, isManual: false };
    };

    return (
        <div className="flex flex-col h-full bg-slate-50">
            {/* Header */}
            <div className="bg-white border-b border-slate-200 px-2 py-2 flex flex-col gap-2 shadow-sm shrink-0">
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 sm:gap-4">
                        <button
                            onClick={onBack}
                            className="p-1.5 sm:p-2 hover:bg-slate-100 rounded-full text-slate-600 transition-colors"
                        >
                            <ArrowLeft size={18} className="sm:w-[20px] sm:h-[20px]" />
                        </button>
                        <div>
                            <h1 className="text-lg sm:text-xl font-bold text-slate-800 leading-tight">Lista de Reforços</h1>
                        </div>
                    </div>
                    <div className="hidden sm:flex items-center gap-2 bg-blue-50 px-3 py-1.5 rounded-lg border border-blue-100">
                        <Calendar size={14} className="text-blue-500" />
                        <span className="text-[10px] font-bold text-blue-700">
                            Exibindo próximos {generalSettings.max_days_future_reinforcement || 30} dias (conforme configurações)
                        </span>
                    </div>
                </div>

                {/* Filters */}
                <div className="flex flex-wrap items-center gap-2 sm:gap-3 pt-2 border-t border-slate-100">
                    <div className="flex items-center gap-1.5 text-slate-400 mr-1">
                        <Filter size={14} className="sm:w-[16px] sm:h-[16px]" />
                        <span className="text-[9px] sm:text-xs font-bold uppercase tracking-wider">Filtros:</span>
                    </div>

                    {/* Turno */}
                    <select
                        value={filterShift}
                        onChange={(e) => setFilterShift(e.target.value)}
                        className="bg-slate-50 border border-slate-200 text-[10px] sm:text-xs font-bold text-slate-700 rounded-lg px-2 sm:px-3 py-1 sm:py-1.5 focus:ring-2 focus:ring-blue-500 outline-none cursor-pointer"
                    >
                        <option value="ALL">Turnos</option>
                        {shifts.map(s => (
                            <option key={s.id} value={(s.name || '').toUpperCase()}>{s.name}</option>
                        ))}
                    </select>

                    {/* Grupo */}
                    <select
                        value={filterGroup}
                        onChange={(e) => setFilterGroup(e.target.value)}
                        className="bg-slate-50 border border-slate-200 text-[10px] sm:text-xs font-bold text-slate-700 rounded-lg px-2 sm:px-3 py-1 sm:py-1.5 focus:ring-2 focus:ring-blue-500 outline-none cursor-pointer"
                    >
                        <option value="ALL">Agendados</option>
                        {availableGroups.map(g => (
                            <option key={g} value={g}>{g}</option>
                        ))}
                    </select>

                    {/* Posto Útil */}
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                        <select
                            value="ADD"
                            onChange={(e) => {
                                const val = e.target.value;
                                if (val !== 'ADD' && !selectedStations.includes(val)) {
                                    setSelectedStations([...selectedStations, val]);
                                }
                            }}
                            className="bg-slate-50 border border-slate-200 text-[10px] sm:text-xs font-bold text-slate-700 rounded-lg px-2 sm:px-3 py-1 sm:py-1.5 focus:ring-2 focus:ring-blue-500 outline-none cursor-pointer max-w-[140px] sm:max-w-[200px]"
                        >
                            <option value="ADD">+ Conhecimento</option>
                            {postosAtivosEFuturos
                                .filter(ws => !selectedStations.includes(ws.id))
                                .map(ws => (
                                    <option key={ws.id} value={ws.id}>{ws.name}</option>
                                ))
                            }
                        </select>

                        {selectedStations.map(stationId => {
                            const station = workStations.find(ws => ws.id === stationId);
                            return (
                                <div
                                    key={stationId}
                                    className="flex items-center gap-1 bg-blue-100 text-blue-700 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-lg text-[9px] sm:text-[10px] font-bold border border-blue-200"
                                >
                                    {station?.name || stationId}
                                    <button
                                        onClick={() => setSelectedStations(selectedStations.filter(id => id !== stationId))}
                                        className="hover:text-blue-900"
                                    >
                                        <X size={10} className="sm:w-[12px] sm:h-[12px]" />
                                    </button>
                                </div>
                            );
                        })}
                    </div>

                    {/*
                      Com dezenas de vagas na lista, achar a própria oportunidade sem
                      filtro é pior do que a notificação — por isso o chip.
                    */}
                    {minhasOportunidades.length > 0 && (
                        <button
                            onClick={() => setSoMinhasOportunidades(v => !v)}
                            className={`flex items-center gap-1.5 text-[10px] sm:text-xs font-bold px-2.5 py-1 sm:py-1.5 rounded-lg border transition-colors ${
                                soMinhasOportunidades
                                    ? 'bg-[#007f3f] text-white border-[#007f3f] shadow-sm'
                                    : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                            }`}
                        >
                            <HandHeart size={12} className="sm:w-[14px] sm:h-[14px]" />
                            Minhas oportunidades ({minhasOportunidades.length})
                        </button>
                    )}

                    {(filterGroup !== 'ALL' || filterReinforcementGroup !== 'ALL' || filterShift !== 'ALL' || selectedStations.length > 0 || soMinhasOportunidades) && (
                        <button
                            onClick={() => {
                                setFilterGroup('ALL');
                                setFilterReinforcementGroup('ALL');
                                setFilterShift('ALL');
                                setSelectedStations([]);
                                setSelectedNeedId(null);
                                setSelectedEmployeeId(null);
                                setSoMinhasOportunidades(false);
                                setActiveMobileTab('needs');
                            }}
                            className="flex items-center gap-1 text-[10px] sm:text-xs font-bold text-red-500 hover:text-red-600 px-2 py-1 sm:py-1.5 rounded-lg hover:bg-red-50 transition-colors"
                        >
                            <X size={12} className="sm:w-[14px] sm:h-[14px]" />
                            Limpar
                        </button>
                    )}
                </div>

                {/* Seção de Abas/Botões para Grupos de Reforço */}
                {hasAnyReinforcement && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-2 mt-1 border-t border-slate-50">
                        <div className="flex items-center gap-1.5 text-slate-400 mr-2">
                            <Users size={14} />
                            <span className="text-[9px] font-black uppercase tracking-wider">Reforços:</span>
                        </div>
                        <button
                            onClick={() => {
                                setFilterReinforcementGroup('ALL');
                                setSelectedEmployeeId(null);
                                setSelectedStations([]);
                            }}
                            className={`px-3 py-1 text-[10px] font-black uppercase rounded-lg border transition-all ${filterReinforcementGroup === 'ALL'
                                ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                }`}
                        >
                            Todos
                        </button>
                        {availableGroups.map(groupCode => (
                            <button
                                key={groupCode}
                                onClick={() => {
                                    setFilterReinforcementGroup(groupCode);
                                    setActiveMobileTab('employees');
                                    setSelectedEmployeeId(null);
                                    setSelectedStations([]);
                                }}
                                className={`px-3 py-1 text-[10px] font-black uppercase rounded-lg border transition-all ${filterReinforcementGroup === groupCode
                                    ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                    }`}
                            >
                                {groupCode}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/*
              Aceite da oportunidade pelo próprio empregado. Só aparece para quem
              chegou pela notificação (`?op=`) e consta como destinatário dela —
              a RPC devolve null para qualquer outra pessoa.
            */}
            {opportunityMessageId && (
                <div className="px-3 pt-3 shrink-0">
                    <ReinforcementOpportunityAccept
                        messageId={opportunityMessageId}
                        sectorId={sectorId}
                        shifts={shifts}
                        stations={[...workStations, ...adminStations]}
                    />
                </div>
            )}

            {modoDoSetor !== 'OFF' && meuEmpregado && meuEmpregado.status !== 'INACTIVE' && (
                <div className="px-3 pt-3 shrink-0 max-h-[45vh] overflow-y-auto">
                    <ReinforcementApplicationSelfPanel
                        sectorId={sectorId}
                        employee={meuEmpregado}
                        currentUser={{ id: currentUser!.id, name: currentUser!.name }}
                        needs={needsCandidatura}
                        contexto={needsCandidatura ? contextoCandidatura : undefined}
                        recolhidoInicial={!!canManage}
                        modo={modoDoSetor}
                    />
                </div>
            )}

            {/* Mobile Tab Switcher */}
            {groupEmployees.length > 0 && (
                <div className="lg:hidden flex p-2 bg-white border-b border-slate-200 shrink-0">
                    <div className="flex w-full bg-slate-100 p-1 rounded-xl border border-slate-200">
                        <button
                            onClick={() => setActiveMobileTab('needs')}
                            className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold transition-all ${activeMobileTab === 'needs'
                                ? 'bg-white text-blue-600 shadow-sm'
                                : 'text-slate-500 hover:text-slate-700'
                                }`}
                        >
                            <Calendar size={14} />
                            Reforços ({totalVacancies})
                        </button>
                        <button
                            onClick={() => setActiveMobileTab('employees')}
                            className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold transition-all ${activeMobileTab === 'employees'
                                ? 'bg-white text-blue-600 shadow-sm'
                                : 'text-slate-500 hover:text-slate-700'
                                }`}
                        >
                            <Users size={14} />
                            Empregados ({groupEmployees.length})
                        </button>
                    </div>
                </div>
            )}

            {/* Content */}
            <div className="flex-1 overflow-hidden p-1">
                <div className="max-w-full mx-auto h-full px-1">
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 h-full">
                        {/* Coluna da Esquerda: Necessidades de Reforço */}
                        <div className={`${groupEmployees.length > 0 ? "lg:col-span-5" : "lg:col-span-12"} ${activeMobileTab === 'needs' || groupEmployees.length === 0 ? 'flex' : 'hidden lg:flex'} flex-col h-full overflow-hidden`}>
                            <div className="flex items-center gap-2 mb-4 shrink-0">
                                <Calendar size={20} className="text-slate-400" />
                                <h2 className="text-lg font-bold text-slate-800">
                                    Lista de Reforços Disponíveis
                                    <span className="ml-2 px-2 py-0.5 bg-slate-100 text-slate-500 rounded-full text-xs font-bold">
                                        {totalVacancies}
                                    </span>
                                    {totalVagasInternas > 0 && !soVagasObrigatorias && (
                                        <span
                                            className="ml-1 inline-flex items-center gap-0.5 px-2 py-0.5 bg-sky-100 text-sky-800 rounded-full text-xs font-bold cursor-help align-middle"
                                            title={`${totalVacancies - totalVagasInternas} necessárias + ${totalVagasInternas} remanejáveis (fecham cancelando treinamento ou tirando do Extras)`}
                                        >
                                            <CornerUpLeft size={12} strokeWidth={3} />{totalVagasInternas}
                                        </span>
                                    )}
                                </h2>
                                <BotaoVagasObrigatorias
                                    className="ml-auto"
                                    soObrigatorias={soVagasObrigatorias}
                                    onAlternar={alternarSoVagasObrigatorias}
                                />
                            </div>

                            <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar">
                                {filteredNeeds.length === 0 ? (
                                    <div className="bg-white rounded-xl border border-slate-200 p-8 sm:p-12 text-center shadow-sm">
                                        <div className="w-16 h-16 bg-emerald-50 text-emerald-500 rounded-full flex items-center justify-center mx-auto mb-4">
                                            <AlertCircle size={32} />
                                        </div>
                                        <h3 className="text-lg font-bold text-slate-800">Nenhum resultado encontrado</h3>
                                        <p className="text-slate-500">Tente ajustar os filtros para encontrar o que procura.</p>
                                    </div>
                                ) : (
                                    <div className="grid gap-3">
                                        {filteredNeeds.map((need, idx) => {
                                            const needId = `${need.date}-${need.shift.id}-${idx}`;
                                            const canFulfill = !!hoveredEmployee && podeAssumirReforco(hoveredEmployee, need, sectorSystemIds.STATION_TRAINING);

                                            // Lógica de Vaga Repentina (Re-validar em tempo real usando currentTime)
                                            const isSuddenLocked = need.suddenReleaseInfo?.releaseAt
                                                ? currentTime.getTime() < (new Date(need.suddenReleaseInfo.releaseAt).getTime() - 10000)
                                                : false;

                                            // Status de liberação re-calculado para responder ao timer sem refresh
                                            const isReleased = isSuddenLocked ? false : (need.isReleased || !!need.suddenReleaseInfo);
                                            const isManual = isSuddenLocked ? false : (need.isManual || !!need.suddenReleaseInfo);

                                            const secondsLeft = need.suddenReleaseInfo?.releaseAt
                                                ? Math.max(0, Math.floor((new Date(need.suddenReleaseInfo.releaseAt).getTime() - currentTime.getTime()) / 1000))
                                                : 0;
                                            const showCountdown = isSuddenLocked && secondsLeft > 0;

                                            return (
                                                <div
                                                    key={needId}
                                                    onClick={() => setSelectedNeedId(selectedNeedId === needId ? null : needId)}
                                                    onMouseEnter={() => setHoveredNeedId(needId)}
                                                    onMouseLeave={() => setHoveredNeedId(null)}
                                                    className={`bg-white rounded-xl border p-3 sm:p-4 shadow-sm hover:shadow-md transition-all flex flex-col gap-3 sm:gap-4 group cursor-pointer ${selectedNeedId === needId
                                                        ? 'border-blue-600 ring-2 ring-blue-100 bg-blue-50/50'
                                                        : canFulfill
                                                            ? 'border-blue-400 ring-2 ring-blue-100 bg-blue-50/30'
                                                            : hoveredNeedId === needId ? 'border-blue-300 ring-2 ring-blue-50' : 'border-slate-200'
                                                        }`}
                                                >
                                                    {/*
                                                      Quebra em vez de estourar. A coluna vale 5/12 da
                                                      grade, então a partir de telas médias ela fica bem
                                                      mais estreita que a janela — e os breakpoints do
                                                      Tailwind medem a JANELA. Era o suficiente para o
                                                      conteúdo transbordar e nascer uma barra de rolagem
                                                      horizontal (overflow-y:auto num eixo promove o
                                                      outro de `visible` para `auto`).

                                                      Com `flex-wrap` o grupo de ações desce inteiro para
                                                      a linha de baixo quando não couber, em qualquer
                                                      largura, sem depender de acertar o breakpoint.
                                                    */}
                                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
                                                        <div className="flex items-center gap-3 sm:gap-5 min-w-0">
                                                            {/* Data */}
                                                            <div className={`flex flex-col items-center justify-center rounded-lg p-1.5 sm:p-2 min-w-[60px] sm:min-w-[72px] shrink-0 border transition-colors ${selectedNeedId === needId ? 'bg-blue-600 border-blue-700' : 'bg-slate-50 border-slate-100'
                                                                }`}>
                                                                <span className={`text-[8px] sm:text-[10px] font-bold uppercase ${selectedNeedId === needId ? 'text-blue-100' : 'text-slate-400'}`}>{need.dateObj.toLocaleDateString('pt-BR', { weekday: 'short' })}</span>
                                                                <span className={`text-base sm:text-lg font-black ${selectedNeedId === needId ? 'text-white' : 'text-slate-700'}`}>{need.dateObj.getDate()}</span>
                                                                <span className={`text-[8px] sm:text-[10px] font-bold uppercase ${selectedNeedId === needId ? 'text-blue-200' : 'text-slate-500'}`}>{need.dateObj.toLocaleDateString('pt-BR', { month: 'short' })}</span>
                                                            </div>

                                                            {/* Info */}
                                                            <div className="grid gap-0.5 sm:gap-1 min-w-0">
                                                                <div className="flex items-center gap-1.5 sm:gap-2">
                                                                    <span className={`px-1.5 sm:px-2 py-0.5 rounded text-[9px] sm:text-[10px] font-bold border uppercase ${selectedNeedId === needId ? 'bg-blue-700 text-white border-blue-800' : 'bg-blue-50 text-blue-700 border-blue-100'
                                                                        }`}>
                                                                        {need.shift.name}
                                                                    </span>
                                                                    <span className="text-slate-300 hidden sm:inline">•</span>
                                                                    <span className={`text-xs sm:text-sm font-bold ${selectedNeedId === needId ? 'text-blue-900' : 'text-slate-700'}`}>
                                                                        Grupo {need.scheduledGroup}
                                                                    </span>
                                                                </div>
                                                                <div className="flex items-center gap-1.5 sm:gap-2 text-[10px] sm:text-xs text-slate-500">
                                                                    <Users size={12} className="sm:w-[14px] sm:h-[14px]" />
                                                                    {hasAnyReinforcement && (
                                                                        <span>Reforço: <span className={`font-bold ${selectedNeedId === needId ? 'text-blue-700' : 'text-orange-600'}`}>{need.reinforcementGroup}</span></span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </div>

                                                        <div className="flex items-center gap-2 sm:gap-3 shrink-0 ml-auto">
                                                            {showCountdown && (
                                                                <div className="flex flex-col items-center px-3 py-1 bg-amber-50 border border-amber-200 rounded-lg shadow-inner">
                                                                    <span className="text-[7px] font-black text-amber-600 uppercase tracking-widest leading-none mb-0.5">Liberando em:</span>
                                                                    <span className="text-xs font-mono font-black text-amber-700 tabular-nums leading-none">
                                                                        {formatCountdown(secondsLeft)}
                                                                    </span>
                                                                </div>
                                                            )}

                                                            <button
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setSelectedNeedId(selectedNeedId === needId ? null : needId);
                                                                }}
                                                                className={`p-2 rounded-lg border transition-all flex items-center gap-2 ${selectedNeedId === needId
                                                                    ? 'bg-blue-600 border-blue-700 text-white'
                                                                    : 'bg-white border-slate-200 text-slate-600 hover:border-blue-400 hover:text-blue-600'
                                                                    }`}
                                                            >
                                                                <MousePointer2 size={16} />
                                                                <span className="hidden sm:inline text-[10px] font-bold uppercase">
                                                                    {selectedNeedId === needId ? 'Selecionado' : 'Selecionar'}
                                                                </span>
                                                            </button>

                                                            {canManage && (
                                                                <button
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        if (isReleased && !isManual) return;
                                                                        handleToggleRelease(need.date, need.shift.id);
                                                                    }}
                                                                    className={`p-2 rounded-lg border transition-all flex items-center gap-2 ${isManual
                                                                        ? isSuddenLocked ? 'bg-amber-50 border-amber-200 text-amber-600 animate-pulse' : 'bg-emerald-50 border-emerald-200 text-emerald-600 hover:bg-emerald-100'
                                                                        : isReleased && !isManual
                                                                            ? 'bg-emerald-50/30 border-emerald-100 text-emerald-500 cursor-default'
                                                                            : 'bg-slate-50 border-slate-200 text-slate-400 hover:bg-slate-100 hover:text-slate-600'
                                                                        }`}
                                                                    title={isSuddenLocked ? "Vaga em carência (travada para outros grupos)" : isManual ? "Bloquear para outros grupos" : isReleased && !isManual ? "Liberado automaticamente" : "Disponibilizar para outros grupos"}
                                                                >
                                                                    {showCountdown ? <Clock size={16} /> : (isManual || (isReleased && !isManual) ? <Unlock size={16} /> : <Lock size={16} />)}
                                                                    <span className="hidden sm:inline text-[10px] font-bold uppercase">
                                                                        {isSuddenLocked ? 'Carência' : isManual ? 'Liberado' : isReleased && !isManual ? 'Liberado (Auto)' : 'Liberar'}
                                                                    </span>
                                                                </button>
                                                            )}

                                                            <div className="text-right">
                                                                <div className={`flex items-center justify-end gap-1 sm:gap-1.5 font-black ${selectedNeedId === needId ? 'text-blue-700' : (vagasVisiveis(need) > 0 ? 'text-red-500' : 'text-emerald-600')}`}>
                                                                    <span className="text-lg sm:text-xl">{vagasVisiveis(need)}</span>
                                                                    <span className="text-[8px] sm:text-[10px] uppercase tracking-wider">Vagas</span>
                                                                </div>
                                                                {need.vagasInternas > 0 && (
                                                                    <div
                                                                        className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-800 ring-1 ring-sky-300 cursor-help"
                                                                        title={textoCoberturaInterna(need, nomeDoEmpregado)}
                                                                    >
                                                                        <CornerUpLeft size={10} strokeWidth={3} />{need.vagasInternas} {need.vagasInternas === 1 ? 'remanejável' : 'remanejáveis'}
                                                                    </div>
                                                                )}
                                                            </div>
                                                            <button
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    onNavigateToDate(need.dateObj, need.shift.id);
                                                                }}
                                                                className={`p-1.5 sm:p-2 rounded-full transition-colors ${selectedNeedId === needId ? 'bg-blue-700 text-white' : 'bg-slate-50 text-slate-300 hover:bg-blue-50 hover:text-blue-500'
                                                                    }`}
                                                                title="Ver no Quadro"
                                                            >
                                                                <ChevronRight size={18} className="sm:w-[20px] sm:h-[20px]" />
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {/* Useful Skills Section */}
                                                    <div className="pt-2 sm:pt-3 border-t border-slate-50">
                                                        <div className="flex items-center gap-2 mb-1.5 sm:mb-2">
                                                            <HardHat size={12} className="text-slate-400 sm:w-[14px] sm:h-[14px]" />
                                                            <span className="text-[8px] sm:text-[10px] font-bold text-slate-400 uppercase tracking-wider">Conhecimentos Úteis:</span>
                                                        </div>
                                                        <div className="flex flex-wrap gap-1 sm:gap-1.5">
                                                            {need.usefulSkills.map((skill: any) => {
                                                                const hasSkill = !!hoveredEmployee && podeAssumirPostoUtil(hoveredEmployee, skill, need.date, sectorSystemIds.STATION_TRAINING);
                                                                return (
                                                                    <div
                                                                        key={skill.stationId}
                                                                        className={`px-1.5 sm:px-2 py-0.5 sm:py-1 rounded text-[8px] sm:text-[10px] font-bold border flex items-center gap-1 sm:gap-1.5 transition-all ${hasSkill
                                                                            ? 'bg-blue-600 text-white border-blue-700 scale-105 shadow-sm'
                                                                            : 'bg-blue-50 text-blue-700 border-blue-100'
                                                                            }`}
                                                                        title={skill.exigeExperiente ? 'Só VS/VP neste posto: com o reforço ele fecharia sem nenhum VS' : undefined}
                                                                    >
                                                                        <div className={`w-1 sm:w-1.5 h-1 sm:h-1.5 rounded-full ${hasSkill ? 'bg-white' : 'bg-blue-500'}`} />
                                                                        {skill.stationName}
                                                                        {skill.exigeExperiente && <span className="opacity-70">· VS</span>}
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    </div>

                                                    {/*
                                                      Vaga divulgada para o usuário atual. Aparece
                                                      sem depender da notificação — quem dispensou o
                                                      aviso reencontra a oportunidade aqui.
                                                    */}
                                                    {canManage && (filaPorVaga.get(chaveVaga(need.date, need.shift.id))?.length || 0) > 0 && (
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                pedirAberturaDasCandidaturas(chaveVaga(need.date, need.shift.id));
                                                                onNavigateToDate(need.dateObj, need.shift.id);
                                                            }}
                                                            className="self-start inline-flex items-center gap-1.5 text-xs font-bold rounded-lg px-2.5 py-1.5 bg-orange-100 text-orange-800 border border-orange-300 hover:bg-orange-200"
                                                            title="Ver os candidatos, na ordem em que se candidataram, e autorizar na Escala Diária"
                                                        >
                                                            <span className="text-base leading-none">{EMOJI_CANDIDATURA}</span>
                                                            {filaPorVaga.get(chaveVaga(need.date, need.shift.id))!.length} candidato{filaPorVaga.get(chaveVaga(need.date, need.shift.id))!.length > 1 ? 's' : ''}
                                                            <span className="font-normal">· autorizar na escala</span>
                                                        </button>
                                                    )}

                                                    <ReinforcementOpportunityCardBadge
                                                        opportunities={oportunidadesPorVaga.get(`${need.date}-${need.shift.id}`) || []}
                                                        announced={anunciadasPorVaga.get(`${need.date}-${need.shift.id}`) || []}
                                                        canManage={!!canManage}
                                                        sectorId={sectorId}
                                                        dataFormatada={need.dateObj.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' })}
                                                        nomeTurno={need.shift.name}
                                                    />

                                                    {/*
                                                      Divulgação da vaga a partir daqui. Só no card
                                                      selecionado: os candidatos são a lista da
                                                      direita, que só existe com uma vaga escolhida.

                                                      O clique é contido: a raiz do card alterna a
                                                      seleção, e sem isto confirmar o envio fecharia
                                                      o próprio painel no meio do caminho.
                                                    */}
                                                    {canManage && selectedNeedId === needId && sectorSlug && (
                                                        <div onClick={(e) => e.stopPropagation()}>
                                                            {candidatosDaVagaSelecionada.length > 0 ? (
                                                                <ReinforcementOpportunityPush
                                                                    sectorId={sectorId}
                                                                    sectorSlug={sectorSlug}
                                                                    date={need.date}
                                                                    shiftId={need.shift.id}
                                                                    shiftName={need.shift.name}
                                                                    usefulStationNames={need.usefulSkills.map((s: any) => s.stationName)}
                                                                    group={need.scheduledGroup}
                                                                    vagas={need.vacancies}
                                                                    candidateEmployeeIds={candidatosDaVagaSelecionada}
                                                                    hours={need.shift.duration || 8}
                                                                    currentUser={currentUser}
                                                                    canManage={!!canManage}
                                                                />
                                                            ) : (
                                                                <p className="mt-3 text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                                                                    Nenhum empregado da lista está elegível a esta vaga — não há
                                                                    para quem divulgar.
                                                                </p>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Coluna da Direita: Empregados do Grupo */}
                        {groupEmployees.length > 0 && (
                            <div className={`lg:col-span-7 ${activeMobileTab === 'employees' ? 'flex' : 'hidden lg:flex'} flex-col h-full overflow-hidden`}>
                                <div className="flex items-center gap-2 mb-4 shrink-0">
                                    <Users size={20} className="text-slate-400" />
                                    <h2 className="text-lg font-bold text-slate-800">
                                        {filterReinforcementGroup === 'ALL' ? 'Todos os Empregados' : `Empregados do Grupo ${filterReinforcementGroup}`}
                                    </h2>
                                </div>
                                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm flex flex-col flex-1 min-h-0">
                                    <div className="flex-1 overflow-auto custom-scrollbar">
                                        <table className="w-full text-left border-collapse min-w-[600px]">
                                            <thead className="sticky top-0 bg-slate-50 z-10">
                                                <tr className="border-b border-slate-200">
                                                    <th className="px-4 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">Prioridade</th>
                                                    <th className="px-4 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">Nome de Guerra</th>
                                                    <th className="px-4 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">Grupo</th>
                                                    <th className="px-4 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">Saldo (Horas)</th>
                                                    <th className="px-4 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">Última Atividade</th>
                                                    <th className="px-4 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider text-center">Ações</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100">
                                                {groupEmployees.map((emp, index) => {
                                                    // A vaga em foco é a que o mouse aponta; sem hover,
                                                    // a selecionada. Assim o verde continua respondendo ao
                                                    // passeio do mouse e, parado, mostra para quem o botão
                                                    // Definir está de fato habilitado.
                                                    const hoveredNeed = hoveredNeedId
                                                        ? filteredNeeds.find((n, i) => `${n.date}-${n.shift.id}-${i}` === hoveredNeedId)
                                                        : null;
                                                    const vagaEmFoco = hoveredNeed || selectedNeed;
                                                    const isAptForFocusedNeed = temConhecimentoParaVaga(emp, vagaEmFoco);

                                                    const isAbsentOnSelectedDate = selectedNeed
                                                        ? isEmployeeAbsentOnDate(emp, selectedNeed.dateObj, shiftCycles, shifts)
                                                        : false;

                                                    // O botão age sobre a vaga SELECIONADA — nunca sobre a
                                                    // que está só sob o mouse.
                                                    const semConhecimentoParaVaga = !!selectedNeed && !temConhecimentoParaVaga(emp, selectedNeed);
                                                    const naoPodeDefinir = isAbsentOnSelectedDate || semConhecimentoParaVaga;

                                                    const isDoubleShift = (emp as any).isDoubleShift;

                                                    return (
                                                        <tr
                                                            key={emp.id}
                                                            onClick={() => {
                                                                if (selectedEmployeeId === emp.id) {
                                                                    setSelectedEmployeeId(null);
                                                                    setSelectedStations([]);
                                                                } else {
                                                                    setSelectedEmployeeId(emp.id);
                                                                    setSelectedNeedId(null);
                                                                    setActiveMobileTab('needs');

                                                                    // Sincronizar conhecimentos do empregado nos filtros
                                                                    const empStations = new Set<string>();
                                                                    const todayStr = toLocalISOString(new Date());
                                                                    const allStations = [...postosAtivosEFuturos, ...adminStations];

                                                                    (emp.history?.records || []).forEach(r => {
                                                                        if (r.type === 'CONHECIMENTO' &&
                                                                            r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr)) {
                                                                            // Buscar ID do posto pelo nome (r.value)
                                                                            const station = allStations.find(ws => ws.name === r.value);
                                                                            if (station) {
                                                                                empStations.add(station.id);
                                                                            }
                                                                        }
                                                                    });
                                                                    setSelectedStations(Array.from(empStations));
                                                                }
                                                            }}
                                                            onMouseEnter={() => setHoveredEmployeeId(emp.id)}
                                                            onMouseLeave={() => setHoveredEmployeeId(null)}
                                                            className={`hover:bg-slate-50 transition-colors group cursor-pointer ${selectedEmployeeId === emp.id ? 'bg-blue-100 ring-2 ring-blue-400 ring-inset' :
                                                                hoveredEmployeeId === emp.id ? 'bg-blue-50/50' :
                                                                    isAbsentOnSelectedDate ? 'bg-rose-50/50 opacity-75' :
                                                                        isDoubleShift ? 'bg-amber-50/30' :
                                                                            isAptForFocusedNeed ? 'bg-emerald-200/70' : ''
                                                                }`}
                                                        >
                                                            <td className="px-4 py-3">
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className={`text-sm font-bold transition-colors ${isAptForFocusedNeed ? 'text-emerald-700' : 'text-slate-600'}`}>{index + 1}º</span>
                                                                </div>
                                                            </td>
                                                            <td className="px-4 py-3">
                                                                <div className="flex flex-col">
                                                                    <div className="flex items-center gap-2">
                                                                        <span className={`text-sm font-bold transition-colors ${isAptForFocusedNeed ? 'text-emerald-800' : 'text-slate-700 group-hover:text-blue-600'
                                                                            }`}>{emp.shortName}</span>
                                                                        {isDoubleShift && (
                                                                            <span className="text-[8px] font-black px-1 py-0.5 bg-amber-100 text-amber-700 border border-amber-200 rounded uppercase tracking-tighter">
                                                                                Dobra
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                    {isAbsentOnSelectedDate && (
                                                                        <span className="text-[9px] font-bold text-rose-600 uppercase flex items-center gap-0.5">
                                                                            <AlertCircle size={10} /> Ausente na Data
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </td>
                                                            <td className="px-4 py-3">
                                                                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border transition-colors ${isAptForFocusedNeed
                                                                    ? 'bg-emerald-200 text-emerald-800 border-emerald-300'
                                                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                                                    }`}>
                                                                    {getOriginalGroupOnDate(emp, new Date(), undefined, true)}
                                                                </span>
                                                            </td>
                                                            <td className="px-4 py-3">
                                                                <div className="flex flex-col min-w-[100px]">
                                                                    <div className="flex items-center gap-1.5">
                                                                        <span className={`text-sm font-bold ${(emp as any).monthlyOvertimeHours >= (generalSettings.max_reinforcement_hours_per_month || 40) ? 'text-rose-600' : 'text-slate-700'}`}>
                                                                            {(emp as any).monthlyOvertimeHours}h
                                                                        </span>
                                                                        <span className="text-[10px] text-slate-400">/ {generalSettings.max_reinforcement_hours_per_month || 40}h</span>
                                                                    </div>
                                                                    <div className="w-full bg-slate-100 h-1.5 rounded-full mt-1 overflow-hidden border border-slate-200">
                                                                        <div
                                                                            className={`h-full rounded-full transition-all duration-500 ${(emp as any).monthlyOvertimeHours >= (generalSettings.max_reinforcement_hours_per_month || 40) ? 'bg-rose-500' : 'bg-emerald-500'}`}
                                                                            style={{ width: `${Math.max(0, Math.min(100, ((emp as any).monthlyOvertimeHours / (generalSettings.max_reinforcement_hours_per_month || 40)) * 100))}%` }}
                                                                        />
                                                                    </div>
                                                                </div>
                                                            </td>
                                                            <td className="px-4 py-3">
                                                                {(emp as any).latestActivityCreatedAt ? (
                                                                    <div className="flex items-center gap-2">
                                                                        <div className="flex flex-col leading-tight">
                                                                            <span className={`text-sm transition-colors ${isAptForFocusedNeed ? 'text-emerald-700 font-medium' : 'text-slate-600'}`}>
                                                                                {new Date((emp as any).latestActivityCreatedAt).toLocaleDateString('pt-BR')}
                                                                            </span>
                                                                            <span className="text-[10px] text-slate-400 font-medium">
                                                                                {new Date((emp as any).latestActivityCreatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                                                                            </span>
                                                                        </div>
                                                                        {(emp as any).latestActivityType === 'REFORCO' && (
                                                                            <>
                                                                                <span className="text-[10px] font-bold uppercase px-2 py-1 bg-emerald-100 text-emerald-700 rounded border border-emerald-200">
                                                                                    Reforço
                                                                                </span>
                                                                                {canManage && (
                                                                                    <button
                                                                                        onClick={(e) => { e.stopPropagation(); handleCancelReinforcement(emp.id); }}
                                                                                        className="p-1 text-emerald-600 hover:bg-emerald-50 rounded transition-colors"
                                                                                        title="Desfazer Reforço"
                                                                                    >
                                                                                        <RotateCcw size={12} />
                                                                                    </button>
                                                                                )}
                                                                            </>
                                                                        )}
                                                                        {(emp as any).latestActivityType === 'REJEICAO' && (emp as any).latestActivityValue === 'REJEICAO' && (
                                                                            <>
                                                                                <XCircle size={16} className="text-rose-600" />
                                                                                {canManage && (
                                                                                    <button
                                                                                        onClick={(e) => { e.stopPropagation(); handleCancelReject(emp.id); }}
                                                                                        className="p-1 text-rose-600 hover:bg-rose-50 rounded transition-colors"
                                                                                        title="Cancelar Rejeição"
                                                                                    >
                                                                                        <RotateCcw size={12} />
                                                                                    </button>
                                                                                )}
                                                                            </>
                                                                        )}
                                                                        {(emp as any).latestActivityType === 'REJEICAO' && (emp as any).latestActivityValue === 'MARCACAO' && (
                                                                            <>
                                                                                <CheckCircle2 size={16} className="text-emerald-600" />
                                                                                {canManage && (
                                                                                    <button
                                                                                        onClick={(e) => { e.stopPropagation(); handleCancelReject(emp.id); }}
                                                                                        className="p-1 text-emerald-600 hover:bg-emerald-50 rounded transition-colors"
                                                                                        title="Cancelar Aprovação"
                                                                                    >
                                                                                        <RotateCcw size={12} />
                                                                                    </button>
                                                                                )}
                                                                            </>
                                                                        )}
                                                                    </div>
                                                                ) : (
                                                                    <span className="text-slate-400">-</span>
                                                                )}
                                                            </td>
                                                            <td className="px-4 py-3">
                                                                <div className="flex items-center justify-center gap-2">
                                                                    {canManage && selectedNeedId && (
                                                                        <button
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                if (naoPodeDefinir) return;
                                                                                handleAssignReinforcement(emp.id);
                                                                            }}
                                                                            disabled={naoPodeDefinir}
                                                                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors shadow-sm ${naoPodeDefinir
                                                                                ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                                                                                : 'bg-emerald-600 text-white hover:bg-emerald-700'
                                                                                }`}
                                                                            title={isAbsentOnSelectedDate
                                                                                ? "Empregado ausente nesta data"
                                                                                : semConhecimentoParaVaga
                                                                                    ? "Sem conhecimento em nenhum posto que sirva para esta vaga (ou só VO num posto que ficaria sem VS)"
                                                                                    : "Definir como Reforço"}
                                                                        >
                                                                            <CheckCircle2 size={16} />
                                                                            <span className="text-[10px] font-bold uppercase">Definir</span>
                                                                        </button>
                                                                    )}
                                                                    {!selectedNeedId && canManage && (
                                                                        <div className="flex items-center gap-1.5">
                                                                            <button
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation();
                                                                                    handleReject(emp.id);
                                                                                }}
                                                                                className="flex items-center justify-center p-1.5 bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 rounded-lg transition-colors shadow-sm"
                                                                                title="Registrar Rejeição (Hoje)"
                                                                            >
                                                                                <XCircle size={16} />
                                                                            </button>
                                                                            <button
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation();
                                                                                    handleMarcacao(emp.id);
                                                                                }}
                                                                                className="flex items-center justify-center p-1.5 bg-emerald-50 text-emerald-600 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors shadow-sm"
                                                                                title="Registrar Aprovação (Hoje)"
                                                                            >
                                                                                <CheckCircle2 size={16} />
                                                                            </button>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default ReinforcementListView;
