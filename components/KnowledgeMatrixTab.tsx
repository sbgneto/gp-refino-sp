import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { Employee, EmployeeRecord, ProficiencyAssessment, ProficiencyLevel, ShiftGroupConfig, WorkStation, WorkStationWithConfig, WorkStationConfig, DraftConfigData, DailyAllocation } from '../types';
import { getAdmStationIdOnDate, getOriginalGroupOnDate, isEmployeeExperiencedAtStation, isEmployeeRetiredOnDate } from '../utils/scheduleUtils';
import { getActiveKnowledgeRecord, getCurrentAssessment, getProficiencyLevel, isProficiencyLevel, PROFICIENCY_INFO } from '../utils/proficiency';
import { resolveWorkStationsForDate } from '../utils/workstationConfigUtils';
import { autoAllocateDraftGroup, DRAFT_SHIFT_ID } from '../utils/autoAllocation';
import { toLocalISOString } from '../utils/dateUtils';
import { X, Search, Users, UserPlus, Trash2, Radar, Printer, Plus, Minus, ChevronDown, ChevronRight, AlertTriangle, Wand2, BarChart3, Save, FolderOpen, MoreVertical, ArrowLeftRight, Replace, Info, ShieldCheck, Briefcase } from 'lucide-react';
import EmployeeAvatar from './EmployeeAvatar';
import EmployeeTooltip from './EmployeeTooltip';
import { useDraftConfigs } from '../hooks/useDraftConfigs';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';
import { escapeHtml, safeImageSrc } from '../utils/htmlUtils';
import { analisarResilienciaDoGrupo, encaixarNoGrupo, MembroResiliencia, PostoResiliencia, ResilienciaGrupo, SugestaoDeGrupo, SugestaoDeTreinamento, sugerirMudancasDeGrupo, sugerirPromocoesVS, sugerirTreinamentos, mediaDasPontuacoes, pontuarGrupo, impactoDeEntrada, candidatosAoAdm, CandidatoAoAdm } from '../utils/groupResilience';
import GroupResiliencePanel, { RosquinhaDeForca } from './GroupResiliencePanel';
import { CandidatosAoAdmModal, ImpactoDoDisponivelModal } from './DraftImpactoModals';

interface KnowledgeMatrixTabProps {
    employees: Employee[];
    workStations: WorkStationWithConfig[];
    adminStations?: WorkStation[];
    /** Histórico de versões dos postos: sem ele, posto encerrado continuaria no Draft. */
    workStationConfigs?: WorkStationConfig[];
    shiftGroups: ShiftGroupConfig[];
    onNavigateToProfile?: (employeeId: string) => void;
    sectorId?: string;
}

/** Each row in the table: one slot of a station */
interface StationSlot {
    stationId: string;
    stationName: string;
    slotIndex: number;       // 0-based within station
    totalSlots: number;      // minOperators for station
    isFirstSlot: boolean;
}

/** Key for an assignment cell: stationId-slotIndex-groupCode */
type CellKey = string;
const makeCellKey = (stationId: string, slotIndex: number, groupCode: string): CellKey =>
    `${stationId}__${slotIndex}__${groupCode}`;

const EXTRA_STATION_ID = '__EXTRA__';
const EXTRA_ADM_STATION_ID = '__EXTRA_ADM__';
const ABSENT_STATION_ID = '__ABSENT__';
const SESSION_KEY = 'gp-refino-matrix-assignments';
const SESSION_EXTRAS_KEY = 'gp-refino-matrix-extras';
const SESSION_ADM_KEY = 'gp-refino-matrix-adm-assignments';
const SESSION_ADM_EXTRAS_KEY = 'gp-refino-matrix-adm-extras';
const SESSION_ABSENT_KEY = 'gp-refino-matrix-absents';
const SESSION_SLOT_OVERRIDES_KEY = 'gp-refino-matrix-slot-overrides';
const SESSION_SIMULATED_TRAININGS_KEY = 'gp-refino-matrix-simulated-trainings';
const SESSION_SIMULATED_PROMOTIONS_KEY = 'gp-refino-matrix-simulated-promotions';

/** Treinamento simulado: conhecimento fictício, só dentro do Draft. */
interface SimulatedTraining { employeeId: string; stationId: string }
const SIMULATED_RECORD_PREFIX = 'draft-sim-';

/** Modal target */
interface ModalTarget {
    stationId: string;
    stationName: string;
    slotIndex: number;
    groupCode: string;
}

