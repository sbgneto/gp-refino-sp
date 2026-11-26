import { supabase } from '../supabase';
import { MaintenanceStop, StopStage, StopShift, StopStation, StopAllocation, ShiftCycle, Employee } from '../types';
import { auditService } from './AuditService';
import { calculateStopWorkImpact } from '../utils/scheduleUtils';
import { toLocalISOString } from '../utils/dateUtils';
import { todasAsPaginas } from '../utils/paginacaoPostgrest';
import { exigirOk } from '../utils/supabaseErro';
import { logger } from '../utils/logger';

class StopService {
    /**
     * Busca todas as paradas de um setor.
     */
    async fetchStops(sectorId: string): Promise<MaintenanceStop[]> {
        const { data, error } = await supabase
            .from('maintenance_stops')
            .select(`
                id, sector_id, name, description, start_date, duration_days, created_at, created_by,
                stages:stop_stages(
                    id, stop_id, sector_id, name, order, duration_days,
                    shifts:stop_shifts(id, stage_id, sector_id, name, start_time, duration_hours),
                    stations:stop_stations(id, stage_id, sector_id, name, position)
                )
            `)
            .eq('sector_id', sectorId)
            .order('start_date', { ascending: false });

        if (error) {
            console.error('StopService: Erro ao buscar paradas', error);
            return [];
        }

        // Mapear campos de snake_case (banco) para camelCase (frontend)
        return (data || []).map(stop => ({
            id: stop.id,
            sectorId: stop.sector_id,
            name: stop.name,
            description: stop.description,
            startDate: stop.start_date,
            durationDays: stop.duration_days,
            createdAt: stop.created_at,
            createdBy: stop.created_by,
            stages: (stop.stages || []).map((stage: any) => ({
                id: stage.id,
                stopId: stage.stop_id,
                sectorId: stage.sector_id,
                name: stage.name,
                order: stage.order,
                durationDays: stage.duration_days,
                shifts: (stage.shifts || []).map((shift: any) => ({
                    id: shift.id,
                    stageId: shift.stage_id,
                    sectorId: shift.sector_id,
                    name: shift.name,
                    startTime: shift.start_time,
                    durationHours: shift.duration_hours
                })),
                stations: (stage.stations || []).map((station: any) => ({
                    id: station.id,
                    stageId: station.stage_id,
                    sectorId: station.sector_id,
                    name: station.name,
                    position: station.position
                }))
            })).sort((a: any, b: any) => a.order - b.order)
        }));
    }

    /**
     * Cria uma nova parada de manutenção com suas etapas iniciais.
     */
    async createStop(stop: Omit<MaintenanceStop, 'id'>, user: { id: string, name: string }): Promise<MaintenanceStop | null> {
        const { data: stopData, error: stopError } = await supabase
            .from('maintenance_stops')
            .insert({
                sector_id: stop.sectorId,
                name: stop.name,
                description: stop.description,
                start_date: stop.startDate,
                duration_days: stop.durationDays,
                created_by: user.id
            })
            .select()
            .single();

        if (stopError || !stopData) {
            console.error('StopService: Error creating stop', stopError);
            return null;
        }

        await auditService.log({
            action_type: 'RECORD_CREATE',
            category: 'DATA',
            table_name: 'maintenance_stops',
            record_id: stopData.id,
            user_id: user.id,
            user_name: user.name,
            sector_id: stop.sectorId,
            details: { name: stop.name }
        });

        return {
            ...stop,
            id: stopData.id,
            createdAt: stopData.created_at,
            createdBy: stopData.created_by,
            stages: []
        };
    }

