
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Employee, ShiftGroupConfig, EmployeeRecord, ShiftCycle, ShiftConfig, GeneralSettings, SectorUser, UserRole, Ranking, RankingEntry, VacationScoreRule, DailyAllocation, StopAllocation, AbsenceType, WorkStation } from '../types';
import { carimbarAutorizacao, excecoesPorMudancaDeRegistros, TipoAutorizacao } from '../utils/laborCompliance';
import { carimbarAlocacoesDaRemocao, confirmarExcecoesDeRegistro } from '../utils/laborComplianceConfirm';
import { ChevronLeft, ChevronRight, Plus, X, ChevronsLeft, ChevronsRight, Trash2, Save, Ban, AlertTriangle, Edit2, Calendar, Menu, BarChart3 } from 'lucide-react';
import { getBrazilianHoliday, parseDateStr, toLocalISOString, getTodayLocal } from '../utils/dateUtils';
import { validateAbsenceOverlap } from '../utils/validationUtils';
import { hasPermission, Permission } from '../utils/permissions';
import { getShiftIdForGroupOnDate, isEmployeeRetiredOnDate, calculateRangeSaldoAF, getPhtVigente } from '../utils/scheduleUtils';
import { getApplicableRankingForVacation, createRankingPositionResolver, resolveCurrentRankingsByYear, getRegrasVigentes } from '../utils/rankingUtils';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';
import { RODADA_MAXIMA, periodoDoResumo, resumoDoGrupo, sugerirRodada } from '../utils/feriasPlanilha';
import { useConfirm } from './ConfirmProvider';
import { SYSTEM_IDS, getSectorSystemIds } from '../data';
import { useActiveEmployees } from '../hooks/useActiveEmployees';

interface VacationViewProps {
    employees: Employee[];
    onUpdateEmployees: (employees: Employee[], deactivationDate?: string) => void;
    shiftGroups: ShiftGroupConfig[];
    shiftCycles: ShiftCycle[];
    shifts: ShiftConfig[];
    generalSettings: GeneralSettings;
    currentUser: SectorUser | null;
    rankings: Ranking[];
    rankingEntries: RankingEntry[];
    /**
     * Regras de pontuação vigentes do setor. Só entram no cálculo da posição
     * para rankings anteriores ao congelamento das regras (`score_rules` nulo);
     * os demais usam as suas próprias. Ver `getRegrasDoRanking`.
     */
    vacationRules: VacationScoreRule[];
    initialDate?: Date;
    onOpenSidebar?: () => void;
    onNavigateToRanking?: (currentStartDate: Date) => void;
    /** Janela de alocações da escala (App), para a conferência de 7º dia/interstício. */
    allocations?: DailyAllocation[];
    stopAllocations?: StopAllocation[];
    onUpdateAllocations?: (allocations: DailyAllocation[]) => void | Promise<unknown>;
    extraHolidays?: { day: number; month: number; name: string }[];
    /** A conferência trabalhista tira da conta as alocações que os registros apagam (ausência, troca de grupo). */
    absenceTypes: AbsenceType[];
    adminStations: WorkStation[];
}

/** Data ISO (YYYY-MM-DD) no formato do usuário. Vazio devolve vazio. */
const formatarDataBR = (iso: string): string => {
    const d = parseDateStr(iso);
    return d ? d.toLocaleDateString('pt-BR') : iso;
};

/** Data ISO (YYYY-MM-DD) curta, dd/mm/aa — cabe na coluna estreita de GRUPO. */
const formatarDataCurta = (iso: string): string => {
    const [y, m, d] = iso.split('-');
    return d && m && y ? `${d}/${m}/${y.slice(2)}` : iso;
};

// Badge dos rótulos da barra de férias: chip claro sobre a cor de status, que
// muda conforme a situação da solicitação. `shrink-0` para o badge não se
// espremer — quem cede espaço em barra curta é o nome, que trunca.
const BADGE_SEGMENTO = 'shrink-0 rounded-sm border border-black/10 bg-white/70 px-1 leading-[14px] text-[9px] font-bold text-slate-700';

// O DAYS_TO_SHOW agora é dinâmico via estado visibleDays

// Interface auxiliar para cálculo interno
interface VacationSegment {
    employeeName: string;
    start: Date;
    end: Date;
    duration: number;
    originalStartStr: string;
    originalEndStr: string;
    round?: number; // Propriedade de rodada adicionada
    status: string; // Adicionado status para controle de fluxo
    recordId: string;
    employeeId: string;
    group: string;
    /**
     * Saldo AF do próprio período: cada dia em que a pessoa trabalharia soma o
     * ratio do grupo (1,5 no turno de 12h) e cada dia de folga soma -1.
     * Calculado aqui, uma vez por período, e não na hora de desenhar: o rótulo
     * é renderizado por barra e a conta percorre dia a dia.
     *
     * `null` quando a escala do período não dá para resolver (sem grupo, ou sem
     * ciclo vigente na data) — aí a barra não mostra o número.
     */
    saldoAF: number | null;
}

interface RankingDateMarker {
    type: 'CUTOFF' | 'MARKING_START' | 'MARKING_END';
    label: string;
}

const getRankingMarkerBorderClass = (markers: RankingDateMarker[]): string => {
    const hasStart = markers.some(marker => marker.type === 'MARKING_START');
    const hasCutoff = markers.some(marker => marker.type === 'CUTOFF');
    const hasEnd = markers.some(marker => marker.type === 'MARKING_END');

    const leftClass = hasStart ? 'border-l-2 border-l-blue-500' : '';
    const rightClass = hasCutoff
        ? 'border-r-2 border-r-orange-500'
        : hasEnd
            ? 'border-r-2 border-r-emerald-500'
            : '';

    return `${leftClass} ${rightClass}`.trim();
};

const getMarkerColorClass = (type: RankingDateMarker['type']): string => {
    if (type === 'CUTOFF') return 'border-orange-600';
    if (type === 'MARKING_START') return 'border-blue-600';
    return 'border-emerald-600';
};

const getMarkerPlacement = (markers: RankingDateMarker[]): Array<RankingDateMarker & { side: 'left' | 'right' }> => {
    const placed = markers.map(marker => ({
        ...marker,
        side: marker.type === 'MARKING_START' ? 'left' as const : 'right' as const,
    }));

    if (placed.length === 2 && placed[0].side === placed[1].side) {
        placed[1] = { ...placed[1], side: placed[1].side === 'left' ? 'right' : 'left' };
    }

    return placed;
};

