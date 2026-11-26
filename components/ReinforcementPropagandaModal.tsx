import React, { useRef, useState, useCallback } from 'react';
import { toJpeg } from 'html-to-image';
import { X, Download, Loader2, Zap } from 'lucide-react';
import {
    Employee,
    DailyAllocation,
    WorkStationWithConfig,
    ShiftConfig,
    ShiftGroupConfig,
    AbsenceType,
} from '../types';
import { toLocalISOString } from '../utils/dateUtils';
import { getSectorSystemIds } from '../data';

// ─── Tailwind → Hex mapping (para cores dinâmicas de grupo) ───────────────────
const TW_TO_HEX: Record<string, string> = {
    'bg-blue-50': '#eff6ff', 'bg-blue-100': '#dbeafe', 'bg-blue-200': '#bfdbfe',
    'bg-blue-300': '#93c5fd', 'bg-blue-400': '#60a5fa', 'bg-blue-500': '#3b82f6',
    'bg-blue-600': '#2563eb', 'bg-blue-700': '#1d4ed8', 'bg-blue-800': '#1e40af',
    'bg-blue-900': '#1e3a8a',
    'bg-green-50': '#f0fdf4', 'bg-green-100': '#dcfce7', 'bg-green-200': '#bbf7d0',
    'bg-green-300': '#86efac', 'bg-green-400': '#4ade80', 'bg-green-500': '#22c55e',
    'bg-green-600': '#16a34a', 'bg-green-700': '#15803d', 'bg-green-800': '#166534',
    'bg-yellow-50': '#fefce8', 'bg-yellow-100': '#fef9c3', 'bg-yellow-400': '#facc15',
    'bg-yellow-500': '#eab308', 'bg-yellow-600': '#ca8a04',
    'bg-orange-100': '#ffedd5', 'bg-orange-400': '#fb923c', 'bg-orange-500': '#f97316',
    'bg-orange-600': '#ea580c', 'bg-orange-700': '#c2410c',
    'bg-red-50': '#fef2f2', 'bg-red-100': '#fee2e2', 'bg-red-400': '#f87171',
    'bg-red-500': '#ef4444', 'bg-red-600': '#dc2626', 'bg-red-700': '#b91c1c',
    'bg-red-800': '#991b1b',
    'bg-purple-100': '#f3e8ff', 'bg-purple-400': '#c084fc', 'bg-purple-500': '#a855f7',
    'bg-purple-600': '#9333ea', 'bg-purple-700': '#7e22ce',
    'bg-pink-400': '#f472b6', 'bg-pink-500': '#ec4899', 'bg-pink-600': '#db2777',
    'bg-slate-50': '#f8fafc', 'bg-slate-100': '#f1f5f9', 'bg-slate-200': '#e2e8f0',
    'bg-slate-300': '#cbd5e1', 'bg-slate-400': '#94a3b8', 'bg-slate-500': '#64748b',
    'bg-slate-600': '#475569', 'bg-slate-700': '#334155', 'bg-slate-800': '#1e293b',
    'bg-slate-900': '#0f172a',
    'bg-indigo-400': '#818cf8', 'bg-indigo-500': '#6366f1', 'bg-indigo-600': '#4f46e5',
    'bg-indigo-700': '#4338ca',
    'bg-violet-500': '#8b5cf6', 'bg-violet-600': '#7c3aed',
    'bg-emerald-400': '#34d399', 'bg-emerald-500': '#10b981', 'bg-emerald-600': '#059669',
    'bg-teal-500': '#14b8a6', 'bg-teal-600': '#0d9488',
    'bg-cyan-500': '#06b6d4', 'bg-cyan-600': '#0891b2',
    'bg-amber-400': '#fbbf24', 'bg-amber-500': '#f59e0b', 'bg-amber-600': '#d97706',
    'bg-lime-500': '#84cc16', 'bg-lime-600': '#65a30d',
    'bg-rose-500': '#f43f5e', 'bg-rose-600': '#e11d48',
    'bg-fuchsia-500': '#d946ef', 'bg-fuchsia-600': '#c026d3',
    'bg-sky-500': '#0ea5e9', 'bg-sky-600': '#0284c7',
    'bg-white': '#ffffff',
};

function twToHex(color: string): string {
    if (!color) return '#1e293b';
    if (color.startsWith('#') || color.startsWith('rgb')) return color;
    return TW_TO_HEX[color] ?? '#1e293b';
}