    /**
     * Atualiza os dados básicos de uma parada.
     */
    async updateStop(stopId: string, stop: Partial<Omit<MaintenanceStop, 'id'>>, user: { id: string, name: string }) {
        const { data, error } = await supabase
            .from('maintenance_stops')
            .update({
                name: stop.name,
                description: stop.description,
                start_date: stop.startDate,
                duration_days: stop.durationDays,
                updated_at: new Date().toISOString()
            })
            .eq('id', stopId)
            .select()
            .single();

        if (error) {
            console.error('StopService: Error updating stop', error);
            return null;
        }

        await auditService.log({
            action_type: 'RECORD_UPDATE',
            category: 'DATA',
            table_name: 'maintenance_stops',
            record_id: stopId,
            user_id: user.id,
            user_name: user.name,
            sector_id: data.sector_id,
            details: { ...stop }
        });

        return data;
    }

    /**
     * Exclui uma parada (cascata no banco cuidará das relações).
     */
    async deleteStop(stopId: string, user: { id: string, name: string, sectorId: string }) {
        const { error } = await supabase
            .from('maintenance_stops')
            .delete()
            .eq('id', stopId);

        if (error) {
            console.error('StopService: Error deleting stop', error);
            return false;
        }

        await auditService.log({
            action_type: 'RECORD_DELETE',
            category: 'DATA',
            table_name: 'maintenance_stops',
            record_id: stopId,
            user_id: user.id,
            user_name: user.name,
            sector_id: user.sectorId,
            details: { id: stopId }
        });

        return true;
    }

    /**
     * Gerencia hierarquia de Etapas.
     */
    async upsertStage(stage: Partial<StopStage>) {
        const payload: any = {};
        if (stage.stopId) payload.stop_id = stage.stopId;
        if (stage.sectorId) payload.sector_id = stage.sectorId;
        if (stage.name) payload.name = stage.name;
        if (stage.order !== undefined) payload.order = stage.order;
        if (stage.durationDays !== undefined) payload.duration_days = stage.durationDays;

        let query;
        if (stage.id) {
            query = supabase.from('stop_stages').update(payload).eq('id', stage.id);
        } else {
            query = supabase.from('stop_stages').insert(payload);
        }

        const { data, error } = await query.select().single();

        if (error) throw error;
        return data;
    }

    async deleteStage(stageId: string) {
        return await supabase.from('stop_stages').delete().eq('id', stageId);
    }

    /**
     * Gerencia hierarquia de Turnos.
     */
    async upsertShift(shift: Partial<StopShift>) {
        const payload: any = {};
        if (shift.stageId) payload.stage_id = shift.stageId;
        if (shift.sectorId) payload.sector_id = shift.sectorId;
        if (shift.name) payload.name = shift.name;
        if (shift.startTime) payload.start_time = shift.startTime;
        if (shift.durationHours !== undefined) payload.duration_hours = shift.durationHours;

        let query;
        if (shift.id) {
            query = supabase.from('stop_shifts').update(payload).eq('id', shift.id);
        } else {
            query = supabase.from('stop_shifts').insert(payload);
        }

        const { data, error } = await query.select().single();

        if (error) throw error;
        return data;
    }

    async deleteShift(shiftId: string) {
        return await supabase.from('stop_shifts').delete().eq('id', shiftId);
    }

    /**
     * Gerencia hierarquia de Postos.
     */
    async upsertStation(station: Partial<StopStation>) {
        const payload: any = {};
        if (station.stageId) payload.stage_id = station.stageId;
        if (station.sectorId) payload.sector_id = station.sectorId;
        if (station.name) payload.name = station.name;
        if (station.position !== undefined) payload.position = station.position;

        let query;
        if (station.id) {
            query = supabase.from('stop_stations').update(payload).eq('id', station.id);
        } else {
            query = supabase.from('stop_stations').insert(payload);
        }

        const { data, error } = await query.select().single();

        if (error) throw error;
        return data;
    }

    async deleteStation(stationId: string) {
        return await supabase.from('stop_stations').delete().eq('id', stationId);
    }

