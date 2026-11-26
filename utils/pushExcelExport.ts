import { PushRecipient, PushDeviceRow } from '../types';
import {
    resolveAptitude, getAptitudeConfidence, isApto,
    APTITUDE_DISPLAY, CONFIDENCE_LABEL, PROVIDER_LABEL, formatDateTimePtBr,
} from './pushAdminUtils';

/**
 * Exportação da Central de Notificações Push para Excel.
 *
 * `exceljs` é importado dinamicamente: ele vive no chunk `vendor-charts`/
 * `vendor-excel` e não deve entrar no bundle inicial do painel.
 */

const baixarWorkbook = async (workbook: any, fileName: string) => {
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    window.URL.revokeObjectURL(url);
};

const aplicarCabecalho = (sheet: any, headers: string[], larguras: number[]) => {
    sheet.columns = headers.map((h, i) => ({ header: h, key: h, width: larguras[i] ?? 20 }));
    sheet.getRow(1).font = { bold: true };
};

/** Exporta a aba Pessoas e, quando houver, a aba Dispositivos. */
export const exportPushAudienceToExcel = async (
    recipients: PushRecipient[],
    devices: PushDeviceRow[] | null,
    sectorName: string,
): Promise<void> => {
    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();

    const pessoas = workbook.addWorksheet('Pessoas');
    aplicarCabecalho(
        pessoas,
        ['Nome', 'Papel', 'Situação', 'Confiança', 'Recebe push?', 'Aparelhos',
         'Último uso', 'Enviadas (30d)', 'Abertas (30d)', 'Falhas (30d)', 'Convidado em'],
        [32, 16, 26, 22, 14, 11, 20, 15, 15, 14, 20],
    );

    recipients.forEach(r => {
        const aptidao = resolveAptitude(r);
        const confianca = CONFIDENCE_LABEL[getAptitudeConfidence(aptidao)];
        pessoas.addRow({
            'Nome': r.name,
            'Papel': r.memberRole || '—',
            'Situação': APTITUDE_DISPLAY[aptidao].label,
            'Confiança': confianca || 'confirmado',
            'Recebe push?': isApto(aptidao) ? 'Sim' : 'Não',
            'Aparelhos': r.deviceCount,
            'Último uso': formatDateTimePtBr(r.lastUsedAt),
            'Enviadas (30d)': r.sent30d,
            'Abertas (30d)': r.clicked30d,
            'Falhas (30d)': r.failed30d,
            'Convidado em': formatDateTimePtBr(r.invitedAt),
        });
    });

    if (devices && devices.length) {
        const aparelhos = workbook.addWorksheet('Dispositivos');
        aplicarCabecalho(
            aparelhos,
            ['Pessoa', 'Aparelho', 'Serviço', 'Cadastrado em', 'Último uso',
             'Enviadas (30d)', 'Falhas (30d)'],
            [32, 30, 26, 20, 20, 15, 14],
        );
        devices.forEach(d => {
            aparelhos.addRow({
                'Pessoa': d.employeeName || '—',
                'Aparelho': describeUserAgent(d.userAgent),
                'Serviço': PROVIDER_LABEL[d.endpointProvider] || d.endpointProvider,
                'Cadastrado em': formatDateTimePtBr(d.createdAt),
                'Último uso': formatDateTimePtBr(d.lastUsedAt),
                'Enviadas (30d)': d.sent30d,
                'Falhas (30d)': d.failed30d,
            });
        });
    }

    const data = new Date().toISOString().slice(0, 10);
    const setor = sectorName.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_');
    await baixarWorkbook(workbook, `notificacoes_push_${setor}_${data}.xlsx`);
};

/**
 * Descrição legível do aparelho a partir do user agent.
 *
 * Espelha `describePushDevice` de hooks/usePushSubscription, mas aceita null
 * sem depender do hook (o export roda fora do ciclo de vida do React).
 */
export const describeUserAgent = (ua: string | null): string => {
    if (!ua) return 'Aparelho desconhecido';
    const so = /android/i.test(ua) ? 'Android'
        : /iphone/i.test(ua) ? 'iPhone'
        : /ipad/i.test(ua) ? 'iPad'
        : /windows/i.test(ua) ? 'Windows'
        : /mac os/i.test(ua) ? 'Mac'
        : /linux/i.test(ua) ? 'Linux'
        : 'Aparelho';
    const navegador = /edg\//i.test(ua) ? 'Edge'
        : /samsungbrowser/i.test(ua) ? 'Samsung Internet'
        : /firefox/i.test(ua) ? 'Firefox'
        : /chrome|crios/i.test(ua) ? 'Chrome'
        : /safari/i.test(ua) ? 'Safari'
        : 'Navegador';
    return `${so} · ${navegador}`;
};
