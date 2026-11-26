import { supabase } from '../supabase';

export type ActionType =
    // AÇÕES DE DADOS
    | 'ALLOCATION'
    | 'DEALLOCATION'
    | 'AUTO_ALLOCATION'
    | 'RECORD_CREATE'
    | 'RECORD_UPDATE'
    | 'RECORD_DELETE'
    | 'SHIFT_RELEASE'
    | 'SHIFT_LOCK'
    | 'LAYOUT_PASTE'
    // AÇÕES DE USABILIDADE
    | 'NAVIGATE'
    | 'CLICK'
    | 'ATTEMPT'
    | 'ERROR'
    | 'LOGIN'
    | 'LOGOUT'
    | 'INSERT'
    | 'UPDATE'
    | 'DELETE'
    // NOTIFICAÇÕES PUSH
    | 'PUSH_SEND';

export type AuditCategory = 'DATA' | 'USABILITY' | 'SECURITY';

export interface AuditLogEntry {
    action_type: ActionType;
    category: AuditCategory;
    table_name?: string;
    record_id?: string;
    user_id: string;
    user_name: string;
    sector_id?: string;
    details?: any;
    id?: string;
    created_at?: string;
}

class AuditService {
    /**
     * Registra uma ação genérica na tabela audit_logs.
     * Útil para rastrear o que os usuários estão fazendo no sistema.
     */
    async log(entry: AuditLogEntry) {
        try {
            const { error } = await supabase.from('audit_logs').insert({
                action_type: entry.action_type,
                category: entry.category,
                table_name: entry.table_name,
                record_id: entry.record_id,
                user_id: entry.user_id,
                user_name: entry.user_name,
                sector_id: entry.sector_id,
                details: entry.details,
                created_at: entry.created_at || new Date().toISOString()
            });

            if (error) {
                console.error('AuditService: Erro ao registrar ação', error);
            }
        } catch (err) {
            console.error('AuditService: Erro inesperado', err);
        }
    }

    /**
     * Registra múltiplas entradas em um único lote (batch).
     * Mais eficiente para salvar muitas alterações de uma vez.
     * Implementa chunking para evitar limites de tamanho de requisição.
     */
    async logBatch(entries: AuditLogEntry[]) {
        if (entries.length === 0) return;

        const BATCH_SIZE = 100;
        const promises = [];
        
        try {
            for (let i = 0; i < entries.length; i += BATCH_SIZE) {
                const batch = entries.slice(i, i + BATCH_SIZE);
                const dbEntries = batch.map(entry => ({
                    action_type: entry.action_type,
                    category: entry.category,
                    table_name: entry.table_name,
                    record_id: entry.record_id,
                    user_id: entry.user_id,
                    user_name: entry.user_name,
                    sector_id: entry.sector_id,
                    details: entry.details,
                    created_at: entry.created_at || new Date().toISOString()
                }));

                promises.push(supabase.from('audit_logs').insert(dbEntries));
            }

            const results = await Promise.all(promises);
            results.forEach((res, index) => {
                if (res.error) {
                    console.error(`AuditService: Erro ao registrar lote (chunk ${index})`, res.error);
                }
            });
        } catch (err) {
            console.error('AuditService: Erro inesperado no lote', err);
        }
    }

    /**
     * Atalho para registrar uma ação de modificação de dados.
     */
    async logDataAction(
        action: ActionType,
        user: { id: string, name: string, sectorId: string },
        tableName: string,
        recordId: string | undefined,
        details: any
    ) {
        await this.log({
            action_type: action,
            category: 'DATA',
            user_id: user.id,
            user_name: user.name,
            sector_id: user.sectorId,
            table_name: tableName,
            record_id: recordId,
            details
        });
    }

    /**
     * Auxiliar para registrar um evento de usabilidade (navegação, clique, etc).
     */
    async logUsability(
        action: ActionType,
        user: { id: string, name: string, sectorId: string },
        details: any
    ) {
        await this.log({
            action_type: action,
            category: 'USABILITY',
            user_id: user.id,
            user_name: user.name,
            sector_id: user.sectorId,
            details
        });
    }

    /**
     * Busca logs com base nos filtros.
     */
    async fetchLogs(filters: {
        sectorId: string;
        category?: AuditCategory;
        startDate?: string;
        endDate?: string;
        userId?: string;
        actionType?: string;
        limit?: number;
        offset?: number;
        details?: Record<string, string>; // Novo filtro para campos JSON
        includeGlobal?: boolean; // Buscar logs com sector_id = NULL
        // Total exato além da página. Custa uma segunda varredura com os mesmos
        // filtros: no histórico do turno (filtro por details->>date) era o que
        // levava a consulta além do statement_timeout (57014). Só peça se usar.
        withCount?: boolean;
    }) {
        let query = supabase
            .from('audit_logs')
            .select('*', filters.withCount ? { count: 'exact' } : undefined);

        if (filters.includeGlobal) {
            query = query.or(`sector_id.eq.${filters.sectorId},sector_id.is.null`);
        } else {
            query = query.eq('sector_id', filters.sectorId);
        }

        // A ordenação deve ser aplicada após os filtros para algumas consultas do Supabase, mas aqui está correto
        query = query.order('created_at', { ascending: false });

        if (filters.category) {
            query = query.eq('category', filters.category);
        }

        if (filters.startDate) {
            query = query.gte('created_at', filters.startDate);
        }

        if (filters.endDate) {
            query = query.lte('created_at', filters.endDate);
        }

        if (filters.userId) {
            query = query.eq('user_id', filters.userId);
        }

        if (filters.actionType) {
            query = query.eq('action_type', filters.actionType);
        }

        // Aplicar filtros JSON se fornecidos
        if (filters.details) {
            Object.entries(filters.details).forEach(([key, value]) => {
                // Usar o operador de seta ->> para obter o valor como texto
                query = query.eq(`details->>${key}`, value);
            });
        }

        if (filters.limit) {
            query = query.limit(filters.limit);
        }

        if (filters.offset) {
            query = query.range(filters.offset, filters.offset + (filters.limit || 50) - 1);
        }

        const { data, error, count } = await query;

        if (error) {
            console.error('AuditService: Erro ao buscar logs', error);
            return { data: [], count: 0 };
        }

        return { data, count };
    }

    /**
     * Busca logs de criação para uma lista de IDs de registros.
     * Usa loteamento para evitar limites de comprimento de URL.
     */
    async fetchLogsByRecordIds(recordIds: string[]) {
        if (recordIds.length === 0) return {};

        const BATCH_SIZE = 100;
        const promises = [];

        for (let i = 0; i < recordIds.length; i += BATCH_SIZE) {
            const batch = recordIds.slice(i, i + BATCH_SIZE);
            promises.push(
                supabase
                    .from('audit_logs')
                    .select('record_id, user_name, created_at')
                    .in('record_id', batch)
                    .eq('action_type', 'RECORD_CREATE')
            );
        }

        const results = await Promise.all(promises);
        const allLogs: any[] = [];

        results.forEach((res, index) => {
            if (res.error) {
                console.error(`AuditService: Erro ao buscar lote ${index}`, res.error);
            } else if (res.data) {
                allLogs.push(...res.data);
            }
        });

        const auditMap: Record<string, { userName: string, createdAt: string }> = {};
        allLogs.forEach(log => {
            if (log.record_id) {
                auditMap[log.record_id] = {
                    userName: log.user_name,
                    createdAt: log.created_at || ''
                };
            }
        });

        return auditMap;
    }
}

export const auditService = new AuditService();