    /**
     * Remove uma alocação de parada.
     */
    async deleteAllocation(allocationId: string, user: { id: string, name: string, sectorId: string }) {

        if (!allocationId) return false;

        // Buscar registro para log e sincronização
        const { data: existing } = await supabase
            .from('stop_allocations')
            .select('*')
            .eq('id', allocationId)
            .maybeSingle();

        const { error } = await supabase
            .from('stop_allocations')
            .delete()
            .eq('id', allocationId);

        if (error) {
            console.error('StopService: Error deleting allocation', error);
            return false;
        }

        if (existing) {
            await this.syncStopHoursToRecords(
                existing.employee_id,
                existing.date,
                existing.sector_id,
                { id: user.id, name: user.name }
            );
        }

        await auditService.logDataAction(
            'DEALLOCATION',
            user,
            'stop_allocations',
            allocationId,
            {
                payload: existing,
                description: 'Remoção manual de alocação'
            }
        );

        return true;
    }

    /**
     * Busca alocações de todas as paradas de um setor.
     */
    async fetchAllocationsBySector(sectorId: string): Promise<StopAllocation[]> {
        return this.fetchAllocationsBySectorInRange(sectorId);
    }

    async fetchAllocationsBySectorInRange(sectorId: string, startDate?: string, endDate?: string): Promise<StopAllocation[]> {
        // 1. Buscar IDs das paradas deste setor
        const query = supabase
            .from('maintenance_stops')
            .select('id')
            .eq('sector_id', sectorId);

        const { data: stops, error: stopError } = await query;

        if (stopError || !stops || stops.length === 0) return [];

        const stopIds = stops.map(s => s.id);

        // 2. Buscar alocações dessas paradas, PAGINADO: o PostgREST corta cada
        // resposta em 1000 linhas sem erro (o antigo `.limit(30000)` era ignorado),
        // e a janela da escala (`useAllocations`) lê daqui — parada cortada some
        // da contagem de 7º dia e interstício.
        let fimExclusivo: string | undefined;
        let fimInclusivo: string | undefined;
        if (endDate) {
            // Se o endDate for apenas a data YYYY-MM-DD, usamos .lt(dia_seguinte)
            // para garantir que pegamos registros com timestamp no dia final.
            if (endDate.length === 10) {
                const nextDay = new Date(endDate + 'T12:00:00'); // Seguro p/ evitar DST
                nextDay.setDate(nextDay.getDate() + 1);
                fimExclusivo = toLocalISOString(nextDay);
            } else {
                fimInclusivo = endDate;
            }
        }

        let data: any[];
        try {
            data = await todasAsPaginas<any>((de, ate) => {
                let allocQuery = supabase
                    .from('stop_allocations')
                    .select('id, stop_id, sector_id, stage_id, date, shift_id, station_id, employee_id, status, position, absence_record_id, transport_pickup_override, transport_return_override, transport_notes, transport_cancelled, transport_pickup_cancelled, transport_return_cancelled')
                    .in('stop_id', stopIds);
                if (startDate) allocQuery = allocQuery.gte('date', startDate);
                if (fimExclusivo) allocQuery = allocQuery.lt('date', fimExclusivo);
                if (fimInclusivo) allocQuery = allocQuery.lte('date', fimInclusivo);
                return allocQuery
                    .order('date', { ascending: true })
                    .order('id', { ascending: true }) // desempate estável entre páginas
                    .range(de, ate);
            });
        } catch (error) {
            console.error('StopService: Error fetching allocations by sector', error);
            return [];
        }

        return (data || []).map(alloc => ({
            id: alloc.id,
            stopId: alloc.stop_id,
            sectorId: alloc.sector_id,
            stageId: alloc.stage_id,
            date: alloc.date ? alloc.date.split('T')[0].split(' ')[0] : '',
            shiftId: alloc.shift_id,
            stationId: alloc.station_id,
            employeeId: alloc.employee_id,
            status: alloc.status,
            position: alloc.position,
            absence_record_id: alloc.absence_record_id,
            transport_pickup_override: alloc.transport_pickup_override,
            transport_return_override: alloc.transport_return_override,
            transport_notes: alloc.transport_notes,
            transport_cancelled: alloc.transport_cancelled,
            transport_pickup_cancelled: alloc.transport_pickup_cancelled,
            transport_return_cancelled: alloc.transport_return_cancelled
        }));
    }

