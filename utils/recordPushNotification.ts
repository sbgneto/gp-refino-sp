import { Employee, EmployeeRecord, WorkStationWithConfig } from '../types';
import { pushService } from '../services/PushService';
import { generatePushNotification } from './notificationGenerator';
import { slugify } from './stringUtils';
import { View, VIEW_SLUGS } from './viewSlugs';

type RecordChangeKind = 'CREATE' | 'UPDATE' | 'DELETE';

const PREF_KEY_BY_KIND: Record<RecordChangeKind, 'record_created' | 'record_edited' | 'record_deleted'> = {
    CREATE: 'record_created',
    UPDATE: 'record_edited',
    DELETE: 'record_deleted'
};

/**
 * Reforço é registro E escalação ao mesmo tempo. Muitos empregados ligam
 * "Nova Alocação" (allocation_*) mas não "Evento Criado" (record_*), e o reforço
 * caía só no record_* — por isso não chegava. Para REFORCO, qualquer uma das
 * duas preferências vale.
 */
const ALLOC_PREF_KEY_BY_KIND: Record<RecordChangeKind, 'allocation_created' | 'allocation_edited' | 'allocation_deleted'> = {
    CREATE: 'allocation_created',
    UPDATE: 'allocation_edited',
    DELETE: 'allocation_deleted'
};

/** `true` quando o empregado optou por receber push desta mudança de registro. */
export const wantsRecordPush = (employee: Employee, recordType: string, kind: RecordChangeKind): boolean => {
    const prefs = employee.notification_preferences as Record<string, boolean | undefined> | undefined;
    if (recordType === 'REFORCO') {
        return prefs?.[PREF_KEY_BY_KIND[kind]] === true || prefs?.[ALLOC_PREF_KEY_BY_KIND[kind]] === true;
    }
    return prefs?.[PREF_KEY_BY_KIND[kind]] === true;
};

/**
 * Linhas extras do corpo da notificação, montadas a partir de `details`.
 * `details` já parseado (objeto), como vem do JSONB.
 */
export const buildRecordPushExtras = (
    record: Pick<EmployeeRecord, 'type' | 'value' | 'comment'>,
    details: any,
    adminStations: WorkStationWithConfig[]
): string => {
    const parts: string[] = [];
    if (details) {
        if (details.group) parts.push(`Grupo: ${details.group}`);
        if (record.type === 'PHTT' && details.impact) parts.push(`Impacto Saldo: ${details.impact}h`);
        if (record.type === 'REFORCO' && details.justificationName) parts.push(`Motivo: ${details.justificationName}`);
        if (details.admStationId) {
            const station = adminStations.find(s => s.id === details.admStationId || s.name === details.admStationId);
            parts.push(`Posto (ADM): ${station ? station.name : details.admStationId}`);
        }
        if (details.details) parts.push(`Obs: ${details.details}`);
    }

    let extras = parts.length > 0 ? '\n' + parts.join('\n') : '';

    // TREINAMENTO/CONHECIMENTO/ATRIBUICAO guardam um id de posto em `value`;
    // repeti-lo no corpo não diz nada a quem lê.
    const hideValue = ['TREINAMENTO', 'CONHECIMENTO', 'ATRIBUICAO'].includes(record.type);
    if (record.value && !hideValue) extras += `\nValor: ${record.value}`;
    if (record.comment) extras += `\nComentário: "${record.comment}"`;
    return extras;
};

/**
 * Avisa o empregado afetado sobre a criação/alteração/exclusão de um registro,
 * respeitando as preferências dele. Fire-and-forget (ver `PushService.send`).
 *
 * Todo caminho que grava em `employee_records` precisa passar por aqui — a tela
 * de Registros escrevia direto no Supabase e por isso alterações e exclusões
 * feitas por lá nunca notificavam ninguém.
 *
 * Quem faz a alteração não recebe push da própria ação: o filtro de remetente
 * está na Edge Function `send-user-push`.
 */
export const notifyRecordChange = (params: {
    kind: RecordChangeKind;
    record: EmployeeRecord;
    employee: Employee;
    sector: { id: string; name: string };
    authorName: string;
    detailsExtras?: string;
}): void => {
    const { kind, record, employee, sector, authorName, detailsExtras } = params;
    if (!wantsRecordPush(employee, record.type, kind)) return;

    const push = generatePushNotification({
        type: kind,
        record,
        employee,
        authorName,
        detailsExtras
    });

    pushService.send({
        sectorId: sector.id,
        employeeIds: [employee.id],
        title: push.title,
        body: push.body,
        // Clique na notificação abre o Diário na data de início da ocorrência
        url: `/${slugify(sector.name)}/${VIEW_SLUGS[View.DAILY]}/${record.startDate}`,
        tag: `record-${record.id}`
    });
};