const VacationView: React.FC<VacationViewProps> = ({ employees, onUpdateEmployees, shiftGroups, shiftCycles, shifts, generalSettings, currentUser, rankings, rankingEntries, vacationRules, initialDate, onOpenSidebar, onNavigateToRanking, allocations = [], stopAllocations = [], onUpdateAllocations, extraHolidays, absenceTypes, adminStations }) => {
    const confirm = useConfirm();

    /**
     * Apagar ou encurtar férias devolve a pessoa à escala — e isso pode gerar
     * interstício < 11h ou 7º dia (utils/laborCompliance.ts). Mesma pergunta do
     * histórico e do Perfil. Devolve `null` para desistir; senão o resultado,
     * já com as alocações carimbadas quando foi uma remoção autorizada.
     */
    const conferirMudanca = async (
        employee: Employee,
        recordsDepois: EmployeeRecord[],
        operacao: 'salvar' | 'excluir',
    ): Promise<{ tipos: TipoAutorizacao[]; datas: string[] } | null> => {
        const conferencia = await confirmarExcecoesDeRegistro({
            confirm,
            avisar: msg => { void confirm({ message: msg, confirmOnly: true, confirmLabel: 'OK' }); },
            podeAutorizar: !!currentUser && hasPermission(currentUser.role, Permission.AUTHORIZE_LABOR_EXCEPTIONS, employee.sectorId),
            excecoes: excecoesPorMudancaDeRegistros({
                antes: employee,
                depois: { ...employee, history: { ...employee.history, records: recordsDepois } },
                dailyAllocations: allocations,
                stopAllocations,
                shiftCycles,
                shifts,
                extraHolidays,
                hoje: getTodayLocal(),
                absenceTypes,
                adminStations,
            }),
            nome: employee.shortName || employee.name,
            operacao,
            semSugestaoDeAusencia: true,
        });
        if (conferencia.acao !== 'autorizado') return null;
        if (operacao === 'excluir' && currentUser) {
            const carimbadas = carimbarAlocacoesDaRemocao(allocations, employee.id, conferencia, currentUser);
            if (carimbadas && onUpdateAllocations) await onUpdateAllocations(carimbadas);
        }
        return { tipos: conferencia.tipos, datas: conferencia.datas };
    };

    /** Remoção de um registro de uma pessoa, conferida antes. `false` = desistiu. */
    const conferirRemocao = async (employeeId: string, recordId: string): Promise<boolean> => {
        const emp = employees.find(e => e.id === employeeId);
        if (!emp) return true;
        if (emp.id === getSectorSystemIds(emp.sectorId).EMPLOYEE_SYSTEM) return true; // bloqueios
        const depois = (emp.history?.records || []).filter(r => r.id !== recordId);
        return (await conferirMudanca(emp, depois, 'excluir')) !== null;
    };
    const canManageRecords = currentUser && shiftCycles.length > 0 ? hasPermission(currentUser.role, Permission.MANAGE_EMPLOYEES_RECORDS, shiftCycles[0].sectorId) : false;
    const canManageClosedRecords = currentUser && shiftCycles.length > 0 ? hasPermission(currentUser.role, Permission.MANAGE_CLOSED_RECORDS, shiftCycles[0].sectorId) : false;

    // Filtrar empregados inativos para cálculos
    const sectorId = employees[0]?.sectorId || '';
    const activeEmployees = useActiveEmployees(employees, sectorId, getTodayLocal());

    const sortedEmployees = useMemo(() => {
        return activeEmployees
            .sort((a, b) => (a.shortName || a.name).localeCompare(b.shortName || b.name));
    }, [activeEmployees]);

    // Posição no ranking recalculada, a mesma da tela de Ranking. O resolvedor
    // calcula sob demanda: aqui só os rankings que cobrem as férias à vista.
    const resolveRankingPosition = useMemo(() => {
        return createRankingPositionResolver(
            rankings,
            rankingEntries,
            employees,
            getRegrasVigentes(vacationRules, generalSettings),
        );
    }, [employees, rankings, rankingEntries, vacationRules, generalSettings.rankingDays, generalSettings.rankingDefaultScore]);

    const rankingMarkersByDate = useMemo(() => {
        const map = new Map<string, RankingDateMarker[]>();

        const pushMarker = (dateStr: string, marker: RankingDateMarker) => {
            const current = map.get(dateStr) || [];
            if (!current.some(m => m.label === marker.label)) {
                current.push(marker);
                map.set(dateStr, current);
            }
        };

        // Um ranking por ano, igual à tela de Ranking: linhas antigas do mesmo
        // ano ainda existem no banco e desenhariam um segundo corte do ano.
        resolveCurrentRankingsByYear(rankings).forEach(ranking => {
            const rankingLabel = `Ranking ${ranking.year}`;

            pushMarker(ranking.cutoff_date, {
                type: 'CUTOFF',
                label: `Corte - ${rankingLabel}`
            });

            if (ranking.marking_start_date) {
                pushMarker(ranking.marking_start_date, {
                    type: 'MARKING_START',
                    label: `Início Marcação - ${rankingLabel}`
                });
            }

            if (ranking.marking_end_date) {
                pushMarker(ranking.marking_end_date, {
                    type: 'MARKING_END',
                    label: `Final Marcação - ${rankingLabel}`
                });
            }
        });

        return map;
    }, [rankings]);

    // Inicializar data de início para HOJE às 00:00:00 para evitar problemas de fuso horário/tempo na renderização
    const [startDate, setStartDate] = useState(() => {
        const d = initialDate ? new Date(initialDate) : new Date();
        d.setHours(0, 0, 0, 0);
        return d;
    });

    const [visibleDays, setVisibleDays] = useState(30);
    const tableContainerRef = useRef<HTMLDivElement | null>(null);

    // Ajustar visibleDays baseado na largura do container
    useEffect(() => {
        const MIN_DAY_WIDTH = 45; // largura mínima desejada por dia
        const LEFT_LABEL_WIDTH = 100; // largura da coluna da esquerda (aproximada)

        const handleResize = () => {
            const container = tableContainerRef.current;
            if (!container) return;

            const availableSpace = container.clientWidth - LEFT_LABEL_WIDTH;
            const nextVisible = Math.max(1, Math.floor(availableSpace / MIN_DAY_WIDTH));

            setVisibleDays(nextVisible);
        };

        handleResize();
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    const [isModalOpen, setIsModalOpen] = useState(false);

    // --- ESTADO DE SELEÇÃO POR ARRASTE ---
    const [isDragging, setIsDragging] = useState(false);
    const [dragStart, setDragStart] = useState<{ date: Date, group: string, laneKey: string } | null>(null);
    const [dragEnd, setDragEnd] = useState<Date | null>(null);

    // --- ESTADO DO MODAL ---
    const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
    const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
    const [selectedGroup, setSelectedGroup] = useState<string>('');
    const [selectedEmployee, setSelectedEmployee] = useState<string>('');
    const [newVacStart, setNewVacStart] = useState<string>('');
    const [newVacDuration, setNewVacDuration] = useState<string>('15');
    const [newVacRound, setNewVacRound] = useState<string>('1');
    // Rodada automática: a N-ésima férias do empregado no período de marcação
    // é a rodada N (`sugerirRodada`). Vira manual quando a pessoa digita outro
    // valor, e na edição de férias já gravadas (preserva o valor salvo).
    const [rodadaManual, setRodadaManual] = useState(false);
    const [newVacStatus, setNewVacStatus] = useState<string>('SOLICITAÇÃO NÃO ENVIADA');

    // --- ESTADO DE BLOQUEIO (GERENTE/ADM) ---
    const [isBlockModalOpen, setIsBlockModalOpen] = useState(false);
    const [blockStartDate, setBlockStartDate] = useState('');
    const [blockEndDate, setBlockEndDate] = useState('');
    const [blockReason, setBlockReason] = useState('');
    const [blockConflicts, setBlockConflicts] = useState<{ employeeName: string, startDate: string, endDate: string, employeeId: string, recordId: string }[]>([]);
    const [editingBlockId, setEditingBlockId] = useState<string | null>(null);

    // --- OTIMIZAÇÃO DE PERFORMANCE ---
    // 1. Pré-calcular contagens simultâneas para acesso O(1)
    const simultaneousStats = React.useMemo(() => {
        const stats = new Map<string, number>();
        activeEmployees.filter(e => {
            const sectorId = e.sectorId;
            const sectorSystemIds = getSectorSystemIds(sectorId);
            return e.id !== sectorSystemIds.EMPLOYEE_SYSTEM &&
                e.name !== 'SYSTEM' &&
                e.shortName !== 'SYS' &&
                e.shortName !== 'SYSTEM';
        }).forEach(emp => {
            (emp.history?.records || []).forEach(r => {
                if (r.type === 'AUSENCIA' && r.value === 'FÉRIAS') {
                    const start = parseDateStr(r.startDate);
                    if (start) {
                        const s = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
                        let e = s;
                        if (r.endDate) {
                            const end = parseDateStr(r.endDate);
                            if (end) e = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();
                        }

                        // Iterar dia a dia (limitar ao range de visualização seria melhor, mas global funciona para N razoável)
                        for (let time = s; time <= e; time += 86400000) {
                            const dStr = new Date(time).toDateString();
                            stats.set(dStr, (stats.get(dStr) || 0) + 1);
                        }
                    }
                }
            });
        });
        return stats;
    }, [employees]); // Recalcular apenas se empregados mudarem

    // 2. Pré-processar todos os segmentos de férias
    const allSegments = React.useMemo(() => {
        let segments: VacationSegment[] = [];
        activeEmployees.filter(e => {
            const sectorId = e.sectorId;
            const sectorSystemIds = getSectorSystemIds(sectorId);
            return e.id !== sectorSystemIds.EMPLOYEE_SYSTEM &&
                e.name !== 'SYSTEM' &&
                e.shortName !== 'SYS' &&
                e.shortName !== 'SYSTEM';
        }).forEach(emp => {
            const vacationRecords = (emp.history?.records || []).filter(r => {
                if (r.type === 'AUSENCIA' && r.value === 'FÉRIAS') return true;
                return false;
            });

            vacationRecords.forEach(vac => {
                const vStart = parseDateStr(vac.startDate);
                if (!vStart) return;

                let vEnd: Date;
                let duration = 0;
                if (vac.endDate) {
                    const parsedEnd = parseDateStr(vac.endDate);
                    if (parsedEnd) {
                        vEnd = parsedEnd;
                        const diffTime = Math.abs(vEnd.getTime() - vStart.getTime());
                        duration = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
                    } else {
                        vEnd = new Date(vStart);
                        vEnd.setDate(vStart.getDate() + 14);
                        duration = 15;
                    }
                } else {
                    vEnd = new Date(vStart);
                    vEnd.setDate(vStart.getDate() + 14);
                    duration = 15;
                }

                let g = '';
                if (vac.details) { try { g = JSON.parse(vac.details).group; } catch (e) { } }
                if (!g) {
                    const pht = (emp.history?.records || []).filter(pr => pr.type === 'PHT' && pr.startDate <= vac.startDate).sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
                    if (pht) g = pht.value;
                }

                let round = 1;
                if (vac.details) { try { round = JSON.parse(vac.details).round || 1; } catch (e) { } }

                let status = 'SOLICITAÇÃO NÃO ENVIADA';
                if (vac.details) { try { status = JSON.parse(vac.details).status || status; } catch (e) { } }

                // Grupo do período (o mesmo que posiciona a barra na grade).
                // Troca de grupo no meio das férias é rara o bastante para não
                // valer resolver dia a dia aqui.
                const saldoAF = calculateRangeSaldoAF(
                    vac.startDate,
                    vac.endDate || toLocalISOString(vEnd),
                    g,
                    shiftCycles,
                );

                segments.push({
                    employeeName: emp.shortName,
                    start: vStart,
                    end: vEnd,
                    duration: duration,
                    originalStartStr: vac.startDate,
                    originalEndStr: vac.endDate || '',
                    round: round,
                    status: status,
                    recordId: vac.id,
                    employeeId: emp.id,
                    group: g,
                    saldoAF
                });
            });
        });
        segments.sort((a, b) => a.start.getTime() - b.start.getTime());
        return segments;
    }, [employees]);

    // --- HELPERS DE BLOQUEIO ---
    const getSystemEmployee = () => {
        if (employees.length === 0) return undefined;
        const sectorId = employees[0].sectorId;
        const sectorSystemIds = getSectorSystemIds(sectorId);
        return employees.find(e => e.id === sectorSystemIds.EMPLOYEE_SYSTEM);
    };

    const handleEditBlock = (record: EmployeeRecord) => {
        setEditingBlockId(record.id);
        setBlockStartDate(record.startDate);
        setBlockEndDate(record.endDate || record.startDate);
        try {
            const details = JSON.parse(record.details || '{}');
            setBlockReason(details.reason || '');
        } catch (e) {
            setBlockReason('');
        }
        setBlockConflicts([]);
    };

    const handleDeleteBlock = async (recordId: string) => {
        const authorized = await confirm({
            message: "Tem certeza que deseja excluir este bloqueio?",
            confirmLabel: "Excluir",
            cancelLabel: "Cancelar"
        });

        if (!authorized) return;

        const updatedEmployees = employees.map(emp => {
            if (employees.length > 0) {
                const sectorId = employees[0].sectorId;
                const sectorSystemIds = getSectorSystemIds(sectorId);
                if (emp.id === sectorSystemIds.EMPLOYEE_SYSTEM) {
                    return {
                        ...emp,
                        history: {
                            ...emp.history,
                            records: (emp.history?.records || []).filter(r => r.id !== recordId)
                        }
                    };
                }
            }
            return emp;
        });

        onUpdateEmployees(updatedEmployees);

        // Se estava editando este mesmo bloqueio, limpar form
        if (editingBlockId === recordId) {
            setEditingBlockId(null);
            setBlockStartDate('');
            setBlockEndDate('');
            setBlockReason('');
        }
    };

    // Helper to render block list
    const renderBlockList = (title: string, records: EmployeeRecord[], emptyMsg: string) => (
        <div className="flex flex-col gap-2">
            <h3 className="font-bold text-slate-700 border-b border-slate-200 pb-1">{title}</h3>
            <div className="flex flex-col gap-2 max-h-48 overflow-y-auto pr-1">
                {records.length === 0 ? (
                    <div className="text-slate-400 text-sm italic">{emptyMsg}</div>
                ) : (
                    records.map(r => {
                        const start = parseDateStr(r.startDate)?.toLocaleDateString('pt-BR');
                        const end = parseDateStr(r.endDate || r.startDate)?.toLocaleDateString('pt-BR');
                        let reason = 'Sem motivo';
                        try { reason = JSON.parse(r.details || '{}').reason || reason; } catch (e) { }

                        const today = getTodayLocal();
                        const isClosed = !!r.endDate && r.endDate < today;

                        return (
                            <div key={r.id} className={`p-2 rounded border text-sm flex justify-between items-start gap-2 ${editingBlockId === r.id ? 'bg-blue-50 border-blue-300 ring-1 ring-blue-300' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'}`}>
                                <div>
                                    <div className="font-bold text-slate-800">{start} até {end}</div>
                                    <div className="text-slate-600 text-xs">{reason}</div>
                                </div>
                                <div className="flex gap-1 shrink-0">
                                    {(!isClosed || canManageClosedRecords) && (
                                        <>
                                            <button
                                                onClick={() => handleEditBlock(r)}
                                                className="p-1 text-blue-600 hover:bg-blue-100 rounded"
                                                title="Editar"
                                                disabled={editingBlockId === r.id}
                                            >
                                                <Edit2 size={14} />
                                            </button>
                                            <button
                                                onClick={() => handleDeleteBlock(r.id)}
                                                className="p-1 text-red-600 hover:bg-red-100 rounded"
                                                title="Excluir"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        </>
                                    )}
                                </div>
                            </div>
                        );
                    })
                )}
            </div>
        </div>
    );

    const handleDeleteConflictFromBlockModal = async (employeeId: string, recordId: string) => {
        if (!(await conferirRemocao(employeeId, recordId))) return;
        const updatedEmployees = employees.map(emp => {
            if (emp.id === employeeId) {
                return {
                    ...emp,
                    history: {
                        ...emp.history,
                        records: (emp.history?.records || []).filter(r => r.id !== recordId)
                    }
                };
            }
            return emp;
        });

        onUpdateEmployees(updatedEmployees);

        // Update local conflict list
        setBlockConflicts(prev => prev.filter(c => c.recordId !== recordId));
    };

    const [conflictData, setConflictData] = useState<{
        conflicts: EmployeeRecord[];
        employeeId: string;
        pendingVacation: { startStr: string, endStr: string, details: string };
    } | null>(null);

    // Adicionar ADM aos grupos
    const admGroup: ShiftGroupConfig = {
        id: 'ADM', name: 'ADMINISTRATIVO', code: 'ADM', color: 'bg-gray-400'
    };
    const displayGroups = [...shiftGroups, admGroup];

    // --- FUNÇÕES AUXILIARES ---
    const getDates = (start: Date, days: number) => {
        const dates = [];
        for (let i = 0; i < days; i++) {
            const d = new Date(start);
            d.setDate(start.getDate() + i);
            dates.push(d);
        }
        return dates;
    };

    useEffect(() => {
        if (editingRecordId) return; // Não limpar ao editar
        const startDateObj = parseDateStr(newVacStart) || new Date();
        if (!selectedEmployee) return; // nada para limpar
        if (!selectedGroup || selectedGroup === 'ADM') return; // ADM deve mostrar todos

        const employeeStillValid = sortedEmployees.some(emp => emp.id === selectedEmployee && getPHTGroupAtDate(emp, startDateObj) === selectedGroup);
        if (!employeeStillValid) {
            setSelectedEmployee('');
        }
    }, [selectedGroup, newVacStart, editingRecordId, selectedEmployee]);

    // --- NAVEGAÇÃO ---
    const handlePrevDay = () => {
        const d = new Date(startDate);
        d.setDate(d.getDate() - 1);
        setStartDate(d);
    };

    const handleNextDay = () => {
        const d = new Date(startDate);
        d.setDate(d.getDate() + 1);
        setStartDate(d);
    };

    const handlePrevFiveDays = () => {
        const d = new Date(startDate);
        d.setDate(d.getDate() - 5);
        setStartDate(d);
    };

    const handleNextFiveDays = () => {
        const d = new Date(startDate);
        d.setDate(d.getDate() + 5);
        setStartDate(d);
    };

    // --- HANDLERS DE ARRASTE ---
    const handleDragStart = (date: Date, groupCode: string, laneKey: string) => {
        if (!canManageRecords) return; // SOMENTE LEITURA
        setIsDragging(true);
        setDragStart({ date, group: groupCode, laneKey });
        setDragEnd(date);
    };

    const handleDragEnter = (date: Date) => {
        if (isDragging && dragStart) {
            setDragEnd(date);
        }
    };

    const handleDragEnd = () => {
        if (isDragging && dragStart && dragEnd) {
            // Determinar início e fim da seleção
            const s = dragStart.date.getTime();
            const e = dragEnd.getTime();

            const startTime = Math.min(s, e);
            const endTime = Math.max(s, e);

            // Diferença em dias
            const diffTime = Math.abs(endTime - startTime);
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

            const startObj = new Date(startTime);
            const y = startObj.getFullYear();
            const m = String(startObj.getMonth() + 1).padStart(2, '0');
            const d = String(startObj.getDate()).padStart(2, '0');

            // Preencher Modal
            setEditingRecordId(null);
            setSelectedGroup(dragStart.group);
            setNewVacStart(`${y}-${m}-${d}`);
            // Duração: diffDays + 1 (inclusivo)
            setNewVacDuration((diffDays + 1).toString());
            setNewVacStatus('SOLICITAÇÃO NÃO ENVIADA');

            // Resetar outros
            setNewVacRound('1');
            setRodadaManual(false);
            setSelectedEmployee('');

            setIsModalOpen(true);
        }

        // Resetar Estado de Arraste
        setIsDragging(false);
        setDragStart(null);
        setDragEnd(null);
    };

    // --- LÓGICA DE CÁLCULO DE RAIAS (LANES) ---
    const calculateLanes = (groupCode: string, viewStart: Date, viewEnd: Date) => {
        // OTIMIZAÇÃO: Usar segmentos pré-calculados
        // Primeiro, filtrar segmentos que pertencem ao grupo e estão visíveis
        const groupSegments = allSegments.filter(seg =>
            seg.group === groupCode &&
            seg.end > viewStart &&
            seg.start < viewEnd
        );

        const lanes: VacationSegment[][] = [[], [], []];

        groupSegments.forEach(seg => {
            let placed = false;
            for (let i = 0; i < lanes.length; i++) {
                const lane = lanes[i];
                const lastSeg = lane.length > 0 ? lane[lane.length - 1] : null;
                if (!lastSeg || lastSeg.end <= seg.start) {
                    lane.push(seg);
                    placed = true;
                    break;
                }
            }
            if (!placed) lanes.push([seg]);
        });

        return lanes;
    };

    // --- CÁLCULO DE TURNO ---
    const getGroupShiftStatus = (date: Date, groupCode: string) => {
        if (groupCode === 'ADM') {
            const d = date.getDay();
            if (d === 0 || d === 6) return 'F';
            return '07';
        }

        const dateStr = toLocalISOString(date);
        const cycle = getShiftCycleAt(shiftCycles, dateStr);

        if (!cycle) return 'S/E';

        // Determinar qual turno (shiftId) o grupo está trabalhando nesta data
        const shiftId = getShiftIdForGroupOnDate(date, groupCode, cycle);
        if (!shiftId) return 'F';

        // Buscar detalhes do turno na configuração do PRÓPRIO CICLO (versionamento)
        // Fallback para o array global se não encontrar no ciclo
        const shift = cycle.shiftsConfig.find(s => s.id === shiftId) || shifts.find(s => s.id === shiftId);

        return shift ? shift.startTime.substring(0, 2) : 'F';
    };

    // --- LÓGICA DE CONTAGEM SIMULTÂNEA ---
    const getSimultaneousCount = (date: Date) => {
        // OTIMIZAÇÃO: Usar mapa pré-calculado
        const dStr = date.toDateString();
        return simultaneousStats.get(dStr) || 0;
    };

    const calculateAverageSimultaneous = (start: Date, end: Date) => {
        let total = 0;
        let days = 0;
        const curr = new Date(start);
        curr.setHours(0, 0, 0, 0);
        const endTime = end.getTime();

        while (curr.getTime() < endTime) {
            total += getSimultaneousCount(curr);
            days++;
            curr.setDate(curr.getDate() + 1);
        }
        return days > 0 ? (total / days).toFixed(1) : '0.0';
    };

    // Rodada automática enquanto não for alterada à mão.
    useEffect(() => {
        if (!isModalOpen || rodadaManual || !selectedEmployee || !newVacStart) return;
        const emp = employees.find(e => e.id === selectedEmployee);
        if (!emp) return;
        const sugerida = sugerirRodada({
            records: emp.history?.records,
            inicio: newVacStart,
            rankings,
            ignorarRecordId: editingRecordId,
        });
        setNewVacRound(sugerida.toString());
    }, [isModalOpen, rodadaManual, selectedEmployee, newVacStart, editingRecordId, employees, rankings]);

    const handleOpenModal = () => {
        setEditingRecordId(null);
        setSelectedGroup(displayGroups.length > 0 ? displayGroups[0].code : '');

        const today = new Date();
        const y = today.getFullYear();
        const m = String(today.getMonth() + 1).padStart(2, '0');
        const d = String(today.getDate()).padStart(2, '0');
        setNewVacStart(`${y}-${m}-${d}`);

        setNewVacRound('1');
        setRodadaManual(false);
        setNewVacDuration('15');
        setNewVacStatus('SOLICITAÇÃO NÃO ENVIADA');
        setSelectedEmployee('');
        setIsModalOpen(true);
    };

    // Auxiliar para determinar o grupo PHT atual do empregado em uma data específica
    const getPHTGroupAtDate = (emp: Employee, date: Date) => {
        const dateStr = toLocalISOString(date);
        const pht = getPhtVigente(emp.history?.records, dateStr);
        return pht?.value || null;
    };

    const handleSegmentClick = (seg: VacationSegment) => {
        if (!canManageRecords) return; // SOMENTE LEITURA
        setEditingRecordId(seg.recordId);
        setSelectedEmployee(seg.employeeId);
        setSelectedGroup(seg.group);

        const y = seg.start.getFullYear();
        const m = String(seg.start.getMonth() + 1).padStart(2, '0');
        const d = String(seg.start.getDate()).padStart(2, '0');
        setNewVacStart(`${y}-${m}-${d}`);

        setNewVacDuration(seg.duration.toString());
        setNewVacRound(seg.round ? seg.round.toString() : '1');
        setRodadaManual(true);
        setNewVacStatus(seg.status || 'SOLICITAÇÃO NÃO ENVIADA');

        setIsModalOpen(true);
    };

    const handleDeleteVacation = (e: React.MouseEvent) => {
        // Parar toda a propagação para evitar listeners de fundo
        e.preventDefault();
        e.stopPropagation();

        if (!editingRecordId || !selectedEmployee) {
            console.error("Não é possível excluir: ID ou Empregado ausente");
            return;
        }

        // Abrir nosso diálogo de confirmação UI mais agradável em vez de window.confirm
        setIsDeleteConfirmOpen(true);
        return;
    };

    const confirmDeleteVacation = async () => {
        if (!editingRecordId || !selectedEmployee) {
            console.error("Não é possível excluir: ID ou Empregado ausente");
            setIsDeleteConfirmOpen(false);
            return;
        }

        if (!(await conferirRemocao(selectedEmployee, editingRecordId))) {
            setIsDeleteConfirmOpen(false);
            return;
        }

        let recordFound = false;

        const updatedEmployees = employees.map(emp => {
            if (emp.id === selectedEmployee) {
                const exists = (emp.history?.records || []).some(r => r.id === editingRecordId);
                if (exists) recordFound = true;

                return {
                    ...emp,
                    history: {
                        ...emp.history,
                        records: (emp.history?.records || []).filter(r => r.id !== editingRecordId)
                    }
                };
            }
            return emp;
        });

        if (recordFound) {
            onUpdateEmployees(updatedEmployees);
            setIsModalOpen(false);
            setEditingRecordId(null);
            setSelectedEmployee('');
        } else {
            await confirm({ message: "Erro: Registro não encontrado no histórico do empregado.", confirmOnly: true, confirmLabel: 'OK' });
        }

        setIsDeleteConfirmOpen(false);
    };

    const cancelDeleteVacation = () => {
        setIsDeleteConfirmOpen(false);
    };

    const handleDeleteConflict = async (conflictId: string) => {
        if (!conflictData) return;
        if (!(await conferirRemocao(conflictData.employeeId, conflictId))) return;

        const updatedEmployees = employees.map(emp => {
            if (emp.id === conflictData.employeeId) {
                return {
                    ...emp,
                    history: {
                        ...emp.history,
                        records: (emp.history?.records || []).filter(r => r.id !== conflictId)
                    }
                };
            }
            return emp;
        });

        onUpdateEmployees(updatedEmployees);

        // Update local conflict list
        const updatedConflicts = conflictData.conflicts.filter(c => c.id !== conflictId);
        if (updatedConflicts.length === 0) {
            setConflictData(null);
        } else {
            setConflictData({
                ...conflictData,
                conflicts: updatedConflicts
            });
        }
    };

    const handleSaveVacation = async () => {
        if (!selectedGroup) { await confirm({ message: "Selecione um Grupo.", confirmOnly: true, confirmLabel: 'OK' }); return; }
        if (!selectedEmployee) { await confirm({ message: "Selecione um Empregado.", confirmOnly: true, confirmLabel: 'OK' }); return; }
        if (!newVacStart) { await confirm({ message: "Selecione a Data de Início.", confirmOnly: true, confirmLabel: 'OK' }); return; }
        if (!newVacDuration) { await confirm({ message: "Selecione a Duração.", confirmOnly: true, confirmLabel: 'OK' }); return; }
        if (!newVacRound) { await confirm({ message: "Informe a Rodada.", confirmOnly: true, confirmLabel: 'OK' }); return; }

        const [y, m, d] = newVacStart.split('-').map(Number);
        const start = new Date(y, m - 1, d);
        start.setHours(0, 0, 0, 0);

        const end = new Date(start);
        end.setDate(start.getDate() + parseInt(newVacDuration) - 1); // Inclusivo

        const startStr = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const endStr = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`;

        let details = JSON.stringify({
            group: selectedGroup,
            round: parseInt(newVacRound),
            status: newVacStatus,
            registry: editingRecordId ? `Editado (${new Date().toLocaleDateString()})` : `Manual (${new Date().toLocaleDateString()})`
        });

        // --- VALIDAÇÃO: BLOQUEIOS GERAIS ---
        if (employees.length > 0) {
            const sectorId = employees[0].sectorId;
            const sectorSystemIds = getSectorSystemIds(sectorId);
            const systemEmp = employees.find(e => e.id === sectorSystemIds.EMPLOYEE_SYSTEM);
            if (systemEmp) {
                const blockConflict = systemEmp.history.records.find(r =>
                    r.type === 'AUSENCIA' && r.value === 'BLOQUEIO' &&
                    (startStr <= (r.endDate || r.startDate) && endStr >= r.startDate)
                );

                if (blockConflict) {
                    const reason = JSON.parse(blockConflict.details || '{}').reason || 'Sem motivo';
                    const blockMsg = `Este período está bloqueado pela gerência.\n\nMotivo: ${reason}`;

                    if (currentUser?.role === UserRole.GERENTE || currentUser?.role === UserRole.ADMIN) {
                        const authorized = await confirm({
                            message: `${blockMsg}\n\nDeseja autorizar esta marcação mesmo assim?`,
                            confirmLabel: "Autorizar",
                            cancelLabel: "Cancelar"
                        });
                        if (!authorized) return;
                    } else {
                        await confirm({
                            message: blockMsg,
                            confirmOnly: true,
                            confirmLabel: "OK"
                        });
                        return;
                    }
                }
            }
        }

        // --- VALIDAÇÃO: SEM AUSÊNCIA SIMULTÂNEA ---
        const employee = employees.find(e => e.id === selectedEmployee);
        if (employee) {
            const validation = validateAbsenceOverlap(
                employee.history.records,
                startStr,
                endStr,
                editingRecordId,
                shiftGroups,
                [],
                []
            );

            if (!validation.isValid && validation.conflicts) {
                setConflictData({
                    conflicts: validation.conflicts,
                    employeeId: selectedEmployee,
                    pendingVacation: {
                        startStr,
                        endStr,
                        details
                    }
                });
                return;
            } else if (!validation.isValid) {
                await confirm({ message: validation.message || 'Erro de validação.', confirmOnly: true, confirmLabel: 'OK' });
                return;
            }
        }

        if (editingRecordId) {
            // Encurtar ou mover as férias devolve dias de trabalho: confere antes.
            // (Criar férias só tira trabalho — não é conferido.)
            const dono = employees.find(e => e.id === selectedEmployee);
            if (dono) {
                const depois = (dono.history?.records || []).map(r => r.id === editingRecordId
                    ? { ...r, startDate: startStr, endDate: endStr, details } : r);
                const autorizado = await conferirMudanca(dono, depois, 'salvar');
                if (!autorizado) return;
                if (autorizado.tipos.length > 0 && currentUser) {
                    details = JSON.stringify(carimbarAutorizacao(JSON.parse(details), autorizado.tipos, currentUser, new Date(), autorizado.datas));
                }
            }

            // MODO DE EDIÇÃO
            const updatedEmployees = employees.map(emp => {
                if (emp.id === selectedEmployee) {
                    return {
                        ...emp,
                        history: {
                            ...emp.history,
                            records: (emp.history?.records || []).map(r => {
                                if (r.id === editingRecordId) {
                                    return {
                                        ...r,
                                        startDate: startStr,
                                        endDate: endStr,
                                        details: details
                                    };
                                }
                                return r;
                            })
                        }
                    };
                }
                return emp;
            });
            onUpdateEmployees(updatedEmployees);
        } else {
            // MODO DE CRIAÇÃO
            const newRecord: EmployeeRecord = {
                id: crypto.randomUUID(),
                sectorId: shiftCycles[0].sectorId,
                type: 'AUSENCIA',
                startDate: startStr,
                endDate: endStr,
                value: 'FÉRIAS',
                details: details
            };

            const updatedEmployees = employees.map(emp => {
                if (emp.id === selectedEmployee) {
                    return {
                        ...emp,
                        history: {
                            ...emp.history,
                            records: [...(emp.history?.records || []), newRecord]
                        }
                    };
                }
                return emp;
            });
            onUpdateEmployees(updatedEmployees);
        }

        setIsModalOpen(false);
        setSelectedEmployee('');
        setNewVacStart('');
        setNewVacDuration('15');
        setNewVacRound('1');
        setNewVacStatus('SOLICITAÇÃO NÃO ENVIADA');
        setEditingRecordId(null);
    };

    const datesToShow = getDates(startDate, visibleDays);

    // --- FILTRAGEM DINÂMICA DE GRUPOS POR PERÍODO ---
    // Filtra os grupos para exibir apenas os que têm ciclos de turno vigentes no range visualizado (datesToShow)
    const visibleGroups = React.useMemo(() => {
        if (!datesToShow || datesToShow.length === 0) return displayGroups;

        const rangeStartStr = toLocalISOString(datesToShow[0]).split('T')[0];
        const rangeEndStr = toLocalISOString(datesToShow[datesToShow.length - 1]).split('T')[0];

        // 1. Encontrar todos os ciclos que têm intersecção com o range visualizado
        const activeCyclesInRange = shiftCycles.filter(cycle => {
            const start = cycle.effectiveFrom;
            const end = cycle.effectiveUntil || '9999-12-31';
            return start <= rangeEndStr && end >= rangeStartStr;
        });

        // 2. Coletar códigos de grupos presentes nesses ciclos
        const allowedGroupCodes = new Set<string>();
        allowedGroupCodes.add('ADM'); // ADM sempre visível se houver empregados ou for o padrão

        activeCyclesInRange.forEach(cycle => {
            cycle.groups.forEach(g => allowedGroupCodes.add(g.code));
        });

        // 3. Filtrar displayGroups com base nos códigos permitidos
        return displayGroups.filter(g => allowedGroupCodes.has(g.code));
    }, [displayGroups, shiftCycles, datesToShow]);

    const viewStart = datesToShow[0];
    const viewEnd = new Date(datesToShow[datesToShow.length - 1]);
    viewEnd.setDate(viewEnd.getDate() + 1);

    // --- RESUMO DO PERÍODO DE MARCAÇÃO POR GRUPO (coluna GRUPO) ---
    // Período = janela de marcação do ranking que cobre o primeiro dia à vista
    // (sem ranking, o ano civil). Conta os dias de trabalho do grupo no período
    // e, desses, quantos com 0, 1, 2... pessoas do grupo em férias. Chaveado
    // pelos códigos (e não por `displayGroups`, que é recriado a cada render)
    // para não refazer ~365 dias × grupos a cada arraste.
    const periodoResumo = useMemo(
        () => periodoDoResumo(toLocalISOString(viewStart), rankings),
        [viewStart.getTime(), rankings], // eslint-disable-line react-hooks/exhaustive-deps
    );
    const codigosGrupos = displayGroups.map(g => g.code).join('|');
    const resumoPorGrupo = useMemo(() => {
        const mapa = new Map<string, ReturnType<typeof resumoDoGrupo>>();
        codigosGrupos.split('|').filter(Boolean).forEach(code => {
            mapa.set(code, resumoDoGrupo({
                inicio: periodoResumo.inicio,
                fim: periodoResumo.fim,
                trabalhaNoDia: (data) => {
                    const status = getGroupShiftStatus(data, code);
                    return status !== 'F' && status !== '-' && status !== 'S/E';
                },
                periodos: allSegments
                    .filter(seg => seg.group === code)
                    .map(seg => ({ inicio: toLocalISOString(seg.start), fim: toLocalISOString(seg.end) })),
            }));
        });
        return mapa;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [periodoResumo, codigosGrupos, allSegments, shiftCycles, shifts]);

    const monthsToShow = useMemo(() => {
        if (!datesToShow || datesToShow.length === 0) return [];

        const groups: { label: string, count: number }[] = [];
        let currentGroup = {
            label: datesToShow[0].toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).toUpperCase(),
            count: 0
        };

        datesToShow.forEach(date => {
            const label = date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).toUpperCase();
            if (label === currentGroup.label) {
                currentGroup.count++;
            } else {
                groups.push(currentGroup);
                currentGroup = { label, count: 1 };
            }
        });
        groups.push(currentGroup);
        return groups;
    }, [datesToShow]);

    // sortedEmployees moved to top

    // --- SWIPE HANDLERS (Virtual Scroll - Proportional) ---
    const touchStartRef = React.useRef<number | null>(null);
    const touchStartDateRef = React.useRef<Date | null>(null);

    const handleTouchStart = (e: React.TouchEvent) => {
        touchStartRef.current = e.touches[0].clientX;
        touchStartDateRef.current = new Date(startDate); // Capture snapshot of start date
    };

    const handleTouchMove = (e: React.TouchEvent) => {
        if (touchStartRef.current === null || !touchStartDateRef.current) return;

        const currentX = e.touches[0].clientX;
        const deltaX = currentX - touchStartRef.current;

        // SENSITIVITY: 1 day per 15px.
        // Negative sign because dragging LEFT (negative delta) should show FUTURE (add days)
        // dragging RIGHT (positive delta) should show PAST (subtract days)
        const daysToShift = -Math.round(deltaX / 15);

        if (daysToShift !== 0) {
            const newDate = new Date(touchStartDateRef.current);
            newDate.setDate(newDate.getDate() + daysToShift);
            setStartDate(newDate);
        }
    };

    const handleTouchEnd = () => {
        touchStartRef.current = null;
        touchStartDateRef.current = null;
    };

    return (
        <div
            className="flex flex-col h-full bg-slate-200 p-2 overflow-hidden animate-fade-in"
            ref={tableContainerRef}
            onMouseUp={handleDragEnd} // Capturar fim do arraste em qualquer lugar no contêiner
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
        >
            {/* Header Section */}
            <div className="flex items-center justify-between bg-white px-4 py-2 border-b border-slate-300 shadow-sm mb-2 shrink-0">
                <div className="flex items-center gap-4">
                    <button
                        onClick={onOpenSidebar}
                        className="p-1.5 -ml-2 mr-1 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors md:hidden"
                        title="Abrir Menu"
                    >
                        <Menu size={24} />
                    </button>
                    <h1 className="font-bold text-slate-800 text-lg uppercase tracking-tight hidden md:block">
                        PLANEJAMENTO DE FÉRIAS
                    </h1>
                </div>

                <div className="flex items-center gap-2">
                    <div className="flex items-center bg-slate-100 rounded-lg p-1 border border-slate-200">
                        <button onClick={handlePrevFiveDays} className="p-1 hover:bg-white hover:shadow-sm rounded transition-all text-slate-500 hover:text-blue-600" title="Retroceder 5 dias"><ChevronsLeft size={16} /></button>
                        <button onClick={handlePrevDay} className="p-1 hover:bg-white hover:shadow-sm rounded transition-all text-slate-500 hover:text-blue-600" title="Retroceder 1 dia"><ChevronLeft size={16} /></button>
                        <input
                            type="date"
                            value={toLocalISOString(startDate)}
                            onChange={(e) => e.target.value && setStartDate(new Date(e.target.value + 'T00:00:00'))}
                            className="bg-transparent border-none text-xs font-bold text-slate-700 w-28 text-center focus:ring-0 cursor-pointer outline-none"
                        />
                        <button onClick={handleNextDay} className="p-1 hover:bg-white hover:shadow-sm rounded transition-all text-slate-500 hover:text-blue-600" title="Avançar 1 dia"><ChevronRight size={16} /></button>
                        <button onClick={handleNextFiveDays} className="p-1 hover:bg-white hover:shadow-sm rounded transition-all text-slate-500 hover:text-blue-600" title="Avançar 5 dias"><ChevronsRight size={16} /></button>
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => setStartDate(new Date())}
                            className="px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-blue-600 rounded-lg transition-colors font-bold text-[10px]"
                            title="Ir para Hoje"
                        >
                            HOJE
                        </button>
                    </div>

                    {canManageRecords && (
                        <div className="flex items-center gap-2 ml-2 border-l pl-2 border-slate-200">
                            {(currentUser?.role === UserRole.GERENTE || currentUser?.role === UserRole.ADMIN) && (
                                <button onClick={() => {
                                    setBlockStartDate(toLocalISOString(viewStart).split('T')[0]);
                                    setBlockEndDate(toLocalISOString(datesToShow[datesToShow.length - 1]).split('T')[0]);
                                    setBlockReason('');
                                    setBlockConflicts([]);
                                    setIsBlockModalOpen(true);
                                }} className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors" title="Bloquear Período">
                                    <Ban size={20} />
                                </button>
                            )}
                            <button onClick={handleOpenModal} className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" title="Nova Férias">
                                <Plus size={20} />
                            </button>
                        </div>
                    )}

                    {onNavigateToRanking && (
                        <>
                            <div className="h-6 w-px bg-slate-200 mx-1 hidden md:block" />
                            <button
                                onClick={() => onNavigateToRanking(new Date(startDate))}
                                className="px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-blue-600 rounded-lg transition-colors font-bold text-[10px] flex items-center gap-1"
                                title="Ver Ranking de Prioridade"
                            >
                                <BarChart3 size={14} />
                                RANKING
                            </button>
                        </>
                    )}
                </div>
            </div>

            {/* Grid */}
            <div className="flex-1 overflow-y-auto overflow-x-hidden bg-white border border-slate-400 shadow-sm select-none custom-scrollbar">
                <table className="w-full border-collapse table-fixed text-xs relative">
                    <thead className="sticky top-0 z-30 bg-white shadow-sm">
                        <tr>
                            <th className="bg-slate-200 border-r border-b border-slate-400 w-24 p-1 z-40 sticky left-0"></th>
                            {monthsToShow.map((m, i) => (
                                <th
                                    key={i}
                                    colSpan={m.count}
                                    className={`bg-blue-200 border-b border-slate-400 text-blue-900 font-bold text-center py-1 text-sm ${i < monthsToShow.length - 1 ? 'border-r border-slate-400' : ''}`}
                                >
                                    {m.label}
                                </th>
                            ))}
                        </tr>
                        <tr>
                            <th className="bg-slate-200 border-r border-b border-slate-400 p-1 z-40 sticky left-0 text-center font-bold text-slate-700 uppercase text-[10px]">
                                GRUPO
                            </th>
                            {datesToShow.map((date, i) => {
                                const holiday = getBrazilianHoliday(date);
                                const isToday = new Date().toDateString() === date.toDateString();
                                const isWeekend = date.getDay() === 0 || date.getDay() === 6;
                                const dateStr = toLocalISOString(date).split('T')[0];
                                const dateMarkers = rankingMarkersByDate.get(dateStr) || [];
                                const isRankingMarkerDate = dateMarkers.length > 0;
                                const markerLabels = dateMarkers.map(marker => marker.label).join(' | ');

                                let bgClass = 'bg-yellow-100';
                                let textClass = 'text-slate-800';
                                let borderClass = 'border-r border-b border-slate-400';

                                if (isToday) {
                                    bgClass = 'bg-blue-600 shadow-sm';
                                    textClass = 'text-white';
                                } else if (isWeekend || holiday) {
                                    textClass = 'text-red-600';
                                }

                                if (isRankingMarkerDate) {
                                    borderClass = `${borderClass} ${getRankingMarkerBorderClass(dateMarkers)}`;
                                    bgClass = isToday ? bgClass : 'bg-orange-50';
                                }

                                return (
                                    <th key={i} title={isRankingMarkerDate ? markerLabels : undefined} className={`${borderClass} min-w-[32px] text-center ${bgClass} ${textClass} font-bold relative`}>
                                        {isRankingMarkerDate && (
                                            <div className="absolute -top-3 inset-x-0 z-20 pointer-events-none">
                                                {getMarkerPlacement(dateMarkers).map((marker, markerIndex) => {
                                                    const sideClass = marker.side === 'left' ? 'left-0' : 'right-0';
                                                    const colorClass = getMarkerColorClass(marker.type);

                                                    return (
                                                        <div
                                                            key={`${marker.type}-${markerIndex}`}
                                                            title={marker.label}
                                                            className={`absolute ${sideClass} pointer-events-auto`}
                                                        >
                                                            <span className={`relative inline-block w-3 h-3 rounded-full bg-white border-2 shadow-sm ${colorClass}`}>
                                                                <span className={`absolute top-full left-1/2 -translate-x-1/2 -mt-[1px] w-1.5 h-1.5 rotate-45 bg-white border-r border-b ${colorClass}`} />
                                                            </span>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                        <div className={`flex items-center justify-center w-6 h-6 mx-auto ${holiday && !isToday ? 'rounded-full border border-red-600 cursor-help' : ''}`} title={holiday || undefined}>
                                            {String(date.getDate()).padStart(2, '0')}
                                        </div>
                                    </th>
                                );
                            })}
                        </tr>
                        <tr>
                            <th className="bg-slate-200 border-r border-b border-slate-400 z-40 sticky left-0 text-center italic font-normal text-slate-500 text-[10px] p-1">
                                DIA
                            </th>
                            {datesToShow.map((date, i) => {
                                const dayChar = date.toLocaleDateString('pt-BR', { weekday: 'narrow' }).toUpperCase();
                                const isWeekend = date.getDay() === 0 || date.getDay() === 6;
                                const holiday = getBrazilianHoliday(date);
                                const isToday = new Date().toDateString() === date.toDateString();
                                const dateStr = toLocalISOString(date).split('T')[0];
                                const dateMarkers = rankingMarkersByDate.get(dateStr) || [];
                                const isRankingMarkerDate = dateMarkers.length > 0;
                                const markerLabels = dateMarkers.map(marker => marker.label).join(' | ');

                                let textClass = 'text-slate-500';
                                let bgClass = 'bg-white';
                                let borderClass = 'border-r border-b border-slate-400';

                                if (isToday) {
                                    bgClass = 'bg-blue-200';
                                    borderClass = 'border-x-2 border-b border-blue-500';
                                    textClass = 'text-blue-800 font-bold';
                                } else if (isWeekend || holiday) {
                                    textClass = 'text-red-600 font-bold';
                                }

                                if (isRankingMarkerDate) {
                                    borderClass = `${borderClass} ${getRankingMarkerBorderClass(dateMarkers)}`;
                                    bgClass = isToday ? bgClass : 'bg-orange-50/50';
                                }

                                return (
                                    <th key={i} title={isRankingMarkerDate ? markerLabels : undefined} className={`${borderClass} text-center font-normal py-1 ${bgClass} ${textClass}`}>
                                        {dayChar}
                                    </th>
                                );
                            })}
                        </tr>
                        <tr className="h-8 shadow-sm">
                            <th className="sticky left-0 z-30 border-r border-b border-slate-400 bg-white p-1 text-center font-bold text-slate-700 text-[10px] uppercase">
                                SIMULTÂNEAS
                            </th>
                            {datesToShow.map((date, i) => {
                                const count = getSimultaneousCount(date);
                                const isToday = new Date().toDateString() === date.toDateString();
                                const limit = generalSettings.maxSimultaneousVacations;
                                const dateStr = toLocalISOString(date).split('T')[0];
                                const dateMarkers = rankingMarkersByDate.get(dateStr) || [];
                                const isRankingMarkerDate = dateMarkers.length > 0;
                                const markerLabels = dateMarkers.map(marker => marker.label).join(' | ');

                                let bgClass = count > limit ? 'bg-red-500 text-white' : (count > 0 ? 'bg-green-300' : 'bg-green-100');
                                let borderClass = isToday ? 'border-x-2 border-b border-blue-500' : 'border-r border-b border-slate-400';

                                if (isRankingMarkerDate) {
                                    borderClass = `${borderClass} ${getRankingMarkerBorderClass(dateMarkers)}`;
                                }

                                return (
                                    <td key={i} title={isRankingMarkerDate ? markerLabels : undefined} className={`${borderClass} text-center font-bold text-[11px] ${bgClass}`}>
                                        {count}
                                    </td>
                                );
                            })}
                        </tr>
                    </thead>
                    <tbody>

                        {visibleGroups.map((group) => {
                            const lanes = calculateLanes(group.code, viewStart, viewEnd); // Usar empregados ativos
                            return (
                                <React.Fragment key={group.id}>
                                    {/* LINHA DE INFORMAÇÃO DO TURNO */}
                                    <tr className="h-8 bg-blue-50/50">
                                        <td rowSpan={1 + lanes.length} className="sticky left-0 z-10 border-r border-b border-slate-300 bg-slate-100 px-1 py-1 text-center align-middle border-l-4 border-l-transparent">
                                            <div className="font-bold text-slate-800 text-[10px] leading-tight">{group.name}</div>
                                            <div className="text-[10px] font-normal text-slate-500">{group.code}</div>
                                            {(() => {
                                                const resumo = resumoPorGrupo.get(group.code);
                                                if (!resumo || resumo.diasDeTrabalho === 0) return null;
                                                const linhas = resumo.porPessoasEmFerias
                                                    .map((dias, n) => ({ n, dias }))
                                                    .filter(l => l.n === 0 || l.dias > 0);
                                                const titulo = [
                                                    `${group.name} de ${formatarDataBR(resumo.inicio)} a ${formatarDataBR(resumo.fim)}`
                                                        + (periodoResumo.rankingAno ? ` (marcação do Ranking ${periodoResumo.rankingAno})` : ' (ano civil: sem ranking para o período)')
                                                        + `: ${resumo.diasDeTrabalho} dias de trabalho pela escala.`,
                                                    ...linhas.map(l => l.n === 0
                                                        ? `Nenhuma pessoa em férias: ${l.dias} dias`
                                                        : `${l.n} ${l.n === 1 ? 'pessoa' : 'pessoas'} em férias: ${l.dias} dias`),
                                                ].join('\n');
                                                return (
                                                    <div data-resumo-grupo={group.code} className="mt-1 pt-1 border-t border-slate-300 text-[9px] leading-tight text-slate-600 cursor-help" title={titulo}>
                                                        <div className="text-slate-500">{formatarDataCurta(resumo.inicio)}–{formatarDataCurta(resumo.fim)}</div>
                                                        <div className="font-bold text-slate-700">{resumo.diasDeTrabalho} d trab.</div>
                                                        {linhas.map(l => (
                                                            <div key={l.n} className={l.n === 0 ? 'text-emerald-700' : (l.n >= 2 ? 'text-orange-700' : '')}>
                                                                {l.n === 0 ? 'Nenhuma' : `${l.n} fér.`}: {l.dias} d
                                                            </div>
                                                        ))}
                                                    </div>
                                                );
                                            })()}
                                        </td>
                                        {datesToShow.map((date, i) => {
                                            const isToday = new Date().toDateString() === date.toDateString();
                                            const shiftCode = getGroupShiftStatus(date, group.code);
                                            const isNoScale = shiftCode === 'S/E';
                                            const isFolga = shiftCode === 'F' || shiftCode === '-';
                                            const dateStr = toLocalISOString(date).split('T')[0];
                                            const dateMarkers = rankingMarkersByDate.get(dateStr) || [];
                                            const isRankingMarkerDate = dateMarkers.length > 0;
                                            const markerLabels = dateMarkers.map(marker => marker.label).join(' | ');

                                            let bgClass = isFolga ? 'bg-white' : (isNoScale ? 'bg-slate-100' : 'bg-blue-100');
                                            let textClass = isFolga ? 'text-red-400' : (isNoScale ? 'text-slate-400' : 'text-blue-800');
                                            let borderClass = 'border-r border-b border-slate-300';

                                            if (isToday) {
                                                bgClass = isFolga ? 'bg-blue-200' : 'bg-blue-300';
                                                borderClass = 'border-x-2 border-b border-blue-500';
                                                textClass = 'text-slate-900 font-bold';
                                            }

                                            if (isRankingMarkerDate) {
                                                borderClass = `${borderClass} ${getRankingMarkerBorderClass(dateMarkers)}`;
                                            }

                                            return (
                                                <td key={i} title={isRankingMarkerDate ? markerLabels : undefined} className={`${borderClass} text-center font-bold text-[11px] ${bgClass} ${textClass}`}>
                                                    {shiftCode}
                                                </td>
                                            );
                                        })}
                                    </tr>

                                    {lanes.map((lane, laneIndex) => {
                                        const laneKey = `${group.id}-lane-${laneIndex}`;
                                        return (
                                            <tr key={laneKey} className="h-8 hover:bg-slate-50 transition-colors">
                                                <td colSpan={visibleDays} className="relative border-b border-slate-200 p-0 align-middle h-8">
                                                    {/* Linhas de Grade e Alvos de Arraste */}
                                                    <div className="absolute inset-0 flex z-0">
                                                        {datesToShow.map((date, idx) => {
                                                            const isToday = new Date().toDateString() === date.toDateString();
                                                            const dateStr = toLocalISOString(date).split('T')[0];

                                                            // Logic for Blockade
                                                            const systemEmp = employees.find(e => e.id === SYSTEM_IDS.EMPLOYEE_SYSTEM);
                                                            const blockRecord = systemEmp?.history.records.find(r =>
                                                                r.type === 'AUSENCIA' && r.value === 'BLOQUEIO' &&
                                                                r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr)
                                                            );

                                                            // Lógica de Arraste
                                                            let isSelected = false;
                                                            if (isDragging && dragStart && dragEnd && dragStart.laneKey === laneKey) {
                                                                const s = dragStart.date.getTime();
                                                                const e = dragEnd.getTime();
                                                                const c = date.getTime();
                                                                const min = Math.min(s, e);
                                                                const max = Math.max(s, e);
                                                                if (c >= min && c <= max) {
                                                                    isSelected = true;
                                                                }
                                                            }

                                                            const blockClass = blockRecord ? 'bg-stripes-red' : '';
                                                            const todayClass = isToday ? 'bg-blue-100' : '';
                                                            const selectClass = isSelected ? 'bg-blue-500/30' : '';

                                                            const dateMarkers = rankingMarkersByDate.get(dateStr) || [];
                                                            const isRankingMarkerDate = dateMarkers.length > 0;
                                                            const cutoffClass = isRankingMarkerDate
                                                                ? `${getRankingMarkerBorderClass(dateMarkers)} bg-orange-50/20`
                                                                : '';

                                                            return (
                                                                <div
                                                                    key={idx}
                                                                    className={`flex-1 border-r border-slate-300 relative ${todayClass} ${blockClass} ${selectClass} ${cutoffClass}`}
                                                                    title={isRankingMarkerDate ? dateMarkers.map(marker => marker.label).join(' | ') : (blockRecord ? `Bloqueio: ${JSON.parse(blockRecord.details || '{}').reason}` : undefined)}
                                                                    onMouseDown={(e) => { e.preventDefault(); handleDragStart(date, group.code, laneKey); }}
                                                                    onMouseEnter={() => handleDragEnter(date)}
                                                                >
                                                                    {blockRecord && (
                                                                        <div className="absolute inset-0 flex items-center justify-center opacity-30 pointer-events-none">
                                                                            <Ban size={12} className="text-red-700" />
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            );
                                                        })}
                                                    </div>

                                                    {/* Segmentos (Eventos de ponteiro desativados ao arrastar para evitar bloqueio) */}
                                                    {lane.map((seg, sIdx) => {
                                                        const visibleStart = seg.start < viewStart ? viewStart : seg.start;

                                                        // Criar uma data final exclusiva para o segmento (o dia APÓS o último dia)
                                                        const segEndExclusive = new Date(seg.end);
                                                        segEndExclusive.setDate(segEndExclusive.getDate() + 1);

                                                        // viewEnd já é exclusivo, então podemos compará-los
                                                        const visibleEndExclusive = segEndExclusive > viewEnd ? viewEnd : segEndExclusive;

                                                        // A duração é a diferença entre o fim exclusivo e o início inclusivo
                                                        const diffTime = Math.abs(visibleEndExclusive.getTime() - visibleStart.getTime());
                                                        const visibleDurationDays = diffTime / (1000 * 60 * 60 * 24);

                                                        const offsetTime = visibleStart.getTime() - viewStart.getTime();
                                                        const offsetDays = offsetTime / (1000 * 60 * 60 * 24);

                                                        const leftPercent = (offsetDays / visibleDays) * 100;
                                                        const widthPercent = (visibleDurationDays / visibleDays) * 100;
                                                        const averageSimultaneous = calculateAverageSimultaneous(seg.start, seg.end);

                                                        // Lógica de cores baseada no status
                                                        let statusClasses = 'bg-[#a3e635] border-[#65a30d] hover:bg-[#bef264]'; // Padrão: LANÇADA NO SAP (Verde)
                                                        if (seg.status === 'SOLICITAÇÃO NÃO ENVIADA') {
                                                            statusClasses = 'bg-slate-400 border-slate-500 hover:bg-slate-500';
                                                        } else if (seg.status === 'AGUARDA APROVAÇÃO') {
                                                            statusClasses = 'bg-orange-400 border-orange-500 hover:bg-orange-500';
                                                        }

                                                        return (
                                                            <div
                                                                key={sIdx}
                                                                className={`barra-ferias absolute top-1 bottom-1 ${statusClasses} border flex items-center px-2 overflow-hidden whitespace-nowrap shadow-sm rounded-sm z-10 group ${isDragging ? 'pointer-events-none opacity-50' : 'cursor-pointer'}`}
                                                                style={{ left: `${leftPercent}%`, width: `${widthPercent}%` }}
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    handleSegmentClick(seg);
                                                                }}
                                                            >
                                                                {(() => {
                                                                    const applicableRanking = getApplicableRankingForVacation(seg.originalStartStr, rankings);
                                                                    // Posição recalculada, a mesma da tela de Ranking. Sem
                                                                    // fallback para `rank_position`: aquele número é o da
                                                                    // geração, e voltar a ele traria de volta a divergência
                                                                    // entre as duas telas.
                                                                    const posicao = applicableRanking
                                                                        ? resolveRankingPosition(applicableRanking.id, seg.employeeId)
                                                                        : undefined;

                                                                    // Vírgula decimal e sinal explícito, como o Perfil mostra.
                                                                    // `null` = escala do período não resolvível, ver
                                                                    // `calculateRangeSaldoAF`.
                                                                    const af = seg.saldoAF === null
                                                                        ? null
                                                                        : `${seg.saldoAF > 0 ? '+' : ''}${seg.saldoAF}`.replace('.', ',');

                                                                    // O tooltip do nome carrega TUDO, e não só o período: os
                                                                    // badges somem em barra curta (ver `.barra-ferias` no
                                                                    // index.css) e este é o lugar onde a informação escondida
                                                                    // continua alcançável. Por isso ele não depende de quais
                                                                    // badges estão visíveis — repete o que está à mostra.
                                                                    const tooltipDoPeriodo = [
                                                                        `${seg.employeeName}: ${formatarDataBR(seg.originalStartStr)} a ${formatarDataBR(seg.originalEndStr)} (${seg.status})`,
                                                                        `Simultâneas no período: ${averageSimultaneous}`,
                                                                        seg.round ? `Rodada de marcação: ${seg.round}` : null,
                                                                        posicao && applicableRanking ? `Ranking ${applicableRanking.year}: #${posicao}` : null,
                                                                        af !== null ? `Saldo AF do período: ${af}` : null,
                                                                    ].filter(Boolean).join('\n');

                                                                    return (
                                                                        <div className="flex items-center gap-1 w-full min-w-0 font-bold text-[10px] text-slate-800 drop-shadow-sm">
                                                                            {/* `min-w` reserva um pedaço para o nome: sem ele o
                                                                                flex espremia o nome a zero em barra curta e
                                                                                sobravam só os badges, deixando a barra sem dono. */}
                                                                            <span className="truncate min-w-[4ch]" title={tooltipDoPeriodo}>
                                                                                {seg.employeeName}
                                                                            </span>

                                                                            <span
                                                                                data-badge="simultaneas"
                                                                                className={BADGE_SEGMENTO}
                                                                                title={`Média de empregados de férias ao mesmo tempo durante este período: ${averageSimultaneous}. É a média da linha SIMULTÂNEAS nos dias da barra.`}
                                                                            >
                                                                                {averageSimultaneous}
                                                                            </span>

                                                                            {seg.round && (
                                                                                <span
                                                                                    data-badge="rodada"
                                                                                    className={BADGE_SEGMENTO}
                                                                                    title={`Rodada ${seg.round} de marcação: em qual volta da escolha por ordem de ranking estas férias foram marcadas.`}
                                                                                >
                                                                                    R:{seg.round}
                                                                                </span>
                                                                            )}

                                                                            {posicao && applicableRanking && (
                                                                                <span
                                                                                    data-badge="ranking"
                                                                                    className={BADGE_SEGMENTO}
                                                                                    title={`Posição ${posicao} no ranking ${applicableRanking.year}, que é o que ordena a escolha destas férias. Recalculada agora, igual à tela de Ranking.`}
                                                                                >
                                                                                    #{posicao}
                                                                                </span>
                                                                            )}

                                                                            {af !== null && (
                                                                                <span
                                                                                    data-badge="af"
                                                                                    className={BADGE_SEGMENTO}
                                                                                    title={`Saldo AF do período: ${af} dia(s). Cada dia em que a pessoa trabalharia soma o ratio do grupo no ciclo (1,5 no turno de 12h) e cada dia de folga desconta 1.`}
                                                                                >
                                                                                    AF:{af}
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    );
                                                                })()}
                                                            </div>
                                                        );
                                                    })}
                                                </td>
                                            </tr>
                                        )
                                    })}
                                </React.Fragment>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            {
                isModalOpen && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onMouseUp={(e) => e.stopPropagation()}>
                        <div className="bg-slate-100 rounded-sm shadow-2xl w-full max-w-[600px] border border-slate-300 overflow-y-auto max-h-[90vh]">
                            <div className="p-2 flex justify-between items-center border-b border-slate-300 bg-slate-50">
                                <h3 className="font-normal text-sm text-slate-800 ml-2">{editingRecordId ? 'Editar Férias' : 'Marcação de férias'}</h3>
                                <button onClick={() => setIsModalOpen(false)} className="text-slate-500 hover:text-red-500"><X size={18} /></button>
                            </div>
                            <div className="p-4 flex flex-col gap-4">
                                <div>
                                    <label className="block text-sm text-slate-800 mb-1">Grupo</label>
                                    <select
                                        value={selectedGroup}
                                        onChange={(e) => { setSelectedGroup(e.target.value); if (!editingRecordId) setSelectedEmployee(''); }}
                                        className="w-40 border border-slate-400 p-1 text-2xl font-normal bg-white text-slate-900 focus:outline-none"
                                        disabled={!!editingRecordId && !(currentUser?.role === UserRole.GERENTE || currentUser?.role === UserRole.ADMIN)}
                                    >
                                        {displayGroups.map(g => <option key={g.id} value={g.code}>{g.code}</option>)}
                                    </select>
                                </div>
                                <fieldset className="border border-slate-400 p-3 pt-2">
                                    <legend className="text-sm text-slate-700 px-1">{editingRecordId ? 'Dados do Registro' : 'Marcação de férias'}</legend>
                                    <div className="flex flex-col gap-3">
                                        <div>
                                            <label className="block text-sm text-slate-800 mb-1">Empregado</label>
                                            <select
                                                value={selectedEmployee}
                                                onChange={(e) => setSelectedEmployee(e.target.value)}
                                                className="w-full border border-slate-400 p-1 text-lg bg-white focus:outline-none disabled:bg-slate-100"
                                                disabled={!!editingRecordId}
                                            >
                                                <option value=""></option>
                                                {(() => {
                                                    // Se editando, ainda mostra a lista completa, mas mantém desativado
                                                    if (!!editingRecordId) {
                                                        return sortedEmployees.map(emp => <option key={emp.id} value={emp.id}>{emp.shortName}</option>);
                                                    }

                                                    // Ao criar um novo registro, filtrar por PHT ativo na data de início escolhida
                                                    const startDateObj = parseDateStr(newVacStart) || new Date();
                                                    // Para grupo ADM, mostrar todos os empregados ordenados
                                                    if (selectedGroup === 'ADM') {
                                                        return sortedEmployees.map(emp => <option key={emp.id} value={emp.id}>{emp.shortName}</option>);
                                                    }

                                                    return sortedEmployees
                                                        .filter(emp => getPHTGroupAtDate(emp, startDateObj) === selectedGroup)
                                                        .map(emp => <option key={emp.id} value={emp.id}>{emp.shortName}</option>);
                                                })()}
                                            </select>
                                        </div>
                                        <div className="flex items-end gap-2">
                                            <div className="w-40">
                                                <label className="block text-sm text-slate-800 mb-1">Data Início</label>
                                                <input
                                                    type="date"
                                                    value={newVacStart}
                                                    onChange={(e) => setNewVacStart(e.target.value)}
                                                    className="border border-slate-400 p-1 text-lg bg-white w-full focus:outline-none"
                                                    style={{ colorScheme: 'light' }}
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-sm text-slate-800 mb-1">Duração</label>
                                                <input
                                                    type="number"
                                                    min="1"
                                                    max="60"
                                                    value={newVacDuration}
                                                    onChange={(e) => {
                                                        const val = parseInt(e.target.value);
                                                        setNewVacDuration(isNaN(val) ? '1' : Math.min(60, Math.max(1, val)).toString());
                                                    }}
                                                    className="border border-slate-400 p-1 text-lg bg-white w-20 focus:outline-none text-center"
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-sm text-slate-800 mb-1">Rodada</label>
                                                <input
                                                    type="number"
                                                    min="1"
                                                    max={RODADA_MAXIMA}
                                                    value={newVacRound}
                                                    onChange={(e) => {
                                                        const val = parseInt(e.target.value);
                                                        setRodadaManual(true);
                                                        setNewVacRound(isNaN(val) ? '1' : Math.min(RODADA_MAXIMA, Math.max(1, val)).toString());
                                                    }}
                                                    title="Preenchida automaticamente pela ordem das marcações do empregado no período de marcação. Pode ser alterada."
                                                    className="border border-slate-400 p-1 text-lg bg-white w-20 focus:outline-none"
                                                />
                                                {rodadaManual ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => setRodadaManual(false)}
                                                        className="block text-[10px] text-blue-600 hover:underline mt-0.5"
                                                        title="Voltar a calcular a rodada pela ordem das marcações do empregado"
                                                    >
                                                        ↺ automática
                                                    </button>
                                                ) : (
                                                    <span className="block text-[10px] text-slate-500 mt-0.5">automática</span>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </fieldset>

                                <div className="flex flex-col gap-3">
                                    <div>
                                        <label className="block text-sm text-slate-800 mb-1">Situação</label>
                                        <select
                                            value={newVacStatus}
                                            onChange={(e) => setNewVacStatus(e.target.value)}
                                            className="w-full border border-slate-400 p-1 text-lg bg-white focus:outline-none"
                                        >
                                            <option value="SOLICITAÇÃO NÃO ENVIADA">SOLICITAÇÃO NÃO ENVIADA</option>
                                            <option value="AGUARDA APROVAÇÃO">AGUARDA APROVAÇÃO</option>
                                            <option value="LANÇADA NO SAP">LANÇADA NO SAP</option>
                                        </select>
                                    </div>

                                    <div className="flex items-center gap-2">
                                        {conflictData && (
                                            <div className="absolute inset-0 z-50 flex items-center justify-center" onMouseUp={(e) => e.stopPropagation()}>
                                                <div className="bg-white rounded-md shadow-lg border border-slate-300 p-4 w-[500px] max-h-[80vh] flex flex-col">
                                                    <div className="text-slate-800 font-bold mb-2 text-lg flex justify-between items-center">
                                                        <span>Conflito de Ausência</span>
                                                        <button onClick={() => setConflictData(null)} className="text-slate-400 hover:text-slate-600"><X size={20} /></button>
                                                    </div>
                                                    <div className="text-slate-600 mb-4">
                                                        O empregado já possui ausência(s) registrada(s) neste período. Você pode excluir os conflitos abaixo para prosseguir.
                                                    </div>

                                                    <div className="flex-1 overflow-y-auto border border-slate-200 rounded mb-4">
                                                        {conflictData.conflicts.map(conflict => {
                                                            const start = new Date(conflict.startDate + 'T00:00:00').toLocaleDateString('pt-BR');
                                                            const end = conflict.endDate ? new Date(conflict.endDate + 'T00:00:00').toLocaleDateString('pt-BR') : start;
                                                            const dateStr = start === end ? `Data: ${start}` : `Início: ${start} - Fim: ${end}`;

                                                            const today = getTodayLocal();
                                                            const isClosed = !!conflict.endDate && conflict.endDate < today;

                                                            return (
                                                                <div key={conflict.id} className="flex items-center justify-between p-3 border-b border-slate-100 last:border-0 hover:bg-slate-50">
                                                                    <div>
                                                                        <div className="font-bold text-slate-700">{conflict.value}</div>
                                                                        <div className="text-sm text-slate-500">{dateStr}</div>
                                                                    </div>
                                                                    {(!isClosed || canManageClosedRecords) && (
                                                                        <button
                                                                            onClick={() => handleDeleteConflict(conflict.id)}
                                                                            className="text-red-500 hover:text-red-700 p-2 hover:bg-red-50 rounded"
                                                                            title="Excluir conflito"
                                                                        >
                                                                            <Trash2 size={18} />
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            );
                                                        })}
                                                    </div>

                                                    <div className="flex justify-end items-center gap-2">
                                                        <button onClick={() => setConflictData(null)} className="px-3 py-1 border border-slate-300 bg-slate-100 hover:bg-slate-200 rounded">Fechar</button>
                                                    </div>
                                                </div>
                                            </div>
                                        )}

                                        {editingRecordId && (
                                            <button
                                                type="button"
                                                onClick={(e) => handleDeleteVacation(e)}
                                                className="bg-red-100 border border-red-300 px-3 py-2 text-lg hover:bg-red-200 text-red-800 h-[42px] flex items-center justify-center cursor-pointer"
                                                title="Excluir Férias"
                                            >
                                                <Trash2 size={20} className="pointer-events-none" />
                                            </button>
                                        )}

                                        <button
                                            type="button"
                                            onClick={handleSaveVacation}
                                            className="bg-slate-100 border border-slate-300 px-6 py-2 text-lg hover:bg-slate-200 active:bg-slate-300 transition-colors text-slate-800 h-[42px] flex items-center gap-2 ml-auto"
                                        >
                                            {editingRecordId ? <><Save size={18} /> Salvar</> : 'Adicionar'}
                                        </button>
                                    </div>
                                </div>
                            </div>
                            {isDeleteConfirmOpen && (
                                <div className="absolute inset-0 z-50 flex items-center justify-center" onMouseUp={(e) => e.stopPropagation()}>
                                    <div className="bg-white rounded-md shadow-lg border border-slate-300 p-4 w-[420px]">
                                        <div className="text-slate-800 font-bold mb-2">Confirmar exclusão</div>
                                        <div className="text-slate-600 mb-4">
                                            Tem certeza que deseja excluir as férias de <span className="font-bold text-slate-800">{employees.find(e => e.id === selectedEmployee)?.shortName || ''}</span> iniciadas em <span className="font-mono">{newVacStart}</span>? Esta ação não pode ser desfeita.
                                        </div>
                                        <div className="flex justify-end items-center gap-2">
                                            <button onClick={cancelDeleteVacation} className="px-3 py-1 border border-slate-300 bg-slate-100 hover:bg-slate-200 rounded">Cancelar</button>
                                            <button onClick={confirmDeleteVacation} className="px-3 py-1 bg-red-600 text-white rounded hover:bg-red-700">Excluir</button>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                )
            }
            {/* Modal de Bloqueio */}
            {/* Modal de Bloqueio */}
            {
                isBlockModalOpen && (
                    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                        <div className="bg-white rounded-lg shadow-xl w-full max-w-5xl p-6 relative flex flex-col max-h-[90vh]">
                            {(() => {
                                // Get blocks for rendering inside the modal render scope
                                const systemEmp = getSystemEmployee();
                                const allBlocks = systemEmp?.history.records.filter(r => r.type === 'AUSENCIA' && r.value === 'BLOQUEIO') || [];
                                const todayStr = toLocalISOString(new Date()).split('T')[0];

                                // Sort logic: Future (Ascending), Past (Descending)
                                const futureBlocks = allBlocks.filter(r => (r.endDate || r.startDate) >= todayStr).sort((a, b) => a.startDate.localeCompare(b.startDate));
                                const pastBlocks = allBlocks.filter(r => (r.endDate || r.startDate) < todayStr).sort((a, b) => b.startDate.localeCompare(a.startDate)); // Newest first

                                return (
                                    <>
                                        <button
                                            onClick={() => setIsBlockModalOpen(false)}
                                            className="absolute top-4 right-4 text-slate-500 hover:text-slate-700"
                                        >
                                            <X size={20} />
                                        </button>

                                        <h2 className="text-xl font-bold text-slate-800 mb-6 flex items-center gap-2 border-b border-slate-200 pb-4">
                                            <Ban className="text-red-600" /> Gerenciar Bloqueios de Férias
                                        </h2>

                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 overflow-y-auto">
                                            {/* Coluna da Esquerda: Formulário */}
                                            <div className="space-y-4">
                                                <div className="bg-blue-50/50 p-4 rounded border border-blue-100">
                                                    <h3 className="font-bold text-blue-800 mb-4">{editingBlockId ? 'Editar Bloqueio' : 'Novo Bloqueio'}</h3>

                                                    <div className="space-y-4">
                                                        <div>
                                                            <label className="block text-sm font-medium text-slate-700 mb-1">Início do Bloqueio</label>
                                                            <input
                                                                type="date"
                                                                value={blockStartDate}
                                                                onChange={(e) => setBlockStartDate(e.target.value)}
                                                                className="w-full border border-slate-300 rounded p-2 focus:ring-2 focus:ring-red-500 outline-none"
                                                            />
                                                        </div>

                                                        <div>
                                                            <label className="block text-sm font-medium text-slate-700 mb-1">Fim do Bloqueio</label>
                                                            <input
                                                                type="date"
                                                                value={blockEndDate}
                                                                onChange={(e) => setBlockEndDate(e.target.value)}
                                                                className="w-full border border-slate-300 rounded p-2 focus:ring-2 focus:ring-red-500 outline-none"
                                                            />
                                                        </div>

                                                        <div>
                                                            <label className="block text-sm font-medium text-slate-700 mb-1">Motivo do Bloqueio (Obrigatório)</label>
                                                            <textarea
                                                                value={blockReason}
                                                                onChange={(e) => setBlockReason(e.target.value)}
                                                                maxLength={200}
                                                                className="w-full border border-slate-300 rounded p-2 focus:ring-2 focus:ring-red-500 outline-none h-24 resize-none"
                                                                placeholder="Ex: Parada de Manutenção..."
                                                            />
                                                        </div>
                                                    </div>
                                                </div>

                                                {blockConflicts.length > 0 && (
                                                    <div className="bg-amber-50 border border-amber-200 rounded p-3 text-sm">
                                                        <h4 className="font-bold text-amber-800 flex items-center gap-1 mb-2">
                                                            <AlertTriangle size={14} /> Conflitos Detectados:
                                                        </h4>
                                                        <p className="text-amber-700 mb-2">Os seguintes empregados têm férias neste período:</p>
                                                        <ul className="pl-2 text-amber-800 space-y-2 max-h-32 overflow-y-auto">
                                                            {blockConflicts.map((c, idx) => (
                                                                <li key={idx} className="flex items-center justify-between text-xs bg-amber-100 p-2 rounded">
                                                                    <span>
                                                                        <span className="font-bold">{c.employeeName}</span>: {parseDateStr(c.startDate)?.toLocaleDateString('pt-BR')} até {parseDateStr(c.endDate)?.toLocaleDateString('pt-BR')}
                                                                    </span>
                                                                    <button
                                                                        onClick={() => handleDeleteConflictFromBlockModal(c.employeeId, c.recordId)}
                                                                        className="text-red-600 hover:text-red-800 hover:bg-red-200 p-1 rounded"
                                                                        title="Excluir Férias"
                                                                    >
                                                                        <Trash2 size={14} />
                                                                    </button>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    </div>
                                                )}

                                                <div className="flex justify-end gap-2 pt-2">
                                                    {editingBlockId && (
                                                        <button
                                                            onClick={() => {
                                                                setEditingBlockId(null);
                                                                setBlockStartDate('');
                                                                setBlockEndDate('');
                                                                setBlockReason('');
                                                                setBlockConflicts([]);
                                                            }}
                                                            className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded font-medium mr-auto"
                                                        >
                                                            Cancelar Edição
                                                        </button>
                                                    )}

                                                    <button
                                                        onClick={() => setIsBlockModalOpen(false)}
                                                        className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded font-medium"
                                                    >
                                                        Fechar
                                                    </button>
                                                    <button
                                                        onClick={async () => {
                                                            if (!blockStartDate || !blockEndDate) {
                                                                await confirm({ message: "Defina o período de início e fim.", confirmOnly: true, confirmLabel: "OK" });
                                                                return;
                                                            }
                                                            if (!blockReason.trim()) {
                                                                await confirm({ message: "O motivo é obrigatório.", confirmOnly: true, confirmLabel: "OK" });
                                                                return;
                                                            }
                                                            if (blockStartDate > blockEndDate) {
                                                                await confirm({ message: "A data fim deve ser posterior à data início.", confirmOnly: true, confirmLabel: "OK" });
                                                                return;
                                                            }

                                                            if (blockConflicts.length === 0) {
                                                                const conflicts: { employeeName: string, startDate: string, endDate: string, employeeId: string, recordId: string }[] = [];
                                                                activeEmployees.filter(e =>
                                                                    e.id !== SYSTEM_IDS.EMPLOYEE_SYSTEM &&
                                                                    e.name !== 'SYSTEM' &&
                                                                    e.shortName !== 'SYS' &&
                                                                    e.shortName !== 'SYSTEM'
                                                                ).forEach(emp => {
                                                                    const hasOverlap = (emp.history?.records || []).some(r => {
                                                                        if (r.type === 'AUSENCIA' && r.value === 'FÉRIAS') {
                                                                            const rStart = r.startDate;
                                                                            const rEnd = r.endDate || r.startDate;
                                                                            return (blockStartDate <= rEnd) && (blockEndDate >= rStart);
                                                                        }
                                                                        return false;
                                                                    });

                                                                    if (hasOverlap) {
                                                                        const records = (emp.history?.records || []).filter(r => r.type === 'AUSENCIA' && r.value === 'FÉRIAS' && blockStartDate <= (r.endDate || r.startDate) && blockEndDate >= r.startDate);
                                                                        records.forEach(r => {
                                                                            conflicts.push({
                                                                                employeeName: emp.name,
                                                                                startDate: r.startDate,
                                                                                endDate: r.endDate || r.startDate,
                                                                                employeeId: emp.id,
                                                                                recordId: r.id
                                                                            })
                                                                        })
                                                                    }
                                                                });
                                                                if (conflicts.length > 0) {
                                                                    setBlockConflicts(conflicts);
                                                                    return;
                                                                }
                                                            }

                                                            // Save Block (Create or Update)
                                                            const systemEmp = employees.find(e => e.id === SYSTEM_IDS.EMPLOYEE_SYSTEM);
                                                            if (!systemEmp) {
                                                                await confirm({ message: "Erro Crítico: Usuário SYSTEM não encontrado.", confirmOnly: true, confirmLabel: "OK" });
                                                                return;
                                                            }

                                                            const updatedEmployees = employees.map(emp => {
                                                                if (emp.id === SYSTEM_IDS.EMPLOYEE_SYSTEM) {
                                                                    let newHistory = { ...emp.history };

                                                                    if (editingBlockId) {
                                                                        // UPDATE
                                                                        newHistory.records = newHistory.records.map(r => {
                                                                            if (r.id === editingBlockId) {
                                                                                return {
                                                                                    ...r,
                                                                                    startDate: blockStartDate,
                                                                                    endDate: blockEndDate,
                                                                                    details: JSON.stringify({ reason: blockReason })
                                                                                };
                                                                            }
                                                                            return r;
                                                                        });
                                                                    } else {
                                                                        // CREATE
                                                                        const newRecord: EmployeeRecord = {
                                                                            id: crypto.randomUUID(),
                                                                            sectorId: shiftCycles[0].sectorId,
                                                                            type: 'AUSENCIA',
                                                                            startDate: blockStartDate,
                                                                            endDate: blockEndDate,
                                                                            value: 'BLOQUEIO',
                                                                            details: JSON.stringify({ reason: blockReason })
                                                                        };
                                                                        newHistory.records = [...newHistory.records, newRecord];
                                                                    }

                                                                    return { ...emp, history: newHistory };
                                                                }
                                                                return emp;
                                                            });

                                                            onUpdateEmployees(updatedEmployees);
                                                            setEditingBlockId(null);
                                                            setBlockStartDate('');
                                                            setBlockEndDate('');
                                                            setBlockReason('');
                                                            setBlockConflicts([]);
                                                        }}
                                                        className={`px-4 py-2 text-white rounded font-bold shadow-sm ${editingBlockId ? 'bg-blue-600 hover:bg-blue-700' : 'bg-red-600 hover:bg-red-700'}`}
                                                    >
                                                        {editingBlockId ? 'Salvar Alterações' : 'Confirmar Bloqueio'}
                                                    </button>
                                                </div>
                                            </div>

                                            {/* Coluna da Direita: Lista de Bloqueios */}
                                            <div className="space-y-6">
                                                {renderBlockList("Bloqueios Ativos & Futuros", futureBlocks, "Nenhum bloqueio futuro agendado.")}
                                                {renderBlockList("Histórico de Bloqueios", pastBlocks, "Nenhum histórico de bloqueio.")}
                                            </div>
                                        </div>
                                    </>
                                );
                            })()}
                        </div>
                    </div>
                )
            }
        </div >
    );
};

export default VacationView;