    /**
     * Busca alocações de uma parada.
     */
    async fetchAllocations(stopId: string): Promise<StopAllocation[]> {
        const { data, error } = await supabase
            .from('stop_allocations')
            .select('id, stop_id, sector_id, stage_id, date, shift_id, station_id, employee_id, status, position, absence_record_id, transport_pickup_override, transport_return_override, transport_notes, transport_cancelled, transport_pickup_cancelled, transport_return_cancelled')
            .eq('stop_id', stopId);

        if (error) {
            console.error('StopService: Error fetching allocations', error);
            return [];
        }

        return (data || []).map(alloc => ({
            id: alloc.id,
            stopId: alloc.stop_id,
            sectorId: alloc.sector_id,
            stageId: alloc.stage_id,
            shiftId: alloc.shift_id,
            stationId: alloc.station_id,
            employeeId: alloc.employee_id,
            date: alloc.date,
            status: alloc.status,
            position: alloc.position,
            absence_record_id: alloc.absence_record_id,
            transport_pickup_override: alloc.transport_pickup_override,
            transport_return_override: alloc.transport_return_override,
            transport_notes: alloc.transport_notes,
            transport_cancelled: alloc.transport_cancelled,
            transport_pickup_cancelled: alloc.transport_pickup_cancelled,
            transport_return_cancelled: alloc.transport_return_cancelled
        }));
    }

