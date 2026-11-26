/**
 * Define os grupos de turno disponíveis no sistema.
 */
export const Group = {
  G1: 'G1',
  G2: 'G2',
  G3: 'G3',
  G4: 'G4',
  G5: 'G5',
  ADM: 'ADM'
} as const;

export type Group = typeof Group[keyof typeof Group];

// --- DEFINIÇÕES DE SETOR ---

/**
 * Define os papéis de usuário disponíveis e seus níveis de acesso.
 */
export const UserRole = {
  ADMIN: 'ADMINISTRADOR',
  GERENTE: 'GERENTE',
  COORDENADOR: 'COORDENADOR',
  SUPERVISOR: 'SUPERVISOR',
  FACILITADOR: 'FACILITADOR',
  EMPREGADO: 'EMPREGADO'
} as const;

export type UserRole = typeof UserRole[keyof typeof UserRole];

/**
 * Representa um membro associado a um setor, incluindo seu papel e status.
 */
export interface SectorMember {
  userId: string;
  role: UserRole;
  status: 'ACTIVE' | 'PENDING' | 'BLOCKED';
  employeeId?: string;
  isDelegate?: boolean;
  userName?: string;
  userUsername?: string;
}

/**
 * Representa uma delegação temporária de papel (role).
 */
export interface RoleDelegation {
  id: string;
  sectorId: string;
  delegatorId: string;
  delegateId: string;
  role: UserRole;
  startsAt: string;
  endsAt: string;
  createdAt?: string;
  createdBy?: string;
  // Campos auxiliares (opcionais, vindo de joins)
  delegatorName?: string;
  delegateName?: string;
}

/**
 * Representa um setor (área) dentro da organização.
 */
export interface Sector {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  creationRole: string;
  protected?: boolean;
  isPrivate?: boolean;
  members?: SectorMember[];
  extra_holidays?: { day: number; month: number; name: string }[];
}

/**
 * Configuração de um grupo de turno (embutido em ShiftCycle).
 * O `id` é igual ao `code` (o code é o identificador único).
 */
export interface ShiftGroupConfig {
  id: string; // Igual ao code
  name: string;
  code: string;
  color: string;
}

/**
 * Configuração de um turno de trabalho (embutido em ShiftCycle).
 * O `id` é igual ao `name` (o name é o identificador único).
 */
export interface ShiftConfig {
  id: string; // Igual ao name
  name: string;
  startTime: string;
  duration: number;
}

/**
 * Define o ciclo de turnos com grupos e turnos embutidos.
 * Consolida todas as configurações de tabela de turno em um único registro.
 */
export interface ShiftCycle {
  id: string;
  sectorId: string;
  baseDate: string; // Data de referência para cálculo do índice no ciclo (modulo)
  cycleLength: number;
  matrix: Record<number, Record<string, string>>; // { diaIdx: { nomeTurno: codigoGrupo } }
  reinforcementMatrix: Record<number, Record<string, string>>;
  hasReinforcement: boolean;
  groups: ShiftGroupConfig[]; // Grupos embutidos
  shiftsConfig: ShiftConfig[]; // Turnos embutidos
  // Versionamento com impacto retroativo:
  effectiveFrom: string; // Data de início (inclusive) - quando este ciclo entra em vigor
  effectiveUntil?: string; // Data de fim (exclusive) - NULL = vigente indefinidamente
  createdAt?: string; // Quando foi criada (para auditoria)
  createdBy?: string; // Quem criou (userId)
  comment?: string; // Motivo/descrição da mudança de ciclo
}

/**
 * Define um tipo de ausência (ex: Férias, Falta) e suas regras.
 */
export interface AbsenceType {
  id: string;
  sectorId: string;
  name: string;
  creationRole: string;
  protected?: boolean;
  noEndDate?: boolean;
}

/**
 * Define um tipo de atribuição (ex: Brigadista) e suas regras.
 */
export interface AssignmentType {
  id: string;
  sectorId: string;
  name: string;
  creationRole: string;
  protected?: boolean;
}

/**
 * Representa um posto de trabalho ou função dentro de um setor.
 */
export interface WorkStation {
  id: string;
  sectorId: string;
  name: string;
  position?: number;
  type?: 'SHIFT' | 'ADMIN' | 'SYSTEM';
  startDate?: string;
  endDate?: string;
  createdAt?: string;
}

/**
 * Configuração versionada de um posto de trabalho.
 */
export interface WorkStationConfig {
  id: string;
  workStationId: string;
  sectorId?: string;
  effectiveFrom: string;
  effectiveUntil?: string;
  minOperators: number;
  requiredExperienceYears?: number;
  trainingDurationHours?: number;
  createdAt?: string;
  createdBy?: string;
  comment?: string;
}

/**
 * WorkStation com configuração atual aplicada.
 */
export interface WorkStationWithConfig extends WorkStation {
  config?: WorkStationConfig;
  minOperators?: number;
  requiredExperienceYears?: number;
  trainingDurationHours?: number;
  configEffectiveFrom?: string;
  configEffectiveUntil?: string;
}

/**
 * Regra de pontuação para férias baseada em períodos do ano.
 */
export interface VacationScoreRule {
  id: string;
  sectorId: string;
  description: string;
  startDay: number;
  startMonth: number;
  endDay: number;
  endMonth: number;
  factor: number;
}

/**
 * Configurações gerais aplicáveis a um setor.
 */