// ─── Paleta da marca (espelha colors.petrobras em tailwind.config.js) ─────────
// O card é capturado por html-to-image, que não resolve classes do Tailwind —
// por isso as cores vivem aqui como hex, e não como utilitários.
const BRAND = {
    /** Verde institucional — cor estrutural do card. */
    green: '#007f3f',
    /** Fim do gradiente do cabeçalho e fundo da faixa de data/turno. */
    greenDark: '#00341a',
    /** Fundo suave da seção de competências. */
    greenLight: '#e8f4ed',
    /** Amarelo institucional — sinaliza vaga em aberto e destaques. */
    yellow: '#ffc632',
    /** O amarelo da marca não tem contraste suficiente como texto sobre branco. */
    yellowText: '#7a5600',
} as const;

// ─── Dias da semana em PT-BR ────────────────────────────────────────────────────
const DIAS_SEMANA = ['DOMINGO', 'SEGUNDA-FEIRA', 'TERÇA-FEIRA', 'QUARTA-FEIRA', 'QUINTA-FEIRA', 'SEXTA-FEIRA', 'SÁBADO'];
const MESES = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];

function formatDateFull(date: Date): string {
    const diaSemana = DIAS_SEMANA[date.getDay()];
    const dia = date.getDate();
    const mes = MESES[date.getMonth()];
    const ano = date.getFullYear();
    return `${diaSemana}, ${dia} DE ${mes} DE ${ano}`;
}

// ─── Types ──────────────────────────────────────────────────────────────────────
interface UsefulSkill {
    stationId: string;
    stationName: string;
    isDirect: boolean;
}

interface ReinforcementPropagandaModalProps {
    isOpen: boolean;
    onClose: () => void;
    date: Date;
    shift: ShiftConfig;
    shiftGroups: ShiftGroupConfig[];
    workStations: WorkStationWithConfig[];
    employees: Employee[];
    allocations: DailyAllocation[];
    absenceTypes: AbsenceType[];
    vacancyStations: WorkStationWithConfig[];
    usefulSkills: UsefulSkill[];
    scheduledGroup: string;
    reinforcementGroup: string;
    isReleased: boolean;
    sectorName?: string;
    sectorId?: string;
}

