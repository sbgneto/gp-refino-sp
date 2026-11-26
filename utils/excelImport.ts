// Só os tipos vêm estaticamente (apagados na compilação, custo zero no bundle).
import type ExcelJS from 'exceljs';

/**
 * Carrega o exceljs sob demanda, uma única vez por sessão.
 *
 * Importado estaticamente, ele entrava no chunk de toda view que usa import ou
 * export de planilha — 937 kB (271 kB gzip) baixados só por abrir Configurações.
 * Mesmo padrão de utils/pushExcelExport.ts. O valor fica em `Excel` para não
 * sombrear o `ExcelJS` usado nas anotações de tipo deste arquivo.
 */
let excelJsPromise: Promise<typeof import('exceljs')> | null = null;
const loadExcelJS = () => (excelJsPromise ??= import('exceljs'));
import { Employee, EmployeeRecord, WorkStation, WorkStationWithConfig, ImportAnalysis, AbsenceType, ShiftGroupConfig, ReinforcementJustification, ChecklistTemplate, ChecklistAsset, SptPt } from '../types';
import { logger } from './logger';
import { toLocalISOString } from './dateUtils';

// --- IMPORTAÇÃO DE FUNCIONÁRIOS ---

/**
 * Download do template de funcionários
 */
export const downloadEmployeeTemplate = async () => {
    try {
        const Excel = await loadExcelJS();
        const workbook = new Excel.Workbook();
        const worksheet = workbook.addWorksheet('Funcionarios');

        // Configurar colunas
        worksheet.columns = [
            { header: 'Matrícula', key: 'matricula', width: 15 },
            { header: 'Nome de Guerra', key: 'shortName', width: 20 },
            { header: 'Chave (Key)', key: 'key', width: 15 },
        ];

        // Estilizar cabeçalho
        const headerRow = worksheet.getRow(1);
        headerRow.font = { bold: true };

        // Adicionar linha de exemplo
        worksheet.addRow({
            matricula: '123456',
            shortName: 'FULANO',
            key: 'u123456'
        });

        // Gerar buffer e download
        const buffer = await workbook.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/octet-stream' });
        const url = window.URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.style.display = 'none';
        anchor.href = url;
        anchor.download = 'modelo_funcionarios.xlsx';
        document.body.appendChild(anchor);
        anchor.click();

        // Timeout maior para garantir o download em todos os sistemas
        setTimeout(() => {
            document.body.removeChild(anchor);
            window.URL.revokeObjectURL(url);
        }, 1000);
    } catch (error: any) {
        logger.error('Erro ao gerar template de funcionários', { error: error.message || error });
        alert('Erro ao gerar modelo. Consulte o console para mais detalhes.');
    }
};

/**
 * Parse de funcionários do Excel
 */
export const parseEmployeesFromExcel = async (file: File): Promise<Employee[]> => {
    try {
        const arrayBuffer = await file.arrayBuffer();
        const Excel = await loadExcelJS();
        const workbook = new Excel.Workbook();
        await workbook.xlsx.load(arrayBuffer);

        const worksheet = workbook.getWorksheet(1);
        if (!worksheet) throw new Error('Planilha não encontrada no arquivo.');

        const employees: Employee[] = [];

        worksheet.eachRow((row, rowNumber) => {
            if (rowNumber === 1) return; // Pular cabeçalho

            const getString = (colIndex: number) => {
                const cell = row.getCell(colIndex);
                return cell.value ? String(cell.value).trim() : '';
            };

            const matricula = getString(1);
            if (!matricula) return; // Ignorar linhas sem matrícula

            const shortName = getString(2).toUpperCase();
            const employee: Employee = {
                id: crypto.randomUUID(), // Será substituído se já existir
                sectorId: '', // Será preenchido pelo contexto
                matricula,
                name: shortName, // nome completo removido: espelha o nome de guerra
                shortName,
                key: getString(3),
                status: 'ACTIVE',
                history: {
                    absences: [],
                    swaps: [],
                    reinforcements: [],
                    records: []
                }
            };
            employees.push(employee);
        });

        return employees;
    } catch (error: any) {
        logger.error('Erro ao processar arquivo de funcionários', { error: error.message || error });
        throw error;
    }
};

/**
 * Estiliza a linha de cabeçalho de uma worksheet de eventos
 */
const styleEventHeader = (ws: ExcelJS.Worksheet, color: string) => {
    const row = ws.getRow(1);
    row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
    row.alignment = { vertical: 'middle', horizontal: 'center' };
    row.height = 20;
    ws.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
};

/**
 * Download do template de eventos — uma aba por tipo de evento.
 * Chave: NOME_GUERRA (nome de guerra do funcionário).
 */
