import { DailyAllocation, Employee } from '../types';
import { carimbarAutorizacao, ExcecaoDeRegistro, ExcecoesDaPessoa, ExcessoHorasExtras, mesPorExtenso, TipoAutorizacao } from './laborCompliance';
import { parseRecordDetails } from './jsonUtils';

/**
 * A pergunta de autorização de uma mudança de REGISTRO (PHTT, PHT, reforço,
 * TROCA_ADM, ausência removida) que gera interstício < 11h ou 7º dia.
 *
 * Compartilhada pelos formulários de registro (EmployeeHistoryModal,
 * EmployeeProfile, TrocaPostoAdmModal) para os três falarem igual à Escala
 * Diária (`resolverExcecoesTrabalhistas`) — a mesma situação com duas
 * redações seriam duas regras para quem lê.
 */
type Confirm = (opts: {
    title?: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    confirmOnly?: boolean;
    isDanger?: boolean;
}) => Promise<boolean>;

export type ResultadoConfirmacao =
    | { acao: 'autorizado'; tipos: TipoAutorizacao[]; datas: string[] }
    | { acao: 'cancelado' }
    | { acao: 'lancarAusencia'; data: string };

const ddmm = (iso: string) => { const [, m, d] = iso.split('-'); return `${d}/${m}`; };
const hhmm = (dt: Date) => `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
const horas = (h: number) => `${String(h).replace('.', ',')}h`;

export const descreverExcecaoDeRegistro = (x: ExcecaoDeRegistro): string => {
    const o = x.ocorrencia;
    if (x.tipo === 'SETIMO_DIA') {
        return `7º dia consecutivo — ${o.dias} dias seguidos, de ${ddmm(o.data)} a ${ddmm(o.dataFim || o.data)}`;
    }
    const fim = o.fimAnterior ? `${ddmm(o.anterior?.data || o.data)} ${hhmm(o.fimAnterior)}` : '?';
    const ini = o.inicioSeguinte ? `${ddmm(o.data)} ${hhmm(o.inicioSeguinte)}` : '?';
    return `interstício de ${horas(o.horasDescanso ?? 0)} — fim ${fim}, início ${ini}`;
};

export const confirmarExcecoesDeRegistro = async (p: {
    confirm: Confirm;
    /** Aviso de bloqueio para quem não pode autorizar. */
    avisar: (mensagem: string) => void;
    podeAutorizar: boolean;
    excecoes: ExcecaoDeRegistro[];
    nome: string;
    /** Sem botão de ausência (ex.: TROCA_ADM, que não tem onde abrir o formulário). */
    semSugestaoDeAusencia?: boolean;
    /**
     * `excluir`: a mudança é TIRAR um registro (tipicamente a ausência que
     * protegia o turno). Aí "lance a ausência primeiro" não faz sentido — a
     * pergunta é se o registro deve mesmo sair.
     */
    operacao?: 'salvar' | 'excluir';
}): Promise<ResultadoConfirmacao> => {
    const { confirm, avisar, podeAutorizar, excecoes, nome } = p;
    const excluindo = p.operacao === 'excluir';
    if (excecoes.length === 0) return { acao: 'autorizado', tipos: [], datas: [] };

    const linhas = excecoes.map(x => `• ${descreverExcecaoDeRegistro(x)}`).join('\n');
    const proprio = excecoes.find(x => x.turnoProprio)?.turnoProprio;

    if (proprio && excluindo) {
        const manter = !(await confirm({
            title: 'Interstício com o turno do próprio grupo',
            message: `Sem este registro, ${nome} volta ao turno de ${ddmm(proprio.data)} das ${hhmm(proprio.inicio)} às ${hhmm(proprio.fim)} do próprio grupo, com menos de 11h de descanso em relação ao outro turno.\n\nSe ${nome} não deve trabalhar nesse turno, mantenha o registro.`,
            confirmLabel: 'Excluir mesmo assim',
            cancelLabel: 'Manter registro',
        }));
        if (manter) return { acao: 'cancelado' };
    } else if (proprio) {
        const texto = `O turno de ${ddmm(proprio.data)} das ${hhmm(proprio.inicio)} às ${hhmm(proprio.fim)} é da escala do próprio grupo de ${nome}, e esta mudança deixaria menos de 11h de descanso.\n\nSe ${nome} vai ser liberado desse turno, lance primeiro a ausência e depois salve esta mudança — aí não há interstício.`;
        if (p.semSugestaoDeAusencia) {
            // Só informa; a pergunta de autorização vem em seguida.
            await confirm({ title: 'Interstício com o turno do próprio grupo', message: texto, confirmOnly: true, confirmLabel: 'Entendi' });
        } else {
            const lancar = await confirm({
                title: 'Interstício com o turno do próprio grupo',
                message: texto,
                confirmLabel: 'Lançar ausência primeiro',
                cancelLabel: 'Continuar',
            });
            if (lancar) return { acao: 'lancarAusencia', data: proprio.data };
        }
    }

    if (!podeAutorizar) {
        avisar(`Regra trabalhista — ${excluindo ? 'excluir este registro' : 'esta mudança'} gera:\n${linhas}\nSó quem tem permissão para autorizar exceções trabalhistas pode ${excluindo ? 'excluir' : 'salvar'}.`);
        return { acao: 'cancelado' };
    }

    const ok = await confirm({
        title: 'Violação de Regra Trabalhista',
        message: `${excluindo ? `Excluir este registro de ${nome}` : `Esta mudança no registro de ${nome}`} gera:\n\n${linhas}\n\nDeseja autorizar excepcionalmente? A autorização fica registrada em seu nome.`,
        isDanger: true,
        confirmLabel: 'Autorizar',
        cancelLabel: 'Cancelar',
    });
    if (!ok) return { acao: 'cancelado' };

    const tipos: TipoAutorizacao[] = [];
    if (excecoes.some(x => x.tipo === 'INTERSTICIO')) tipos.push('intersticio');
    if (excecoes.some(x => x.tipo === 'SETIMO_DIA')) tipos.push('setimoDia');
    return { acao: 'autorizado', tipos, datas: [...new Set(excecoes.flatMap(x => x.datas))].sort() };
};

export type ResultadoHorasExtrasDoPhtt =
    | { acao: 'seguir'; autorizado: boolean }
    | { acao: 'usarSaldoAF' }
    | { acao: 'cancelado' };

/**
 * PHTT em "Banco de Horas" que leva a pessoa acima do limite de HE do mês
 * (`excessoDeHorasExtras`). Primeiro sugere Saldo AF — que não entra na conta
 * de HE —; mantido o Banco de Horas, a HE acima do limite precisa de
 * autorização, como o reforço acima do limite na Escala Diária.
 *
 * `usarSaldoAF`: o formulário troca a opção e NÃO salva — o valor do Saldo AF
 * é recalculado na tela, e quem salva confere antes.
 */
export const confirmarHorasExtrasDoPhtt = async (p: {
    confirm: Confirm;
    avisar: (mensagem: string) => void;
    podeAutorizar: boolean;
    excesso: ExcessoHorasExtras | null;
    nome: string;
}): Promise<ResultadoHorasExtrasDoPhtt> => {
    const { confirm, avisar, podeAutorizar, excesso, nome } = p;
    if (!excesso) return { acao: 'seguir', autorizado: false };
    const mes = mesPorExtenso(excesso.mes);
    const acrescimo = Math.round((excesso.depois - excesso.antes) * 100) / 100;
    const resumo = `Em Banco de Horas, este PHTT soma ${horas(acrescimo)} de HE em ${mes}: ${nome} passaria de ${horas(excesso.antes)} para ${horas(excesso.depois)} (limite ${horas(excesso.limite)}).`;

    const usarSaldoAF = await confirm({
        title: 'PHTT acima do limite de HE',
        message: `${resumo}\n\nSugestão: registre como Saldo AF, que não conta como hora extra.\n\nPara manter em Banco de Horas, a HE acima do limite precisa ser autorizada.`,
        confirmLabel: 'Usar Saldo AF',
        cancelLabel: 'Manter Banco de Horas',
    });
    if (usarSaldoAF) return { acao: 'usarSaldoAF' };

    if (!podeAutorizar) {
        avisar(`${resumo}\nSó quem tem permissão para autorizar exceções trabalhistas pode manter em Banco de Horas acima do limite. Use Saldo AF.`);
        return { acao: 'cancelado' };
    }

    const ok = await confirm({
        title: 'Violação de Regra Trabalhista',
        message: `${resumo}\n\nDeseja autorizar excepcionalmente a HE acima do limite? A autorização fica registrada em seu nome.`,
        isDanger: true,
        confirmLabel: 'Autorizar',
        cancelLabel: 'Cancelar',
    });
    return ok ? { acao: 'seguir', autorizado: true } : { acao: 'cancelado' };
};

export type ResultadoHorasExtrasDoReforco =
    | { acao: 'seguir'; autorizado: boolean }
    | { acao: 'cancelado' };

/**
 * REFORCO remunerado (criado ou editado num formulário de registro, ou no
 * painel da célula da Escala Diária) que leva a pessoa acima do limite de HE
 * do mês (`excessoDeHorasExtras`). Mesma regra da criação do reforço na
 * Escala: acima do limite, só quem tem `AUTHORIZE_LABOR_EXCEPTIONS` grava, e a
 * autorização fica carimbada no registro.
 */
export const confirmarHorasExtrasDoReforco = async (p: {
    confirm: Confirm;
    avisar: (mensagem: string) => void;
    podeAutorizar: boolean;
    excesso: ExcessoHorasExtras | null;
    nome: string;
}): Promise<ResultadoHorasExtrasDoReforco> => {
    const { confirm, avisar, podeAutorizar, excesso, nome } = p;
    if (!excesso) return { acao: 'seguir', autorizado: false };
    const mes = mesPorExtenso(excesso.mes);
    const resumo = `Com este reforço, ${nome} passaria de ${horas(excesso.antes)} para ${horas(excesso.depois)} de HE em ${mes} (limite ${horas(excesso.limite)}).`;

    if (!podeAutorizar) {
        avisar(`${resumo}\nSó quem tem permissão para autorizar exceções trabalhistas pode lançar reforço acima do limite. Reduza as horas ou registre como não remunerado.`);
        return { acao: 'cancelado' };
    }

    const ok = await confirm({
        title: 'Reforço acima do limite de HE',
        message: `${resumo}\n\nDeseja autorizar excepcionalmente a HE acima do limite? A autorização fica registrada em seu nome.`,
        isDanger: true,
        confirmLabel: 'Autorizar',
        cancelLabel: 'Cancelar',
    });
    return ok ? { acao: 'seguir', autorizado: true } : { acao: 'cancelado' };
};

/**
 * Remoção autorizada: o registro que sai não guarda nada, então o carimbo vai
 * nas alocações da pessoa nas datas da ocorrência. `null` quando não há
 * alocação nessas datas (a autorização fica só na auditoria).
 */
export const carimbarAlocacoesDaRemocao = (
    allocations: DailyAllocation[],
    employeeId: string,
    autorizado: { tipos: TipoAutorizacao[]; datas: string[] },
    usuario: { id: string; name: string; employeeId?: string },
): DailyAllocation[] | null => {
    if (autorizado.tipos.length === 0) return null;
    const datas = new Set(autorizado.datas);
    let mudou = false;
    const nova = allocations.map(a => {
        if (a.employeeId !== employeeId || !datas.has(a.date)) return a;
        mudou = true;
        return { ...a, details: carimbarAutorizacao(a.details, autorizado.tipos, usuario) };
    });
    return mudou ? nova : null;
};

const tiposDas = (excecoes: ExcecaoDeRegistro[]): TipoAutorizacao[] => {
    const tipos: TipoAutorizacao[] = [];
    if (excecoes.some(x => x.tipo === 'INTERSTICIO')) tipos.push('intersticio');
    if (excecoes.some(x => x.tipo === 'SETIMO_DIA')) tipos.push('setimoDia');
    return tipos;
};

/** Quantas pessoas a mensagem da importação lista antes de resumir em "e mais N". */
const PESSOAS_NA_MENSAGEM = 8;

/**
 * A pergunta da importação em massa: uma só para o lote, com as pessoas e o
 * que cada uma gera. Quem pode autorizar escolhe entre autorizar tudo e
 * importar sem o que gera exceção; quem não pode só tem a segunda saída.
 * Não existe "importar tudo sem autorizar" — é a regra que os formulários já
 * aplicam, e a importação era o caminho que a contornava.
 */
export const confirmarExcecoesDaImportacao = async (p: {
    confirm: Confirm;
    podeAutorizar: boolean;
    pessoas: ExcecoesDaPessoa[];
}): Promise<'autorizado' | 'semExcecoes' | 'cancelado'> => {
    const { confirm, podeAutorizar, pessoas } = p;
    if (pessoas.length === 0) return 'autorizado';

    const linhas = pessoas.slice(0, PESSOAS_NA_MENSAGEM).map(x => {
        const nome = x.depois.shortName || x.depois.name;
        return `${nome}:\n${x.excecoes.map(e => `  • ${descreverExcecaoDeRegistro(e)}`).join('\n')}`;
    });
    if (pessoas.length > PESSOAS_NA_MENSAGEM) linhas.push(`… e mais ${pessoas.length - PESSOAS_NA_MENSAGEM} pessoa(s).`);
    const lista = linhas.join('\n');

    if (podeAutorizar) {
        const autorizar = await confirm({
            title: 'Violação de Regra Trabalhista',
            message: `A importação gera, para ${pessoas.length} pessoa(s):\n\n${lista}\n\nDeseja autorizar excepcionalmente? A autorização fica registrada em seu nome.`,
            isDanger: true,
            confirmLabel: 'Autorizar e importar',
            cancelLabel: 'Não autorizar',
        });
        if (autorizar) return 'autorizado';
    }

    const semExcecoes = await confirm({
        title: 'Importar sem o que gera exceção?',
        message: `${podeAutorizar ? '' : `A importação gera, para ${pessoas.length} pessoa(s):\n\n${lista}\n\nSó quem tem permissão para autorizar exceções trabalhistas pode importar isso.\n\n`}Os registros que geram 7º dia ou interstício ficam de fora; o resto é importado.`,
        confirmLabel: 'Importar o resto',
        cancelLabel: 'Cancelar importação',
    });
    return semExcecoes ? 'semExcecoes' : 'cancelado';
};

/**
 * Importação autorizada: o carimbo vai nos registros NOVOS da pessoa (id que
 * não existia antes), com as datas das exceções dela — é onde
 * `autorizacaoNaData` o procura.
 */
export const carimbarRegistrosNovos = (
    x: ExcecoesDaPessoa,
    usuario: { id: string; name: string; employeeId?: string },
    agora: Date = new Date(),
): Employee => {
    const idsAntes = new Set((x.antes.history?.records || []).map(r => r.id));
    const tipos = tiposDas(x.excecoes);
    const datas = [...new Set(x.excecoes.flatMap(e => e.datas))].sort();
    const records = (x.depois.history?.records || []).map(r => idsAntes.has(r.id) ? r : {
        ...r,
        details: JSON.stringify(carimbarAutorizacao(parseRecordDetails(r.details) || {}, tipos, usuario, agora, datas)),
    });
    return { ...x.depois, history: { ...x.depois.history, records } };
};
