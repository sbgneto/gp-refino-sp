import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { detectarLayoutFerias, parseSapVacationsFromExcel } from './excelImport';

const planilha = async (linhas: unknown[][], mesclarA1B1 = false) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Plan1');
    linhas.forEach(l => ws.addRow(l));
    if (mesclarA1B1) ws.mergeCells('A1:B1');
    const buf = await wb.xlsx.writeBuffer();
    return new Blob([buf as ArrayBuffer]);
};

describe('detectarLayoutFerias', () => {
    it('sem cabeçalho de férias, vale a posição fixa da exportação completa do SAP', () => {
        const l = detectarLayoutFerias(['Matrícula', 'Nome', '', 'Início', 'Fim', 'De', 'Até', 'Dias', 'Rodada']);
        expect(l).toMatchObject({ matricula: 1, nome: 2, inicio: 6, fim: 7, numDias: 8, round: 9 });
    });

    it('acha as colunas da planilha resumida pelo nome', () => {
        const l = detectarLayoutFerias(['Empregado', 'Empregado', 'Data Início Férias', 'Data Fim Férias']);
        expect(l).toMatchObject({ matricula: 1, nome: 2, inicio: 3, fim: 4, round: 0 });
    });

    it('período aquisitivo não é confundido com o gozo', () => {
        const l = detectarLayoutFerias(['Matrícula', 'Nome', 'Início Período Aquisitivo Férias', 'Data Início Férias', 'Data Fim Férias']);
        expect(l).toMatchObject({ inicio: 4, fim: 5 });
    });
});

describe('parseSapVacationsFromExcel — planilha resumida', () => {
    it('lê matrícula, nome e datas dd.mm.aaaa com "Empregado" mesclado', async () => {
        const arq = await planilha([
            ['Empregado', null, 'Data Início Férias', 'Data Fim Férias'],
            ['334903', 'Monica Grasiele Sarmento dos Santos', '19.01.2026', '02.02.2026'],
            ['1381256', 'Clairton Dias Lara', '22.06.2026', '06.07.2026'],
            [null, null, null, null],
        ], true);
        const rows = await parseSapVacationsFromExcel(arq);
        expect(rows).toEqual([
            expect.objectContaining({ matricula: '334903', employeeName: 'Monica Grasiele Sarmento dos Santos', startDate: '2026-01-19', endDate: '2026-02-02', numDias: 15, round: 0 }),
            expect.objectContaining({ matricula: '1381256', startDate: '2026-06-22', endDate: '2026-07-06', numDias: 15 }),
        ]);
    });

    it('aceita célula de data e matrícula numérica', async () => {
        const arq = await planilha([
            ['Matrícula', 'Nome', 'Data Início Férias', 'Data Fim Férias'],
            [2403668, 'Caroline', new Date(Date.UTC(2026, 2, 2)), new Date(Date.UTC(2026, 2, 6))],
        ]);
        const [r] = await parseSapVacationsFromExcel(arq);
        expect(r).toMatchObject({ matricula: '2403668', startDate: '2026-03-02', endDate: '2026-03-06', numDias: 5 });
    });
});

describe('parseSapVacationsFromExcel — exportação completa', () => {
    it('segue lendo pela posição', async () => {
        const arq = await planilha([
            ['Nº pessoal', 'Nome', 'x', 'Per. de', 'Per. até', 'De', 'Até', 'Dias', 'Rodada'],
            ['334903', 'Monica', '', '01.01.2025', '31.12.2025', '19.01.2026', '02.02.2026', 15, 2],
        ]);
        const [r] = await parseSapVacationsFromExcel(arq);
        expect(r).toMatchObject({ periodoInicio: '2025-01-01', startDate: '2026-01-19', endDate: '2026-02-02', numDias: 15, round: 2 });
    });
});