export const downloadEventTemplate = async () => {
    try {
        const Excel = await loadExcelJS();
        const workbook = new Excel.Workbook();

        // ── PHT ──────────────────────────────────────────────────────────────
        const wsPHT = workbook.addWorksheet('PHT');
        wsPHT.columns = [
            { header: 'NOME_GUERRA *', key: 'nome', width: 18 },
            { header: 'DATA_INICIO (DD/MM/AAAA) *', key: 'inicio', width: 28 },
            { header: 'GRUPO_OU_ADM *', key: 'grupo', width: 16 },
            { header: 'POSTO_ADM', key: 'posto', width: 20 },
            { header: 'OBSERVACAO', key: 'obs', width: 30 },
        ];
        styleEventHeader(wsPHT, 'FF1F7A3F');
        wsPHT.addRow({ nome: 'ABEL', inicio: '01/01/2000', grupo: 'G5', posto: '', obs: '' });
        wsPHT.addRow({ nome: 'AUGUSTO', inicio: '01/01/2000', grupo: 'ADM', posto: 'GPI', obs: '' });

        // ── PHTT ─────────────────────────────────────────────────────────────
        const wsPHTT = workbook.addWorksheet('PHTT');
        wsPHTT.columns = [
            { header: 'NOME_GUERRA *', key: 'nome', width: 18 },
            { header: 'DATA_INICIO (DD/MM/AAAA) *', key: 'inicio', width: 28 },
            { header: 'DATA_FIM (DD/MM/AAAA)', key: 'fim', width: 25 },
            { header: 'GRUPO_OU_ADM *', key: 'grupo', width: 16 },
            { header: 'POSTO_ADM', key: 'posto', width: 20 },
            { header: 'OBSERVACAO', key: 'obs', width: 30 },
        ];
        styleEventHeader(wsPHTT, 'FF155F30');
        wsPHTT.addRow({ nome: 'DÉBORA', inicio: '01/01/2025', fim: '31/12/2026', grupo: 'ADM', posto: 'COORDENADOR', obs: '' });
        wsPHTT.addRow({ nome: 'LEANDRO', inicio: '01/01/2025', fim: '31/12/2025', grupo: 'ADM', posto: 'GERENTE', obs: '' });

        // ── CONHECIMENTO ─────────────────────────────────────────────────────
        const wsConhec = workbook.addWorksheet('CONHECIMENTO');
        wsConhec.columns = [
            { header: 'NOME_GUERRA *', key: 'nome', width: 18 },
            { header: 'DATA_INICIO (DD/MM/AAAA) *', key: 'inicio', width: 28 },
            { header: 'DATA_FIM (DD/MM/AAAA)', key: 'fim', width: 25 },
            { header: 'POSTO *', key: 'posto', width: 22 },
            { header: 'OBSERVACAO', key: 'obs', width: 30 },
        ];
        styleEventHeader(wsConhec, 'FF0070C0');
        wsConhec.addRow({ nome: 'ABEL', inicio: '01/01/2000', fim: '', posto: 'PAINEL TÉRMICO 1', obs: '' });
        wsConhec.addRow({ nome: 'ABEL', inicio: '01/01/2000', fim: '', posto: 'CAFOR 1', obs: '' });

        // ── REFORCO ──────────────────────────────────────────────────────────
        const wsRef = workbook.addWorksheet('REFORCO');
        wsRef.columns = [
            { header: 'NOME_GUERRA *', key: 'nome', width: 18 },
            { header: 'DATA_INICIO (DD/MM/AAAA) *', key: 'inicio', width: 28 },
            { header: 'DATA_FIM (DD/MM/AAAA)', key: 'fim', width: 25 },
            { header: 'JUSTIFICATIVA', key: 'justif', width: 30 },
            { header: 'OBSERVACAO', key: 'obs', width: 30 },
        ];
        styleEventHeader(wsRef, 'FFFF6600');
        wsRef.addRow({ nome: 'ABEL', inicio: '01/03/2025', fim: '05/03/2025', justif: 'Cobertura de férias', obs: '' });

        // ── TREINAMENTO ──────────────────────────────────────────────────────
        const wsTrein = workbook.addWorksheet('TREINAMENTO');
        wsTrein.columns = [
            { header: 'NOME_GUERRA *', key: 'nome', width: 18 },
            { header: 'DATA_INICIO (DD/MM/AAAA) *', key: 'inicio', width: 28 },
            { header: 'DATA_FIM (DD/MM/AAAA)', key: 'fim', width: 25 },
            { header: 'POSTO *', key: 'posto', width: 22 },
            { header: 'OBSERVACAO', key: 'obs', width: 30 },
        ];
        styleEventHeader(wsTrein, 'FF7030A0');
        wsTrein.addRow({ nome: 'ABEL', inicio: '10/02/2025', fim: '14/02/2025', posto: 'PAINEL ELÉTRICO', obs: 'Treinamento inicial' });

        // ── AUSENCIA ─────────────────────────────────────────────────────────
        const wsAus = workbook.addWorksheet('AUSENCIA');
        wsAus.columns = [
            { header: 'NOME_GUERRA *', key: 'nome', width: 18 },
            { header: 'DATA_INICIO (DD/MM/AAAA) *', key: 'inicio', width: 28 },
            { header: 'DATA_FIM (DD/MM/AAAA)', key: 'fim', width: 25 },
            { header: 'MOTIVO *', key: 'motivo', width: 22 },
            { header: 'RODADA_FERIAS', key: 'rodada', width: 15 },
            { header: 'OBSERVACAO', key: 'obs', width: 30 },
        ];
        styleEventHeader(wsAus, 'FFC00000');
        wsAus.addRow({ nome: 'ALINE', inicio: '25/12/2024', fim: '08/01/2025', motivo: 'FÉRIAS', rodada: 0, obs: '' });
        wsAus.addRow({ nome: 'ABEL', inicio: '15/01/2025', fim: '29/01/2025', motivo: 'FÉRIAS', rodada: 0, obs: '' });

        // ── ATRIBUICAO ───────────────────────────────────────────────────────
        const wsAtrib = workbook.addWorksheet('ATRIBUICAO');
        wsAtrib.columns = [
            { header: 'NOME_GUERRA *', key: 'nome', width: 18 },
            { header: 'DATA_INICIO (DD/MM/AAAA) *', key: 'inicio', width: 28 },
            { header: 'DATA_FIM (DD/MM/AAAA)', key: 'fim', width: 25 },
            { header: 'ATRIBUICAO *', key: 'atrib', width: 22 },
            { header: 'OBSERVACAO', key: 'obs', width: 30 },
        ];
        styleEventHeader(wsAtrib, 'FF404040');
        wsAtrib.addRow({ nome: 'DANIELA', inicio: '01/01/2000', fim: '', atrib: 'BRIGADISTA', obs: '' });
        wsAtrib.addRow({ nome: 'GELSON', inicio: '01/01/2000', fim: '', atrib: 'BRIGADISTA', obs: '' });

        const buffer = await workbook.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/octet-stream' });
        const url = window.URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.style.display = 'none';
        anchor.href = url;
        anchor.download = 'modelo_eventos.xlsx';
        document.body.appendChild(anchor);
        anchor.click();

        setTimeout(() => {
            document.body.removeChild(anchor);
            window.URL.revokeObjectURL(url);
        }, 1000);
    } catch (error: any) {
        logger.error('Erro ao gerar template de eventos', { error: error.message || error });
        alert('Erro ao gerar modelo. Consulte o console para mais detalhes.');
    }
};

/**
 * Tipos válidos de evento que podem ser lidos por aba.
 */
const VALID_EVENT_TYPES = ['PHT', 'PHTT', 'CONHECIMENTO', 'REFORCO', 'TREINAMENTO', 'AUSENCIA', 'ATRIBUICAO'] as const;
type ValidEventType = typeof VALID_EVENT_TYPES[number];

/**
 * Converte o valor de uma célula de data para string ISO (YYYY-MM-DD).
 * Suporta Date nativo, string DD/MM/AAAA e string ISO.
 * Usa métodos UTC porque ExcelJS representa datas Excel como UTC midnight,
 * evitando o bug de -1 dia em fusos negativos (ex.: UTC-3, Brasil).
 */
