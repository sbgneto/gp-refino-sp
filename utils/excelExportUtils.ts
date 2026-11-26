import { Employee, ShiftCycle, ShiftConfig } from '../types';
import { getShiftCycleAt } from './shiftConfigUtils';
import { getShiftIdForGroupOnDate, getOriginalGroupOnDate } from './scheduleUtils';
import { toLocalISOString, formatDate } from './dateUtils';
import { parseRecordDetails } from './jsonUtils';

interface PAFRecord {
    type: 'AUSENCIA' | 'REFORCO';
    employee: Employee;
    date: string;
    shiftDisplayName: string;
    startTime: string;
    endTime: string;
    isNightShift: boolean;
    comment?: string;
}

/**
 * Utilitário para exportar registros de permuta no formato PAF (Planilha de Ajuste de Frequência).
 */
export const exportPermutasToPAF = async (
    records: any[],
    employees: Employee[],
    shiftCycles: ShiftCycle[],
    fileName: string = 'PAF_PERMUTAS.xlsx'
) => {
    // Import dinâmico: exceljs pesa 937 kB (271 kB gzip) e só é necessário na
    // exportação. Estático, ele era baixado ao abrir a view. Mesmo padrão de
    // utils/pushExcelExport.ts.
    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('PAF');

    // Configuração de Colunas
    worksheet.columns = [
        { header: 'Tipo de ajuste', key: 'tipoAjuste', width: 15 },
        { header: 'Matrícula', key: 'matricula', width: 15 },
        { header: 'Nome', key: 'nome', width: 35 },
        { header: 'Nome da Ocorrência no SAP', key: 'nomeOcorrencia', width: 40 },
        { header: 'Motivo da Ocorrência no SAP', key: 'motivoOcorrencia', width: 30 },
        { header: 'Data Início', key: 'dataInicio', width: 15 },
        { header: 'Data Fim', key: 'dataFim', width: 15 },
        { header: 'Hora Início', key: 'horaInicio', width: 12 },
        { header: 'Hora Fim', key: 'horaFim', width: 12 },
        { header: 'Dia Anterior', key: 'diaAnterior', width: 12 },
        { header: 'Centro Custo', key: 'centroCusto', width: 15 },
        { header: 'Observação', key: 'observacao', width: 40 },
    ];

    // Estilização do cabeçalho
    const headerRow = worksheet.getRow(1);
    headerRow.font = { name: 'Calibri', size: 12, bold: true };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
    headerRow.eachCell((cell) => {
        cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFE0E0E0' }
        };
        cell.border = {
            top: { style: 'thin' },
            left: { style: 'thin' },
            bottom: { style: 'thin' },
            right: { style: 'thin' }
        };
    });

    // Processamento dos dados
    records.forEach((rec) => {
        const employee = employees.find(e => e.id === rec.employee_id);
        if (!employee) return;

        const details: any = parseRecordDetails(rec.details) || {};

        const dateObj = new Date(rec.start_date + 'T00:00:00');

        // Determinar o turno
        let shiftId = details?.shiftId;
        let group = details?.group;

        if (!group || group === '-') {
            // Se não tem grupo nos detalhes, busca o grupo original do colaborador na data
            group = getOriginalGroupOnDate(employee, dateObj);
        }

        if (!shiftId || shiftId === '-') {
            shiftId = getShiftIdForGroupOnDate(dateObj, group, shiftCycles);
        }

        const cycle = getShiftCycleAt(shiftCycles, rec.start_date);
        const shiftConfig = cycle?.shiftsConfig.find(s => s.id === shiftId || s.name === shiftId);

        let startTime = '00:00';
        let endTime = '00:00';
        let isNightShift = false;
        let endDateStr = rec.start_date;

        if (shiftConfig) {
            startTime = shiftConfig.startTime;
            const [h, m] = startTime.split(':').map(Number);
            const startDateTime = new Date(dateObj);
            startDateTime.setHours(h, m, 0, 0);

            const endDateTime = new Date(startDateTime.getTime() + (shiftConfig.duration || 0) * 60 * 60 * 1000);
            endTime = `${String(endDateTime.getHours()).padStart(2, '0')}:${String(endDateTime.getMinutes()).padStart(2, '0')}`;

            if (endDateTime.getDate() !== startDateTime.getDate()) {
                isNightShift = true;
                const nextDay = new Date(dateObj);
                nextDay.setDate(nextDay.getDate() + 1);
                endDateStr = toLocalISOString(nextDay);
            }
        }

        const isFolga = rec.type === 'AUSENCIA' && rec.value === 'FOLGA POR PERMUTA';
        const isCompensacao = rec.type === 'REFORCO' && rec.value === 'PERMUTA';

        if (!isFolga && !isCompensacao) return;

        worksheet.addRow({
            tipoAjuste: 'Inclusão',
            matricula: employee.matricula,
            nome: employee.name.toUpperCase(),
            nomeOcorrencia: isFolga ? '1068 - Folga por permuta' : '2022 - Compensação por permuta',
            motivoOcorrencia: 'Não se Aplica',
            dataInicio: formatDate(rec.start_date),
            dataFim: formatDate(endDateStr),
            horaInicio: startTime,
            horaFim: endTime,
            diaAnterior: isNightShift ? 'SIM' : '',
            centroCusto: '',
            observacao: rec.comment || ''
        });
    });

    // Aplicar estilos nas linhas de dados
    worksheet.eachRow((row, rowNumber) => {
        if (rowNumber > 1) {
            row.font = { name: 'Calibri', size: 11 };
            row.alignment = { vertical: 'middle' };
            row.eachCell((cell) => {
                cell.border = {
                    top: { style: 'thin' },
                    left: { style: 'thin' },
                    bottom: { style: 'thin' },
                    right: { style: 'thin' }
                };
            });
        }
    });

    // Salvar o arquivo
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    window.URL.revokeObjectURL(url);
};

// formatDate importado de dateUtils.ts
