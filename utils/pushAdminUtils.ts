import { PushAptitude, PushAptitudeConfidence, PushRecipient } from '../types';

/**
 * Regras de negócio da Central de Notificações Push.
 *
 * Toda a lógica de "quem está apto e por quê" vive aqui — os componentes só
 * renderizam o resultado.
 */

/** Limites reais aceitos pela Edge Function `send-user-push` (ela trunca em silêncio). */
export const PUSH_TITLE_MAX = 120;
export const PUSH_BODY_MAX = 600;

/** Ponto aproximado em que Android/iOS colapsam o texto e exigem expandir. */
export const PUSH_TITLE_VISIBLE = 65;
export const PUSH_BODY_VISIBLE = 110;

/** Teto de destinatários por chamada (`employee_ids.slice(0, 100)` na Edge Function). */
export const PUSH_RECIPIENTS_PER_BATCH = 100;

/** Quantos postos úteis cabem na mensagem antes de abreviar com "e mais N". */
export const PUSH_USEFUL_STATIONS_SHOWN = 4;

/** Falhas em 30 dias a partir das quais um aparelho é considerado problemático. */
const FALHAS_PARA_SUSPEITA = 3;

/**
 * Determina a situação de um empregado quanto a receber push.
 *
 * A ordem das checagens importa: motivos que impedem o envio por completo
 * (sem vínculo, bloqueado, inativo) vêm antes dos motivos de dispositivo.
 */
export const resolveAptitude = (r: PushRecipient): PushAptitude => {
    if (r.employeeStatus === 'INACTIVE') return 'EMPREGADO_INATIVO';
    if (!r.userId) return 'SEM_VINCULO';
    if (r.memberStatus === 'BLOCKED') return 'MEMBRO_BLOQUEADO';
    if (r.memberStatus === 'PENDING') return 'MEMBRO_PENDENTE';

    if (r.deviceCount > 0) {
        // Falhas de entrega SEM nenhum envio aceito: o canal está quebrado.
        // "Não abriu" não entra nesta conta — abertura depende de o usuário
        // tocar na notificação e de o registro do clique chegar, nada disso
        // diz se a entrega funcionou. Somar as duas coisas marcava como
        // "Falhando" quem tinha falhas antigas de um aparelho já removido
        // enquanto os envios de hoje chegavam normalmente.
        if (r.failed30d >= FALHAS_PARA_SUSPEITA && r.sent30d === 0) return 'FALHANDO';
        // Recebeu bastante coisa e nunca abriu: o canal existe mas não engaja.
        if (r.sent30d >= 5 && r.clicked30d === 0) return 'APTO_SILENCIOSO';
        return 'APTO';
    }

    // Sem assinatura: o auto-relato do aparelho é a única fonte confiável do motivo.
    if (r.clientPermission === 'denied') return 'BLOQUEADO_NO_NAVEGADOR';
    if (r.clientPermission === 'unsupported') {
        return r.clientIsIos && !r.clientIsStandalone ? 'IPHONE_SEM_PWA' : 'NAVEGADOR_SEM_SUPORTE';
    }
    if (r.clientIsIos && r.clientIsStandalone === false) return 'IPHONE_SEM_PWA';

    // Sem auto-relato: cai no histórico de remoção, se houver.
    if (r.lastRemovedReason === 'EXPIRED') return 'ASSINATURA_EXPIRADA';
    if (r.lastRemovedReason === 'USER' || r.lastRemovedReason === 'ADMIN') return 'DESATIVOU';
    if (r.lastRemovedAt) return 'SEM_ASSINATURA';

    // Nunca houve assinatura e o aparelho nunca se reportou: só sabemos que não há.
    return r.clientReportedAt ? 'NUNCA_ATIVOU' : 'SEM_ASSINATURA';
};

/**
 * Nível de confiança do motivo — exibido junto ao rótulo para não passar
 * inferência como fato ao gestor.
 */