const cellToDateString = (cellValue: ExcelJS.CellValue): string => {
    if (!cellValue) return '';
    if (cellValue instanceof Date) {
        // ExcelJS armazena datas Excel como UTC midnight → usar getUTC* para não sofrer offset de fuso
        const y = cellValue.getUTCFullYear();
        const m = String(cellValue.getUTCMonth() + 1).padStart(2, '0');
        const d = String(cellValue.getUTCDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }
    const s = String(cellValue).trim();
    if (!s) return '';
    // DD/MM/AAAA
    const parts = s.split('/');
    if (parts.length === 3 && parts[0].length <= 2) {
        return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    }
    // Tentar qualquer formato reconhecível
    try {
        const d = new Date(s);
        if (!isNaN(d.getTime())) return toLocalISOString(d).split('T')[0];
    } catch (_) { /* ignore */ }
    return s;
};

/**
 * Parse de eventos do Excel.
 * O workbook deve ter uma aba por tipo de evento, nomeada com o tipo
 * (PHT, PHTT, CONHECIMENTO, REFORCO, TREINAMENTO, AUSENCIA, ATRIBUICAO).
 * A chave dos registros é o NOME_GUERRA (coluna 1 de cada aba).
 */
export const parseEventsFromExcel = async (file: File): Promise<any[]> => {
    try {
        const arrayBuffer = await file.arrayBuffer();
        const Excel = await loadExcelJS();
        const workbook = new Excel.Workbook();
        await workbook.xlsx.load(arrayBuffer);

        const events: any[] = [];

        workbook.worksheets.forEach(ws => {
            const sheetName = (ws.name || '').toUpperCase().trim() as ValidEventType;
            if (!VALID_EVENT_TYPES.includes(sheetName as ValidEventType)) return;

            const type: ValidEventType = sheetName as ValidEventType;

            ws.eachRow((row, rowNumber) => {
                if (rowNumber === 1) return; // cabeçalho

                const getStr = (col: number) => {
                    const v = row.getCell(col).value;
                    return v !== null && v !== undefined ? String(v).trim() : '';
                };
                const getDate = (col: number) => cellToDateString(row.getCell(col).value);

                const nomeGuerra = getStr(1).toUpperCase();
                if (!nomeGuerra) return;

                let event: any = { nomeGuerra, type };

                switch (type) {
                    case 'PHT':
                        // Col: 1=NOME_GUERRA, 2=DATA_INICIO, 3=GRUPO_OU_ADM, 4=POSTO_ADM, 5=OBSERVACAO
                        event.startDate = getDate(2);
                        event.value = getStr(3).toUpperCase();
                        event.details = getStr(4);
                        event.comment = getStr(5);
                        break;

                    case 'PHTT':
                        // Col: 1=NOME_GUERRA, 2=DATA_INICIO, 3=DATA_FIM, 4=GRUPO_OU_ADM, 5=POSTO_ADM, 6=OBSERVACAO
                        event.startDate = getDate(2);
                        event.endDate = getDate(3);
                        event.value = getStr(4).toUpperCase();
                        event.details = getStr(5);
                        event.comment = getStr(6);
                        break;

                    case 'CONHECIMENTO':
                    case 'TREINAMENTO':
                        // Col: 1=NOME_GUERRA, 2=DATA_INICIO, 3=DATA_FIM, 4=POSTO, 5=OBSERVACAO
                        event.startDate = getDate(2);
                        event.endDate = getDate(3);
                        event.value = getStr(4);
                        event.comment = getStr(5);
                        break;

                    case 'REFORCO':
                        // Col: 1=NOME_GUERRA, 2=DATA_INICIO, 3=DATA_FIM, 4=JUSTIFICATIVA, 5=OBSERVACAO
                        event.startDate = getDate(2);
                        event.endDate = getDate(3);
                        event.value = getStr(4);
                        event.comment = getStr(5);
                        break;

                    case 'AUSENCIA':
                        // Col: 1=NOME_GUERRA, 2=DATA_INICIO, 3=DATA_FIM, 4=MOTIVO, 5=RODADA_FERIAS, 6=OBSERVACAO
                        event.startDate = getDate(2);
                        event.endDate = getDate(3);
                        event.value = getStr(4).toUpperCase() || 'FÉRIAS';
                        event.details = getStr(5);
                        event.comment = getStr(6);
                        break;

                    case 'ATRIBUICAO':
                        // Col: 1=NOME_GUERRA, 2=DATA_INICIO, 3=DATA_FIM, 4=ATRIBUICAO, 5=OBSERVACAO
                        event.startDate = getDate(2);
                        event.endDate = getDate(3);
                        event.value = getStr(4);
                        event.comment = getStr(5);
                        break;
                }

                if (event.startDate) {
                    events.push(event);
                }
            });
        });

        return events;
    } catch (error: any) {
        logger.error('Erro ao processar arquivo de eventos', { error: error.message || error });
        throw error;
    }
};

// --------------------------------------------------------------------------
// IMPORTAÇÃO DE ATIVOS DE CHECKLIST
// --------------------------------------------------------------------------

export interface AssetImportRow {
    rowNumber: number;
    assetId: string;
    tag: string;
    tipo: string;
    descricao: string;
    localizacao: string;
    observacao: string;
    checklistTipo: string;
    checklistId: string | null;
    postoName: string;
    workstationId: string | null;
    cota: number;
    acesso: boolean;
    ativo: boolean;
    status: 'NEW' | 'DUPLICATE' | 'ERROR';
    errorMsg?: string;
}

/**
 * Gera e faz download do modelo Excel para importação de ativos
 */
export const downloadAssetTemplate = async (
    templates: Pick<ChecklistTemplate, 'id' | 'tipo'>[],
    workstations: Pick<WorkStation, 'id' | 'name'>[]
) => {
    try {
        const Excel = await loadExcelJS();
        const workbook = new Excel.Workbook();
        const ws = workbook.addWorksheet('Ativos');

        ws.columns = [
            { header: 'ID', key: 'id', width: 38 },
            { header: 'TAG *', key: 'tag', width: 18 },
            { header: 'Checklist *', key: 'checklist', width: 22 },
            { header: 'Tipo (max 20)', key: 'tipo', width: 20 },
            { header: 'Descrição', key: 'descricao', width: 30 },
            { header: 'Localização', key: 'localizacao', width: 30 },
            { header: 'Observação (max 100)', key: 'observacao', width: 35 },
            { header: 'Posto', key: 'posto', width: 20 },
            { header: 'Cota (0-50)', key: 'cota', width: 14 },
            { header: 'Acesso (SIM/NAO)', key: 'acesso', width: 18 },
            { header: 'Ativo (SIM/NAO)', key: 'ativo', width: 16 },
        ];

        // Estilizar cabeçalho
        const header = ws.getRow(1);
        header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        header.eachCell(cell => {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
            cell.alignment = { horizontal: 'center' };
        });

        // Exemplo de linha
        ws.addRow({
            id: '',
            tag: 'PI-650001',
            checklist: templates[0]?.tipo || 'NR13',
            tipo: 'VÁLVULA',
            descricao: 'Válvula de controle de pressão',
            localizacao: 'Unidade U-01, Nivel 2',
            observacao: 'Inspecionar em janela de manutenção',
            posto: workstations[0]?.name || 'AREA U-01',
            cota: 5,
            acesso: 'SIM',
            ativo: 'SIM',
        });

        // Aba de referência: listas válidas
        const refWs = workbook.addWorksheet('Referência');
        refWs.getColumn(1).width = 25;
        refWs.getColumn(2).width = 25;
        refWs.getRow(1).values = ['Checklists disponíveis', 'Postos disponíveis'];
        refWs.getRow(1).font = { bold: true };
        const maxLen = Math.max(templates.length, workstations.length);
        for (let i = 0; i < maxLen; i++) {
            refWs.addRow([
                templates[i]?.tipo || '',
                workstations[i]?.name || ''
            ]);
        }

        const buffer = await workbook.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/octet-stream' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'modelo_importacao_ativos.xlsx';
        a.click();
        setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (error: any) {
        logger.error('Erro ao gerar template de ativos', { error: error.message || error });
        throw error;
    }
};

/**
 * Exporta os ativos cadastrados para Excel no mesmo layout aceito pela importação.
 */
export const exportAssetsToImportExcel = async (
    assets: Pick<ChecklistAsset, 'id' | 'checklistId' | 'workstationId' | 'tag' | 'tipo' | 'descricao' | 'localizacao' | 'observacao' | 'cota' | 'acesso' | 'ativo'>[],
    templates: Pick<ChecklistTemplate, 'id' | 'tipo'>[],
    workstations: Pick<WorkStation, 'id' | 'name'>[]
) => {
    try {
        const Excel = await loadExcelJS();
        const workbook = new Excel.Workbook();
        const ws = workbook.addWorksheet('Ativos');

        ws.columns = [
            { header: 'ID', key: 'id', width: 38 },
            { header: 'TAG *', key: 'tag', width: 18 },
            { header: 'Checklist *', key: 'checklist', width: 22 },
            { header: 'Tipo (max 20)', key: 'tipo', width: 20 },
            { header: 'Descrição', key: 'descricao', width: 30 },
            { header: 'Localização', key: 'localizacao', width: 30 },
            { header: 'Observação (max 100)', key: 'observacao', width: 35 },
            { header: 'Posto', key: 'posto', width: 20 },
            { header: 'Cota (0-50)', key: 'cota', width: 14 },
            { header: 'Acesso (SIM/NAO)', key: 'acesso', width: 18 },
            { header: 'Ativo (SIM/NAO)', key: 'ativo', width: 16 },
        ];

        // Estilizar cabeçalho
        const header = ws.getRow(1);
        header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        header.eachCell(cell => {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
            cell.alignment = { horizontal: 'center' };
        });

        const templateById = new Map(templates.map(t => [t.id, t.tipo]));
        const workstationById = new Map(workstations.map(w => [w.id, w.name]));

        assets.forEach(asset => {
            ws.addRow({
                id: asset.id,
                tag: (asset.tag || '').toUpperCase(),
                checklist: templateById.get(asset.checklistId) || '',
                tipo: (asset.tipo || '').slice(0, 20),
                descricao: asset.descricao || '',
                localizacao: asset.localizacao || '',
                observacao: (asset.observacao || '').slice(0, 100),
                posto: asset.workstationId ? (workstationById.get(asset.workstationId) || '') : '',
                cota: Math.min(50, Math.max(0, Number(asset.cota) || 0)),
                acesso: asset.acesso ? 'SIM' : 'NAO',
                ativo: asset.ativo ? 'SIM' : 'NAO',
            });
        });

        // Aba de referência: listas válidas
        const refWs = workbook.addWorksheet('Referência');
        refWs.getColumn(1).width = 25;
        refWs.getColumn(2).width = 25;
        refWs.getRow(1).values = ['Checklists disponíveis', 'Postos disponíveis'];
        refWs.getRow(1).font = { bold: true };
        const maxLen = Math.max(templates.length, workstations.length);
        for (let i = 0; i < maxLen; i++) {
            refWs.addRow([
                templates[i]?.tipo || '',
                workstations[i]?.name || ''
            ]);
        }

        const buffer = await workbook.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/octet-stream' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ativos_exportacao_importacao.xlsx';
        a.click();
        setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (error: any) {
        logger.error('Erro ao exportar ativos para Excel', { error: error.message || error });
        throw error;
    }
};

/**
 * Faz parse de um arquivo Excel de ativos retornando linhas com status de validação.
 * Duplicatas devem ser verificadas externamente (comparando com os ativos já cadastrados).
 */
export const parseAssetsFromExcel = async (
    file: File,
    templates: Pick<ChecklistTemplate, 'id' | 'tipo'>[],
    workstations: Pick<WorkStation, 'id' | 'name'>[]
): Promise<AssetImportRow[]> => {
    const arrayBuffer = await file.arrayBuffer();
    const Excel = await loadExcelJS();
    const workbook = new Excel.Workbook();
    await workbook.xlsx.load(arrayBuffer);

    const worksheet = workbook.getWorksheet(1);
    if (!worksheet) throw new Error('Planilha não encontrada no arquivo.');

    const rows: AssetImportRow[] = [];

    // Compatibilidade: aceita layout novo (com ID na coluna 1) e antigo (sem ID)
    const firstHeaderRaw = worksheet.getRow(1).getCell(1).value;
    const firstHeader = firstHeaderRaw !== null && firstHeaderRaw !== undefined
        ? String(firstHeaderRaw).trim().toUpperCase()
        : '';
    const hasIdColumn = firstHeader === 'ID' || firstHeader.startsWith('ID ');

    worksheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return;

        const get = (col: number) => {
            const v = row.getCell(col).value;
            return v !== null && v !== undefined ? String(v).trim() : '';
        };

        const offset = hasIdColumn ? 1 : 0;
        const assetId = hasIdColumn ? get(1) : '';
        const tag = get(1 + offset).toUpperCase();
        const checklistTipo = get(2 + offset);
        const tipo = get(3 + offset).slice(0, 20);
        const descricao = get(4 + offset);
        const localizacao = get(5 + offset);
        const observacao = get(6 + offset).slice(0, 100);
        const postoName = get(7 + offset);
        const cotaRaw = get(8 + offset);
        const acessoRaw = get(9 + offset).toUpperCase();
        const ativoRaw = get(10 + offset).toUpperCase();

        if (!tag && !checklistTipo) return; // linha vazia

        const errors: string[] = [];
        if (!tag) errors.push('TAG obrigatória');

        const template = templates.find(t =>
            t.tipo.toLowerCase().trim() === checklistTipo.toLowerCase().trim()
        );
        if (!checklistTipo) errors.push('Checklist obrigatório');
        else if (!template) errors.push(`Checklist "${checklistTipo}" não encontrado`);

        const workstation = postoName
            ? workstations.find(w => w.name.toLowerCase().trim() === postoName.toLowerCase().trim())
            : undefined;
        if (postoName && !workstation) errors.push(`Posto "${postoName}" não encontrado`);

        const cota = cotaRaw ? Math.min(50, Math.max(0, parseInt(cotaRaw) || 0)) : 0;
        const acesso = acessoRaw !== 'NAO' && acessoRaw !== 'NÃO' && acessoRaw !== 'N'; // default true
        const ativo = ativoRaw !== 'NAO' && ativoRaw !== 'NÃO' && ativoRaw !== 'N'; // default true

        rows.push({
            rowNumber,
            assetId,
            tag,
            tipo,
            descricao,
            localizacao,
            observacao,
            checklistTipo,
            checklistId: template?.id ?? null,
            postoName,
            workstationId: workstation?.id ?? null,
            cota,
            acesso,
            ativo,
            status: errors.length > 0 ? 'ERROR' : 'NEW',
            errorMsg: errors.join('; '),
        });
    });

    return rows;
}

// ---------------------------------------------------------------------------
// IMPORTAÇÃO DE CONHECIMENTOS (MATRIZ)
// ---------------------------------------------------------------------------

export interface KnowledgeMatrixEntry {
    matricula: string;
    stationName: string;
    startDate: string; // YYYY-MM-DD
}

export interface KnowledgeMatrixParseResult {
    entries: KnowledgeMatrixEntry[];
    errors: string[];
}

/**
 * Gera a planilha-matriz para importação de conhecimentos em massa.
 * Linhas = empregados ativos; colunas = postos que exigem treinamento.
 * Células pré-preenchidas (verde) = CONHECIMENTO já vinculado ao empregado.
 * Células vazias = empregado sem habilitação naquele posto.
 */
export const downloadKnowledgeMatrixTemplate = async (
    employees: Employee[],
    workStations: WorkStationWithConfig[]
) => {
    try {
        const today = new Date().toISOString().split('T')[0];

        const Excel = await loadExcelJS();
        const workbook = new Excel.Workbook();
        const ws = workbook.addWorksheet('Conhecimentos');

        // ── Colunas ──────────────────────────────────────────────────────────
        const staticCols: Partial<ExcelJS.Column>[] = [
            { header: 'Matrícula', key: 'matricula', width: 14 },
            { header: 'Nome de Guerra', key: 'shortName', width: 22 },
        ];
        const stationCols: Partial<ExcelJS.Column>[] = workStations.map(s => ({
            header: s.name,
            key: `s__${s.id}`,
            width: Math.max(s.name.length + 4, 18),
        }));
        ws.columns = [...staticCols, ...stationCols];

        // ── Cabeçalho ────────────────────────────────────────────────────────
        const headerRow = ws.getRow(1);
        headerRow.eachCell(cell => {
            cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
        });
        headerRow.height = 22;

        // Linha de instrução (row 2) antes dos dados
        const instrRow = ws.addRow(['↓ Matrícula (não editar)', '↓ Nome (não editar)', ...workStations.map(() => 'DD/MM/AAAA')]);
        instrRow.eachCell((cell, colIdx) => {
            cell.font = { italic: true, color: { argb: 'FF94A3B8' }, size: 9 };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
            cell.alignment = { horizontal: colIdx <= 2 ? 'left' : 'center' };
        });
        instrRow.height = 14;

        // Congelar 2 colunas fixas + 2 linhas de cabeçalho
        ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 2 }];

        // ── Linhas de empregados ──────────────────────────────────────────────
        employees.forEach(emp => {
            const rowValues: (string)[] = [emp.matricula || '', emp.shortName || ''];

            workStations.forEach(station => {
                // Busca o CONHECIMENTO ativo (sem data fim ou data fim futura)
                const active = emp.history.records.find(r =>
                    r.type === 'CONHECIMENTO' &&
                    (r.value === station.name || r.value === station.id) &&
                    r.startDate <= today &&
                    (!r.endDate || r.endDate >= today)
                );
                if (active) {
                    const [y, m, d] = active.startDate.split('-');
                    rowValues.push(`${d}/${m}/${y}`);
                } else {
                    rowValues.push('');
                }
            });

            const addedRow = ws.addRow(rowValues);

            // Estilizar colunas fixas (cinza claro, não editável visualmente)
            const mCell = addedRow.getCell(1);
            mCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
            mCell.font = { color: { argb: 'FF64748B' } };
            mCell.alignment = { horizontal: 'center' };

            const nCell = addedRow.getCell(2);
            nCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
            nCell.font = { bold: true, color: { argb: 'FF1E293B' } };

            // Estilizar células de estação
            workStations.forEach((_station, idx) => {
                const cell = addedRow.getCell(idx + 3);
                cell.alignment = { horizontal: 'center' };
                if (cell.value) {
                    // Pré-preenchido = verde claro
                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } };
                    cell.font = { color: { argb: 'FF065F46' } };
                } else {
                    // Vazio = branco
                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
                }
            });
        });

        // ── Download ─────────────────────────────────────────────────────────
        const buffer = await workbook.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/octet-stream' });
        const url = window.URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.style.display = 'none';
        anchor.href = url;
        anchor.download = 'matriz_conhecimentos.xlsx';
        document.body.appendChild(anchor);
        anchor.click();
        setTimeout(() => {
            document.body.removeChild(anchor);
            window.URL.revokeObjectURL(url);
        }, 1000);
    } catch (error: any) {
        logger.error('Erro ao gerar planilha de conhecimentos', { error: error.message || error });
        throw error;
    }
};