export interface GeneralSettings {
  sectorId: string;
  maxSimultaneousVacations: number;
  rankingDays: number;
  rankingDefaultScore: number;
  autoReleaseReinforcementDays: number;
  max_reinforcements_per_month?: number; // Mantido para compatibilidade, use max_reinforcement_hours_per_month
  max_reinforcement_hours_per_month: number; // Limite máximo de horas de reforço por mês
  admin_reinforcement_hours_default: number; // Horas consideradas para cada reforço em ADM
  max_days_future_reinforcement: number;
  showDailyScheduleTooltip: boolean;
  showConsecutiveDaysIndicator: boolean;
  showStopToggle: boolean;
  showStationAffinity: boolean;
  showNonPriorityReinforcementWarning?: boolean;
  considerReinforcementRanking: boolean;
  considerPHTTInGroupComposition?: boolean;
  phttConsiderationDays?: number;
  considerAbsenceInGroupComposition?: boolean;
  absenceConsiderationDays?: number;
  sudden_vacancy_countdown_enabled?: boolean;
  sudden_vacancy_countdown_percentage?: number;
  shift_notification_lead_minutes?: number | null; // Antecedência (min) do lembrete Web Push de turno; null/0 = desativado
  /**
   * Se `true`, o corpo das notificações automáticas de evento é guardado em
   * `push_messages` e aparece no Histórico. Esses corpos carregam dado pessoal
   * de terceiros (motivo de falta, por exemplo), e o Histórico é visível a
   * GERENTE, COORDENADOR e SUPERVISOR — por isso o padrão é não guardar.
   */
  push_log_event_body?: boolean;
  /**
   * Hora de entrada do administrativo ("HH:mm"), por setor.
   *
   * ADM é grupo, não turno: as alocações gravam `shift_name = 'ADM'` e não têm
   * entrada em `shifts_config`, onde mora o `startTime` dos demais. Sem este
   * campo, o lembrete não tem de onde subtrair a antecedência e o ADM fica de
   * fora. `null` = ADM sem lembrete.
   */
  admin_shift_start_time?: string | null;
  /**
   * Inicialização mensal automática: quando hoje + `max_days_future_reinforcement`
   * entra num mês novo, o mês é montado ("Limpar e Iniciar") na primeira
   * abertura do app por quem tem MANAGE_SCHEDULE. Trava em `monthly_init_runs`
   * (`components/InicializacaoMensalAutomatica.tsx`).
   */
  auto_month_init_enabled?: boolean;
  /**
   * Candidatura a reforço 🙋🏽 no setor: OFF (desligada), ABERTAS (só vaga
   * liberada) ou TODAS (também a não liberada, só para o grupo prioritário).
   * Lida numa consulta à parte em `useSettings`; sem a coluna, OFF.
   */
  reinforcement_application_mode?: ModoCandidaturaReforco;
  /**
   * Setor em modo offline: o app online fica somente-leitura (a edição acontece
   * no app offline de Pessoal). Lido numa consulta à parte em `useSettings`;
   * sem a coluna, false. Alternado em Configurações → Importação.
   */
  online_pausado?: boolean;
  enabled_apps?: {
    GP: boolean;
    CHECKLIST: boolean;
    AMOSTRAS: boolean;
  };
}

/**
 * Registro individual no histórico de um funcionário (ex: Férias, Treinamento).
 */
export interface EmployeeRecord {
  id: string;
  sectorId: string; // ID do setor ao qual o registro pertence
  type: 'PHT' | 'PHTT' | 'CONHECIMENTO' | 'ATRIBUICAO' | 'REFORCO' | 'AUSENCIA' | 'TREINAMENTO' | 'REJEICAO' | 'TROCA_ADM' | 'POSICAO_FIXA' | 'INATIVACAO';
  startDate: string;
  endDate?: string;
  value: string;
  details?: string;
  comment?: string;
  createdAt?: string;
}

/**
 * Resultado da análise de um arquivo de importação de eventos.
 */
export interface ImportAnalysis {
  workstations: {
    missing: string[]; // No arquivo, mas não no sistema (Sugerir Criação)
    unused: string[];  // No sistema, mas não no arquivo (Sugerir Exclusão/Inativação)
  };
  groups: {
    missing: string[];
    unused: string[];
  };
  absenceTypes: {
    missing: string[];
    unused: string[];
  };
}

/**
 * Justificativa para reforço.
 */
