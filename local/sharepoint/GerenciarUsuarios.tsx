/**
 * Tela do admin (SharePoint) para dar acesso: liga cada pessoa (login do SSO) a
 * um empregado e a um papel (ADMINISTRADOR…EMPREGADO, ou CONVIDADO). Grava na
 * List `GPUsuarios`. Lista os membros do site e também vínculos já criados.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronDown, UsersRound, Loader2, Check, Trash2 } from 'lucide-react';
import { Employee, UserRole } from '../../types';
import { ROLE_LABELS } from '../../utils/permissions';
import { SharePointClient } from './sharepointClient';
import {
  Papel, PAPEIS, Vinculo, UsuarioSite, chaveLogin,
  listarUsuariosDoSite, listarVinculos, salvarVinculo, removerVinculo,
} from './acessosSharePoint';

function papelLabel(p: Papel): string { return p === 'CONVIDADO' ? 'Convidado' : (ROLE_LABELS[p as UserRole] ?? p); }

interface Opcao { value: string; label: string }

/**
 * Dropdown próprio (não o <select> nativo, que "abre e fecha" dentro do Shadow
 * DOM na página do SharePoint). Fecha por clique fora via composedPath (que
 * atravessa o shadow root). Opcionalmente com busca.
 */
const Escolha: React.FC<{ valor: string; opcoes: Opcao[]; aoEscolher: (v: string) => void; comBusca?: boolean; vazio?: string }> = ({ valor, opcoes, aoEscolher, comBusca, vazio }) => {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const atual = opcoes.find(o => o.value === valor);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: Event) => { const p = (e as Event & { composedPath?: () => EventTarget[] }).composedPath?.() ?? []; if (ref.current && !p.includes(ref.current)) { setAberto(false); setBusca(''); } };
    document.addEventListener('pointerdown', fora, true);
    return () => document.removeEventListener('pointerdown', fora, true);
  }, [aberto]);
  const filtradas = comBusca && busca ? opcoes.filter(o => o.label.toLowerCase().includes(busca.toLowerCase())) : opcoes;
  return (
    <div ref={ref} className="relative flex-1 min-w-0" style={{ zIndex: aberto ? 1000 : 'auto' }}>
      <button type="button" onClick={() => setAberto(a => !a)} className="w-full text-left text-sm border border-slate-200 rounded-lg px-2 py-1.5 bg-white flex items-center justify-between gap-1 hover:border-slate-300">
        <span className="truncate text-slate-700">{atual?.label ?? vazio ?? '—'}</span>
        <ChevronDown size={14} className="text-slate-400 shrink-0" />
      </button>
      {aberto && (
        <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-xl max-h-64 overflow-auto z-[1000]">
          {comBusca && <input autoFocus value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar…" className="w-full p-2 border-b border-slate-100 text-sm outline-none sticky top-0 bg-white" />}
          {filtradas.map(o => (
            <button key={o.value} type="button" onClick={() => { aoEscolher(o.value); setAberto(false); setBusca(''); }} className={`w-full text-left text-sm px-2 py-1.5 hover:bg-emerald-50 ${o.value === valor ? 'bg-emerald-50 font-bold text-emerald-800' : 'text-slate-700'}`}>{o.label}</button>
          ))}
          {filtradas.length === 0 && <div className="text-sm text-slate-400 px-2 py-2">nada encontrado</div>}
        </div>
      )}
    </div>
  );
};

interface Linha { login: string; nome: string; email: string; }

