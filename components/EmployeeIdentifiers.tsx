
import React from 'react';

interface EmployeeIdentifiersProps {
    matricula?: string;
    chave?: string;
    /** Classes de tamanho/alinhamento — a cor e a fonte já vêm do componente. */
    className?: string;
}

/**
 * Matrícula e chave do empregado, na mesma ordem e grafia em toda a UI.
 *
 * Omite o que estiver vazio em vez de mostrar rótulo sem valor: empregado de
 * apoio é cadastrado sem chave, e "CHAVE:" sozinho parece dado faltando.
 */
const EmployeeIdentifiers: React.FC<EmployeeIdentifiersProps> = ({ matricula, chave, className = '' }) => {
    const matriculaLimpa = matricula?.trim();
    const chaveLimpa = chave?.trim();

    if (!matriculaLimpa && !chaveLimpa) return null;

    return (
        <div className={`flex items-center gap-1.5 font-mono uppercase text-slate-500 ${className}`}>
            {matriculaLimpa && <span>MAT: {matriculaLimpa}</span>}
            {matriculaLimpa && chaveLimpa && <span className="text-slate-300">•</span>}
            {chaveLimpa && <span>CHAVE: {chaveLimpa}</span>}
        </div>
    );
};

export default EmployeeIdentifiers;
