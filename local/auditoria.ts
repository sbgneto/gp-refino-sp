/**
 * Auditoria do app offline/SharePoint: "quem fez cada alteração". O app ONLINE
 * monta os logs de alocação/registro dentro dos handlers do App.tsx; como aqui
 * usamos nossos próprios caminhos de escrita, replicamos esses logs com o
 * usuário logado (SSO). Grava pelo mesmo AuditService (vai para a tabela
 * `audit_logs` do banco em memória), que alimenta o Histórico do Turno
 * (ShiftHistoryModal) e o "criado por" dos registros.
 *
 * RecordsView e as mutações de proficiência JÁ logam sozinhas (com o currentUser/
 * assessorName que passamos); este módulo cobre o resto: alocações do Diário/
 * Reforços, registros gravados pela grade (persistirEmpregados) e pelo Perfil.
 */
import { auditService, AuditLogEntry } from '../services/AuditService';
import { DailyAllocation, EmployeeRecord, WorkStation, AllocationUpdateOptions } from '../types';

let usuario: { id: string; name: string } = { id: 'offline', name: 'Offline' };

/** Define o usuário (SSO) que assina as próximas alterações. */
export function definirUsuarioAuditoria(id: string, name: string): void {
  usuario = { id: id || 'offline', name: name || 'Offline' };
}

const chaveAloc = (a: DailyAllocation) => `${a.employeeId}|${a.date}|${a.shiftId}|${a.stationId}`;

/**
 * Loga a diferença entre a escala antiga e a nova: ALLOCATION para quem entrou,
 * DEALLOCATION para quem saiu (chave = empregado×data×turno×posto). Varinha
 * (`method: 'AUTO_ALLOCATION'`) vira um único log, como no online.
 */
export function auditarAlocacoes(
  antigas: DailyAllocation[], novas: DailyAllocation[],
  nomeEmpregado: (id: string) => string, stations: WorkStation[],
  shifts: { id?: string; name: string }[], setorId: string, options?: AllocationUpdateOptions,
): void {
  const nomePosto = (id: string) => stations.find(s => s.id === id)?.name || 'Posto';
  const nomeTurno = (sid: string) => shifts.find(s => s.name === sid || s.id === sid)?.name || sid || 'Turno';
  const antes = new Map(antigas.map(a => [chaveAloc(a), a]));
  const depois = new Map(novas.map(a => [chaveAloc(a), a]));
  const adicionadas = [...depois].filter(([k]) => !antes.has(k)).map(([, a]) => a);
  const removidas = [...antes].filter(([k]) => !depois.has(k)).map(([, a]) => a);
  if (!adicionadas.length && !removidas.length) return;

  const detalhe = (a: DailyAllocation) => ({
    date: a.date, shift_id: a.shiftId, shiftName: nomeTurno(a.shiftId),
    station_id: a.stationId, stationName: nomePosto(a.stationId),
    employee_id: a.employeeId, employeeName: nomeEmpregado(a.employeeId), status: a.status,
    method: options?.method || 'MANUAL',
  });
  const logs: AuditLogEntry[] = [];
  if (options?.method === 'AUTO_ALLOCATION' && adicionadas.length) {
    const a0 = adicionadas[0];
    logs.push({
      action_type: 'AUTO_ALLOCATION', category: 'DATA', table_name: 'daily_allocations',
      user_id: usuario.id, user_name: usuario.name, sector_id: setorId,
      details: { date: a0.date, shift_id: a0.shiftId, shiftName: nomeTurno(a0.shiftId), count: adicionadas.length, description: `Alocação automática do turno. ${adicionadas.length} alocações.` },
    });
  } else {
    for (const a of adicionadas) logs.push({ action_type: 'ALLOCATION', category: 'DATA', table_name: 'daily_allocations', record_id: a.id, user_id: usuario.id, user_name: usuario.name, sector_id: setorId, details: detalhe(a) });
  }
  for (const a of removidas) logs.push({ action_type: 'DEALLOCATION', category: 'DATA', table_name: 'daily_allocations', record_id: a.id, user_id: usuario.id, user_name: usuario.name, sector_id: setorId, details: detalhe(a) });
  void auditService.logBatch(logs);
}

// Só os campos estáveis entre a linha do banco (snake) e o EmployeeRecord —
// details/comment variam de forma (objeto × string) e falsariam UPDATE.
const normalizarReg = (r: EmployeeRecord) => ({ type: r.type, startDate: r.startDate, endDate: r.endDate ?? null, value: r.value ?? '' });

function logRegistro(tipo: AuditLogEntry['action_type'], r: EmployeeRecord, empregadoNome: string, setorId: string): AuditLogEntry {
  return {
    action_type: tipo, category: 'DATA', table_name: 'employee_records', record_id: r.id,
    user_id: usuario.id, user_name: usuario.name, sector_id: setorId,
    details: { employeeName: empregadoNome, type: r.type, value: r.value, start_date: r.startDate, end_date: r.endDate ?? null },
  };
}

/** Loga a diferença de registros de UM empregado: CREATE/UPDATE/DELETE por id. */
export function auditarRegistros(antes: EmployeeRecord[], depois: EmployeeRecord[], empregadoNome: string, setorId: string): void {
  const porId = new Map(antes.map(r => [r.id, r]));
  const idsDepois = new Set(depois.map(r => r.id));
  const logs: AuditLogEntry[] = [];
  for (const r of depois) {
    const antigo = porId.get(r.id);
    if (!antigo) logs.push(logRegistro('RECORD_CREATE', r, empregadoNome, setorId));
    else if (JSON.stringify(normalizarReg(antigo)) !== JSON.stringify(normalizarReg(r))) logs.push(logRegistro('RECORD_UPDATE', r, empregadoNome, setorId));
  }
  for (const r of antes) if (!idsDepois.has(r.id)) logs.push(logRegistro('RECORD_DELETE', r, empregadoNome, setorId));
  if (logs.length) void auditService.logBatch(logs);
}

/** Um único log de registro (para o Perfil, que cria/exclui um de cada vez). */
export function auditarRegistroUnico(tipo: 'RECORD_CREATE' | 'RECORD_DELETE', r: EmployeeRecord, empregadoNome: string, setorId: string): void {
  void auditService.logBatch([logRegistro(tipo, r, empregadoNome, setorId)]);
}