export const getAptitudeConfidence = (a: PushAptitude): PushAptitudeConfidence => {
    switch (a) {
        case 'BLOQUEADO_NO_NAVEGADOR':
        case 'IPHONE_SEM_PWA':
        case 'NAVEGADOR_SEM_SUPORTE':
            return 'AUTO_RELATADO';
        case 'SEM_ASSINATURA':
            return 'PROVAVEL';
        default:
            return 'CONFIRMADO';
    }
};

/** Se o empregado receberia uma notificação enviada agora. */
export const isApto = (a: PushAptitude): boolean =>
    a === 'APTO' || a === 'APTO_SILENCIOSO' || a === 'FALHANDO';

interface AptitudeDisplay {
    label: string;
    tone: 'verde' | 'ambar' | 'vermelho' | 'cinza';
    help?: string;
}

/** Rótulo, cor e texto de ajuda de cada situação. */
export const APTITUDE_DISPLAY: Record<PushAptitude, AptitudeDisplay> = {
    APTO: { label: 'Apto', tone: 'verde' },
    APTO_SILENCIOSO: {
        label: 'Apto, mas não abre',
        tone: 'ambar',
        help: 'As notificações estão sendo entregues, mas nenhuma abertura foi registrada nos últimos 30 dias. A abertura só conta quando a pessoa toca na notificação e o app consegue registrar o clique — não é sinal de falha de entrega.',
    },
    FALHANDO: {
        label: 'Falhando',
        tone: 'vermelho',
        help: 'Nos últimos 30 dias todas as tentativas de envio para esta pessoa falharam, somando os aparelhos dela. Alguma assinatura pode estar inválida — verifique na aba Dispositivos.',
    },
    SEM_VINCULO: {
        label: 'Sem usuário vinculado',
        tone: 'cinza',
        help: 'Este empregado não tem conta vinculada no setor, então não existe para quem enviar. Vincule em Configurações > Membros e permissões.',
    },
    MEMBRO_PENDENTE: {
        label: 'Acesso pendente',
        tone: 'cinza',
        help: 'O acesso ao setor ainda não foi aprovado. Aprove em Configurações > Membros e permissões.',
    },
    MEMBRO_BLOQUEADO: {
        label: 'Acesso bloqueado',
        tone: 'cinza',
        help: 'O acesso deste usuário ao setor está bloqueado.',
    },
    EMPREGADO_INATIVO: { label: 'Inativo', tone: 'cinza' },
    BLOQUEADO_NO_NAVEGADOR: {
        label: 'Bloqueou as notificações',
        tone: 'vermelho',
        help: 'A pessoa negou a permissão no navegador. Só ela pode reverter: nas configurações do site (ícone de cadeado na barra de endereço), permitir Notificações e depois ativar em Meus Dados.',
    },
    IPHONE_SEM_PWA: {
        label: 'iPhone sem o app instalado',
        tone: 'ambar',
        help: 'No iPhone, notificações só funcionam com o app instalado na tela de início: abrir no Safari, tocar em Compartilhar e escolher "Adicionar à Tela de Início".',
    },
    NAVEGADOR_SEM_SUPORTE: {
        label: 'Navegador sem suporte',
        tone: 'cinza',
        help: 'O navegador usado por esta pessoa não suporta notificações push.',
    },
    DESATIVOU: {
        label: 'Desativou',
        tone: 'cinza',
        help: 'A pessoa tinha notificações ativas e as desligou.',
    },
    ASSINATURA_EXPIRADA: {
        label: 'Assinatura expirada',
        tone: 'ambar',
        help: 'O navegador invalidou a inscrição (costuma ocorrer ao limpar dados do site ou após muito tempo sem uso). Basta a pessoa ativar novamente em Meus Dados.',
    },
    NUNCA_ATIVOU: {
        label: 'Nunca ativou',
        tone: 'cinza',
        help: 'A pessoa já abriu o app, mas nunca ativou as notificações em Meus Dados.',
    },
    SEM_ASSINATURA: {
        label: 'Sem notificações',
        tone: 'cinza',
        help: 'Não há nenhum aparelho inscrito. Não é possível saber daqui se a pessoa nunca ativou, se desativou ou se bloqueou no navegador — o servidor enxerga os três casos da mesma forma.',
    },
};

