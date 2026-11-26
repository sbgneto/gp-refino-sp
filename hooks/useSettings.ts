import { lerModoCandidatura } from '../utils/candidaturaReforco';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { GeneralSettings, AbsenceType, AssignmentType, VacationScoreRule, ReinforcementJustification, UserRole } from '../types';
import { DEFAULT_GENERAL_SETTINGS, DEFAULT_ABSENCE_TYPES, DEFAULT_ASSIGNMENT_TYPES } from '../data';
import { logger } from '../utils/logger';
import { DEFAULT_ENABLED_APPS } from '../utils/sectorApps';

export const SETTINGS_QUERY_KEY = ['settings'];

export function useSettings(sectorId: string | undefined) {
  return useQuery({
    queryKey: [...SETTINGS_QUERY_KEY, sectorId],
    staleTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      if (!sectorId) return null;

      const [resAbsences, resAssignments, resRules, resSettings, resJustifications, resAutoInit, resCandidatura, resPausa] = await Promise.all([
        supabase.from('absence_types').select('id, sector_id, name, creation_role, protected').eq('sector_id', sectorId),
        supabase.from('assignment_types').select('id, sector_id, name, creation_role, protected').eq('sector_id', sectorId),
        supabase.from('vacation_rules').select('id, sector_id, description, factor, start_day, start_month, end_day, end_month').eq('sector_id', sectorId),
        supabase.from('general_settings')
          .select('sector_id, max_simultaneous_vacations, ranking_days, ranking_default_score, auto_release_days, max_reinforcements_per_month, max_reinforcement_hours_per_month, admin_reinforcement_hours_default, max_days_future_reinforcement, show_daily_schedule_tooltip, consider_reinforcement_ranking, sudden_vacancy_countdown_enabled, sudden_vacancy_countdown_percentage, shift_notification_lead_minutes, admin_shift_start_time, enabled_apps, push_log_event_body')
          .eq('sector_id', sectorId).single(),
        supabase.from('reinforcement_justifications').select('*').eq('sector_id', sectorId).order('reason'),
        // Consulta à parte de propósito: com a coluna na lista de cima, um banco
        // sem `sql/archive/migration_inicializacao_mensal_automatica.sql` devolveria 400 para
        // a linha inteira, e todo setor cairia no padrão. Aqui o erro só desliga
        // a automação.
        supabase.from('general_settings').select('auto_month_init_enabled').eq('sector_id', sectorId).maybeSingle(),
        // Também à parte: sem `sql/archive/migration_candidatura_modo_por_setor.sql`, só a
        // candidatura cai em OFF.
        supabase.from('general_settings').select('reinforcement_application_mode').eq('sector_id', sectorId).maybeSingle(),
        // Também à parte: sem `sql/archive/migration_pausa_online_setor.sql`, o
        // setor só nunca fica pausado — o erro não derruba a configuração inteira.
        supabase.from('general_settings').select('online_pausado').eq('sector_id', sectorId).maybeSingle(),
      ]);

      // Este hook só LÊ. A criação das ausências protegidas que faltarem no setor
      // é de `ensureSystemEntities` (`App.tsx`), atrás do gate de
      // MANAGE_SECTOR_SETTINGS — junto do empregado SYSTEM e dos postos
      // especiais, que são a mesma categoria de coisa.
      //
      // Aqui a semeadura era um INSERT disparado por QUALQUER usuário, a cada
      // carga, sem checar papel. Pior: quando a RLS filtra a leitura de quem não
      // é membro do setor, o SELECT acima volta vazio, o código concluía que as
      // cinco protegidas estavam faltando e tentava inseri-las — gerando um
      // 42501 atrás do outro no log do Postgres para uma pessoa que sequer
      // deveria estar ali. Foi assim que se descobriu, em 04/09/2026, que
      // usuários sem linha em `profiles` não conseguem entrar em setor nenhum.
      const absences: AbsenceType[] = (resAbsences.data || []).map(d => ({
        id: d.id, sectorId: d.sector_id, name: d.name, creationRole: d.creation_role, protected: d.protected || false,
        noEndDate: DEFAULT_ABSENCE_TYPES.find(def => def.name.toUpperCase() === d.name.toUpperCase())?.noEndDate,
      }));

      const assignments: AssignmentType[] = (resAssignments.data || []).map(d => ({
        id: d.id, sectorId: d.sector_id, name: d.name, creationRole: d.creation_role, protected: d.protected || false
      }));

      const rules: VacationScoreRule[] = (resRules.data || []).map(d => ({
        id: d.id, sectorId: d.sector_id, description: d.description, factor: d.factor,
        startDay: d.start_day, startMonth: d.start_month, endDay: d.end_day, endMonth: d.end_month
      }));

      const justifications: ReinforcementJustification[] = (resJustifications.data || []);

      const settings: GeneralSettings = resSettings.data ? {
        sectorId: resSettings.data.sector_id,
        maxSimultaneousVacations: resSettings.data.max_simultaneous_vacations,
        rankingDays: resSettings.data.ranking_days,
        rankingDefaultScore: resSettings.data.ranking_default_score,
        autoReleaseReinforcementDays: resSettings.data.auto_release_days,
        max_reinforcements_per_month: resSettings.data.max_reinforcements_per_month || 0,
        max_reinforcement_hours_per_month: resSettings.data.max_reinforcement_hours_per_month || 0,
        admin_reinforcement_hours_default: resSettings.data.admin_reinforcement_hours_default || 0,
        max_days_future_reinforcement: resSettings.data.max_days_future_reinforcement || 30,
        // Preferência do navegador, como os indicadores abaixo; a coluna do
        // setor só vale enquanto este navegador não escolheu nada.
        showDailyScheduleTooltip: localStorage.getItem('showDailyScheduleTooltip') !== null
          ? localStorage.getItem('showDailyScheduleTooltip') === 'true'
          : resSettings.data.show_daily_schedule_tooltip,
        showConsecutiveDaysIndicator: localStorage.getItem('showConsecutiveDaysIndicator') === 'true',
        showStopToggle: localStorage.getItem('showStopToggle') === 'true',
        showStationAffinity: localStorage.getItem('showStationAffinity') === 'true',
        showNonPriorityReinforcementWarning: localStorage.getItem('showNonPriorityReinforcementWarning') === 'true',
        considerReinforcementRanking: resSettings.data.consider_reinforcement_ranking,
        sudden_vacancy_countdown_enabled: resSettings.data.sudden_vacancy_countdown_enabled,
        sudden_vacancy_countdown_percentage: resSettings.data.sudden_vacancy_countdown_percentage,
        shift_notification_lead_minutes: resSettings.data.shift_notification_lead_minutes || 0,
        // Sem `|| ''`: em branco é NULL de propósito (ADM sem lembrete), e um
        // fallback aqui apagaria a diferença entre "não configurado" e 00:00.
        admin_shift_start_time: resSettings.data.admin_shift_start_time ?? null,
        push_log_event_body: resSettings.data.push_log_event_body === true,
        enabled_apps: resSettings.data.enabled_apps || DEFAULT_ENABLED_APPS,
        auto_month_init_enabled: (resAutoInit.data as { auto_month_init_enabled?: boolean } | null)?.auto_month_init_enabled === true,
        reinforcement_application_mode: lerModoCandidatura((resCandidatura.data as { reinforcement_application_mode?: string } | null)?.reinforcement_application_mode),
        online_pausado: (resPausa.data as { online_pausado?: boolean } | null)?.online_pausado === true,
      } : DEFAULT_GENERAL_SETTINGS;

      /**
       * A linha de `general_settings` do setor não foi lida.
       *
       * Duas causas, indistinguíveis daqui — `.single()` transforma "zero linhas"
       * em erro PGRST116 tanto quando a linha não existe quanto quando a RLS
       * (`is_active_sector_member`) esconde a linha de quem não é membro ATIVO:
       *
       *   1. o setor nunca gravou configuração;
       *   2. este usuário não pode ler a configuração do setor.
       *
       * Nos dois casos o `settings` acima é `DEFAULT_GENERAL_SETTINGS`, e o
       * `enabled_apps` do padrão traz o AMOSTRAS
       * desligado. Quem só olha a tela vê "o setor não tem esses apps", que é
       * exatamente a conclusão errada. Quem consome precisa poder distinguir —
       * ver o aviso em `SectorAppSelector`.
       */
      const settingsRowMissing = !resSettings.data;
      if (settingsRowMissing) {
        logger.warn('general_settings não carregado — usando padrão do sistema', {
          sectorId,
          code: resSettings.error?.code,
        });
      }

      return {
        absences,
        assignments,
        rules,
        settings,
        justifications,
        settingsRowMissing
      };
    },
    enabled: !!sectorId,
    placeholderData: keepPreviousData,
  });
}
