import React from 'react';
import { Eye } from 'lucide-react';
import { UserRole } from '../types';
import { isRoleSuperiorOrEqual, ROLE_LABELS } from '../utils/permissions';

interface RoleSimulationSelectProps {
    /**
     * Papel REAL do usuário — nunca o efetivo/simulado.
     * É ele que decide a visibilidade do controle e limita o escalonamento;
     * usar o papel efetivo aqui faria o seletor sumir assim que o admin
     * simulasse um papel inferior, prendendo-o na simulação.
     */
    realUserRole: UserRole;
    simulatedRole: UserRole | null;
    onChange: (role: UserRole | null) => void;
    /** 'compact' = rodapé da sidebar (coluna estreita); 'inline' = barra de ações do Menu Apps. */
    variant?: 'compact' | 'inline';
    className?: string;
}

/**
 * Quem pode simular outro perfil. Exportado para que os call-sites decidam se
 * renderizam o contêiner ao redor, sem reimplementar a regra.
 */
export const canSimulateRole = (realUserRole: UserRole): boolean =>
    realUserRole === UserRole.ADMIN || realUserRole === UserRole.GERENTE;

/** Rótulos curtos usados na sidebar (coluna de 80px). */
const SHORT_LABELS: Partial<Record<UserRole, string>> = {
    [UserRole.GERENTE]: 'GERENTE',
    [UserRole.COORDENADOR]: 'COORD.',
    [UserRole.SUPERVISOR]: 'SUPERV.',
    [UserRole.FACILITADOR]: 'FACIL.',
    [UserRole.EMPREGADO]: 'EMPREG.',
};

/** Papéis simuláveis, na ordem em que aparecem no select. */
const SIMULABLE_ROLES: UserRole[] = [
    UserRole.GERENTE,
    UserRole.COORDENADOR,
    UserRole.SUPERVISOR,
    UserRole.FACILITADOR,
    UserRole.EMPREGADO,
];

/**
 * Seletor de simulação de perfil. Concentra num único lugar a regra de quem pode
 * simular e a guarda anti-escalonamento, já que o controle aparece em mais de uma
 * tela (rodapé da sidebar e barra de ações do Menu Apps).
 */
const RoleSimulationSelect: React.FC<RoleSimulationSelectProps> = ({
    realUserRole,
    simulatedRole,
    onChange,
    variant = 'inline',
    className = '',
}) => {
    // Apenas Administrador e Gerente simulam outros perfis.
    if (!canSimulateRole(realUserRole)) return null;

    const isCompact = variant === 'compact';
    const label = (role: UserRole) => (isCompact ? SHORT_LABELS[role] ?? role : ROLE_LABELS[role] ?? role);

    const handleChange = (value: string) => {
        if (value === 'SELF') { onChange(null); return; }
        const target = value as UserRole;
        // Impede escalonamento de privilégio: só permite simular papéis
        // hierarquicamente iguais ou inferiores ao papel real do usuário.
        // (Ex.: um Gerente nunca pode visualizar como Administrador.)
        if (isRoleSuperiorOrEqual(realUserRole, target)) {
            onChange(target === realUserRole ? null : target);
        }
    };

    // Opções abaixo (ou iguais) ao papel real; a opção "SELF" cobre o próprio papel.
    const options = SIMULABLE_ROLES.filter(
        role => role !== realUserRole && isRoleSuperiorOrEqual(realUserRole, role)
    );

    const compactSelect = (
        <select
            aria-label="Simular perfil"
            className="w-full bg-white text-slate-800 text-[9px] p-1 rounded border border-slate-200 outline-none"
            value={simulatedRole || 'SELF'}
            onChange={(e) => handleChange(e.target.value)}
        >
            {/* Opção "self" (sem simulação), rotulada com o papel real do usuário */}
            <option value="SELF">{realUserRole === UserRole.ADMIN ? 'ADMIN' : 'GERENTE'}</option>
            {options.map(role => (
                <option key={role} value={role}>{label(role)}</option>
            ))}
        </select>
    );

    if (isCompact) {
        return (
            <div className={`mt-2 mb-2 p-1.5 rounded border text-center ${simulatedRole ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'} ${className}`}>
                <div className="flex items-center justify-center gap-1 text-[9px] text-slate-500 uppercase font-bold mb-1">
                    <Eye size={10} /> Simular
                </div>
                {compactSelect}
            </div>
        );
    }

    return (
        <div className={`relative flex items-center ${className}`}>
            <Eye
                size={16}
                className={`pointer-events-none absolute left-3 ${simulatedRole ? 'text-amber-600' : 'text-slate-400'}`}
            />
            <select
                aria-label="Simular perfil"
                className={`w-full appearance-none rounded-xl border pl-9 pr-3 min-h-[44px] text-sm font-semibold shadow-sm outline-none transition-colors focus:border-[#007f3f] ${simulatedRole ? 'bg-amber-50 border-amber-300 text-amber-800' : 'bg-white border-slate-200 text-slate-600'}`}
                value={simulatedRole || 'SELF'}
                onChange={(e) => handleChange(e.target.value)}
            >
                <option value="SELF">{`Ver como ${ROLE_LABELS[realUserRole] ?? realUserRole} (eu)`}</option>
                {options.map(role => (
                    <option key={role} value={role}>{`Ver como ${label(role)}`}</option>
                ))}
            </select>
        </div>
    );
};

export default RoleSimulationSelect;