// ─── Componente ────────────────────────────────────────────────────────────────
const ReinforcementPropagandaModal: React.FC<ReinforcementPropagandaModalProps> = ({
    isOpen,
    onClose,
    date,
    shift,
    shiftGroups,
    workStations,
    employees,
    allocations,
    absenceTypes,
    vacancyStations,
    usefulSkills,
    scheduledGroup,
    reinforcementGroup,
    isReleased,
    sectorName,
    sectorId,
}) => {
    const captureRef = useRef<HTMLDivElement>(null);
    const [isGenerating, setIsGenerating] = useState(false);

    const dateStr = toLocalISOString(date);
    const shiftId = shift.id || shift.name;

    // Cores dos grupos. Só os badges de grupo continuam usando a cor configurada:
    // ali a cor identifica o grupo (é dado), enquanto o restante do card segue a
    // identidade visual do aplicativo.
    const scheduledGroupConfig = shiftGroups.find(g => g.code === scheduledGroup);
    const reinforcementGroupConfig = shiftGroups.find(g => g.code === reinforcementGroup);
    const reinforcementHex = twToHex(reinforcementGroupConfig?.color ?? 'bg-slate-700');
    const scheduledHex = twToHex(scheduledGroupConfig?.color ?? 'bg-slate-500');

    // IDs do sistema (para filtrar postos virtuais)
    const systemIds = getSectorSystemIds(sectorId ?? '');
    const systemIdSet = new Set(Object.values(systemIds));

    // Alocações do turno atual
    const shiftAllocations = allocations.filter(a => a.date === dateStr && a.shiftId === shiftId);
    const vacancyStationIds = new Set(vacancyStations.map(vs => vs.id));

    // Postos reais a mostrar na formação
    const visibleStations = workStations.filter(ws => !systemIdSet.has(ws.id));

    // Funcionários alocados por posto
    const allocationsByStation: Record<string, Employee[]> = {};
    for (const station of visibleStations) {
        const stationAllocs = shiftAllocations.filter(a => a.stationId === station.id);
        allocationsByStation[station.id] = stationAllocs
            .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
            .map(a => employees.find(e => e.id === a.employeeId))
            .filter((e): e is Employee => !!e);
    }

    // Treinamentos
    const trainingAllocations = shiftAllocations.filter(a => a.stationId === systemIds.STATION_TRAINING);
    const trainingEmployees = trainingAllocations
        .map(a => employees.find(e => e.id === a.employeeId))
        .filter((e): e is Employee => !!e);

    // Extras
    const extrasAllocations = shiftAllocations.filter(a => a.stationId === systemIds.STATION_EXTRAS);
    const extrasEmployees = extrasAllocations
        .map(a => employees.find(e => e.id === a.employeeId))
        .filter((e): e is Employee => !!e);

    // Funcionários ausentes (de records ativos na data)
    const absentEntries = employees
        .map(emp => {
            const rec = (emp.history?.records ?? []).find(r => {
                const type = r.type as string;
                const isStdAbsence = type === 'AUSENCIA';
                const isCustom = absenceTypes.some(at => at.name.toUpperCase() === type.toUpperCase());
                return (isStdAbsence || isCustom) &&
                    r.startDate <= dateStr &&
                    (!r.endDate || r.endDate >= dateStr);
            });
            if (!rec) return null;
            return { emp, label: rec.value || rec.type };
        })
        .filter((x): x is { emp: Employee; label: string } => !!x);

    // ─── Download JPG ─────────────────────────────────────────────────────────
    const handleDownload = useCallback(async () => {
        if (!captureRef.current || isGenerating) return;
        setIsGenerating(true);
        try {
            const dataUrl = await toJpeg(captureRef.current, {
                quality: 0.92,
                pixelRatio: 2,
                backgroundColor: '#ffffff',
            });
            const a = document.createElement('a');
            const safeTime = shift.startTime.replace(':', 'h');
            a.href = dataUrl;
            a.download = `reforco_${dateStr}_${safeTime}.jpg`;
            a.click();
        } finally {
            setIsGenerating(false);
        }
    }, [isGenerating, dateStr, shift.startTime]);

    if (!isOpen) return null;

    const now = new Date();
    const geradoEm = now.toLocaleDateString('pt-BR') + ' às ' + now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg flex flex-col overflow-hidden max-h-[95vh]">

                {/* Barra do modal (fora do card capturável) */}
                <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 flex-shrink-0">
                    <span className="font-bold text-slate-700 text-sm">Propaganda de Reforço</span>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={handleDownload}
                            disabled={isGenerating}
                            className="flex items-center gap-1.5 bg-petrobras-green hover:bg-[#00662f] text-white text-xs font-bold px-3 py-1.5 rounded-lg transition-colors disabled:opacity-60"
                        >
                            {isGenerating
                                ? <><Loader2 size={13} className="animate-spin" /> Gerando...</>
                                : <><Download size={13} /> Baixar JPG</>
                            }
                        </button>
                        <button onClick={onClose} className="p-1 hover:bg-slate-100 rounded-lg transition-colors">
                            <X size={16} className="text-slate-500" />
                        </button>
                    </div>
                </div>

                {/* Área de scroll */}
                <div className="overflow-y-auto flex-1 p-4">

                    {/* ══════════════════════════════════════════════════════════
                        CARD CAPTURÁVEL (largura = container, para que preview
                        e imagem gerada tenham exatamente o mesmo layout)
                    ══════════════════════════════════════════════════════════ */}
                    <div
                        ref={captureRef}
                        style={{
                            width: '100%',
                            background: '#ffffff',
                            borderRadius: 16,
                            overflow: 'hidden',
                            fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
                            boxShadow: '0 4px 32px rgba(0,0,0,0.15)',
                        }}
                    >
                        {/* ── A: HEADER PRINCIPAL ──────────────────────────── */}
                        <div style={{
                            background: `linear-gradient(135deg, ${BRAND.green} 0%, ${BRAND.greenDark} 100%)`,
                            padding: '20px 20px 16px 20px',
                            position: 'relative',
                            overflow: 'hidden',
                        }}>
                            {/* Decoração geométrica de fundo */}
                            <div style={{
                                position: 'absolute', right: -20, top: -20,
                                width: 120, height: 120,
                                borderRadius: '50%',
                                background: 'rgba(255,255,255,0.06)',
                            }} />
                            <div style={{
                                position: 'absolute', right: 30, bottom: -30,
                                width: 80, height: 80,
                                borderRadius: '50%',
                                background: 'rgba(255,255,255,0.04)',
                            }} />

                            {/* Título centralizado */}
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 8 }}>
                                <div style={{
                                    background: 'rgba(255,255,255,0.15)',
                                    borderRadius: 8,
                                    width: 40, height: 40,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                }}>
                                    <Zap size={22} color={BRAND.yellow} fill={BRAND.yellow} />
                                </div>
                                <div>
                                    <div style={{ color: '#ffffff', fontSize: 22, fontWeight: 900, lineHeight: 1.1, letterSpacing: '-0.02em' }}>
                                        CHAMADA DE REFORÇO
                                    </div>
                                    <div style={{ color: 'rgba(255,255,255,0.65)', fontSize: 11, fontWeight: 500, marginTop: 4 }}>
                                        Precisamos de você neste turno!
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* ── B: DATA / TURNO ──────────────────────────────── */}
                        <div style={{ background: BRAND.greenDark, padding: '14px 20px' }}>
                            <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: 9, fontWeight: 700, letterSpacing: '0.12em', marginBottom: 4 }}>
                                DATA E TURNO
                            </div>
                            <div style={{ color: '#ffffff', fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
                                {formatDateFull(date)}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                {/* Horário */}
                                <div style={{
                                    background: 'rgba(255,255,255,0.08)',
                                    border: '1px solid rgba(255,255,255,0.12)',
                                    borderRadius: 10,
                                    padding: '6px 14px',
                                    display: 'flex', alignItems: 'baseline', gap: 4,
                                }}>
                                    <span style={{ color: BRAND.yellow, fontSize: 22, fontWeight: 900, lineHeight: 1 }}>
                                        {shift.startTime}
                                    </span>
                                    <span style={{ color: 'rgba(255,255,255,0.4)', fontSize: 10 }}>h</span>
                                </div>

                                {/* Grupo do turno */}
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <span style={{ color: 'rgba(255,255,255,0.4)', fontSize: 9, fontWeight: 600, letterSpacing: '0.08em' }}>GRUPO DO TURNO</span>
                                        <div style={{
                                            background: scheduledHex,
                                            borderRadius: 6,
                                            padding: '1px 8px',
                                            color: '#fff',
                                            fontSize: 11,
                                            fontWeight: 800,
                                        }}>
                                            {scheduledGroup}
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <span style={{ color: 'rgba(255,255,255,0.4)', fontSize: 9, fontWeight: 600, letterSpacing: '0.08em' }}>REFORÇO</span>
                                        {isReleased ? (
                                            <div style={{
                                                background: 'rgba(255,255,255,0.15)',
                                                borderRadius: 6,
                                                padding: '2px 8px',
                                                color: '#fff',
                                                fontSize: 9,
                                                fontWeight: 800,
                                                border: '1px solid rgba(255,255,255,0.3)',
                                                letterSpacing: '0.04em',
                                            }}>
                                                ABERTO PARA TODOS
                                            </div>
                                        ) : (
                                            <div style={{
                                                background: reinforcementHex,
                                                borderRadius: 6,
                                                padding: '1px 8px',
                                                color: '#fff',
                                                fontSize: 11,
                                                fontWeight: 800,
                                                border: '1px solid rgba(255,255,255,0.3)',
                                            }}>
                                                {reinforcementGroup}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* ── C: COMPETÊNCIAS ÚTEIS PARA REFORÇO (seção hero) ── */}
                        <div style={{ padding: '16px 20px', background: BRAND.greenLight, borderBottom: `3px solid ${BRAND.green}` }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
                                <div style={{ width: 4, height: 18, background: BRAND.green, borderRadius: 2 }} />
                                <span style={{ color: BRAND.green, fontSize: 11, fontWeight: 900, letterSpacing: '0.1em' }}>
                                    COMPETÊNCIAS ÚTEIS PARA REFORÇO
                                </span>
                                {/* Contador de vagas — amarelo da marca sinaliza posto em aberto */}
                                <span style={{
                                    background: BRAND.yellow, color: BRAND.yellowText,
                                    borderRadius: 20, padding: '1px 7px',
                                    fontSize: 9, fontWeight: 800, marginLeft: 2,
                                }}>
                                    {vacancyStations.length} {vacancyStations.length === 1 ? 'vaga' : 'vagas'}
                                </span>
                            </div>
                            {usefulSkills.length > 0 ? (
                                <div style={{ display: 'flex', flexWrap: 'wrap' }}>
                                    {usefulSkills.map(skill => (
                                        <span key={skill.stationId} style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            background: skill.isDirect ? '#ffffff' : `${BRAND.green}10`,
                                            border: skill.isDirect
                                                ? `2px solid ${BRAND.green}`
                                                : `1.5px dashed ${BRAND.green}88`,
                                            borderRadius: 8,
                                            padding: '5px 10px',
                                            boxShadow: skill.isDirect ? `0 2px 6px ${BRAND.green}30` : 'none',
                                            marginRight: 6,
                                            marginBottom: 6,
                                            fontSize: 11,
                                            fontWeight: skill.isDirect ? 800 : 600,
                                            color: skill.isDirect ? '#0f172a' : '#475569',
                                            letterSpacing: '0.03em',
                                        }}>
                                            {`${skill.isDirect ? '● ' : '⇢ '}${skill.stationName.toUpperCase()}`}
                                        </span>
                                    ))}
                                </div>
                            ) : (
                                /* Sem skills calculadas: mostra os postos em aberto como fallback */
                                <div style={{ display: 'flex', flexWrap: 'wrap' }}>
                                    {vacancyStations.map(ws => (
                                        <span key={ws.id} style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            background: '#ffffff',
                                            border: `2px solid ${BRAND.green}`,
                                            borderRadius: 8, padding: '5px 10px',
                                            marginRight: 6, marginBottom: 6,
                                            fontSize: 11, fontWeight: 800, color: '#0f172a',
                                        }}>
                                            {`● ${ws.name.toUpperCase()}`}
                                        </span>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* ── D: FORMAÇÃO DO TURNO ─────────────────────────── */}
                        <div style={{ padding: '14px 20px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                                <div style={{
                                    width: 4, height: 18,
                                    background: BRAND.green,
                                    borderRadius: 2,
                                }} />
                                <span style={{
                                    color: '#475569',
                                    fontSize: 11,
                                    fontWeight: 900,
                                    letterSpacing: '0.1em',
                                }}>
                                    FORMAÇÃO DO TURNO
                                </span>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                                {visibleStations.map(ws => {
                                    const allocated = allocationsByStation[ws.id] ?? [];
                                    const isVacancy = vacancyStationIds.has(ws.id);
                                    return (
                                        <div key={ws.id} style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            borderRadius: 6,
                                            overflow: 'hidden',
                                            background: isVacancy ? `${BRAND.yellow}20` : '#f8fafc',
                                            border: isVacancy ? `1px solid ${BRAND.yellow}` : '1px solid #e2e8f0',
                                        }}>
                                            {/* Nome do posto */}
                                            <div style={{
                                                width: 130,
                                                padding: '5px 8px',
                                                // Amarelo chapado no rótulo: é o sinal mais forte do card e
                                                // evita confusão com a linha EXTRAS, que usa âmbar claro.
                                                background: isVacancy ? BRAND.yellow : '#f1f5f9',
                                                borderRight: isVacancy ? `2px solid ${BRAND.yellow}` : '1px solid #e2e8f0',
                                                flexShrink: 0,
                                            }}>
                                                <span style={{
                                                    color: isVacancy ? '#3d2b00' : '#475569',
                                                    fontSize: 9,
                                                    fontWeight: 800,
                                                    letterSpacing: '0.06em',
                                                }}>
                                                    {ws.name.toUpperCase()}
                                                </span>
                                            </div>
                                            {/* Funcionários — cada um como chip separado */}
                                            <div style={{
                                                flex: 1,
                                                padding: '4px 8px',
                                                display: 'flex',
                                                flexWrap: 'wrap',
                                                alignItems: 'center',
                                                minHeight: 28,
                                            }}>
                                                {allocated.length > 0 ? (
                                                    allocated.map((emp, idx) => (
                                                        <span key={emp.id} style={{
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            background: isVacancy ? '#ffffff' : '#f1f5f9',
                                                            border: isVacancy ? `1px solid ${BRAND.yellow}` : '1px solid #e2e8f0',
                                                            borderRadius: 4,
                                                            padding: '1px 6px',
                                                            fontSize: 10,
                                                            fontWeight: 700,
                                                            color: isVacancy ? BRAND.yellowText : '#1e293b',
                                                            letterSpacing: '0.02em',
                                                            marginRight: 3,
                                                            marginBottom: 3,
                                                        }}>
                                                            {idx > 0 && <span style={{ marginRight: 3, color: '#94a3b8', fontSize: 8 }}>·</span>}
                                                            {(emp.shortName || emp.name).toUpperCase()}
                                                        </span>
                                                    ))
                                                ) : (
                                                    <span style={{ fontSize: 9, color: '#94a3b8' }}>—</span>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}

                                {/* Treinamento (se houver) */}
                                {trainingEmployees.length > 0 && (
                                    <div style={{
                                        display: 'flex', alignItems: 'center',
                                        borderRadius: 6, overflow: 'hidden',
                                        background: '#eef2ff', border: '1px solid #c7d2fe',
                                    }}>
                                        <div style={{
                                            width: 130, padding: '5px 8px',
                                            background: '#e0e7ff', borderRight: '1px solid #c7d2fe', flexShrink: 0,
                                        }}>
                                            <span style={{ color: '#4338ca', fontSize: 9, fontWeight: 800, letterSpacing: '0.06em' }}>
                                                TREINAMENTO
                                            </span>
                                        </div>
                                        <div style={{ flex: 1, padding: '4px 8px', display: 'flex', flexWrap: 'wrap' }}>
                                            {trainingEmployees.map(emp => (
                                                <span key={emp.id} style={{ fontSize: 10, fontWeight: 600, color: '#3730a3', marginRight: 6, marginBottom: 3 }}>
                                                    {(emp.shortName || emp.name).toUpperCase()}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {/* Extras (se houver) */}
                                {extrasEmployees.length > 0 && (
                                    <div style={{
                                        display: 'flex', alignItems: 'center',
                                        borderRadius: 6, overflow: 'hidden',
                                        background: '#fffbeb', border: '1px solid #fde68a',
                                    }}>
                                        <div style={{
                                            width: 130, padding: '5px 8px',
                                            background: '#fef3c7', borderRight: '1px solid #fde68a', flexShrink: 0,
                                        }}>
                                            <span style={{ color: '#92400e', fontSize: 9, fontWeight: 800, letterSpacing: '0.06em' }}>
                                                EXTRAS
                                            </span>
                                        </div>
                                        <div style={{ flex: 1, padding: '4px 8px', display: 'flex', flexWrap: 'wrap' }}>
                                            {extrasEmployees.map(emp => (
                                                <span key={emp.id} style={{ fontSize: 10, fontWeight: 600, color: '#78350f', marginRight: 6, marginBottom: 3 }}>
                                                    {(emp.shortName || emp.name).toUpperCase()}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* ── E: AUSÊNCIAS (se houver) ─────────────────────── */}
                        {absentEntries.length > 0 && (
                            <div style={{ padding: '0 20px 14px 20px' }}>
                                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 12 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                                        <div style={{ width: 4, height: 14, background: '#ef4444', borderRadius: 2 }} />
                                        <span style={{ color: '#64748b', fontSize: 10, fontWeight: 800, letterSpacing: '0.1em' }}>
                                            AUSÊNCIAS
                                        </span>
                                    </div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap' }}>
                                        {absentEntries.map(({ emp, label }) => (
                                            <span key={emp.id} style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                background: '#fef2f2', border: '1px solid #fecaca',
                                                borderRadius: 6, padding: '3px 8px',
                                                marginRight: 4, marginBottom: 4,
                                                fontSize: 10, fontWeight: 700, color: '#1e293b',
                                            }}>
                                                {`${(emp.shortName || emp.name).toUpperCase()} `}
                                                <span style={{
                                                    background: '#ef4444', color: '#fff',
                                                    borderRadius: 4, padding: '1px 4px',
                                                    fontSize: 8, fontWeight: 700,
                                                    flexShrink: 0,
                                                }}>
                                                    {label.toUpperCase()}
                                                </span>
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* ── RODAPÉ ───────────────────────────────────────── */}
                        <div style={{
                            background: '#f8fafc',
                            borderTop: '1px solid #e2e8f0',
                            padding: '8px 20px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                        }}>
                            <span style={{ color: '#94a3b8', fontSize: 9, fontWeight: 500 }}>
                                Gerado em {geradoEm}
                            </span>
                            <div style={{
                                display: 'flex', alignItems: 'center', gap: 4,
                                background: BRAND.green,
                                borderRadius: 20, padding: '2px 8px',
                            }}>
                                <Zap size={8} color={BRAND.yellow} fill={BRAND.yellow} />
                                <span style={{ color: '#fff', fontSize: 8, fontWeight: 800, letterSpacing: '0.05em' }}>
                                    GP REFINO
                                </span>
                            </div>
                        </div>
                    </div>
                    {/* fim captureRef */}
                </div>
            </div>
        </div>
    );
};

export default ReinforcementPropagandaModal;
