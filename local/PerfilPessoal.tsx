/**
 * Perfil e histórico de uma pessoa (leitura), com usabilidade parecida com a do
 * app online: cabeçalho com grupo vigente e status, e a lista de registros
 * (PHT/PHTT, conhecimento, ausências, treinamento, inativação…) com o mesmo
 * rótulo amigável (`getFriendlyValue`) e as mesmas regras de vigência.
 *
 * A configuração do setor (grupos, postos) entra pelo snapshot; sem ela,
 * `getFriendlyValue` cai no código/nome cru, que já é legível.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ShieldCheck, UserX, Trash2, Plus } from 'lucide-react';
import { Employee, EmployeeRecord, ShiftGroupConfig, WorkStation } from '../types';
import { getFriendlyValue } from '../utils/validationUtils';
import { getPhttVigente, getPhtVigente } from '../utils/scheduleUtils';
import { getProficiencyLevel, PROFICIENCY_INFO, canInstructAt, niveisPermitidos } from '../utils/proficiency';
import { getTodayLocal } from '../utils/dateUtils';
import { GraduationCap } from 'lucide-react';
import { ProficiencyLevel } from '../types';
import { adicionarRegistro, excluirRegistro, avaliarProficiencia, NovoRegistro } from './edicao';

interface Config {
  shiftGroups: ShiftGroupConfig[];
  workStations: WorkStation[];
  adminStations: WorkStation[];
}

const CORES: Record<string, string> = {
  PHT: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  PHTT: 'border-sky-200 bg-sky-50 text-sky-900',
  CONHECIMENTO: 'border-violet-200 bg-violet-50 text-violet-900',
  TREINAMENTO: 'border-amber-200 bg-amber-50 text-amber-900',
  AUSENCIA: 'border-rose-200 bg-rose-50 text-rose-900',
  INATIVACAO: 'border-slate-300 bg-slate-100 text-slate-700',
  REFORCO: 'border-indigo-200 bg-indigo-50 text-indigo-900',
};

function rotulo(tipo: EmployeeRecord['type']): string {
  if (tipo === 'PHT') return 'GRUPO (PHT)';
  if (tipo === 'TREINAMENTO') return '';
  return tipo;
}

function statusDoRegistro(rec: EmployeeRecord, hoje: string): { texto: string; cor: string } | null {
  const diaUnico = rec.startDate === rec.endDate;
  if (diaUnico) {
    if (rec.startDate === hoje) return { texto: 'Hoje', cor: 'text-green-600' };
    if (rec.startDate > hoje) return { texto: 'Futuro', cor: 'text-indigo-600' };
    return { texto: 'Realizado', cor: 'text-slate-500' };
  }
  if (!rec.endDate) return { texto: 'Ativo', cor: 'text-green-600' };
  if (rec.endDate < hoje) return { texto: 'Encerrado', cor: 'text-slate-400' };
  return { texto: 'Vigente', cor: 'text-green-600' };
}

const fmt = (d?: string) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('pt-BR') : '');

const TIPOS: { tipo: EmployeeRecord['type']; rotulo: string; precisaFim?: boolean; rotuloValor: string }[] = [
  { tipo: 'PHT', rotulo: 'Grupo base (PHT)', rotuloValor: 'Grupo (ex.: G3, ADM)' },
  { tipo: 'PHTT', rotulo: 'Grupo temporário (PHTT)', precisaFim: true, rotuloValor: 'Grupo (ex.: G3, ADM)' },
  { tipo: 'AUSENCIA', rotulo: 'Ausência', rotuloValor: 'Tipo de ausência' },
  { tipo: 'INATIVACAO', rotulo: 'Inativação', rotuloValor: 'Motivo (opcional)' },
];

const FormularioRegistro: React.FC<{ employee: Employee; aoSalvar: () => void }> = ({ employee, aoSalvar }) => {
  const [aberto, setAberto] = useState(false);
  const [tipo, setTipo] = useState<EmployeeRecord['type']>('PHTT');
  const [value, setValue] = useState('');
  const [inicio, setInicio] = useState(getTodayLocal());
  const [fim, setFim] = useState('');
  const [comment, setComment] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const cfg = TIPOS.find(t => t.tipo === tipo)!;

  const salvar = async () => {
    setErro('');
    if (!inicio) { setErro('Informe a data de início.'); return; }
    if (cfg.precisaFim && !fim) { setErro('PHTT exige data de fim.'); return; }
    if (tipo !== 'INATIVACAO' && !value.trim()) { setErro('Informe o valor.'); return; }
    setSalvando(true);
    try {
      const dados: NovoRegistro = {
        type: tipo, startDate: inicio, endDate: fim || undefined,
        value: tipo === 'INATIVACAO' ? 'INATIVACAO' : value.trim().toUpperCase(),
        comment: comment.trim() || (tipo === 'INATIVACAO' ? value.trim() || undefined : undefined),
      };
      await adicionarRegistro(employee.id, employee.sectorId, dados);
      setValue(''); setFim(''); setComment(''); setAberto(false);
      aoSalvar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao salvar.');
    } finally {
      setSalvando(false);
    }
  };

  if (!aberto) {
    return (
      <button onClick={() => setAberto(true)} className="w-full mb-3 flex items-center justify-center gap-1 text-sm font-bold text-[#007f3f] border-2 border-dashed border-[#007f3f]/40 rounded-lg py-2 hover:bg-emerald-50">
        <Plus size={16} /> Adicionar registro
      </button>
    );
  }
  return (
    <div className="bg-white rounded-xl shadow-sm p-3 mb-3 space-y-2">
      <select value={tipo} onChange={e => setTipo(e.target.value as EmployeeRecord['type'])} className="w-full p-2 border border-slate-200 rounded text-sm">
        {TIPOS.map(t => <option key={t.tipo} value={t.tipo}>{t.rotulo}</option>)}
      </select>
      {tipo !== 'INATIVACAO' && (
        <input value={value} onChange={e => setValue(e.target.value)} placeholder={cfg.rotuloValor}
          className="w-full p-2 border border-slate-200 rounded text-sm" />
      )}
      <div className="flex gap-2">
        <label className="flex-1 text-xs text-slate-500">Início
          <input type="date" value={inicio} onChange={e => setInicio(e.target.value)} className="w-full p-1.5 border border-slate-200 rounded text-sm" />
        </label>
        <label className="flex-1 text-xs text-slate-500">Fim{cfg.precisaFim ? ' *' : ''}
          <input type="date" value={fim} onChange={e => setFim(e.target.value)} className="w-full p-1.5 border border-slate-200 rounded text-sm" />
        </label>
      </div>
      <input value={comment} onChange={e => setComment(e.target.value)} placeholder="Observação (opcional)"
        className="w-full p-2 border border-slate-200 rounded text-sm" />
      {erro && <p className="text-xs text-red-600 font-bold">{erro}</p>}
      <div className="flex gap-2">
        <button onClick={() => void salvar()} disabled={salvando} className="flex-1 bg-[#007f3f] text-white font-bold py-2 rounded text-sm disabled:opacity-60">Salvar</button>
        <button onClick={() => { setAberto(false); setErro(''); }} className="px-3 py-2 rounded text-sm font-bold text-slate-500 bg-slate-100">Cancelar</button>
      </div>
    </div>
  );
};

const FormularioAvaliacao: React.FC<{ employee: Employee; avaliadorNome: string; postos: string[]; aoSalvar: () => void }> = ({ employee, avaliadorNome, postos, aoSalvar }) => {
  const [aberto, setAberto] = useState(false);
  const [posto, setPosto] = useState('');
  const [data, setData] = useState(getTodayLocal());
  const [nivel, setNivel] = useState<ProficiencyLevel>('VO');
  const [comment, setComment] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);

  const permitidos = useMemo(
    () => (posto.trim() ? niveisPermitidos(employee, { name: posto.trim().toUpperCase() }, data) : []),
    [employee, posto, data],
  );
  useEffect(() => { if (permitidos.length && !permitidos.includes(nivel)) setNivel(permitidos[permitidos.length - 1]); }, [permitidos, nivel]);

  const salvar = async () => {
    setErro('');
    if (!posto.trim()) { setErro('Informe o posto.'); return; }
    setSalvando(true);
    try {
      await avaliarProficiencia(employee, employee.sectorId, posto.trim().toUpperCase(), nivel, data, comment.trim() || undefined, avaliadorNome);
      setPosto(''); setComment(''); setAberto(false);
      aoSalvar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao avaliar.');
    } finally { setSalvando(false); }
  };

  if (!aberto) {
    return (
      <button onClick={() => setAberto(true)} className="w-full mb-4 flex items-center justify-center gap-1 text-sm font-bold text-violet-700 border-2 border-dashed border-violet-300 rounded-lg py-2 hover:bg-violet-50">
        <GraduationCap size={16} /> Avaliar proficiência
      </button>
    );
  }
  return (
    <div className="bg-white rounded-xl shadow-sm p-3 mb-4 space-y-2">
      <input list="postos-prof" value={posto} onChange={e => setPosto(e.target.value)} placeholder="Posto (ex.: ÁREA U-01)"
        className="w-full p-2 border border-slate-200 rounded text-sm" />
      <datalist id="postos-prof">{postos.map(p => <option key={p} value={p} />)}</datalist>
      <div className="flex gap-2">
        <select value={nivel} onChange={e => setNivel(e.target.value as ProficiencyLevel)} disabled={!permitidos.length}
          className="flex-1 p-2 border border-slate-200 rounded text-sm">
          {permitidos.map(l => <option key={l} value={l}>{l} — {PROFICIENCY_INFO[l].nome}</option>)}
        </select>
        <label className="text-xs text-slate-500">A partir de
          <input type="date" value={data} onChange={e => setData(e.target.value)} className="w-full p-1.5 border border-slate-200 rounded text-sm" />
        </label>
      </div>
      {posto.trim() && permitidos.length <= 2 && <p className="text-[11px] text-amber-700">Sem conhecimento ativo neste posto: só VB ou VE.</p>}
      <input value={comment} onChange={e => setComment(e.target.value)} placeholder="Observação (opcional)" className="w-full p-2 border border-slate-200 rounded text-sm" />
      {erro && <p className="text-xs text-red-600 font-bold">{erro}</p>}
      <div className="flex gap-2">
        <button onClick={() => void salvar()} disabled={salvando || !permitidos.length} className="flex-1 bg-violet-700 text-white font-bold py-2 rounded text-sm disabled:opacity-60">Salvar avaliação</button>
        <button onClick={() => { setAberto(false); setErro(''); }} className="px-3 py-2 rounded text-sm font-bold text-slate-500 bg-slate-100">Cancelar</button>
      </div>
    </div>
  );
};

export const PerfilPessoal: React.FC<{ employee: Employee; config: Config; souEditor?: boolean; avaliadorNome?: string; aoAlterar?: () => void; aoVoltar: () => void }> = ({ employee, config, souEditor = false, avaliadorNome = '', aoAlterar, aoVoltar }) => {
  const hoje = getTodayLocal();

  const excluir = async (rec: EmployeeRecord) => {
    if (!window.confirm(`Excluir este registro (${rec.type})?`)) return;
    try {
      await excluirRegistro(employee.id, rec.id);
      aoAlterar?.();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Falha ao excluir.');
    }
  };

  const grupo = useMemo(() => {
    const r = getPhttVigente(employee.history.records, hoje) ?? getPhtVigente(employee.history.records, hoje);
    return r ? getFriendlyValue(r.type, r.value, r.details, config.shiftGroups, config.workStations, config.adminStations) : '—';
  }, [employee, hoje, config]);

  // Postos com proficiência: avaliações gravadas + conhecimentos.
  const proficiencias = useMemo(() => {
    const postos = new Set<string>();
    for (const a of employee.proficiency ?? []) postos.add(a.stationName);
    for (const r of employee.history.records) if (r.type === 'CONHECIMENTO') postos.add(r.value);
    return [...postos]
      .map(posto => ({ posto, nivel: getProficiencyLevel(employee, posto, hoje), instrui: canInstructAt(employee, posto, hoje) }))
      .filter(p => p.nivel)
      .sort((a, b) => a.posto.localeCompare(b.posto));
  }, [employee, hoje]);

  const registros = useMemo(() => {
    return [...employee.history.records].sort((a, b) => {
      const ativoA = !a.endDate ? 1 : 0;
      const ativoB = !b.endDate ? 1 : 0;
      if (ativoA !== ativoB) return ativoB - ativoA;
      return (b.startDate || '').localeCompare(a.startDate || '');
    });
  }, [employee]);

  return (
    <div className="min-h-[100dvh] bg-slate-100">
      <header className="bg-[#007f3f] text-white px-4 py-3 flex items-center gap-3 sticky top-0 z-10">
        <button onClick={aoVoltar} className="p-1 -ml-1 rounded hover:bg-white/10"><ArrowLeft size={20} /></button>
        <div className="min-w-0">
          <h1 className="font-bold leading-tight truncate">{employee.name}</h1>
          <p className="text-[11px] text-white/70">chave {employee.key || '—'} · matrícula {employee.matricula || '—'}</p>
        </div>
      </header>

      <div className="p-4 max-w-3xl mx-auto">
        <div className="bg-white rounded-xl shadow-sm p-4 mb-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-400 uppercase font-bold">Grupo vigente</p>
            <p className="text-2xl font-bold text-slate-800">{grupo}</p>
          </div>
          {employee.status === 'INACTIVE'
            ? <span className="flex items-center gap-1 text-sm font-bold text-red-600 bg-red-50 rounded-lg px-3 py-1.5"><UserX size={16} /> Inativo</span>
            : <span className="flex items-center gap-1 text-sm font-bold text-[#007f3f] bg-emerald-50 rounded-lg px-3 py-1.5"><ShieldCheck size={16} /> Ativo</span>}
        </div>

        {proficiencias.length > 0 && (
          <div className="bg-white rounded-xl shadow-sm p-4 mb-4">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-xs font-bold text-slate-500 uppercase">Proficiência · {proficiencias.length} posto(s)</h2>
              {employee.instructor && (
                <span className="text-[10px] font-bold text-violet-700 bg-violet-50 border border-violet-200 rounded-full px-2 py-0.5 flex items-center gap-1">
                  <GraduationCap size={12} /> Instrutor
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {proficiencias.map(p => {
                const info = PROFICIENCY_INFO[p.nivel!];
                return (
                  <span key={p.posto} title={`${info.nome}${p.instrui ? ' · instrui aqui' : ''}`}
                    className={`text-xs font-bold border rounded-lg px-2 py-1 flex items-center gap-1 ${info.classe}`}>
                    {p.posto} <span className="opacity-70">{info.sigla}</span>
                    {p.instrui && <GraduationCap size={11} className="opacity-80" />}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {souEditor && <FormularioAvaliacao employee={employee} avaliadorNome={avaliadorNome}
          postos={proficiencias.map(p => p.posto)} aoSalvar={() => aoAlterar?.()} />}

        {souEditor && <FormularioRegistro employee={employee} aoSalvar={() => aoAlterar?.()} />}

        <h2 className="text-xs font-bold text-slate-500 uppercase mb-2">Histórico · {registros.length} registro(s)</h2>
        <div className="space-y-1.5">
          {registros.map(rec => {
            const label = rotulo(rec.type);
            const valor = getFriendlyValue(rec.type, rec.value, rec.details, config.shiftGroups, config.workStations, config.adminStations);
            const st = statusDoRegistro(rec, hoje);
            const diaUnico = rec.startDate === rec.endDate;
            return (
              <div key={rec.id} className={`text-sm p-2.5 rounded-lg border ${CORES[rec.type] ?? 'border-slate-200 bg-white text-slate-800'}`}>
                <div className="flex items-start justify-between gap-2">
                  <span className="font-bold whitespace-pre-line">{label ? `${label}: ` : ''}{valor}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    {st && <span className={`text-[10px] font-bold uppercase ${st.cor}`}>{st.texto}</span>}
                    {souEditor && <button onClick={() => void excluir(rec)} className="text-slate-400 hover:text-red-600" title="Excluir"><Trash2 size={14} /></button>}
                  </div>
                </div>
                <div className="text-[11px] opacity-75 mt-0.5 flex gap-2">
                  {diaUnico
                    ? <span>Data: {fmt(rec.startDate)}</span>
                    : <><span>Início: {fmt(rec.startDate)}</span>{rec.endDate && <span>Fim: {fmt(rec.endDate)}</span>}</>}
                </div>
                {rec.comment && <p className="text-[11px] italic opacity-80 mt-1">“{rec.comment}”</p>}
              </div>
            );
          })}
          {registros.length === 0 && <p className="text-sm text-slate-400 text-center py-6">Sem registros.</p>}
        </div>
      </div>
    </div>
  );
};
