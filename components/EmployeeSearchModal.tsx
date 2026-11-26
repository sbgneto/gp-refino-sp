import React, { useState, useEffect, useRef } from 'react';
import EmployeeAvatar from './EmployeeAvatar';
import { Search, X, User, Hash, Key } from 'lucide-react';
import { Employee } from '../types';
import { isEmployeeRetiredOnDate } from '../utils/scheduleUtils';
import { getTodayLocal } from '../utils/dateUtils';

interface EmployeeSearchModalProps {
    isOpen: boolean;
    onClose: () => void;
    employees: Employee[];
    onSelectEmployee: (employeeId: string) => void;
    initialQuery?: string;
}

const EmployeeSearchModal: React.FC<EmployeeSearchModalProps> = ({
    isOpen,
    onClose,
    employees,
    onSelectEmployee,
    initialQuery = ''
}) => {
    const [query, setQuery] = useState(initialQuery);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (isOpen) {
            setQuery(initialQuery);
            // Focar input após um pequeno atraso para garantir que o modal seja renderizado
            setTimeout(() => {
                inputRef.current?.focus();
            }, 50);
        }
    }, [isOpen, initialQuery]);

    if (!isOpen) return null;

    const filteredEmployees = employees.filter(emp => {
        // Ignorar empregados do sistema
        if (emp.name === 'SYSTEM' || emp.shortName === 'SYSTEM' || emp.shortName === 'SYS') return false;
        
        const searchStr = query.toLowerCase();
        return (
            emp.name.toLowerCase().includes(searchStr) ||
            emp.key.toLowerCase().includes(searchStr) ||
            emp.matricula.toLowerCase().includes(searchStr)
        );
    }).slice(0, 10); // Limitar a 10 resultados para desempenho e UI

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Escape') {
            onClose();
        } else if (e.key === 'Enter' && filteredEmployees.length > 0) {
            onSelectEmployee(filteredEmployees[0].id);
            onClose();
        }
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-start justify-center pt-20 bg-black/50 backdrop-blur-sm p-4" onClick={onClose}>
            <div 
                className="bg-white dark:bg-slate-800 w-full max-w-2xl rounded-xl shadow-2xl overflow-hidden border border-slate-200 dark:border-slate-700"
                onClick={e => e.stopPropagation()}
            >
                <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex items-center gap-3">
                    <Search className="w-5 h-5 text-slate-400" />
                    <input
                        ref={inputRef}
                        type="text"
                        className="flex-1 bg-transparent border-none outline-none text-lg text-slate-900 dark:text-white placeholder-slate-400"
                        placeholder="Pesquisar por nome, chave ou matrícula..."
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        onKeyDown={handleKeyDown}
                    />
                    <button 
                        onClick={onClose}
                        className="p-1 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition-colors"
                    >
                        <X className="w-5 h-5 text-slate-400" />
                    </button>
                </div>

                <div className="max-h-[60vh] overflow-y-auto">
                    {filteredEmployees.length > 0 ? (
                        <div className="p-2">
                            {filteredEmployees.map((emp) => (
                                <button
                                    key={emp.id}
                                    className="w-full flex items-center gap-4 p-3 hover:bg-slate-50 dark:hover:bg-slate-700/50 rounded-lg transition-colors text-left group"
                                    onClick={() => {
                                        onSelectEmployee(emp.id);
                                        onClose();
                                    }}
                                >
                                    <div className="w-12 h-12 rounded-full overflow-hidden bg-slate-100 dark:bg-slate-700 flex-shrink-0 border-2 border-transparent group-hover:border-blue-500 transition-colors">
                                        <EmployeeAvatar
                                            photoUrl={emp.photoUrl}
                                            name={emp.shortName || emp.name}
                                            className="w-full h-full"
                                            grayscale={isEmployeeRetiredOnDate(emp, getTodayLocal())}
                                        />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                                            {emp.name}
                                        </div>
                                        <div className="flex items-center gap-4 text-sm text-slate-500 dark:text-slate-400">
                                            <span className="flex items-center gap-1">
                                                <Key className="w-3 h-3" />
                                                {emp.key}
                                            </span>
                                            <span className="flex items-center gap-1">
                                                <Hash className="w-3 h-3" />
                                                {emp.matricula}
                                            </span>
                                        </div>
                                    </div>
                                </button>
                            ))}
                        </div>
                    ) : (
                        <div className="p-8 text-center text-slate-500 dark:text-slate-400">
                            {query ? 'Nenhum empregado encontrado.' : 'Comece a digitar para pesquisar...'}
                        </div>
                    )}
                </div>

                {filteredEmployees.length > 0 && (
                    <div className="p-3 bg-slate-50 dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-700 flex justify-between items-center text-xs text-slate-400">
                        <span>Pressione <kbd className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 font-sans">Enter</kbd> para selecionar o primeiro</span>
                        <span>Pressione <kbd className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 font-sans">Esc</kbd> para fechar</span>
                    </div>
                )}
            </div>
        </div>
    );
};

export default EmployeeSearchModal;
