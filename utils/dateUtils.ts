
/**
 * Retorna a data de hoje no formato ISO local (YYYY-MM-DD).
 */
export const getTodayLocal = () => {
    return toLocalISOString(new Date());
};

/**
 * Converte um objeto Date para string ISO local (YYYY-MM-DD).
 */
export const toLocalISOString = (date: Date): string => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

/**
 * Adiciona ou subtrai dias de uma string de data (YYYY-MM-DD) e retorna nova string.
 */
export const addDays = (dateStr: string, days: number): string => {
    const date = parseDateStr(dateStr);
    if (!date) return dateStr;
    date.setDate(date.getDate() + days);
    return toLocalISOString(date);
};

/**
 * Converte uma string de data (DD/MM/YYYY ou YYYY-MM-DD) para objeto Date.
 */
export const parseDateStr = (dateStr: string) => {
    if (!dateStr) return null;
    if (dateStr.includes('/')) {
        const [day, month, year] = dateStr.split('/').map(Number);
        return new Date(year, month - 1, day);
    }
    if (dateStr.includes('-')) {
        const [year, month, day] = dateStr.split('-').map(Number);
        return new Date(year, month - 1, day);
    }
    return null;
};

/**
 * Calcula a diferença em dias entre duas datas (date2 - date1).
 */
export const differenceInDays = (date1: string | Date | null | undefined, date2: string | Date | null | undefined): number => {
    if (!date1 || !date2) return 0;

    const d1 = typeof date1 === 'string' ? parseDateStr(date1) : date1;
    const d2 = typeof date2 === 'string' ? parseDateStr(date2) : date2;

    if (!d1 || !d2) return 0;

    // Normalizar para meia-noite para evitar problemas com fuso horário/horário de verão
    const utc1 = Date.UTC(d1.getFullYear(), d1.getMonth(), d1.getDate());
    const utc2 = Date.UTC(d2.getFullYear(), d2.getMonth(), d2.getDate());

    const MS_PER_DAY = 1000 * 60 * 60 * 24;
    return Math.floor((utc2 - utc1) / MS_PER_DAY);
};

/**
 * Verifica se uma data está dentro de um intervalo.
 */
export const isDateInRange = (checkDate: Date, startStr: string, endStr?: string, duration?: number) => {
    const start = parseDateStr(startStr);
    if (!start) return false;

    const check = new Date(checkDate.getFullYear(), checkDate.getMonth(), checkDate.getDate());
    const s = new Date(start.getFullYear(), start.getMonth(), start.getDate());

    if (endStr) {
        const end = parseDateStr(endStr);
        if (end) {
            const e = new Date(end.getFullYear(), end.getMonth(), end.getDate());
            return check >= s && check <= e;
        }
    } else if (duration) {
        const e = new Date(s);
        e.setDate(s.getDate() + duration - 1);
        return check >= s && check <= e;
    }
    return check.getTime() === s.getTime();
};

/**
 * Retorna um rótulo formatado para um intervalo de datas (ex: "01/01 a 15/01").
 */
export const getRangeLabel = (start?: string, end?: string, includeYear: boolean = false) => {
    if (!start) return '';

    const fmt = (d: string) => {
        if (!d) return '';
        // Tratar DD/MM/YYYY
        if (d.includes('/')) {
            const parts = d.split('/');
            if (parts.length === 3) {
                return includeYear ? d : `${parts[0]}/${parts[1]}`;
            }
            return d;
        }
        // Tratar YYYY-MM-DD
        const dateObj = new Date(d + 'T00:00:00');
        const options: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit' };
        if (includeYear) options.year = 'numeric';
        return dateObj.toLocaleDateString('pt-BR', options);
    };

    const s = fmt(start);
    if (!end || start === end) return s;
    const e = fmt(end);
    return `${s} a ${e}`;
};

/**
 * Formata uma string de tempo (HH:mm:ss ou HH:mm) para HH:mm.
 */
export const formatTime = (time: string | undefined | null): string => {
    if (!time || time === '-') return '-';
    return time.split(':').slice(0, 2).join(':');
};

/**
 * Verifica se uma data é um feriado brasileiro e retorna o nome do feriado.
 * Aceita uma lista opcional de feriados extras (regionais/locais).
 */
