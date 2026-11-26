/**
 * Hook que governa o modo edição pela trava (lease). Mantém o heartbeat, a
 * saída por inatividade e a liberação ao fechar. A UI só precisa ler
 * `souEditor`/`estado` e chamar `entrarEdicao`/`sairEdicao`/`assumir`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArmazemTrava, EstadoTrava, HEARTBEAT_MS, IDLE_MS, Trava,
  estadoDaTrava, novaTrava, podeAssumir, renovar,
} from './trava';

export interface EstadoEdicao {
  estado: EstadoTrava;
  trava: Trava | null;
  souEditor: boolean;
  /** Segundos até a trava de OUTRO expirar (para o aviso de "assumir em…"). */
  segundosAteExpirar: number;
  entrarEdicao: () => Promise<boolean>;
  assumir: () => Promise<boolean>;
  sairEdicao: () => Promise<void>;
}

export function useTrava(armazem: ArmazemTrava, euId: string, euNome: string): EstadoEdicao {
  const [trava, setTrava] = useState<Trava | null>(null);
  const [agora, setAgora] = useState(() => Date.now());
  const souEditor = !!trava && trava.editorId === euId && agora < trava.expiraEm;
  const ultimaAtividade = useRef(Date.now());

  // Relê a trava e avança o relógio de 1 em 1 s (expiração/contagem).
  useEffect(() => {
    let vivo = true;
    const tick = async () => {
      if (!vivo) return;
      setAgora(Date.now());
      const t = await armazem.ler();
      if (vivo) setTrava(t);
    };
    void tick();
    const id = setInterval(() => void tick(), 1000);
    return () => { vivo = false; clearInterval(id); };
  }, [armazem]);

  const sairEdicao = useCallback(async () => {
    const atual = await armazem.ler();
    if (atual && atual.editorId === euId) await armazem.limpar();
    setTrava(null);
  }, [armazem, euId]);

  const tentarAssumir = useCallback(async (): Promise<boolean> => {
    const atual = await armazem.ler();
    if (!podeAssumir(atual, Date.now())) { setTrava(atual); return false; }
    const nova = novaTrava(euId, euNome || 'Editor', Date.now());
    await armazem.gravar(nova);
    setTrava(nova);
    ultimaAtividade.current = Date.now();
    return true;
  }, [armazem, euId, euNome]);

  // Heartbeat + saída por inatividade, enquanto sou o editor.
  useEffect(() => {
    if (!souEditor) return;
    const marcarAtividade = () => { ultimaAtividade.current = Date.now(); };
    const eventos = ['pointerdown', 'keydown', 'pointermove', 'focus'];
    for (const e of eventos) window.addEventListener(e, marcarAtividade, { passive: true });

    const id = setInterval(() => {
      void (async () => {
        if (Date.now() - ultimaAtividade.current >= IDLE_MS) {
          await sairEdicao(); // inatividade: solta a trava sozinho
          return;
        }
        const atual = await armazem.ler();
        // Só renovo se a trava ainda é minha (ninguém tomou após expirar).
        if (atual && atual.editorId === euId) {
          const renovada = renovar(atual, Date.now());
          await armazem.gravar(renovada);
          setTrava(renovada);
        } else {
          setTrava(atual);
        }
      })();
    }, HEARTBEAT_MS);

    const aoFechar = () => { try { /* best effort */ void armazem.limpar(); } catch { /* nada */ } };
    window.addEventListener('beforeunload', aoFechar);

    return () => {
      clearInterval(id);
      for (const e of eventos) window.removeEventListener(e, marcarAtividade);
      window.removeEventListener('beforeunload', aoFechar);
    };
  }, [souEditor, armazem, euId, sairEdicao]);

  const estado = estadoDaTrava(trava, euId, agora);
  const segundosAteExpirar = trava ? Math.max(0, Math.ceil((trava.expiraEm - agora) / 1000)) : 0;

  return {
    estado, trava, souEditor, segundosAteExpirar,
    entrarEdicao: tentarAssumir,
    assumir: tentarAssumir,
    sairEdicao,
  };
}
