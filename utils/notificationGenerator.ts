import { Employee, EmployeeRecord } from "../types";
import { formatDate } from "./dateUtils";

interface NotificationContext {
    type: 'CREATE' | 'UPDATE' | 'DELETE' | 'PROFILE_UPDATE';
    record?: EmployeeRecord;
    allocation?: any; // DailyAllocation type loose
    employee: Employee;
    authorName: string;
    detailsExtras?: string;
}

/** Conteúdo pronto para envio via Web Push (texto puro, sem markdown). */
export interface PushNotificationContent {
    title: string;
    body: string;
}

// formatDate importado de dateUtils.ts

const getPeriodString = (start: string, end?: string) => {
    if (!start) return 'N/A';
    const s = formatDate(start);
    if (!end || end === start) return s;

    const e = formatDate(end);

    // Para o cálculo de dias, usamos a diferença de tempo considerando apenas as datas
    const dStart = new Date(start + 'T00:00:00');
    const dEnd = new Date((end || start) + 'T00:00:00');

    const diffTime = Math.abs(dEnd.getTime() - dStart.getTime());
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
    return `${s} a ${e} (${diffDays} dias)`;
};

// TEMPLATES POR CATEGORIA (title fixo + body interpolado)
const TEMPLATES = {
    // --- ALLOCATIONS (ALOCAÇÕES) ---
    ALLOCATION_CREATE: { title: "📅 Nova Escala Definida!", body: "Funcionário: {name}\nPosto: {station}\nData: {date}" },
    ALLOCATION_UPDATE: { title: "🔄 Mudança na Escala!", body: "Funcionário: {name}\nData: {date}\nNovo Posto: {station}" },
    ALLOCATION_DELETE: { title: "❌ Alocação Removida!", body: "Funcionário: {name}\nData: {date}\nPosto Anterior: {station}" },

    // --- VACATION (FÉRIAS) ---
    VACATION_CREATE: { title: "🌴 Férias Agendadas!", body: "Funcionário: {name}\nPeríodo: {period}" },
    VACATION_UPDATE: { title: "✏️ Férias Atualizadas!", body: "Funcionário: {name}\nNovo Período: {period}" },

    // --- TRAINING (TREINAMENTO) ---
    TRAINING_CREATE: { title: "📚 Novo Treinamento!", body: "Funcionário: {name}\nAssunto: {value}\nPeríodo: {period}" },

    // --- ABSENCE (FALTA/AUSENCIA) ---
    ABSENCE_CREATE: { title: "⚠️ Aviso de Ausência!", body: "Funcionário: {name}\nMotivo: {value}\nPeríodo: {period}" },

    // --- REINFORCEMENT (REFORÇO) ---
    REINFORCEMENT_CREATE: { title: "🚀 Reforço Agendado!", body: "Funcionário: {name}\nData: {period}" },

    // --- PHTT ---
    PHTT_CREATE: { title: "⏱️ Registro de PHTT!", body: "Funcionário: {name}\nPeríodo: {period}" },

    // --- PHT ---
    PHT_CREATE: { title: "🕒 Registro de PHT!", body: "Funcionário: {name}\nData: {period}" },

    // --- CONHECIMENTO ---
    CONHECIMENTO_CREATE: { title: "🎓 Novo Conhecimento!", body: "Funcionário: {name}\nPosto: {value}\nDesde: {period}" },

    // --- ATRIBUIÇÃO ---
    ATRIBUICAO_CREATE: { title: "📋 Nova Atribuição!", body: "Funcionário: {name}\nAtribuição: {value}\nPeríodo: {period}" },

    // --- PERFIL ---
    PROFILE_UPDATE: { title: "👤 Perfil Atualizado!", body: "O colaborador {name} teve seus dados cadastrais atualizados." },

    // --- PERMUTA ---
    PERMUTA_CREATE: { title: "🔄 Troca de Turno (Permuta)!", body: "Funcionário: {name}\nData: {period}" },

    // --- GENERIC CREATE ---
    GENERIC_CREATE: { title: "🆕 Novo Registro!", body: "Funcionário: {name}\nTipo: {type}\nDescrição: {value}\nPeríodo: {period}" },

    // --- GENERIC UPDATE ---
    GENERIC_UPDATE: { title: "✏️ Registro Atualizado!", body: "Funcionário: {name}\nTipo: {type}\nNovo Valor: {value}\nPeríodo: {period}" },

    // --- GENERIC DELETE ---
    GENERIC_DELETE: { title: "🗑️ Registro Removido!", body: "Funcionário: {name}\nTipo: {type}\nValor: {value}\nData/Período Ref.: {start_date}" }
};