/** Interruptor compacto da barra superior do Draft: rótulo em cima, chave embaixo. */
const ChaveDoDraft: React.FC<{ rotulo: string; ligada: boolean; cor: string; onAlternar: () => void; titulo: string }> = ({ rotulo, ligada, cor, onAlternar, titulo }) => (
    <button type="button" role="switch" aria-checked={ligada} aria-label={rotulo} title={titulo} onClick={onAlternar} className="flex flex-col items-center">
        <span className="block text-[9px] font-bold text-slate-400 uppercase mb-1 whitespace-nowrap">{rotulo}</span>
        <span className="relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0" style={{ backgroundColor: ligada ? cor : '#e2e8f0' }}>
            <span className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform duration-200 ease-in-out ${ligada ? 'translate-x-5' : 'translate-x-1'}`} />
        </span>
    </button>
);

const KnowledgeMatrixTab: React.FC<KnowledgeMatrixTabProps> = ({
    employees: realEmployees,
    workStations: allWorkStations,
    adminStations: allAdminStations = [],
    workStationConfigs,
    shiftGroups,
    onNavigateToProfile,
    sectorId,
}) => {
    const today = useMemo(() => new Date(), []);
    const todayStr = useMemo(() => toLocalISOString(today), [today]);

    // Só os postos vigentes hoje, com a versão de configuração de hoje — o mesmo
    // recorte da Escala Diária. Posto encerrado (ex.: VOLANTE) não aparece.
    const workStations = useMemo(
        () => resolveWorkStationsForDate(allWorkStations, workStationConfigs, todayStr),
        [allWorkStations, workStationConfigs, todayStr]
    );
    const adminStations = useMemo(
        () => resolveWorkStationsForDate(allAdminStations, undefined, todayStr),
        [allAdminStations, todayStr]
    );

    // ── Treinamentos simulados ──
    // Entram como um CONHECIMENTO fictício no histórico do empregado, só aqui
    // dentro: assim o Preencher, a escolha de vaga, a força de recomposição e as
    // sugestões enxergam o treinamento como concluído, sem nada ir ao banco.
    // Sem avaliação, o conhecimento é VO (getProficiencyLevel) — como na vida
    // real, treinamento não torna experiente.
    const [simulatedTrainings, setSimulatedTrainings] = useState<SimulatedTraining[]>(() => {
        try {
            const saved = sessionStorage.getItem(SESSION_SIMULATED_TRAININGS_KEY);
            return saved ? JSON.parse(saved) : [];
        } catch { return []; }
    });
    useEffect(() => {
        try { sessionStorage.setItem(SESSION_SIMULATED_TRAININGS_KEY, JSON.stringify(simulatedTrainings)); } catch {}
    }, [simulatedTrainings]);

    // Passagens VO → VS simuladas: uma avaliação VS fictícia com vigência hoje,
    // acrescentada às avaliações do empregado — a mais recente manda, então ela
    // vale por cima da VO. Só com as avaliações carregadas (`proficiency`
    // definido): sem elas a experiência é por anos, e uma avaliação solta
    // trocaria a regra de todos os postos da pessoa.
    const [simulatedPromotions, setSimulatedPromotions] = useState<SimulatedTraining[]>(() => {
        try {
            const saved = sessionStorage.getItem(SESSION_SIMULATED_PROMOTIONS_KEY);
            return saved ? JSON.parse(saved) : [];
        } catch { return []; }
    });
    useEffect(() => {
        try { sessionStorage.setItem(SESSION_SIMULATED_PROMOTIONS_KEY, JSON.stringify(simulatedPromotions)); } catch {}
    }, [simulatedPromotions]);

    // Chave TREINAMENTO: dá como concluído todo treinamento em andamento num
    // posto. O TREINAMENTO é encerrado ontem e o posto vira CONHECIMENTO hoje —
    // o mesmo conhecimento fictício do treinamento simulado, então todo o Draft
    // (Preencher, vagas, radar, força de recomposição) o enxerga igual.
    const [allowTrainingAllocation, setAllowTrainingAllocation] = useState(false);
    const trainingConclusions = useMemo<SimulatedTraining[]>(() => {
        if (!allowTrainingAllocation) return [];
        const conclusoes: SimulatedTraining[] = [];
        realEmployees.forEach(emp => {
            const records = emp.history?.records || [];
            const vigente = (r: EmployeeRecord) => r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr);
            const conhecidos = new Set(records.filter(r => r.type === 'CONHECIMENTO' && vigente(r)).map(r => r.value));
            records.filter(r => r.type === 'TREINAMENTO' && vigente(r)).forEach(r => {
                const station = allWorkStations.find(st => st.id === r.value || st.name === r.value);
                if (!station || conhecidos.has(station.id) || conhecidos.has(station.name)) return;
                if (conclusoes.some(c => c.employeeId === emp.id && c.stationId === station.id)) return;
                conclusoes.push({ employeeId: emp.id, stationId: station.id });
            });
        });
        return conclusoes;
    }, [allowTrainingAllocation, realEmployees, allWorkStations, todayStr]);

    const employees = useMemo(() => {
        if (simulatedTrainings.length === 0 && simulatedPromotions.length === 0 && trainingConclusions.length === 0) return realEmployees;
        const agrupar = (lista: SimulatedTraining[]) => {
            const mapa = new Map<string, string[]>();
            lista.forEach(t => mapa.set(t.employeeId, [...(mapa.get(t.employeeId) || []), t.stationId]));
            return mapa;
        };
        const treinos = agrupar([...simulatedTrainings, ...trainingConclusions]);
        const concluidos = agrupar(trainingConclusions);
        const ontemStr = toLocalISOString(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1));
        const promocoes = agrupar(simulatedPromotions);
        const nomeDoPosto = (stationId: string) => allWorkStations.find(s => s.id === stationId)?.name;
        return realEmployees.map(emp => {
            const postos = [...new Set(treinos.get(emp.id) || [])];
            const promovidos = emp.proficiency ? (promocoes.get(emp.id) || []) : [];
            if (postos.length === 0 && promovidos.length === 0) return emp;
            const avaliacoes: ProficiencyAssessment[] = promovidos.flatMap(stationId => {
                const stationName = nomeDoPosto(stationId);
                if (!stationName) return [];
                return [{
                    id: `${SIMULATED_RECORD_PREFIX}vs-${emp.id}-${stationId}`,
                    employeeId: emp.id,
                    sectorId: emp.sectorId,
                    stationName,
                    level: 'VS' as const,
                    effectiveDate: todayStr,
                    comment: 'Proficiência simulada no Draft',
                    createdAt: new Date().toISOString(),
                }];
            });
            const ficticios: EmployeeRecord[] = postos.flatMap(stationId => {
                const station = allWorkStations.find(s => s.id === stationId);
                if (!station) return [];
                return [{
                    id: `${SIMULATED_RECORD_PREFIX}${emp.id}-${stationId}`,
                    sectorId: emp.sectorId,
                    type: 'CONHECIMENTO' as const,
                    value: station.name,
                    startDate: todayStr,
                    comment: 'Treinamento simulado no Draft',
                }];
            });
            const postosConcluidos = concluidos.get(emp.id) || [];
            const records = postosConcluidos.length === 0 ? (emp.history?.records || []) : (emp.history?.records || []).map(r => {
                if (r.type !== 'TREINAMENTO' || r.startDate > todayStr || (r.endDate && r.endDate < todayStr)) return r;
                const station = allWorkStations.find(st => st.id === r.value || st.name === r.value);
                return station && postosConcluidos.includes(station.id) ? { ...r, endDate: ontemStr } : r;
            });
            return {
                ...emp,
                history: { ...emp.history, records: [...records, ...ficticios] },
                ...(avaliacoes.length > 0 ? { proficiency: [...(emp.proficiency || []), ...avaliacoes] } : {}),
            };
        });
    }, [realEmployees, simulatedTrainings, simulatedPromotions, trainingConclusions, allWorkStations, today, todayStr]);

    const isSimulatedKnowledge = useCallback(
        (employeeId: string, stationId: string) => [...simulatedTrainings, ...trainingConclusions].some(t => t.employeeId === employeeId && t.stationId === stationId),
        [simulatedTrainings, trainingConclusions]
    );
    const isSimulatedPromotion = useCallback(
        (employeeId: string, stationId: string) => simulatedPromotions.some(t => t.employeeId === employeeId && t.stationId === stationId),
        [simulatedPromotions]
    );
    const toast = useToast();
    const confirm = useConfirm();
    const { drafts, createDraft, updateDraft, deleteDraft, autoSave, currentUserId } = useDraftConfigs(sectorId);
    const myDrafts = useMemo(() => drafts.filter(d => d.userId === currentUserId), [drafts, currentUserId]);
    const teamDrafts = useMemo(() => drafts.filter(d => d.userId !== currentUserId), [drafts, currentUserId]);
    const [showDraftMenu, setShowDraftMenu] = useState(false);
    const [draftNameInput, setDraftNameInput] = useState('');
    const [showSaveDialog, setShowSaveDialog] = useState(false);
    const [savingOverId, setSavingOverId] = useState<string | null>(null);
    const draftMenuRef = useRef<HTMLDivElement>(null);

    // Assignments: cellKey -> Employee
    const [assignments, setAssignments] = useState<Record<CellKey, Employee>>(() => {
        try {
            const saved = sessionStorage.getItem(SESSION_KEY);
            return saved ? JSON.parse(saved) : {};
        } catch { return {}; }
    });
    // Extra employees per group: groupCode -> Employee[]
    const [extras, setExtras] = useState<Record<string, Employee[]>>(() => {
        try {
            const saved = sessionStorage.getItem(SESSION_EXTRAS_KEY);
            return saved ? JSON.parse(saved) : {};
        } catch { return {}; }
    });
    // Admin assignments: cellKey -> Employee
    const [admAssignments, setAdmAssignments] = useState<Record<CellKey, Employee>>(() => {
        try {
            const saved = sessionStorage.getItem(SESSION_ADM_KEY);
            return saved ? JSON.parse(saved) : {};
        } catch { return {}; }
    });
    // Admin extra employees
    const [admExtras, setAdmExtras] = useState<Employee[]>(() => {
        try {
            const saved = sessionStorage.getItem(SESSION_ADM_EXTRAS_KEY);
            return saved ? JSON.parse(saved) : [];
        } catch { return []; }
    });
    // Absent employees list
    const [absentEmployees, setAbsentEmployees] = useState<Employee[]>(() => {
        try {
            const saved = sessionStorage.getItem(SESSION_ABSENT_KEY);
            return saved ? JSON.parse(saved) : [];
        } catch { return []; }
    });
    const [slotOverrides, setSlotOverrides] = useState<Record<string, number>>(() => {
        try {
            const saved = sessionStorage.getItem(SESSION_SLOT_OVERRIDES_KEY);
            return saved ? JSON.parse(saved) : {};
        } catch { return {}; }
    });
    const [modalTarget, setModalTarget] = useState<ModalTarget | null>(null);
    const [search, setSearch] = useState('');
    const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});

    // Universe summary panel states
    const [universeShiftOnly, setUniverseShiftOnly] = useState(true);
    // Radar overlay mode: 'min' shows minOperators polygon, 'ideal' shows ideal per group (universe/groups.length)
    const [radarOverlayMode, setRadarOverlayMode] = useState<'min' | 'ideal'>('min');

    const toggleSection = (key: string) => {
        setCollapsedSections(prev => ({ ...prev, [key]: !prev[key] }));
    };
    const printRef = useRef<HTMLDivElement>(null);
    const admPrintRef = useRef<HTMLDivElement>(null);

    // Persist assignments to sessionStorage
    useEffect(() => {
        try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(assignments)); } catch {}
    }, [assignments]);

    useEffect(() => {
        try { sessionStorage.setItem(SESSION_EXTRAS_KEY, JSON.stringify(extras)); } catch {}
    }, [extras]);

    useEffect(() => {
        try { sessionStorage.setItem(SESSION_ADM_KEY, JSON.stringify(admAssignments)); } catch {}
    }, [admAssignments]);

    useEffect(() => {
        try { sessionStorage.setItem(SESSION_ADM_EXTRAS_KEY, JSON.stringify(admExtras)); } catch {}
    }, [admExtras]);

    useEffect(() => {
        try { sessionStorage.setItem(SESSION_ABSENT_KEY, JSON.stringify(absentEmployees)); } catch {}
    }, [absentEmployees]);

    useEffect(() => {
        try { sessionStorage.setItem(SESSION_SLOT_OVERRIDES_KEY, JSON.stringify(slotOverrides)); } catch {}
    }, [slotOverrides]);

    // Auto-save debounced: dispara a cada mudança de estado (3s de debounce no hook)
    /** Serialize current state to DraftConfigData (IDs only) */
    const lastAutoSavedRef = useRef<string | null>(null);
    const serializeDraft = useCallback((): DraftConfigData => {
        const assignmentIds: Record<string, string> = {};
        for (const [key, emp] of Object.entries(assignments)) {
            assignmentIds[key] = emp.id;
        }
        const extrasIds: Record<string, string[]> = {};
        for (const [group, emps] of Object.entries(extras)) {
            extrasIds[group] = emps.map(e => e.id);
        }
        const admAssignmentIds: Record<string, string> = {};
        for (const [key, emp] of Object.entries(admAssignments)) {
            admAssignmentIds[key] = emp.id;
        }
        return {
            assignments: assignmentIds,
            extras: extrasIds,
            adm_assignments: admAssignmentIds,
            adm_extras: admExtras.map(e => e.id),
            absents: absentEmployees.map(e => e.id),
            simulated_trainings: simulatedTrainings,
            simulated_promotions: simulatedPromotions,
        };
    }, [assignments, extras, admAssignments, admExtras, absentEmployees, simulatedTrainings, simulatedPromotions]);

    useEffect(() => {
        if (!sectorId) return;
        const hasContent = Object.keys(assignments).length > 0 || Object.keys(admAssignments).length > 0
            || Object.values(extras).some(v => v.length > 0) || admExtras.length > 0 || absentEmployees.length > 0;
        if (!hasContent) return;
        // O estado também muda quando só o instantâneo do empregado é renovado
        // (mesmos IDs): não regrava o que já foi salvo
        const data = serializeDraft();
        const json = JSON.stringify(data);
        if (json === lastAutoSavedRef.current) return;
        lastAutoSavedRef.current = json;
        autoSave(data);
    }, [assignments, extras, admAssignments, admExtras, absentEmployees, sectorId, autoSave, serializeDraft]);

    const allStations = useMemo(() => [...workStations, ...adminStations], [workStations, adminStations]);

    const [showDraftTooltip, setShowDraftTooltip] = useState<boolean>(() => {
        try { return localStorage.getItem('gp-refino-draft-tooltip') !== 'false'; } catch { return true; }
    });
    useEffect(() => {
        try { localStorage.setItem('gp-refino-draft-tooltip', String(showDraftTooltip)); } catch { }
    }, [showDraftTooltip]);

    // Only operational groups (no ADM)
    const groups = useMemo(() => shiftGroups.filter(g => g.code !== 'ADM'), [shiftGroups]);

    // Active employees with their current (original) group
    const activeEmployeesWithGroup = useMemo(() => {
        return employees
            .filter(e => e.status === 'ACTIVE' && !e.isSupport && e.shortName !== 'SYS' && e.shortName !== 'SYSTEM' && e.name !== 'SYSTEM')
            // Aposentado não compõe mais o efetivo de grupo nenhum
            .filter(e => !isEmployeeRetiredOnDate(e, todayStr))
            .map(emp => {
                const group = getOriginalGroupOnDate(emp, today, undefined, true) || 'ADM';
                return { emp, group };
            });
    }, [employees, today, todayStr]);

    // Build station rows: each station expanded by minOperators (or slotOverrides)
    const stationSlots = useMemo<StationSlot[]>(() => {
        const slots: StationSlot[] = [];
        workStations.forEach(station => {
            const count = slotOverrides[station.id] !== undefined
                ? slotOverrides[station.id]
                : Math.max((station as any).minOperators ?? 1, 1);
            if (count === 0) {
                // Stub row for inactive station
                slots.push({ stationId: station.id, stationName: station.name, slotIndex: 0, totalSlots: 0, isFirstSlot: true });
                return;
            }
            for (let i = 0; i < count; i++) {
                slots.push({
                    stationId: station.id,
                    stationName: station.name,
                    slotIndex: i,
                    totalSlots: count,
                    isFirstSlot: i === 0,
                });
            }
        });
        return slots;
    }, [workStations, slotOverrides]);

    // Build admin station slots
    const adminSlots = useMemo<StationSlot[]>(() => {
        const slots: StationSlot[] = [];
        adminStations.forEach(station => {
            const count = slotOverrides[station.id] !== undefined
                ? slotOverrides[station.id]
                : Math.max((station as any).minOperators ?? 1, 1);
            if (count === 0) {
                slots.push({ stationId: station.id, stationName: station.name, slotIndex: 0, totalSlots: 0, isFirstSlot: true });
                return;
            }
            for (let i = 0; i < count; i++) {
                slots.push({
                    stationId: station.id,
                    stationName: station.name,
                    slotIndex: i,
                    totalSlots: count,
                    isFirstSlot: i === 0,
                });
            }
        });
        return slots;
    }, [adminStations, slotOverrides]);

    // Conjunto de IDs de funcionários já atribuídos (para evitar atribuição dupla)
    const assignedEmployeeIds = useMemo(() => {
        const ids = new Set(Object.values(assignments).map(e => e.id));
        Object.values(extras).forEach(list => list.forEach(e => ids.add(e.id)));
        Object.values(admAssignments).forEach(e => ids.add(e.id));
        admExtras.forEach(e => ids.add(e.id));
        absentEmployees.forEach(e => ids.add(e.id));
        return ids;
    }, [assignments, extras, admAssignments, admExtras, absentEmployees]);

    const hasTrainingForStation = useCallback((emp: Employee, stationId: string, stationName: string): boolean => {
        const trainingValues = new Set(
            (emp.history?.records || [])
                .filter(r => r.type === 'TREINAMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                .map(r => r.value)
        );
        return trainingValues.has(stationId) || trainingValues.has(stationName);
    }, [todayStr]);

    /** Checks confirmed knowledge only, ignoring training toggle */
    const hasKnowledgeForStationFull = useCallback((emp: Employee, stationId: string, stationName: string): boolean => {
        const knowledgeValues = new Set(
            (emp.history?.records || [])
                .filter(r => r.type === 'CONHECIMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                .map(r => r.value)
        );
        return knowledgeValues.has(stationId) || knowledgeValues.has(stationName);
    }, [todayStr]);

    // Employees with knowledge for a given station, sorted: targetGroup first
    const getEligibleEmployees = useCallback((stationId: string, stationName: string, targetGroup: string): { emp: Employee; group: string }[] => {
        const eligible: { emp: Employee; group: string }[] = [];

        activeEmployeesWithGroup.forEach(({ emp, group }) => {
            // Skip already assigned
            if (assignedEmployeeIds.has(emp.id)) return;

            const knowledgeValues = new Set(
                (emp.history?.records || [])
                    .filter(r => r.type === 'CONHECIMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                    .map(r => r.value)
            );

            if (knowledgeValues.has(stationId) || knowledgeValues.has(stationName)) {
                eligible.push({ emp, group });
            }
        });

        // Sort: own group first, then alphabetically
        const sortFn = (a: { emp: Employee; group: string }, b: { emp: Employee; group: string }) => {
            if (a.group === targetGroup && b.group !== targetGroup) return -1;
            if (a.group !== targetGroup && b.group === targetGroup) return 1;
            return a.emp.shortName.localeCompare(b.emp.shortName);
        };
        eligible.sort(sortFn);

        return eligible;
    }, [activeEmployeesWithGroup, assignedEmployeeIds, todayStr]);

    const getEmployeeGroup = useCallback((emp: Employee): string => {
        return getOriginalGroupOnDate(emp, today, undefined, true) || 'ADM';
    }, [today]);

    const getGroupColor = (code: string): string => {
        if (code === 'ADM') return 'bg-slate-400';
        const g = shiftGroups.find(sg => sg.code === code);
        return g?.color || 'bg-slate-300';
    };

    const getGroupBadgeStyle = (code: string): React.CSSProperties => {
        const hex = groupColorHexMap[code];
        if (hex) {
            return { backgroundColor: hex + '22', color: hex, borderColor: hex + '44', borderWidth: 1, borderStyle: 'solid' };
        }
        return { backgroundColor: '#f1f5f9', color: '#475569' };
    };

    const getGroupBadgeClasses = (_code: string): string => {
        return 'bg-slate-100 text-slate-700';
    };

    const isEmployeeBrigadista = (emp: Employee): boolean => {
        return (emp.history?.records || []).some(r =>
            r.type === 'ATRIBUICAO' && r.value === 'BRIGADISTA' &&
            r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr)
        );
    };

    const isEmployeeInTraining = (emp: Employee): boolean => {
        return (emp.history?.records || []).some(r =>
            r.type === 'TREINAMENTO' &&
            r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr)
        );
    };

    /**
     * Selo de proficiência no posto, com a mesma regra da Escala Diária: só aparece
     * abaixo de experiente (VS/VP). Devolve o nível (VO, VE…) ou 'NOVO' quando as
     * avaliações não estão carregadas ou não há nível — aí vale o 🆕 antigo.
     * Lê o empregado atual, não o instantâneo guardado na célula do Draft.
     *
     * `simulado` marca o selo que só existe por uma simulação do Draft: o VO de
     * um treinamento simulado e o VS de uma passagem simulada (este aparece
     * mesmo sendo experiente, senão a simulação não deixaria marca nenhuma).
     */
    const getStationProficiencyBadge = (emp: Employee, stationId: string): { nivel: ProficiencyLevel | 'NOVO'; simulado?: 'treinamento' | 'proficiencia' } | null => {
        const current = employeesById.get(emp.id) ?? emp;
        const station = workStations.find(s => s.id === stationId);
        if (!station) return null;
        const experiente = isEmployeeExperiencedAtStation(current, station.name, station.requiredExperienceYears ?? 3, todayStr);
        if (experiente && isSimulatedPromotion(emp.id, stationId)) return { nivel: 'VS', simulado: 'proficiencia' };
        if (experiente) return null;
        const simulado = isSimulatedKnowledge(emp.id, stationId) ? 'treinamento' as const : undefined;
        if (current.proficiency === undefined) return { nivel: 'NOVO', simulado };
        return { nivel: getProficiencyLevel(current, station.name, todayStr) ?? 'NOVO', simulado };
    };

    const STATION_ROW_COLORS = [
        'bg-slate-50/60',
        'bg-white',
        'bg-blue-50/30',
        'bg-white',
        'bg-amber-50/20',
        'bg-white',
        'bg-emerald-50/30',
        'bg-white',
        'bg-rose-50/20',
        'bg-white',
    ];

    const handleCellClick = (stationId: string, stationName: string, slotIndex: number, groupCode: string) => {
        const cellKey = makeCellKey(stationId, slotIndex, groupCode);
        // If already assigned, do nothing (use the X button to clear)
        if (assignments[cellKey]) return;
        setModalTarget({ stationId, stationName, slotIndex, groupCode });
        setSearch('');
    };

    const handleAdmCellClick = (stationId: string, stationName: string, slotIndex: number) => {
        const cellKey = makeCellKey(stationId, slotIndex, 'ADM');
        if (admAssignments[cellKey]) return;
        setModalTarget({ stationId, stationName, slotIndex, groupCode: 'ADM' });
        setSearch('');
    };

    const handleAssign = (emp: Employee) => {
        if (!modalTarget) return;
        if (modalTarget.stationId === EXTRA_STATION_ID) {
            setExtras(prev => {
                const list = [...(prev[modalTarget.groupCode] || []), emp];
                return { ...prev, [modalTarget.groupCode]: list };
            });
            setSearch('');
            return;
        }
        if (modalTarget.stationId === EXTRA_ADM_STATION_ID) {
            setAdmExtras(prev => [...prev, emp]);
            setSearch('');
            return;
        }
        if (modalTarget.stationId === ABSENT_STATION_ID) {
            setAbsentEmployees(prev => [...prev, emp]);
            setSearch('');
            return;
        }
        const cellKey = makeCellKey(modalTarget.stationId, modalTarget.slotIndex, modalTarget.groupCode);
        if (modalTarget.groupCode === 'ADM') {
            setAdmAssignments(prev => ({ ...prev, [cellKey]: emp }));
        } else {
            setAssignments(prev => ({ ...prev, [cellKey]: emp }));
        }
        setModalTarget(null);
    };

    const handleRemove = (cellKey: CellKey) => {
        setAssignments(prev => {
            const next = { ...prev };
            delete next[cellKey];
            return next;
        });
    };

    const handleAdmRemove = (cellKey: CellKey) => {
        setAdmAssignments(prev => {
            const next = { ...prev };
            delete next[cellKey];
            return next;
        });
    };

    const handleClearAll = () => {
        setAppliedSuggestions([]);
        setSimulatedTrainings([]);
        setSimulatedPromotions([]);
        setAssignments({});
        setExtras({});
        setAdmAssignments({});
        setAdmExtras([]);
        setAbsentEmployees([]);
    };

    // Close draft menu on outside click
    useEffect(() => {
        const handler = (e: MouseEvent) => {
            // composedPath atravessa o Shadow DOM (app SharePoint); `contains(e.target)`
            // falharia porque o target é retargetado para o host no document.
            const path = (e as MouseEvent & { composedPath?: () => EventTarget[] }).composedPath?.() ?? [];
            if (draftMenuRef.current && !path.includes(draftMenuRef.current)) {
                setShowDraftMenu(false);
            }
        };
        if (showDraftMenu) document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [showDraftMenu]);

    // ── Limpeza de drafts antigos ──
    // Draft salvo (ou restaurado da sessão) antes de um posto ser encerrado ou de
    // um empregado se aposentar continuaria mostrando os dois. O empregado de um
    // posto encerrado volta para "Disponíveis"; o aposentado sai do Draft.
    const vigentStationIds = useMemo(
        () => new Set([...workStations, ...adminStations].map(s => s.id)),
        [workStations, adminStations]
    );
    const employeesById = useMemo(() => new Map(employees.map(e => [e.id, e])), [employees]);

    /** Empregado que não pode mais estar no Draft (inativo ou aposentado hoje). */
    const isEmployeeGone = useCallback((id: string): boolean => {
        const current = employeesById.get(id);
        // Não carregado ainda: não decide nada (senão o carregamento apagaria o Draft)
        if (!current) return false;
        return current.status !== 'ACTIVE' || isEmployeeRetiredOnDate(current, todayStr);
    }, [employeesById, todayStr]);

    /** Célula de posto que não vale mais (posto encerrado ou removido). */
    const isCellStationGone = useCallback((cellKey: string): boolean => {
        // Postos ainda não carregados: não decide nada
        if (allWorkStations.length === 0) return false;
        return !vigentStationIds.has(cellKey.split('__')[0]);
    }, [allWorkStations, vigentStationIds]);

    /** Deserialize DraftConfigData (IDs) back to component state */
    const loadDraftData = useCallback((data: DraftConfigData) => {
        const empMap = employeesById;
        const pick = (id: string) => (isEmployeeGone(id) ? undefined : empMap.get(id));

        const newAssignments: Record<string, Employee> = {};
        for (const [key, id] of Object.entries(data.assignments || {})) {
            const emp = pick(id);
            if (emp && !isCellStationGone(key)) newAssignments[key] = emp;
        }
        setAssignments(newAssignments);

        const newExtras: Record<string, Employee[]> = {};
        for (const [group, ids] of Object.entries(data.extras || {})) {
            newExtras[group] = ids.map(pick).filter((e): e is Employee => !!e);
        }
        setExtras(newExtras);

        const newAdmAssignments: Record<string, Employee> = {};
        for (const [key, id] of Object.entries(data.adm_assignments || {})) {
            const emp = pick(id);
            if (emp && !isCellStationGone(key)) newAdmAssignments[key] = emp;
        }
        setAdmAssignments(newAdmAssignments);

        setAdmExtras((data.adm_extras || []).map(pick).filter((e): e is Employee => !!e));
        setAbsentEmployees((data.absents || []).map(pick).filter((e): e is Employee => !!e));
        // O "desfazer" das sugestões restauraria o draft anterior
        setAppliedSuggestions([]);
        setSimulatedTrainings(data.simulated_trainings || []);
        setSimulatedPromotions(data.simulated_promotions || []);
    }, [employeesById, isEmployeeGone, isCellStationGone]);

    // Mesma limpeza sobre o estado em memória (restaurado da sessão ou carregado
    // antes de os postos/empregados chegarem). Só grava quando algo sai, para não
    // disparar o auto-save à toa.
    useEffect(() => {
        // Além de tirar quem saiu, troca o instantâneo guardado na célula pelo
        // empregado atual — é o que faz um treinamento simulado (ou desfeito)
        // valer também para quem já está alocado.
        const atual = (emp: Employee) => employeesById.get(emp.id) ?? emp;
        const cleanCells = (cells: Record<CellKey, Employee>) => {
            const kept = Object.entries(cells).filter(([key, emp]) => !isCellStationGone(key) && !isEmployeeGone(emp.id));
            const mudou = kept.length !== Object.keys(cells).length || kept.some(([, emp]) => atual(emp) !== emp);
            return mudou ? Object.fromEntries(kept.map(([key, emp]) => [key, atual(emp)])) : null;
        };
        const cleanList = (list: Employee[]) => {
            const kept = list.filter(e => !isEmployeeGone(e.id));
            const mudou = kept.length !== list.length || kept.some(e => atual(e) !== e);
            return mudou ? kept.map(atual) : null;
        };

        const nextAssignments = cleanCells(assignments);
        if (nextAssignments) setAssignments(nextAssignments);
        const nextAdm = cleanCells(admAssignments);
        if (nextAdm) setAdmAssignments(nextAdm);

        let extrasChanged = false;
        const nextExtras: Record<string, Employee[]> = {};
        for (const [group, list] of Object.entries(extras)) {
            const kept = cleanList(list);
            if (kept) extrasChanged = true;
            nextExtras[group] = kept ?? list;
        }
        if (extrasChanged) setExtras(nextExtras);

        const nextAdmExtras = cleanList(admExtras);
        if (nextAdmExtras) setAdmExtras(nextAdmExtras);
        const nextAbsents = cleanList(absentEmployees);
        if (nextAbsents) setAbsentEmployees(nextAbsents);
    }, [assignments, extras, admAssignments, admExtras, absentEmployees, isCellStationGone, isEmployeeGone, employeesById]);

    const handleSaveDraft = useCallback(async () => {
        const name = draftNameInput.trim();
        if (!name) return;
        try {
            await createDraft.mutateAsync({ name, data: serializeDraft() });
            toast.success(`Draft "${name}" salvo com sucesso`);
            setShowSaveDialog(false);
            setDraftNameInput('');
        } catch {
            toast.error('Erro ao salvar draft');
        }
    }, [draftNameInput, createDraft, serializeDraft, toast]);

    const handleOverwriteDraft = useCallback(async (id: string, name: string) => {
        try {
            await updateDraft.mutateAsync({ id, data: serializeDraft() });
            toast.success(`Draft "${name}" atualizado`);
            setSavingOverId(null);
        } catch {
            toast.error('Erro ao atualizar draft');
        }
    }, [updateDraft, serializeDraft, toast]);

    const handleLoadDraft = useCallback((data: DraftConfigData, name: string) => {
        loadDraftData(data);
        toast.info(`Draft "${name}" carregado`);
        setShowDraftMenu(false);
    }, [loadDraftData, toast]);

    const handleDeleteDraft = useCallback(async (id: string, name: string) => {
        try {
            await deleteDraft.mutateAsync(id);
            toast.success(`Draft "${name}" excluído`);
        } catch {
            toast.error('Erro ao excluir draft');
        }
    }, [deleteDraft, toast]);

    const handleClearAdmin = () => {
        setAdmAssignments({});
        setAdmExtras([]);
        setAbsentEmployees([]);
    };

    const handleClearGroups = () => {
        setAppliedSuggestions([]);
        setAssignments({});
        setExtras({});
    };

    // ── Slot count increase/decrease ──
    const getEffectiveSlotCount = useCallback((stationId: string, isAdmin: boolean): number => {
        const station = isAdmin
            ? adminStations.find(s => s.id === stationId)
            : workStations.find(s => s.id === stationId);
        if (!station) return 1;
        return slotOverrides[stationId] !== undefined
            ? slotOverrides[stationId]
            : Math.max((station as any).minOperators ?? 1, 1);
    }, [adminStations, workStations, slotOverrides]);

    /** Effective minimum operators for a workStation (respects user overrides) */
    const getStationEffectiveMin = useCallback((stationId: string): number => {
        if (slotOverrides[stationId] !== undefined) return slotOverrides[stationId];
        const station = workStations.find(s => s.id === stationId);
        return Math.max((station as any)?.minOperators ?? 1, 1);
    }, [workStations, slotOverrides]);

    /** workStations excluding those with effective count = 0 (inactive) */
    const activeWorkStations = useMemo(() =>
        workStations.filter(s => getStationEffectiveMin(s.id) > 0),
    [workStations, getStationEffectiveMin]);

    const handleIncreaseSlots = useCallback((stationId: string, isAdmin: boolean) => {
        const current = getEffectiveSlotCount(stationId, isAdmin);
        setSlotOverrides(prev => ({ ...prev, [stationId]: current + 1 }));
    }, [getEffectiveSlotCount]);

    const handleDecreaseSlots = useCallback(async (stationId: string, isAdmin: boolean) => {
        const current = getEffectiveSlotCount(stationId, isAdmin);
        if (current <= 0) return;
        const newCount = current - 1;

        const station = isAdmin
            ? adminStations.find(s => s.id === stationId)
            : workStations.find(s => s.id === stationId);
        const stationName = station?.name ?? stationId;

        // Collect names of employees that would be displaced
        const affectedNames: string[] = [];
        const slotsToCheck = newCount === 0
            ? Array.from({ length: current }, (_, i) => i)
            : [newCount]; // only the slot being removed

        if (isAdmin) {
            slotsToCheck.forEach(i => {
                const emp = admAssignments[makeCellKey(stationId, i, 'ADM')];
                if (emp) affectedNames.push(emp.shortName);
            });
        } else {
            slotsToCheck.forEach(i => {
                groups.forEach(g => {
                    const emp = assignments[makeCellKey(stationId, i, g.code)];
                    if (emp && !affectedNames.includes(emp.shortName)) affectedNames.push(emp.shortName);
                });
            });
        }

        if (affectedNames.length > 0) {
            const confirmed = await confirm({
                title: newCount === 0 ? 'Inativar posto' : 'Reduzir vagas',
                message: newCount === 0
                    ? `Inativar "${stationName}" removerá ${affectedNames.join(', ')} da alocação. Deseja continuar?`
                    : `Reduzir vagas de "${stationName}" removerá ${affectedNames.join(', ')} da alocação. Deseja continuar?`,
                confirmLabel: 'Confirmar',
                isDanger: true,
            });
            if (!confirmed) return;
        }

        // Remove displaced employees from state
        if (isAdmin) {
            setAdmAssignments(prev => {
                const next = { ...prev };
                slotsToCheck.forEach(i => delete next[makeCellKey(stationId, i, 'ADM')]);
                return next;
            });
        } else {
            setAssignments(prev => {
                const next = { ...prev };
                slotsToCheck.forEach(i => {
                    groups.forEach(g => delete next[makeCellKey(stationId, i, g.code)]);
                });
                return next;
            });
        }

        setSlotOverrides(prev => ({ ...prev, [stationId]: newCount }));
    }, [getEffectiveSlotCount, adminStations, workStations, admAssignments, assignments, groups, confirm]);

    const handleClearGroup = (groupCode: string) => {
        setAssignments(prev => {
            const next = { ...prev };
            Object.keys(next).forEach(key => {
                if (key.endsWith(`__${groupCode}`)) delete next[key];
            });
            return next;
        });
        setExtras(prev => ({ ...prev, [groupCode]: [] }));
    };

    const handleRemoveAdmExtra = (empId: string) => {
        setAdmExtras(prev => prev.filter(e => e.id !== empId));
    };

    const handleOpenAdmExtras = () => {
        setModalTarget({ stationId: EXTRA_ADM_STATION_ID, stationName: 'Extra (ADM)', slotIndex: 0, groupCode: 'ADM' });
        setSearch('');
    };

    const handleAutoFillAdmin = () => {
        const newAdmAssignments: Record<CellKey, Employee> = {};
        const newAbsents: Employee[] = [];
        const newAdmExtras: Employee[] = [];
        const usedIds = new Set<string>();

        // Collect all currently assigned IDs in groups (to avoid conflicts)
        Object.values(assignments).forEach(e => usedIds.add(e.id));
        Object.values(extras).forEach(list => list.forEach(e => usedIds.add(e.id)));

        // Find employees currently in ADM (considering PHTT)
        // activeEmployeesWithGroup uses ignorePHTT=true, so we need to recheck with PHTT
        const admEmployees = activeEmployeesWithGroup
            .filter(({ emp }) => {
                if (usedIds.has(emp.id)) return false;
                // Get the REAL current group including PHTT
                const currentGroup = getOriginalGroupOnDate(emp, today) || 'ADM';
                return currentGroup === 'ADM';
            })
            .map(({ emp }) => {
                // Verificar ausência em aberto
                const hasOpenAbsence = (emp.history?.records || []).some(r =>
                    r.type === 'AUSENCIA' && r.startDate <= todayStr && !r.endDate
                );
                // Posto do dia: rodízio (TROCA_ADM) > PHTT ADM > PHT ADM, como na grade
                const admStationId = getAdmStationIdOnDate(emp.history?.records || [], todayStr);
                return { emp, hasOpenAbsence, admStationId };
            });

        // Slot availability tracker
        const slotCounters: Record<string, number> = {};

        // First pass: assign those with absences to absents list
        admEmployees.forEach(({ emp, hasOpenAbsence }) => {
            if (hasOpenAbsence) {
                newAbsents.push(emp);
                usedIds.add(emp.id);
            }
        });

        // Second pass: assign to their admin station slots
        admEmployees.forEach(({ emp, hasOpenAbsence, admStationId }) => {
            if (usedIds.has(emp.id)) return;
            if (!admStationId) {
                // No station mapped, add to extras
                newAdmExtras.push(emp);
                usedIds.add(emp.id);
                return;
            }
            // Find matching station
            const station = adminStations.find(s => s.id === admStationId || s.name === admStationId);
            if (!station) {
                newAdmExtras.push(emp);
                usedIds.add(emp.id);
                return;
            }
            const maxSlots = Math.max((station as any).minOperators ?? 1, 1);
            const currentSlot = slotCounters[station.id] || 0;
            if (currentSlot < maxSlots) {
                const cellKey = makeCellKey(station.id, currentSlot, 'ADM');
                newAdmAssignments[cellKey] = emp;
                slotCounters[station.id] = currentSlot + 1;
                usedIds.add(emp.id);
            } else {
                newAdmExtras.push(emp);
                usedIds.add(emp.id);
            }
        });

        setAdmAssignments(newAdmAssignments);
        setAbsentEmployees(newAbsents);
        setAdmExtras(newAdmExtras);
    };

    /**
     * "Preencher": mesma regra da alocação automática da Escala Diária
     * (`autoAllocateDraftGroup`), grupo a grupo — posição fixa, SUPERVISOR
     * primeiro, conhecimento, veterano obrigatório, treinandos à parte. As vagas
     * são as do Draft (inclusive as alteradas com +/−).
     *
     * Ausência, porém, não é a do Diário: o Draft planeja a composição do grupo,
     * não um dia. Só a ausência sem data de fim (licença médica em aberto) tira o
     * empregado do preenchimento; férias, folga e demais ausências com data de
     * retorno são ignoradas. (Aposentado já está fora do Draft.)
     */
    const hasOpenEndedAbsence = (emp: Employee): boolean =>
        (emp.history?.records || []).some(r => r.type === 'AUSENCIA' && r.startDate <= todayStr && !r.endDate);

    const handleAutoFillGroups = () => {
        const newAssignments: Record<CellKey, Employee> = { ...assignments };
        const newExtras: Record<string, Employee[]> = {};
        const usedIds = new Set<string>();

        // Collect all currently assigned IDs (admin, existing assignments, absents)
        Object.values(admAssignments).forEach(e => usedIds.add(e.id));
        admExtras.forEach(e => usedIds.add(e.id));
        absentEmployees.forEach(e => usedIds.add(e.id));
        Object.values(assignments).forEach(e => usedIds.add(e.id));
        Object.values(extras).forEach(list => list.forEach(e => usedIds.add(e.id)));

        const draftStations: WorkStationWithConfig[] = workStations.map(s => ({ ...s, minOperators: getStationEffectiveMin(s.id) }));
        const draftStationIds = new Set(draftStations.map(s => s.id));
        const groupByEmployee = new Map(activeEmployeesWithGroup.map(({ emp, group }) => [emp.id, group]));
        const candidates = activeEmployeesWithGroup.map(({ emp }) => emp);

        groups.forEach(g => {
            newExtras[g.code] = [...(extras[g.code] || [])];

            // Células já preenchidas do grupo entram como alocações existentes
            const current: DailyAllocation[] = Object.entries(newAssignments)
                .filter(([key]) => key.endsWith(`__${g.code}`))
                .map(([key, emp]) => {
                    const [stationId, slot] = key.split('__');
                    return {
                        id: key,
                        sectorId: sectorId ?? '',
                        date: todayStr,
                        shiftId: DRAFT_SHIFT_ID,
                        stationId,
                        employeeId: emp.id,
                        status: 'NORMAL',
                        position: Number(slot),
                    };
                });

            const isAvailable = (emp: Employee) =>
                groupByEmployee.get(emp.id) === g.code &&
                !usedIds.has(emp.id) &&
                !hasOpenEndedAbsence(emp);

            const allocated = autoAllocateDraftGroup({
                date: today,
                groupCode: g.code,
                employees: candidates,
                workStations: draftStations,
                currentAllocations: current,
                sectorId: sectorId ?? '',
                isAvailable,
            });

            allocated.forEach(alloc => {
                const emp = employeesById.get(alloc.employeeId);
                if (!emp) return;
                if (draftStationIds.has(alloc.stationId)) {
                    newAssignments[makeCellKey(alloc.stationId, alloc.position ?? 0, g.code)] = emp;
                } else {
                    // Posto de treinamento / EXTRAS do sistema: no Draft é "Extra" do grupo
                    newExtras[g.code].push(emp);
                }
                usedIds.add(emp.id);
            });

            // Quem estava disponível e sobrou (sem vaga ou barrado pela trava de
            // veterano) vira Extra do grupo, como antes
            candidates.forEach(emp => {
                if (isAvailable(emp)) {
                    newExtras[g.code].push(emp);
                    usedIds.add(emp.id);
                }
            });
        });

        setAssignments(newAssignments);
        setExtras(prev => ({ ...prev, ...newExtras }));
    };

    /**
     * "Preencher" do cabeçalho de um grupo: remonta o grupo do zero, só com quem
     * já é dele no Draft — as células e os Extras da coluna — mais quem está em
     * "Disponíveis" com esse grupo. Diferente do Preencher geral, não mantém as
     * posições atuais e aceita quem veio de outro grupo (troca/sugestão). Mesma
     * regra da Escala Diária; ausente sem data de fim não ocupa vaga e fica em
     * Extra, para ninguém sumir da coluna.
     */
    const handleAutoFillGroup = (groupCode: string) => {
        const doGrupo = new Map<string, Employee>();
        Object.entries(assignments).forEach(([key, emp]) => { if (key.endsWith(`__${groupCode}`)) doGrupo.set(emp.id, emp); });
        (extras[groupCode] || []).forEach(emp => doGrupo.set(emp.id, emp));
        activeEmployeesWithGroup.forEach(({ emp, group }) => {
            if (group === groupCode && !assignedEmployeeIds.has(emp.id)) doGrupo.set(emp.id, emp);
        });
        // Dados atuais (a célula guarda um instantâneo)
        const pool = [...doGrupo.values()].map(e => employeesById.get(e.id) ?? e);
        if (pool.length === 0) {
            toast.info(`Nenhum empregado no ${groupCode} para preencher`);
            return;
        }
        const poolIds = new Set(pool.map(e => e.id));
        const draftStations: WorkStationWithConfig[] = workStations.map(s => ({ ...s, minOperators: getStationEffectiveMin(s.id) }));
        const draftStationIds = new Set(draftStations.map(s => s.id));

        const allocated = autoAllocateDraftGroup({
            date: today,
            groupCode,
            employees: pool,
            workStations: draftStations,
            currentAllocations: [],
            sectorId: sectorId ?? '',
            isAvailable: emp => poolIds.has(emp.id) && !hasOpenEndedAbsence(emp),
        });

        const nextAssignments: Record<CellKey, Employee> = {};
        Object.entries(assignments).forEach(([key, emp]) => { if (!key.endsWith(`__${groupCode}`)) nextAssignments[key] = emp; });
        const placed = new Set<string>();
        const groupExtras: Employee[] = [];
        allocated.forEach(alloc => {
            const emp = pool.find(e => e.id === alloc.employeeId);
            if (!emp) return;
            if (draftStationIds.has(alloc.stationId)) {
                nextAssignments[makeCellKey(alloc.stationId, alloc.position ?? 0, groupCode)] = emp;
            } else {
                groupExtras.push(emp); // posto de treinamento / EXTRAS do sistema
            }
            placed.add(emp.id);
        });
        pool.forEach(emp => { if (!placed.has(emp.id)) groupExtras.push(emp); });

        setAssignments(nextAssignments);
        setExtras(prev => ({ ...prev, [groupCode]: groupExtras }));
    };

    const handleSmartAutoFillGroups = () => {
        const newAssignments: Record<CellKey, Employee> = { ...assignments };
        const newExtras: Record<string, Employee[]> = {};
        const usedIds = new Set<string>();

        Object.values(admAssignments).forEach(e => usedIds.add(e.id));
        admExtras.forEach(e => usedIds.add(e.id));
        absentEmployees.forEach(e => usedIds.add(e.id));
        Object.values(assignments).forEach(e => usedIds.add(e.id));
        Object.values(extras).forEach(list => list.forEach(e => usedIds.add(e.id)));

        groups.forEach(g => { newExtras[g.code] = [...(extras[g.code] || [])]; });
        if (groups.length === 0) return;

        type EmpInfo = { emp: Employee; group: string; knowledgeSet: Set<string>; knowledgeCount: number };
        const allAvailable: EmpInfo[] = [];

        activeEmployeesWithGroup.forEach(({ emp, group }) => {
            if (usedIds.has(emp.id) || group === 'ADM') return;
            const knowledgeSet = new Set(
                (emp.history?.records || [])
                    .filter(r => r.type === 'CONHECIMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                    .map(r => r.value)
            );
            allAvailable.push({ emp, group, knowledgeSet, knowledgeCount: knowledgeSet.size });
        });

        // Ordenar empregados por mais conhecimentos primeiro (mais versáteis distribuídos antes)
        const sortedEmployees = [...allAvailable].sort((a, b) => b.knowledgeCount - a.knowledgeCount);

        const uniqueStations = workStations
            .map(s => ({
                id: s.id,
                name: s.name,
                slots: slotOverrides[s.id] !== undefined
                    ? slotOverrides[s.id]
                    : Math.max((s as any).minOperators ?? 1, 1),
            }))
            .filter(s => s.slots > 0);

        const empCanOperate = (info: EmpInfo, sId: string, sName: string) =>
            info.knowledgeSet.has(sId) || info.knowledgeSet.has(sName);

        // Pré-calcular escassez de cada estação (menos elegíveis = mais escassa)
        const stationScarcity: Record<string, number> = {};
        uniqueStations.forEach(s => {
            stationScarcity[s.id] = allAvailable.filter(e => empCanOperate(e, s.id, s.name)).length;
        });

        // Contador de alocações por grupo (incluindo já existentes)
        const groupAssignCount: Record<string, number> = {};
        groups.forEach(g => {
            groupAssignCount[g.code] = Object.keys(newAssignments).filter(k => k.endsWith(`__${g.code}`)).length;
        });

        const assignedSet = new Set<string>();

        // Processar empregados do mais versátil ao menos versátil
        for (const empInfo of sortedEmployees) {
            type CellOption = { cellKey: CellKey; stationId: string; slotIdx: number; groupCode: string; isOwnGroup: boolean; scarcity: number };
            const possibleCells: CellOption[] = [];

            for (const station of uniqueStations) {
                if (!empCanOperate(empInfo, station.id, station.name)) continue;
                for (const g of groups) {
                    for (let slotIdx = 0; slotIdx < station.slots; slotIdx++) {
                        const cellKey = makeCellKey(station.id, slotIdx, g.code);
                        if (newAssignments[cellKey]) continue;
                        possibleCells.push({
                            cellKey,
                            stationId: station.id,
                            slotIdx,
                            groupCode: g.code,
                            isOwnGroup: g.code === empInfo.group,
                            scarcity: stationScarcity[station.id],
                        });
                    }
                }
            }

            if (possibleCells.length === 0) continue;

            // Prioridade: próprio grupo → grupo com menos alocações → posto mais escasso
            possibleCells.sort((a, b) => {
                if (a.isOwnGroup !== b.isOwnGroup) return a.isOwnGroup ? -1 : 1;
                const countDiff = (groupAssignCount[a.groupCode] || 0) - (groupAssignCount[b.groupCode] || 0);
                if (countDiff !== 0) return countDiff;
                return a.scarcity - b.scarcity;
            });

            const best = possibleCells[0];
            newAssignments[best.cellKey] = empInfo.emp;
            assignedSet.add(empInfo.emp.id);
            usedIds.add(empInfo.emp.id);
            groupAssignCount[best.groupCode] = (groupAssignCount[best.groupCode] || 0) + 1;
        }

        allAvailable.forEach(({ emp, group }) => {
            if (!assignedSet.has(emp.id) && newExtras[group]) {
                newExtras[group].push(emp);
            }
        });

        setAssignments(newAssignments);
        setExtras(newExtras);
    };

    const handleRemoveAbsent = (empId: string) => {
        setAbsentEmployees(prev => prev.filter(e => e.id !== empId));
    };

    const handleOpenAbsent = () => {
        setModalTarget({ stationId: ABSENT_STATION_ID, stationName: 'Ausentes', slotIndex: 0, groupCode: 'ABSENT' });
        setSearch('');
    };

    const handleRemoveExtra = (groupCode: string, empId: string) => {
        setExtras(prev => {
            const list = (prev[groupCode] || []).filter(e => e.id !== empId);
            return { ...prev, [groupCode]: list };
        });
    };

    const handleOpenExtras = (groupCode: string) => {
        setModalTarget({ stationId: EXTRA_STATION_ID, stationName: 'Extra', slotIndex: 0, groupCode });
        setSearch('');
    };

    // ── Drag-and-Drop ──
    type DragSource = { emp: Employee; from: 'cell' | 'extra' | 'absent' | 'available'; cellKey?: string; groupCode?: string };
    const dragRef = useRef<DragSource | null>(null);
    const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
    const [draggingEmp, setDraggingEmp] = useState<Employee | null>(null);
    const [dragMode, setDragMode] = useState<'swap' | 'replace'>('swap');

    const hasKnowledgeForStation = useCallback((emp: Employee, stationId: string, stationName: string): boolean => {
        const knowledgeValues = new Set(
            (emp.history?.records || [])
                .filter(r => r.type === 'CONHECIMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                .map(r => r.value)
        );
        return knowledgeValues.has(stationId) || knowledgeValues.has(stationName);
    }, [todayStr]);

    const handleDragStart = (e: React.DragEvent, emp: Employee, from: DragSource['from'], cellKey?: string, groupCode?: string) => {
        dragRef.current = { emp, from, cellKey, groupCode };
        setDraggingEmp(emp);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', emp.id);
    };

    const handleDragEnd = () => {
        dragRef.current = null;
        setDragOverTarget(null);
        setDraggingEmp(null);
    };

    const handleCellDragOver = (e: React.DragEvent, stationId: string, stationName: string) => {
        if (!dragRef.current) return;
        if (stationId !== EXTRA_STATION_ID && stationId !== ABSENT_STATION_ID) {
            if (!hasKnowledgeForStation(dragRef.current.emp, stationId, stationName)) return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
    };

    const handleCellDragEnter = (e: React.DragEvent, targetKey: string, stationId: string, stationName: string) => {
        if (!dragRef.current) return;
        if (stationId !== EXTRA_STATION_ID && stationId !== ABSENT_STATION_ID) {
            if (!hasKnowledgeForStation(dragRef.current.emp, stationId, stationName)) return;
        }
        e.preventDefault();
        setDragOverTarget(targetKey);
    };

    const handleCellDragLeave = (e: React.DragEvent) => {
        const related = e.relatedTarget as Node | null;
        if (related && (e.currentTarget as Node).contains(related)) return;
        setDragOverTarget(null);
    };

    const removeFromSource = (src: DragSource) => {
        if (src.from === 'cell' && src.cellKey) {
            setAssignments(prev => { const next = { ...prev }; delete next[src.cellKey!]; return next; });
        } else if (src.from === 'extra' && src.groupCode) {
            setExtras(prev => ({ ...prev, [src.groupCode!]: (prev[src.groupCode!] || []).filter(e => e.id !== src.emp.id) }));
        } else if (src.from === 'absent') {
            setAbsentEmployees(prev => prev.filter(e => e.id !== src.emp.id));
        }
    };

    const handleDropOnCell = (e: React.DragEvent, stationId: string, stationName: string, slotIndex: number, groupCode: string) => {
        e.preventDefault();
        setDragOverTarget(null);
        const src = dragRef.current;
        if (!src) return;
        if (!hasKnowledgeForStation(src.emp, stationId, stationName)) return;

        const targetCellKey = makeCellKey(stationId, slotIndex, groupCode);
        if (src.from === 'cell' && src.cellKey === targetCellKey) return;

        const existing = assignments[targetCellKey];

        removeFromSource(src);

        if (existing) {
            if (dragMode === 'swap') {
                // Swap: try to put existing back in source position
                if (src.from === 'cell' && src.cellKey) {
                    const [srcStation, srcSlotStr, srcGroup] = src.cellKey.split('__');
                    const srcStationObj = workStations.find(s => s.id === srcStation);
                    const srcName = srcStationObj?.name || '';
                    if (hasKnowledgeForStation(existing, srcStation, srcName)) {
                        setAssignments(prev => ({ ...prev, [src.cellKey!]: existing, [targetCellKey]: src.emp }));
                    } else {
                        const existingGroup = getEmployeeGroup(existing);
                        setAssignments(prev => ({ ...prev, [targetCellKey]: src.emp }));
                        setExtras(prev => ({ ...prev, [existingGroup]: [...(prev[existingGroup] || []), existing] }));
                    }
                } else if (src.from === 'extra' && src.groupCode) {
                    // Swap extra with cell: existing goes to the extras group where source was
                    setAssignments(prev => ({ ...prev, [targetCellKey]: src.emp }));
                    setExtras(prev => ({ ...prev, [src.groupCode!]: [...(prev[src.groupCode!] || []), existing] }));
                } else {
                    const existingGroup = getEmployeeGroup(existing);
                    setAssignments(prev => ({ ...prev, [targetCellKey]: src.emp }));
                    setExtras(prev => ({ ...prev, [existingGroup]: [...(prev[existingGroup] || []), existing] }));
                }
            } else {
                // Replace: displaced employee goes back to available (removed from all)
                setAssignments(prev => ({ ...prev, [targetCellKey]: src.emp }));
            }
        } else {
            setAssignments(prev => ({ ...prev, [targetCellKey]: src.emp }));
        }
        dragRef.current = null;
    };

    const handleDropOnExtras = (e: React.DragEvent, groupCode: string) => {
        e.preventDefault();
        setDragOverTarget(null);
        const src = dragRef.current;
        if (!src) return;
        if (src.from === 'extra' && src.groupCode === groupCode) return;
        removeFromSource(src);
        setExtras(prev => ({ ...prev, [groupCode]: [...(prev[groupCode] || []), src.emp] }));
        dragRef.current = null;
    };

    const handleDropOnAbsent = (e: React.DragEvent) => {
        e.preventDefault();
        setDragOverTarget(null);
        const src = dragRef.current;
        if (!src) return;
        if (src.from === 'absent') return;
        removeFromSource(src);
        setAbsentEmployees(prev => [...prev, src.emp]);
        dragRef.current = null;
    };

    const handlePrint = () => {
        const admEl = admPrintRef.current;
        const el = printRef.current;
        if (!el && !admEl) return;
        const printWindow = window.open('', '_blank');
        if (!printWindow) return;
        printWindow.document.write(`
            <html><head><title>Draft Operacional</title>
            <style>
                @page { size: landscape; margin: 10mm; }
                body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; margin: 10px; }
                table { border-collapse: collapse; width: 100%; font-size: 11px; margin-bottom: 16px; }
                th, td { border: 1px solid #cbd5e1; padding: 3px 5px; text-align: center; vertical-align: middle; }
                th { background: #f1f5f9; font-weight: 700; text-transform: uppercase; font-size: 10px; }
                td:first-child, th:first-child { text-align: left; font-weight: 600; }
                h2 { font-size: 13px; margin: 0 0 6px 0; color: #1e293b; }

                /* Assigned cell: horizontal layout matching browser */
                .print-cell { display: flex; align-items: center; gap: 5px; padding: 2px 4px; border-radius: 6px; }
                .print-cell-green { background: #f0fdf4; border: 1px solid #bbf7d0; }
                .print-cell-amber { background: #fffbeb; border: 1px solid #fde68a; }
                .print-cell-blue { background: #eff6ff; border: 1px solid #bfdbfe; }
                .print-avatar { width: 24px; height: 24px; border-radius: 50%; object-fit: cover; flex-shrink: 0; }
                .print-avatar-fallback { width: 24px; height: 24px; border-radius: 50%; background: linear-gradient(135deg, #3b82f6, #1d4ed8); color: white; display: flex; align-items: center; justify-content: center; font-size: 8px; font-weight: 700; flex-shrink: 0; }
                .print-name { font-size: 10px; font-weight: 600; color: #334155; white-space: nowrap; flex: 1; text-align: left; }
                .print-badge { display: inline-block; padding: 1px 5px; border-radius: 8px; font-size: 8px; font-weight: 700; flex-shrink: 0; }
                .print-badge-G1 { background: #dcfce7; color: #15803d; }
                .print-badge-G2 { background: #ffedd5; color: #c2410c; }
                .print-badge-G3 { background: #f3e8ff; color: #7e22ce; }
                .print-badge-G4 { background: #cffafe; color: #0e7490; }
                .print-badge-G5 { background: #fce7f3; color: #be185d; }
                .print-badge-ADM { background: #f1f5f9; color: #475569; }

                /* Selo de proficiência no posto (mesmas cores de PROFICIENCY_INFO) */
                .print-prof { display: inline-block; padding: 0 3px; border-radius: 3px; border: 1px solid; font-size: 8px; font-weight: 700; flex-shrink: 0; }
                .print-prof-VB { background: #e2e8f0; color: #334155; border-color: #cbd5e1; }
                .print-prof-VE { background: #fef3c7; color: #92400e; border-color: #fcd34d; }
                .print-prof-VO { background: #e0f2fe; color: #075985; border-color: #7dd3fc; }
                .print-prof-VS { background: #d1fae5; color: #065f46; border-color: #6ee7b7; }
                .print-prof-VP { background: #ede9fe; color: #5b21b6; border-color: #c4b5fd; }
                .print-prof-NOVO { border: none; font-size: 10px; padding: 0; }
                .print-prof-sim { border-style: dashed; }

                /* Empty cell placeholder */
                .print-empty { color: #cbd5e1; font-size: 16px; }

                /* Group header dot */
                .print-dot { width: 16px; height: 16px; border-radius: 50%; display: inline-block; vertical-align: middle; }

                /* Constrain all images to avatar size */
                img { max-width: 24px !important; max-height: 24px !important; width: 24px !important; height: 24px !important; border-radius: 50%; object-fit: cover; }

                /* Hide SVG icons (but not radar charts), dashed borders, interactive elements */
                svg:not(.radar-svg) { display: none; }

                @media print {
                    body { margin: 0; }
                    @page { size: landscape; margin: 8mm; }
                }
            </style></head><body>
        `);

        // Build print-friendly HTML instead of copying innerHTML directly
        const buildTableHtml = (sourceEl: HTMLElement) => {
            const table = sourceEl.querySelector('table');
            if (!table) return '';
            const clone = table.cloneNode(true) as HTMLElement;

            // Remove buttons
            clone.querySelectorAll('button').forEach(b => b.remove());

            // Replace assigned cells with clean print layout
            clone.querySelectorAll('td').forEach(td => {
                const avatarContainers = td.querySelectorAll('.overflow-hidden');
                if (avatarContainers.length === 0) {
                    // Check if it's an empty dashed cell
                    const dashed = td.querySelector('[class*="border-dashed"]');
                    if (dashed) {
                        td.innerHTML = '<span class="print-empty">—</span>';
                    }
                    return;
                }

                // Detect compact extras cells: they use flex-wrap containers with multiple chip divs
                const flexWrapContainer = td.querySelector('[class*="flex-wrap"]');
                if (flexWrapContainer && avatarContainers.length > 1) {
                    // Compact extras: each direct child div with overflow-hidden is a chip
                    const chipDivs = flexWrapContainer.querySelectorAll(':scope > div');
                    const parts: string[] = [];
                    chipDivs.forEach(chip => {
                        const avatar = chip.querySelector('.overflow-hidden');
                        if (!avatar) return;
                        // Get the first span that has text (the name)
                        const spans = chip.querySelectorAll('span');
                        const nameSpan = Array.from(spans).find(s => s.textContent?.trim() && !s.className.includes('rounded-full'));
                        const name = nameSpan?.textContent?.trim() || '';
                        if (!name) return;

                        const img = avatar.querySelector('img') as HTMLImageElement | null;
                        let avatarHtml = '';
                        if (img) {
                            avatarHtml = '<img class="print-avatar" src="' + safeImageSrc(img.src) + '" alt="" />';
                        } else {
                            const fallbackDiv = avatar.querySelector('div');
                            const initials = fallbackDiv?.textContent?.trim() || name.substring(0, 2).toUpperCase();
                            avatarHtml = '<div class="print-avatar-fallback">' + escapeHtml(initials) + '</div>';
                        }

                        parts.push('<span class="print-cell" style="display:inline-flex;margin:1px 2px;">' + avatarHtml + '<span class="print-name">' + escapeHtml(name) + '</span></span>');
                    });
                    if (parts.length > 0) {
                        td.innerHTML = '<div style="display:flex;flex-wrap:wrap;gap:2px;">' + parts.join('') + '</div>';
                    } else {
                        td.innerHTML = '<span class="print-empty">—</span>';
                    }
                    return;
                }

                // Single avatar cell
                const avatarContainer = avatarContainers[0];

                // Extract data from the cell
                const parentDiv = (avatarContainer.closest('[class*="rounded-lg"]') || avatarContainer.parentElement) as HTMLElement;
                if (!parentDiv) return;

                const isGreen = parentDiv.className.includes('green');
                const isAmber = parentDiv.className.includes('amber');
                const isBlue = parentDiv.className.includes('blue');
                const cellClass = isGreen ? 'print-cell-green' : isAmber ? 'print-cell-amber' : isBlue ? 'print-cell-blue' : '';

                const img = avatarContainer.querySelector('img') as HTMLImageElement | null;
                const nameEl = parentDiv.querySelector('.truncate') as HTMLElement | null;
                const badgeEl = parentDiv.querySelector('[class*="rounded-full"]') as HTMLElement | null;

                // O selo de proficiência mora dentro do nome na tela: tira do texto
                // (senão sairia "VOLEANDRO") e desenha à parte
                const profEl = nameEl?.querySelector('[data-print-proficiency]');
                const profLevel = profEl?.getAttribute('data-print-proficiency') || '';
                // Simulação no Draft (🎓 treinamento, ⬆ VS): só esses dois valores passam
                const profSim = profEl?.getAttribute('data-print-simulado') || '';
                const simHtml = profSim === '🎓' || profSim === '⬆' ? profSim : '';
                profEl?.remove();
                const profHtml = profLevel === 'NOVO'
                    ? '<span class="print-prof print-prof-NOVO">' + simHtml + '🆕</span>'
                    : profLevel && isProficiencyLevel(profLevel)
                        ? '<span class="print-prof print-prof-' + profLevel + (simHtml ? ' print-prof-sim' : '') + '">' + simHtml + profLevel + '</span>'
                        : '';

                const name = nameEl?.textContent || '';
                const badgeText = badgeEl?.textContent?.trim() || '';
                const badgeClass = 'print-badge print-badge-' + badgeText;

                let avatarHtml = '';
                if (img) {
                    avatarHtml = '<img class="print-avatar" src="' + safeImageSrc(img.src) + '" alt="" />';
                } else {
                    const fallbackDiv = avatarContainer.querySelector('div');
                    const initials = fallbackDiv?.textContent?.trim() || name.substring(0, 2).toUpperCase();
                    avatarHtml = '<div class="print-avatar-fallback">' + escapeHtml(initials) + '</div>';
                }

                td.innerHTML = '<div class="print-cell ' + cellClass + '">' +
                    avatarHtml +
                    profHtml +
                    '<span class="print-name">' + escapeHtml(name) + '</span>' +
                    '<span class="' + escapeHtml(badgeClass) + '">' + escapeHtml(badgeText) + '</span>' +
                    '</div>';
            });

            // Replace group header dots
            clone.querySelectorAll('th').forEach(th => {
                const dot = th.querySelector('[class*="rounded-full"]') as HTMLElement;
                if (dot && !dot.textContent?.trim()) {
                    const bgClass = dot.className;
                    let color = '#94a3b8';
                    if (bgClass.includes('green')) color = '#22c55e';
                    else if (bgClass.includes('cyan')) color = '#06b6d4';
                    else if (bgClass.includes('orange')) color = '#f97316';
                    else if (bgClass.includes('purple')) color = '#a855f7';
                    else if (bgClass.includes('pink')) color = '#ec4899';
                    dot.outerHTML = '<span class="print-dot" style="background:' + color + '"></span>';
                }
            });

            return clone.outerHTML;
        };

        if (admEl && Object.keys(admAssignments).length > 0) {
            printWindow.document.write('<h2>Composição do Administrativo</h2>');
            printWindow.document.write(buildTableHtml(admEl));
        }
        if (el) {
            printWindow.document.write('<div style="page-break-before: always;"></div>');
            printWindow.document.write('<h2>Simulador de Composição de Grupo</h2>');
            printWindow.document.write(buildTableHtml(el));
        }

        // Radar Charts + Bar Charts per group
        if (totalAssignments > 0 && activeWorkStations.length >= 3) {
            printWindow.document.write('<div style="page-break-before: always;"></div>');
            printWindow.document.write('<h2>Visualização por Grupo</h2>');
            printWindow.document.write('<div style="display:flex;flex-wrap:wrap;justify-content:center;gap:6px;">');

            const size = 180;
            const center = size / 2;
            const radarRadius = 62;
            const angleSlice = (Math.PI * 2) / activeWorkStations.length;

            const showIdealPrint = radarOverlayMode === 'ideal';
            const idealPerStationPrint: Record<string, number> = {};
            if (showIdealPrint) {
                activeWorkStations.forEach(s => {
                    idealPerStationPrint[s.id] = (universeStationDistribution[s.id] || 0) / groups.length;
                });
            }

            const maxValue = Math.max(
                ...activeWorkStations.map(s => getStationEffectiveMin(s.id)),
                ...groups.flatMap(g => activeWorkStations.map(s => groupStationCounts[g.code]?.[s.id] || 0)),
                ...(showIdealPrint ? activeWorkStations.map(s => idealPerStationPrint[s.id] || 0) : []),
                1
            );
            const levels = Math.ceil(maxValue);

            const overlayColorPrint = showIdealPrint ? '#10b981' : '#f59e0b';
            const overlayFillPrint = showIdealPrint ? 'rgba(16,185,129,0.08)' : 'rgba(245,158,11,0.08)';

            const getCoords = (value: number, index: number) => {
                const r = (value / maxValue) * radarRadius;
                const angle = index * angleSlice - Math.PI / 2;
                return { x: center + r * Math.cos(angle), y: center + r * Math.sin(angle) };
            };

            groups.forEach(g => {
                const colorHex = getGroupColorHex(g.code);

                // Overlay polygon points (min or ideal)
                const overlayPoints = activeWorkStations.map((s, i) => {
                    const val = showIdealPrint ? (idealPerStationPrint[s.id] || 0) : getStationEffectiveMin(s.id);
                    const { x, y } = getCoords(val, i);
                    return `${x},${y}`;
                }).join(' ');

                // Assignment polygon points
                const assignPoints = activeWorkStations.map((s, i) => {
                    const val = groupStationCounts[g.code]?.[s.id] || 0;
                    const { x, y } = getCoords(val, i);
                    return `${x},${y}`;
                }).join(' ');

                const hasAny = activeWorkStations.some(s => (groupStationCounts[g.code]?.[s.id] || 0) > 0);

                let svg = `<svg class="radar-svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg" style="overflow:visible;">`;

                // Grid levels
                for (let i = 0; i < levels; i++) {
                    const r = (radarRadius / levels) * (i + 1);
                    svg += `<circle cx="${center}" cy="${center}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="0.5"/>`;
                }

                // Overlay polygon
                svg += `<polygon points="${overlayPoints}" fill="${overlayFillPrint}" stroke="${overlayColorPrint}" stroke-width="1" stroke-dasharray="3 2"/>`;

                // Assignment polygon
                if (hasAny) {
                    svg += `<polygon points="${assignPoints}" fill="${colorHex}30" stroke="${colorHex}" stroke-width="2"/>`;
                }

                // Axes, labels, dots
                activeWorkStations.forEach((s, i) => {
                    const angle = i * angleSlice - Math.PI / 2;
                    const x = center + radarRadius * Math.cos(angle);
                    const y = center + radarRadius * Math.sin(angle);
                    const labelX = center + (radarRadius + 18) * Math.cos(angle);
                    const labelY = center + (radarRadius + 18) * Math.sin(angle);

                    const cnt = groupStationCounts[g.code]?.[s.id] || 0;
                    const min = getStationEffectiveMin(s.id);
                    const overlayVal = showIdealPrint ? (idealPerStationPrint[s.id] || 0) : min;
                    const overlayLabel = showIdealPrint
                        ? (overlayVal % 1 === 0 ? overlayVal.toString() : overlayVal.toFixed(1))
                        : min.toString();
                    const isMet = showIdealPrint ? cnt >= overlayVal : cnt >= min;

                    svg += `<line x1="${center}" y1="${center}" x2="${x}" y2="${y}" stroke="#cbd5e1" stroke-width="0.5"/>`;
                    svg += `<text x="${labelX}" y="${labelY}" text-anchor="middle" dominant-baseline="middle" style="font-size:6px;font-weight:700;fill:#64748b;">${escapeHtml(s.name)}</text>`;
                    svg += `<text x="${labelX}" y="${labelY + 8}" text-anchor="middle" dominant-baseline="middle" style="font-size:7px;font-weight:800;fill:${isMet && cnt > 0 ? '#16a34a' : cnt > 0 ? '#d97706' : '#cbd5e1'};">${cnt}/${overlayLabel}</text>`;

                    if (cnt > 0) {
                        const { x: cx, y: cy } = getCoords(cnt, i);
                        svg += `<circle cx="${cx}" cy="${cy}" r="3" fill="${colorHex}" stroke="white" stroke-width="1.5"/>`;
                    }
                });

                // Bar chart for knowledge distribution — render as SVG rects below radar
                const dist = groupKnowledgeDistribution[g.code] || {};
                const barEntries = Object.entries(dist).map(([k, v]) => ({ count: Number(k), employees: v.count })).sort((a, b) => a.count - b.count);
                let barSectionHeight = 0;
                if (barEntries.length > 0) {
                    const barMaxH = 40;
                    const maxEmp = Math.max(...barEntries.map(e => e.employees), 1);
                    const barTopY = size + 6; // start below radar area
                    const barWidth = 12;
                    const barGap = 5;
                    const totalBarsWidth = barEntries.length * barWidth + (barEntries.length - 1) * barGap;
                    const barsStartX = center - totalBarsWidth / 2;
                    const labelH = 14; // space for title
                    const valueH = 12; // space for value label above bar
                    const countLabelH = 12; // space for count label below bar

                    // Separator line
                    svg += `<line x1="${center - 60}" y1="${barTopY}" x2="${center + 60}" y2="${barTopY}" stroke="#e2e8f0" stroke-width="1"/>`;

                    // Title
                    svg += `<text x="${center}" y="${barTopY + labelH}" text-anchor="middle" style="font-size:7px;font-weight:700;fill:#94a3b8;text-transform:uppercase;">CONHECIMENTOS POR OPERADOR</text>`;

                    const barsBaseY = barTopY + labelH + valueH + barMaxH; // bottom of bars

                    barEntries.forEach(({ count, employees: empCount }, idx) => {
                        const barH = Math.max((empCount / maxEmp) * barMaxH, 4);
                        const bx = barsStartX + idx * (barWidth + barGap);
                        const by = barsBaseY - barH;

                        // Value label (above bar)
                        svg += `<text x="${bx + barWidth / 2}" y="${by - 2}" text-anchor="middle" style="font-size:9px;font-weight:700;fill:#475569;">${empCount}</text>`;

                        // Bar rect
                        svg += `<rect x="${bx}" y="${by}" width="${barWidth}" height="${barH}" rx="2" fill="${colorHex}" opacity="0.7"/>`;

                        // Count label (below bar)
                        svg += `<text x="${bx + barWidth / 2}" y="${barsBaseY + countLabelH}" text-anchor="middle" style="font-size:9px;font-weight:700;fill:#94a3b8;">${count}</text>`;
                    });

                    barSectionHeight = labelH + valueH + barMaxH + countLabelH + 10; // total extra height
                }

                // Close SVG with extended height to include bar chart
                const totalSvgHeight = size + (barSectionHeight > 0 ? 10 + barSectionHeight : 0);
                // Replace the opening viewBox/height to include bar section
                svg = svg.replace(
                    `viewBox="0 0 ${size} ${size}"`,
                    `viewBox="0 0 ${size} ${totalSvgHeight}"`
                ).replace(
                    `height="${size}"`,
                    `height="${totalSvgHeight}"`
                );

                svg += '</svg>';

                printWindow.document.write(
                    '<div style="display:flex;flex-direction:column;align-items:center;min-width:140px;max-width:190px;">' +
                    '<div style="display:flex;align-items:center;gap:4px;margin-bottom:2px;">' +
                    '<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:' + colorHex + ';"></span>' +
                    '<span style="font-size:10px;font-weight:700;color:#334155;">' + escapeHtml(g.code) + '</span>' +
                    '</div>' +
                    svg +
                    '</div>'
                );
            });

            printWindow.document.write('</div>');

            // Universe Knowledge Distribution chart
            const { buckets, ideal, totalWithKnowledge, totalEmployees } = universeKnowledgeDistribution;
            const uEntries = Object.entries(buckets).map(([k, v]) => ({ count: Number(k), employees: v })).sort((a, b) => a.count - b.count);
            if (uEntries.length > 0) {
                const uMaxVal = Math.max(...uEntries.map(e => e.employees), ...Object.values(ideal), 1);
                const uBarMaxH = 100;
                const uBarWidth = 22;
                const uIdealBarWidth = 18;
                const uGroupWidth = uBarWidth + uIdealBarWidth + 4; // bar + ideal bar + gap
                const uGap = 16;
                const uTotalWidth = uEntries.length * uGroupWidth + (uEntries.length - 1) * uGap;
                const uSvgWidth = Math.max(uTotalWidth + 80, 400);
                const uSvgHeight = uBarMaxH + 80;
                const uCenterX = uSvgWidth / 2;
                const uStartX = uCenterX - uTotalWidth / 2;
                const uBarsBaseY = uBarMaxH + 30;

                let uSvg = `<svg class="radar-svg" width="${uSvgWidth}" height="${uSvgHeight}" viewBox="0 0 ${uSvgWidth} ${uSvgHeight}" xmlns="http://www.w3.org/2000/svg">`;

                // Title
                uSvg += `<text x="${uCenterX}" y="14" text-anchor="middle" style="font-size:10px;font-weight:700;fill:#94a3b8;text-transform:uppercase;">Conhecimentos por Operador — Universo</text>`;

                // Stats
                uSvg += `<text x="${uCenterX}" y="26" text-anchor="middle" style="font-size:8px;fill:#64748b;">Total: ${totalEmployees} | Com conhecimento: ${totalWithKnowledge} | Sem: ${totalEmployees - totalWithKnowledge}</text>`;

                uEntries.forEach(({ count, employees: empCount }, idx) => {
                    const barH = Math.max((empCount / uMaxVal) * uBarMaxH, 4);
                    const idealVal = ideal[count] || 0;
                    const idealH = idealVal > 0 ? Math.max((idealVal / uMaxVal) * uBarMaxH, 4) : 0;
                    const gx = uStartX + idx * (uGroupWidth + uGap);

                    // Real bar
                    const by = uBarsBaseY - barH;
                    uSvg += `<text x="${gx + uBarWidth / 2}" y="${by - 3}" text-anchor="middle" style="font-size:9px;font-weight:700;fill:#475569;">${empCount}</text>`;
                    uSvg += `<rect x="${gx}" y="${by}" width="${uBarWidth}" height="${barH}" rx="2" fill="#6366f1" opacity="0.75"/>`;

                    // Ideal bar
                    if (idealH > 0) {
                        const iy = uBarsBaseY - idealH;
                        const ix = gx + uBarWidth + 4;
                        uSvg += `<text x="${ix + uIdealBarWidth / 2}" y="${iy - 3}" text-anchor="middle" style="font-size:8px;font-weight:700;fill:#10b981;">${idealVal % 1 === 0 ? idealVal : idealVal.toFixed(1)}</text>`;
                        uSvg += `<rect x="${ix}" y="${iy}" width="${uIdealBarWidth}" height="${idealH}" rx="2" fill="#10b981" opacity="0.4"/>`;
                    }

                    // X-axis label
                    uSvg += `<text x="${gx + uGroupWidth / 2}" y="${uBarsBaseY + 14}" text-anchor="middle" style="font-size:9px;font-weight:700;fill:#64748b;">${count}</text>`;
                });

                // Legend
                uSvg += `<rect x="${uCenterX - 100}" y="${uSvgHeight - 16}" width="10" height="8" rx="1" fill="#6366f1" opacity="0.75"/>`;
                uSvg += `<text x="${uCenterX - 86}" y="${uSvgHeight - 9}" style="font-size:8px;fill:#64748b;">Real</text>`;
                uSvg += `<rect x="${uCenterX - 40}" y="${uSvgHeight - 16}" width="10" height="8" rx="1" fill="#10b981" opacity="0.4"/>`;
                uSvg += `<text x="${uCenterX - 26}" y="${uSvgHeight - 9}" style="font-size:8px;fill:#64748b;">Ideal (÷${groups.length})</text>`;

                uSvg += '</svg>';

                printWindow.document.write('<div style="margin-top:16px;text-align:center;">' + uSvg + '</div>');
            }

            // Workstation distribution chart for print
            const wsData = activeWorkStations.map(s => ({
                name: s.name,
                count: universeStationDistribution[s.id] || 0,
            }));

            if (wsData.length > 0) {
                const wsBarWidth = 22;
                const wsIdealBarWidth = 18;
                const wsGroupWidth = wsBarWidth + wsIdealBarWidth + 4;
                const wsGap = 12;
                const wsTotalWidth = wsData.length * wsGroupWidth + (wsData.length - 1) * wsGap;
                const wsSvgWidth = Math.max(wsTotalWidth + 80, 400);
                const wsBarMaxH = 100;
                const wsSvgHeight = wsBarMaxH + 100;
                const wsCenterX = wsSvgWidth / 2;
                const wsStartX = wsCenterX - wsTotalWidth / 2;
                const wsBarsBaseY = wsBarMaxH + 30;
                const wsIdealValues = wsData.map(d => d.count / groups.length);
                const wsMaxCount = Math.max(...wsData.map(d => d.count), ...wsIdealValues, 1);

                let wsSvg = `<svg class="radar-svg" width="${wsSvgWidth}" height="${wsSvgHeight}" viewBox="0 0 ${wsSvgWidth} ${wsSvgHeight}" xmlns="http://www.w3.org/2000/svg">`;
                wsSvg += `<text x="${wsCenterX}" y="14" text-anchor="middle" style="font-size:10px;font-weight:700;fill:#94a3b8;text-transform:uppercase;">Operadores por Posto de Trabalho</text>`;

                wsData.forEach(({ name, count }, idx) => {
                    const barH = Math.max((count / wsMaxCount) * wsBarMaxH, 4);
                    const idealVal = wsIdealValues[idx];
                    const idealH = idealVal > 0 ? Math.max((idealVal / wsMaxCount) * wsBarMaxH, 4) : 0;
                    const gx = wsStartX + idx * (wsGroupWidth + wsGap);

                    const by = wsBarsBaseY - barH;
                    wsSvg += `<text x="${gx + wsBarWidth / 2}" y="${by - 3}" text-anchor="middle" style="font-size:9px;font-weight:700;fill:#0369a1;">${count}</text>`;
                    wsSvg += `<rect x="${gx}" y="${by}" width="${wsBarWidth}" height="${barH}" rx="2" fill="#0ea5e9" opacity="0.75"/>`;

                    if (idealH > 0) {
                        const iy = wsBarsBaseY - idealH;
                        const ix = gx + wsBarWidth + 4;
                        const idealLabel = idealVal % 1 === 0 ? idealVal.toString() : idealVal.toFixed(1);
                        wsSvg += `<text x="${ix + wsIdealBarWidth / 2}" y="${iy - 3}" text-anchor="middle" style="font-size:8px;font-weight:700;fill:#059669;">${idealLabel}</text>`;
                        wsSvg += `<rect x="${ix}" y="${iy}" width="${wsIdealBarWidth}" height="${idealH}" rx="2" fill="#10b981" opacity="0.4"/>`;
                    }

                    // Station name
                    wsSvg += `<text x="${gx + wsGroupWidth / 2}" y="${wsBarsBaseY + 14}" text-anchor="middle" style="font-size:7px;font-weight:700;fill:#64748b;">${name}</text>`;
                });

                wsSvg += `<rect x="${wsCenterX - 120}" y="${wsSvgHeight - 16}" width="10" height="8" rx="1" fill="#0ea5e9" opacity="0.75"/>`;
                wsSvg += `<text x="${wsCenterX - 106}" y="${wsSvgHeight - 9}" style="font-size:8px;fill:#64748b;">Operadores</text>`;
                wsSvg += `<rect x="${wsCenterX - 30}" y="${wsSvgHeight - 16}" width="10" height="8" rx="1" fill="#10b981" opacity="0.4"/>`;
                wsSvg += `<text x="${wsCenterX - 16}" y="${wsSvgHeight - 9}" style="font-size:8px;fill:#64748b;">Ideal por grupo (÷${groups.length})</text>`;

                wsSvg += '</svg>';
                printWindow.document.write('<div style="margin-top:16px;text-align:center;">' + wsSvg + '</div>');
            }

            // === Estatísticas por Grupo table ===
            {
                const stationIds = new Set(activeWorkStations.map(s => s.id));
                const stationNames = new Set(activeWorkStations.map(s => s.name));

                const groupEmpSets: Record<string, Set<string>> = {};
                groups.forEach(g => { groupEmpSets[g.code] = new Set(); });
                Object.entries(assignments).forEach(([key, emp]) => {
                    const [, , gc] = key.split('__');
                    if (groupEmpSets[gc]) groupEmpSets[gc].add(emp.id);
                });
                Object.entries(extras).forEach(([gc, list]) => {
                    if (groupEmpSets[gc]) list.forEach(emp => groupEmpSets[gc].add(emp.id));
                });

                const allGroupOperatorIds = new Set<string>();
                groups.forEach(g => groupEmpSets[g.code].forEach(id => allGroupOperatorIds.add(id)));
                const totalOperatorsAll = allGroupOperatorIds.size;
                const idealOperators = totalOperatorsAll / groups.length;

                const groupStats = groups.map(g => {
                    const empIds = groupEmpSets[g.code];
                    const operatorCount = empIds.size;
                    let totalKnowledge = 0;
                    let totalTraining = 0;
                    const stationCoverage: Record<string, number> = {};
                    activeWorkStations.forEach(s => { stationCoverage[s.id] = 0; });

                    empIds.forEach(empId => {
                        const emp = employees.find(e => e.id === empId);
                        if (!emp) return;
                        const records = emp.history?.records || [];
                        const knowledgeValues = new Set<string>();
                        records
                            .filter(r => r.type === 'CONHECIMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                            .filter(r => stationIds.has(r.value) || stationNames.has(r.value))
                            .forEach(r => knowledgeValues.add(r.value));
                        totalKnowledge += knowledgeValues.size;

                        const trainingValues = new Set<string>();
                        records
                            .filter(r => r.type === 'TREINAMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                            .filter(r => stationIds.has(r.value) || stationNames.has(r.value))
                            .filter(r => !knowledgeValues.has(r.value))
                            .forEach(r => trainingValues.add(r.value));
                        totalTraining += trainingValues.size;

                        activeWorkStations.forEach(s => {
                            if (knowledgeValues.has(s.id) || knowledgeValues.has(s.name)) {
                                stationCoverage[s.id]++;
                            }
                        });
                    });

                    const avgKnowledge = operatorCount > 0 ? totalKnowledge / operatorCount : 0;
                    const stationsFullyCovered = activeWorkStations.filter(s => stationCoverage[s.id] >= getStationEffectiveMin(s.id)).length;
                    const coveragePercent = activeWorkStations.length > 0 ? (stationsFullyCovered / activeWorkStations.length) * 100 : 0;

                    return { code: g.code, operatorCount, totalKnowledge, totalTraining, avgKnowledge, stationsFullyCovered, coveragePercent, stationCoverage };
                });

                const totalKnowledgeAll = groupStats.reduce((s, g) => s + g.totalKnowledge, 0);
                const idealKnowledge = totalKnowledgeAll / groups.length;
                const totalTrainingAll = groupStats.reduce((s, g) => s + g.totalTraining, 0);
                const idealTraining = totalTrainingAll / groups.length;
                const avgKnowledgeAll = totalOperatorsAll > 0 ? totalKnowledgeAll / totalOperatorsAll : 0;

                const fmtDelta = (value: number, ideal: number, dec = 1) => {
                    const delta = value - ideal;
                    if (Math.abs(delta) < 0.05) return '<span style="color:#94a3b8;font-size:10px;margin-left:3px;">(=)</span>';
                    const color = delta > 0 ? '#16a34a' : '#ef4444';
                    return `<span style="color:${color};font-size:10px;font-weight:700;margin-left:3px;">(${delta > 0 ? '+' : ''}${delta.toFixed(dec)})</span>`;
                };

                const groupColorHexes: Record<string, string> = {};
                groups.forEach(g => { groupColorHexes[g.code] = getGroupColorHex(g.code); });

                let statsHtml = '<div style="page-break-before:always;"></div>';
                statsHtml += '<h2>Estatísticas por Grupo</h2>';
                statsHtml += '<table><thead><tr>';
                statsHtml += '<th style="text-align:left;">Indicador</th>';
                statsHtml += '<th style="background:#fffbeb;">Ideal (média)</th>';
                groups.forEach(g => {
                    statsHtml += `<th><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${groupColorHexes[g.code]};vertical-align:middle;margin-right:4px;"></span>${g.code}</th>`;
                });
                statsHtml += '</tr></thead><tbody>';

                // Row: Operadores
                statsHtml += '<tr><td style="text-align:left;font-weight:600;">Operadores</td>';
                statsHtml += `<td style="background:#fffbeb50;">${idealOperators.toFixed(1)}</td>`;
                groupStats.forEach(g => { statsHtml += `<td><strong>${g.operatorCount}</strong> ${fmtDelta(g.operatorCount, idealOperators)}</td>`; });
                statsHtml += '</tr>';

                // Row: Total de conhecimentos
                statsHtml += '<tr><td style="text-align:left;font-weight:600;">Total de conhecimentos</td>';
                statsHtml += `<td style="background:#fffbeb50;">${idealKnowledge.toFixed(1)}</td>`;
                groupStats.forEach(g => { statsHtml += `<td><strong>${g.totalKnowledge}</strong> ${fmtDelta(g.totalKnowledge, idealKnowledge)}</td>`; });
                statsHtml += '</tr>';

                // Row: Média de conhecimentos / operador
                statsHtml += '<tr><td style="text-align:left;font-weight:600;">Média de conhecimentos / operador</td>';
                statsHtml += `<td style="background:#fffbeb50;">${avgKnowledgeAll.toFixed(1)}</td>`;
                groupStats.forEach(g => { statsHtml += `<td><strong>${g.avgKnowledge.toFixed(1)}</strong> ${fmtDelta(g.avgKnowledge, avgKnowledgeAll)}</td>`; });
                statsHtml += '</tr>';

                // Row: Treinamentos em andamento
                statsHtml += '<tr><td style="text-align:left;font-weight:600;">Treinamentos em andamento</td>';
                statsHtml += `<td style="background:#fffbeb50;">${idealTraining.toFixed(1)}</td>`;
                groupStats.forEach(g => { statsHtml += `<td><strong>${g.totalTraining}</strong> ${fmtDelta(g.totalTraining, idealTraining)}</td>`; });
                statsHtml += '</tr>';

                // Row: Postos com mínimo atendido
                statsHtml += '<tr><td style="text-align:left;font-weight:600;">Postos com mínimo atendido</td>';
                statsHtml += `<td style="background:#fffbeb50;">${activeWorkStations.length}</td>`;
                groupStats.forEach(g => {
                    statsHtml += `<td><strong style="color:${g.stationsFullyCovered === activeWorkStations.length ? '#16a34a' : '#ef4444'};">${g.stationsFullyCovered}/${activeWorkStations.length}</strong> <span style="color:#94a3b8;font-size:10px;">(${g.coveragePercent.toFixed(0)}%)</span></td>`;
                });
                statsHtml += '</tr>';

                // Separator: Operadores por posto
                statsHtml += `<tr style="background:#f8fafc;"><td colspan="${2 + groups.length}" style="text-align:left;font-size:10px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.05em;">Operadores por posto</td></tr>`;

                // Per-station rows (active stations only)
                activeWorkStations.forEach(s => {
                    const minOp = getStationEffectiveMin(s.id);
                    const totalForStation = groupStats.reduce((sum, g) => sum + g.stationCoverage[s.id], 0);
                    const idealForStation = totalForStation / groups.length;
                    statsHtml += `<tr><td style="text-align:left;padding-left:20px;">${s.name} <span style="color:#94a3b8;font-size:10px;">(mín. ${minOp})</span></td>`;
                    statsHtml += `<td style="background:#fffbeb50;">${idealForStation.toFixed(1)}</td>`;
                    groupStats.forEach(g => {
                        const val = g.stationCoverage[s.id];
                        statsHtml += `<td><strong style="color:${val >= minOp ? '#1e293b' : '#ef4444'};">${val}</strong> ${fmtDelta(val, idealForStation)}</td>`;
                    });
                    statsHtml += '</tr>';
                });

                statsHtml += '</tbody></table>';
                printWindow.document.write(statsHtml);
            }
        }

        printWindow.document.write('</body></html>');
        printWindow.document.close();
        printWindow.onload = () => { printWindow.print(); };
    };

    // Filtered employees in modal
    const modalEmployees = useMemo(() => {
        if (!modalTarget) return [];
        if (modalTarget.stationId === ABSENT_STATION_ID) {
            // For absents: show employees with active medical leave (AUSENCIA without endDate), prioritize those
            const eligible = activeEmployeesWithGroup
                .filter(({ emp }) => !assignedEmployeeIds.has(emp.id))
                .map(({ emp, group }) => {
                    const hasOpenLeave = (emp.history?.records || []).some(r =>
                        r.type === 'AUSENCIA' && r.startDate <= todayStr && !r.endDate
                    );
                    return { emp, group, hasOpenLeave };
                });
            eligible.sort((a, b) => {
                if (a.hasOpenLeave && !b.hasOpenLeave) return -1;
                if (!a.hasOpenLeave && b.hasOpenLeave) return 1;
                return a.emp.shortName.localeCompare(b.emp.shortName);
            });
            const mapped = eligible.map(({ emp, group }) => ({ emp, group }));
            if (!search.trim()) return mapped;
            const term = search.toLowerCase();
            return mapped.filter(({ emp }) =>
                emp.shortName.toLowerCase().includes(term) ||
                emp.name.toLowerCase().includes(term) ||
                emp.matricula?.toLowerCase().includes(term)
            );
        }
        if (modalTarget.stationId === EXTRA_STATION_ID) {
            // For extras: show all unassigned employees, own group first
            const eligible = activeEmployeesWithGroup
                .filter(({ emp }) => !assignedEmployeeIds.has(emp.id))
                .map(({ emp, group }) => ({ emp, group }));
            eligible.sort((a, b) => {
                if (a.group === modalTarget.groupCode && b.group !== modalTarget.groupCode) return -1;
                if (a.group !== modalTarget.groupCode && b.group === modalTarget.groupCode) return 1;
                return a.emp.shortName.localeCompare(b.emp.shortName);
            });
            if (!search.trim()) return eligible;
            const term = search.toLowerCase();
            return eligible.filter(({ emp }) =>
                emp.shortName.toLowerCase().includes(term) ||
                emp.name.toLowerCase().includes(term) ||
                emp.matricula?.toLowerCase().includes(term)
            );
        }
        if (modalTarget.stationId === EXTRA_ADM_STATION_ID) {
            // For admin extras: show all unassigned employees, ADM group first
            const eligible = activeEmployeesWithGroup
                .filter(({ emp }) => !assignedEmployeeIds.has(emp.id))
                .map(({ emp, group }) => ({ emp, group }));
            eligible.sort((a, b) => {
                if (a.group === 'ADM' && b.group !== 'ADM') return -1;
                if (a.group !== 'ADM' && b.group === 'ADM') return 1;
                return a.emp.shortName.localeCompare(b.emp.shortName);
            });
            if (!search.trim()) return eligible;
            const term = search.toLowerCase();
            return eligible.filter(({ emp }) =>
                emp.shortName.toLowerCase().includes(term) ||
                emp.name.toLowerCase().includes(term) ||
                emp.matricula?.toLowerCase().includes(term)
            );
        }
        if (modalTarget.groupCode === 'ADM') {
            // For admin stations: show all unassigned employees, no knowledge filter
            const eligible = activeEmployeesWithGroup
                .filter(({ emp }) => !assignedEmployeeIds.has(emp.id))
                .map(({ emp, group }) => ({ emp, group }));
            eligible.sort((a, b) => {
                if (a.group === 'ADM' && b.group !== 'ADM') return -1;
                if (a.group !== 'ADM' && b.group === 'ADM') return 1;
                return a.emp.shortName.localeCompare(b.emp.shortName);
            });
            if (!search.trim()) return eligible;
            const term = search.toLowerCase();
            return eligible.filter(({ emp }) =>
                emp.shortName.toLowerCase().includes(term) ||
                emp.name.toLowerCase().includes(term) ||
                emp.matricula?.toLowerCase().includes(term)
            );
        }
        const eligible = getEligibleEmployees(modalTarget.stationId, modalTarget.stationName, modalTarget.groupCode);
        if (!search.trim()) return eligible;
        const term = search.toLowerCase();
        return eligible.filter(({ emp }) =>
            emp.shortName.toLowerCase().includes(term) ||
            emp.name.toLowerCase().includes(term) ||
            emp.matricula?.toLowerCase().includes(term)
        );
    }, [modalTarget, getEligibleEmployees, search, activeEmployeesWithGroup, assignedEmployeeIds]);

    const totalAssignments = Object.keys(assignments).length + Object.values(extras).reduce((s, l) => s + l.length, 0) + Object.keys(admAssignments).length + admExtras.length + absentEmployees.length;

    // Employees with active medical leave (AUSENCIA without endDate)
    const medicalLeaveEmployees = useMemo(() => {
        return activeEmployeesWithGroup.filter(({ emp }) => {
            if (assignedEmployeeIds.has(emp.id)) return false;
            const records = emp.history?.records || [];
            return records.some(r =>
                r.type === 'AUSENCIA' &&
                r.startDate <= todayStr &&
                !r.endDate
            );
        });
    }, [activeEmployeesWithGroup, assignedEmployeeIds, todayStr]);

    // Per-group knowledge counts per station (for radar charts)
    // Counts ALL knowledge of employees assigned to each group, not just assignment position
    const groupStationCounts = useMemo(() => {
        const counts: Record<string, Record<string, number>> = {};
        groups.forEach(g => {
            counts[g.code] = {};
            workStations.forEach(s => {
                counts[g.code][s.id] = 0;
            });
        });

        // Collect all assigned employees per group
        const groupEmployees: Record<string, Set<string>> = {};
        groups.forEach(g => { groupEmployees[g.code] = new Set(); });

        Object.entries(assignments).forEach(([key, emp]) => {
            const [, , groupCode] = key.split('__');
            if (groupEmployees[groupCode]) {
                groupEmployees[groupCode].add(emp.id);
            }
        });

        // Also count extras
        Object.entries(extras).forEach(([groupCode, list]) => {
            if (groupEmployees[groupCode]) {
                list.forEach(emp => groupEmployees[groupCode].add(emp.id));
            }
        });

        // For each group, count knowledge across all stations for all assigned employees
        groups.forEach(g => {
            const empIds = groupEmployees[g.code];
            empIds.forEach(empId => {
                const emp = employees.find(e => e.id === empId);
                if (!emp) return;
                const records = emp.history?.records || [];
                const knowledgeValues = new Set(
                    records
                        .filter(r => r.type === 'CONHECIMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                        .map(r => r.value)
                );
                workStations.forEach(s => {
                    if (knowledgeValues.has(s.id) || knowledgeValues.has(s.name)) {
                        counts[g.code][s.id]++;
                    }
                });
            });
        });

        return counts;
    }, [assignments, extras, employees, groups, workStations, todayStr]);

    // Same as groupStationCounts but always includes training — used only for scale calculation
    // so that toggling the Draft's "Treinamento" switch does not change the radar axis scale.
    const groupStationCountsWithTraining = useMemo(() => {
        const counts: Record<string, Record<string, number>> = {};
        groups.forEach(g => {
            counts[g.code] = {};
            workStations.forEach(s => {
                counts[g.code][s.id] = 0;
            });
        });

        const groupEmployees: Record<string, Set<string>> = {};
        groups.forEach(g => { groupEmployees[g.code] = new Set(); });

        Object.entries(assignments).forEach(([key, emp]) => {
            const [, , groupCode] = key.split('__');
            if (groupEmployees[groupCode]) groupEmployees[groupCode].add(emp.id);
        });
        Object.entries(extras).forEach(([groupCode, list]) => {
            if (groupEmployees[groupCode]) list.forEach(emp => groupEmployees[groupCode].add(emp.id));
        });

        groups.forEach(g => {
            const empIds = groupEmployees[g.code];
            empIds.forEach(empId => {
                const emp = employees.find(e => e.id === empId);
                if (!emp) return;
                const records = emp.history?.records || [];
                const knowledgeValues = new Set(
                    records
                        .filter(r => r.type === 'CONHECIMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                        .map(r => r.value)
                );
                records
                    .filter(r => r.type === 'TREINAMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                    .forEach(r => knowledgeValues.add(r.value));
                workStations.forEach(s => {
                    if (knowledgeValues.has(s.id) || knowledgeValues.has(s.name)) {
                        counts[g.code][s.id]++;
                    }
                });
            });
        });

        return counts;
    }, [assignments, extras, employees, groups, workStations, todayStr]);

    // Per-group knowledge distribution: how many employees have N distinct knowledges
    // Also stores employee details for drill-down
    const groupKnowledgeDistribution = useMemo(() => {
        const dist: Record<string, Record<number, { count: number; empDetails: { emp: Employee; knowledges: { name: string; isTraining: boolean }[] }[] }>> = {};
        const groupEmployeeIds: Record<string, Set<string>> = {};
        groups.forEach(g => { groupEmployeeIds[g.code] = new Set(); });

        Object.entries(assignments).forEach(([key, emp]) => {
            const [, , groupCode] = key.split('__');
            if (groupEmployeeIds[groupCode]) groupEmployeeIds[groupCode].add(emp.id);
        });
        Object.entries(extras).forEach(([groupCode, list]) => {
            if (groupEmployeeIds[groupCode]) list.forEach(emp => groupEmployeeIds[groupCode].add(emp.id));
        });

        const stationNames = new Set(workStations.map(s => s.name));
        const stationIds = new Set(workStations.map(s => s.id));
        const stationNameById = new Map(workStations.map(s => [s.id, s.name]));

        groups.forEach(g => {
            const buckets: Record<number, { count: number; empDetails: { emp: Employee; knowledges: { name: string; isTraining: boolean }[] }[] }> = {};
            groupEmployeeIds[g.code].forEach(empId => {
                const emp = employees.find(e => e.id === empId);
                if (!emp) return;
                const records = emp.history?.records || [];
                // Active CONHECIMENTO records for this sector's stations
                const conhecimentos = records
                    .filter(r => r.type === 'CONHECIMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                    .filter(r => stationIds.has(r.value) || stationNames.has(r.value));
                // Active TREINAMENTO records for this sector's stations
                const treinamentos = records
                    .filter(r => r.type === 'TREINAMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                    .filter(r => stationIds.has(r.value) || stationNames.has(r.value));

                const knowledgeMap = new Map<string, boolean>(); // stationName -> isTraining
                conhecimentos.forEach(r => {
                    const name = stationNameById.get(r.value) || r.value;
                    knowledgeMap.set(name, false);
                });

                const n = knowledgeMap.size;
                if (n > 0) {
                    if (!buckets[n]) buckets[n] = { count: 0, empDetails: [] };
                    buckets[n].count++;
                    const knowledges = Array.from(knowledgeMap.entries())
                        .map(([name, isTraining]) => ({ name, isTraining }))
                        .sort((a, b) => a.name.localeCompare(b.name));
                    buckets[n].empDetails.push({ emp, knowledges });
                }
            });
            dist[g.code] = buckets;
        });
        return dist;
    }, [assignments, extras, employees, groups, workStations, todayStr]);

    // IDs of employees consumed by admin allocation (admAssignments + admExtras)
    const admConsumedIds = useMemo(() => {
        const ids = new Set<string>();
        Object.values(admAssignments).forEach(e => ids.add(e.id));
        admExtras.forEach(e => ids.add(e.id));
        return ids;
    }, [admAssignments, admExtras]);

    // Universe knowledge distribution: across all (or shift-only) employees
    const universeKnowledgeDistribution = useMemo(() => {
        const stationNames = new Set(activeWorkStations.map(s => s.name));
        const stationIds = new Set(activeWorkStations.map(s => s.id));
        const stationNameById = new Map(activeWorkStations.map(s => [s.id, s.name]));

        const filteredEmps = universeShiftOnly
            ? activeEmployeesWithGroup.filter(({ emp }) => !admConsumedIds.has(emp.id))
            : activeEmployeesWithGroup;

        const buckets: Record<number, number> = {};
        let totalWithKnowledge = 0;
        let totalTrainingRecords = 0;

        filteredEmps.forEach(({ emp }) => {
            const records = emp.history?.records || [];
            const knowledgeSet = new Set<string>();

            records
                .filter(r => r.type === 'CONHECIMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                .filter(r => stationIds.has(r.value) || stationNames.has(r.value))
                .forEach(r => {
                    knowledgeSet.add(stationNameById.get(r.value) || r.value);
                });

            const confirmedCount = knowledgeSet.size;

            // Count training records (not already covered by knowledge)
            const trainingOnly = records
                .filter(r => r.type === 'TREINAMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                .filter(r => stationIds.has(r.value) || stationNames.has(r.value))
                .filter(r => {
                    const name = stationNameById.get(r.value) || r.value;
                    return !knowledgeSet.has(name);
                });
            totalTrainingRecords += trainingOnly.length;


            const n = knowledgeSet.size;
            if (n > 0) {
                buckets[n] = (buckets[n] || 0) + 1;
                totalWithKnowledge++;
            }
        });

        // Compute ideal per group: for equalization, each group should get total/numGroups
        const numGroups = groups.length;
        const ideal: Record<number, number> = {};
        Object.entries(buckets).forEach(([k, v]) => {
            ideal[Number(k)] = numGroups > 0 ? Math.round((v / numGroups) * 10) / 10 : 0;
        });

        return { buckets, ideal, totalWithKnowledge, totalEmployees: filteredEmps.length, totalTrainingRecords };
    }, [activeEmployeesWithGroup, activeWorkStations, todayStr, universeShiftOnly, groups, admConsumedIds]);

    // Universe workstation distribution: how many operators can work each station
    const universeStationDistribution = useMemo(() => {
        const stationNames = new Set(activeWorkStations.map(s => s.name));
        const stationIds = new Set(activeWorkStations.map(s => s.id));
        const stationNameById = new Map(activeWorkStations.map(s => [s.id, s.name]));

        const filteredEmps = universeShiftOnly
            ? activeEmployeesWithGroup.filter(({ emp }) => !admConsumedIds.has(emp.id))
            : activeEmployeesWithGroup;

        const stationCounts: Record<string, number> = {};
        activeWorkStations.forEach(s => { stationCounts[s.id] = 0; });

        filteredEmps.forEach(({ emp }) => {
            const records = emp.history?.records || [];
            const knownStations = new Set<string>();

            records
                .filter(r => r.type === 'CONHECIMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                .filter(r => stationIds.has(r.value) || stationNames.has(r.value))
                .forEach(r => {
                    const name = stationNameById.get(r.value) || r.value;
                    knownStations.add(name);
                });


            activeWorkStations.forEach(s => {
                if (knownStations.has(s.name) || knownStations.has(s.id)) {
                    stationCounts[s.id]++;
                }
            });
        });

        return stationCounts;
    }, [activeEmployeesWithGroup, activeWorkStations, todayStr, universeShiftOnly, admConsumedIds]);

    // Compute hex colors from actual Tailwind classes via DOM
    const groupColorHexMap = useMemo(() => {
        const map: Record<string, string> = {};
        shiftGroups.forEach(g => {
            if (!g.color) return;
            const temp = document.createElement('div');
            temp.className = g.color;
            temp.style.display = 'none';
            document.body.appendChild(temp);
            const computed = getComputedStyle(temp).backgroundColor;
            document.body.removeChild(temp);
            const match = computed.match(/\d+/g);
            if (match && match.length >= 3) {
                map[g.code] = '#' + match.slice(0, 3).map(n => parseInt(n).toString(16).padStart(2, '0')).join('');
            }
        });
        return map;
    }, [shiftGroups]);

    const getGroupColorHex = useCallback((code: string): string => {
        return groupColorHexMap[code] || '#3b82f6';
    }, [groupColorHexMap]);

    // Força de recomposição por grupo (só com a seção aberta). Membros = células
    // do grupo + Extras; vagas = as do Draft. Posto com treinamento 0 dispensa
    // conhecimento, como na alocação automática da Escala Diária.
    // Com a regra do experiente: mesma condição da alocação automática — posto de
    // 2+ vagas com exigência de anos > 0 precisa de um experiente (VS/VP).
    // Ligada por padrão: é a regra da Escala Diária, e sem ela a análise
    // superestima a força de um grupo com poucos experientes.
    const [resilienceRequireExperienced, setResilienceRequireExperienced] = useState(true);
    // Sempre calculado (é barato): o cabeçalho mostra a média mesmo com a seção
    // fechada. A análise detalhada, essa sim, só com a seção aberta.
    // Um empregado como membro da conta de força: o que sabe e onde é experiente.
    // Também mede quem ainda está em Disponíveis (impacto de entrar num grupo).
    const membroDeResiliencia = useCallback((snapshot: Employee): MembroResiliencia => {
        const anosExigidos = (s: WorkStation) => (s as WorkStationWithConfig).requiredExperienceYears ?? 3;
        const emp = employeesById.get(snapshot.id) ?? snapshot;
        const sabe = new Set(activeWorkStations.filter(s => (s as WorkStationWithConfig).trainingDurationHours === 0).map(s => s.id));
        activeWorkStations.forEach(s => { if (hasKnowledgeForStationFull(emp, s.id, s.name)) sabe.add(s.id); });
        const experienteEm = new Set(
            resilienceRequireExperienced
                ? activeWorkStations.filter(s => isEmployeeExperiencedAtStation(emp, s.name, anosExigidos(s), todayStr)).map(s => s.id)
                : []
        );
        return { id: emp.id, nome: emp.shortName, sabe, experienteEm };
    }, [resilienceRequireExperienced, activeWorkStations, employeesById, hasKnowledgeForStationFull, todayStr]);

    const resilienceInputs = useMemo(() => {
        if (groups.length === 0) return null;
        const anosExigidos = (s: WorkStation) => (s as WorkStationWithConfig).requiredExperienceYears ?? 3;
        const postos: PostoResiliencia[] = activeWorkStations.map(s => {
            const vagas = getStationEffectiveMin(s.id);
            return {
                stationId: s.id,
                stationName: s.name,
                vagas,
                exigeExperiente: resilienceRequireExperienced && vagas > 1 && anosExigidos(s) > 0,
            };
        });
        const porGrupo: { code: string; pessoas: Employee[]; membros: MembroResiliencia[] }[] = groups.map(g => {
            const pessoas = new Map<string, Employee>();
            Object.entries(assignments).forEach(([key, emp]) => { if (key.endsWith(`__${g.code}`)) pessoas.set(emp.id, emp); });
            (extras[g.code] || []).forEach(emp => pessoas.set(emp.id, emp));

            const membros: MembroResiliencia[] = [...pessoas.values()].map(membroDeResiliencia);
            return { code: g.code, pessoas: [...pessoas.values()], membros };
        });
        return { postos, porGrupo };
    }, [resilienceRequireExperienced, activeWorkStations, getStationEffectiveMin, groups, assignments, extras, membroDeResiliencia]);

    // ── Impacto de uma pessoa (clique num Disponível) e candidatos ao ADM ──
    // Calculados só com o modal aberto.
    const [impactoAlvo, setImpactoAlvo] = useState<Employee | null>(null);
    // Onde a pessoa está no Draft quando o modal abre (ADM, Ausente…); vazio = Disponíveis.
    const [impactoOrigem, setImpactoOrigem] = useState<string | undefined>(undefined);
    const abrirImpacto = (emp: Employee, origem?: string) => { setImpactoAlvo(emp); setImpactoOrigem(origem); };
    // Chave do modal: conta os treinamentos em andamento DESTA pessoa como
    // conhecimento (VO — treinamento não torna experiente). Independe da chave
    // Treinamento da grade, que conclui os de todo mundo.
    const [impactoComTreinamento, setImpactoComTreinamento] = useState(false);
    const conhecimentosDoAlvo = useMemo(() => {
        if (!impactoAlvo) return null;
        const emp = employeesById.get(impactoAlvo.id) ?? impactoAlvo;
        return activeWorkStations.flatMap(s => {
            if (hasKnowledgeForStationFull(emp, s.id, s.name)) {
                const nivel = emp.proficiency === undefined ? undefined : getProficiencyLevel(emp, s.name, todayStr) ?? undefined;
                return [{ stationId: s.id, posto: s.name, nivel, simulado: isSimulatedKnowledge(emp.id, s.id), treinamento: false }];
            }
            if (hasTrainingForStation(emp, s.id, s.name)) return [{ stationId: s.id, posto: s.name, treinamento: true }];
            return [];
        });
    }, [impactoAlvo, employeesById, activeWorkStations, hasKnowledgeForStationFull, hasTrainingForStation, isSimulatedKnowledge, todayStr]);
    const impactosDoAlvo = useMemo(() => {
        if (!impactoAlvo || !resilienceInputs || !conhecimentosDoAlvo) return null;
        const base = membroDeResiliencia(impactoAlvo);
        const treinando = impactoComTreinamento ? conhecimentosDoAlvo.filter(c => c.treinamento).map(c => c.stationId) : [];
        const membro = treinando.length > 0 ? { ...base, sabe: new Set([...base.sabe, ...treinando]) } : base;
        return impactoDeEntrada(resilienceInputs.postos, resilienceInputs.porGrupo, membro);
    }, [impactoAlvo, resilienceInputs, membroDeResiliencia, conhecimentosDoAlvo, impactoComTreinamento]);

    const [showCandidatosAdm, setShowCandidatosAdm] = useState(false);
    const candidatosAdm = useMemo(() => {
        if (!showCandidatosAdm || !resilienceInputs) return null;
        return candidatosAoAdm(resilienceInputs.postos, resilienceInputs.porGrupo);
    }, [showCandidatosAdm, resilienceInputs]);

    const handleAdicionarExtraDoImpacto = (grupo: string) => {
        if (!impactoAlvo) return;
        const emp = impactoAlvo;
        // Quem estava no ADM ou em Ausentes sai de lá: a pessoa está num lugar só.
        setAdmAssignments(prev => {
            const next = { ...prev };
            Object.entries(prev).forEach(([key, e]) => { if (e.id === emp.id) delete next[key]; });
            return next;
        });
        setAdmExtras(prev => prev.filter(e => e.id !== emp.id));
        setAbsentEmployees(prev => prev.filter(e => e.id !== emp.id));
        setExtras(prev => ({ ...prev, [grupo]: [...(prev[grupo] || []).filter(e => e.id !== emp.id), emp] }));
        setImpactoAlvo(null);
        toast.success(impactoOrigem
            ? `${emp.shortName} saiu de ${impactoOrigem} e entrou como Extra do ${grupo}`
            : `${emp.shortName} entrou como Extra do ${grupo}`);
    };

    const handleMoverParaAdm = (c: CandidatoAoAdm) => {
        const emp = employeesById.get(c.pessoa.id);
        if (!emp) return;
        setAssignments(prev => {
            const next = { ...prev };
            Object.entries(prev).forEach(([key, e]) => { if (e.id === emp.id && key.endsWith(`__${c.grupo}`)) delete next[key]; });
            return next;
        });
        setExtras(prev => ({ ...prev, [c.grupo]: (prev[c.grupo] || []).filter(e => e.id !== emp.id) }));
        setAdmExtras(prev => [...prev.filter(e => e.id !== emp.id), emp]);
        toast.success(`${emp.shortName} saiu do ${c.grupo} para o ADM`);
    };

    /** Média dos grupos para o cabeçalho (conta rápida: só os percentuais). */
    const resilienceAverage = useMemo(() => {
        if (!resilienceInputs || totalAssignments === 0) return null;
        return mediaDasPontuacoes(resilienceInputs.porGrupo.map(g => pontuarGrupo(resilienceInputs.postos, g.membros)));
    }, [resilienceInputs, totalAssignments]);

    const resilienceByGroup = useMemo(() => {
        if (!resilienceInputs || collapsedSections['resilience']) return null;
        const result: Record<string, ResilienciaGrupo> = {};
        resilienceInputs.porGrupo.forEach(g => { result[g.code] = analisarResilienciaDoGrupo(resilienceInputs.postos, g.membros); });
        return result;
    }, [resilienceInputs, collapsedSections]);

    // ── Sugestões de mudança de grupo ──
    // A busca varre todas as trocas entre grupos (~1 s num setor grande), então só
    // roda com o painel de sugestões ligado, e de novo a cada mudança da
    // composição — é o que torna o "aplicar e ver a próxima" iterativo.
    const [suggestionsOn, setSuggestionsOn] = useState(false);
    const [suggestions, setSuggestions] = useState<SugestaoDeGrupo[] | null>(null);
    const [suggestionsBusy, setSuggestionsBusy] = useState(false);
    const [appliedSuggestions, setAppliedSuggestions] = useState<{ descricao: string; antes: { assignments: Record<CellKey, Employee>; extras: Record<string, Employee[]> } }[]>([]);

    useEffect(() => {
        if (!suggestionsOn || !resilienceInputs) { setSuggestions(null); return; }
        setSuggestionsBusy(true);
        // Deixa o "Calculando…" pintar antes de ocupar a thread
        const t = window.setTimeout(() => {
            setSuggestions(sugerirMudancasDeGrupo(resilienceInputs.postos, resilienceInputs.porGrupo));
            setSuggestionsBusy(false);
        }, 50);
        return () => window.clearTimeout(t);
    }, [suggestionsOn, resilienceInputs]);

    // Sugestões de treinamento: ~100 ms no setor inteiro, recalculadas com a
    // composição. "Já em treinamento" e a carga do posto vêm do cadastro.
    const [trainingSuggestionsOn, setTrainingSuggestionsOn] = useState(false);
    const trainingSuggestions = useMemo(() => {
        if (!trainingSuggestionsOn || !resilienceInputs) return null;
        return sugerirTreinamentos(resilienceInputs.postos, resilienceInputs.porGrupo).map(t => {
            const emp = employeesById.get(t.pessoa.id);
            const station = activeWorkStations.find(st => st.id === t.posto.stationId) as WorkStationWithConfig | undefined;
            return {
                ...t,
                emTreinamento: !!emp && hasTrainingForStation(emp, t.posto.stationId, t.posto.stationName),
                horas: station?.trainingDurationHours,
            };
        });
    }, [trainingSuggestionsOn, resilienceInputs, employeesById, activeWorkStations, hasTrainingForStation]);

    // Sugestões de proficiência (VO → VS): só existem com a regra do experiente.
    // "VO desde" = data da avaliação VO vigente ou, sem avaliação, início do
    // CONHECIMENTO — a mesma âncora da passagem automática (comPromocaoAutomatica).
    const [proficiencySuggestionsOn, setProficiencySuggestionsOn] = useState(false);
    const proficiencySuggestions = useMemo(() => {
        if (!proficiencySuggestionsOn || !resilienceInputs) return null;
        return sugerirPromocoesVS(resilienceInputs.postos, resilienceInputs.porGrupo).map(t => {
            const emp = employeesById.get(t.pessoa.id);
            let voDesde: string | undefined;
            if (emp && getProficiencyLevel(emp, t.posto.stationName, todayStr) === 'VO') {
                const avaliacao = getCurrentAssessment(emp, t.posto.stationName, todayStr);
                voDesde = avaliacao?.level === 'VO'
                    ? avaliacao.effectiveDate
                    : getActiveKnowledgeRecord(emp, t.posto.stationName, todayStr)?.startDate;
            }
            return { ...t, voDesde };
        });
    }, [proficiencySuggestionsOn, resilienceInputs, employeesById, todayStr]);

    /**
     * Aplica a troca/mudança no Draft: as duas pessoas trocam de grupo e cada
     * grupo afetado é reencaixado nas vagas mexendo o mínimo (encaixarNoGrupo);
     * quem sobra vai para Extra. Guarda o estado anterior para desfazer.
     */
    const handleApplySuggestion = (s: SugestaoDeGrupo) => {
        if (!resilienceInputs) return;
        const grupoDe = (code: string) => resilienceInputs.porGrupo.find(g => g.code === code)!;
        const ga = grupoDe(s.grupoA);
        const gb = grupoDe(s.grupoB);
        const pessoa = (id: string) => [...ga.pessoas, ...gb.pessoas].find(e => e.id === id)!;
        const membro = (id: string) => [...ga.membros, ...gb.membros].find(m => m.id === id)!;

        const saiDeA = s.pessoaA.id;
        const saiDeB = s.pessoaB?.id;
        const novos: Record<string, string[]> = {
            [s.grupoA]: ga.membros.map(m => m.id).filter(id => id !== saiDeA).concat(saiDeB ? [saiDeB] : []),
            [s.grupoB]: gb.membros.map(m => m.id).filter(id => id !== saiDeB).concat([saiDeA]),
        };

        const nextAssignments: Record<CellKey, Employee> = { ...assignments };
        const nextExtras: Record<string, Employee[]> = { ...extras };
        [s.grupoA, s.grupoB].forEach(code => {
            const vagas = activeWorkStations.flatMap(st =>
                Array.from({ length: getStationEffectiveMin(st.id) }, (_, i) => ({ key: makeCellKey(st.id, i, code), stationId: st.id })));
            const atual: Record<string, string> = {};
            Object.entries(assignments).forEach(([key, emp]) => {
                if (key.endsWith(`__${code}`)) {
                    atual[key] = emp.id;
                    delete nextAssignments[key];
                }
            });
            const { celulas, sobra } = encaixarNoGrupo(vagas, atual, novos[code].map(membro));
            Object.entries(celulas).forEach(([key, id]) => { nextAssignments[key] = pessoa(id); });
            nextExtras[code] = sobra.map(pessoa);
        });

        const descricao = s.tipo === 'troca'
            ? `${s.pessoaA.nome} (${s.grupoA}) ↔ ${s.pessoaB!.nome} (${s.grupoB})`
            : `${s.pessoaA.nome}: ${s.grupoA} → ${s.grupoB}`;
        setAppliedSuggestions(prev => [...prev, { descricao, antes: { assignments, extras } }]);
        setAssignments(nextAssignments);
        setExtras(nextExtras);
        toast.success(`Aplicado: ${descricao}`);
    };

    const handleSimulateTraining = (t: SugestaoDeTreinamento) => {
        setSimulatedTrainings(prev => prev.some(x => x.employeeId === t.pessoa.id && x.stationId === t.posto.stationId)
            ? prev
            : [...prev, { employeeId: t.pessoa.id, stationId: t.posto.stationId }]);
        toast.success(`Simulado: ${t.pessoa.nome} treinado em ${t.posto.stationName}`);
    };

    const handleUndoSuggestion = () => {
        const ultima = appliedSuggestions[appliedSuggestions.length - 1];
        if (!ultima) return;
        setAssignments(ultima.antes.assignments);
        setExtras(ultima.antes.extras);
        setAppliedSuggestions(prev => prev.slice(0, -1));
        toast.info(`Desfeito: ${ultima.descricao}`);
    };

    // State for expanded bar in knowledge distribution (shared across all groups)
    const [expandedBarCount, setExpandedBarCount] = useState<number | null>(null);
    // State for expanded station in radar (click on station label)
    const [expandedStationId, setExpandedStationId] = useState<string | null>(null);

    // Bar chart renderer for knowledge distribution of a single group
    const renderKnowledgeDistribution = (groupCode: string) => {
        const dist = groupKnowledgeDistribution[groupCode] || {};
        const entries = Object.entries(dist).map(([k, v]) => ({ count: Number(k), employees: v.count, empDetails: v.empDetails })).sort((a, b) => a.count - b.count);
        if (entries.length === 0) return null;

        const { ideal } = universeKnowledgeDistribution;
        const showIdeal = radarOverlayMode === 'ideal';
        const maxEmployees = Math.max(
            ...entries.map(e => e.employees),
            ...(showIdeal ? entries.map(e => ideal[e.count] || 0) : []),
            1
        );
        const barMaxHeight = 60;
        const groupColorHex = getGroupColorHex(groupCode);

        return (
            <div className="mt-3 pt-3 border-t border-slate-100 w-full">
                <p className="text-[10px] font-bold text-slate-400 uppercase text-center mb-2">Conhecimentos por Operador</p>
                <div className="flex items-end justify-center gap-2" style={{ height: barMaxHeight + 24 }}>
                    {entries.map(({ count, employees: empCount }) => {
                        const barH = Math.max((empCount / maxEmployees) * barMaxHeight, 4);
                        const idealVal = showIdeal ? (ideal[count] || 0) : 0;
                        const idealH = idealVal > 0 ? Math.max((idealVal / maxEmployees) * barMaxHeight, 4) : 0;
                        const active = expandedBarCount === count;
                        const hasSelection = expandedBarCount !== null;
                        return (
                            <div
                                key={count}
                                className="flex flex-col items-center gap-0.5 cursor-pointer"
                                onClick={() => { setExpandedBarCount(active ? null : count); setExpandedStationId(null); }}
                            >
                                <div className="flex items-end gap-px" style={{ height: barMaxHeight + 14 }}>
                                    <div className="flex flex-col items-center">
                                        <span className={`text-[10px] font-bold transition-opacity duration-200 mb-0.5 ${hasSelection && !active ? 'text-slate-300' : 'text-slate-600'}`}>{empCount}</span>
                                        <div
                                            className="rounded-t-sm transition-all duration-300"
                                            style={{
                                                width: showIdeal ? 14 : 20,
                                                height: barH,
                                                backgroundColor: groupColorHex,
                                                opacity: hasSelection && !active ? 0.2 : active ? 1 : 0.7,
                                                boxShadow: active ? `0 0 0 2px ${groupColorHex}` : 'none',
                                                transform: active ? 'scaleX(1.15)' : 'scaleX(1)',
                                            }}
                                        />
                                    </div>
                                    {showIdeal && idealH > 0 && (
                                        <div className="flex flex-col items-center">
                                            <span className="text-[8px] font-bold text-emerald-600 mb-0.5">
                                                {idealVal % 1 === 0 ? idealVal : idealVal.toFixed(1)}
                                            </span>
                                            <div
                                                className="rounded-t-sm transition-all duration-300"
                                                style={{
                                                    width: 10,
                                                    height: idealH,
                                                    backgroundColor: '#10b981',
                                                    opacity: 0.4,
                                                }}
                                            />
                                        </div>
                                    )}
                                </div>
                                <span className={`text-[9px] font-bold transition-opacity duration-200 ${active ? 'text-slate-700' : hasSelection ? 'text-slate-200' : 'text-slate-400'}`}>{count}</span>
                            </div>
                        );
                    })}
                </div>
            </div>
        );
    };

    // Shared max value across all groups for consistent radar scale
    const radarMaxValue = useMemo(() => {
        const showIdeal = radarOverlayMode === 'ideal';
        const idealPerStation: Record<string, number> = {};
        if (showIdeal) {
            activeWorkStations.forEach(s => {
                idealPerStation[s.id] = (universeStationDistribution[s.id] || 0) / groups.length;
            });
        }
        let max = 1;
        activeWorkStations.forEach(s => {
            max = Math.max(max, getStationEffectiveMin(s.id));
            if (showIdeal) max = Math.max(max, idealPerStation[s.id] || 0);
        });
        groups.forEach(g => {
            activeWorkStations.forEach(s => {
                max = Math.max(max, groupStationCountsWithTraining[g.code]?.[s.id] || 0);
            });
        });
        return max;
    }, [activeWorkStations, groups, groupStationCountsWithTraining, radarOverlayMode, universeStationDistribution, getStationEffectiveMin]);

    // Radar chart renderer for a single group
    const renderGroupRadar = (groupCode: string) => {
        if (activeWorkStations.length < 3) return null;

        const size = 300;
        const center = size / 2;
        const radius = 110;

        const showIdeal = radarOverlayMode === 'ideal';

        // For ideal mode, compute ideal values per station (universe count / groups)
        const idealPerStation: Record<string, number> = {};
        if (showIdeal) {
            activeWorkStations.forEach(s => {
                idealPerStation[s.id] = (universeStationDistribution[s.id] || 0) / groups.length;
            });
        }

        // Use shared max value for consistent scale across all groups
        const maxValue = radarMaxValue;

        const levels = Math.ceil(maxValue);
        const angleSlice = (Math.PI * 2) / activeWorkStations.length;

        const getCoords = (value: number, index: number) => {
            const r = (value / maxValue) * radius;
            const angle = index * angleSlice - Math.PI / 2;
            return {
                x: center + r * Math.cos(angle),
                y: center + r * Math.sin(angle),
            };
        };

        // Overlay polygon points (min or ideal)
        const overlayPoints = activeWorkStations.map((s, i) => {
            const val = showIdeal ? (idealPerStation[s.id] || 0) : getStationEffectiveMin(s.id);
            const { x, y } = getCoords(val, i);
            return `${x},${y}`;
        }).join(' ');

        // Assignment polygon
        const assignPoints = activeWorkStations.map((s, i) => {
            const val = groupStationCounts[groupCode]?.[s.id] || 0;
            const { x, y } = getCoords(val, i);
            return `${x},${y}`;
        }).join(' ');

        const groupColorHex = getGroupColorHex(groupCode);

        const hasAnyAssignment = activeWorkStations.some(s => (groupStationCounts[groupCode]?.[s.id] || 0) > 0);

        const overlayColor = showIdeal ? '#10b981' : '#f59e0b';
        const overlayFill = showIdeal ? 'rgba(16, 185, 129, 0.08)' : 'rgba(245, 158, 11, 0.08)';

        return (
            <div className="flex flex-col items-center">
                <div className="flex items-center gap-2 mb-2">
                    <div className={`w-5 h-5 rounded-full ${getGroupColor(groupCode)}`} />
                    <span className="text-sm font-bold text-slate-700">{groupCode}</span>
                </div>
                <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="overflow-visible">
                    {/* Grid levels */}
                    {Array.from({ length: levels }).map((_, i) => {
                        const r = (radius / levels) * (i + 1);
                        return <circle key={i} cx={center} cy={center} r={r} fill="none" stroke="#e2e8f0" strokeWidth="0.5" />;
                    })}

                    {/* Overlay polygon (min or ideal) */}
                    <polygon
                        points={overlayPoints}
                        fill={overlayFill}
                        stroke={overlayColor}
                        strokeWidth="1"
                        strokeDasharray="3 2"
                    />

                    {/* Assignment polygon */}
                    {hasAnyAssignment && (
                        <polygon
                            points={assignPoints}
                            fill={`${groupColorHex}30`}
                            stroke={groupColorHex}
                            strokeWidth="2"
                            className="transition-all duration-500 ease-in-out"
                        />
                    )}

                    {/* Axes and labels */}
                    {activeWorkStations.map((s, i) => {
                        const angle = i * angleSlice - Math.PI / 2;
                        const x = center + radius * Math.cos(angle);
                        const y = center + radius * Math.sin(angle);
                        const labelX = center + (radius + 30) * Math.cos(angle);
                        const labelY = center + (radius + 30) * Math.sin(angle);

                        const count = groupStationCounts[groupCode]?.[s.id] || 0;
                        const min = getStationEffectiveMin(s.id);
                        const overlayVal = showIdeal ? (idealPerStation[s.id] || 0) : min;
                        const overlayLabel = showIdeal
                            ? (overlayVal % 1 === 0 ? overlayVal.toString() : overlayVal.toFixed(1))
                            : min.toString();
                        const isMet = showIdeal ? count >= overlayVal : count >= min;
                        const isStationSelected = expandedStationId === s.id;

                        return (
                            <g
                                key={s.id}
                                className="cursor-pointer"
                                onClick={() => { setExpandedStationId(isStationSelected ? null : s.id); setExpandedBarCount(null); }}
                            >
                                <line x1={center} y1={center} x2={x} y2={y} stroke="#cbd5e1" strokeWidth="0.5" />
                                {/* Invisible hit area for easier clicking */}
                                <circle cx={labelX} cy={labelY + 4} r={18} fill="transparent" />
                                <text
                                    x={labelX}
                                    y={labelY}
                                    textAnchor="middle"
                                    dominantBaseline="middle"
                                    className={isStationSelected ? 'fill-blue-700' : 'fill-slate-500'}
                                    style={{ fontSize: '8px', fontWeight: isStationSelected ? 800 : 700, textDecoration: isStationSelected ? 'underline' : 'none' }}
                                >
                                    {s.name}
                                </text>
                                <text
                                    x={labelX}
                                    y={labelY + 11}
                                    textAnchor="middle"
                                    dominantBaseline="middle"
                                    style={{ fontSize: '9px', fontWeight: 800 }}
                                    className={isMet && count > 0 ? 'fill-green-600' : count > 0 ? 'fill-amber-600' : 'fill-slate-300'}
                                >
                                    {count}/{overlayLabel}
                                </text>
                                {/* Dot on vertex */}
                                {count > 0 && (() => {
                                    const { x: cx, y: cy } = getCoords(count, i);
                                    return <circle cx={cx} cy={cy} r={3} fill={groupColorHex} stroke="white" strokeWidth="1.5" />;
                                })()}
                            </g>
                        );
                    })}
                </svg>
            </div>
        );
    };

    return (
        <div className="w-full h-full overflow-y-auto animate-in fade-in slide-in-from-bottom-4 duration-300 p-2 space-y-4">
            {/* Top Action Bar (sticky) */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 px-6 py-3 sticky top-0 z-30">
                <div className="flex items-center justify-between flex-wrap gap-y-2">
                    <div className="flex items-center gap-4">
                        <div className="flex items-center gap-2">
                            <Users size={18} className="text-blue-600" />
                            <span className="text-sm font-bold text-slate-700">Draft Operacional</span>
                        </div>
                        <div className="h-6 w-px bg-slate-200" />
                        <div className="flex items-center gap-3 text-xs">
                            <div className="flex items-center gap-1.5">
                                <div className="w-2 h-2 rounded-full bg-blue-500" />
                                <span className="text-slate-600">Alocados: <span className="font-bold text-slate-800">{totalAssignments}</span></span>
                            </div>
                            <div className="flex items-center gap-1.5">
                                <div className="w-2 h-2 rounded-full bg-emerald-500" />
                                <span className="text-slate-600">Disponíveis: <span className="font-bold text-emerald-700">{activeEmployeesWithGroup.length - assignedEmployeeIds.size}</span></span>
                            </div>
                            <div className="flex items-center gap-1.5">
                                <div className="w-2 h-2 rounded-full bg-slate-400" />
                                <span className="text-slate-600">Total: <span className="font-bold text-slate-800">{activeEmployeesWithGroup.length}</span></span>
                            </div>
                        </div>
                        {resilienceAverage && (
                            <>
                                <div className="h-6 w-px bg-slate-200" />
                                <button
                                    type="button"
                                    onClick={() => document.getElementById('draft-forca-recomposicao')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                                    className="flex items-center gap-3 rounded-lg px-1 hover:bg-slate-50"
                                    title={`Força de recomposição — média dos ${resilienceAverage.grupos} grupos (meta: 100%). Clique para ver o detalhe.`}
                                >
                                    <span className="text-[9px] font-bold uppercase text-slate-400 leading-tight text-left">Força de<br />recomposição</span>
                                    <RosquinhaDeForca valor={resilienceAverage.falta1} rotulo="1 falta" />
                                    <RosquinhaDeForca valor={resilienceAverage.falta2} rotulo="2 faltas" />
                                    <RosquinhaDeForca valor={resilienceAverage.geral} rotulo="Geral" destaque />
                                </button>
                            </>
                        )}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                        {/* Chaves que valem para o Draft inteiro (grade, radar, resumo, força) */}
                        <div className="flex items-center gap-3 pr-1">
                            <ChaveDoDraft
                                rotulo="Treinamento"
                                ligada={allowTrainingAllocation}
                                cor="#f59e0b"
                                onAlternar={() => setAllowTrainingAllocation(v => !v)}
                                titulo={allowTrainingAllocation
                                    ? `Treinamentos em andamento simulados como concluídos (${trainingConclusions.length}): conhecimento adquirido no posto — vale para a grade, o radar, o resumo e a força de recomposição`
                                    : 'Simular a conclusão de todos os treinamentos em andamento'}
                            />
                            <ChaveDoDraft
                                rotulo="Exigir experiente"
                                ligada={resilienceRequireExperienced}
                                cor="#2563eb"
                                onAlternar={() => setResilienceRequireExperienced(v => !v)}
                                titulo="Como na Escala Diária: posto de 2+ vagas precisa de um VS/VP. Vale para a força de recomposição, o impacto e as sugestões."
                            />
                            <ChaveDoDraft
                                rotulo="Tooltip"
                                ligada={showDraftTooltip}
                                cor="#3b82f6"
                                onAlternar={() => setShowDraftTooltip(v => !v)}
                                titulo={showDraftTooltip ? 'Ocultar tooltip ao passar o mouse' : 'Exibir tooltip ao passar o mouse'}
                            />
                        </div>
                        <div className="h-6 w-px bg-slate-200" />
                        {resilienceInputs && (
                            <button
                                type="button"
                                onClick={() => setShowCandidatosAdm(true)}
                                className="flex items-center gap-2 px-3 py-2 text-xs font-bold text-slate-600 bg-slate-50 hover:bg-slate-100 rounded-lg transition-colors border border-slate-200"
                                title="Quem pode sair de um grupo para o ADM custando menos à força de recomposição"
                            >
                                <Briefcase size={14} />
                                Candidatos ao ADM
                            </button>
                        )}
                        {/* Draft management */}
                        {sectorId && (
                            <div className="relative" ref={draftMenuRef}>
                                <button
                                    onClick={() => setShowDraftMenu(v => !v)}
                                    className="flex items-center gap-2 px-3 py-2 text-xs font-bold text-slate-600 bg-slate-50 hover:bg-slate-100 rounded-lg transition-colors border border-slate-200"
                                >
                                    <FolderOpen size={14} />
                                    Drafts
                                    <ChevronDown size={12} />
                                </button>
                                {showDraftMenu && (
                                    <div className="absolute right-0 top-full mt-1 w-72 bg-white rounded-xl shadow-lg border border-slate-200 z-50 overflow-hidden">
                                        <div className="px-4 py-3 border-b border-slate-100">
                                            <p className="text-xs font-bold text-slate-700 mb-2">Salvar Draft Atual</p>
                                            {showSaveDialog ? (
                                                <div className="flex gap-1.5">
                                                    <input
                                                        type="text"
                                                        value={draftNameInput}
                                                        onChange={e => setDraftNameInput(e.target.value)}
                                                        onKeyDown={e => e.key === 'Enter' && handleSaveDraft()}
                                                        placeholder="Nome do draft..."
                                                        className="flex-1 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400"
                                                        autoFocus
                                                        maxLength={60}
                                                    />
                                                    <button
                                                        onClick={handleSaveDraft}
                                                        disabled={!draftNameInput.trim() || createDraft.isPending}
                                                        className="px-2.5 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors"
                                                    >
                                                        <Save size={12} />
                                                    </button>
                                                    <button
                                                        onClick={() => { setShowSaveDialog(false); setDraftNameInput(''); }}
                                                        className="px-2 py-1.5 text-xs text-slate-400 hover:text-slate-600"
                                                    >
                                                        <X size={12} />
                                                    </button>
                                                </div>
                                            ) : (
                                                <button
                                                    onClick={() => setShowSaveDialog(true)}
                                                    className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors"
                                                >
                                                    <Save size={13} />
                                                    Salvar como novo draft
                                                </button>
                                            )}
                                        </div>
                                        <div className="max-h-72 overflow-y-auto">
                                            {drafts.length === 0 ? (
                                                <p className="px-4 py-4 text-xs text-slate-400 text-center">Nenhum draft salvo</p>
                                            ) : (<>
                                                {/* Meus Drafts */}
                                                {myDrafts.length > 0 && (
                                                    <>
                                                        <div className="px-4 py-1.5 bg-slate-50 border-b border-slate-100">
                                                            <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Meus Drafts</p>
                                                        </div>
                                                        {myDrafts.filter(d => d.isAutoSave).map(draft => (
                                                            <div key={draft.id} className="px-4 py-2.5 border-b border-slate-100 bg-amber-50/40 hover:bg-amber-50 transition-colors group">
                                                                <div className="flex items-center justify-between">
                                                                    <button
                                                                        onClick={() => handleLoadDraft(draft.data, draft.name)}
                                                                        className="flex-1 text-left min-w-0"
                                                                    >
                                                                        <div className="flex items-center gap-1.5">
                                                                            <span className="px-1.5 py-0.5 text-[9px] font-bold text-amber-700 bg-amber-100 rounded">AUTO</span>
                                                                            <p className="text-xs font-semibold text-slate-700 truncate">Último estado</p>
                                                                        </div>
                                                                        <p className="text-[10px] text-slate-400 mt-0.5">
                                                                            {new Date(draft.updatedAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                                                        </p>
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        ))}
                                                        {myDrafts.filter(d => !d.isAutoSave).map(draft => (
                                                            <div key={draft.id} className="px-4 py-2.5 border-b border-slate-50 hover:bg-slate-50 transition-colors group">
                                                                <div className="flex items-center justify-between">
                                                                    <button
                                                                        onClick={() => handleLoadDraft(draft.data, draft.name)}
                                                                        className="flex-1 text-left min-w-0"
                                                                    >
                                                                        <p className="text-xs font-semibold text-slate-700 truncate">{draft.name}</p>
                                                                        <p className="text-[10px] text-slate-400">
                                                                            {new Date(draft.updatedAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                                                        </p>
                                                                    </button>
                                                                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                                                        {savingOverId === draft.id ? (
                                                                            <>
                                                                                <button
                                                                                    onClick={() => handleOverwriteDraft(draft.id, draft.name)}
                                                                                    className="px-2 py-1 text-[10px] font-bold text-white bg-amber-500 hover:bg-amber-600 rounded transition-colors"
                                                                                >
                                                                                    Confirmar
                                                                                </button>
                                                                                <button
                                                                                    onClick={() => setSavingOverId(null)}
                                                                                    className="px-1.5 py-1 text-[10px] text-slate-400 hover:text-slate-600"
                                                                                >
                                                                                    <X size={10} />
                                                                                </button>
                                                                            </>
                                                                        ) : (
                                                                            <>
                                                                                <button
                                                                                    onClick={() => setSavingOverId(draft.id)}
                                                                                    title="Sobrescrever com estado atual"
                                                                                    className="p-1 text-slate-400 hover:text-amber-600 transition-colors"
                                                                                >
                                                                                    <Save size={12} />
                                                                                </button>
                                                                                <button
                                                                                    onClick={() => handleDeleteDraft(draft.id, draft.name)}
                                                                                    title="Excluir draft"
                                                                                    className="p-1 text-slate-400 hover:text-red-600 transition-colors"
                                                                                >
                                                                                    <Trash2 size={12} />
                                                                                </button>
                                                                            </>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </>
                                                )}
                                                {/* Drafts da Equipe (somente admin) */}
                                                {teamDrafts.length > 0 && (
                                                    <>
                                                        <div className="px-4 py-1.5 bg-indigo-50 border-b border-indigo-100">
                                                            <p className="text-[10px] font-bold text-indigo-500 uppercase tracking-wider">Drafts da Equipe</p>
                                                        </div>
                                                        {teamDrafts.map(draft => (
                                                            <div key={draft.id} className="px-4 py-2.5 border-b border-slate-50 hover:bg-indigo-50/30 transition-colors group">
                                                                <div className="flex items-center justify-between">
                                                                    <button
                                                                        onClick={() => handleLoadDraft(draft.data, draft.userName ? `${draft.name} (${draft.userName})` : draft.name)}
                                                                        className="flex-1 text-left min-w-0"
                                                                    >
                                                                        <div className="flex items-center gap-1.5">
                                                                            {draft.isAutoSave && <span className="px-1.5 py-0.5 text-[9px] font-bold text-amber-700 bg-amber-100 rounded shrink-0">AUTO</span>}
                                                                            <p className="text-xs font-semibold text-slate-700 truncate">{draft.isAutoSave ? 'Último estado' : draft.name}</p>
                                                                        </div>
                                                                        <p className="text-[10px] text-slate-400 mt-0.5">
                                                                            <span className="text-indigo-500 font-medium">{draft.userName || 'Usuário'}</span>
                                                                            {' · '}
                                                                            {new Date(draft.updatedAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                                                        </p>
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </>
                                                )}
                                            </>)}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                        {totalAssignments > 0 && (
                            <button
                                onClick={handlePrint}
                                className="flex items-center gap-2 px-3 py-2 text-xs font-bold text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors border border-blue-200"
                            >
                                <Printer size={14} />
                                Imprimir
                            </button>
                        )}
                        {totalAssignments > 0 && (
                            <button
                                onClick={handleClearAll}
                                className="flex items-center gap-2 px-3 py-2 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 rounded-lg transition-colors border border-red-200"
                            >
                                <Trash2 size={14} />
                                Limpar Tudo ({totalAssignments})
                            </button>
                        )}
                    </div>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed mt-2 border-t border-slate-100 pt-2">
                    Ferramenta de simulação para planejar a composição dos grupos de trabalho. Monte a distribuição dos operadores nos postos, visualize o radar de conhecimentos de cada grupo e analise indicadores de equilíbrio. As alocações feitas aqui são apenas rascunhos e <span className="font-semibold text-slate-600">não alteram a escala oficial</span>.
                </p>
            </div>

            {/* Admin Composition */}
            {adminStations.length > 0 && (
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-200 cursor-pointer select-none" onClick={() => toggleSection('adm')}>
                        <div className="flex items-center justify-between">
                            <div>
                                <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                                    {collapsedSections['adm'] ? <ChevronRight size={20} className="text-slate-400" /> : <ChevronDown size={20} className="text-slate-400" />}
                                    <Users size={20} className="text-slate-600" />
                                    Composição do Administrativo
                                    {(Object.keys(admAssignments).length > 0 || admExtras.length > 0 || absentEmployees.length > 0) && (
                                        <span className="flex items-center gap-3 ml-2 text-xs font-medium">
                                            <span className="text-blue-600">Nos postos: <span className="font-bold">{Object.keys(admAssignments).length}</span></span>
                                            <span className="text-emerald-600">Extras: <span className="font-bold">{admExtras.length}</span></span>
                                            <span className="text-amber-600">Ausentes: <span className="font-bold">{absentEmployees.length}</span></span>
                                            <span className="text-slate-700">Total: <span className="font-bold">{Object.keys(admAssignments).length + admExtras.length + absentEmployees.length}</span></span>
                                        </span>
                                    )}
                                </h2>
                                <p className="text-xs text-slate-500 mt-1 ml-10">
                                    Atribua empregados aos postos administrativos.
                                </p>
                            </div>
                            <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
                                <button
                                    onClick={handleAutoFillAdmin}
                                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors border border-indigo-200"
                                    title="Preencher automaticamente com PHT e ausências atuais"
                                >
                                    <Wand2 size={13} />
                                    Preencher
                                </button>
                                {(Object.keys(admAssignments).length > 0 || admExtras.length > 0 || absentEmployees.length > 0) && (
                                    <button
                                        onClick={handleClearAdmin}
                                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 rounded-lg transition-colors border border-red-200"
                                    >
                                        <Trash2 size={13} />
                                        Limpar ADM
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                    {!collapsedSections['adm'] && (
                    <div className="overflow-x-auto" ref={admPrintRef}>
                        <table className="w-full border-collapse">
                            <thead>
                                <tr className="bg-slate-50">
                                    <th className="sticky left-0 z-10 bg-slate-50 px-4 py-3 text-left text-xs font-bold text-slate-600 uppercase tracking-wide border-b border-r border-slate-200 min-w-[180px]">
                                        Posto
                                    </th>
                                    <th className="px-3 py-3 text-center text-xs font-bold uppercase tracking-wide border-b border-slate-200 min-w-[200px]">
                                        <span className="text-slate-600">Empregado</span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {adminSlots.map((slot) => {
                                    const rowKey = `adm-${slot.stationId}-${slot.slotIndex}`;
                                    // Inactive (zero slots) stub row
                                    if (slot.totalSlots === 0) {
                                        return (
                                            <tr key={rowKey} className="border-b border-slate-100 bg-slate-50/40">
                                                <td colSpan={2} className="sticky left-0 z-10 px-4 py-1.5 border-r border-slate-200">
                                                    <div className="flex items-center gap-2 text-slate-400">
                                                        <span className="text-xs italic">{slot.stationName}</span>
                                                        <span className="text-[9px] bg-slate-100 text-slate-400 px-1.5 py-0.5 rounded-full font-bold uppercase">inativo</span>
                                                        <button
                                                            onClick={() => handleIncreaseSlots(slot.stationId, true)}
                                                            className="w-4 h-4 flex items-center justify-center rounded text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors"
                                                            title="Ativar posto"
                                                        >
                                                            <Plus size={10} />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    }
                                    const cellKey = makeCellKey(slot.stationId, slot.slotIndex, 'ADM');
                                    const assigned = admAssignments[cellKey];
                                    return (
                                        <tr key={rowKey} className="border-b border-slate-100 hover:bg-slate-50/30 group/station-row">
                                            {slot.isFirstSlot && (
                                                <td
                                                    rowSpan={slot.totalSlots}
                                                    className="sticky left-0 z-10 bg-white px-4 py-2 text-sm font-semibold text-slate-700 border-r border-slate-200 align-middle group/station"
                                                >
                                                    <div className="flex items-center gap-1.5">
                                                        <span className="flex-1">{slot.stationName}</span>
                                                        {slot.totalSlots > 1 && (
                                                            <span className="text-[10px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded-full font-bold">
                                                                ×{slot.totalSlots}
                                                            </span>
                                                        )}
                                                        <div className="flex items-center gap-0.5 opacity-0 group-hover/station:opacity-100 transition-opacity" onClick={e => e.stopPropagation()}>
                                                            <button
                                                                onClick={() => handleDecreaseSlots(slot.stationId, true)}
                                                                className="w-4 h-4 flex items-center justify-center rounded text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors"
                                                                title="Reduzir vagas"
                                                            >
                                                                <Minus size={10} />
                                                            </button>
                                                            <button
                                                                onClick={() => handleIncreaseSlots(slot.stationId, true)}
                                                                className="w-4 h-4 flex items-center justify-center rounded text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors"
                                                                title="Aumentar vagas"
                                                            >
                                                                <Plus size={10} />
                                                            </button>
                                                        </div>
                                                    </div>
                                                </td>
                                            )}
                                            <td className="px-2 py-1.5">
                                                {assigned ? (
                                                    <EmployeeTooltip employee={assigned} date={today} stations={allStations} direction="top" enabled={showDraftTooltip}>
                                                        <div
                                                            className="flex items-center gap-2 px-1 py-1 rounded-lg cursor-pointer hover:bg-slate-50"
                                                            onClick={() => abrirImpacto(assigned, 'ADM')}
                                                            title={`Ver o impacto de ${assigned.shortName} em cada grupo`}
                                                        >
                                                            <EmployeeAvatar
                                                                photoUrl={assigned.photoUrl}
                                                                name={assigned.shortName}
                                                                className="w-7 h-7 rounded-full text-[10px] shrink-0"
                                                            />
                                                            <div className="flex-1 min-w-0">
                                                                <div className="text-xs font-semibold text-slate-700 truncate">
                                                                    {assigned.shortName}
                                                                    {isEmployeeBrigadista(assigned) && <span title="Brigadista"> 🧑‍🚒</span>}
                                                                    {isEmployeeInTraining(assigned) && <span title="Em treinamento"> 📖</span>}
                                                                </div>
                                                            </div>
                                                            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0" style={getGroupBadgeStyle(getEmployeeGroup(assigned))}>
                                                                {getEmployeeGroup(assigned)}
                                                            </span>
                                                            <button
                                                                onClick={e => { e.stopPropagation(); handleAdmRemove(cellKey); }}
                                                                className="p-0.5 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded transition-colors shrink-0"
                                                                title="Remover"
                                                            >
                                                                <X size={14} />
                                                            </button>
                                                        </div>
                                                    </EmployeeTooltip>
                                                ) : (
                                                    <div
                                                        className="flex items-center justify-center h-[38px] rounded-lg border-2 border-dashed border-slate-200 hover:border-blue-400 hover:bg-blue-50/50 transition-colors cursor-pointer"
                                                        onClick={() => handleAdmCellClick(slot.stationId, slot.stationName, slot.slotIndex)}
                                                    >
                                                        <UserPlus size={16} className="text-slate-300 hover:text-blue-400 transition-colors" />
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}

                                {/* Admin extras separator */}
                                <tr className="border-t-2 border-slate-300">
                                    <td
                                        className="sticky left-0 z-10 bg-slate-50 px-4 py-2 text-sm font-bold text-slate-500 border-r border-slate-200 align-middle uppercase"
                                    >
                                        Extra
                                    </td>
                                    <td className="px-2 py-2">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            {admExtras.map((emp) => (
                                                <EmployeeTooltip key={emp.id} employee={emp} date={today} stations={allStations} direction="top" inline enabled={showDraftTooltip}>
                                                    <div
                                                        className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-blue-50 border border-blue-200 cursor-pointer hover:border-blue-400"
                                                        onClick={() => abrirImpacto(emp, 'Extra do ADM')}
                                                        title={`Ver o impacto de ${emp.shortName} em cada grupo`}
                                                    >
                                                        <EmployeeAvatar photoUrl={emp.photoUrl} name={emp.shortName} className="w-5 h-5 rounded-full text-[8px] shrink-0" />
                                                        <span className="text-[11px] font-semibold text-slate-700 whitespace-nowrap">{emp.shortName}</span>
                                                        <span className="px-1 py-0 rounded-full text-[9px] font-bold shrink-0" style={getGroupBadgeStyle(getEmployeeGroup(emp))}>{getEmployeeGroup(emp)}</span>
                                                        <button onClick={e => { e.stopPropagation(); handleRemoveAdmExtra(emp.id); }} className="p-0 text-slate-400 hover:text-red-500 transition-colors shrink-0"><X size={12} /></button>
                                                    </div>
                                                </EmployeeTooltip>
                                            ))}
                                            <button
                                                onClick={handleOpenAdmExtras}
                                                className="flex items-center justify-center w-7 h-7 rounded-full border-2 border-dashed border-slate-200 hover:border-blue-400 hover:bg-blue-50/50 transition-colors"
                                            >
                                                <Plus size={14} className="text-slate-300 hover:text-blue-500 transition-colors" />
                                            </button>
                                        </div>
                                    </td>
                                </tr>

                                {/* Absent employees separator */}
                                <tr className="border-t-2 border-slate-300">
                                    <td
                                        rowSpan={Math.max(absentEmployees.length, 1) + 1}
                                        className="sticky left-0 z-10 bg-slate-50 px-4 py-2 text-sm font-bold text-amber-600 border-r border-slate-200 align-middle uppercase"
                                    >
                                        <div className="flex items-center gap-2">
                                            <AlertTriangle size={14} />
                                            Ausentes
                                        </div>
                                    </td>
                                    {absentEmployees.length > 0 ? (
                                        <td
                                            className={`px-2 py-1.5 ${dragOverTarget === 'absent' ? 'bg-amber-100 ring-2 ring-inset ring-amber-400' : ''}`}
                                            onDragOver={e => { if (dragRef.current) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
                                            onDragEnter={e => { if (dragRef.current) { e.preventDefault(); setDragOverTarget('absent'); } }}
                                            onDragLeave={handleCellDragLeave}
                                            onDrop={handleDropOnAbsent}
                                        >
                                            <div
                                                className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-amber-50 border border-amber-200 cursor-grab active:cursor-grabbing hover:border-amber-400"
                                                draggable
                                                onClick={() => abrirImpacto(absentEmployees[0], 'Ausente')}
                                                title={`Ver o impacto de ${absentEmployees[0].shortName} em cada grupo`}
                                                onDragStart={e => handleDragStart(e, absentEmployees[0], 'absent')}
                                                onDragEnd={handleDragEnd}
                                            >
                                                <EmployeeAvatar photoUrl={absentEmployees[0].photoUrl} name={absentEmployees[0].shortName} className="w-7 h-7 rounded-full text-[10px] shrink-0" />
                                                <div className="flex-1 min-w-0">
                                                    <div className="text-xs font-semibold text-slate-700 truncate">{absentEmployees[0].shortName}</div>
                                                    {(() => {
                                                        const r = (absentEmployees[0].history?.records || []).find(r => r.type === 'AUSENCIA' && r.startDate <= todayStr && !r.endDate);
                                                        return r ? <div className="text-[10px] text-amber-600">{r.value}</div> : null;
                                                    })()}
                                                </div>
                                                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0" style={getGroupBadgeStyle(getEmployeeGroup(absentEmployees[0]))}>{getEmployeeGroup(absentEmployees[0])}</span>
                                                <button onClick={e => { e.stopPropagation(); handleRemoveAbsent(absentEmployees[0].id); }} className="p-0.5 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded transition-colors shrink-0"><X size={14} /></button>
                                            </div>
                                        </td>
                                    ) : (
                                        <td
                                            className={`px-2 py-1.5 cursor-pointer ${dragOverTarget === 'absent' ? 'bg-amber-100 ring-2 ring-inset ring-amber-400' : ''}`}
                                            onClick={handleOpenAbsent}
                                            onDragOver={e => { if (dragRef.current) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
                                            onDragEnter={e => { if (dragRef.current) { e.preventDefault(); setDragOverTarget('absent'); } }}
                                            onDragLeave={handleCellDragLeave}
                                            onDrop={handleDropOnAbsent}
                                        >
                                            <div className="flex items-center justify-center h-[38px] rounded-lg border-2 border-dashed border-amber-200 hover:border-amber-400 hover:bg-amber-50/50 transition-colors">
                                                <Plus size={16} className="text-amber-300 hover:text-amber-500 transition-colors" />
                                            </div>
                                        </td>
                                    )}
                                </tr>
                                {/* Additional absent rows */}
                                {absentEmployees.slice(1).map((emp, idx) => (
                                    <tr key={`absent-${emp.id}`} className="border-b border-slate-100">
                                        <td
                                            className={`px-2 py-1.5 ${dragOverTarget === 'absent' ? 'bg-amber-100 ring-2 ring-inset ring-amber-400' : ''}`}
                                            onDragOver={e => { if (dragRef.current) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
                                            onDragEnter={e => { if (dragRef.current) { e.preventDefault(); setDragOverTarget('absent'); } }}
                                            onDragLeave={handleCellDragLeave}
                                            onDrop={handleDropOnAbsent}
                                        >
                                            <div
                                                className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-amber-50 border border-amber-200 cursor-grab active:cursor-grabbing hover:border-amber-400"
                                                draggable
                                                onClick={() => abrirImpacto(emp, 'Ausente')}
                                                title={`Ver o impacto de ${emp.shortName} em cada grupo`}
                                                onDragStart={e => handleDragStart(e, emp, 'absent')}
                                                onDragEnd={handleDragEnd}
                                            >
                                                <EmployeeAvatar photoUrl={emp.photoUrl} name={emp.shortName} className="w-7 h-7 rounded-full text-[10px] shrink-0" />
                                                <div className="flex-1 min-w-0">
                                                    <div className="text-xs font-semibold text-slate-700 truncate">{emp.shortName}</div>
                                                    {(() => {
                                                        const r = (emp.history?.records || []).find(r => r.type === 'AUSENCIA' && r.startDate <= todayStr && !r.endDate);
                                                        return r ? <div className="text-[10px] text-amber-600">{r.value}</div> : null;
                                                    })()}
                                                </div>
                                                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0" style={getGroupBadgeStyle(getEmployeeGroup(emp))}>{getEmployeeGroup(emp)}</span>
                                                <button onClick={e => { e.stopPropagation(); handleRemoveAbsent(emp.id); }} className="p-0.5 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded transition-colors shrink-0"><X size={14} /></button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                                {/* Add more absent button */}
                                <tr className="border-b border-slate-100">
                                    <td className="px-2 py-1.5 cursor-pointer" onClick={handleOpenAbsent}>
                                        <div className="flex items-center justify-center h-[30px] rounded-lg border-2 border-dashed border-amber-200 hover:border-amber-400 hover:bg-amber-50/50 transition-colors">
                                            <Plus size={14} className="text-amber-300 hover:text-amber-500 transition-colors" />
                                        </div>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    )}
                </div>
            )}

            {/* Universe Knowledge Summary */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 cursor-pointer select-none" onClick={() => toggleSection('universe')}>
                    <div className="flex items-center justify-between">
                        <div>
                            <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                                {collapsedSections['universe'] ? <ChevronRight size={20} className="text-slate-400" /> : <ChevronDown size={20} className="text-slate-400" />}
                                <BarChart3 size={20} className="text-indigo-600" />
                                Resumo do Universo de Empregados
                            </h2>
                            <p className="text-xs text-slate-500 mt-1 ml-10">
                                Distribuição de conhecimentos entre todos os operadores disponíveis. A linha tracejada indica o ideal por grupo para equalização.
                            </p>
                        </div>
                        <div className="flex items-center gap-4" onClick={e => e.stopPropagation()}>
                            <div className="flex flex-col items-center">
                                <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1 whitespace-nowrap">Apenas Turno</label>
                                <div
                                    className="relative inline-flex h-5 w-9 items-center rounded-full cursor-pointer transition-colors shrink-0"
                                    style={{ backgroundColor: universeShiftOnly ? '#3b82f6' : '#e2e8f0' }}
                                    onClick={() => setUniverseShiftOnly(!universeShiftOnly)}
                                    title={universeShiftOnly ? 'Mostrando apenas empregados do turno' : 'Mostrando todos os empregados'}
                                >
                                    <span className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform duration-200 ease-in-out ${universeShiftOnly ? 'translate-x-5' : 'translate-x-1'}`} />
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                {!collapsedSections['universe'] && (() => {
                    const { buckets, ideal, totalWithKnowledge, totalEmployees, totalTrainingRecords } = universeKnowledgeDistribution;
                    const entries = Object.entries(buckets).map(([k, v]) => ({ count: Number(k), employees: v })).sort((a, b) => a.count - b.count);
                    const maxVal = Math.max(...entries.map(e => e.employees), ...Object.values(ideal), 1);
                    const barMaxHeight = 120;

                    return (
                        <div className="p-6">
                            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 mb-4 text-xs">
                                <div className="flex items-center gap-1.5">
                                    <div className="w-2.5 h-2.5 rounded-full bg-indigo-500" />
                                    <span className="text-slate-600">Total empregados: <span className="font-bold text-slate-800">{totalEmployees}</span></span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <div className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                                    <span className="text-slate-600">Com conhecimento: <span className="font-bold text-emerald-700">{totalWithKnowledge}</span></span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <div className="w-2.5 h-2.5 rounded-full bg-slate-300" />
                                    <span className="text-slate-600">Sem conhecimento: <span className="font-bold text-slate-500">{totalEmployees - totalWithKnowledge}</span></span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <div className="w-2.5 h-2.5 rounded-full bg-blue-400" />
                                    <span className="text-slate-600">Grupos: <span className="font-bold text-blue-700">{groups.length}</span></span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <div className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                                    <span className="text-slate-600">Treinamentos em andamento: <span className="font-bold text-amber-700">{totalTrainingRecords}</span></span>
                                </div>
                            </div>

                            {entries.length > 0 ? (
                                <div>
                                    <div className="flex items-center gap-5 mb-3 text-[10px]">
                                        <div className="flex items-center gap-1.5">
                                            <div className="w-4 h-3 rounded-sm bg-indigo-500 opacity-70" />
                                            <span className="text-slate-500 font-semibold">Quantidade real</span>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            <div className="w-4 h-3 rounded-sm bg-emerald-500 opacity-40" />
                                            <span className="text-slate-500 font-semibold">Ideal por grupo (÷{groups.length})</span>
                                        </div>
                                    </div>
                                    <div className="flex items-end justify-center gap-4" style={{ height: barMaxHeight + 40 }}>
                                        {entries.map(({ count, employees: empCount }) => {
                                            const barH = Math.max((empCount / maxVal) * barMaxHeight, 4);
                                            const idealVal = ideal[count] || 0;
                                            const idealH = idealVal > 0 ? Math.max((idealVal / maxVal) * barMaxHeight, 4) : 0;
                                            return (
                                                <div key={count} className="flex flex-col items-center gap-0.5" style={{ minWidth: 52 }}>
                                                    <div className="flex items-end gap-0.5" style={{ height: barMaxHeight + 20 }}>
                                                        {/* Real bar */}
                                                        <div className="flex flex-col items-center">
                                                            <span className="text-[11px] font-bold text-slate-700 mb-0.5">{empCount}</span>
                                                            <div
                                                                className="rounded-t-md transition-all duration-300"
                                                                style={{
                                                                    width: 22,
                                                                    height: barH,
                                                                    backgroundColor: '#6366f1',
                                                                    opacity: 0.75,
                                                                }}
                                                            />
                                                        </div>
                                                        {/* Ideal bar */}
                                                        {idealH > 0 && (
                                                            <div className="flex flex-col items-center">
                                                                <span className="text-[10px] font-bold text-emerald-600 mb-0.5">
                                                                    {idealVal % 1 === 0 ? idealVal : idealVal.toFixed(1)}
                                                                </span>
                                                                <div
                                                                    className="rounded-t-md transition-all duration-300"
                                                                    style={{
                                                                        width: 18,
                                                                        height: idealH,
                                                                        backgroundColor: '#10b981',
                                                                        opacity: 0.4,
                                                                    }}
                                                                />
                                                            </div>
                                                        )}
                                                    </div>
                                                    <div className="flex flex-col items-center">
                                                        <span className="text-[10px] font-bold text-slate-500">{count}</span>
                                                        <span className="text-[8px] text-slate-400">conh.</span>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                    <p className="text-[10px] text-slate-400 text-center mt-3">
                                        Eixo X = quantidade de conhecimentos · Eixo Y = quantidade de operadores
                                    </p>
                                </div>
                            ) : (
                                <div className="text-center py-8 text-slate-400 text-sm">
                                    Nenhum operador com conhecimento registrado.
                                </div>
                            )}

                            {/* Workstation distribution chart */}
                            <div className="mt-6 pt-4 border-t border-slate-200">
                                <p className="text-[10px] font-bold text-slate-400 uppercase text-center mb-1">Operadores por Posto de Trabalho</p>
                                <p className="text-[10px] text-slate-400 text-center mb-3">
                                    Quantidade de operadores que podem operar cada posto
                                </p>
                                {(() => {
                                    const stationData = activeWorkStations.map(s => ({
                                        id: s.id,
                                        name: s.name,
                                        count: universeStationDistribution[s.id] || 0,
                                    }));

                                    if (stationData.length === 0) return (
                                        <div className="text-center py-4 text-slate-400 text-sm">Nenhum posto configurado.</div>
                                    );

                                    const stationIdealValues = stationData.map(d => d.count / groups.length);
                                    const maxCount = Math.max(...stationData.map(d => d.count), ...stationIdealValues, 1);
                                    const stBarMaxH = 120;

                                    return (
                                        <div>
                                            <div className="flex items-center gap-5 mb-3 text-[10px]">
                                                <div className="flex items-center gap-1.5">
                                                    <div className="w-4 h-3 rounded-sm bg-sky-500 opacity-70" />
                                                    <span className="text-slate-500 font-semibold">Operadores com conhecimento</span>
                                                </div>
                                                <div className="flex items-center gap-1.5">
                                                    <div className="w-4 h-3 rounded-sm bg-emerald-500 opacity-40" />
                                                    <span className="text-slate-500 font-semibold">Ideal por grupo (÷{groups.length})</span>
                                                </div>
                                            </div>
                                            <div className="flex items-end justify-center gap-3" style={{ height: stBarMaxH + 50 }}>
                                                {stationData.map(({ id, name, count }, idx) => {
                                                    const barH = Math.max((count / maxCount) * stBarMaxH, 4);
                                                    const idealVal = stationIdealValues[idx];
                                                    const idealH = idealVal > 0 ? Math.max((idealVal / maxCount) * stBarMaxH, 4) : 0;
                                                    return (
                                                        <div key={id} className="flex flex-col items-center gap-0.5" style={{ minWidth: 56 }}>
                                                            <div className="flex items-end gap-0.5" style={{ height: stBarMaxH + 20 }}>
                                                                <div className="flex flex-col items-center">
                                                                    <span className="text-[11px] font-bold text-sky-700 mb-0.5">{count}</span>
                                                                    <div
                                                                        className="rounded-t-md transition-all duration-300"
                                                                        style={{
                                                                            width: 22,
                                                                            height: barH,
                                                                            backgroundColor: '#0ea5e9',
                                                                            opacity: 0.75,
                                                                        }}
                                                                    />
                                                                </div>
                                                                {idealH > 0 && (
                                                                    <div className="flex flex-col items-center">
                                                                        <span className="text-[10px] font-bold text-emerald-600 mb-0.5">
                                                                            {idealVal % 1 === 0 ? idealVal : idealVal.toFixed(1)}
                                                                        </span>
                                                                        <div
                                                                            className="rounded-t-md transition-all duration-300"
                                                                            style={{
                                                                                width: 18,
                                                                                height: idealH,
                                                                                backgroundColor: '#10b981',
                                                                                opacity: 0.4,
                                                                            }}
                                                                        />
                                                                    </div>
                                                                )}
                                                            </div>
                                                            <div className="flex flex-col items-center">
                                                                <span className="text-[9px] font-bold text-slate-600 text-center leading-tight" style={{ maxWidth: 70 }}>{name}</span>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                            <p className="text-[10px] text-slate-400 text-center mt-3">
                                                Eixo X = posto de trabalho · Eixo Y = quantidade de operadores
                                            </p>
                                        </div>
                                    );
                                })()}
                            </div>
                        </div>
                    );
                })()}
            </div>

            {/* Group Composition Simulator */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                {/* Header */}
                <div className="px-6 py-4 border-b border-slate-200 cursor-pointer select-none" onClick={() => toggleSection('groups')}>
                    <div className="flex items-center justify-between">
                        <div>
                            <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                                {collapsedSections['groups'] ? <ChevronRight size={20} className="text-slate-400" /> : <ChevronDown size={20} className="text-slate-400" />}
                                <Users size={20} className="text-blue-600" />
                                Simulador de Composição de Grupo
                            </h2>
                            <p className="text-xs text-slate-500 mt-1 ml-10">
                                Clique em uma célula vazia para atribuir um operador com conhecimento no posto. Simulação apenas — não salva alterações.
                            </p>
                        </div>
                        <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center bg-slate-100 rounded-lg border border-slate-200 p-0.5">
                                <button
                                    onClick={() => setDragMode('swap')}
                                    className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors ${
                                        dragMode === 'swap'
                                            ? 'bg-white text-blue-600 shadow-sm border border-blue-200'
                                            : 'text-slate-500 hover:text-slate-700'
                                    }`}
                                    title="Ao soltar sobre outro empregado, troca de posição"
                                >
                                    <ArrowLeftRight size={12} />
                                    Trocar
                                </button>
                                <button
                                    onClick={() => setDragMode('replace')}
                                    className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors ${
                                        dragMode === 'replace'
                                            ? 'bg-white text-orange-600 shadow-sm border border-orange-200'
                                            : 'text-slate-500 hover:text-slate-700'
                                    }`}
                                    title="Ao soltar sobre outro empregado, substitui e libera o anterior"
                                >
                                    <Replace size={12} />
                                    Substituir
                                </button>
                            </div>
                            <div className="w-px h-6 bg-slate-200" />
                            <button
                                onClick={() => handleAutoFillGroups()}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors border border-indigo-200"
                                title="Preencher automaticamente mantendo cada operador no seu grupo"
                            >
                                <Wand2 size={13} />
                                Preencher
                            </button>
                            <button
                                onClick={handleSmartAutoFillGroups}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-emerald-600 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors border border-emerald-200"
                                title="Preencher buscando equilíbrio entre grupos — pode realocar operadores"
                            >
                                <BarChart3 size={13} />
                                Equalizar
                            </button>
                            {(Object.keys(assignments).length > 0 || Object.values(extras).some(l => l.length > 0)) && (
                                <button
                                    onClick={handleClearGroups}
                                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 rounded-lg transition-colors border border-red-200"
                                >
                                    <Trash2 size={13} />
                                    Limpar Turno
                                </button>
                            )}
                        </div>
                    </div>
                </div>

                {/* Table */}
                {!collapsedSections['groups'] && (
                <div className="overflow-x-auto" ref={printRef}>
                    {/* Available (unassigned) employees row */}
                    {(() => {
                        const unassigned = activeEmployeesWithGroup
                            .filter(({ emp }) => !assignedEmployeeIds.has(emp.id))
                            .sort((a, b) => a.emp.shortName.localeCompare(b.emp.shortName));
                        return (
                            <div className="border-b border-slate-200">
                                <div
                                    className="px-4 py-2 bg-emerald-50 cursor-pointer select-none flex items-center gap-2"
                                    onClick={() => toggleSection('availableRow')}
                                >
                                    {collapsedSections['availableRow'] ? <ChevronRight size={14} className="text-emerald-500" /> : <ChevronDown size={14} className="text-emerald-500" />}
                                    <Users size={14} className="text-emerald-600" />
                                    <span className="text-xs font-bold text-emerald-700 uppercase">
                                        Disponíveis ({unassigned.length})
                                    </span>
                                    {resilienceInputs && (
                                        <>
                                            <span className="text-[10px] text-emerald-700/70 hidden sm:inline">clique num empregado para ver o impacto dele em cada grupo</span>
                                        </>
                                    )}
                                </div>
                                {!collapsedSections['availableRow'] && (
                                    <div className="px-4 py-2 bg-emerald-50/50 flex flex-wrap items-center gap-1.5">
                                        {unassigned.length === 0 ? (
                                            <span className="text-xs text-slate-400 italic">Todos os empregados foram alocados.</span>
                                        ) : (
                                            unassigned.map(({ emp }) => {
                                                const empGroup = getEmployeeGroup(emp);
                                                return (
                                                    <div
                                                        key={emp.id}
                                                        className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-white border border-emerald-200 cursor-grab active:cursor-grabbing hover:border-emerald-400 hover:shadow-sm"
                                                        draggable
                                                        onClick={() => abrirImpacto(emp)}
                                                        title={`Ver o impacto de ${emp.shortName} na força de recomposição de cada grupo`}
                                                        onDragStart={e => handleDragStart(e, emp, 'available')}
                                                        onDragEnd={handleDragEnd}
                                                    >
                                                        <EmployeeAvatar photoUrl={emp.photoUrl} name={emp.shortName} className="w-5 h-5 rounded-full text-[8px] shrink-0" />
                                                        <span className="text-[11px] font-semibold text-slate-700 whitespace-nowrap">{emp.shortName}</span>
                                                        <span className="px-1 py-0 rounded-full text-[9px] font-bold shrink-0" style={getGroupBadgeStyle(empGroup)}>{empGroup}</span>
                                                    </div>
                                                );
                                            })
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })()}
                    <table className="w-full border-collapse">
                        <thead>
                            <tr className="bg-slate-50">
                                <th className="sticky left-0 z-10 bg-slate-50 px-4 py-3 text-left text-xs font-bold text-slate-600 uppercase tracking-wide border-b border-r border-slate-200 min-w-[180px]">
                                    Posto
                                </th>
                                {groups.map(g => {
                                    const hasGroupAssignments = Object.keys(assignments).some(k => k.endsWith(`__${g.code}`)) || (extras[g.code] || []).length > 0;
                                    return (
                                    <th
                                        key={g.code}
                                        className="px-3 py-3 text-center text-xs font-bold uppercase tracking-wide border-b border-slate-200 min-w-[160px]"
                                    >
                                        <div className="flex flex-col items-center gap-1">
                                            <div className={`w-6 h-6 rounded-full ${getGroupColor(g.code)}`} />
                                            <span className="text-slate-600">{g.code}</span>
                                            <div className="flex items-center gap-1 mt-0.5">
                                                <button
                                                    onClick={() => handleAutoFillGroup(g.code)}
                                                    className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-full transition-colors border border-indigo-200"
                                                    title={`Remonta o ${g.code} só com quem está no grupo (células, Extras e Disponíveis do ${g.code}), com a regra da Escala Diária`}
                                                >
                                                    <Wand2 size={10} />
                                                    Preencher
                                                </button>
                                                {hasGroupAssignments && (
                                                    <button
                                                        onClick={() => handleClearGroup(g.code)}
                                                        className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold text-red-500 bg-red-50 hover:bg-red-100 rounded-full transition-colors border border-red-200"
                                                        title={`Limpar ${g.code}`}
                                                    >
                                                        <Trash2 size={10} />
                                                        Limpar
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </th>
                                    );
                                })}
                            </tr>
                        </thead>
                        <tbody>
                            {stationSlots.map((slot) => {
                                const rowKey = `${slot.stationId}-${slot.slotIndex}`;
                                const stationIndex = workStations.findIndex(s => s.id === slot.stationId);
                                const rowBg = STATION_ROW_COLORS[stationIndex % STATION_ROW_COLORS.length];
                                const stationIsValid = draggingEmp && hasKnowledgeForStation(draggingEmp, slot.stationId, slot.stationName);

                                // Inactive (zero slots) stub row
                                if (slot.totalSlots === 0) {
                                    return (
                                        <tr key={rowKey} className="border-b border-slate-100 bg-slate-50/40">
                                            <td
                                                colSpan={1 + groups.length}
                                                className={`sticky left-0 z-10 px-4 py-1.5 border-r border-slate-200 ${rowBg}`}
                                            >
                                                <div className="flex items-center gap-2 text-slate-400">
                                                    <span className="text-xs italic">{slot.stationName}</span>
                                                    <span className="text-[9px] bg-slate-100 text-slate-400 px-1.5 py-0.5 rounded-full font-bold uppercase">inativo</span>
                                                    <button
                                                        onClick={() => handleIncreaseSlots(slot.stationId, false)}
                                                        className="w-4 h-4 flex items-center justify-center rounded text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors"
                                                        title="Ativar posto"
                                                    >
                                                        <Plus size={10} />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                }

                                return (
                                    <tr key={rowKey} className={`border-b border-slate-100 ${rowBg}`}>
                                        {/* Station name (only on first slot, with rowSpan) */}
                                        {slot.isFirstSlot && (
                                            <td
                                                rowSpan={slot.totalSlots}
                                                className={`sticky left-0 z-10 px-4 py-2 text-sm font-semibold border-r border-slate-200 align-middle transition-colors group/station ${stationIsValid ? 'bg-emerald-100 text-emerald-800' : `${rowBg} text-slate-700`}`}
                                            >
                                                <div className="flex items-center gap-1.5">
                                                    <span className="flex-1">{slot.stationName}</span>
                                                    {slot.totalSlots > 1 && (
                                                        <span className="text-[10px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded-full font-bold">
                                                            ×{slot.totalSlots}
                                                        </span>
                                                    )}
                                                    <div className="flex items-center gap-0.5 opacity-0 group-hover/station:opacity-100 transition-opacity" onClick={e => e.stopPropagation()}>
                                                        <button
                                                            onClick={() => handleDecreaseSlots(slot.stationId, false)}
                                                            className="w-4 h-4 flex items-center justify-center rounded text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors"
                                                            title="Reduzir vagas"
                                                        >
                                                            <Minus size={10} />
                                                        </button>
                                                        <button
                                                            onClick={() => handleIncreaseSlots(slot.stationId, false)}
                                                            className="w-4 h-4 flex items-center justify-center rounded text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors"
                                                            title="Aumentar vagas"
                                                        >
                                                            <Plus size={10} />
                                                        </button>
                                                    </div>
                                                </div>
                                            </td>
                                        )}
                                        {groups.map(g => {
                                            const cellKey = makeCellKey(slot.stationId, slot.slotIndex, g.code);
                                            const assigned = assignments[cellKey];
                                            const isValidTarget = draggingEmp && hasKnowledgeForStation(draggingEmp, slot.stationId, slot.stationName);

                                            if (assigned) {
                                                const empGroup = getEmployeeGroup(assigned);
                                                const isBrigadista = isEmployeeBrigadista(assigned);
                                                const inTraining = isEmployeeInTraining(assigned);
                                                const trainingForThisStation = !hasKnowledgeForStationFull(assigned, slot.stationId, slot.stationName) && hasTrainingForStation(assigned, slot.stationId, slot.stationName);
                                                const proficiencyBadge = trainingForThisStation ? null : getStationProficiencyBadge(assigned, slot.stationId);
                                                return (
                                                    <td
                                                        key={g.code}
                                                        className={`px-2 py-1.5 border-l border-slate-100 transition-colors ${dragOverTarget === cellKey ? 'bg-blue-100 ring-2 ring-inset ring-blue-400' : isValidTarget ? 'bg-emerald-50/60' : ''}`}
                                                        onDragOver={e => handleCellDragOver(e, slot.stationId, slot.stationName)}
                                                        onDragEnter={e => handleCellDragEnter(e, cellKey, slot.stationId, slot.stationName)}
                                                        onDragLeave={handleCellDragLeave}
                                                        onDrop={e => handleDropOnCell(e, slot.stationId, slot.stationName, slot.slotIndex, g.code)}
                                                    >
                                                        <EmployeeTooltip employee={assigned} date={today} stations={allStations} direction="top" enabled={showDraftTooltip}>
                                                            <div
                                                                className="flex items-center gap-2 px-1 py-1 cursor-grab active:cursor-grabbing"
                                                                draggable
                                                                onDragStart={e => handleDragStart(e, assigned, 'cell', cellKey)}
                                                                onDragEnd={handleDragEnd}
                                                            >
                                                                <EmployeeAvatar
                                                                    photoUrl={assigned.photoUrl}
                                                                    name={assigned.shortName}
                                                                    className="w-7 h-7 rounded-full text-[10px] shrink-0"
                                                                />
                                                                <div className="flex-1 min-w-0">
                                                                    <div className="text-xs font-semibold text-slate-700 truncate">
                                                                        {proficiencyBadge && (() => {
                                                                            const { nivel, simulado } = proficiencyBadge;
                                                                            const icone = simulado === 'treinamento' ? '🎓' : simulado === 'proficiencia' ? '⬆' : '';
                                                                            const aviso = simulado === 'treinamento'
                                                                                ? ' — treinamento simulado no Draft (ainda não feito)'
                                                                                : simulado === 'proficiencia' ? ' — passagem a VS simulada no Draft (sem avaliação gravada)' : '';
                                                                            const marca = simulado === 'treinamento'
                                                                                ? 'border-dashed ring-1 ring-indigo-400'
                                                                                : simulado === 'proficiencia' ? 'border-dashed ring-1 ring-emerald-500' : '';
                                                                            if (nivel === 'NOVO') {
                                                                                return <span data-print-proficiency="NOVO" data-print-simulado={icone || undefined} title={`Pouca experiência no posto${aviso}`} className="cursor-help">{icone}🆕 </span>;
                                                                            }
                                                                            return (
                                                                                <span
                                                                                    data-print-proficiency={nivel}
                                                                                    data-print-simulado={icone || undefined}
                                                                                    title={`${PROFICIENCY_INFO[nivel].nome} (${nivel}) no posto${aviso}`}
                                                                                    className={`text-[9px] leading-none px-1 py-0.5 mr-1 rounded border font-bold cursor-help ${PROFICIENCY_INFO[nivel].classe} ${marca}`}
                                                                                >
                                                                                    {icone && <span className="mr-0.5">{icone}</span>}{nivel}
                                                                                </span>
                                                                            );
                                                                        })()}
                                                                        {assigned.shortName}
                                                                        {isBrigadista && <span title="Brigadista"> 🧑‍🚒</span>}
                                                                        {inTraining && !trainingForThisStation && <span title="Em treinamento"> 📖</span>}
                                                                    </div>
                                                                    {trainingForThisStation && (
                                                                        <span className="inline-flex items-center gap-0.5 mt-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-100 text-amber-700 border border-amber-300 whitespace-nowrap">
                                                                            📖 Treinamento em andamento
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0" style={getGroupBadgeStyle(empGroup)}>
                                                                    {empGroup}
                                                                </span>
                                                                <button
                                                                    onClick={() => handleRemove(cellKey)}
                                                                    className="p-0.5 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded transition-colors shrink-0"
                                                                    title="Remover"
                                                                >
                                                                    <X size={14} />
                                                                </button>
                                                            </div>
                                                        </EmployeeTooltip>
                                                    </td>
                                                );
                                            }

                                            return (
                                                <td
                                                    key={g.code}
                                                    className={`px-2 py-1.5 border-l border-slate-100 cursor-pointer group/cell transition-colors ${dragOverTarget === cellKey ? 'bg-blue-100 ring-2 ring-inset ring-blue-400' : isValidTarget ? 'bg-emerald-50/60' : ''}`}
                                                    onClick={() => handleCellClick(slot.stationId, slot.stationName, slot.slotIndex, g.code)}
                                                    onDragOver={e => handleCellDragOver(e, slot.stationId, slot.stationName)}
                                                    onDragEnter={e => handleCellDragEnter(e, cellKey, slot.stationId, slot.stationName)}
                                                    onDragLeave={handleCellDragLeave}
                                                    onDrop={e => handleDropOnCell(e, slot.stationId, slot.stationName, slot.slotIndex, g.code)}
                                                >
                                                    <div className={`flex items-center justify-center h-[38px] rounded-lg border-2 border-dashed transition-colors ${dragOverTarget === cellKey ? 'border-blue-400 bg-blue-50' : isValidTarget ? 'border-emerald-300 bg-emerald-50/50' : 'border-slate-200 group-hover/cell:border-blue-400 group-hover/cell:bg-blue-50/50'}`}>
                                                        <UserPlus size={16} className={`transition-colors ${dragOverTarget === cellKey ? 'text-blue-400' : isValidTarget ? 'text-emerald-400' : 'text-slate-300 group-hover/cell:text-blue-400'}`} />
                                                    </div>
                                                </td>
                                            );
                                        })}
                                    </tr>
                                );
                            })}

                            {/* Extra rows - compact inline chips */}
                            <tr className="border-t-2 border-slate-300">
                                <td
                                    className="sticky left-0 z-10 bg-slate-50 px-4 py-2 text-sm font-bold text-slate-500 border-r border-slate-200 align-middle uppercase"
                                >
                                    Extra
                                </td>
                                {groups.map(g => {
                                    const extraList = extras[g.code] || [];
                                    const extraDropKey = `extra__${g.code}`;
                                    return (
                                        <td
                                            key={g.code}
                                            className={`px-2 py-2 border-l border-slate-100 align-top ${dragOverTarget === extraDropKey ? 'bg-green-100 ring-2 ring-inset ring-green-400' : ''}`}
                                            onDragOver={e => { if (dragRef.current) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
                                            onDragEnter={e => { if (dragRef.current) { e.preventDefault(); setDragOverTarget(extraDropKey); } }}
                                            onDragLeave={handleCellDragLeave}
                                            onDrop={e => handleDropOnExtras(e, g.code)}
                                        >
                                            <div className="flex flex-col items-start gap-1">
                                                {extraList.map(emp => {
                                                    const empGroup = getEmployeeGroup(emp);
                                                    const isSameGroup = empGroup === g.code;
                                                    return (
                                                        <EmployeeTooltip key={emp.id} employee={emp} date={today} stations={allStations} direction="top" inline enabled={showDraftTooltip}>
                                                            <div
                                                                className={`flex items-center gap-1.5 px-2 py-1 rounded-full cursor-grab active:cursor-grabbing ${isSameGroup ? 'bg-green-50 border border-green-200' : 'bg-amber-50 border border-amber-200'}`}
                                                                draggable
                                                                onDragStart={e => handleDragStart(e, emp, 'extra', undefined, g.code)}
                                                                onDragEnd={handleDragEnd}
                                                            >
                                                                <EmployeeAvatar photoUrl={emp.photoUrl} name={emp.shortName} className="w-5 h-5 rounded-full text-[8px] shrink-0" />
                                                                <span className="text-[11px] font-semibold text-slate-700 whitespace-nowrap">
                                                                    {emp.shortName}
                                                                    {isEmployeeBrigadista(emp) && <span title="Brigadista"> 🧑‍🚒</span>}
                                                                    {isEmployeeInTraining(emp) && <span title="Em treinamento"> 📖</span>}
                                                                </span>
                                                                <span className="px-1 py-0 rounded-full text-[9px] font-bold shrink-0" style={getGroupBadgeStyle(empGroup)}>{empGroup}</span>
                                                                <button onClick={() => handleRemoveExtra(g.code, emp.id)} className="p-0 text-slate-400 hover:text-red-500 transition-colors shrink-0"><X size={12} /></button>
                                                            </div>
                                                        </EmployeeTooltip>
                                                    );
                                                })}
                                                <button
                                                    onClick={() => handleOpenExtras(g.code)}
                                                    className="flex items-center justify-center w-7 h-7 rounded-full border-2 border-dashed border-slate-200 hover:border-indigo-400 hover:bg-indigo-50/50 transition-colors shrink-0"
                                                >
                                                    <Plus size={14} className="text-slate-300 hover:text-indigo-500 transition-colors" />
                                                </button>
                                            </div>
                                        </td>
                                    );
                                })}
                            </tr>
                        </tbody>
                    </table>
                </div>
                )}
            </div>

            {/* Força de recomposição: impacto da falta de 1 e de 2 pessoas por grupo */}
            {totalAssignments > 0 && groups.length > 0 && (
                <div id="draft-forca-recomposicao" className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden mt-4 scroll-mt-20">
                    <div className="px-6 py-4 border-b border-slate-200 cursor-pointer select-none" onClick={() => toggleSection('resilience')}>
                        <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                            {collapsedSections['resilience'] ? <ChevronRight size={18} className="text-slate-400" /> : <ChevronDown size={18} className="text-slate-400" />}
                            <ShieldCheck size={18} className="text-blue-600" />
                            Força de Recomposição dos Grupos
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5 ml-10">
                            Se uma ou duas pessoas do grupo faltarem, quem sobra (inclusive os Extras) consegue cobrir todas as vagas, remanejando pelos conhecimentos? Faltar quem tem muitos conhecimentos pesa mais que faltar quem tem um só.
                        </p>
                    </div>
                    {!collapsedSections['resilience'] && resilienceByGroup && (
                        <GroupResiliencePanel
                            groups={groups.map(g => ({ code: g.code, hex: getGroupColorHex(g.code) }))}
                            analises={resilienceByGroup}
                            exigirExperiente={resilienceRequireExperienced}
                            sugestoes={{
                                ligadas: suggestionsOn,
                                calculando: suggestionsBusy,
                                lista: suggestions,
                                aplicadas: appliedSuggestions.map(a => a.descricao),
                                onLigar: () => setSuggestionsOn(v => !v),
                                onAplicar: handleApplySuggestion,
                                onDesfazer: handleUndoSuggestion,
                            }}
                            treinamentos={{
                                ligadas: trainingSuggestionsOn,
                                lista: trainingSuggestions,
                                onLigar: () => setTrainingSuggestionsOn(v => !v),
                                simulados: simulatedTrainings.map(t => ({
                                    ...t,
                                    nome: employeesById.get(t.employeeId)?.shortName ?? '—',
                                    posto: allWorkStations.find(st => st.id === t.stationId)?.name ?? '—',
                                })),
                                onSimular: handleSimulateTraining,
                                onRemoverSimulado: (employeeId, stationId) =>
                                    setSimulatedTrainings(prev => prev.filter(x => !(x.employeeId === employeeId && x.stationId === stationId))),
                                onLimparSimulados: () => setSimulatedTrainings([]),
                            }}
                            simulacaoLivre={resilienceInputs ? {
                                postos: resilienceInputs.postos,
                                grupos: resilienceInputs.porGrupo,
                                onSimularTreinamento: handleSimulateTraining,
                                onAplicarMudanca: handleApplySuggestion,
                            } : undefined}
                            proficiencia={{
                                ligadas: proficiencySuggestionsOn,
                                lista: proficiencySuggestions,
                                onLigar: () => setProficiencySuggestionsOn(v => !v),
                                hoje: todayStr,
                                simulados: simulatedPromotions.map(t => ({
                                    ...t,
                                    nome: employeesById.get(t.employeeId)?.shortName ?? '—',
                                    posto: allWorkStations.find(st => st.id === t.stationId)?.name ?? '—',
                                })),
                                onSimular: t => {
                                    if (employeesById.get(t.pessoa.id)?.proficiency === undefined) {
                                        toast.error('As avaliações de proficiência não foram carregadas: não dá para simular a passagem a VS');
                                        return;
                                    }
                                    setSimulatedPromotions(prev => prev.some(x => x.employeeId === t.pessoa.id && x.stationId === t.posto.stationId)
                                        ? prev
                                        : [...prev, { employeeId: t.pessoa.id, stationId: t.posto.stationId }]);
                                    toast.success(`Simulado: ${t.pessoa.nome} VS em ${t.posto.stationName}`);
                                },
                                onRemoverSimulado: (employeeId, stationId) =>
                                    setSimulatedPromotions(prev => prev.filter(x => !(x.employeeId === employeeId && x.stationId === stationId))),
                                onLimparSimulados: () => setSimulatedPromotions([]),
                            }}
                        />
                    )}
                </div>
            )}

            {/* Radar Charts per Group */}
            {totalAssignments > 0 && workStations.length >= 3 && (
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden mt-4">
                    <div className="px-6 py-4 border-b border-slate-200 cursor-pointer select-none" onClick={() => toggleSection('radar')}>
                        <div className="flex items-center justify-between">
                            <div>
                                <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                                    {collapsedSections['radar'] ? <ChevronRight size={18} className="text-slate-400" /> : <ChevronDown size={18} className="text-slate-400" />}
                                    <Radar size={18} className="text-blue-600" />
                                    Visualização por Grupo
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5 ml-10">
                                    Radar de cada grupo com a composição simulada. O tracejado indica {radarOverlayMode === 'min' ? 'o mínimo de cada posto' : 'o ideal por grupo'}.
                                </p>
                            </div>
                            <div className="flex items-center gap-4" onClick={e => e.stopPropagation()}>
                                <div className="flex flex-col items-center">
                                    <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1 whitespace-nowrap">Referência</label>
                                    <div className="flex items-center bg-slate-100 rounded-full p-0.5">
                                        <button
                                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold transition-colors ${radarOverlayMode === 'min' ? 'bg-amber-500 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                                            onClick={() => setRadarOverlayMode('min')}
                                        >
                                            Mínimo
                                        </button>
                                        <button
                                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold transition-colors ${radarOverlayMode === 'ideal' ? 'bg-emerald-500 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                                            onClick={() => setRadarOverlayMode('ideal')}
                                        >
                                            Ideal
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    {!collapsedSections['radar'] && (
                    <div className="p-6">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-6">
                            {groups.map(g => (
                                <div key={g.code} className="flex flex-col items-center">
                                    {renderGroupRadar(g.code)}
                                    {renderKnowledgeDistribution(g.code)}
                                </div>
                            ))}
                        </div>
                        {/* Shared expanded detail panel for all groups */}
                        {expandedBarCount !== null && (() => {
                            const allGroupDetails = groups
                                .map(g => {
                                    const dist = groupKnowledgeDistribution[g.code] || {};
                                    const bucket = dist[expandedBarCount];
                                    return { groupCode: g.code, empDetails: bucket ? bucket.empDetails : [] };
                                });
                            const totalEmps = allGroupDetails.reduce((s, g) => s + g.empDetails.length, 0);
                            if (totalEmps === 0) return null;
                            return (
                                <div className="mt-6 pt-4 border-t-2 border-slate-200 animate-in fade-in slide-in-from-top-2 duration-200">
                                    <div className="flex items-center justify-between mb-4">
                                        <p className="text-sm font-bold text-slate-700">
                                            {totalEmps} operador{totalEmps !== 1 ? 'es' : ''} com {expandedBarCount} conhecimento{expandedBarCount !== 1 ? 's' : ''}
                                        </p>
                                        <button
                                            onClick={() => setExpandedBarCount(null)}
                                            className="p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded transition-colors"
                                        >
                                            <X size={16} />
                                        </button>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
                                        {allGroupDetails.map(({ groupCode, empDetails }) => {
                                            const colorHex = getGroupColorHex(groupCode);
                                            return (
                                                <div key={groupCode} className="rounded-lg border border-slate-200 p-3" style={{ borderTopColor: colorHex, borderTopWidth: 3 }}>
                                                    <div className="flex items-center gap-2 mb-2">
                                                        <div className={`w-4 h-4 rounded-full ${getGroupColor(groupCode)}`} />
                                                        <span className="text-xs font-bold text-slate-700">{groupCode}</span>
                                                        <span className="text-[10px] text-slate-400 ml-auto">{empDetails.length} op.</span>
                                                    </div>
                                                    <div className="space-y-1.5">
                                                        {empDetails.length === 0 ? (
                                                            <p className="text-[10px] text-slate-300 italic text-center py-2">Nenhum</p>
                                                        ) : empDetails.map(({ emp, knowledges }) => (
                                                            <div key={emp.id} className="flex items-start gap-1.5">
                                                                <EmployeeAvatar photoUrl={emp.photoUrl} name={emp.shortName} className="w-5 h-5 rounded-full text-[7px] shrink-0 mt-0.5" />
                                                                <div className="flex-1 min-w-0">
                                                                    <span className="text-[10px] font-bold text-slate-700">{emp.shortName}</span>
                                                                    <div className="flex flex-wrap gap-0.5 mt-0.5">
                                                                        {knowledges.map(({ name, isTraining }) => (
                                                                            <span
                                                                                key={name}
                                                                                className={`px-1.5 py-0 rounded text-[8px] font-semibold ${
                                                                                    isTraining
                                                                                        ? 'bg-slate-100 text-slate-400 border border-dashed border-slate-300'
                                                                                        : 'bg-slate-200 text-slate-600'
                                                                                }`}
                                                                                title={isTraining ? `${name} (em treinamento)` : name}
                                                                            >
                                                                                {name}{isTraining ? ' ⏳' : ''}
                                                                            </span>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            );
                        })()}
                        {/* Shared expanded station detail panel (click on radar station label) */}
                        {expandedStationId !== null && (() => {
                            const station = workStations.find(s => s.id === expandedStationId);
                            if (!station) return null;

                            const stationNames = new Set([station.name, station.id]);

                            // Find all assigned employees per group who know this station
                            const groupEmployeeIds: Record<string, Set<string>> = {};
                            groups.forEach(g => { groupEmployeeIds[g.code] = new Set(); });
                            Object.entries(assignments).forEach(([key, emp]) => {
                                const [, , gc] = key.split('__');
                                if (groupEmployeeIds[gc]) groupEmployeeIds[gc].add(emp.id);
                            });
                            Object.entries(extras).forEach(([gc, list]) => {
                                if (groupEmployeeIds[gc]) list.forEach(emp => groupEmployeeIds[gc].add(emp.id));
                            });

                            const allGroupDetails = groups.map(g => {
                                const empIds = groupEmployeeIds[g.code];
                                const empsWithStation: { emp: Employee; isTraining: boolean }[] = [];
                                empIds.forEach(empId => {
                                    const emp = employees.find(e => e.id === empId);
                                    if (!emp) return;
                                    const records = emp.history?.records || [];
                                    const hasKnowledge = records.some(r =>
                                        r.type === 'CONHECIMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr) &&
                                        stationNames.has(r.value)
                                    );
                                    if (hasKnowledge) {
                                        empsWithStation.push({ emp, isTraining: false });
                                    }
                                });
                                empsWithStation.sort((a, b) => a.emp.shortName.localeCompare(b.emp.shortName));
                                return { groupCode: g.code, emps: empsWithStation };
                            });

                            const totalEmps = allGroupDetails.reduce((s, g) => s + g.emps.length, 0);
                            const min = getStationEffectiveMin(station.id);

                            return (
                                <div className="mt-6 pt-4 border-t-2 border-blue-200 animate-in fade-in slide-in-from-top-2 duration-200">
                                    <div className="flex items-center justify-between mb-4">
                                        <p className="text-sm font-bold text-slate-700">
                                            <span className="px-2 py-0.5 bg-blue-100 text-blue-800 rounded-md mr-2">{station.name}</span>
                                            {totalEmps} operador{totalEmps !== 1 ? 'es' : ''} com conhecimento
                                            <span className="text-slate-400 text-xs ml-2">(mín. {min})</span>
                                        </p>
                                        <button
                                            onClick={() => setExpandedStationId(null)}
                                            className="p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded transition-colors"
                                        >
                                            <X size={16} />
                                        </button>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
                                        {allGroupDetails.map(({ groupCode, emps }) => {
                                            const colorHex = getGroupColorHex(groupCode);
                                            return (
                                                <div key={groupCode} className="rounded-lg border border-slate-200 p-3" style={{ borderTopColor: colorHex, borderTopWidth: 3 }}>
                                                    <div className="flex items-center gap-2 mb-2">
                                                        <div className={`w-4 h-4 rounded-full ${getGroupColor(groupCode)}`} />
                                                        <span className="text-xs font-bold text-slate-700">{groupCode}</span>
                                                        <span className="text-[10px] text-slate-400 ml-auto">{emps.length} op.</span>
                                                    </div>
                                                    <div className="space-y-1.5">
                                                        {emps.length === 0 ? (
                                                            <p className="text-[10px] text-slate-300 italic text-center py-2">Nenhum</p>
                                                        ) : emps.map(({ emp, isTraining }) => (
                                                            <div key={emp.id} className="flex items-center gap-1.5">
                                                                <EmployeeAvatar photoUrl={emp.photoUrl} name={emp.shortName} className="w-5 h-5 rounded-full text-[7px] shrink-0" />
                                                                <span className={`text-[10px] font-bold ${isTraining ? 'text-slate-400' : 'text-slate-700'}`}>
                                                                    {emp.shortName}{isTraining ? ' ⏳' : ''}
                                                                </span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            );
                        })()}
                    </div>
                    )}
                </div>
            )}

            {/* Analytical Stats Table per Group */}
            {totalAssignments > 0 && (
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-200 cursor-pointer select-none" onClick={() => toggleSection('statsTable')}>
                        <div className="flex items-center justify-between">
                            <div>
                                <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                                    {collapsedSections['statsTable'] ? <ChevronRight size={18} className="text-slate-400" /> : <ChevronDown size={18} className="text-slate-400" />}
                                    <BarChart3 size={18} className="text-indigo-600" />
                                    Estatísticas por Grupo
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5 ml-10">
                                    Indicadores analíticos de cada grupo comparados com o valor ideal (média).
                                </p>
                            </div>
                        </div>
                    </div>
                    {!collapsedSections['statsTable'] && (() => {
                        // Build per-group employee sets
                        const groupEmpSets: Record<string, Set<string>> = {};
                        groups.forEach(g => { groupEmpSets[g.code] = new Set(); });
                        Object.entries(assignments).forEach(([key, emp]) => {
                            const [, , gc] = key.split('__');
                            if (groupEmpSets[gc]) groupEmpSets[gc].add(emp.id);
                        });
                        Object.entries(extras).forEach(([gc, list]) => {
                            if (groupEmpSets[gc]) list.forEach(emp => groupEmpSets[gc].add(emp.id));
                        });

                        const stationIds = new Set(activeWorkStations.map(s => s.id));
                        const stationNames = new Set(activeWorkStations.map(s => s.name));

                        // Total operators in this sector (all groups combined, no duplicate)
                        const allGroupOperatorIds = new Set<string>();
                        groups.forEach(g => groupEmpSets[g.code].forEach(id => allGroupOperatorIds.add(id)));
                        const totalOperatorsAll = allGroupOperatorIds.size;
                        const idealOperators = totalOperatorsAll / groups.length;

                        // Per group stats
                        const groupStats = groups.map(g => {
                            const empIds = groupEmpSets[g.code];
                            const operatorCount = empIds.size;

                            let totalKnowledge = 0;
                            let totalTraining = 0;
                            const stationCoverage: Record<string, number> = {};
                            activeWorkStations.forEach(s => { stationCoverage[s.id] = 0; });

                            empIds.forEach(empId => {
                                const emp = employees.find(e => e.id === empId);
                                if (!emp) return;
                                const records = emp.history?.records || [];
                                const knowledgeValues = new Set<string>();
                                records
                                    .filter(r => r.type === 'CONHECIMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                                    .filter(r => stationIds.has(r.value) || stationNames.has(r.value))
                                    .forEach(r => knowledgeValues.add(r.value));
                                totalKnowledge += knowledgeValues.size;

                                const trainingValues = new Set<string>();
                                records
                                    .filter(r => r.type === 'TREINAMENTO' && r.startDate <= todayStr && (!r.endDate || r.endDate >= todayStr))
                                    .filter(r => stationIds.has(r.value) || stationNames.has(r.value))
                                    .filter(r => !knowledgeValues.has(r.value))
                                    .forEach(r => trainingValues.add(r.value));
                                totalTraining += trainingValues.size;

                                // Station coverage
                                activeWorkStations.forEach(s => {
                                    if (knowledgeValues.has(s.id) || knowledgeValues.has(s.name)) {
                                        stationCoverage[s.id]++;
                                    }
                                });
                            });

                            const avgKnowledge = operatorCount > 0 ? totalKnowledge / operatorCount : 0;
                            const stationsFullyCovered = activeWorkStations.filter(s => stationCoverage[s.id] >= getStationEffectiveMin(s.id)).length;
                            const coveragePercent = activeWorkStations.length > 0 ? (stationsFullyCovered / activeWorkStations.length) * 100 : 0;

                            return {
                                code: g.code,
                                operatorCount,
                                totalKnowledge,
                                totalTraining,
                                avgKnowledge,
                                stationsFullyCovered,
                                coveragePercent,
                                stationCoverage,
                            };
                        });

                        // Totals for ideal computation
                        const totalKnowledgeAll = groupStats.reduce((s, g) => s + g.totalKnowledge, 0);
                        const idealKnowledge = totalKnowledgeAll / groups.length;
                        const totalTrainingAll = groupStats.reduce((s, g) => s + g.totalTraining, 0);
                        const idealTraining = totalTrainingAll / groups.length;
                        const avgKnowledgeAll = totalOperatorsAll > 0 ? totalKnowledgeAll / totalOperatorsAll : 0;

                        const renderDelta = (value: number, ideal: number, decimals = 1) => {
                            const delta = value - ideal;
                            if (Math.abs(delta) < 0.05) return <span className="text-slate-400 text-[10px] ml-1">(=)</span>;
                            const isPositive = delta > 0;
                            return (
                                <span className={`text-[10px] ml-1 font-bold ${isPositive ? 'text-emerald-600' : 'text-red-500'}`}>
                                    ({isPositive ? '+' : ''}{delta.toFixed(decimals)})
                                </span>
                            );
                        };

                        return (
                            <div className="overflow-x-auto">
                                <table className="w-full border-collapse text-xs">
                                    <thead>
                                        <tr className="bg-slate-50 border-b border-slate-200">
                                            <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase tracking-wide">Indicador</th>
                                            <th className="px-3 py-2.5 text-center font-bold text-slate-400 uppercase tracking-wide border-l border-slate-200 bg-amber-50/50">
                                                Ideal (média)
                                            </th>
                                            {groups.map(g => (
                                                <th key={g.code} className="px-3 py-2.5 text-center font-bold text-slate-600 uppercase tracking-wide border-l border-slate-200">
                                                    <div className="flex items-center justify-center gap-1.5">
                                                        <div className={`w-3.5 h-3.5 rounded-full ${getGroupColor(g.code)}`} />
                                                        {g.code}
                                                    </div>
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {/* Operators count */}
                                        <tr className="border-b border-slate-100 hover:bg-slate-50/50">
                                            <td className="px-4 py-2 font-semibold text-slate-700">Operadores</td>
                                            <td className="px-3 py-2 text-center text-slate-500 border-l border-slate-200 bg-amber-50/30 font-mono">{idealOperators.toFixed(1)}</td>
                                            {groupStats.map(g => (
                                                <td key={g.code} className="px-3 py-2 text-center border-l border-slate-200">
                                                    <span className="font-bold text-slate-800">{g.operatorCount}</span>
                                                    {renderDelta(g.operatorCount, idealOperators)}
                                                </td>
                                            ))}
                                        </tr>
                                        {/* Total knowledge */}
                                        <tr className="border-b border-slate-100 hover:bg-slate-50/50">
                                            <td className="px-4 py-2 font-semibold text-slate-700">Total de conhecimentos</td>
                                            <td className="px-3 py-2 text-center text-slate-500 border-l border-slate-200 bg-amber-50/30 font-mono">{idealKnowledge.toFixed(1)}</td>
                                            {groupStats.map(g => (
                                                <td key={g.code} className="px-3 py-2 text-center border-l border-slate-200">
                                                    <span className="font-bold text-slate-800">{g.totalKnowledge}</span>
                                                    {renderDelta(g.totalKnowledge, idealKnowledge)}
                                                </td>
                                            ))}
                                        </tr>
                                        {/* Average knowledge per operator */}
                                        <tr className="border-b border-slate-100 hover:bg-slate-50/50">
                                            <td className="px-4 py-2 font-semibold text-slate-700">Média de conhecimentos / operador</td>
                                            <td className="px-3 py-2 text-center text-slate-500 border-l border-slate-200 bg-amber-50/30 font-mono">{avgKnowledgeAll.toFixed(1)}</td>
                                            {groupStats.map(g => (
                                                <td key={g.code} className="px-3 py-2 text-center border-l border-slate-200">
                                                    <span className="font-bold text-slate-800">{g.avgKnowledge.toFixed(1)}</span>
                                                    {renderDelta(g.avgKnowledge, avgKnowledgeAll)}
                                                </td>
                                            ))}
                                        </tr>
                                        {/* Training records */}
                                        <tr className="border-b border-slate-100 hover:bg-slate-50/50">
                                            <td className="px-4 py-2 font-semibold text-slate-700">Treinamentos em andamento</td>
                                            <td className="px-3 py-2 text-center text-slate-500 border-l border-slate-200 bg-amber-50/30 font-mono">{idealTraining.toFixed(1)}</td>
                                            {groupStats.map(g => (
                                                <td key={g.code} className="px-3 py-2 text-center border-l border-slate-200">
                                                    <span className="font-bold text-amber-600">{g.totalTraining}</span>
                                                    {renderDelta(g.totalTraining, idealTraining)}
                                                </td>
                                            ))}
                                        </tr>
                                        {/* Stations fully covered */}
                                        <tr className="border-b border-slate-100 hover:bg-slate-50/50">
                                            <td className="px-4 py-2 font-semibold text-slate-700">Postos com mínimo atendido</td>
                                            <td className="px-3 py-2 text-center text-slate-500 border-l border-slate-200 bg-amber-50/30 font-mono">{activeWorkStations.length}</td>
                                            {groupStats.map(g => (
                                                <td key={g.code} className="px-3 py-2 text-center border-l border-slate-200">
                                                    <span className={`font-bold ${g.stationsFullyCovered === activeWorkStations.length ? 'text-emerald-600' : 'text-red-500'}`}>
                                                        {g.stationsFullyCovered}/{activeWorkStations.length}
                                                    </span>
                                                    <span className="text-slate-400 text-[10px] ml-1">
                                                        ({g.coveragePercent.toFixed(0)}%)
                                                    </span>
                                                </td>
                                            ))}
                                        </tr>
                                        {/* Per-station breakdown */}
                                        <tr className="bg-slate-50/80">
                                            <td colSpan={2 + groups.length} className="px-4 py-2 text-[10px] font-bold text-slate-400 uppercase tracking-wide">
                                                Operadores por posto
                                            </td>
                                        </tr>
                                        {activeWorkStations.map(s => {
                                            const minOp = getStationEffectiveMin(s.id);
                                            const totalForStation = groupStats.reduce((sum, g) => sum + g.stationCoverage[s.id], 0);
                                            const idealForStation = totalForStation / groups.length;
                                            return (
                                                <tr key={s.id} className="border-b border-slate-50 hover:bg-slate-50/50">
                                                    <td className="px-4 py-1.5 text-slate-600 pl-8">
                                                        {s.name}
                                                        <span className="text-[10px] text-slate-400 ml-1">(mín. {minOp})</span>
                                                    </td>
                                                    <td className="px-3 py-1.5 text-center text-slate-500 border-l border-slate-200 bg-amber-50/30 font-mono">{idealForStation.toFixed(1)}</td>
                                                    {groupStats.map(g => {
                                                        const val = g.stationCoverage[s.id];
                                                        return (
                                                            <td key={g.code} className="px-3 py-1.5 text-center border-l border-slate-200">
                                                                <span className={`font-bold ${val >= minOp ? 'text-slate-800' : 'text-red-500'}`}>{val}</span>
                                                                {renderDelta(val, idealForStation)}
                                                            </td>
                                                        );
                                                    })}
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        );
                    })()}
                </div>
            )}

            {/* Assignment Modal */}
            {impactoAlvo && impactosDoAlvo && (
                <ImpactoDoDisponivelModal
                    nome={impactoAlvo.shortName}
                    origem={impactoOrigem}
                    grupoProprio={getEmployeeGroup(impactoAlvo)}
                    impactos={impactosDoAlvo}
                    conhecimentos={conhecimentosDoAlvo ?? []}
                    comTreinamento={impactoComTreinamento}
                    onToggleTreinamento={() => setImpactoComTreinamento(v => !v)}
                    groups={groups.map(g => ({ code: g.code, hex: getGroupColorHex(g.code) }))}
                    onAdicionarExtra={handleAdicionarExtraDoImpacto}
                    onFechar={() => setImpactoAlvo(null)}
                />
            )}
            {showCandidatosAdm && candidatosAdm && (
                <CandidatosAoAdmModal
                    lista={candidatosAdm}
                    groups={groups.map(g => ({ code: g.code, hex: getGroupColorHex(g.code) }))}
                    onMoverParaAdm={handleMoverParaAdm}
                    onFechar={() => setShowCandidatosAdm(false)}
                />
            )}
            {modalTarget && (
                <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[100] flex items-center justify-center p-4" onClick={() => setModalTarget(null)}>
                    <div
                        className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[80vh] flex flex-col animate-in fade-in zoom-in-95 duration-200"
                        onClick={e => e.stopPropagation()}
                    >
                        {/* Modal Header */}
                        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
                            <div>
                                <h3 className="text-base font-bold text-slate-800">
                                    {modalTarget.stationId === EXTRA_STATION_ID ? 'Extra'
                                        : modalTarget.stationId === EXTRA_ADM_STATION_ID ? 'Extra (ADM)'
                                        : modalTarget.stationId === ABSENT_STATION_ID ? 'Ausentes / Licença Médica'
                                        : modalTarget.stationName}
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    {modalTarget.stationId === EXTRA_STATION_ID
                                        ? `Selecione operadores extras para ${modalTarget.groupCode}`
                                        : modalTarget.stationId === EXTRA_ADM_STATION_ID
                                        ? 'Selecione operadores extras para o Administrativo'
                                        : modalTarget.stationId === ABSENT_STATION_ID
                                        ? 'Selecione empregados ausentes com licença médica sem data final'
                                        : `Selecione um operador para ${modalTarget.groupCode} · Empregados do grupo priorizados`}
                                </p>
                            </div>
                            <button onClick={() => setModalTarget(null)} className="p-2 hover:bg-slate-100 rounded-lg text-slate-400 hover:text-slate-600 transition-colors">
                                <X size={18} />
                            </button>
                        </div>

                        {/* Search */}
                        <div className="px-6 py-3 border-b border-slate-100 shrink-0">
                            <div className="relative">
                                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                                <input
                                    type="text"
                                    placeholder="Buscar operador..."
                                    value={search}
                                    onChange={e => setSearch(e.target.value)}
                                    className="w-full pl-9 pr-4 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                                    autoFocus
                                />
                            </div>
                        </div>

                        {/* Employee List */}
                        <div className="flex-1 overflow-y-auto px-6 py-3">
                            {modalEmployees.length === 0 ? (
                                <div className="text-center py-8 text-slate-400 text-sm">
                                    {modalTarget.stationId === EXTRA_STATION_ID
                                        ? 'Nenhum operador disponível.'
                                        : modalTarget.stationId === ABSENT_STATION_ID
                                        ? 'Nenhum operador disponível.'
                                        : 'Nenhum operador disponível com conhecimento neste posto.'}
                                </div>
                            ) : (
                                <div className="space-y-1">
                                    {modalEmployees.map(({ emp, group: empGroup }) => {
                                        const isOwnGroup = empGroup === modalTarget.groupCode;
                                        const isTrainingForModal = modalTarget.stationId !== EXTRA_STATION_ID &&
                                            modalTarget.stationId !== EXTRA_ADM_STATION_ID &&
                                            modalTarget.stationId !== ABSENT_STATION_ID &&
                                            modalTarget.groupCode !== 'ADM' &&
                                            !hasKnowledgeForStationFull(emp, modalTarget.stationId, modalTarget.stationName) &&
                                            hasTrainingForStation(emp, modalTarget.stationId, modalTarget.stationName);
                                        return (
                                            <button
                                                key={emp.id}
                                                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors text-left ${isOwnGroup ? 'bg-blue-50/60 border border-blue-100 hover:bg-blue-100/60' : 'hover:bg-slate-50 border border-transparent hover:border-slate-200'}`}
                                                onClick={() => handleAssign(emp)}
                                            >
                                                <EmployeeAvatar
                                                    photoUrl={emp.photoUrl}
                                                    name={emp.shortName}
                                                    className="w-8 h-8 rounded-full text-xs"
                                                />
                                                <div className="flex-1 min-w-0">
                                                    <div className="text-sm font-semibold text-slate-700 truncate">
                                                        {emp.shortName}
                                                    </div>
                                                    {isTrainingForModal ? (
                                                        <span className="inline-flex items-center gap-0.5 mt-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-100 text-amber-700 border border-amber-300">
                                                            📖 Treinamento em andamento
                                                        </span>
                                                    ) : emp.matricula ? (
                                                        <div className="text-[11px] text-slate-400">{emp.matricula}</div>
                                                    ) : null}
                                                </div>
                                                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold" style={getGroupBadgeStyle(empGroup)}>
                                                    {empGroup}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        {/* Footer count */}
                        <div className="px-6 py-3 border-t border-slate-200 shrink-0">
                            <p className="text-xs text-slate-500 text-center">
                                {modalEmployees.length} operador{modalEmployees.length !== 1 ? 'es' : ''} disponíve{modalEmployees.length !== 1 ? 'is' : 'l'}
                            </p>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default KnowledgeMatrixTab;