export const CONFIDENCE_LABEL: Record<PushAptitudeConfidence, string | null> = {
    CONFIRMADO: null,
    AUTO_RELATADO: 'informado pelo aparelho',
    PROVAVEL: 'provável',
};

/** Agregados exibidos na faixa de KPIs da aba Pessoas. */
export interface PushCoverage {
    total: number;
    aptos: number;
    semPush: number;
    dispositivos: number;
    cobertura: number; // 0-100
}

export const calculateCoverage = (recipients: PushRecipient[]): PushCoverage => {
    // Quem está inativo ou sem vínculo não entra no denominador: não é alguém
    // que "deveria" receber e não recebe, é alguém fora do alcance do canal.
    const elegiveis = recipients.filter(r => {
        const a = resolveAptitude(r);
        return a !== 'EMPREGADO_INATIVO' && a !== 'SEM_VINCULO';
    });
    const aptos = elegiveis.filter(r => isApto(resolveAptitude(r)));
    const dispositivos = recipients.reduce((soma, r) => soma + r.deviceCount, 0);

    return {
        total: elegiveis.length,
        aptos: aptos.length,
        semPush: elegiveis.length - aptos.length,
        dispositivos,
        cobertura: elegiveis.length > 0 ? Math.round((aptos.length / elegiveis.length) * 100) : 0,
    };
};

/** Formata data/hora no padrão pt-BR, ou travessão quando ausente. */
export const formatDateTimePtBr = (iso: string | null | undefined): string => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('pt-BR', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
    });
};

export const formatDatePtBr = (iso: string | null | undefined): string => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

export const PROVIDER_LABEL: Record<string, string> = {
    fcm: 'Google (Android/Chrome)',
    mozilla: 'Mozilla (Firefox)',
    apple: 'Apple (Safari/iOS)',
    wns: 'Microsoft (Windows)',
    outro: 'Outro',
};

// --- SEGMENTAÇÃO DE DESTINATÁRIOS (Fase 2) ---

/** Modos de seleção de público, combináveis. */
export interface AudienceSelection {
    /** Toggle exclusivo: todos os membros ativos do setor. */
    broadcast: boolean;
    employeeIds: string[];
    shiftIds: string[];
    roles: string[];
    stationIds: string[];
    /** Modificadores, ligados por padrão na UI. */
    excluirAusentesHoje: boolean;
    excluirSemPush: boolean;
}

export const EMPTY_AUDIENCE: AudienceSelection = {
    broadcast: false,
    employeeIds: [],
    shiftIds: [],
    roles: [],
    stationIds: [],
    excluirAusentesHoje: true,
    excluirSemPush: true,
};

/** Alocação já reduzida ao que a segmentação precisa. */
export interface AudienceAllocation {
    employeeId: string;
    shiftId: string;
    stationId: string;
}

export interface AudienceResolution {
    /** Quem receberia de fato: apto e não excluído por modificador. */
    employeeIds: string[];
    /** Selecionados que não recebem, com o motivo pronto para exibir. */
    excluidos: { employeeId: string; nome: string; motivo: string }[];
    dispositivos: number;
    broadcast: boolean;
}

/**
 * Resolve a seleção de público para a lista concreta de empregados.
 *
 * A união dos critérios é acumulativa (individual + turno + papel + posto); os
 * modificadores são aplicados depois, sobre o resultado da união.
 *
 * Turno e posto derivam das ALOCAÇÕES DE HOJE — grupo de turno não é coluna de
 * `employees`, é calculado. Por isso um público montado por turno muda de um dia
 * para o outro, o que importa se o envio for agendado.
 */
