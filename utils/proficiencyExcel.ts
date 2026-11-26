import { Employee } from '../types';
import { PROFICIENCY_INFO, PROFICIENCY_ORDER, getProficiencyLevel, getReviewInfo } from './proficiency';

/**
 * Exportação dos dados do Mapa de Proficiência: uma aba por grupo e uma aba
 * com a escala, para quem lê a planilha saber o que VS quer dizer.
 *
 * `exceljs` é importado dinamicamente (ver Performance no CLAUDE.md).
 */

export interface GrupoDoMapa {
    codigo: string;
    empregados: Employee[];
}

const formatarData = (iso?: string) => (iso ? iso.split('-').reverse().join('/') : '');

/** Nome de aba válido no Excel: até 31 caracteres, sem `[]:*?/\`. */
const nomeDeAba = (s: string) => s.replace(/[[\]:*?/\\]/g, '-').slice(0, 31) || 'Grupo';

export const exportProficiencyMapToExcel = async (
    grupos: GrupoDoMapa[],
    postos: string[],
    sectorName: string,
    dateStr: string,
): Promise<void> => {
    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();

    for (const grupo of grupos) {
        const sheet = workbook.addWorksheet(nomeDeAba(`Grupo ${grupo.codigo}`), {
            pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
        });

        sheet.addRow([`Mapa de Proficiência — ${sectorName} — Grupo ${grupo.codigo}`]).font = { bold: true, size: 13 };
        sheet.addRow([`Situação em ${formatarData(dateStr)} · PE-2REF-00190`]).font = { italic: true, color: { argb: 'FF64748B' } };
        sheet.addRow([]);

        const cabecalho = sheet.addRow(['Empregado', 'Chave', 'Instrutor', ...postos, 'Última revisão']);
        cabecalho.font = { bold: true };
        cabecalho.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        cabecalho.eachCell(c => {
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
            c.border = { bottom: { style: 'thin' } };
        });

        for (const emp of grupo.empregados) {
            const revisao = getReviewInfo(emp, dateStr);
            const linha = sheet.addRow([
                emp.shortName,
                emp.key || '',
                emp.instructor ? 'Sim' : '',
                ...postos.map(p => getProficiencyLevel(emp, p, dateStr) || ''),
                revisao.ultima ? formatarData(revisao.ultima) : 'Nunca revisado',
            ]);
            linha.eachCell((c, col) => {
                if (col > 3) c.alignment = { horizontal: 'center' };
            });
        }

        sheet.getColumn(1).width = 24;
        sheet.getColumn(2).width = 10;
        sheet.getColumn(3).width = 10;
        postos.forEach((_, i) => { sheet.getColumn(4 + i).width = 9; });
        sheet.getColumn(4 + postos.length).width = 16;
        sheet.getRow(4).height = 60;
    }

    const escala = workbook.addWorksheet('Escala de Proficiência');
    escala.columns = [
        { header: 'Nível', key: 'nivel', width: 8 },
        { header: 'Nome', key: 'nome', width: 20 },
        { header: 'Conceito para a Área', key: 'conceito', width: 70 },
        { header: 'Núcleo Comum de Excelência Operacional', key: 'pratica', width: 60 },
    ];
    escala.getRow(1).font = { bold: true };
    PROFICIENCY_ORDER.forEach(l => {
        const i = PROFICIENCY_INFO[l];
        escala.addRow({ nivel: i.sigla, nome: i.nome, conceito: i.conceito, pratica: i.pratica });
    });

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mapa_proficiencia_${sectorName.replace(/\s+/g, '_')}_${dateStr}.xlsx`;
    a.click();
    window.URL.revokeObjectURL(url);
};