/**
 * Lê a planilha-matriz de conhecimentos e extrai as entradas preenchidas.
 * Retorna entries (matrícula × posto × startDate) e lista de erros por linha.
 */
export const parseKnowledgeMatrixFromExcel = async (
    file: File
): Promise<KnowledgeMatrixParseResult> => {
    const entries: KnowledgeMatrixEntry[] = [];
    const errors: string[] = [];

    try {
        const arrayBuffer = await file.arrayBuffer();
        const Excel = await loadExcelJS();
        const workbook = new Excel.Workbook();
        await workbook.xlsx.load(arrayBuffer);

        const ws = workbook.getWorksheet('Conhecimentos') || workbook.getWorksheet(1);
        if (!ws) throw new Error('Planilha "Conhecimentos" não encontrada no arquivo.');

        // Ler header (row 1) para extrair nomes de posto a partir da coluna 3
        const headerRow = ws.getRow(1);
        const stationNames: string[] = [];
        headerRow.eachCell((cell, colNumber) => {
            if (colNumber >= 3) {
                stationNames.push(String(cell.value || '').trim());
            }
        });

        if (stationNames.length === 0) {
            throw new Error('Nenhum posto encontrado no cabeçalho da planilha. Use o modelo gerado pelo sistema.');
        }

        ws.eachRow((row, rowNumber) => {
            if (rowNumber <= 2) return; // pular cabeçalho e linha de instruções

            const matricula = String(row.getCell(1).value ?? '').trim();
            if (!matricula) return; // linha vazia

            stationNames.forEach((stationName, idx) => {
                if (!stationName) return;
                const cell = row.getCell(idx + 3);
                if (!cell.value) return; // célula vazia = ignorar

                const cellStr = String(cell.value).trim();
                if (!cellStr) return;

                const startDate = cellToDateString(cell.value as ExcelJS.CellValue);

                if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
                    errors.push(`Linha ${rowNumber} (Matrícula: ${matricula}) — "${stationName}": data inválida "${cellStr}". Use DD/MM/AAAA.`);
                    return;
                }

                entries.push({ matricula, stationName, startDate });
            });
        });

        return { entries, errors };
    } catch (error: any) {
        logger.error('Erro ao processar planilha de conhecimentos', { error: error.message || error });
        throw error;
    }
};

