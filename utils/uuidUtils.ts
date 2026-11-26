/**
 * Gera um UUID determinístico para entidades do sistema baseado no ID do setor.
 * Isso garante que cada setor tenha seu próprio funcionário SYSTEM e postos de sistema,
 * evitando colisões e problemas de filtragem por sector_id.
 */
export const getSystemEntityId = (sectorId: string, suffix: '1' | '2' | '3'): string => {
    // Se o sectorId não for um UUID válido, retorna vazio ou o suffix (fallback para desenvolvimento local)
    if (!sectorId || sectorId.length < 36) {
        return `00000000-0000-0000-0000-00000000000${suffix}`;
    }

    // Gerar um ID baseado no sectorId, mas alterando uma parte específica.
    // Usamos o prefixo e alteramos os últimos caracteres para o suffix.
    // UUID format: xxxxxxxx-xxxx-Mxxx-Nxxx-xxxxxxxxxxxx
    // O M (versão) é geralmente 4. Vamos manter o formato mas usar o sufixo no final.
    return sectorId.substring(0, 31) + '9999' + suffix;
};

export const getSectorSystemIds = (sectorId: string) => {
    return {
        EMPLOYEE_SYSTEM: getSystemEntityId(sectorId, '1'),
        STATION_RELEASE_MARKER: getSystemEntityId(sectorId, '2'),
        STATION_TRAINING: getSystemEntityId(sectorId, '3')
    };
};
