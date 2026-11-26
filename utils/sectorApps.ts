import { GeneralSettings } from '../types';

/**
 * Catálogo dos sub-apps que um setor pode ter no seletor.
 *
 * Quem decide o que cada setor vê é o super admin, no painel
 * `SectorAppsAdminCard` (tela inicial "Meus Setores"). A escolha mora em
 * `general_settings.enabled_apps`, e o banco recusa que outro perfil a altere
 * (`sql/archive/migration_enabled_apps_super_admin.sql`).
 */
export type EnabledApps = NonNullable<GeneralSettings['enabled_apps']>;
export type SectorAppKey = keyof EnabledApps;

export interface SectorAppInfo {
    key: SectorAppKey;
    label: string;
    descricao: string;
    /**
     * Vale quando a chave não está gravada no `enabled_apps` do setor. Os apps
     * mais antigos nasceram ligados e os setores gravados antes deles existirem
     * não têm a chave. (Vazamentos e Manutenção, que nasciam desligados, saíram
     * do app online e viraram o app offline do repositório sbgneto/gp-manutencao.)
     */
    ligadoQuandoAusente: boolean;
}

export const SECTOR_APPS: readonly SectorAppInfo[] = [
    { key: 'GP', label: 'Gestão de Pessoal', descricao: 'Escala diária, férias, treinamentos e registros do setor.', ligadoQuandoAusente: true },
    { key: 'CHECKLIST', label: 'Checklist & Inspeção', descricao: 'Verificação de ativos, inspeção de postos e gestão de anomalias.', ligadoQuandoAusente: true },
    { key: 'AMOSTRAS', label: 'Amostras', descricao: 'Registro de amostras por turno, configuração de produtos e impressão de etiquetas.', ligadoQuandoAusente: true },
];

/** O que o setor recebe quando não há `enabled_apps` gravado. */
export const DEFAULT_ENABLED_APPS: EnabledApps = {
    GP: true,
    CHECKLIST: true,
    AMOSTRAS: false,
};

/**
 * O app aparece no seletor do setor? Chave ausente cai em `ligadoQuandoAusente`
 * — a mesma leitura que o `SectorAppSelector` sempre fez.
 */
export function appHabilitado(enabledApps: Partial<EnabledApps> | null | undefined, key: SectorAppKey): boolean {
    const apps = enabledApps ?? DEFAULT_ENABLED_APPS;
    const valor = apps[key];
    if (valor === undefined || valor === null) {
        return SECTOR_APPS.find(a => a.key === key)?.ligadoQuandoAusente ?? false;
    }
    return valor === true;
}

/**
 * O objeto completo a gravar ao alternar um app: toda chave do catálogo
 * explícita, para que a gravação não dependa mais da regra de chave ausente.
 * Chaves que não são do catálogo (resto histórico) são preservadas.
 */
export function comAppAlternado(
    enabledApps: Partial<EnabledApps> | null | undefined,
    key: SectorAppKey,
    ligado: boolean,
): EnabledApps {
    const explicito = Object.fromEntries(SECTOR_APPS.map(a => [a.key, appHabilitado(enabledApps, a.key)])) as unknown as EnabledApps;
    return { ...(enabledApps ?? {}), ...explicito, [key]: ligado } as EnabledApps;
}
