/**
 * Regra de "o ativo precisa ser inspecionado?" — fonte única.
 *
 * A regra vivia copiada nas telas (ChecklistView, MobileInspectionView,
 * ChecklistDashboard). Com o alerta de rota ela passou a valer também fora da
 * tela de checklist (popup no app e push pelo cron), e duas leituras diferentes
 * do que é "pendente" fariam o alerta anunciar um número que a tela não mostra.
 *
 * ⚠️ A Edge Function `send-route-notifications` replica estas mesmas contas em
 * Deno. Se algo aqui mudar, mudar lá junto.
 */

/** Estado de inspeção de um ativo. `PENDING | OVERDUE | FAIL` = precisa inspecionar. */
export type AssetInspectionStatus = 'UNKNOWN' | 'PENDING' | 'OVERDUE' | 'FAIL' | 'OK';

export interface AssetInspectionStatusInput {
  /** Data/hora da última inspeção (ISO). Ausente = nunca inspecionado. */
  lastInspectionAt?: string | null;
  /** `status_geral` da última inspeção: false = houve problema. */
  lastInspectionOk?: boolean | null;
  /** Itens da última inspeção (`checks_respostas`), para saber se sobrou algo aberto. */
  lastInspectionChecks?: Array<{ status?: string }> | null;
  /** `outro_defeito` da última inspeção. */
  lastInspectionOtherDefect?: string | null;
  /** `detalhes_valores.reinspectionRequestedAt` do ativo. */
  reinspectionRequestedAt?: string | null;
  /** `config.frequency_days` do modelo de checklist. */
  frequencyDays?: number | null;
  /** `config.lockout_days` do modelo de checklist. */
  lockoutDays?: number | null;
}

/** Status que exigem inspeção — o que o alerta de rota conta como "pendente". */
const NEEDS_INSPECTION: ReadonlySet<AssetInspectionStatus> = new Set<AssetInspectionStatus>([
  'PENDING',
  'OVERDUE',
  'FAIL',
]);

export function needsInspection(status: AssetInspectionStatus): boolean {
  return NEEDS_INSPECTION.has(status);
}

/** Marcadores de item que continua em aberto na última inspeção. */
const OPEN_ISSUE_STATUSES = ['ABRIR NOTA', 'NÃO RESOLVIDO', 'NOK'];

/**
 * @param input dados do ativo, da última inspeção e do modelo
 * @param now instante de referência (injetável para teste)
 */
export function getAssetInspectionStatus(
  input: AssetInspectionStatusInput,
  now: Date = new Date()
): AssetInspectionStatus {
  const { frequencyDays, lockoutDays } = input;

  // Sem modelo (ou sem periodicidade) não há como decidir — a tela mostra
  // "SEM TEMPLATE" e o alerta não conta o ativo.
  if (frequencyDays === undefined || frequencyDays === null) return 'UNKNOWN';

  if (!input.lastInspectionAt) return 'PENDING';

  // Reinspeção pedida depois da última inspeção zera a periodicidade.
  if (
    input.reinspectionRequestedAt &&
    new Date(input.reinspectionRequestedAt) > new Date(input.lastInspectionAt)
  ) {
    return 'PENDING';
  }

  const diffDays = Math.floor(
    (now.getTime() - new Date(input.lastInspectionAt).getTime()) / (1000 * 60 * 60 * 24)
  );

  // Atrasado: passou da periodicidade.
  if (diffDays >= frequencyDays) return 'OVERDUE';

  // Pendente: passou do bloqueio (já pode inspecionar), mas ainda dentro da
  // periodicidade.
  if (diffDays >= (lockoutDays ?? 0)) {
    if (input.lastInspectionOk === false) {
      const hasOpenIssues =
        (input.lastInspectionChecks || []).some(c =>
          OPEN_ISSUE_STATUSES.includes(String(c?.status ?? ''))
        ) || !!input.lastInspectionOtherDefect;
      if (hasOpenIssues) return 'FAIL';
    }
    return 'PENDING';
  }

  // Em dia: ainda dentro do período de bloqueio.
  return 'OK';
}