export const resolveAudience = (
    selection: AudienceSelection,
    recipients: PushRecipient[],
    allocationsHoje: AudienceAllocation[],
    ausentesHoje: Set<string>,
): AudienceResolution => {
    const porEmpregado = new Map(recipients.map(r => [r.employeeId, r]));
    const selecionados = new Set<string>();

    if (selection.broadcast) {
        recipients.forEach(r => {
            // Broadcast é "todos os membros ativos", não "todos os cadastros".
            if (r.memberStatus === 'ACTIVE' && r.employeeStatus !== 'INACTIVE') {
                selecionados.add(r.employeeId);
            }
        });
    } else {
        selection.employeeIds.forEach(id => selecionados.add(id));

        if (selection.roles.length) {
            const papeis = new Set(selection.roles);
            recipients.forEach(r => {
                if (r.memberRole && papeis.has(r.memberRole)) selecionados.add(r.employeeId);
            });
        }
        if (selection.shiftIds.length) {
            const turnos = new Set(selection.shiftIds);
            allocationsHoje.forEach(a => {
                if (turnos.has(a.shiftId)) selecionados.add(a.employeeId);
            });
        }
        if (selection.stationIds.length) {
            const postos = new Set(selection.stationIds);
            allocationsHoje.forEach(a => {
                if (postos.has(a.stationId)) selecionados.add(a.employeeId);
            });
        }
    }

    const excluidos: AudienceResolution['excluidos'] = [];
    const finais: string[] = [];
    let dispositivos = 0;

    selecionados.forEach(id => {
        const r = porEmpregado.get(id);
        if (!r) return;
        const nome = r.shortName || r.name;
        const aptidao = resolveAptitude(r);

        if (selection.excluirAusentesHoje && ausentesHoje.has(id)) {
            excluidos.push({ employeeId: id, nome, motivo: 'ausente ou de férias hoje' });
            return;
        }
        if (!isApto(aptidao)) {
            // Sem push ativo a pessoa nunca recebe, independentemente do
            // modificador — ele só controla se ela aparece na lista de excluídos.
            if (selection.excluirSemPush) {
                excluidos.push({ employeeId: id, nome, motivo: APTITUDE_DISPLAY[aptidao].label.toLowerCase() });
            }
            return;
        }
        finais.push(id);
        dispositivos += r.deviceCount;
    });

    return {
        employeeIds: finais,
        excluidos: excluidos.sort((a, b) => a.nome.localeCompare(b.nome)),
        dispositivos,
        broadcast: selection.broadcast,
    };
};

/** Descrição legível do público, para o histórico e a confirmação de envio. */
export const describeAudience = (
    selection: AudienceSelection,
    total: number,
    nomeDeTurno?: (id: string) => string | undefined,
    nomeDePosto?: (id: string) => string | undefined,
): string => {
    if (selection.broadcast) return `Todo o setor · ${total} pessoas`;
    const partes: string[] = [];
    if (selection.employeeIds.length) partes.push(`${selection.employeeIds.length} selecionada(s)`);
    if (selection.roles.length) partes.push(selection.roles.join(', '));
    if (selection.shiftIds.length) {
        partes.push(selection.shiftIds.map(id => nomeDeTurno?.(id) ?? id).join(', '));
    }
    if (selection.stationIds.length) {
        partes.push(selection.stationIds.map(id => nomeDePosto?.(id) ?? id).join(', '));
    }
    if (!partes.length) return 'Nenhum público selecionado';
    return `${partes.join(' + ')} · ${total} pessoas`;
};

export interface CampaignValidation {
    ok: boolean;
    erros: string[];
    avisos: string[];
}

/**
 * Valida a composição ANTES de escrever no servidor, conforme a convenção do
 * projeto (componentes chamam utils, não embutem regra).
 */