// --- IMPORTAÇÃO DE FÉRIAS DO SAP ---

export interface SapVacationRow {
    matricula: string;
    employeeName: string;
    periodoInicio: string;
    periodoFim: string;
    startDate: string;
    endDate: string;
    numDias: number;
    round: number;
}

const parseSapDate = (cellValue: ExcelJS.CellValue): string => {
    if (!cellValue) return '';
    if (cellValue instanceof Date) {
        const y = cellValue.getUTCFullYear();
        const m = String(cellValue.getUTCMonth() + 1).padStart(2, '0');
        const d = String(cellValue.getUTCDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }
    // Serial do Excel (célula formatada como data que chegou como número).
    if (typeof cellValue === 'number') {
        if (cellValue <= 0) return '';
        return new Date(Date.UTC(1899, 11, 30) + Math.floor(cellValue) * 86400000).toISOString().slice(0, 10);
    }
    const s = String(cellValue).trim();
    if (!s) return '';
    const dotParts = s.split('.');
    if (dotParts.length === 3 && dotParts[0].length <= 2) {
        return `${dotParts[2]}-${dotParts[1].padStart(2, '0')}-${dotParts[0].padStart(2, '0')}`;
    }
    const slashParts = s.split('/');
    if (slashParts.length === 3 && slashParts[0].length <= 2) {
        return `${slashParts[2]}-${slashParts[1].padStart(2, '0')}-${slashParts[0].padStart(2, '0')}`;
    }
    return s;
};

/** Colunas (1-based) da planilha de férias. `periodo*`, `numDias` e `round` = 0: ausentes. */
export interface LayoutFeriasSap {
    matricula: number;
    nome: number;
    periodoInicio: number;
    periodoFim: number;
    inicio: number;
    fim: number;
    numDias: number;
    round: number;
}

/** Exportação completa do SAP: matrícula, nome, —, período aquisitivo, gozo, dias, rodada. */
const LAYOUT_FERIAS_SAP_COMPLETO: LayoutFeriasSap = {
    matricula: 1, nome: 2, periodoInicio: 4, periodoFim: 5, inicio: 6, fim: 7, numDias: 8, round: 9,
};

const normalizarCabecalho = (s: string) =>
    s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Escolhe o layout pelo cabeçalho. A planilha resumida (o modelo de
 * `downloadSapVacationTemplate`) traz "Data Início Férias" / "Data Fim Férias"
 * em qualquer posição; sem esses nomes, vale a posição fixa da exportação
 * completa do SAP — que é como ela sempre foi lida. Cabeçalho de período
 * aquisitivo ("Início Período...") não conta como início das férias.
 */
export const detectarLayoutFerias = (cabecalho: string[]): LayoutFeriasSap => {
    const norm = cabecalho.map(c => normalizarCabecalho(c || ''));
    const achar = (pred: (h: string) => boolean) => norm.findIndex(pred) + 1;
    const ehFerias = (h: string) => h.includes('ferias') && !h.includes('periodo') && !h.includes('aquisit');
    const inicio = achar(h => ehFerias(h) && h.includes('inicio'));
    const fim = achar(h => ehFerias(h) && h.includes('fim'));
    if (!inicio || !fim) return LAYOUT_FERIAS_SAP_COMPLETO;

    // "Empregado" costuma vir mesclado sobre matrícula + nome: a primeira é a matrícula.
    const matricula = achar(h => h.includes('matric')) || achar(h => h.includes('empregado')) || 1;
    const nomeExplicito = achar(h => h.includes('nome'));
    const nome = nomeExplicito || (matricula + 1 !== inicio && matricula + 1 !== fim ? matricula + 1 : 0);
    return {
        matricula, nome, periodoInicio: 0, periodoFim: 0, inicio, fim,
        numDias: achar(h => h.includes('dias')),
        round: achar(h => h.includes('rodada')),
    };
};

const diasEntre = (inicio: string, fim: string): number => {
    const a = Date.parse(`${inicio}T00:00:00Z`);
    const b = Date.parse(`${fim}T00:00:00Z`);
    return isNaN(a) || isNaN(b) ? 0 : Math.round((b - a) / 86400000) + 1;
};

/**
 * Lê a planilha de férias em dois layouts: a exportação completa do SAP e a
 * resumida (Matrícula | Nome | Data Início Férias | Data Fim Férias). Ver
 * `detectarLayoutFerias`.
 */
export const parseSapVacationsFromExcel = async (file: File | Blob): Promise<SapVacationRow[]> => {
    const arrayBuffer = await file.arrayBuffer();
    const Excel = await loadExcelJS();
    const workbook = new Excel.Workbook();
    await workbook.xlsx.load(arrayBuffer);

    const sheet = workbook.worksheets[0];
    if (!sheet) throw new Error('Nenhuma aba encontrada no arquivo.');

    const linhaCabecalho = sheet.getRow(1);
    const cabecalho: string[] = [];
    for (let c = 1; c <= Math.max(sheet.columnCount, linhaCabecalho.cellCount); c++) {
        const v = linhaCabecalho.getCell(c).value;
        cabecalho.push(v !== null && v !== undefined ? String(v).trim() : '');
    }
    const layout = detectarLayoutFerias(cabecalho);

    const rows: SapVacationRow[] = [];

    sheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return;

        const getStr = (col: number) => {
            if (!col) return '';
            const v = row.getCell(col).value;
            return v !== null && v !== undefined ? String(v).trim() : '';
        };
        const getDate = (col: number) => (col ? parseSapDate(row.getCell(col).value) : '');
        const getNum = (col: number) => {
            if (!col) return 0;
            const v = row.getCell(col).value;
            if (v === null || v === undefined) return 0;
            const n = parseInt(String(v), 10);
            return isNaN(n) ? 0 : n;
        };

        const matricula = getStr(layout.matricula);
        if (!matricula) return;

        const startDate = getDate(layout.inicio);
        const endDate = getDate(layout.fim);
        if (!startDate || !endDate) return;

        rows.push({
            matricula,
            employeeName: getStr(layout.nome),
            periodoInicio: getDate(layout.periodoInicio),
            periodoFim: getDate(layout.periodoFim),
            startDate,
            endDate,
            numDias: getNum(layout.numDias) || diasEntre(startDate, endDate),
            round: getNum(layout.round),
        });
    });

    return rows;
};

