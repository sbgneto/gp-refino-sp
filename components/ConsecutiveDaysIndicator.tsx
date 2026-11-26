import React from 'react';

interface Props {
    streak: number;
    className?: string;
}

/**
 * Indicador visual de "cansaço" (dias consecutivos de trabalho).
 * Exibe um gráfico circular tipo "donut" que preenche conforme os dias trabalhados (escala de 1 a 7).
 * O número de dias é exibido no centro para facilitar a leitura.
 * 
 * Objetivo: Reduzir a altura dos cards e melhorar a visibilidade.
 */
const ConsecutiveDaysIndicator: React.FC<Props> = React.memo(({ streak, className = '' }) => {
    // Escala de preenchimento de 1 a 7 dias para o gráfico.
    const displayStreak = Math.min(streak, 7);
    const percentage = (displayStreak / 7) * 100;

    // Definição de cores baseada na severidade do streak (mantendo lógica original)
    let color = '#22c55e'; // Verde (1-3 dias)
    let textColorClass = 'text-green-700 dark:text-green-400';
    let ringColorClass = 'ring-green-100 dark:ring-green-900/30';
    let isViolating = streak >= 7;

    if (streak >= 7) {
        color = '#dc2626'; // Vermelho Escuro (7+ dias)
        textColorClass = 'text-red-700 dark:text-red-400';
        ringColorClass = 'ring-red-200 dark:ring-red-900/50';
    } else if (streak >= 6) {
        color = '#ef4444'; // Vermelho (6 dias)
        textColorClass = 'text-red-600 dark:text-red-400';
        ringColorClass = 'ring-red-100 dark:ring-red-900/30';
    } else if (streak >= 4) {
        color = '#eab308'; // Amarelo (4-5 dias)
        textColorClass = 'text-yellow-700 dark:text-yellow-400';
        ringColorClass = 'ring-yellow-100 dark:ring-yellow-900/30';
    }

    // Configurações do SVG para o Donut
    const size = 20;
    const strokeWidth = 2.5;
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const offset = circumference - (percentage / 100) * circumference;

    return (
        <div 
            className={`relative flex-shrink-0 w-5 h-5 flex items-center justify-center rounded-full ring-1 ${ringColorClass} shadow-sm bg-white dark:bg-slate-900 ${isViolating ? 'animate-pulse' : ''} ${className}`}
            title={`Cansaço: ${streak} dias consecutivos`}
        >
            <svg className="absolute inset-0 transform -rotate-90" width={size} height={size}>
                {/* Círculo de fundo */}
                <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="transparent"
                    stroke="currentColor"
                    strokeWidth={strokeWidth}
                    className="text-slate-100 dark:text-slate-800"
                />
                {/* Círculo de progresso */}
                <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="transparent"
                    stroke={color}
                    strokeWidth={strokeWidth}
                    strokeDasharray={circumference}
                    strokeDashoffset={offset}
                    strokeLinecap="round"
                    className="transition-all duration-500 ease-in-out"
                />
            </svg>

            {/* Número centralizado */}
            <span className={`relative z-10 text-[10px] font-black leading-none ${textColorClass}`}>
                {streak}
            </span>
        </div>
    );
});

export default ConsecutiveDaysIndicator;