    /**
     * Salva ou atualiza uma alocação.
     */
    async upsertAllocation(
        allocation: Omit<StopAllocation, 'id'>,
        user: { id: string, name: string, sectorId: string },
        force: boolean = false
    ) {
        // 0. VALIDAÇÃO DE DUPLICIDADE: Verificar se o funcionário já está alocado neste dia (em qualquer parada/posto)
        // A regra é: um funcionário só pode trabalhar em um lugar por dia na parada.
        const { data: duplicateCheck } = await supabase
            .from('stop_allocations')
            .select('id, stop_id')
            .eq('employee_id', allocation.employeeId)
            .eq('date', allocation.date)
            .maybeSingle();

        // Se encontrou alguém, E não estamos apenas atualizando o MEMSO registro (caso fosse possível o update de posto via UI, mas aqui o update é só de status/troca)
        // Precisamos ter cuidado: se o usuário está clicando no mesmo slot para "trocar" de funcionário, o `existing` vai pegar o record do SLOT.
        // O `duplicateCheck` pega o record do FUNCIONÁRIO.

        // Cenário A: Inserindo Novo
        // Se duplicateCheck existir -> ERRO (já está trabalhando hoje)

        // Cenário B: Atualizando Slot (Trocando Func X por Func Y)
        // A verificação de duplicidade é sobre o Func Y (novo). Se Func Y já estiver em outro lugar -> ERRO.

        // A única exceção é se o duplicateCheck for o PRÓPRIO registro que estamos editando?
        // Mas o `existing` abaixo é baseado na POSIÇÃO (Slot).
        // Se eu vou colocar o Func Y no Slot A.
        // Se o Func Y já está no Slot B (duplicateCheck retorna Slot B).
        // Slot A != Slot B. Então é duplicidade. Bloquear.

        // E se eu estou editando o Slot A, onde JÁ ESTÁ o Func Y, apenas mudando o status?
        // O `duplicateCheck` retorna Slot A. O `existing` (busca por slot) retorna Slot A.
        // Então se duplicateCheck.id === existing.id, é permitido (mesmo record).

        // Mas espere, a verificação `duplicateCheck` é feita ANTES de sabermos o `existing` daquele slot? 
        // Podemos fazer a busca do slot (existing) PRIMEIRO, para saber se é update ou insert.

        // 1. Verificar se JÁ EXISTE este funcionário ESPECÍFICO nesta posição (SLOT)
        // Isso permite saber se estamos ATUALIZANDO (ex: status) ou INSERINDO Novo
        const { data: existingAlloc } = await supabase
            .from('stop_allocations')
            .select('id')
            .match({
                stop_id: allocation.stopId,
                stage_id: allocation.stageId,
                shift_id: allocation.shiftId,
                station_id: allocation.stationId,
                employee_id: allocation.employeeId,
                date: allocation.date
            })
            .maybeSingle();

        if (duplicateCheck && (!existingAlloc || duplicateCheck.id !== existingAlloc.id)) {
            console.warn('StopService: Employee already allocated on this date', duplicateCheck);
            return { error: 'DUPLICATE_EMPLOYEE_ON_DATE' } as any;
        }

        // 0-B. VALIDAÇÃO LEI TRABALHISTA: Verificar 7 dias consecutivos sem folga de 35h
        if (!force) {
            const laborViolation = await this.checkLaborLaw7Days(allocation.employeeId, allocation.date);
            if (laborViolation) {
                console.warn('StopService: Labor Law Violation (7 days)', laborViolation);
                return { error: 'LABOR_LAW_VIOLATION_7_DAYS', details: laborViolation } as any;
            }
        }

        // 0-C. Vincular ao registro de ausência PARADA DE MANUTENÇÃO se existir
        if (!allocation.absence_record_id) {
            const { data: absenceRecord } = await supabase
                .from('employee_records')
                .select('id')
                .eq('employee_id', allocation.employeeId)
                .eq('type', 'AUSENCIA')
                .in('value', ['PARADA DE MANUTENÇÃO', 'PARADA'])
                .lte('start_date', allocation.date)
                .or(`end_date.is.null,end_date.gte.${allocation.date}`)
                .maybeSingle();

            if (absenceRecord) {
                allocation.absence_record_id = absenceRecord.id;
            }
        }

        let data, error;

        if (existingAlloc) {
            // UPDATING existing record (Change status/details)
            const result = await supabase
                .from('stop_allocations')
                .update({
                    status: allocation.status,
                    position: allocation.position,
                    absence_record_id: allocation.absence_record_id,
                    transport_pickup_override: allocation.transport_pickup_override,
                    transport_return_override: allocation.transport_return_override,
                    transport_notes: allocation.transport_notes,
                    transport_cancelled: allocation.transport_cancelled,
                    transport_pickup_cancelled: allocation.transport_pickup_cancelled,
                    transport_return_cancelled: allocation.transport_return_cancelled
                })
                .eq('id', existingAlloc.id)
                .select();

            data = result.data ? result.data[0] : null;
            error = result.error;
        } else {
            // INSERTING new record
            const result = await supabase
                .from('stop_allocations')
                .insert({
                    stop_id: allocation.stopId,
                    sector_id: allocation.sectorId || user.sectorId,
                    stage_id: allocation.stageId,
                    shift_id: allocation.shiftId,
                    station_id: allocation.stationId,
                    employee_id: allocation.employeeId,
                    date: allocation.date,
                    status: allocation.status,
                    position: allocation.position,
                    absence_record_id: allocation.absence_record_id,
                    transport_pickup_override: allocation.transport_pickup_override,
                    transport_return_override: allocation.transport_return_override,
                    transport_notes: allocation.transport_notes,
                    transport_cancelled: allocation.transport_cancelled,
                    transport_pickup_cancelled: allocation.transport_pickup_cancelled,
                    transport_return_cancelled: allocation.transport_return_cancelled
                })
                .select();

            data = result.data ? result.data[0] : null;
            error = result.error;
        }

        if (error || !data) {
            console.error('StopService: Error upserting allocation (or RLS block)', error);
            return null;
        }

        await auditService.logDataAction(
            'ALLOCATION',
            user,
            'stop_allocations',
            data.id,
            {
                payload: allocation,
                description: existingAlloc ? 'Atualização de alocação na parada' : 'Nova alocação em parada'
            }
        );

        // SINCRONIZAÇÃO DE HORAS PARA ESTATÍSTICAS
        await this.syncStopHoursToRecords(
            data.employee_id,
            data.date,
            data.sector_id,
            { id: user.id, name: user.name }
        );

        return {
            id: data.id,
            stopId: data.stop_id,
            sectorId: data.sector_id,
            stageId: data.stage_id,
            shiftId: data.shift_id,
            stationId: data.station_id,
            employeeId: data.employee_id,
            date: data.date,
            status: data.status,
            position: data.position,
            absence_record_id: data.absence_record_id,
            transport_pickup_override: data.transport_pickup_override,
            transport_return_override: data.transport_return_override,
            transport_notes: data.transport_notes,
            transport_cancelled: data.transport_cancelled,
            transport_pickup_cancelled: data.transport_pickup_cancelled,
            transport_return_cancelled: data.transport_return_cancelled
        };
    }