export const validateCampaign = (
    title: string,
    body: string,
    resolution: AudienceResolution,
): CampaignValidation => {
    const erros: string[] = [];
    const avisos: string[] = [];

    if (!title.trim()) erros.push('O título é obrigatório.');
    if (!body.trim()) erros.push('A mensagem é obrigatória.');
    if (title.length > PUSH_TITLE_MAX) erros.push(`O título passa de ${PUSH_TITLE_MAX} caracteres.`);
    if (body.length > PUSH_BODY_MAX) erros.push(`A mensagem passa de ${PUSH_BODY_MAX} caracteres.`);
    if (!resolution.broadcast && !resolution.employeeIds.length) {
        erros.push('Nenhuma pessoa apta a receber foi selecionada.');
    }
    if (!resolution.broadcast && resolution.employeeIds.length > PUSH_RECIPIENTS_PER_BATCH) {
        erros.push(
            `São ${resolution.employeeIds.length} destinatários e o limite por envio é ${PUSH_RECIPIENTS_PER_BATCH}. ` +
            `Reduza a seleção ou use "Todo o setor".`
        );
    }

    if (resolution.excluidos.length) {
        avisos.push(`${resolution.excluidos.length} pessoa(s) selecionada(s) não vão receber.`);
    }
    if (title.length > PUSH_TITLE_VISIBLE) {
        avisos.push('O título será cortado no celular; o começo é o que aparece.');
    }
    if (resolution.broadcast) {
        avisos.push('Todo o setor será notificado.');
    }

    return { ok: erros.length === 0, erros, avisos };
};

/** Telas do app que podem ser abertas ao tocar na notificação. */
export interface PushLinkTarget {
    label: string;
    /** Slug da view (VIEW_SLUGS). null = tela inicial. */
    viewSlug: string | null;
    /** Sub-aba padrão da view, quando houver. */
    subSlug?: string;
    /** Acrescenta a data escolhida ao caminho. */
    needsDate?: boolean;
    /** Só oferecer se o sub-app estiver habilitado no setor. */
    requiresApp?: 'CHECKLIST' | 'AMOSTRAS';
}

export const PUSH_LINK_TARGETS: PushLinkTarget[] = [
    { label: 'Abrir o app (tela inicial)', viewSlug: null },
    { label: 'Escala do dia', viewSlug: 'diario', needsDate: true },
    { label: 'Lista de reforços', viewSlug: 'reforco' },
    { label: 'Situação diária', viewSlug: 'situacao', needsDate: true },
    { label: 'Meus dados', viewSlug: 'meus-dados' },
    { label: 'Registros', viewSlug: 'registros', subSlug: 'phtt' },
    { label: 'Escala da parada', viewSlug: 'parada-escala' },
    { label: 'Checklist', viewSlug: 'checklist', subSlug: 'inspecao', requiresApp: 'CHECKLIST' },
    { label: 'Amostras', viewSlug: 'amostras', subSlug: 'turno', requiresApp: 'AMOSTRAS' },
];

/**
 * Monta a URL de destino do clique.
 *
 * Recebe o slug do setor explicitamente: no modo global do super admin, o
 * destino é o setor da mensagem, não o que está aberto na tela.
 */
export const buildTargetUrl = (
    target: PushLinkTarget,
    sectorSlug: string,
    date?: string,
): string => {
    if (!target.viewSlug) return '/';
    let url = `/${sectorSlug}/${target.viewSlug}`;
    if (target.subSlug) url += `/${target.subSlug}`;
    if (target.needsDate && date) url += `/${date}`;
    return url;
};

// --- OPORTUNIDADE DE REFORÇO ---

/**
 * Identidade estável de uma vaga de reforço.
 *
 * Usada como `tag` do Web Push, o que dá dois efeitos de uma vez:
 * permite consultar `push_messages` para saber se a vaga já foi divulgada, e
 * faz o navegador SUBSTITUIR a notificação anterior no aparelho quando a mesma
 * vaga é divulgada de novo, em vez de empilhar duas.
 *
 * Sem `stationId` a vaga é do turno inteiro — é assim que a Lista de Reforços
 * enxerga uma necessidade ("1 vaga na TER. 11, noite"), sem posto definido. O
 * sufixo `TURNO` mantém as duas granularidades distinguíveis e impede que um
 * anúncio do turno colida com o de um posto na mesma data.
 */
export const buildVacancyTag = (date: string, shiftId: string, stationId?: string | null): string =>
    `oportunidade-${date}-${shiftId}-${stationId || 'TURNO'}`;

/**
 * Texto da divulgação de uma vaga de reforço.
 *
 * O vocabulário é deliberado: **oportunidade**, nunca convocação, chamada ou
 * escalação. Assumir reforço é voluntário, e a notificação não pode soar como
 * ordem de serviço.
 */
