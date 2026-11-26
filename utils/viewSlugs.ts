/**
 * Views da aplicação e seus slugs de URL.
 *
 * Mora fora de `App.tsx` porque o slug do Diário também é usado para montar a
 * URL de destino das notificações push de registro (`recordPushNotification.ts`),
 * e uma cópia da string quebraria o link em silêncio se o slug mudasse.
 */
export const View = {
    DAILY: 'DIÁRIO',
    VACATION: 'FÉRIAS',
    RANKING: 'RANKING',
    PROFILE: 'PESSOAL',
    STATISTICS: 'ESTATISTICAS',
    SETTINGS: 'CONFIGURAÇÕES',
    STATUS_BY_DATE: 'STATUS_BY_DATE',
    STOP: 'PARADA',
    STOP_SCHEDULE: 'PARADA_ESCALA',
    REINFORCEMENT_LIST: 'REFORÇO_LISTA',
    MY_PROFILE: 'MEUS_DADOS',
    REPORT: 'RELATORIO',
    RECORDS: 'REGISTROS',
    PERSONAL_RECORDS: 'REGISTROS_PESSOAL',
    DELEGATIONS: 'DELEGAÇÕES',
    CHECKLIST: 'CHECKLIST',
    MOBILE_INSPECTION: 'INSPEÇÃO',
    AMOSTRAS: 'AMOSTRAS',
    DRAFT: 'DRAFT',
    PROFICIENCY_MAP: 'MAPA_PROFICIÊNCIA',
    PUSH_NOTIFICATIONS: 'NOTIFICAÇÕES_PUSH',
    LABOR_COMPLIANCE: 'CONFORMIDADE',
    APP_SELECTOR: 'SELECIONAR_APP',
} as const;

export type View = typeof View[keyof typeof View];

export const VIEW_SLUGS: Record<View, string> = {
    [View.DAILY]: 'diario',
    [View.VACATION]: 'ferias',
    [View.RANKING]: 'ranking',
    [View.PROFILE]: 'pessoal',
    [View.STATISTICS]: 'estatisticas',
    [View.SETTINGS]: 'configuracoes',
    [View.STATUS_BY_DATE]: 'situacao',
    [View.STOP]: 'parada',
    [View.STOP_SCHEDULE]: 'parada-escala',
    [View.REINFORCEMENT_LIST]: 'reforco',
    [View.MY_PROFILE]: 'meus-dados',
    [View.REPORT]: 'relatorio',
    [View.RECORDS]: 'registros',
    [View.PERSONAL_RECORDS]: 'registros-pessoal',
    [View.DELEGATIONS]: 'delegacoes',
    [View.CHECKLIST]: 'checklist',
    [View.MOBILE_INSPECTION]: 'inspecao',
    [View.AMOSTRAS]: 'amostras',
    [View.DRAFT]: 'draft',
    [View.PROFICIENCY_MAP]: 'mapa-proficiencia',
    [View.PUSH_NOTIFICATIONS]: 'notificacoes',
    [View.LABOR_COMPLIANCE]: 'conformidade',
    [View.APP_SELECTOR]: 'apps',
};

export const SLUG_TO_VIEW: Record<string, View> = Object.entries(VIEW_SLUGS).reduce((acc, [view, slug]) => {
    acc[slug] = view as View;
    return acc;
}, {} as Record<string, View>);