export const generatePushNotification = (ctx: NotificationContext): PushNotificationContent => {
    const { type, record, allocation, employee, authorName, detailsExtras } = ctx;
    const name = employee.shortName;

    // VARIÁVEIS COMUNS
    let template: { title: string; body: string } = TEMPLATES.GENERIC_CREATE;
    let body = "";

    // --- LÓGICA PARA ALOCAÇÕES ---
    if (type === 'PROFILE_UPDATE') {
        template = TEMPLATES.PROFILE_UPDATE;
        body = template.body.replace(/{name}/g, name);
    } else if (allocation) {
        const date = formatDate(allocation.date);
        const station = allocation.stationName || 'N/A';

        if (type === 'CREATE') template = TEMPLATES.ALLOCATION_CREATE;
        else if (type === 'UPDATE') template = TEMPLATES.ALLOCATION_UPDATE;
        else if (type === 'DELETE') template = TEMPLATES.ALLOCATION_DELETE;

        body = template.body
            .replace(/{name}/g, name)
            .replace(/{date}/g, date)
            .replace(/{station}/g, station);

    } else if (record) {
        // --- LÓGICA PARA REGISTROS ---
        const period = getPeriodString(record.startDate, record.endDate);
        const start_date = formatDate(record.startDate);
        const value = record.value || 'N/A';
        const recType = record.type as string;

        // SELEÇÃO DE TEMPLATE INTELIGENTE
        if (type === 'CREATE') {
            if (value === 'FÉRIAS' || recType === 'FÉRIAS' || (recType === 'AUSENCIA' && value === 'FÉRIAS')) {
                template = TEMPLATES.VACATION_CREATE;
            } else if (recType === 'TREINAMENTO') {
                template = TEMPLATES.TRAINING_CREATE;
            } else if (recType === 'CONHECIMENTO') {
                template = TEMPLATES.CONHECIMENTO_CREATE;
            } else if (recType === 'ATRIBUICAO') {
                template = TEMPLATES.ATRIBUICAO_CREATE;
            } else if (recType === 'AUSENCIA' || value === 'FALTA') {
                template = TEMPLATES.ABSENCE_CREATE;
            } else if (recType === 'REFORCO') {
                template = TEMPLATES.REINFORCEMENT_CREATE;
            } else if (recType === 'PHTT') {
                template = TEMPLATES.PHTT_CREATE;
            } else if (recType === 'PHT') {
                template = TEMPLATES.PHT_CREATE;
            } else if (recType === 'PERMUTA') {
                template = TEMPLATES.PERMUTA_CREATE;
            } else {
                template = TEMPLATES.GENERIC_CREATE;
            }
        } else if (type === 'UPDATE') {
            if (value === 'FÉRIAS' || recType === 'FÉRIAS' || (recType === 'AUSENCIA' && value === 'FÉRIAS')) {
                template = TEMPLATES.VACATION_UPDATE;
            } else {
                template = TEMPLATES.GENERIC_UPDATE;
            }
        } else if (type === 'DELETE') {
            template = TEMPLATES.GENERIC_DELETE;
        }

        // INTERPOLAÇÃO
        body = template.body
            .replace(/{name}/g, name)
            .replace(/{period}/g, period)
            .replace(/{start_date}/g, start_date)
            .replace(/{value}/g, value)
            .replace(/{type}/g, recType);
    }

    // ADICIONAR DETALHES EXTRAS SE HOUVER
    if (detailsExtras && detailsExtras.trim().length > 0) {
        body += `\n${detailsExtras.trim()}`;
    }

    // ADICIONAR RODAPÉ COM AUTOR
    body += `\nPor: ${authorName}`;

    return { title: template.title, body };
};
