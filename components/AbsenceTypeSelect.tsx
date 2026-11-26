import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Lock } from 'lucide-react';
import { AbsenceType, UserRole } from '../types';
import { isRoleSuperiorOrEqual, ROLE_LABELS } from '../utils/permissions';

interface AbsenceTypeSelectProps {
    value: string;
    onChange: (value: string) => void;
    absenceTypes: AbsenceType[];
    currentUserRole: UserRole;
    /** Filtro adicional (ex: ocultar FOLGA BRIGADISTA se empregado não é brigadista) */
    extraFilter?: (a: AbsenceType) => boolean;
}

export default function AbsenceTypeSelect({ value, onChange, absenceTypes, currentUserRole, extraFilter }: AbsenceTypeSelectProps) {
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            // composedPath atravessa o Shadow DOM (app SharePoint): no nível do
            // document, e.target é retargetado para o host, então `contains(e.target)`
            // dá sempre falso e fecharia o menu antes do clique na opção registrar.
            const path = (e as MouseEvent & { composedPath?: () => EventTarget[] }).composedPath?.() ?? [];
            if (containerRef.current && !path.includes(containerRef.current)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const visibleTypes = absenceTypes
        .filter(a => a.name !== 'FÉRIAS')
        .filter(a => extraFilter ? extraFilter(a) : true);

    return (
        <div ref={containerRef} className="relative w-full">
            <button
                type="button"
                className="w-full border p-2 rounded bg-white text-left flex items-center justify-between"
                onClick={() => setIsOpen(!isOpen)}
            >
                <span className={value ? 'text-slate-900' : 'text-slate-400'}>
                    {value || 'Selecione o Motivo'}
                </span>
                <ChevronDown size={16} className={`text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
            </button>

            {isOpen && (
                <div className="absolute z-50 w-full mt-1 bg-white border rounded-lg shadow-lg max-h-64 overflow-y-auto">
                    <div
                        className="px-3 py-2 text-slate-400 hover:bg-slate-50 cursor-pointer text-sm border-b"
                        onClick={() => { onChange(''); setIsOpen(false); }}
                    >
                        Selecione o Motivo
                    </div>
                    {visibleTypes.map(a => {
                        const canUse = isRoleSuperiorOrEqual(currentUserRole, a.creationRole as UserRole);
                        const roleLabel = ROLE_LABELS[a.creationRole] || a.creationRole;

                        return (
                            <div
                                key={a.id}
                                className={`group relative px-3 py-2 text-sm flex items-center justify-between gap-2 transition-colors ${
                                    canUse
                                        ? 'hover:bg-blue-50 cursor-pointer text-slate-900'
                                        : 'cursor-not-allowed text-slate-400 bg-slate-50/80'
                                } ${value === a.name ? 'bg-blue-100 font-medium' : ''}`}
                                onClick={() => {
                                    if (canUse) {
                                        onChange(a.name);
                                        setIsOpen(false);
                                    }
                                }}
                            >
                                <span className={!canUse ? 'line-through decoration-slate-300' : ''}>{a.name}</span>
                                {!canUse && (
                                    <>
                                        <span className="inline-flex items-center gap-1 text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full font-semibold whitespace-nowrap shrink-0">
                                            <Lock size={10} />
                                            {roleLabel}
                                        </span>
                                        {/* Tooltip */}
                                        <div className="pointer-events-none absolute right-0 top-full mt-1 z-[60] hidden group-hover:block">
                                            <div className="bg-slate-800 text-white text-[11px] px-3 py-1.5 rounded-md shadow-lg whitespace-nowrap">
                                                Requer perfil: <strong>{roleLabel}</strong> ou superior
                                            </div>
                                        </div>
                                    </>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