export const GerenciarUsuarios: React.FC<{
  sp: SharePointClient;
  /** Slug do setor: os papéis são por pessoa E setor. */
  slug: string;
  setorNome: string;
  empregados: Employee[]; // sem SYSTEM
  meuLogin: string;
  onVoltar: () => void;
}> = ({ sp, slug, setorNome, empregados, meuLogin, onVoltar }) => {
  const [usuarios, setUsuarios] = useState<UsuarioSite[]>([]);
  const [vinculos, setVinculos] = useState<Map<string, Vinculo>>(new Map());
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [salvando, setSalvando] = useState<string | null>(null);
  const [salvo, setSalvo] = useState<string | null>(null);
  const [novoEmail, setNovoEmail] = useState('');

  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const [us, vs] = await Promise.all([listarUsuariosDoSite(sp), listarVinculos(sp, slug)]);
        if (!vivo) return;
        setUsuarios(us);
        setVinculos(new Map(vs.map(v => [chaveLogin(v.login), v])));
      } catch (e) { if (vivo) setErro(e instanceof Error ? e.message : String(e)); }
      finally { if (vivo) setCarregando(false); }
    })();
    return () => { vivo = false; };
  }, [sp, slug]);

  const empregadosOrdenados = useMemo(() => [...empregados].sort((a, b) => a.name.localeCompare(b.name)), [empregados]);

  // Linhas: membros do site + logins que só existem em vínculos.
  const linhas: Linha[] = useMemo(() => {
    const m = new Map<string, Linha>();
    for (const u of usuarios) m.set(u.login, { login: u.login, nome: u.nome, email: u.email });
    for (const [login, v] of vinculos) if (!m.has(login)) m.set(login, { login, nome: v.nome || login, email: login });
    const arr = [...m.values()];
    const b = busca.toLowerCase();
    return arr.filter(l => l.nome.toLowerCase().includes(b) || l.email.toLowerCase().includes(b)).sort((a, b2) => a.nome.localeCompare(b2.nome));
  }, [usuarios, vinculos, busca]);

  const aplicar = async (linha: Linha, patch: Partial<Pick<Vinculo, 'empregadoId' | 'papel'>>) => {
    const atual = vinculos.get(linha.login) ?? { login: linha.login, nome: linha.nome, empregadoId: null, papel: 'CONVIDADO' as Papel };
    const novo: Vinculo = { ...atual, nome: linha.nome, ...patch };
    setSalvando(linha.login); setErro('');
    try {
      await salvarVinculo(sp, linha.login, linha.nome, novo.empregadoId, novo.papel, slug);
      setVinculos(prev => { const m = new Map(prev); m.set(linha.login, novo); return m; });
      setSalvo(linha.login); setTimeout(() => setSalvo(s => (s === linha.login ? null : s)), 1200);
    } catch (e) { setErro('Falha ao salvar: ' + (e instanceof Error ? e.message : String(e))); }
    finally { setSalvando(s => (s === linha.login ? null : s)); }
  };

  const remover = async (linha: Linha) => {
    const v = vinculos.get(linha.login);
    if (!v?.id) return;
    setSalvando(linha.login);
    try {
      await removerVinculo(sp, v.id, slug);
      setVinculos(prev => { const m = new Map(prev); m.delete(linha.login); return m; });
    } catch (e) { setErro('Falha ao remover: ' + (e instanceof Error ? e.message : String(e))); }
    finally { setSalvando(s => (s === linha.login ? null : s)); }
  };

  const adicionarManual = () => {
    const email = chaveLogin(novoEmail);
    if (!email || !email.includes('@')) { setErro('Informe um e-mail válido.'); return; }
    if (!usuarios.find(u => u.login === email) && !vinculos.has(email)) {
      setUsuarios(prev => [...prev, { id: 0, nome: email, email, login: email }]);
    }
    setNovoEmail('');
  };

  const empregadoOpcoes = useMemo<Opcao[]>(() => [
    { value: '', label: '— sem vínculo —' },
    ...empregadosOrdenados.map(e => ({ value: e.id, label: `${e.name}${e.key ? ` (${e.key})` : ''}` })),
  ], [empregadosOrdenados]);
  const papelOpcoes = useMemo<Opcao[]>(() => PAPEIS.map(p => ({ value: p, label: papelLabel(p) })), []);

  return (
    <div className="min-h-[80vh] bg-slate-100">
      <div className="bg-white border-b border-slate-200 px-3 py-2 sticky top-0 z-10 flex items-center justify-between">
        <button onClick={onVoltar} className="text-xs font-bold text-slate-600 hover:text-[#007f3f] flex items-center gap-1"><ChevronLeft size={16} /> Voltar</button>
        <span className="text-sm font-bold text-slate-800 flex items-center gap-1"><UsersRound size={15} /> Usuários e acesso — {setorNome}</span>
        <span className="w-12" />
      </div>

      <div className="p-4 max-w-3xl mx-auto">
        <p className="text-xs text-slate-500 mb-3">Ligue cada pessoa a um empregado e a um papel. Sem vínculo, a pessoa entra como <b>Convidado</b> (só leitura). Você (admin do site) sempre consegue administrar.</p>

        <div className="flex items-center gap-2 mb-3">
          <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar pessoa…" className="flex-1 p-2 border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-[#007f3f]" />
        </div>
        <div className="flex items-center gap-2 mb-4">
          <input value={novoEmail} onChange={e => setNovoEmail(e.target.value)} placeholder="Adicionar por e-mail (se não estiver na lista)…" className="flex-1 p-2 border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-[#007f3f]" />
          <button onClick={adicionarManual} className="text-xs font-bold px-3 py-2 rounded-lg bg-[#007f3f] text-white hover:bg-[#00682f]">Adicionar</button>
        </div>

        {erro && <p className="text-xs text-red-600 font-bold mb-3 bg-red-50 border border-red-200 rounded p-2">{erro}</p>}
        {carregando ? (
          <p className="text-sm text-slate-400 flex items-center gap-2"><Loader2 className="animate-spin" size={16} /> Carregando…</p>
        ) : (
          <>
            <p className="text-xs text-slate-500 mb-2">{linhas.length} pessoa(s)</p>
            <ul className="space-y-1">
              {linhas.map(l => {
                const v = vinculos.get(l.login);
                const empId = v?.empregadoId ?? '';
                const papel = (v?.papel ?? 'CONVIDADO') as Papel;
                return (
                  <li key={l.login} className="bg-white rounded-lg px-3 py-2 shadow-sm">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-800 truncate">{l.nome}{l.login === meuLogin && <span className="ml-1 text-[10px] text-emerald-700 bg-emerald-50 rounded px-1">você</span>}</p>
                        <p className="text-xs text-slate-400 truncate">{l.email}</p>
                      </div>
                      <div className="shrink-0 w-5 text-right">
                        {salvando === l.login ? <Loader2 size={16} className="animate-spin text-slate-400" /> : salvo === l.login ? <Check size={16} className="text-emerald-600" /> : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 mt-2">
                      <Escolha valor={empId} opcoes={empregadoOpcoes} comBusca vazio="— sem vínculo —" aoEscolher={val => void aplicar(l, { empregadoId: val || null })} />
                      <Escolha valor={papel} opcoes={papelOpcoes} aoEscolher={val => void aplicar(l, { papel: val as Papel })} />
                      {v?.id ? <button onClick={() => void remover(l)} title="Remover acesso (vira Convidado)" className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded shrink-0"><Trash2 size={16} /></button> : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  );
};