export const getBrazilianHoliday = (date: Date, extraHolidays?: { day: number; month: number; name: string }[]): string | null => {
    const d = date.getDate();
    const m = date.getMonth() + 1;
    const y = date.getFullYear();
    const dateString = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;

    // Verificar feriados extras primeiro
    if (extraHolidays) {
        const extra = extraHolidays.find(h => h.day === d && h.month === m);
        if (extra) return extra.name;
    }

    const fixedHolidays: Record<string, string> = {
        '01/01': 'Confraternização Universal',
        '21/04': 'Tiradentes',
        '01/05': 'Dia do Trabalho',
        '07/09': 'Independência',
        '12/10': 'N. Sra. Aparecida',
        '02/11': 'Finados',
        '15/11': 'Proclamação da República',
        '20/11': 'Consciência Negra',
        '25/12': 'Natal'
    };

    if (fixedHolidays[dateString]) return fixedHolidays[dateString];

    const getEasterDate = (year: number) => {
        const a = year % 19;
        const b = Math.floor(year / 100);
        const c = year % 100;
        const d = Math.floor(b / 4);
        const e = b % 4;
        const f = Math.floor((b + 8) / 25);
        const g = Math.floor((b - f + 1) / 3);
        const h = (19 * a + b - d - g + 15) % 30;
        const i = Math.floor(c / 4);
        const k = c % 4;
        const l = (32 + 2 * e + 2 * i - h - k) % 7;
        const m = Math.floor((a + 11 * h + 22 * l) / 451);
        const month = Math.floor((h + l - 7 * m + 114) / 31);
        const day = ((h + l - 7 * m + 114) % 31) + 1;
        return new Date(year, month - 1, day);
    };

    const easter = getEasterDate(y);
    const isSameDate = (d1: Date, d2: Date) => d1.getDate() === d2.getDate() && d1.getMonth() === d2.getMonth();
    const carnivalMonday = new Date(easter); carnivalMonday.setDate(easter.getDate() - 48);
    if (isSameDate(date, carnivalMonday)) return 'Segunda-feira de Carnaval';
    const carnival = new Date(easter); carnival.setDate(easter.getDate() - 47);
    if (isSameDate(date, carnival)) return 'Carnaval';
    const goodFriday = new Date(easter); goodFriday.setDate(easter.getDate() - 2);
    if (isSameDate(date, goodFriday)) return 'Sexta-feira Santa';
    if (isSameDate(date, easter)) return 'Páscoa';
    const corpusChristi = new Date(easter); corpusChristi.setDate(easter.getDate() + 60);
    if (isSameDate(date, corpusChristi)) return 'Corpus Christi';
    return null;
};

/**
 * Verifica se uma data é um dia não útil (fim de semana ou feriado).
 */
export const isNonWorkingDay = (date: Date, extraHolidays?: { day: number; month: number; name: string }[]): boolean => {
    const d = date.getDay();
    if (d === 0 || d === 6) return true;
    if (getBrazilianHoliday(date, extraHolidays)) return true;
    return false;
};

/**
 * Formata uma data para DD/MM/YYYY.
 */
export const formatDate = (dateStr: string): string => {
    const date = parseDateStr(dateStr);
    if (!date) return '';
    return date.toLocaleDateString('pt-BR');
};

/**
 * Subtrai meses de uma data.
 */
export const subMonths = (date: Date, months: number): Date => {
    const d = new Date(date);
    d.setMonth(d.getMonth() - months);
    return d;
};

/**
 * Retorna o primeiro dia do mês da data fornecida.
 */
export const startOfMonth = (date: Date): Date => {
    return new Date(date.getFullYear(), date.getMonth(), 1);
};

/**
 * Retorna o primeiro dia do ano da data fornecida.
 */
export const startOfYear = (date: Date): Date => {
    return new Date(date.getFullYear(), 0, 1);
};

/**
 * Verifica se a data A é posterior à data B (ambas string YYYY-MM-DD).
 */
export const isAfter = (dateA: string, dateB: string): boolean => {
    return dateA > dateB;
};

/**
 * Verifica se a data A é anterior à data B (ambas string YYYY-MM-DD).
 */
export const isBefore = (dateA: string, dateB: string): boolean => {
    return dateA < dateB;
};

/**
 * Retorna o número de dias em um determinado mês.
 * Usa 2024 como ano bissexto de referência para permitir dia 29/02.
 */
export const getDaysInMonth = (month: number): number => {
    return new Date(2024, month, 0).getDate();
};

/**
 * Converte data ISO para string legível com data e hora (DD/MM/YYYY HH:mm).
 */
export const toLocaleDateTimeString = (dateStr: string | Date): string => {
    if (!dateStr) return '';
    const date = typeof dateStr === 'string' ? new Date(dateStr) : dateStr;
    return date.toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
};
