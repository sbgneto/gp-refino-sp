
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import EmployeeAvatar from './EmployeeAvatar';
import { Employee, VacationScoreRule, GeneralSettings, ShiftGroupConfig, SectorUser, UserRole, Ranking, RankingEntry } from '../types';
import { BarChart3, Play, Loader2, X, Save, Calendar, Filter, ChevronLeft, Menu, User, Info, ArrowUpDown, ChevronUp, ChevronDown } from 'lucide-react';
import { parseDateStr, toLocalISOString, addDays } from '../utils/dateUtils';
import { getOriginalGroupOnDate, isEmployeeBrigadistaOnDate } from '../utils/scheduleUtils';
import {
  getRankingMarkingWindow,
  getRegrasVigentes,
  getRegrasDoRanking,
  calculateEmployeeScore,
  computeRankingResults,
  RegrasPontuacao,
  RankingResult,
} from '../utils/rankingUtils';
import { useConfirm } from './ConfirmProvider';
import { hasPermission, Permission } from '../utils/permissions';
import { SYSTEM_IDS, getSectorSystemIds } from '../data';
import { filterActiveEmployees } from '../hooks/useActiveEmployees';
import { supabase } from '../supabase';
import { logger } from '../utils/logger';
import { useToast } from './ToastProvider';

interface RankingViewProps {
  employees: Employee[];
  vacationRules: VacationScoreRule[];
  generalSettings: GeneralSettings;
  shiftGroups: ShiftGroupConfig[];
  currentUser: SectorUser | null;
  currentSectorId: string;
  rankings: Ranking[];
  rankingEntries: RankingEntry[];
  onUpdateRankings: (rankings: Ranking[]) => void;
  onUpdateRankingEntries: (entries: RankingEntry[]) => void;
  onBack?: () => void;
  onOpenSidebar?: () => void;
}

type RankingSortKey = 'rankPosition' | 'employeeName' | 'group' | 'isBrigadista' | 'futurePeriodsCount' | 'totalDaysCounted' | 'score';

interface RankingSortConfig {
  key: RankingSortKey;
  direction: 'asc' | 'desc';
}

const getDefaultCutoff = () => {
  const today = new Date();
  const year = today.getFullYear();
  return `${year}-11-30`;
};

const getDefaultMarkingEndFromCutoff = (cutoffDate: string) => {
  const parsed = parseDateStr(cutoffDate);
  if (!parsed) return cutoffDate;
  parsed.setFullYear(parsed.getFullYear() + 1);
  return toLocalISOString(parsed);
};

const getMarkingEndFromStart = (startDate: string) => {
  const parsed = parseDateStr(startDate);
  if (!parsed) return startDate;
  parsed.setFullYear(parsed.getFullYear() + 1);
  parsed.setDate(parsed.getDate() - 1);
  return toLocalISOString(parsed);
};