export const buildOpportunityMessage = (params: {
    date: string;
    shiftName: string;
    /** Posto da vaga. Ausente quando o anúncio é do turno inteiro. */
    stationName?: string;
    /**
     * Postos que qualificam para este reforço (as "competências úteis" da janela
     * de alocação). Citar só o posto da vaga faz quem não o opera descartar uma
     * oportunidade para a qual está elegível por outra competência.
     */
    usefulStationNames?: string[];
    hours?: number;
    remunerado?: boolean;
    /** Espaços abertos. Só entra no texto quando é mais de um. */
    vagas?: number;
}): { title: string; body: string } => {
    const dataFormatada = new Date(params.date + 'T00:00:00')
        .toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });

    const linhas = [`${dataFormatada} · ${params.shiftName}`];

    const uteis = (params.usefulStationNames || []).filter(Boolean);
    if (uteis.length > 1) {
        // Lista longa some no corte visível da notificação; abreviar preserva a
        // noção de que há mais de um caminho de elegibilidade.
        // Abreviar para esconder um só não economiza espaço e dá a impressão de
        // que falta informação — nesse caso vale mostrar a lista inteira.
        const limite = uteis.length === PUSH_USEFUL_STATIONS_SHOWN + 1
            ? uteis.length
            : PUSH_USEFUL_STATIONS_SHOWN;
        const mostrados = uteis.slice(0, limite);
        const restantes = uteis.length - mostrados.length;
        linhas.push(
            `Postos úteis: ${mostrados.join(', ')}` + (restantes > 0 ? ` e mais ${restantes}` : '')
        );
    } else {
        // Anúncio do turno inteiro sem competências mapeadas: não há posto a
        // citar, e inventar um ("Posto: undefined") seria pior que omitir.
        const posto = uteis[0] || params.stationName;
        if (posto) linhas.push(`Posto: ${posto}`);
    }

    const detalhes: string[] = [];
    // Saber que há mais de um espaço muda a decisão: sem isso, quem imagina
    // disputa com o setor inteiro por uma vaga só tende a nem tentar.
    if (params.vagas && params.vagas > 1) detalhes.push(`${params.vagas} vagas`);
    if (params.hours) detalhes.push(`Duração: ${params.hours}h`);
    if (params.remunerado) detalhes.push('Remunerado');
    if (detalhes.length) linhas.push(detalhes.join(' · '));

    linhas.push('Se tiver interesse, abra a Lista de Reforços.');

    return {
        title: '🙋 Oportunidade de reforço',
        body: linhas.join('\n'),
    };
};

export interface OpportunityAudience {
    /** Candidatos aptos a receber push. */
    aptos: string[];
    /** Candidatos sem push ativo, com o motivo. */
    semPush: { employeeId: string; nome: string; motivo: string }[];
    dispositivos: number;
}

/**
 * Divide a lista de candidatos elegíveis ao reforço entre quem recebe push e
 * quem não recebe.
 *
 * A elegibilidade ao reforço já vem resolvida pela janela de alocação — aqui só
 * se cruza com a situação de push de cada um.
 */
export const splitOpportunityAudience = (
    candidateEmployeeIds: string[],
    recipients: PushRecipient[],
): OpportunityAudience => {
    const porId = new Map(recipients.map(r => [r.employeeId, r]));
    const aptos: string[] = [];
    const semPush: OpportunityAudience['semPush'] = [];
    let dispositivos = 0;

    candidateEmployeeIds.forEach(id => {
        const r = porId.get(id);
        if (!r) {
            semPush.push({ employeeId: id, nome: '—', motivo: 'sem usuário vinculado' });
            return;
        }
        const aptidao = resolveAptitude(r);
        if (isApto(aptidao)) {
            aptos.push(id);
            dispositivos += r.deviceCount;
        } else {
            semPush.push({
                employeeId: id,
                nome: r.shortName || r.name,
                motivo: APTITUDE_DISPLAY[aptidao].label.toLowerCase(),
            });
        }
    });

    return { aptos, semPush, dispositivos };
};
