/**
 * App GP Pessoal hospedado numa página do SharePoint (bundle no Script Editor,
 * dentro de um Shadow DOM). Identidade por SSO; trava de edição via List
 * (`GPEdicao`); dados num arquivo de biblioteca. Reutiliza o banco em memória e
 * as telas reais (Diário/Férias/Estatísticas/Perfil) do app offline.
 *
 * Vínculo usuário↔empregado é manual (feito depois); por ora o ADMIN é quem é
 * admin do site, e os demais entram em leitura.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, PencilLine, LogOut, Lock, Loader2, Upload, RefreshCw, UsersRound, Maximize2, Minimize2, Settings, UserCog, ChevronDown } from 'lucide-react';
import { useEmployees, EMPLOYEES_QUERY_KEY } from '../../hooks/useEmployees';
import { useProficiencyData, attachProficiency, PROFICIENCY_QUERY_KEY } from '../../hooks/useProficiency';
import { getPhttVigente, getPhtVigente } from '../../utils/scheduleUtils';
import { getTodayLocal } from '../../utils/dateUtils';
import { getSectorSystemIds } from '../../utils/uuidUtils';
import { Employee, ShiftGroupConfig, WorkStation, UserRole } from '../../types';
import { hasPermission, Permission, ROLE_LABELS } from '../../utils/permissions';
import { MetaPessoal } from '../snapshot';
import { PerfilPessoal } from '../PerfilPessoal';
import { DiarioReal } from '../DiarioReal';
import { FeriasReal } from '../FeriasReal';
import { EstatisticasReal } from '../EstatisticasReal';
import { useTrava, EstadoEdicao } from '../useTrava';
import { persistirEmpregados } from '../edicao';
import { definirUsuarioAuditoria } from '../auditoria';
import { SharePointClient, UsuarioSP } from './sharepointClient';
import { armazemSharePoint } from './armazemSharePoint';
import { carregarDados, salvarDados, importarSeed, criarSetorDoZero, carregarAuditoria, salvarAuditoria } from './dadosSharePoint';
import { resolverPapel, Vinculo, chaveLogin } from './acessosSharePoint';
import { GerenciarUsuarios } from './GerenciarUsuarios';
import { ConfiguracoesReal } from './ConfiguracoesReal';
import { ReforcosReal } from './ReforcosReal';
import { DraftReal } from './DraftReal';
import { ParadaReal } from './ParadaReal';
import { ProficienciaReal } from './ProficienciaReal';
import { RegistrosReal } from './RegistrosReal';

function mmss(seg: number): string { const m = Math.floor(seg / 60), s = seg % 60; return `${m}:${String(s).padStart(2, '0')}`; }

/** Dropdown de simulação de perfil (nativo <select> falha no Shadow DOM do SharePoint). */
const SeletorSimulacao: React.FC<{ valor: UserRole | null; opcoes: UserRole[]; aoEscolher: (v: UserRole | null) => void; escuro: boolean }> = ({ valor, opcoes, aoEscolher, escuro }) => {
  const [aberto, setAberto] = useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: Event) => { const p = (e as Event & { composedPath?: () => EventTarget[] }).composedPath?.() ?? []; if (ref.current && !p.includes(ref.current)) setAberto(false); };
    document.addEventListener('pointerdown', fora, true);
    return () => document.removeEventListener('pointerdown', fora, true);
  }, [aberto]);
  const rotulo = valor ? `Simulando: ${ROLE_LABELS[valor] ?? valor}` : 'Simular perfil';
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setAberto(a => !a)} className={`text-xs font-bold rounded-full px-2 py-1 flex items-center gap-1 ${valor ? 'bg-amber-950 text-amber-50' : (escuro ? 'bg-amber-950/10 text-amber-950' : 'bg-white/20 text-white hover:bg-white/30')}`}>
        <UserCog size={13} /> <span className="truncate max-w-[120px]">{rotulo}</span> <ChevronDown size={12} />
      </button>
      {aberto && (
        <div className="absolute right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-xl z-[1000] min-w-[170px] py-1">
          <button onClick={() => { aoEscolher(null); setAberto(false); }} className={`w-full text-left text-sm px-3 py-1.5 hover:bg-emerald-50 ${!valor ? 'font-bold text-emerald-800' : 'text-slate-700'}`}>Meu perfil</button>
          {opcoes.map(p => (
            <button key={p} onClick={() => { aoEscolher(p); setAberto(false); }} className={`w-full text-left text-sm px-3 py-1.5 hover:bg-emerald-50 ${valor === p ? 'font-bold text-emerald-800' : 'text-slate-700'}`}>{ROLE_LABELS[p] ?? p}</button>
          ))}
        </div>
      )}
    </div>
  );
};