const RankingView: React.FC<RankingViewProps> = ({
  employees, vacationRules, generalSettings, shiftGroups, currentUser, currentSectorId,
  rankings, rankingEntries, onUpdateRankings, onUpdateRankingEntries, onBack, onOpenSidebar
}) => {
  const toast = useToast();
  const confirm = useConfirm();

  // Regras vigentes do setor — o que uma geração nova congela.
  const regrasVigentes = useMemo<RegrasPontuacao>(
    () => getRegrasVigentes(vacationRules, generalSettings),
    [vacationRules, generalSettings.rankingDays, generalSettings.rankingDefaultScore],
  );

  const regrasDoRanking = useCallback(
    (ranking: Ranking): RegrasPontuacao => getRegrasDoRanking(ranking, regrasVigentes),
    [regrasVigentes],
  );

  // Estado
  const [isLoading, setIsLoading] = useState(false);
  const [rankingData, setRankingData] = useState<RankingResult[] | null>(null);

  // Estado de Seleção
  const [availableYears, setAvailableYears] = useState<number[]>([]);
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [cutoffDate, setCutoffDate] = useState(getDefaultCutoff);
  const [markingStartDate, setMarkingStartDate] = useState<string>(addDays(getDefaultCutoff(), 1));
  const [markingEndDate, setMarkingEndDate] = useState<string>(getDefaultMarkingEndFromCutoff(getDefaultCutoff()));

  // Estado de UI
  const [filterGroup, setFilterGroup] = useState('ALL');
  const [filterMarkings, setFilterMarkings] = useState('ALL');
  const [sortConfig, setSortConfig] = useState<RankingSortConfig>({ key: 'rankPosition', direction: 'asc' });
  const [selectedEmployeeDetails, setSelectedEmployeeDetails] = useState<RankingResult | null>(null);
  const [selectedEmployeeFuturePeriods, setSelectedEmployeeFuturePeriods] = useState<RankingResult | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isRulesModalOpen, setIsRulesModalOpen] = useState(false);

  // Estado do Modal
  const [isNewRankingModalOpen, setIsNewRankingModalOpen] = useState(false);
  const [newRankingCutoffDate, setNewRankingCutoffDate] = useState(getDefaultCutoff);
  const [newRankingMarkingStartDate, setNewRankingMarkingStartDate] = useState(addDays(getDefaultCutoff(), 1));
  const [newRankingMarkingEndDate, setNewRankingMarkingEndDate] = useState(getDefaultMarkingEndFromCutoff(getDefaultCutoff()));
  const [newRankingYear, setNewRankingYear] = useState<number>(new Date().getFullYear());

  // Ranking exibido no momento. A tabela, o modal de detalhes e o de períodos
  // futuros precisam todos das MESMAS regras — as congeladas nele.
  const rankingSelecionado = useMemo(
    () => rankings?.find(r => r.year === selectedYear),
    [rankings, selectedYear],
  );
  const regrasExibidas = useMemo(
    () => (rankingSelecionado ? regrasDoRanking(rankingSelecionado) : regrasVigentes),
    [rankingSelecionado, regrasDoRanking, regrasVigentes],
  );

  // A data de corte só define o ano de referência. Ela NÃO mexe mais na data
  // inicial de marcação: corte e início do período são decisões separadas, e
  // sobrescrever o início a cada ajuste do corte desfazia o que já tinha sido
  // preenchido.
  useEffect(() => {
    if (newRankingCutoffDate) {
      const date = parseDateStr(newRankingCutoffDate);
      if (date) {
        setNewRankingYear(date.getFullYear());
      }
    }
  }, [newRankingCutoffDate]);

  // A data final, essa sim, continua acompanhando a inicial (um ano menos um
  // dia) — é só um default, e segue editável à mão depois.
  useEffect(() => {
    if (newRankingMarkingStartDate) {
      setNewRankingMarkingEndDate(getMarkingEndFromStart(newRankingMarkingStartDate));
    }
  }, [newRankingMarkingStartDate]);

  // Atualizar anos disponíveis quando a propriedade rankings mudar
  useEffect(() => {
    if (rankings) {
      const years = Array.from(new Set(rankings.map(r => r.year))).sort((a, b) => b - a);
      setAvailableYears(years);

      // Se selectedYear não estiver nos anos disponíveis, selecionar o mais recente
      if (years.length > 0 && !years.includes(selectedYear)) {
        setSelectedYear(years[0]);
      } else if (years.length === 0) {
        setSelectedYear(new Date().getFullYear());
      }
    }
  }, [rankings, selectedYear]);

  // Derivar dados de ranking das propriedades
  useEffect(() => {
    if (selectedYear && rankings) {
      const ranking = rankings.find(r => r.year === selectedYear);
      if (ranking) {
        const rankingWindow = getRankingMarkingWindow(ranking, rankings);
        setMarkingStartDate(rankingWindow.startDate);
        setMarkingEndDate(rankingWindow.endDate);

        // A classificação sai de `computeRankingResults`, o mesmo cálculo que o
        // Planejamento de Férias e o Perfil usam para o `#N`. Enquanto cada
        // tela ordenava por conta própria, a mesma pessoa aparecia com números
        // diferentes em telas diferentes.
        setRankingData(computeRankingResults(
          ranking,
          rankings,
          employees,
          rankingEntries,
          // Regras congeladas neste ranking. Sem isso, editar a tela de Regras
          // de Pontuação mudaria a pontuação — e a ordem — de rankings antigos,
          // já usados para marcar férias.
          regrasDoRanking(ranking),
        ));
        setCutoffDate(ranking.cutoff_date);
      } else {
        setRankingData(null);
        setCutoffDate('');
        setMarkingStartDate('');
        setMarkingEndDate('');
      }
    }
    // `regrasDoRanking` entra nas dependências: sem ela o efeito não
    // reexecutava ao mudar as regras do setor, e a tabela ficava exibindo a
    // pontuação anterior. Num ranking com regras congeladas o número é o mesmo
    // de qualquer jeito — mas por estar congelado, não por estar velho.
  }, [selectedYear, rankings, rankingEntries, employees, regrasDoRanking]);

  // Removido fetchAvailableRankings e loadRankingForYear pois foram substituídos pela lógica de propriedades

  const calculateRanking = (targetCutoffDate: string, targetMarkingStartDate: string, targetMarkingEndDate: string): RankingResult[] => {
    const cutoffDateObj = parseDateStr(targetCutoffDate);

    // Filtra na data que está sendo gerada, não no `cutoffDate` da tela: aquele
    // estado guarda o corte do ranking EXIBIDO, e vira '' enquanto o ano
    // selecionado não tem ranking. Com data vazia o corte de aposentadoria não
    // vale (toda comparação com '' é falsa), e aposentados entravam na geração.
    const results: RankingResult[] = filterActiveEmployees(employees, currentSectorId, targetCutoffDate)
      .filter(e => {
        const sectorSystemIds = getSectorSystemIds(currentSectorId);
        return e.id !== sectorSystemIds.EMPLOYEE_SYSTEM &&
          e.name !== 'SYSTEM' &&
          e.shortName !== 'SYS' &&
          e.shortName !== 'SYSTEM';
      })
      .map(emp => {
        const { score, details } = calculateEmployeeScore(emp, targetCutoffDate, regrasVigentes);
        const isBrigadista = isEmployeeBrigadistaOnDate(emp, targetCutoffDate);
        const group = cutoffDateObj ? (getOriginalGroupOnDate(emp, cutoffDateObj, undefined, true) || '-') : '-';

        // Contar períodos dentro da janela de marcação definida para este ranking
        const futurePeriods = (emp.history?.records || []).filter(r =>
          r.type === 'AUSENCIA' &&
          r.value === 'FÉRIAS' &&
          r.startDate >= targetMarkingStartDate &&
          r.startDate <= targetMarkingEndDate
        );

        return {
          employeeId: emp.id,
          matricula: emp.matricula,
          employeeName: emp.shortName,
          photoUrl: emp.photoUrl,
          group,
          isBrigadista: isBrigadista,
          score: score,
          details: details,
          futurePeriodsCount: futurePeriods.length,
          futurePeriods: futurePeriods,
          totalDaysCounted: details.reduce((sum, d) => sum + (d.period.includes('PENALIDADE') ? 0 : d.daysCounted), 0)
        };
      });

    // Ordenar: Pontuação Ascendente, depois Brigadista
    results.sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      if (a.isBrigadista && !b.isBrigadista) return -1; // A vem primeiro
      if (!a.isBrigadista && b.isBrigadista) return 1;  // B vem primeiro
      return a.employeeName.localeCompare(b.employeeName); // Fallback para nome
    });

    // Atribuir Posição no Ranking
    return results.map((r, idx) => ({ ...r, rankPosition: idx + 1 }));
  };

  const handleRowClick = (item: RankingResult) => {
    if (item.details.length > 0) {
      setSelectedEmployeeDetails(item);
    } else {
      // Calcular detalhes em tempo real para rankings históricos
      const emp = employees.find(e => e.id === item.employeeId);
      if (emp) {
        const { score, details } = calculateEmployeeScore(emp, cutoffDate, regrasExibidas);
        setSelectedEmployeeDetails({ ...item, score, details });
      } else {
        // Funcionário pode ter sido excluído, mostrar informações básicas ou detalhes vazios
        setSelectedEmployeeDetails({ ...item, details: [] });
      }
    }
  };

  const handleGenerateAndSave = async () => {
    if (!newRankingCutoffDate) {
      await confirm({ message: "Por favor, selecione uma data de corte.", confirmOnly: true, confirmLabel: 'OK' });
      return;
    }

    const cutoffDateObj = parseDateStr(newRankingCutoffDate);
    if (!cutoffDateObj || isNaN(cutoffDateObj.getTime())) {
      await confirm({ message: "Data inválida.", confirmOnly: true, confirmLabel: 'OK' });
      return;
    }

    if (!newRankingMarkingStartDate || !newRankingMarkingEndDate) {
      await confirm({ message: "Por favor, informe a data inicial e a data final de marcação.", confirmOnly: true, confirmLabel: 'OK' });
      return;
    }

    if (newRankingMarkingStartDate > newRankingMarkingEndDate) {
      await confirm({ message: "A data inicial de marcação não pode ser maior que a data final.", confirmOnly: true, confirmLabel: 'OK' });
      return;
    }

    const year = newRankingYear;

    // Regerar um ano que já tem ranking passa a substituir o anterior, em vez
    // de recusar. Como isso descarta a classificação salva daquele ano — que é
    // o que ordena a marcação de férias —, avisa antes. A lista em memória
    // basta para detectar: a UNIQUE (sector_id, year) garante no máximo um.
    const substituindo = rankings.some(r => r.year === year);
    if (substituindo) {
      const ok = await confirm({
        message: `Já existe um ranking de ${year}. Gerar de novo substitui esse ranking e toda a classificação salva do ano. Continuar?`,
        isDanger: true,
        confirmLabel: 'Substituir',
      });
      if (!ok) return;
    }

    setIsGenerating(true);

    try {
      // 1. Calcular localmente
      const results = calculateRanking(newRankingCutoffDate, newRankingMarkingStartDate, newRankingMarkingEndDate);

      // 2. Salvar Cabeçalho
      const rankingPayload = {
        sector_id: currentSectorId,
        year: year,
        cutoff_date: newRankingCutoffDate,
        marking_start_date: newRankingMarkingStartDate,
        marking_end_date: newRankingMarkingEndDate,
        created_by: currentUser?.id,
        // Congela as regras: sem isso, mexer na tela de Regras de Pontuação
        // mudaria a pontuação e a ordem de rankings antigos, já usados para
        // marcar férias.
        score_rules: regrasVigentes.rules,
        ranking_days: regrasVigentes.rankingDays,
        default_score: regrasVigentes.defaultScore,
      };

      // Upsert na própria chave única (sector_id, year) em vez de
      // "ler → apagar o ano → inserir". Aquele caminho tinha três problemas: o
      // conflito 23505 quando algo impedia o DELETE de valer (RLS filtra DELETE
      // sem levantar erro, e o SELECT prévio some com a linha do mesmo jeito),
      // a janela entre apagar e inserir na qual o ano ficava sem ranking, e a
      // perda do `id` — quem tivesse a tela aberta ficava apontando para uma
      // linha que não existe mais. O upsert regrava a linha existente, então
      // regerar o ano sobrepõe em um único statement.
      const { data: savedRanking, error: upsertError } = await supabase
        .from('rankings')
        .upsert(rankingPayload, { onConflict: 'sector_id,year' })
        .select()
        .single();
      if (upsertError) throw upsertError;
      const rankingId: string = savedRanking.id;

      // As entradas antigas são do mesmo `ranking_id` reaproveitado, então
      // precisam sair antes das novas — sem isso o ano ficaria com duas
      // classificações somadas.
      const { error: deleteEntriesError } = await supabase
        .from('ranking_entries')
        .delete()
        .eq('ranking_id', rankingId);
      if (deleteEntriesError) throw deleteEntriesError;

      // O DELETE acima é filtrado pelo RLS sem levantar erro: se ele não valeu,
      // inserir por cima duplicaria cada empregado na classificação. Melhor
      // falhar aqui, com o ranking antigo intacto.
      const { count: sobraram, error: countError } = await supabase
        .from('ranking_entries')
        .select('id', { count: 'exact', head: true })
        .eq('ranking_id', rankingId);
      if (countError) throw countError;
      if (sobraram && sobraram > 0) {
        throw new Error(`Não foi possível remover a classificação anterior de ${year} (${sobraram} registros). Verifique suas permissões.`);
      }

      // 3. Salvar Entradas
      const entriesPayload = results.map(r => ({
        ranking_id: rankingId,
        sector_id: currentSectorId,
        employee_id: r.employeeId,
        rank_position: r.rankPosition,
        score: r.score,
        group_snapshot: r.group,
        is_brigadista_snapshot: r.isBrigadista
      }));

      const { error: entriesInsertError } = await supabase.from('ranking_entries').insert(entriesPayload);
      if (entriesInsertError) throw entriesInsertError;

      toast.success(substituindo
        ? `Ranking de ${year} substituído com sucesso!`
        : `Ranking de ${year} gerado e salvo com sucesso!`);
      setIsNewRankingModalOpen(false); // Fechar modal

      // Atualiza o estado do pai de forma otimista, para a tela refletir o novo
      // ranking sem esperar um refetch.
      // Filtra pelo ano, não pelo id: o upsert reaproveita a linha existente, e
      // o ano é o que a UNIQUE garante ser único.
      const newRankingObj = { ...rankingPayload, id: rankingId, created_at: new Date().toISOString(), created_by: rankingPayload.created_by || '' } as Ranking;
      const newRankingsList = [newRankingObj, ...rankings.filter(r => r.year !== year && r.id !== rankingId)]
        .sort((a, b) => b.year - a.year);
      onUpdateRankings(newRankingsList);

      // As entradas são relidas do banco em vez de montadas na mão: a inserção
      // acima não devolveu os ids, e sem eles a lista otimista não bate com o
      // que o próximo refetch vai trazer.
      const otherEntries = rankingEntries.filter(e => e.ranking_id !== rankingId);
      const { data: savedEntries } = await supabase.from('ranking_entries').select('*').eq('ranking_id', rankingId);
      if (savedEntries) {
        onUpdateRankingEntries([...otherEntries, ...savedEntries]);
      }

      setSelectedYear(year);
      // setRankingData(results); // Isso será tratado pelo useEffect ouvindo as propriedades
      setCutoffDate(newRankingCutoffDate);
      setMarkingStartDate(newRankingMarkingStartDate);
      setMarkingEndDate(newRankingMarkingEndDate);

    } catch (error) {
      logger.error('Erro ao gerar ranking', { operation: 'generateRanking', sectorId: currentSectorId });
      // O 23505 de "já existe ranking deste ano" deixou de existir: o upsert
      // resolve o conflito regravando a linha. O que sobra aqui é falta de
      // permissão (42501) e a checagem da classificação anterior, que já traz a
      // própria mensagem — repassá-la ajuda mais que um "erro ao salvar".
      const code = (error as { code?: string } | null)?.code;
      const detalhe = (error as { message?: string } | null)?.message;
      // 42501 aqui costuma ser policy faltando no banco, não permissão do
      // usuário: `rankings` nasceu só com SELECT e INSERT, e sem UPDATE o
      // upsert é recusado até para ADMINISTRADOR do setor. Dizer "você não tem
      // permissão" mandaria a pessoa certa procurar no lugar errado.
      toast.error(code === '42501'
        ? 'O banco recusou a gravação do ranking (RLS). Se você já é gestor do setor, falta aplicar as policies de escrita de rankings — avise o administrador do sistema.'
        : detalhe || 'Erro ao salvar o ranking.');
    } finally {
      setIsGenerating(false);
    }
  };

  const filteredData = rankingData
    ? rankingData.filter(item => {
        const matchesGroup = filterGroup === 'ALL' || item.group === filterGroup;
        const count = item.futurePeriodsCount || 0;
        const matchesMarkings = filterMarkings === 'ALL' || 
          (filterMarkings === '3+' ? count >= 3 : count.toString() === filterMarkings);
        return matchesGroup && matchesMarkings;
      })
    : [];

  const sortedData = useMemo(() => {
    const data = [...filteredData];

    const compareText = (left: string, right: string) => left.localeCompare(right, 'pt-BR', { sensitivity: 'base' });
    const getValue = (item: RankingResult) => {
      switch (sortConfig.key) {
        case 'rankPosition':
          return item.rankPosition ?? 0;
        case 'employeeName':
          return item.employeeName || '';
        case 'group':
          return item.group || '';
        case 'isBrigadista':
          return item.isBrigadista ? 1 : 0;
        case 'futurePeriodsCount':
          return item.futurePeriodsCount ?? 0;
        case 'totalDaysCounted':
          return item.totalDaysCounted ?? 0;
        case 'score':
          return item.score ?? 0;
        default:
          return 0;
      }
    };

    data.sort((left, right) => {
      const leftValue = getValue(left);
      const rightValue = getValue(right);

      let result = 0;
      if (typeof leftValue === 'string' && typeof rightValue === 'string') {
        result = compareText(leftValue, rightValue);
      } else {
        result = Number(leftValue) - Number(rightValue);
      }

      if (sortConfig.direction === 'desc') {
        result *= -1;
      }

      if (result !== 0) return result;
      return (left.rankPosition ?? 0) - (right.rankPosition ?? 0);
    });

    return data;
  }, [filteredData, sortConfig]);

  const handleSort = (key: RankingSortKey) => {
    setSortConfig(prev => (
      prev.key === key
        ? { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: 'asc' }
    ));
  };

  const renderSortIcon = (key: RankingSortKey) => {
    if (sortConfig.key !== key) return <ArrowUpDown size={12} className="text-slate-300" />;
    return sortConfig.direction === 'asc'
      ? <ChevronUp size={12} className="text-blue-600" />
      : <ChevronDown size={12} className="text-blue-600" />;
  };

  const canGenerate = currentUser ? hasPermission(currentUser.role, Permission.MANAGE_EMPLOYEES_RECORDS, currentSectorId) : false;

  return (
    <div className="flex flex-col h-full bg-slate-200 p-2 overflow-hidden animate-fade-in">
      {/* Barra Superior Unificada */}
      <div className="flex items-center justify-between bg-white px-4 py-2 border-b border-slate-300 shadow-sm mb-2 shrink-0">
        <div className="flex items-center gap-4">
          <button
            onClick={onOpenSidebar}
            className="p-1.5 -ml-2 mr-1 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors md:hidden"
            title="Abrir Menu"
          >
            <Menu size={24} />
          </button>
          <div className="flex flex-col">
            <h1 className="font-bold text-slate-800 text-lg uppercase tracking-tight hidden md:block leading-tight">
              Ranking de Férias
            </h1>
            <p className="text-[10px] text-slate-500 font-medium hidden md:block">
              ÚLTIMOS {generalSettings.rankingDays || 60} DIAS
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Controles do Ranking */}
          <div className="flex items-center gap-2">
            <div className="relative">
              <select
                value={selectedYear}
                onChange={e => setSelectedYear(Number(e.target.value))}
                className="border border-slate-200 rounded-lg px-2 py-1 text-[10px] font-bold h-7 bg-slate-50 pl-7 appearance-none cursor-pointer hover:border-blue-400 transition-colors text-slate-600"
              >
                {availableYears.map(y => <option key={y} value={y}>{y}</option>)}
                {availableYears.length === 0 && <option value={new Date().getFullYear()}>{new Date().getFullYear()}</option>}
              </select>
              <Calendar size={12} className="absolute left-2 top-1.5 text-slate-400 pointer-events-none" />
            </div>

            <div className="relative">
              <select
                value={filterGroup}
                onChange={e => setFilterGroup(e.target.value)}
                className="border border-slate-200 rounded-lg px-2 py-1 text-[10px] font-bold h-7 bg-slate-50 pl-7 appearance-none cursor-pointer hover:border-blue-400 transition-colors text-slate-600"
              >
                <option value="ALL">TODOS GRUPOS</option>
                {shiftGroups.map(g => <option key={g.code} value={g.code}>{g.name}</option>)}
                <option value="ADM">ADM</option>
              </select>
              <Filter size={12} className="absolute left-2 top-1.5 text-slate-400 pointer-events-none" />
            </div>

            <div className="relative">
              <select
                value={filterMarkings}
                onChange={e => setFilterMarkings(e.target.value)}
                className="border border-slate-200 rounded-lg px-2 py-1 text-[10px] font-bold h-7 bg-slate-50 pl-7 appearance-none cursor-pointer hover:border-blue-400 transition-colors text-slate-600"
              >
                <option value="ALL">TODAS MARCAÇÕES</option>
                <option value="0">0 MARCAÇÕES</option>
                <option value="1">1 MARCAÇÃO</option>
                <option value="2">2 MARCAÇÕES</option>
                <option value="3+">3+ MARCAÇÕES</option>
              </select>
              <Filter size={12} className="absolute left-2 top-1.5 text-slate-400 pointer-events-none" />
            </div>

            <button
              onClick={() => setIsRulesModalOpen(true)}
              className="bg-white hover:bg-slate-50 text-blue-600 border border-blue-200 font-bold py-1 px-3 rounded-lg shadow-sm flex items-center gap-1.5 h-7 transition-colors text-[10px]"
              title="Ver Regras do Ranking"
            >
              <Info size={14} />
              REGRAS
            </button>

            {canGenerate && (
              <button
                onClick={() => setIsNewRankingModalOpen(true)}
                className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-1 px-3 rounded-lg shadow-sm flex items-center gap-1.5 h-7 transition-colors text-[10px]"
                title="Gerar Novo Ranking"
              >
                <Save size={14} />
                NOVO RANKING
              </button>
            )}
          </div>

          <div className="h-6 w-px bg-slate-200 mx-1 hidden md:block" />

          {onBack && (
            <button
              onClick={onBack}
              className="px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-blue-600 rounded-lg transition-colors font-bold text-[10px] flex items-center gap-1"
              title="Voltar para Planejamento de Férias"
            >
              <ChevronLeft size={14} />
              VOLTAR
            </button>
          )}
        </div>
      </div>

      {/* Área de Conteúdo */}
      <div className="flex-1 bg-white border border-slate-300 shadow-sm rounded-lg overflow-y-auto relative">
        {isLoading && (
          <div className="absolute inset-0 bg-white/80 z-10 flex items-center justify-center flex-col gap-2 text-slate-500">
            <Loader2 size={32} className="animate-spin text-blue-500" />
            <span>Carregando dados...</span>
          </div>
        )}

        {!isLoading && !rankingData && (
          <div className="flex items-center justify-center h-full text-slate-400 flex-col gap-4">
            <BarChart3 size={64} className="opacity-20" />
            <span className="text-xl font-light">Nenhum ranking salvo para este ano.</span>
            {canGenerate && <span className="text-sm">Clique em "Novo Ranking" para gerar.</span>}
          </div>
        )}

        {!isLoading && rankingData && filteredData.length === 0 && (
          <div className="flex items-center justify-center h-full text-slate-400 flex-col gap-4 p-4 text-center">
            <Filter size={64} className="opacity-20" />
            <span className="text-xl font-light">Nenhum empregado encontrado para o filtro selecionado.</span>
          </div>
        )}

        {!isLoading && rankingData && filteredData.length > 0 && (
          <div className="overflow-x-auto">
            <div className="bg-slate-50 border-b border-slate-200 p-2 text-center text-xs font-bold text-slate-500 uppercase tracking-wider sticky top-0 z-10">
              Ranking de {selectedYear}
              <span className="ml-2 text-blue-600 font-normal">
                — Corte: {parseDateStr(cutoffDate)?.toLocaleDateString('pt-BR')}
              </span>
              <span className="ml-2 text-blue-600 font-normal">
                — Válido para marcações entre {parseDateStr(markingStartDate)?.toLocaleDateString('pt-BR')} e {parseDateStr(markingEndDate)?.toLocaleDateString('pt-BR')}
              </span>
            </div>
            <table className="w-full text-left border-collapse">
              <thead className="bg-white text-slate-600 uppercase text-xs border-b border-slate-200 sticky top-8 z-10 shadow-sm">
                <tr>
                  <th className="p-3 font-bold w-16 text-center">
                    <button type="button" onClick={() => handleSort('rankPosition')} className="w-full inline-flex items-center justify-center gap-1 hover:text-blue-600 transition-colors">
                      <span>Posição</span>
                      {renderSortIcon('rankPosition')}
                    </button>
                  </th>
                  <th className="p-3 font-bold">
                    <button type="button" onClick={() => handleSort('employeeName')} className="w-full inline-flex items-center justify-start gap-1 hover:text-blue-600 transition-colors">
                      <span>Nome</span>
                      {renderSortIcon('employeeName')}
                    </button>
                  </th>
                  <th className="p-3 font-bold w-20 text-center">
                    <button type="button" onClick={() => handleSort('group')} className="w-full inline-flex items-center justify-center gap-1 hover:text-blue-600 transition-colors">
                      <span>Grupo</span>
                      {renderSortIcon('group')}
                    </button>
                  </th>
                  <th className="p-3 font-bold w-24 text-center">
                    <button type="button" onClick={() => handleSort('isBrigadista')} className="w-full inline-flex items-center justify-center gap-1 hover:text-blue-600 transition-colors">
                      <span>Brigadista</span>
                      {renderSortIcon('isBrigadista')}
                    </button>
                  </th>
                  <th className="p-3 font-bold w-24 text-center">
                    <button type="button" onClick={() => handleSort('futurePeriodsCount')} className="w-full inline-flex items-center justify-center gap-1 hover:text-blue-600 transition-colors">
                      <span>Marcações</span>
                      {renderSortIcon('futurePeriodsCount')}
                    </button>
                  </th>
                  <th className="p-3 font-bold w-24 text-center">
                    <button type="button" onClick={() => handleSort('totalDaysCounted')} className="w-full inline-flex items-center justify-center gap-1 hover:text-blue-600 transition-colors">
                      <span>Dias Comp.</span>
                      {renderSortIcon('totalDaysCounted')}
                    </button>
                  </th>
                  <th className="p-3 font-bold w-32 text-right">
                    <button type="button" onClick={() => handleSort('score')} className="w-full inline-flex items-center justify-end gap-1 hover:text-blue-600 transition-colors">
                      <span>Pontuação</span>
                      {renderSortIcon('score')}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedData.map((item, index) => {
                  let baseClass = 'bg-white';
                  if (index % 2 === 0) baseClass = 'bg-slate-100';
                  
                  const count = item.futurePeriodsCount || 0;
                  if (count === 0) baseClass = 'bg-red-50';
                  else if (count === 1) baseClass = 'bg-blue-50';
                  else if (count === 2) baseClass = 'bg-yellow-50';
                  else if (count >= 3) baseClass = 'bg-green-50';

                  return (
                    <tr
                      key={item.employeeId}
                      className={`border-b border-slate-100 ${baseClass} transition-colors`}
                    >
                      <td className="p-3 text-sm text-slate-700 font-bold text-center">
                        <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full ${item.rankPosition && item.rankPosition <= 3 ? 'bg-yellow-400 text-yellow-900' : 'bg-slate-200 text-slate-600'}`}>
                          {item.rankPosition}
                        </span>
                      </td>
                      <td className="p-3 text-sm text-slate-800 font-bold cursor-pointer hover:bg-blue-100/50" onClick={() => handleRowClick(item)}>
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full overflow-hidden bg-slate-200 flex-shrink-0 border border-slate-300">
                            <EmployeeAvatar
                              photoUrl={item.photoUrl}
                              name={item.employeeName}
                              className="w-full h-full"
                            />
                          </div>
                          <div className="flex flex-col leading-tight">
                            <span className="flex items-center gap-1.5">
                              {item.employeeName}
                              {/* Quem já constava no ranking e deixou de ser
                                  elegível segue listado, só sinalizado — ver
                                  `RankingResult.situacao`. */}
                              {item.situacao && (
                                <span
                                  className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[9px] font-bold uppercase tracking-wide"
                                  title={item.situacao === 'APOSENTADO'
                                    ? 'Aposentado — permanece no ranking porque já constava nele, mas não vai marcar férias no período.'
                                    : 'Inativo — permanece no ranking porque já constava nele, mas não vai marcar férias no período.'}
                                >
                                  {item.situacao}
                                </span>
                              )}
                            </span>
                            <span className="text-[9px] text-slate-500 font-mono font-normal uppercase">{item.matricula}</span>
                          </div>
                        </div>
                      </td>
                      <td className="p-3 text-sm text-slate-800 font-bold text-center">
                        <span className="px-2 py-1 rounded bg-slate-200 text-slate-700 text-xs">{item.group}</span>
                      </td>
                      <td className="p-3 text-sm text-slate-800 font-bold text-center">
                        {item.isBrigadista ? (
                          <span className="text-xs font-bold text-red-600 bg-red-100 px-2 py-1 rounded-full border border-red-200">SIM</span>
                        ) : (
                          <span className="text-xs text-slate-400">-</span>
                        )}
                      </td>
                      <td className="p-3 text-sm text-slate-800 font-bold text-center cursor-pointer hover:bg-blue-200/50" onClick={() => setSelectedEmployeeFuturePeriods(item)}>
                        <span className={`px-2 py-1 rounded-full text-[10px] font-bold shadow-sm ${
                          count === 0 ? 'bg-red-100 text-red-700 border border-red-200' : 
                          count === 1 ? 'bg-blue-100 text-blue-700 border border-blue-200' : 
                          count === 2 ? 'bg-yellow-100 text-yellow-700 border border-yellow-200' : 
                          'bg-green-100 text-green-700 border border-green-200'
                        }`}>
                          {count}
                        </span>
                      </td>
                      <td className="p-3 text-sm text-slate-800 font-mono font-bold text-center cursor-pointer hover:bg-blue-200/50" onClick={() => handleRowClick(item)}>
                        <span className="underline decoration-dotted decoration-slate-400 underline-offset-2">{item.totalDaysCounted || 0}</span>
                      </td>
                      <td className="p-3 text-sm text-slate-800 font-mono font-bold text-right text-base cursor-pointer hover:bg-blue-200/50" onClick={() => handleRowClick(item)}>
                        <span className="underline decoration-slate-400 decoration-dotted underline-offset-2">{item.score.toFixed(3)}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal de Detalhes */}
      {selectedEmployeeDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={() => setSelectedEmployeeDetails(null)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg border border-slate-200 overflow-hidden transform transition-all" onClick={e => e.stopPropagation()}>
            <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <div>
                <h3 className="font-bold text-lg text-slate-800">{selectedEmployeeDetails.employeeName}</h3>
                <p className="text-xs text-slate-500">Detalhamento do cálculo de pontuação</p>
              </div>
              <button onClick={() => setSelectedEmployeeDetails(null)} className="p-2 hover:bg-slate-200 rounded-full text-slate-500 transition-colors"><X size={20} /></button>
            </div>

            <div className="p-0 max-h-[60vh] overflow-y-auto">
              {selectedEmployeeDetails.details.length === 0 ? (
                <div className="p-8 text-center text-slate-500">
                  <p>Nenhum detalhe disponível (Ranking carregado do histórico).</p>
                  <p className="text-xs mt-2 text-slate-400">Não foi possível recalcular os detalhes (Empregado pode ter sido removido ou dados insuficientes).</p>
                </div>
              ) : (
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500 font-semibold sticky top-0">
                    <tr>
                      <th className="p-3 border-b border-slate-200">Período</th>
                      <th className="p-3 border-b border-slate-200 text-center">Dias</th>
                      <th className="p-3 border-b border-slate-200 text-right">Pontos</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedEmployeeDetails.details.map((detail, idx) => (
                      <tr key={idx} className={detail.period.includes('PENALIDADE') ? 'bg-red-50 text-red-700' : ''}>
                        <td className="p-3 font-mono text-xs">{detail.period}</td>
                        <td className="p-3 text-center">{detail.daysCounted}</td>
                        <td className="p-3 text-right font-mono font-bold">{detail.score.toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 font-bold text-slate-800 border-t border-slate-200">
                    <tr>
                      <td className="p-3 text-right" colSpan={2}>TOTAL</td>
                      <td className="p-3 text-right text-lg text-blue-600">{selectedEmployeeDetails.score.toFixed(3)}</td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-200 text-xs text-center text-slate-400">
              * Detalhes recalculados com base na data de corte original.
            </div>
          </div>
        </div>
      )}

      {/* Modal de Marcações Futuras */}
      {selectedEmployeeFuturePeriods && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={() => setSelectedEmployeeFuturePeriods(null)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg border border-slate-200 overflow-hidden transform transition-all" onClick={e => e.stopPropagation()}>
            <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <div>
                <h3 className="font-bold text-lg text-slate-800">{selectedEmployeeFuturePeriods.employeeName}</h3>
                <p className="text-xs text-slate-500">Férias marcadas para o ciclo vigente</p>
              </div>
              <button onClick={() => setSelectedEmployeeFuturePeriods(null)} className="p-2 hover:bg-slate-200 rounded-full text-slate-500 transition-colors"><X size={20} /></button>
            </div>

            <div className="p-0 max-h-[60vh] overflow-y-auto">
              {!selectedEmployeeFuturePeriods.futurePeriods || selectedEmployeeFuturePeriods.futurePeriods.length === 0 ? (
                <div className="p-8 text-center text-slate-500">
                  <p>Nenhuma marcação de férias para o período deste ranking.</p>
                </div>
              ) : (
                <table className="w-full text-sm text-left">
                  <thead className="bg-blue-50 text-xs uppercase text-blue-600 font-semibold sticky top-0">
                    <tr>
                      <th className="p-3 border-b border-blue-100">Início</th>
                      <th className="p-3 border-b border-blue-100">Fim</th>
                      <th className="p-3 border-b border-blue-100 text-center">Duração</th>
                      <th className="p-3 border-b border-blue-100 text-right">Pontuação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedEmployeeFuturePeriods.futurePeriods.map((period, idx) => {
                      const startDate = parseDateStr(period.startDate);
                      const endDate = period.endDate ? parseDateStr(period.endDate) : startDate;
                      
                      let duration = 0;
                      let periodScore = 0;
                      
                      if (startDate && endDate) {
                        const days: Date[] = [];
                        let curr = new Date(startDate);
                        while (curr <= endDate) {
                          days.push(new Date(curr));
                          curr.setDate(curr.getDate() + 1);
                        }
                        duration = days.length;
                        
                        // Mesmas regras congeladas que a tabela usa — senão a
                        // pontuação do modal divergiria da linha clicada.
                        const defaultScorePerDay = regrasExibidas.defaultScore;
                        const rankingDaysToConsider = regrasExibidas.rankingDays;
                        const divisor = rankingDaysToConsider / 2;
                        
                        days.forEach(day => {
                          const dayOfMonth = day.getDate();
                          const month = day.getMonth() + 1;
                          const rule = regrasExibidas.rules.find(r => {
                            const checkDate = new Date(2000, month - 1, dayOfMonth);
                            const ruleStart = new Date(2000, r.startMonth - 1, r.startDay);
                            const ruleEnd = new Date(2000, r.endMonth - 1, r.endDay);
                            if (ruleStart <= ruleEnd) return checkDate >= ruleStart && checkDate <= ruleEnd;
                            else return checkDate >= ruleStart || checkDate <= ruleEnd;
                          });
                          periodScore += rule ? rule.factor : defaultScorePerDay;
                        });
                        
                        periodScore = divisor > 0 ? periodScore / divisor : 0;
                      }

                      return (
                        <tr key={idx} className="hover:bg-blue-50 transition-colors">
                          <td className="p-3 font-mono text-xs text-slate-700">{startDate?.toLocaleDateString('pt-BR')}</td>
                          <td className="p-3 font-mono text-xs text-slate-700">{endDate?.toLocaleDateString('pt-BR')}</td>
                          <td className="p-3 text-center text-xs font-bold text-slate-700">{duration} dias</td>
                          <td className="p-3 text-right font-mono font-bold text-blue-600">{periodScore.toFixed(3)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-200 text-[10px] text-center text-slate-400">
              * Período de validade: {parseDateStr(markingStartDate)?.toLocaleDateString('pt-BR')} até {parseDateStr(markingEndDate)?.toLocaleDateString('pt-BR')}
            </div>
          </div>
        </div>
      )}

      {/* Modal de Regras Informativas */}
      {isRulesModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={() => setIsRulesModalOpen(false)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl border border-slate-200 overflow-hidden transform transition-all" onClick={e => e.stopPropagation()}>
            <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-blue-600 text-white">
              <div className="flex items-center gap-2">
                <Info size={20} />
                <h3 className="font-bold text-lg">Regras do Ranking de Férias</h3>
              </div>
              <button onClick={() => setIsRulesModalOpen(false)} className="p-2 hover:bg-white/20 rounded-full transition-colors"><X size={20} /></button>
            </div>

            <div className="p-6 overflow-y-auto max-h-[80vh] space-y-6">
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-5 space-y-3">
                <h4 className="font-bold text-blue-800 uppercase tracking-wider text-sm border-b border-blue-200 pb-2">Diretrizes Gerais</h4>
                <ul className="space-y-3 text-sm text-blue-900">
                  <li className="flex gap-2">
                    <span className="text-blue-500 font-bold">•</span>
                    <p><strong>Critério de Pontuação:</strong> Soma dos pesos dos últimos {generalSettings.rankingDays || 60} dias de férias anteriores à data de corte.</p>
                  </li>
                  <li className="flex gap-2">
                    <span className="text-blue-500 font-bold">•</span>
                    <p><strong>Desempate:</strong> Brigadistas de emergência têm prioridade em caso de empate na pontuação. Se persistir, o desempate é por ordem alfabética.</p>
                  </li>
                  <li className="flex gap-2">
                    <span className="text-blue-500 font-bold">•</span>
                    <p><strong>Validade:</strong> O ranking é válido para as férias que iniciam dentro do período de marcação definido na sua criação.</p>
                  </li>
                </ul>
              </div>

              <div className="space-y-3">
                <h4 className="font-bold text-slate-700 uppercase tracking-wider text-sm border-b border-slate-200 pb-2">Regras de Pontuação (Configuradas)</h4>
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 text-slate-500 text-xs uppercase font-semibold">
                      <tr>
                        <th className="p-3">Descrição</th>
                        <th className="p-3 text-center">Período</th>
                        <th className="p-3 text-right">Peso</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      <tr>
                        <td className="p-3 italic">Regra Geral (Demais dias)</td>
                        <td className="p-3 text-center text-slate-500">Todos os dias fora dos períodos abaixo</td>
                        <td className="p-3 text-right font-bold text-blue-600">{regrasExibidas.defaultScore}</td>
                      </tr>
                      {/* As regras DESTE ranking, não as vigentes: exibir as
                          atuais ao lado de uma pontuação calculada com as
                          congeladas explicaria a tabela errado.
                          `[...]` antes do sort porque `.sort()` ordena no
                          lugar — sem a cópia, isto reordenava o array da prop. */}
                      {[...regrasExibidas.rules].sort((a, b) => a.startMonth - b.startMonth || a.startDay - b.startDay).map((rule, idx) => (
                        <tr key={idx}>
                          <td className="p-3">{rule.description}</td>
                          <td className="p-3 text-center text-slate-600 font-mono text-xs">
                            {rule.startDay.toString().padStart(2, '0')}/{rule.startMonth.toString().padStart(2, '0')} a {rule.endDay.toString().padStart(2, '0')}/{rule.endMonth.toString().padStart(2, '0')}
                          </td>
                          <td className="p-3 text-right font-bold text-blue-600">{rule.factor}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-xs text-amber-800">
                <p className="font-bold mb-1">Sobre a Pontuação de Penalidade:</p>
                <p>Caso o empregado não tenha cadastrado todos os dias de férias utilizados no cálculo do ranking, será utilizado o valor de pontuação máximo das regras cadastradas para os dias restantes.</p>
              </div>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button 
                onClick={() => setIsRulesModalOpen(false)}
                className="bg-slate-800 hover:bg-slate-900 text-white px-6 py-2 rounded-lg font-bold text-sm transition-colors shadow-sm"
              >
                ENTENDI
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Novo Ranking */}
      {isNewRankingModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={() => setIsNewRankingModalOpen(false)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md border border-slate-200 overflow-hidden transform transition-all" onClick={e => e.stopPropagation()}>
            <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="font-bold text-lg text-slate-800">Gerar Novo Ranking</h3>
              <button onClick={() => setIsNewRankingModalOpen(false)} className="p-2 hover:bg-slate-200 rounded-full text-slate-500 transition-colors"><X size={20} /></button>
            </div>

            <div className="p-6 flex flex-col gap-4">
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 text-xs text-blue-800 space-y-2">
                <p className="font-bold border-b border-blue-200 pb-1 mb-2 uppercase tracking-wider">Regras do Ranking de Férias</p>
                <ul className="list-disc pl-4 space-y-1">
                  <li><strong>Critério de Pontuação:</strong> Soma dos pesos dos últimos {generalSettings.rankingDays || 60} dias de férias anteriores à data de corte.</li>
                  <li><strong>Desempate:</strong> Brigadistas de emergência têm prioridade em caso de empate na pontuação. Se persistir, o desempate é por ordem alfabética.</li>
                  <li><strong>Validade:</strong> O ranking é válido para as férias que iniciam dentro do período de marcação definido abaixo.</li>
                </ul>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">Data de Corte</label>
                <input
                  type="date"
                  value={newRankingCutoffDate}
                  onChange={e => setNewRankingCutoffDate(e.target.value)}
                  className="w-full border border-slate-300 rounded p-2 text-sm"
                />
                <p className="text-xs text-slate-500 mt-1">Data limite para o cálculo das férias.</p>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">Data Inicial de Marcação</label>
                <input
                  type="date"
                  value={newRankingMarkingStartDate}
                  onChange={e => setNewRankingMarkingStartDate(e.target.value)}
                  className="w-full border border-slate-300 rounded p-2 text-sm"
                />
                <p className="text-xs text-slate-500 mt-1">Primeira data permitida para iniciar férias neste ranking.</p>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">Data Final de Marcação</label>
                <input
                  type="date"
                  value={newRankingMarkingEndDate}
                  onChange={e => setNewRankingMarkingEndDate(e.target.value)}
                  className="w-full border border-slate-300 rounded p-2 text-sm"
                />
                <p className="text-xs text-slate-500 mt-1">Última data permitida para iniciar férias neste ranking.</p>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">Ano de Referência</label>
                <input
                  type="number"
                  min={2000}
                  max={2100}
                  value={newRankingYear}
                  readOnly
                  className="w-full border border-slate-300 rounded p-2 text-sm bg-slate-50 text-slate-500 cursor-not-allowed"
                />
                <p className="text-xs text-slate-500 mt-1">Definido automaticamente pelo ano da data de corte.</p>
              </div>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                onClick={() => setIsNewRankingModalOpen(false)}
                className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-200 rounded transition-colors"
              >
                Cancelar
              </button>
              <button
                onClick={handleGenerateAndSave}
                disabled={isGenerating}
                className="px-4 py-2 text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 rounded shadow-sm flex items-center gap-2 transition-colors disabled:bg-blue-400"
              >
                {isGenerating ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                Gerar Ranking
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RankingView;
