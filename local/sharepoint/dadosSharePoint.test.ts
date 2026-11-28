import { describe, it, expect, beforeEach } from 'vitest';
import { SharePointFalso } from '../teste/clienteFalso';
import { estado } from '../banco/estado';
import { carregarAuditoria, salvarAuditoria } from './dadosSharePoint';
import { setorDaPasta, setorLegado, criarPastaDoSetor } from './setores';

const log = (id: string, data = '2026-11-25') => ({ id, sector_id: 's', category: 'DATA', action_type: 'ALLOCATION', created_at: `${data}T10:00:00Z`, details: { date: data } });

describe('auditoria em arquivos por setor', () => {
  let sp: SharePointFalso;
  beforeEach(() => { sp = new SharePointFalso(); estado.definirTabela('audit_logs', []); });

  it('base + offline se fundem sem duplicar; salvar grava SÓ o que não é da base', async () => {
    const dc = await criarPastaDoSetor(sp, 'DC');
    sp.arquivos.set(`${dc.pasta}/${dc.arq.auditoria}`, JSON.stringify([log('b1'), log('b2')]));
    sp.arquivos.set(`${dc.pasta}/${dc.arq.auditoriaOffline}`, JSON.stringify([log('o1'), log('b1')]));
    await carregarAuditoria(sp, dc);
    expect(estado.tabela('audit_logs').map(l => l.id).sort()).toEqual(['b1', 'b2', 'o1']);

    estado.definirTabela('audit_logs', [...estado.tabela('audit_logs'), log('novo')]);
    await salvarAuditoria(sp, dc);
    const gravado = JSON.parse(sp.arquivos.get(`${dc.pasta}/${dc.arq.auditoriaOffline}`)!) as Array<{ id: string }>;
    expect(gravado.map(l => l.id).sort()).toEqual(['novo', 'o1']); // a base (b1, b2) não é reenviada
  });

  it('trocar de setor reinicia a base: o setor B não herda os ids do A', async () => {
    const a = await criarPastaDoSetor(sp, 'A');
    const b = await criarPastaDoSetor(sp, 'B');
    sp.arquivos.set(`${a.pasta}/${a.arq.auditoria}`, JSON.stringify([log('x1')]));
    await carregarAuditoria(sp, a);
    await carregarAuditoria(sp, b); // B não tem auditoria
    expect(estado.tabela('audit_logs')).toHaveLength(0);
    estado.definirTabela('audit_logs', [log('x1')]); // mesmo id, mas agora é do B e não está na base dele
    await salvarAuditoria(sp, b);
    expect(JSON.parse(sp.arquivos.get(`${b.pasta}/${b.arq.auditoriaOffline}`)!)).toHaveLength(1);
  });

  it('arquivo ausente ou corrompido vira lista vazia (não derruba o app)', async () => {
    const dc = setorDaPasta('dc');
    await sp.garantirPasta(dc.pasta);
    sp.arquivos.set(`${dc.pasta}/${dc.arq.auditoria}`, '{quebrado');
    await carregarAuditoria(sp, dc);
    expect(estado.tabela('audit_logs')).toEqual([]);
  });

  it('setor legado lê e grava com os nomes antigos em SiteAssets', async () => {
    const l = setorLegado();
    sp.arquivos.set('SiteAssets/gp-pessoal-auditoria.json', JSON.stringify([log('l1')]));
    await carregarAuditoria(sp, l);
    expect(estado.tabela('audit_logs')).toHaveLength(1);
    estado.definirTabela('audit_logs', [...estado.tabela('audit_logs'), log('l2')]);
    await salvarAuditoria(sp, l);
    expect(sp.arquivos.has('SiteAssets/gp-pessoal-auditoria-offline.json')).toBe(true);
  });
});