/** Modelo da planilha resumida de férias, aceita por `parseSapVacationsFromExcel`. */
export const downloadSapVacationTemplate = async () => {
    try {
        const Excel = await loadExcelJS();
        const workbook = new Excel.Workbook();
        const worksheet = workbook.addWorksheet('Ferias');

        worksheet.columns = [
            { header: 'Matrícula', key: 'matricula', width: 14 },
            { header: 'Nome', key: 'nome', width: 40 },
            { header: 'Data Início Férias', key: 'inicio', width: 20 },
            { header: 'Data Fim Férias', key: 'fim', width: 20 },
        ];
        worksheet.getRow(1).font = { bold: true };
        // Matrícula como texto: o Excel come zeros à esquerda de número.
        worksheet.getColumn(1).numFmt = '@';

        worksheet.addRow({ matricula: '123456', nome: 'Fulano de Tal', inicio: '19.01.2027', fim: '02.02.2027' });
        worksheet.addRow({ matricula: '123456', nome: 'Fulano de Tal', inicio: '22.07.2027', fim: '26.07.2027' });

        const buffer = await workbook.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/octet-stream' });
        const url = window.URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.style.display = 'none';
        anchor.href = url;
        anchor.download = 'modelo_ferias.xlsx';
        document.body.appendChild(anchor);
        anchor.click();

        setTimeout(() => {
            document.body.removeChild(anchor);
            window.URL.revokeObjectURL(url);
        }, 1000);
    } catch (error: any) {
        logger.error('Erro ao gerar modelo de férias', { error: error.message || error });
        alert('Erro ao gerar modelo. Consulte o console para mais detalhes.');
    }
};