export interface ReinforcementJustification {
  id: string;
  sectorId: string;
  reason: string;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Representa um funcionário no sistema.
 */
export interface Employee {
  id: string;
  sectorId: string;
  name: string;
  shortName: string;
  key: string;
  matricula: string;
  /**
   * @deprecated Fotos foram removidas (minimização de dados/LGPD). Campo mantido
   * apenas por compatibilidade de tipos; nunca é populado nem renderizado.
   */
  photoUrl?: string;
  history: {
    absences: AbsenceRecord[];
    swaps: SwapRecord[];
    reinforcements: ReinforcementRecord[];
    records: EmployeeRecord[];
  };
  status: 'ACTIVE' | 'INACTIVE';
  isSupport?: boolean;
  notification_preferences?: NotificationPreferences;
  /**
   * Avaliações de proficiência (PE-2REF-00190), em qualquer ordem.
   * `undefined` = não carregadas (tabela ausente ou ilegível): a experiência
   * cai na regra antiga, por anos. Array, mesmo vazio = carregadas: vale o
   * nível. Ver `utils/proficiency.ts`.
   */
  proficiency?: ProficiencyAssessment[];
  /** Habilitado como Instrutor de TLT (PAEV + metodologia TLT). `null`/ausente = não. */
  instructor?: EmployeeInstructor | null;
}

/**
 * Escala de Proficiência do padrão PE-2REF-00190, em ordem crescente:
 * Visão Básica, Específica, Operacional, Sistêmica e Plena.
 */
export type ProficiencyLevel = 'VB' | 'VE' | 'VO' | 'VS' | 'VP';

/** Uma linha de `employee_proficiency_assessments` (append-only). */
export interface ProficiencyAssessment {
  id: string;
  employeeId: string;
  sectorId: string;
  /** Nome do posto — o mesmo que `EmployeeRecord.value` do CONHECIMENTO. */
  stationName: string;
  level: ProficiencyLevel;
  /** YYYY-MM-DD a partir do qual o nível vale. */
  effectiveDate: string;
  comment?: string;
  assessedByName?: string;
  createdAt: string;
  /**
   * Passagem VO → VS calculada pelo prazo do posto (`comPromocaoAutomatica`),
   * não gravada no banco. Não se edita nem se exclui: some sozinha quando uma
   * avaliação mais recente a supera.
   */
  automatica?: boolean;
}

/** Uma linha de `employee_instructors`. */
export interface EmployeeInstructor {
  since?: string;
  comment?: string;
}

export interface NotificationPreferences {
  record_created: boolean;
  record_edited: boolean;
  record_deleted: boolean;
  allocation_created?: boolean;
  allocation_edited?: boolean;
  allocation_deleted?: boolean;
  profile_updated?: boolean;
  /**
   * Lembrete de início de turno. **Ausente = ligado**, ao contrário das demais:
   * o lembrete já estava em produção para todo mundo quando virou opção, e
   * tratar ausente como desligado o apagaria de todos em silêncio. Quem não
   * quer grava `false` explicitamente.
   */
  shift_reminder?: boolean;
  /**
   * Alerta de rota de inspeção no início do turno. **Ausente = ligado**, pela
   * mesma razão de `shift_reminder`: é um aviso operacional do sistema, não um
   * eco de ação de outro usuário, e nasce valendo para quem está no posto.
   */
  route_reminder?: boolean;
}

/**
 * Registro detalhado de uma ausência.
 */
export interface AbsenceRecord {
  dateStart: string;
  dateEnd: string;
  reason: string;
  registry: string;
}

/**
 * Registro de uma permuta (troca) de turno.
 */
export interface SwapRecord {
  description: string;
  date: string;
  registry: string;
}

/**
 * Registro de um reforço realizado por um funcionário.
 */
export interface ReinforcementRecord {
  date: string;
  group: string;
  registry: string;
}

/**
 * Entrada de turno contendo as atribuições para um papel específico.
 */
export interface ShiftEntry {
  role: string;
  assignments: {
    [date: string]: {
      group: Group;
      employeeId: string;
      shiftType: string;
      status?: 'NORMAL' | 'EXTRA' | 'PERMUTA';
    };
  };
}

/**
 * Autorização de exceção trabalhista, gravada em `details.autorizacaoTrabalhista`
 * da alocação (e do registro REFORCO, quando a alocação nasce de um reforço).
 * Quem grava precisa de `AUTHORIZE_LABOR_EXCEPTIONS`. Sem `setimoDia`, a
 * sanitização descarta a alocação nova que gera o 7º dia consecutivo
 * (ver `utils/laborCompliance.ts`).
 */
export interface AutorizacaoTrabalhista {
  setimoDia?: true;
  horasExtras?: true;
  /** Interstício menor que 11h entre dois períodos da pessoa (dobra, turno emendado). */
  intersticio?: true;
  /** Carimbo em registro de período (PHTT, PHT...): as datas que ele autoriza. */
  datas?: string[];
  porUserId: string;
  /** Nome da CONTA no momento — recuo de leitura quando o empregado sair. */
  porNome: string;
  /** Empregado vinculado à conta (sector_members.employee_id): é o nome que a tela mostra. */
  porEmployeeId?: string;
  /** ISO 8601 */
  em: string;
}

/**
 * Alocação diária de um funcionário em um posto de trabalho.
 */
export interface DailyAllocation {
  id: string;
  sectorId: string;
  date: string;
  shiftId: string;
  stationId: string;
  employeeId: string;
  status: 'NORMAL' | 'EXTRA' | 'PERMUTA' | 'ABSENT' | 'OFF';
  position?: number;
  details?: any;
  createdAt?: string;
}

/**
 * Ações-chave que o painel de uso conta separadamente.
 *
 * `get_usage_by_view`/`get_usage_by_user` agrupam por
 * `COALESCE(details->>'view', details->>'feature', action_type)`, então é o
 * `feature` — e não o `action_type` — que separa duas operações que gravam o
 * mesmo tipo de log. É o caso da alocação automática: a inicialização mensal e
 * a varinha de um turno gravam ambas `AUTO_ALLOCATION`, e sem esta marca as
 * duas caíam no mesmo balde, fazendo a rotina diária de um turno aparecer como
 * "Alocação em Massa".
 */
export const UsageFeature = {
  /** Botão "Inicialização Mensal" da Escala Diária. A única alocação em massa. */
  AUTO_ALLOCATION_MONTH: 'auto_allocation_month',
  /** Varinha mágica de UM turno (grade da Escala Diária e Lista de Reforços). */
  AUTO_ALLOCATION_SHIFT: 'auto_allocation_shift',
  /** Empregado pediu permuta pela aba Permutas de Meus Dados. */
  SHIFT_SWAP_REQUEST: 'shift_swap_request',
  /** Supervisão aprovou ou recusou um pedido de permuta. */
  SHIFT_SWAP_DECISION: 'shift_swap_decision',
  /** Empregado se candidatou (ou cancelou) a uma vaga de reforço 🙋🏽. */
  REINFORCEMENT_APPLICATION: 'reinforcement_application',
  /** Supervisão autorizou ou recusou uma candidatura a reforço. */
  REINFORCEMENT_APPLICATION_DECISION: 'reinforcement_application_decision',
} as const;

export type UsageFeature = typeof UsageFeature[keyof typeof UsageFeature];

/**
 * Pedido de permuta (`shift_swap_requests`). A permuta em si continua sendo
 * gravada pela Escala Diária (`handleCreatePermuta`); aqui é só o pedido.
 * Toda transição passa por RPC — ver `sql/archive/migration_shift_swap_requests.sql`.
 */
export type ShiftSwapStatus =
  | 'AGUARDANDO_COLEGA'
  | 'AGUARDANDO_APROVACAO'
  | 'APROVADA'
  | 'RECUSADA_COLEGA'
  | 'RECUSADA_SUPERVISAO'
  | 'CANCELADA';

/**
 * Candidatura a vaga de reforço (`reinforcement_applications`). O reforço em
 * si continua sendo gravado pela Escala Diária (`handleCreateReforcoWithAllocation`);
 * aqui é só a candidatura. A ordem é `createdAt` (carimbado pelo servidor).
 * Ver `sql/archive/migration_reinforcement_applications.sql`.
 */
export type ModoCandidaturaReforco = 'OFF' | 'ABERTAS' | 'TODAS';

export type ReinforcementApplicationStatus = 'PENDENTE' | 'AUTORIZADA' | 'RECUSADA' | 'CANCELADA';

export interface ReinforcementApplication {
  id: string;
  sectorId: string;
  date: string;
  /** Mesmo valor de `details.shiftId` do REFORCO / `DailyAllocation.shiftId`. */
  shiftId: string;
  employeeId: string;
  status: ReinforcementApplicationStatus;
  observacao?: string | null;
  decididoPorNome?: string | null;
  decididoEm?: string | null;
  observacaoDecisao?: string | null;
  createdAt: string;
}

export interface ShiftSwapRequest {
  id: string;
  sectorId: string;
  date: string;
  shiftId: string;
  stationId: string;
  position: number;
  /** Quem sai do turno (e fez o pedido). */
  origemEmployeeId: string;
  /** Quem assume o turno. */
  substitutoEmployeeId: string;
  status: ShiftSwapStatus;
  motivo?: string | null;
  respostaColegaEm?: string | null;
  decididoPorNome?: string | null;
  decididoEm?: string | null;
  observacaoDecisao?: string | null;
  createdAt: string;
}

/**
 * Opções de `onUpdateAllocations`. Compartilhada porque as três pontas
 * (`App.tsx`, `DailySchedule`, `ReinforcementListView`) precisam concordar:
 * `method` governa o log de auditoria e o silêncio do push, e um valor novo
 * que não entre em `silentPushMethods` notifica o setor inteiro sem querer.
 */
export interface AllocationUpdateOptions {
  method?: string;
  skipBroadcast?: boolean;
  /** Ação-chave para o painel de uso; vai para `details.feature` do log. */
  feature?: UsageFeature;
  /**
   * Empregados com os registros que a mesma operação acabou de gravar. A
   * sanitização confere a escala com eles em vez dos do último render — a
   * permuta casada grava as FOLGAS POR PERMUTA e as alocações em seguida, e
   * com os registros antigos o interstício que a folga desfaz voltaria.
   */
  employees?: Employee[];
}

/**
 * Usuário do sistema (autenticação).
 */
export interface User {
  id: string;
  username: string;
  password: string;
  name: string;
  shortName?: string;
  employeeId?: string;
  is_super_admin?: boolean;
}

/**
 * Usuário com contexto de setor específico.
 */
export interface SectorUser extends User {
  role: UserRole;
  /** E-mail da conta de usuário (de profiles.email), usado no perfil do empregado. */
  email?: string;
  sectorStatus: 'ACTIVE' | 'PENDING' | 'BLOCKED';
  lastAccess?: string;
  isDelegate?: boolean;
  isSimulating?: boolean;
}

/**
 * Representa um ranking de pontuação gerado para um setor e ano.
 */
export interface Ranking {
  id: string;
  sector_id: string;
  year: number;
  cutoff_date: string;
  marking_start_date?: string;
  marking_end_date?: string;
  created_at: string;
  created_by: string;
  /**
   * Regras de pontuação congeladas na geração
   * (`migration_rankings_score_rules_snapshot.sql`).
   *
   * O ranking é recalculado a cada exibição, então sem esta cópia mexer nas
   * regras do setor mudaria a pontuação — e a ordem — de rankings antigos, já
   * usados para marcar férias. Nulas nos rankings anteriores à migration, que
   * seguem usando as regras vigentes até serem regerados.
   */
  score_rules?: VacationScoreRule[];
  ranking_days?: number;
  default_score?: number;
}

/**
 * Entrada individual de um funcionário em um ranking.
 */
export interface RankingEntry {
  id: string;
  ranking_id: string;
  sector_id?: string;
  employee_id: string;
  rank_position: number;
  score: number;
  group_snapshot: string;
  is_brigadista_snapshot: boolean;
}

/**
 * Representa uma parada de manutenção planejada.
 */
export interface MaintenanceStop {
  id: string;
  sectorId: string;
  name: string;
  description?: string;
  startDate: string;
  durationDays: number;
  createdAt?: string;
  createdBy?: string;
  stages?: StopStage[];
}

/**
 * Representa uma etapa dentro de uma parada de manutenção (ex: Pré-parada, Manutenção).
 */
export interface StopStage {
  id: string;
  stopId: string;
  sectorId?: string;
  name: string;
  order: number;
  durationDays: number;
  shifts?: StopShift[];
  stations?: StopStation[];
}

/**
 * Configuração de turno específica para uma etapa da parada.
 */
export interface StopShift {
  id: string;
  stageId: string;
  sectorId?: string;
  name: string;
  startTime: string;
  durationHours: number;
}

/**
 * Posto de trabalho específico para uma etapa da parada (flexível).
 */
export interface StopStation {
  id: string;
  stageId: string;
  sectorId?: string;
  name: string;
  position: number;
}

/**
 * Alocação de funcionário em um posto de trabalho de uma etapa de parada.
 */
export interface StopAllocation {
  id: string;
  stopId: string;
  sectorId?: string;
  stageId: string;
  shiftId: string;
  stationId: string;
  employeeId: string;
  date: string;
  status: 'NORMAL' | 'EXTRA' | 'PERMUTA';
  position: number;
  absence_record_id?: string;
  transport_pickup_override?: string;
  transport_return_override?: string;
  transport_notes?: string;
  transport_cancelled?: boolean;
  transport_pickup_cancelled?: boolean;
  transport_return_cancelled?: boolean;
}

/**
 * Modelo de Checklist (Template).
 */
export interface ChecklistTemplate {
  id: string;
  sectorId: string;
  workstationId?: string;
  tipo: string;
  descricao: string;
  detalhes?: any; // Campo legado (coluna removida)
  checks: any;   // Lista de itens de verificação (JSONB)
  config: {
    frequency_days: number;
    lockout_days: number;
    radius_meters?: number;
  };
  createdAt?: string;
}

/**
 * Ativo vinculado a um Checklist.
 */
export interface ChecklistAsset {
  id: string;
  checklistId: string;
  sectorId: string;
  workstationId?: string;
  tag: string;
  tipo?: string;
  descricao?: string;
  localizacao?: string;
  observacao?: string;
  detalhesValores: any; // Valores dos campos extras (JSONB)
  tagNfc?: string;
  longitude?: number;
  latitude?: number;
  gpsAccuracy?: number; // Precisão da medição GPS em metros
  cota: number; // 0-50
  acesso: boolean;
  ativo: boolean;
  routeId?: string;
  createdAt?: string;
}

/**
 * Registro de Inspeção de um Ativo.
 */
export interface ChecklistInspection {
  id: string;
  assetId: string;
  sectorId: string;
  userId: string;
  dataInspecao: string;
  statusGeral: boolean;
  checksRespostas?: any; // Itens que falharam (JSONB)
  outroDefeito?: string;
  comment?: string;
  resolvido?: boolean;
  abrirNota?: boolean;
  nmNumero?: string;
  nmDataAbertura?: string;
  nmUsuarioId?: string;
  nmStatus?: string; // ABERTA, FECHADA, etc.
  latitude?: number;
  longitude?: number;
  nfc_validated?: boolean;
  nfc_problem?: boolean;
}

/**
 * Rota de Inspeção — coleção de ativos com um grupo responsável, vinculada a um modelo de checklist.
 */
export interface ChecklistRoute {
  id: string;
  sectorId: string;
  checklistId: string;
  name: string;
  description?: string;
  group: Group;
  /**
   * Posto de trabalho responsável pela rota. É o alvo do alerta agendado: quem
   * estiver alocado neste posto no dia/turno recebe o aviso. Ausente = a rota
   * não é de um posto específico e o alerta vale para o setor inteiro.
   */
  workstationId?: string;
  /** Liga o alerta agendado (popup no app + push no início do turno). */
  notifyEnabled?: boolean;
  /** Dias da semana do alerta: 0=domingo .. 6=sábado (convenção de Date.getDay()). */
  notifyDaysOfWeek?: number[];
  /** Turnos do alerta, pelo nome em ShiftCycle.shiftsConfig (id = name). */
  notifyShiftIds?: string[];
  createdAt?: string;
}

// ====================================================
// App: Amostras
// ====================================================

export interface AmostraPictograma {
  id: string;
  sectorId: string;
  nome: string;
  urlImage: string;
  tipo: 'PICTOGRAMA' | 'EMBALAGEM';
  createdAt?: string;
}

export interface HorarioAmostra {
  /** HH:mm */
  horario: string;
  /** 0=Dom, 1=Seg, 2=Ter, 3=Qua, 4=Qui, 5=Sex, 6=Sáb */
  diasSemana: number[];
  /** Observação específica para este horário/dia */
  observacao?: string;
  /** Embalagem/recipiente específico para este horário */
  embalagem?: string;
  /** Se true, a amostra deve ser coletada mesmo em feriados */
  ignorarFeriado?: boolean;
  /** Finalidade específica para este horário */
  finalidade?: string;
  /** Análises a serem realizadas neste horário */
  analises?: string;
  /** Se true, esta rotina está temporariamente inativa (não será impressa) */
  inativo?: boolean;
  /** Se true, esta amostra requer etiqueta adesiva */
  etiquetaAdesiva?: boolean;
}

export interface AmostraConfig {
  id: string;
  sectorId: string;
  produto: string;
  /** TAG / ponto de amostragem */
  localAmostragem: string;
  /** Unidade operacional (posto de trabalho) */
  unidadeOperacional?: string;
  /** Opções selecionáveis de finalidade (cada uma ≤ 20 chars) */
  finalidadeOpcoes: string[];
  /** Tipos de amostragem disponíveis */
  tiposAmostragem: string[];
  /** Observação padrão (≤ 100 chars) */
  observacoes?: string;
  /** IDs dos pictogramas da biblioteca associados a este produto */
  pictogramasIds: string[];
  /** Horários programados com dias da semana */
  horarios: HorarioAmostra[];
  /** Tipos de embalagens padrão para este produto */
  embalagensPadrao?: string[];
  /** Indica presença de benzeno: etiqueta em amarelo + aviso obrigatório */
  presencaBenzeno?: boolean;
  ativo: boolean;
  posicao: number;
  createdAt?: string;
}

export interface PictogramaSnapshot {
  id: string;
  nome: string;
  urlImage: string;
}

export interface AmostraRegistro {
  id: string;
  sectorId: string;
  configId?: string;
  produto: string;
  localAmostragem: string;
  unidadeOperacional: string;
  /** YYYY-MM-DD */
  dataAmostragem: string;
  /** HH:mm */
  horaAmostragem: string;
  amostradoPor?: string;
  /** Finalidade selecionada (≤ 20 chars) */
  finalidade?: string;
  tipoAmostragem?: string;
  /** Observação do registro (≤ 100 chars) */
  observacoes?: string;
  /** Amostrador / embalagem */
  embalagem?: string;
  /** Snapshot dos pictogramas no momento do registro */
  pictogramasSnapshot: PictogramaSnapshot[];
  turno?: string;
  impresso: boolean;
  createdAt?: string;
  createdBy?: string;
}

// ── Draft Operacional ──
export interface DraftConfigData {
  assignments: Record<string, string>;       // cellKey -> employeeId
  extras: Record<string, string[]>;          // groupCode -> employeeId[]
  adm_assignments: Record<string, string>;   // cellKey -> employeeId
  adm_extras: string[];                      // employeeId[]
  absents: string[];                         // employeeId[]
  /** Treinamentos simulados no Draft (conhecimento fictício, nunca gravado no histórico). */
  simulated_trainings?: { employeeId: string; stationId: string }[];
  /** Passagens VO → VS simuladas no Draft (avaliação fictícia, nunca gravada). */
  simulated_promotions?: { employeeId: string; stationId: string }[];
}

export interface DraftConfig {
  id: string;
  sectorId: string;
  userId: string;
  userName?: string;
  name: string;
  data: DraftConfigData;
  isAutoSave: boolean;
  createdAt: string;
  updatedAt: string;
}

// ====================================================
// App: Vazamentos
// ====================================================

/**
 * Tipo de vazamento gerenciado pelo admin do setor.
 */
export interface TipoVazamento {
  id: string;
  sectorId: string;
  nome: string;
  posicao: number;
  createdAt?: string;
}

/**
 * Status de uma etapa de execução de vazamento.
 * - null / undefined: Não definido
 * - 'X': Não se aplica
 * - 'FALTA': Pendente (ainda não executado)
 * - string 'YYYY-MM-DD': Concluído na data informada
 */
export type EtapaStatus = null | undefined | 'X' | 'FALTA' | string;

/**
 * Registro de auditoria de uma etapa de execução de vazamento.
 */
export interface EtapaAuditEntry {
  changedAt: string;      // ISO datetime
  changedBy: string;      // user id
  changedByName: string;  // nome do usuário
}

/**
 * Registro de um vazamento no setor.
 */
export interface Vazamento {
  id: string;
  sectorId: string;
  // Dados manuais
  workstationId?: string;
  workstationName?: string;
  /** App local: área (ArO) da nota SAP do vazamento, ou da ordem. Calculada na tela, não gravada. */
  area?: string;
  /** App local: plaqueta da nota SAP (a oficial; o `pqt` digitado é provisório). */
  plaquetaOficial?: string;
  /** App local: linha que vem só da nota com plaqueta, ainda sem registro (`sap:<nota>`). */
  origemSap?: boolean;
  tag: string;
  pqt?: string;
  tipoId?: string;
  tipoNome?: string; // Calculado via join
  localizacaoVazamento: string;
  localizacaoValvulaBloqueio?: string;
  notaSap?: string;
  observacoes?: string;
  // Dados SAP (importados)
  statusNota?: string;
  autorSap?: string;
  dataAbertura?: string;
  dataEncerramento?: string;
  ordemSap?: string;
  statusOm?: string;
  // Etapas de execução
  etapaMontar?: EtapaStatus;
  etapaRemoverIsolamento?: EtapaStatus;
  etapaSanar?: EtapaStatus;
  etapaReporIsolamento?: EtapaStatus;
  etapaRemoverAndaime?: EtapaStatus;
  etapasAudit?: Record<string, EtapaAuditEntry>;
  // Status geral
  statusFinal?: string;
  ativo: boolean;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
}

// ====================================================
// App: SAP Ordens (IW39)
// ====================================================

/**
 * Ordem de manutenção importada do SAP IW39 via exportação HTML.
 * O campo `ordem` é a chave de negócio; upsert por (sector_id, ordem).
 */
export interface SapOrdem {
  id: string;
  sectorId: string;
  aro?: string;
  localInstalacao?: string;
  gpm?: string;
  centroTrabalho?: string;
  ordem: string;
  nota?: string;
  libra?: number;
  ar?: string;
  nivelAr?: string;
  campoSelecao?: string;
  textoBreve?: string;
  statusSistema?: string;
  statusUsuario?: string;
  prioridade?: string;
  dataEntrada?: string;
  liberacao?: string;
  inicioBase?: string;
  fimBase?: string;
  tipoInterno?: string;
  cpo?: string;
  dataReferencia?: string;
  totalPlan?: number;
  totalReal?: number;
  importedAt?: string;
  updatedAt?: string;
  /**
   * Agregado da programação da semana (`sap_operacoes`), **desnormalizado nesta
   * linha de propósito**: quantas operações a ordem tem programadas, e a janela
   * que elas cobrem (`MIN(inicio_prog)` / `MAX(fim_prog)`).
   *
   * Não é um `JOIN` na view porque medimos: juntar o agregado em
   * `sap_ordens_status` triplicou a listagem paginada (1.4 s → 4.6 s em 25.867
   * ordens), inclusive para quem nem olha a coluna. Vindo na própria linha o
   * custo é zero — o scan já lê a tupla inteira —, dá para indexar a ordenação,
   * e a célula da tabela não precisa de cruzamento no cliente como a de PT.
   *
   * Quem mantém é um trigger em `sap_operacoes`; nada no app escreve aqui.
   */
  progOperacoes?: number;
  progInicio?: string;
  progFim?: string;
  /**
   * `RankCentro` e `Criterio` da planilha do Prioriza (o sistema que prioriza
   * as ordens na refinaria), gravados nesta linha pela RPC `importar_prioriza`
   * — só nas ordens que já existem no setor. Na linha, e não num JOIN, pelo
   * mesmo motivo do agregado da programação. Ver `utils/sapPrioriza.ts`.
   */
  priorizaRank?: number;
  priorizaCriterio?: string;
}

/**
 * Uma operação da prévia da programação semanal (`sap_operacoes`).
 *
 * A chave de negócio é composta — `(sectorId, ordem, operacao, subOperacao)` —,
 * e `subOperacao` é `''` e nunca indefinida: ver `montarOperacoes`.
 */
export interface SapOperacao {
  id: string;
  sectorId: string;
  ordem: string;
  /** `Oper` do SAP — quatro dígitos, com zeros à esquerda ("0060"). */
  operacao: string;
  /** `SbOp`. Vazio na maioria das linhas. */
  subOperacao: string;
  /** `CenTrabOp.` — o centro de trabalho DA OPERAÇÃO, não o da ordem. */
  centroTrabalho?: string;
  statusSistema?: string;
  statusUsuario?: string;
  campoSelecao?: string;
  textoBreve?: string;
  /** `1° início` (data + hora), como instante. Ver `normalizeDateTime`. */
  inicioProg?: string;
  /** `1° fim` (data + hora), como instante. */
  fimProg?: string;
  executantes?: number;
  duracaoNormal?: number;
  trabalho?: number;
  trabalhoReal?: number;
  /**
   * Safra da prévia de onde esta linha veio.
   *
   * A importação é só upsert — nunca apaga —, então uma operação retirada da
   * programação ficaria na tela para sempre sem nada denunciando. É por esta
   * data que o modal marca "não veio na última prévia".
   */
  dataArquivo?: string;
  importedAt?: string;
  updatedAt?: string;
}

// ====================================================
// App Manutenção: cadastro de Equipamentos
// ====================================================

/**
 * Equipamento cadastrado no setor (`manutencao_equipamentos`).
 *
 * No SAP não existe equipamento, existe TAG (`campo_selecao`) — e a mesma bomba
 * aparece sob várias. Um equipamento é o apelido de um CONJUNTO de TAGs; nada
 * do SAP é copiado para cá, o app cruza na leitura.
 *
 * O cadastro é do setor, não de quem cadastrou: todo mundo que enxerga o app
 * Manutenção vê e mantém a mesma lista. `createdByName`/`updatedByName` são
 * instantâneos do nome, para o rastro sobreviver à saída da pessoa.
 */
export interface EquipamentoManutencao {
  id: string;
  sectorId: string;
  nome: string;
  /** TAGs do SAP cujas notas/ordens entram sozinhas na lista do equipamento. */
  tags: string[];
  /**
   * TAGs que casam com o nome mas foram recusadas de propósito — `B-205A` casa
   * `B-205AB`, que pode ser outro equipamento. Ficam fora da descoberta de TAGs
   * novas, senão a recusa voltaria a cada importação. Nunca intersecta `tags`:
   * ver `reconciliarTags`.
   */
  tagsIgnoradas: string[];
  observacoes?: string;
  /** Notas/ordens acrescentadas pelo número (carregadas junto do equipamento). */
  itens: EquipamentoItemManutencao[];
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
  createdByName?: string;
  updatedBy?: string;
  updatedByName?: string;
}

/**
 * Nota/ordem acrescentada à mão a um equipamento
 * (`manutencao_equipamento_itens`) — a que não traz a TAG do equipamento, ou
 * traz uma genérica como `UNIDADE U-01(DA1)`.
 */
export interface EquipamentoItemManutencao {
  id: string;
  equipamentoId: string;
  sectorId: string;
  nota?: string;
  ordem?: string;
  comentarios?: string;
  createdAt?: string;
  createdBy?: string;
  createdByName?: string;
}

/**
 * Comentário de um equipamento (`manutencao_equipamento_comentarios`).
 *
 * Auditável no sentido concreto: data/hora e o NOME do autor ficam gravados na
 * linha (não resolvidos na leitura, para continuarem legíveis depois que a
 * pessoa sair do setor), ninguém edita nem apaga comentário alheio, e edição
 * não é silenciosa — `editadoEm` marca a linha e a tela mostra.
 */
export interface EquipamentoComentarioManutencao {
  id: string;
  equipamentoId: string;
  sectorId: string;
  texto: string;
  createdAt: string;
  editadoEm?: string;
  createdBy?: string;
  autorNome: string;
  autorEmployeeId?: string;
}

// Item da lista de acompanhamento de Notas/Ordens (campos manuais; o restante
// é enriquecido no app cruzando com sap_notas / sap_ordens).
export interface SapAcompanhamento {
  id: string;
  sectorId: string;
  nota?: string;
  ordem?: string;
  descricao?: string;
  comentarios?: string;
  categorias?: string[];
  posicao?: number;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
}

// ====================================================
// App: SPT PT (Permissões de Trabalho)
// ====================================================

/**
 * Permissão de Trabalho importada do SPT via exportação Excel.
 * O campo `numeroPT` é a chave de negócio; upsert por (sector_id, numero_pt).
 */
export interface SptPt {
  id: string;
  sectorId: string;
  numeroPT: string;
  ordemManutencao?: string;
  pmic?: string;
  tagLocalInstalacao?: string;
  tipo?: string;
  descricaoAbreviada?: string;
  chaveEmitenteNome?: string;
  dataEmissao?: string;
  dataElaboracao?: string;
  dataInicioProgramado?: string;
  dataEncerramento?: string;
  dataCancelamento?: string;
  dataLiberacaoPDA?: string;
  dataEncerradoPDA?: string;
  flagEmitido?: number;
  flagEncerrado?: number;
  flagEncerradoPDA?: number;
  flagIniciado?: number;
  flagIniciadoPDA?: number;
  // Formato do Power BI de nov/2026. Os campos acima (tipo, emitente, início
  // programado, PDA e flags) não vêm mais e só existem nas PTs importadas antes.
  siglaGerencia?: string;
  numeroMatrizIsolamento?: string;
  numeroAnaliseRisco?: string;
  descricaoServico?: string;
  /** Chave SAP de quem liberou a PT (ex.: "AB4V"). */
  usuarioLiberacao?: string;
  /** Chave SAP de quem encerrou a PT. */
  usuarioEncerramento?: string;
  /** Matrícula do requisitante. */
  requisitante?: string;
  qtdeExecutantes?: number;
  importedAt?: string;
  updatedAt?: string;
}

// ====================================================
// App: SAP Notas (IW29)
// ====================================================

/**
 * Nota de manutenção importada do SAP IW29 via exportação HTML.
 * O campo `nota` é a chave de negócio; upsert por (sector_id, nota).
 */
/** Linha de `sap_notas_status`: a nota mais o status e o rótulo de ArO da view. */
export interface SapNotaListada extends SapNota {
  statusNota: string;
  aroLabel: string;
  /** Anotação da equipe (app local): categorias e comentário da nota/ordem. */
  categorias?: string[];
  comentario?: string;
}

/** Linha de `sap_ordens_status`. */
export interface SapOrdemListada extends SapOrdem {
  statusOrdem: string;
  aroLabel: string;
  /** Anotação da equipe (app local): categorias e comentário da nota/ordem. */
  categorias?: string[];
  comentario?: string;
  /** Aba SAP (app local): linha de ordem (com a nota dela) ou de nota sem ordem. */
  tipoLinha?: 'ORDEM' | 'NOTA';
  /** Campos da nota da linha (aba SAP). */
  statusNota?: string | null;
  tipo?: string;
  autorNota?: string;
  descricao?: string;
  finalidade?: string;
  criadoEm?: string;
  encerramento?: string;
  /** App local: quantas PTs a ordem tem (para ordenar a coluna PT). */
  ptsQtd?: number;
  /** App local: quantos comentários a conversa da nota/ordem tem. */
  comentariosQtd?: number;
  /** App local: as categorias em texto (para ordenar a coluna Categoria). */
  categoriasTexto?: string;
  /** App local: campos da nota (`ntaCentroTrabalho`...), ver `NOTA_ESPELHADA_NA_VIEW`. */
  [campoDaNota: `nta${string}`]: unknown;
  /**
   * Dias desde a liberação para as ordens paradas em "Faltam Requisitos TRIA
   * OM" (`getDiasSemTria`). A view calcula; ausente nos demais status.
   */
  diasSemTria?: number;
  /**
   * Balde da programação relativo a HOJE, calculado na view: 'Sem programação',
   * 'Passada', 'Esta semana', 'Próxima semana' ou 'Futura'.
   *
   * Fica na view e não em coluna gravada porque "próxima semana" muda sozinho
   * com o calendário — gravado, envelheceria calado até a importação seguinte.
   */
  programacaoJanela?: string;
  /**
   * TODOS os baldes em que a ordem tem operação — a mesma ordem pode estar em
   * "Esta semana" e em "Próxima semana". É por esta lista que o filtro
   * "Programação" vai ao servidor (`ov`); o singular acima é só o do início
   * e fica pelos clientes antigos. Ver `migration_sap_ordens_programacao_semanas.sql`.
   */
  programacaoJanelas?: string[];
}

/** Linha de `spt_pt_status`. */
export interface SptPtListada extends SptPt {
  statusPt: string;
  /** ArO da ordem da PT (a planilha de PT não traz a área). */
  aro?: string;
}

/**
 * Recorte de `sap_notas` que o Painel agrega.
 *
 * O Painel conta linhas por status × ArO: precisa de toda a tabela, mas só de
 * 5 das 28 colunas. Carregar `SapNota` completa custa 809 kB por mil linhas
 * contra 90 kB deste recorte — 9x mais tráfego para campos que ninguém lê.
 */
export interface SapNotaResumo {
  id: string;
  nota?: string;
  aro?: string;
  statusSistema?: string;
  gpm?: string;
  tipo?: string;
  /** `YYYY-MM-DD` — abertura da nota, série do gráfico de fluxo. */
  criadoEm?: string;
  /** `YYYY-MM-DD` — encerramento da nota, série do gráfico de fluxo. */
  encerramento?: string;
}

/** Recorte de `sap_ordens` que o Painel agrega. Ver `SapNotaResumo`. */
export interface SapOrdemResumo {
  id: string;
  nota?: string;
  aro?: string;
  statusSistema?: string;
  statusUsuario?: string;
  cpo?: string;
  inicioBase?: string;
  /** `YYYY-MM-DD` — abertura da ordem, série do gráfico de fluxo. */
  dataEntrada?: string;
  /** `YYYY-MM-DD` — liberação da ordem, série do gráfico de fluxo. */
  liberacao?: string;
}

/**
 * Recorte por id de linha, aplicado por cima dos filtros de status/ArO.
 *
 * Existe por uma divergência conhecida entre o Painel e a view
 * `sap_ordens_status`: o Painel calcula o status da ordem com CINCO argumentos
 * (inclui o status da nota vinculada), a view calcula com QUATRO. As linhas que
 * o Painel chama de "Concluído - ENCERRAR NOTA" a view chama de "Concluído" —
 * filtrar só por status entregaria zero linhas num caso e algumas linhas a mais
 * no outro. O Painel conhece os ids dessas linhas e usa este recorte para
 * reconciliar a diferença.
 *
 * - `apenas`  → só estas linhas (usado quando não há filtro de status)
 * - `excluir` → o que o filtro devolve, menos estas linhas
 * - `somar`   → o que o filtro de status devolve OU estas linhas
 */
export interface RecorteIds {
  modo: 'apenas' | 'excluir' | 'somar';
  ids: string[];
}

/**
 * Recorte que o Painel manda para as abas Notas/Ordens quando alguém clica num
 * número da síntese. Ver `SapPainelView` (quem monta) e `SapNotasView` /
 * `SapOrdensView` (quem aplica).
 */
/**
 * Faixa de datas de um recorte do Painel, vinda do clique num ponto dos
 * gráficos de fluxo. `coluna` é camelCase, mesma convenção de `ordenarPor`
 * (`criadoEm`, `encerramento`, `dataEntrada`, `liberacao`); os limites são
 * `YYYY-MM-DD` e **inclusivos nos dois lados**, iguais aos que o gráfico
 * contou.
 */
export interface PeriodoDrill {
  coluna: string;
  de: string;
  ate: string;
}

export interface DrillSap {
  aba: 'NOTAS_SAP' | 'ORDENS_SAP';
  /** Rótulo do que foi clicado, exibido na faixa de origem da aba de destino. */
  descricao: string;
  /** Status a marcar no filtro da coluna. Vazio = sem filtro de status. */
  status: string[];
  /** Rótulos de ArO (`aro_label`); `''` = linhas sem ArO. Vazio = todas. */
  aro: string[];
  recorteIds?: RecorteIds;
  /** Faixa de datas do ponto clicado nos gráficos de fluxo. */
  periodo?: PeriodoDrill;
  /**
   * O recorte não coube na URL e a aba vai mostrar um superconjunto do número
   * clicado. Só acontece com listas de id grandes demais (ver `MAX_IDS_RECORTE`).
   */
  aproximado?: boolean;
}

export interface SapNota {
  id: string;
  sectorId: string;
  criadoEm?: string;
  aro?: string;
  autorNota?: string;
  tipo?: string;
  nota: string;
  ordem?: string;
  descricao?: string;
  centroTrabalho?: string;
  gpm?: string;
  planoManut?: string;
  statusSistema?: string;
  statusUsuario?: string;
  inicioIndisp?: string;
  fimIndisp?: string;
  encerramento?: string;
  dataReferencia?: string;
  campoSelecao?: string;
  campanha?: string;
  gm?: string;
  finalidade?: string;
  ar?: string;
  libra?: number;
  plaqueta?: string;
  prioridade?: string;
  tipoInterno?: string;
  textoCodificacao?: string;
  txtGrupoCodific?: string;
  importedAt?: string;
  updatedAt?: string;
}


// --- CENTRAL DE NOTIFICAÇÕES PUSH ---

/**
 * Situação de um empregado quanto à capacidade de receber Web Push.
 *
 * Os estados se dividem em três níveis de confiança (ver `getAptitudeConfidence`):
 * o servidor só enxerga a existência de assinaturas — bloqueio no navegador e
 * iPhone sem PWA são auto-relatados pelo próprio aparelho, e o restante é inferência.
 */
export type PushAptitude =
  | 'APTO'
  | 'APTO_SILENCIOSO'        // entrega funciona, mas nenhuma abertura registrada
  | 'FALHANDO'               // falhas de envio em 30d sem nenhum envio aceito
  | 'SEM_VINCULO'            // empregado sem usuário vinculado em sector_members
  | 'MEMBRO_PENDENTE'
  | 'MEMBRO_BLOQUEADO'
  | 'EMPREGADO_INATIVO'
  | 'BLOQUEADO_NO_NAVEGADOR' // auto-relatado
  | 'IPHONE_SEM_PWA'         // auto-relatado
  | 'NAVEGADOR_SEM_SUPORTE'  // auto-relatado
  | 'DESATIVOU'
  | 'ASSINATURA_EXPIRADA'
  | 'NUNCA_ATIVOU'
  | 'SEM_ASSINATURA';        // sem rastro que permita distinguir os três acima

/** Quanto se pode confiar no motivo exibido ao gestor. */
export type PushAptitudeConfidence = 'CONFIRMADO' | 'AUTO_RELATADO' | 'PROVAVEL';

/**
 * Uma linha da aba "Pessoas": um empregado do setor e sua situação de push.
 * Espelha o retorno da RPC `get_sector_push_audience`.
 */
export interface PushRecipient {
  employeeId: string;
  userId: string | null;
  name: string;
  shortName: string | null;
  photoUrl: string | null;
  memberRole: UserRole | null;
  memberStatus: 'ACTIVE' | 'PENDING' | 'BLOCKED' | null;
  employeeStatus: 'ACTIVE' | 'INACTIVE' | null;
  isSupport: boolean;
  deviceCount: number;
  firstSubscribedAt: string | null;
  lastUsedAt: string | null;
  lastRemovedAt: string | null;
  lastRemovedReason: 'USER' | 'ADMIN' | 'EXPIRED' | null;
  clientPermission: 'granted' | 'denied' | 'default' | 'unsupported' | null;
  clientIsIos: boolean | null;
  clientIsStandalone: boolean | null;
  clientReportedAt: string | null;
  sent30d: number;
  clicked30d: number;
  failed30d: number;
  lastSentAt: string | null;
  lastClickedAt: string | null;
  invitedAt: string | null;
}

/**
 * Uma assinatura Web Push (um aparelho/navegador) na aba "Dispositivos".
 * Espelha a RPC `get_sector_push_devices` — nunca traz endpoint/p256dh/auth.
 */
export interface PushDeviceRow {
  subscriptionId: string;
  userId: string;
  employeeId: string | null;
  employeeName: string | null;
  userAgent: string | null;
  endpointProvider: 'fcm' | 'mozilla' | 'apple' | 'wns' | 'outro';
  createdAt: string | null;
  lastUsedAt: string | null;
  sent30d: number;
  failed30d: number;
}

/** Origem de um disparo registrado em `push_messages`. */
export type PushMessageOrigin = 'MANUAL' | 'OPPORTUNITY' | 'EVENT' | 'SHIFT_REMINDER' | 'TEST';

export type PushMessageStatus =
  | 'DRAFT' | 'SCHEDULED' | 'SENDING' | 'SENT' | 'FAILED' | 'CANCELED';

/** Uma linha do histórico de envios (grão = um disparo). */
export interface PushMessage {
  id: string;
  sectorId: string;
  origin: PushMessageOrigin;
  eventType: string | null;
  title: string;
  /** null quando o corpo não foi persistido — ver `bodyStored`. */
  body: string | null;
  /** false para push automático: o corpo carrega dado pessoal de terceiros. */
  bodyStored: boolean;
  url: string | null;
  tag: string | null;
  audience: any;
  /** HIGH acorda o aparelho na hora; NORMAL pode ser adiada pelo serviço de push. */
  urgency: 'NORMAL' | 'HIGH';
  status: PushMessageStatus;
  scheduledFor: string | null;
  sentAt: string | null;
  error: string | null;
  recipientCount: number;
  deviceCount: number;
  sentCount: number;
  failedCount: number;
  clickedCount: number;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
}

/** Detalhe por destinatário de um envio (grão = um aparelho). */
export interface PushMessageRecipient {
  id: string;
  messageId: string;
  userId: string | null;
  employeeId: string | null;
  deviceLabel: string | null;
  endpointProvider: string | null;
  status: 'QUEUED' | 'SENT' | 'FAILED' | 'GONE';
  error: string | null;
  sentAt: string | null;
  clickedAt: string | null;
  /** false = envio anterior ao rastreio; distinto de "não abriu". */
  rastreado: boolean;
}
