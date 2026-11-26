import { AutorizacaoTrabalhista, Employee } from '../types';
import { OcorrenciaTrabalhista, ROTULO_OCORRENCIA, descreverOcorrencia } from './laborCompliance';

/**
 * Planilha da tela Conformidade Trabalhista: as linhas que a tela mostra, com o
 * mesmo texto (`descreverOcorrencia`). `exceljs` só por import dinâmico — ver
 * CLAUDE.md, Performance.
 */
export const exportarConformidadeExcel = async (
    ocorrencias: OcorrenciaTrabalhista[],
    employeesById: Map<string, Employee>,
    titulo: string,
    nomeArquivo: string,
    nomeDoAutorizador?: (a: AutorizacaoTrabalhista) => string,
): Promise<void> => {
    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Ocorrências');

    const cab = ['Tipo', 'Empregado', 'Matrícula', 'Período', 'Detalhe', 'Autorizado por'];
    sheet.columns = cab.map((h, i) => ({ header: h, key: h, width: [22, 28, 14, 16, 60, 32][i] }));
    sheet.getRow(1).font = { bold: true };

    ocorrencias.forEach(o => {
        const emp = employeesById.get(o.employeeId);
        const t = descreverOcorrencia(o, nomeDoAutorizador);
        sheet.addRow({
            'Tipo': ROTULO_OCORRENCIA[o.tipo],
            'Empregado': emp?.name || o.employeeId,
            'Matrícula': emp?.matricula || '',
            'Período': t.periodo,
            'Detalhe': t.detalhe,
            'Autorizado por': t.autorizacao || 'Sem autorização registrada',
        });
    });

    const info = workbook.addWorksheet('Filtros');
    info.addRow([titulo]);
    info.addRow([`${ocorrencias.length} ocorrência(s) exportada(s).`]);

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nomeArquivo;
    a.click();
    window.URL.revokeObjectURL(url);
};