// ─── SPT PT (Permissões de Trabalho) ──────────────────────────────────────────

// Extrai o campo interno quando o cabeçalho vem no formato "SPT_PT[FIELDNAME]"
// e normaliza para lowercase sem caracteres especiais.
const normHeader = (s: string): string => {
    const bracketMatch = s.match(/\[([^\]]+)\]$/);
    const inner = bracketMatch ? bracketMatch[1] : s;
    return inner.toLowerCase().replace(/[^a-z0-9]/g, '');
};

const SPT_PT_COLUMN_MAP: Record<string, keyof SptPt> = {
    numeropt:               'numeroPT',
    ordemmanutencao:        'ordemManutencao',
    pmic:                   'pmic',
    taglocalinsatalacao:    'tagLocalInstalacao',
    taglocalinstalacao:     'tagLocalInstalacao',
    tipo:                   'tipo',
    descricaoabreviada:     'descricaoAbreviada',
    chaveemitentenome:      'chaveEmitenteNome',
    dataemissao:            'dataEmissao',
    dataelaboracao:         'dataElaboracao',
    datainicioprogamado:    'dataInicioProgramado',
    datainicioprogramado:   'dataInicioProgramado',
    dataencerramento:       'dataEncerramento',
    datacancelamentopt:     'dataCancelamento',
    dataliberacaopda:       'dataLiberacaoPDA',
    dataencerradopda:       'dataEncerradoPDA',
    sumflagemitido:         'flagEmitido',
    sumflagencerrado:       'flagEncerrado',
    sumflagencerradopda:    'flagEncerradoPDA',
    sumflaginiciado:        'flagIniciado',
    sumflaginiciadopda:     'flagIniciadoPDA',
    flagemitido:            'flagEmitido',
    flagencerrado:          'flagEncerrado',
    flagencerradopda:       'flagEncerradoPDA',
    flaginiciado:           'flagIniciado',
    flaginiciadopda:        'flagIniciadoPDA',
    // Formato do Power BI de nov/2026 (SPT_PT[...], PT[...], [SumQTDE_EXECUTANTES]).
    siglagerencia:          'siglaGerencia',
    numeromatrizisolamento: 'numeroMatrizIsolamento',
    numeroanaliserisco:     'numeroAnaliseRisco',
    descricaoservico:       'descricaoServico',
    usuarioliberacao:       'usuarioLiberacao',
    usuarioencerramento:    'usuarioEncerramento',
    requisitante:           'requisitante',
    sumqtdeexecutantes:     'qtdeExecutantes',
    qtdeexecutantes:        'qtdeExecutantes',
};

// Converte serial numérico do Excel (dias desde 30/12/1899) em Date UTC.
const excelSerialToDate = (serial: number): Date => {
    // Época do Excel: 30 de dezembro de 1899 (compensa o bug do ano bissexto de 1900)
    return new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
};