function configDe(meta: MetaPessoal) {
  return {
    shiftGroups: (meta.config?.shiftGroups ?? []) as ShiftGroupConfig[],
    workStations: (meta.config?.workStations ?? []) as WorkStation[],
    adminStations: (meta.config?.adminStations ?? []) as WorkStation[],
  };
}
function grupoVigente(emp: Employee, hoje: string): string {
  const r = getPhttVigente(emp.history.records, hoje) ?? getPhtVigente(emp.history.records, hoje);
  return r?.value ?? '—';
}
function ehSystem(emp: Employee, setorId: string): boolean {
  return emp.id === getSectorSystemIds(setorId).EMPLOYEE_SYSTEM || emp.name === 'SYSTEM' || emp.shortName === 'SYS' || emp.shortName === 'SYSTEM';
}

/* ---------------- App interno (dados já carregados) ---------------- */

const ListaSP: React.FC<{ sp: SharePointClient; meta: MetaPessoal; usuario: UsuarioSP; acesso: Vinculo }> = ({ sp, meta, usuario, acesso }) => {
  const { data: rawEmpregados = [], isLoading } = useEmployees(meta.setorId);
  const { data: prof } = useProficiencyData(meta.setorId);
  const empregados = useMemo(() => attachProficiency(rawEmpregados, prof), [rawEmpregados, prof]);
  const hoje = getTodayLocal();
  const qc = useQueryClient();
  const [busca, setBusca] = useState('');
  const [selecionadoId, setSelecionadoId] = useState<string | null>(null);
  const [aba, setAba] = useState<'pessoal' | 'diario' | 'ferias' | 'estatisticas' | 'reforcos' | 'draft' | 'parada' | 'proficiencia' | 'registros'>('pessoal');
  const [verUsuarios, setVerUsuarios] = useState(false);
  const [verConfig, setVerConfig] = useState(false);
  const [perfilSimulado, setPerfilSimulado] = useState<UserRole | null>(null);
  const [grupoReforco, setGrupoReforco] = useState<string | undefined>(undefined);
  const [criandoEmp, setCriandoEmp] = useState(false);
  const [nomeEmp, setNomeEmp] = useState('');
  const [chaveEmp, setChaveEmp] = useState('');
  const [matEmp, setMatEmp] = useState('');
  const [salvandoEmp, setSalvandoEmp] = useState(false);

  // Tela cheia: move o host do app para o body e cobre a viewport (fixed) —
  // assim ocupa a tela toda, por cima da moldura do SharePoint. Mover para o
  // body evita que um transform de ancestral quebre o position:fixed.
  const [tela, setTela] = useState(false);
  const restaurarTela = React.useRef<{ parent: Node; next: Node | null } | null>(null);
  const entrarTela = () => {
    const host = document.getElementById('gp-pessoal-root');
    if (!host || !host.parentNode) return;
    restaurarTela.current = { parent: host.parentNode, next: host.nextSibling };
    document.body.appendChild(host);
    host.setAttribute('style', 'position:fixed;inset:0;z-index:2147483000;background:#f1f5f9;overflow:auto');
    setTela(true);
  };
  const sairTela = () => {
    const host = document.getElementById('gp-pessoal-root');
    if (host) host.removeAttribute('style');
    const r = restaurarTela.current;
    if (host && r) { r.parent.insertBefore(host, r.next); restaurarTela.current = null; }
    setTela(false);
  };
  useEffect(() => {
    if (!tela) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') sairTela(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tela]);

  // Papel REAL resolvido pela List GPUsuarios (CONVIDADO entra como leitura).
  const ehConvidado = acesso.papel === 'CONVIDADO';
  const roleReal: UserRole = ehConvidado ? UserRole.EMPREGADO : (acesso.papel as UserRole);
  // Simulação de perfil (só ADMIN/GERENTE reais): troca o papel EFETIVO para
  // conferir o que cada perfil enxerga. Não altera o acesso real aos dados.
  const podeSimular = !ehConvidado && (roleReal === UserRole.ADMIN || roleReal === UserRole.GERENTE);
  const role: UserRole = (podeSimular && perfilSimulado) ? perfilSimulado : roleReal;
  const simulando = podeSimular && !!perfilSimulado && perfilSimulado !== roleReal;
  const ehAdmin = role === UserRole.ADMIN;
  const podeEditar = !ehConvidado && hasPermission(role, Permission.MANAGE_EMPLOYEES_RECORDS);
  const papelLabel = ehConvidado ? 'Convidado' : (ROLE_LABELS[role] ?? role);
  const usuarioId = usuario.upn || usuario.loginName;
  const fotoUrl = `${sp.web}/_layouts/15/userphoto.aspx?size=M&accountname=${encodeURIComponent(usuario.email || usuario.upn || usuario.loginName)}`;
  // Perfis simuláveis: de GERENTE para baixo.
  const PERFIS_SIMULAVEIS: UserRole[] = [UserRole.GERENTE, UserRole.COORDENADOR, UserRole.SUPERVISOR, UserRole.FACILITADOR, UserRole.EMPREGADO];

  const armazem = useMemo(() => armazemSharePoint(sp), [sp]);
  const edicao = useTrava(armazem, usuarioId, usuario.title);

  // Auditoria: quem assina as alterações é o usuário logado (SSO).
  useEffect(() => { definirUsuarioAuditoria(usuarioId, usuario.title); }, [usuarioId, usuario.title]);

  const aoAlterar = () => {
    void qc.invalidateQueries({ queryKey: EMPLOYEES_QUERY_KEY });
    void qc.invalidateQueries({ queryKey: PROFICIENCY_QUERY_KEY });
    if (edicao.souEditor) { void salvarDados(sp, meta); void salvarAuditoria(sp); }
  };
  // Persistência PURA (sem invalidar): a Proficiência ouve as invalidações de
  // 'proficiency'/'employees' e grava — usar aoAlterar aqui daria laço.
  const aoPersistirBiblioteca = () => { if (edicao.souEditor) { void salvarDados(sp, meta); void salvarAuditoria(sp); } };

  // Visualizador: relê o arquivo da biblioteca (sem cache) e, quando muda,
  // invalida tudo e BUMPA a versão — isso remonta as telas que leem o banco em
  // memória direto (DiarioReal/Estatísticas leem as alocações só na montagem).
  const [versaoDados, setVersaoDados] = useState(0);
  const [atualizando, setAtualizando] = useState(false);
  const ultimaLeitura = React.useRef<string>('');
  const puxarDados = React.useCallback(async (manual = false) => {
    if (manual) setAtualizando(true);
    try {
      const txt = await sp.baixarArquivo(`${sp.caminhoServidor}/SiteAssets/gp-pessoal-dados.json`);
      if (!txt) return;
      if (txt !== ultimaLeitura.current) {
        ultimaLeitura.current = txt;
        const { importarSnapshot } = await import('../snapshot');
        await importarSnapshot(JSON.parse(txt));
        await carregarAuditoria(sp);
        await qc.invalidateQueries();
        setVersaoDados(v => v + 1);
      }
    } catch { /* próximo ciclo */ }
    finally { if (manual) setAtualizando(false); }
  }, [sp, qc]);

  useEffect(() => {
    if (edicao.souEditor) return; // o editor é a fonte; não sobrescreve as edições dele
    const id = setInterval(() => void puxarDados(), 15000);
    const aoFoco = () => void puxarDados();
    window.addEventListener('focus', aoFoco);
    void puxarDados();
    return () => { clearInterval(id); window.removeEventListener('focus', aoFoco); };
  }, [edicao.souEditor, puxarDados]);

  const config = useMemo(() => configDe(meta), [meta]);
  const empregadosVisiveis = useMemo(() => empregados.filter(e => !ehSystem(e, meta.setorId)), [empregados, meta.setorId]);
  // Em simulação, é só conferência de visibilidade: nunca editar como outro perfil.
  const souEditor = !simulando && edicao.souEditor && podeEditar;

  // Visibilidade das abas pela permissão do PAPEL EFETIVO (real ou simulado),
  // sempre contra o setor carregado. É a matriz que o setor configurou
  // (permissions_config) — ou o padrão do papel sem linha.
  const sid = meta.setorId;
  const permAba: Record<string, boolean> = {
    pessoal: hasPermission(role, Permission.VIEW_EMPLOYEES, sid),
    diario: hasPermission(role, Permission.VIEW_SCHEDULE, sid),
    reforcos: hasPermission(role, Permission.VIEW_SCHEDULE, sid),
    draft: hasPermission(role, Permission.VIEW_DRAFT, sid),
    parada: souEditor && hasPermission(role, Permission.MANAGE_SCHEDULE, sid),
    proficiencia: hasPermission(role, Permission.VIEW_PROFICIENCY_MAP, sid),
    registros: hasPermission(role, Permission.VIEW_RECORDS, sid),
    ferias: hasPermission(role, Permission.VIEW_SCHEDULE, sid),
    estatisticas: hasPermission(role, Permission.VIEW_STATISTICS, sid),
  };
  const ABAS_NAV = [
    ['pessoal', 'Pessoal'], ['diario', 'Diário'], ['draft', 'Draft'],
    ['parada', 'Parada'], ['registros', 'Registros'], ['proficiencia', 'Proficiência'],
    ['ferias', 'Férias'], ['estatisticas', 'Estatísticas'],
  ] as const;
  const navVisiveis = ABAS_NAV.filter(([k]) => permAba[k]);
  // Se a aba atual não é permitida (ex.: trocou de perfil simulado), cai na 1ª visível.
  const abaAtual = permAba[aba] ? aba : (navVisiveis[0]?.[0] ?? 'pessoal');

  if (isLoading) return <div className="min-h-[80vh] bg-slate-100 flex items-center justify-center text-slate-400">Carregando…</div>;

  const selecionado = empregados.find(e => e.id === selecionadoId) ?? null;
  // Subtela (Usuários / Configurações / Perfil): ocupa a ÁREA DE CONTEÚDO, abaixo
  // da barra superior — que fica sempre visível. Cada uma tem seu próprio "Voltar".
  const subView = (verUsuarios && ehAdmin)
    ? <GerenciarUsuarios sp={sp} empregados={empregadosVisiveis} meuLogin={chaveLogin(usuario.email || usuario.upn)} onVoltar={() => setVerUsuarios(false)} />
    : (verConfig && souEditor)
      ? <ConfiguracoesReal meta={meta} empregados={empregados} usuario={{ id: usuarioId, name: usuario.title, role }} aoAlterar={aoAlterar} aoVoltar={() => setVerConfig(false)} />
      : (aba === 'pessoal' && selecionado)
        ? <PerfilPessoal employee={selecionado} config={config} souEditor={souEditor} avaliadorNome={usuario.title} aoAlterar={aoAlterar} aoVoltar={() => setSelecionadoId(null)} />
        : null;

  const filtrados = empregadosVisiveis.filter(e => e.name.toLowerCase().includes(busca.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  // Fora do modo edição, as telas recebem papel EMPREGADO (só visualiza) — como
  // o app online faz no modo offline. No modo edição (trava), volta o papel real.
  const roleEfetivo = souEditor ? role : UserRole.EMPREGADO;
  const usuarioParaAbas = { id: usuarioId, name: usuario.title, role: roleEfetivo };

  const criarEmpregado = async () => {
    const nome = nomeEmp.trim();
    if (!nome) return;
    setSalvandoEmp(true);
    try {
      const novo: Employee = {
        id: crypto.randomUUID(), sectorId: meta.setorId, name: nome.toUpperCase(),
        shortName: (chaveEmp.trim() || nome.split(' ')[0]).toUpperCase(),
        key: chaveEmp.trim(), matricula: matEmp.trim(), status: 'ACTIVE', isSupport: false,
        history: { absences: [], swaps: [], reinforcements: [], records: [] },
      };
      await persistirEmpregados([novo]);
      aoAlterar();
      setCriandoEmp(false); setNomeEmp(''); setChaveEmp(''); setMatEmp('');
      setSelecionadoId(novo.id);
    } finally { setSalvandoEmp(false); }
  };

  const btnIcone = `p-1 rounded disabled:opacity-50 ${souEditor ? 'hover:bg-amber-950/10' : 'hover:bg-white/10'}`;
  return (
    <div className="h-screen flex flex-col bg-slate-100 overflow-hidden">
      <div className="shrink-0">
        <header className={`px-4 py-2 transition-colors ${souEditor ? 'bg-amber-400 text-amber-950' : 'bg-[#007f3f] text-white'}`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <img src={fotoUrl} alt="" onError={e => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }} className="w-9 h-9 rounded-full object-cover bg-white/30 shrink-0" />
              <div className="min-w-0">
                <h1 className="font-bold leading-tight truncate text-[15px]">GP Pessoal — {meta.setorNome}</h1>
                <p className={`text-[11px] truncate ${souEditor ? 'text-amber-900/80' : 'text-white/70'}`}>
                  {usuario.title} · {papelLabel}{souEditor ? ` · edição expira em ${mmss(edicao.segundosAteExpirar)}` : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {souEditor ? (
                <button onClick={() => void edicao.sairEdicao()} className="text-xs font-bold px-2.5 py-1 rounded-full bg-amber-950 text-amber-50 hover:bg-black flex items-center gap-1"><LogOut size={13} /> Sair da edição</button>
              ) : edicao.estado === 'de-outro' ? (
                <span className="text-xs font-bold px-2 py-1 rounded-full bg-white/20 flex items-center gap-1" title={`Expira em ${mmss(edicao.segundosAteExpirar)}`}><Lock size={13} /> {edicao.trava?.editorNome || 'Alguém'} editando ({mmss(edicao.segundosAteExpirar)})</span>
              ) : podeEditar ? (
                <button onClick={() => void edicao.entrarEdicao()} className="text-xs font-bold px-2 py-1 rounded-full bg-white text-[#007f3f] hover:bg-white/90 flex items-center gap-1"><PencilLine size={13} /> {edicao.estado === 'expirada' ? 'Assumir edição' : 'Editar'}</button>
              ) : null}
              {podeSimular && <SeletorSimulacao valor={perfilSimulado} opcoes={PERFIS_SIMULAVEIS} aoEscolher={setPerfilSimulado} escuro={souEditor} />}
              {!souEditor && <button title="Atualizar (buscar mudanças)" onClick={() => void puxarDados(true)} disabled={atualizando} className={btnIcone}><RefreshCw size={16} className={atualizando ? 'animate-spin' : ''} /></button>}
              {souEditor && <button title="Configurações do setor" onClick={() => setVerConfig(true)} className={btnIcone}><Settings size={16} /></button>}
              {ehAdmin && <button title="Usuários e acesso" onClick={() => setVerUsuarios(true)} className={btnIcone}><UsersRound size={16} /></button>}
              <button title={tela ? 'Sair da tela cheia (Esc)' : 'Tela cheia'} onClick={() => (tela ? sairTela() : entrarTela())} className={btnIcone}>{tela ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
            </div>
          </div>
        </header>

        {!subView && (
          <nav className="bg-white border-b border-slate-200 flex text-sm font-bold overflow-x-auto">
            {navVisiveis.map(([k, rotulo]) => (
              <button key={k} onClick={() => setAba(k)} className={`flex-1 min-w-fit px-3 py-2.5 whitespace-nowrap ${abaAtual === k ? 'text-[#007f3f] border-b-2 border-[#007f3f]' : 'text-slate-400'}`}>{rotulo}</button>
            ))}
          </nav>
        )}
      </div>

      <div className="flex-1 overflow-y-auto min-h-0">
      {subView ? subView : abaAtual === 'diario' ? (
        <DiarioReal key={versaoDados} setorId={meta.setorId} setorNome={meta.setorNome} empregados={empregados} usuario={usuarioParaAbas} extraHolidays={meta.extraHolidays ?? []} souEditor={souEditor} aoAlterar={aoAlterar} aoAbrirReforcos={(g) => { setGrupoReforco(g); setAba('reforcos'); }} />
      ) : abaAtual === 'reforcos' ? (
        <ReforcosReal key={versaoDados} setorId={meta.setorId} setorNome={meta.setorNome} empregados={empregados} usuario={usuarioParaAbas} extraHolidays={meta.extraHolidays ?? []} souEditor={souEditor} aoAlterar={aoAlterar} grupoInicial={grupoReforco} aoVoltar={() => setAba('diario')} aoIrParaData={() => setAba('diario')} />
      ) : abaAtual === 'draft' ? (
        <DraftReal key={versaoDados} setorId={meta.setorId} empregados={empregados} aoAbrirPerfil={(id) => { setAba('pessoal'); setSelecionadoId(id); }} />
      ) : abaAtual === 'parada' ? (
        <ParadaReal key={versaoDados} setorId={meta.setorId} setorNome={meta.setorNome} empregados={empregados} usuario={usuarioParaAbas} extraHolidays={meta.extraHolidays ?? []} souEditor={souEditor} aoAlterar={aoAlterar} aoVoltar={() => setAba('diario')} />
      ) : abaAtual === 'proficiencia' ? (
        <ProficienciaReal key={versaoDados} setorId={meta.setorId} setorNome={meta.setorNome} empregados={empregados} assessorNome={usuario.title}
          canEdit={souEditor && hasPermission(role, Permission.EDIT_PROFICIENCY, sid)}
          canManageHistory={souEditor && hasPermission(role, Permission.MANAGE_PROFICIENCY_HISTORY, sid)}
          aoAbrirPerfil={(id) => { setAba('pessoal'); setSelecionadoId(id); }} aoPersistir={aoPersistirBiblioteca} />
      ) : abaAtual === 'registros' ? (
        <RegistrosReal key={versaoDados} setorId={meta.setorId} setorNome={meta.setorNome} empregados={empregados} usuario={usuarioParaAbas} extraHolidays={meta.extraHolidays ?? []} souEditor={souEditor} aoAlterar={aoAlterar} aoAbrirPerfil={(id) => { setAba('pessoal'); setSelecionadoId(id); }} />
      ) : abaAtual === 'ferias' ? (
        <FeriasReal key={versaoDados} setorId={meta.setorId} setorNome={meta.setorNome} empregados={empregados} usuario={usuarioParaAbas} extraHolidays={meta.extraHolidays ?? []} souEditor={souEditor} aoAlterar={aoAlterar} />
      ) : abaAtual === 'estatisticas' ? (
        <EstatisticasReal key={versaoDados} setorId={meta.setorId} setorNome={meta.setorNome} empregados={empregados} usuario={usuarioParaAbas} extraHolidays={meta.extraHolidays ?? []} />
      ) : (
        <div className="p-4 max-w-3xl mx-auto">
          <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por nome…" className="w-full p-2 border border-slate-200 rounded-lg mb-3 outline-none focus:ring-2 focus:ring-[#007f3f]" />
          {souEditor && (
            criandoEmp ? (
              <div className="bg-white border border-slate-200 rounded-lg p-3 mb-3 space-y-2">
                <p className="text-sm font-bold text-slate-700">Novo empregado</p>
                <input value={nomeEmp} onChange={e => setNomeEmp(e.target.value)} placeholder="Nome" className="w-full p-2 border border-slate-200 rounded text-sm outline-none focus:ring-2 focus:ring-[#007f3f]" />
                <div className="flex gap-2">
                  <input value={chaveEmp} onChange={e => setChaveEmp(e.target.value)} placeholder="Chave (opcional)" className="flex-1 p-2 border border-slate-200 rounded text-sm outline-none focus:ring-2 focus:ring-[#007f3f]" />
                  <input value={matEmp} onChange={e => setMatEmp(e.target.value)} placeholder="Matrícula (opcional)" className="flex-1 p-2 border border-slate-200 rounded text-sm outline-none focus:ring-2 focus:ring-[#007f3f]" />
                </div>
                <div className="flex gap-2">
                  <button onClick={() => void criarEmpregado()} disabled={salvandoEmp || !nomeEmp.trim()} className="flex-1 bg-[#007f3f] text-white font-bold py-2 rounded text-sm disabled:opacity-60">{salvandoEmp ? 'Criando…' : 'Criar e abrir perfil'}</button>
                  <button onClick={() => { setCriandoEmp(false); setNomeEmp(''); setChaveEmp(''); setMatEmp(''); }} className="px-3 py-2 rounded text-sm font-bold text-slate-500 bg-slate-100">Cancelar</button>
                </div>
                <p className="text-[11px] text-slate-400">Depois de criar, defina o grupo (PHT/PHTT) e os conhecimentos no perfil para a pessoa entrar na escala.</p>
              </div>
            ) : (
              <button onClick={() => setCriandoEmp(true)} className="w-full mb-3 flex items-center justify-center gap-1 text-sm font-bold text-[#007f3f] border-2 border-dashed border-[#007f3f]/40 rounded-lg py-2 hover:bg-emerald-50">+ Novo empregado</button>
            )
          )}
          <p className="text-xs text-slate-500 mb-2">{filtrados.length} pessoa(s)</p>
          <ul className="space-y-1">
            {filtrados.map(emp => (
              <li key={emp.id}>
                <button type="button" onClick={() => setSelecionadoId(emp.id)} className="w-full text-left bg-white rounded-lg px-3 py-2 flex items-center justify-between shadow-sm hover:bg-slate-50 transition-colors">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-800 truncate">{emp.name}</p>
                    <p className="text-xs text-slate-400">chave {emp.key || '—'} · {emp.history.records.length} registro(s)</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-bold bg-slate-100 text-slate-700 rounded px-2 py-0.5">{grupoVigente(emp, hoje)}</span>
                    {emp.status === 'INACTIVE' ? <span className="text-[10px] font-bold text-red-600 bg-red-50 rounded px-1.5 py-0.5">INATIVO</span> : <ShieldCheck size={16} className="text-[#007f3f]" />}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      </div>
    </div>
  );
};

/* ---------------- Bootstrap (SSO + carregar dados) ---------------- */

export const AppSharePoint: React.FC = () => {
  const [sp] = useState(() => new SharePointClient());
  const [usuario, setUsuario] = useState<UsuarioSP | null>(null);
  const [acesso, setAcesso] = useState<Vinculo | null>(null);
  const [meta, setMeta] = useState<MetaPessoal | null>(null);
  const [fase, setFase] = useState<'carregando' | 'sem-dados' | 'pronto' | 'erro'>('carregando');
  const [erro, setErro] = useState('');
  const [importando, setImportando] = useState(false);
  const [nomeNovo, setNomeNovo] = useState('');
  const [criando, setCriando] = useState(false);

  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const u = await sp.currentUser();
        if (!vivo) return;
        setUsuario(u);
        const ac = await resolverPapel(sp, u.email || u.upn || u.loginName, u.isSiteAdmin);
        if (!vivo) return;
        setAcesso(ac);
        const m = await carregarDados(sp);
        if (!vivo) return;
        if (m) { await carregarAuditoria(sp); if (!vivo) return; setMeta(m); setFase('pronto'); }
        else setFase('sem-dados');
      } catch (e) {
        if (!vivo) return;
        setErro(e instanceof Error ? e.message : String(e));
        setFase('erro');
      }
    })();
    return () => { vivo = false; };
  }, [sp]);

  const aoImportarSeed = async (arquivo: File) => {
    setImportando(true); setErro('');
    try {
      const m = await importarSeed(sp, await arquivo.text());
      setMeta(m); setFase('pronto');
    } catch (e) {
      setErro('Falha ao importar: ' + (e instanceof Error ? e.message : String(e)));
    } finally { setImportando(false); }
  };

  const aoCriarDoZero = async () => {
    const nome = nomeNovo.trim();
    if (!nome) { setErro('Informe o nome do setor.'); return; }
    setCriando(true); setErro('');
    try {
      const m = await criarSetorDoZero(sp, nome);
      setMeta(m); setFase('pronto');
    } catch (e) {
      setErro('Falha ao criar: ' + (e instanceof Error ? e.message : String(e)));
    } finally { setCriando(false); }
  };

  const Moldura: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="min-h-[60vh] flex items-center justify-center p-4 bg-slate-100">
      <div className="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full text-center">
        <div className="w-16 h-16 rounded-full bg-[#007f3f] flex items-center justify-center mx-auto mb-4"><RefreshCw className="text-white" size={28} /></div>
        <h1 className="text-xl font-bold text-slate-800 mb-1">GP Pessoal</h1>
        {children}
        {erro && <p className="text-xs text-red-600 font-bold mt-4 bg-red-50 border border-red-200 rounded p-2">{erro}</p>}
      </div>
    </div>
  );

  if (fase === 'carregando') return <Moldura><p className="text-sm text-slate-400 mt-6 flex items-center justify-center gap-2"><Loader2 className="animate-spin" size={16} /> Carregando…</p></Moldura>;
  if (fase === 'erro') return <Moldura><p className="text-sm text-slate-500 mt-4">Não consegui iniciar.</p></Moldura>;

  if (fase === 'sem-dados') {
    const admin = usuario?.isSiteAdmin;
    return (
      <Moldura>
        {admin ? (
          <>
            <p className="text-sm text-slate-500 mb-4">Ainda não há dados neste site. Importe o arquivo de migração (gerado no app online) para iniciar.</p>
            <label className="block cursor-pointer">
              <div className="border-2 border-dashed border-slate-300 rounded-xl p-5 hover:border-[#007f3f] transition-colors">
                <Upload className="mx-auto text-slate-400 mb-2" size={26} />
                <p className="text-sm font-bold text-slate-700">{importando ? 'Importando…' : 'Importar arquivo de migração'}</p>
              </div>
              <input type="file" accept="application/json,.json" className="hidden" disabled={importando} onChange={e => { const f = e.target.files?.[0]; if (f) void aoImportarSeed(f); }} />
            </label>

            <div className="flex items-center gap-2 my-4">
              <div className="flex-1 h-px bg-slate-200" /><span className="text-xs text-slate-400">ou</span><div className="flex-1 h-px bg-slate-200" />
            </div>
            <p className="text-sm text-slate-500 mb-2 text-left">Começar um setor <b>do zero</b> (ciclo, postos e tipos padrão do Refino; sem pessoas):</p>
            <div className="flex items-center gap-2">
              <input value={nomeNovo} onChange={e => setNomeNovo(e.target.value)} placeholder="Nome do setor" className="flex-1 p-2 border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-[#007f3f]" />
              <button onClick={() => void aoCriarDoZero()} disabled={criando} className="text-sm font-bold px-3 py-2 rounded-lg bg-[#007f3f] text-white hover:bg-[#00682f] disabled:opacity-60">{criando ? 'Criando…' : 'Criar'}</button>
            </div>
          </>
        ) : (
          <p className="text-sm text-slate-500 mt-4">Aguardando o administrador importar os dados do setor.</p>
        )}
      </Moldura>
    );
  }

  if (!meta || !usuario || !acesso) return <Moldura><p className="text-sm text-slate-400 mt-6 flex items-center justify-center gap-2"><Loader2 className="animate-spin" size={16} /> Carregando…</p></Moldura>;
  return <ListaSP sp={sp} meta={meta} usuario={usuario} acesso={acesso} />;
};