    /**
     * Verifica se a alocação viola a regra de 7 dias consecutivos.
     * Retorna a string do erro ou null se estiver ok.
     */
    async checkLaborLaw7Days(employeeId: string, targetDateStr: string): Promise<string | null> {
        // Verificar janela de +/- 6 dias (total 13 dias) para detectar sequências de 7
        // Se eu insiro no dia D, preciso ver se D completa uma sequência de (D-6 ... D)
        // Ou se D conecta (D-3 ... D ... D+3)
        // O range seguro é pegar [D-6, D+6] -> 13 dias. Se houver qualquer sequência de 7 dias consecutivos cheios nesse range (incluindo D), viola.

        const targetDate = new Date(targetDateStr + 'T12:00:00'); // Safe UTC/Local middle day
        const startWindow = new Date(targetDate);
        startWindow.setDate(targetDate.getDate() - 6);
        const endWindow = new Date(targetDate);
        endWindow.setDate(targetDate.getDate() + 6);

        const startStr = toLocalISOString(startWindow);
        const endStr = toLocalISOString(endWindow);

        // 1. Buscar alocações diárias (Rotina)
        const { data: dailyAlloc } = await supabase
            .from('daily_allocations')
            .select('date')
            .eq('employee_id', employeeId)
            .gte('date', startStr)
            .lte('date', endStr);

        // 2. Buscar alocações de parada (Extra)
        const { data: stopAlloc } = await supabase
            .from('stop_allocations')
            .select('date')
            .eq('employee_id', employeeId)
            .gte('date', startStr)
            .lte('date', endStr);

        // 3. Unificar dias trabalhados
        const workDays = new Set<string>();
        dailyAlloc?.forEach(a => workDays.add(a.date));
        stopAlloc?.forEach(a => workDays.add(a.date));

        // Adicionar o dia alvo (simulando a inserção)
        workDays.add(targetDateStr);

        // 4. Verificar sequências
        // Ordenar dias
        const sortedDays = Array.from(workDays).sort();

        if (sortedDays.length < 7) return null; // Impossível ter 7 seguidos se tem menos de 7 dias trabalhados no range

        let consecutive = 0;
        let lastDay: Date | null = null;

        for (const dayStr of sortedDays) {
            const currentDay = new Date(dayStr + 'T12:00:00');

            if (lastDay) {
                const diffTime = Math.abs(currentDay.getTime() - lastDay.getTime());
                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

                if (diffDays === 1) {
                    consecutive++;
                } else {
                    consecutive = 1; // Reset, nova sequência começa aqui
                }
            } else {
                consecutive = 1;
            }

            lastDay = currentDay;

            if (consecutive >= 7) {
                return `Trabalho por 7 dias consecutivos detectado (terminando em ${dayStr}).`;
            }
        }

        return null;
    }