// Converte valor de célula Excel para ISO 8601 com data e hora (YYYY-MM-DDTHH:MM:SSZ).
// Preserva o horário quando presente; preenche meia-noite UTC quando é só data.
const cellToDateTimeString = (cellValue: ExcelJS.CellValue): string => {
    if (cellValue === null || cellValue === undefined || cellValue === '') return '';

    // Número serial do Excel (ex: 46195.732037037036 = 22/06/2026 17:34)
    if (typeof cellValue === 'number') {
        if (cellValue <= 0) return '';
        return excelSerialToDate(cellValue).toISOString();
    }

    if (cellValue instanceof Date) {
        return cellValue.toISOString();
    }

    const s = String(cellValue).trim();
    if (!s) return '';

    // DD/MM/AAAA HH:MM ou DD/MM/AAAA HH:MM:SS
    // Regex sem quantificadores {n,m} (evita alerta de ReDoS do safe-regex; comportamento idêntico)
    const dtMatch = s.match(/^(\d\d?)\/(\d\d?)\/(\d\d\d\d)[T\s](\d\d?):(\d\d)(?::(\d\d))?/);
    if (dtMatch) {
        const [, d, m, y, h, min, sec = '00'] = dtMatch;
        return `${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}T${h.padStart(2,'0')}:${min}:${sec}Z`;
    }
    // DD/MM/AAAA (só data)
    const parts = s.split('/');
    if (parts.length === 3 && parts[0].length <= 2) {
        const [d, m, y] = parts;
        return `${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}T00:00:00Z`;
    }
    // Fallback: tentar parse genérico
    try {
        const dt = new Date(s);
        if (!isNaN(dt.getTime())) return dt.toISOString();
    } catch { /* ignore */ }
    return s;
};

const DATE_FIELDS_SPT: Set<keyof SptPt> = new Set([
    'dataEmissao', 'dataElaboracao', 'dataInicioProgramado',
    'dataEncerramento', 'dataCancelamento', 'dataLiberacaoPDA', 'dataEncerradoPDA',
]);

const INT_FIELDS_SPT: Set<keyof SptPt> = new Set([
    'flagEmitido', 'flagEncerrado', 'flagEncerradoPDA', 'flagIniciado', 'flagIniciadoPDA',
    'qtdeExecutantes',
]);

/** Chaves de usuário do SPT ("ab4v " → "AB4V"): o "Minhas PTs" compara com a chave SAP. */
const CHAVE_FIELDS_SPT: Set<keyof SptPt> = new Set(['usuarioLiberacao', 'usuarioEncerramento']);

// Lê o texto de uma célula usando todas as estratégias disponíveis no ExcelJS.
function readCellText(cell: ExcelJS.Cell): string {
    // 1. cell.text (ExcelJS v4+) — cobre strings, rich text, fórmulas e números formatados
    try {
        const t = (cell as any).text;
        if (typeof t === 'string' && t.trim()) return t.trim();
    } catch { /* ignore */ }

    const v = cell.value;
    if (v === null || v === undefined) return '';

    // 2. Rich text: { richText: [{ text: '...' }] }
    if (typeof v === 'object' && 'richText' in (v as any)) {
        return ((v as any).richText as any[]).map((r: any) => r.text ?? '').join('').trim();
    }
    // 3. Fórmula com resultado: { formula: '...', result: '...' }
    if (typeof v === 'object' && 'result' in (v as any)) {
        const res = (v as any).result;
        return res !== null && res !== undefined ? String(res).trim() : '';
    }
    // 4. Qualquer outro tipo: converte direto
    return String(v).trim();
}

export const parseSptPtFromExcel = async (file: File): Promise<Partial<SptPt>[]> => {
    const arrayBuffer = await file.arrayBuffer();
    const Excel = await loadExcelJS();
    const workbook = new Excel.Workbook();
    await workbook.xlsx.load(arrayBuffer);

    if (workbook.worksheets.length === 0) throw new Error('Nenhuma aba encontrada no arquivo.');

    // Percorre TODAS as abas e as primeiras 5 linhas de cada uma para encontrar
    // a linha de cabeçalho com campos de PT. Exportações do Power BI podem ter
    // abas extras ou uma linha de título antes dos cabeçalhos reais.
    let colMap: Record<number, keyof SptPt> = {};
    let headerRowNumber = 1;
    let targetSheet: ExcelJS.Worksheet | null = null;

    outer: for (const ws of workbook.worksheets) {
        for (let r = 1; r <= Math.min(5, ws.rowCount || 0); r++) {
            const candidate: Record<number, keyof SptPt> = {};
            ws.getRow(r).eachCell((cell, colNumber) => {
                const raw = readCellText(cell);
                const field = SPT_PT_COLUMN_MAP[normHeader(raw)];
                if (field) candidate[colNumber] = field;
            });
            if (Object.keys(candidate).length >= 2) {
                colMap = candidate;
                headerRowNumber = r;
                targetSheet = ws;
                break outer;
            }
        }
    }

    // Se não encontrou headers, monta mensagem de diagnóstico para facilitar o debug.
    if (!targetSheet) {
        const firstWs = workbook.worksheets[0];
        const sample: string[] = [];
        if (firstWs) {
            firstWs.getRow(1).eachCell((cell) => {
                const t = readCellText(cell);
                if (t) sample.push(t.substring(0, 40));
            });
        }
        const info = sample.length > 0
            ? `Cabeçalhos encontrados na 1ª aba: ${sample.slice(0, 6).join(' | ')}`
            : 'Nenhum valor encontrado na linha 1 da 1ª aba.';
        throw new Error(`Colunas de PT não reconhecidas. ${info}`);
    }

    const rows: Partial<SptPt>[] = [];

    targetSheet.eachRow((row, rowNumber) => {
        if (rowNumber <= headerRowNumber) return;

        const record: Partial<SptPt> = {};
        let hasNumeroPT = false;

        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
            const field = colMap[colNumber];
            if (!field) return;

            const raw = cell.value;
            if (raw === null || raw === undefined) return;

            if (field === 'numeroPT') hasNumeroPT = true;

            // PMIC virou caixa de seleção (booleano): marcada é "Sim", desmarcada fica vazia.
            if (field === 'pmic' && typeof raw === 'boolean') {
                if (raw) record.pmic = 'Sim';
                return;
            }

            if (DATE_FIELDS_SPT.has(field)) {
                const d = cellToDateTimeString(raw as ExcelJS.CellValue);
                if (d) (record as any)[field] = d;
            } else if (INT_FIELDS_SPT.has(field)) {
                const n = parseInt(String(raw), 10);
                if (!isNaN(n)) (record as any)[field] = n;
            } else {
                let s = readCellText(cell);
                if (!s) s = String(raw).trim();
                if (field === 'ordemManutencao' && s) s = s.replace(/^0+/, '') || s;
                if (CHAVE_FIELDS_SPT.has(field)) s = s.replace(/\s+/g, '').toUpperCase();
                if (s) (record as any)[field] = s;
            }
        });

        if (hasNumeroPT && record.numeroPT) rows.push(record);
    });

    return rows;
};