    /**
     * Versão otimizada para verificar múltiplos funcionários de uma vez.
     * Retorna um Map de employeeId -> mensagem de erro.
     */
    async checkLaborLaw7DaysBatch(employeeIds: string[], targetDateStr: string): Promise<Map<string, string>> {
        if (employeeIds.length === 0) return new Map();

        const targetDate = new Date(targetDateStr + 'T12:00:00');
        const startWindow = new Date(targetDate);
        startWindow.setDate(targetDate.getDate() - 6);
        const endWindow = new Date(targetDate);
        endWindow.setDate(targetDate.getDate() + 6);

        const startStr = toLocalISOString(startWindow);
        const endStr = toLocalISOString(endWindow);

        // 1. Buscar alocações diárias (Rotina)
        const { data: dailyAlloc } = await supabase
            .from('daily_allocations')
            .select('date, employee_id')
            .in('employee_id', employeeIds)
            .gte('date', startStr)
            .lte('date', endStr);

        // 2. Buscar alocações de parada (Extra)
        const { data: stopAlloc } = await supabase
            .from('stop_allocations')
            .select('date, employee_id')
            .in('employee_id', employeeIds)
            .gte('date', startStr)
            .lte('date', endStr);

        const results = new Map<string, string>();

        for (const empId of employeeIds) {
            const workDays = new Set<string>();
            dailyAlloc?.filter(a => a.employee_id === empId).forEach(a => workDays.add(a.date));
            stopAlloc?.filter(a => a.employee_id === empId).forEach(a => workDays.add(a.date));

            // Adicionar o dia alvo (simulando a inserção)
            workDays.add(targetDateStr);

            // 4. Verificar sequências
            const sortedDays = Array.from(workDays).sort();
            if (sortedDays.length < 7) continue;

            let consecutive = 0;
            let lastDay: Date | null = null;

            for (const dayStr of sortedDays) {
                const currentDay = new Date(dayStr + 'T12:00:00');
                if (lastDay) {
                    const diffTime = Math.abs(currentDay.getTime() - lastDay.getTime());
                    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                    if (diffDays === 1) {
                        consecutive++;
                    } else {
                        consecutive = 1;
                    }
                } else {
                    consecutive = 1;
                }
                lastDay = currentDay;
                if (consecutive >= 7) {
                    results.set(empId, `Trabalho por 7 dias consecutivos detectado (terminando em ${dayStr}).`);
                    break;
                }
            }
        }

        return results;
    }

    /**
     * Sincroniza as horas trabalhadas em parada com os registros de reforço/débito para estatísticas.
     */
    async syncStopHoursToRecords(employeeId: string, date: string, sectorId: string, user: { id: string, name: string }) {
        try {
            // 1. Buscar todas as alocações do funcionário no dia nesta e em outras paradas do mesmo setor
            const { data: allocs } = await supabase
                .from('stop_allocations')
                .select(`
                    *,
                    stop_shifts ( duration_hours )
                `)
                .eq('employee_id', employeeId)
                .eq('date', date)
                .eq('sector_id', sectorId);

            const totalHours = (allocs || []).reduce((sum, a: any) => sum + (a.stop_shifts?.duration_hours || 0), 0);

            // 2. Buscar ciclos de turno e dados do funcionário
            const [{ data: shiftCycles }, { data: empData }] = await Promise.all([
                supabase.from('shift_cycles')
                    .select('id, sector_id, base_date, cycle_length, matrix, reinforcement_matrix, has_reinforcement, groups, shifts_config, effective_from, effective_until')
                    .eq('sector_id', sectorId),
                supabase.from('employees')
                    .select('id, sector_id, name, short_name, key, matricula, status, history:employee_records(id, sector_id, type, start_date, end_date, value, details, comment, created_at)')
                    .eq('id', employeeId)
                    .single()
            ]);

            if (!empData) return;

            // Mapear ciclos para camelCase
            const cycles: ShiftCycle[] = (shiftCycles || []).map(c => ({
                id: c.id,
                sectorId: c.sector_id,
                baseDate: c.base_date,
                cycleLength: c.cycle_length,
                matrix: c.matrix,
                reinforcementMatrix: c.reinforcement_matrix,
                hasReinforcement: c.has_reinforcement,
                groups: c.groups,
                shiftsConfig: c.shifts_config,
                effectiveFrom: c.effective_from,
                effectiveUntil: c.effective_until
            }));

            // Mapear funcionário para interface Employee
            const employee: Employee = {
                ...empData,
                sectorId: empData.sector_id,
                shortName: empData.short_name,
                history: {
                    absences: [],
                    swaps: [],
                    reinforcements: [],
                    records: (empData.history || []).map((r: any) => ({
                        id: r.id,
                        sectorId: r.sector_id,
                        type: r.type,
                        startDate: r.start_date,
                        endDate: r.end_date,
                        value: r.value,
                        details: typeof r.details === 'string' ? r.details : JSON.stringify(r.details),
                        comment: r.comment,
                        createdAt: r.created_at
                    }))
                }
            };

            const impact = calculateStopWorkImpact(employee, new Date(date + 'T12:00:00'), totalHours, cycles);

            // 3. Obter ID da justificativa PARADA DE MANUTENÇÃO
            let { data: justification } = await supabase
                .from('reinforcement_justifications')
                .select('id')
                .eq('sector_id', sectorId)
                .eq('reason', 'PARADA DE MANUTENÇÃO')
                .maybeSingle();

            if (!justification) {
                const { data: newJust } = await supabase
                    .from('reinforcement_justifications')
                    .insert({ sector_id: sectorId, reason: 'PARADA DE MANUTENÇÃO' })
                    .select()
                    .single();
                justification = newJust;
            }

            // 4. Buscar registros existentes originados pela PARADA DE MANUTENÇÃO nesta data
            const existingRecords = employee.history.records.filter(r =>
                r.startDate === date &&
                r.details &&
                (r.details.includes('"origin":"PARADA"') || r.details.includes('"origin":"PARADA_MANUTENCAO"'))
            );

            // 5. Atualizar ou Criar ou Deletar
            if (impact.balance === 0) {
                if (existingRecords.length > 0) {
                    await exigirOk(supabase.from('employee_records').delete().in('id', existingRecords.map(r => r.id)), 'gravar os registros do empregado');
                }
            } else {
                const type = impact.balance > 0 ? 'REFORCO' : 'AUSENCIA';
                const value = impact.balance > 0 ? 'EXTRA' : 'DÉBITO DE HORAS';
                const duration = Math.abs(impact.balance);
                const detailsObj = {
                    duration,
                    justification_id: justification?.id,
                    origin: 'PARADA_MANUTENCAO',
                    group: impact.group
                };

                const recordToUpdate = existingRecords.find(r => r.type === type);
                const recordsToDelete = existingRecords.filter(r => r.type !== type);

                if (recordsToDelete.length > 0) {
                    await exigirOk(supabase.from('employee_records').delete().in('id', recordsToDelete.map(r => r.id)), 'gravar os registros do empregado');
                }

                if (recordToUpdate) {
                    await exigirOk(supabase.from('employee_records').update({
                        value,
                        details: detailsObj,
                        comment: `Atualizado via Escala de Parada (Trabalhado: ${totalHours}h, Esperado: ${impact.expectedHours}h)`
                    }).eq('id', recordToUpdate.id), 'gravar os registros do empregado');
                } else {
                    await exigirOk(supabase.from('employee_records').insert({
                        employee_id: employeeId,
                        sector_id: sectorId,
                        type,
                        value,
                        start_date: date,
                        end_date: date,
                        details: detailsObj,
                        comment: `Lançado via Escala de Parada (Trabalhado: ${totalHours}h, Esperado: ${impact.expectedHours}h)`
                    }), 'gravar os registros do empregado');
                }
            }
        } catch (error: any) {
            // Agora inclui as gravações em employee_records (exigirOk), que antes
            // falhavam caladas: o débito/extra da parada não entrava nas estatísticas.
            logger.error('StopService: erro ao sincronizar horas da parada para as estatísticas', { code: error?.code, detalhe: error?.message });
        }
    }
}

export const stopService = new StopService();
