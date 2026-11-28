# Gerar os arquivos de um setor a partir do banco online

O app SharePoint não fala com o banco online. Para levar um setor que já existe no GP Refino online,
gera-se dois arquivos a partir do Supabase e sobe-se no SharePoint:

| Arquivo | Como entra no app |
|---|---|
| `gp-pessoal-dados.json` | Tela de setores (admin do site) → **Importar arquivo de migração**: o app cria `SiteAssets/GP/setores/<setor>/` e grava o arquivo como `dados.json`. Para **atualizar** um setor que já existe, substitua o `dados.json` da pasta dele. |
| `gp-pessoal-auditoria.json` | Subir direto na pasta do setor, com o nome **`auditoria.json`** (o app lê no carregamento). |

Rode as consultas no **SQL Editor** do Supabase (ou por qualquer cliente Postgres) com permissão de
leitura. **Somente leitura** — nenhuma das consultas escreve. O resultado é **uma única célula** com o
JSON; salve o conteúdo em um arquivo `.json` (UTF-8).

> Troque `SETOR_ID` pelo UUID do setor (`select id, name from sectors;`).
> Resultados grandes (vários MB) podem ser truncados pela interface do dashboard: nesse caso rode
> pelo `psql`/cliente com saída para arquivo, ou use `encode(convert_to(<json>::text,'UTF8'),'base64')`
> e decodifique o base64 no arquivo.

## 1. `gp-pessoal-dados.json`

Janela de alocações: **±45 dias** de hoje (mantém o arquivo pequeno; ajuste se precisar).

```sql
WITH s AS (SELECT 'SETOR_ID'::uuid AS id)
SELECT jsonb_build_object(
  'formato','gp-pessoal/v1',
  'geradoEm', to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'setor', jsonb_build_object('id',(SELECT id FROM s),'name',(SELECT name FROM sectors WHERE id=(SELECT id FROM s))),
  'extraHolidays', COALESCE((SELECT extra_holidays FROM sectors WHERE id=(SELECT id FROM s)),'[]'::jsonb),
  'general_settings', (SELECT to_jsonb(g) FROM general_settings g WHERE g.sector_id=(SELECT id FROM s)),
  'permissions_config', COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM permissions_config p WHERE p.sector_id=(SELECT id FROM s)),'[]'::jsonb),
  'proficiency', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM employee_proficiency_assessments x WHERE x.sector_id=(SELECT id FROM s)),'[]'::jsonb),
  'instructors', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM employee_instructors x WHERE x.sector_id=(SELECT id FROM s)),'[]'::jsonb),
  'employees', COALESCE((SELECT jsonb_agg(to_jsonb(e) || jsonb_build_object(
      'role',(SELECT m.role FROM sector_members m WHERE m.sector_id=(SELECT id FROM s) AND m.employee_id=e.id LIMIT 1),
      'employee_records', COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.start_date,r.created_at,r.id) FROM employee_records r WHERE r.employee_id=e.id),'[]'::jsonb)))
    FROM employees e WHERE e.sector_id=(SELECT id FROM s)),'[]'::jsonb),
  'allocations', COALESCE((SELECT jsonb_agg(to_jsonb(a)) FROM daily_allocations a WHERE a.sector_id=(SELECT id FROM s) AND a.date BETWEEN (current_date-45) AND (current_date+45)),'[]'::jsonb),
  'configTables', jsonb_build_object(
    'shift_cycles', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM shift_cycles x WHERE x.sector_id=(SELECT id FROM s)),'[]'::jsonb),
    'general_settings', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM general_settings x WHERE x.sector_id=(SELECT id FROM s)),'[]'::jsonb),
    'absence_types', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM absence_types x WHERE x.sector_id=(SELECT id FROM s)),'[]'::jsonb),
    'assignment_types', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM assignment_types x WHERE x.sector_id=(SELECT id FROM s)),'[]'::jsonb),
    'vacation_rules', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM vacation_rules x WHERE x.sector_id=(SELECT id FROM s)),'[]'::jsonb),
    'reinforcement_justifications', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM reinforcement_justifications x WHERE x.sector_id=(SELECT id FROM s)),'[]'::jsonb),
    'work_station_configs', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM work_station_configs x WHERE x.sector_id=(SELECT id FROM s)),'[]'::jsonb),
    'work_stations_with_current_config', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM work_stations_with_current_config x WHERE x.sector_id=(SELECT id FROM s)),'[]'::jsonb),
    'rankings', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM rankings x WHERE x.sector_id=(SELECT id FROM s)),'[]'::jsonb),
    'ranking_entries', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM ranking_entries x WHERE x.ranking_id IN (SELECT id FROM rankings WHERE sector_id=(SELECT id FROM s))),'[]'::jsonb)
  )
)::text AS arquivo;
```

Pontos de atenção:
- Os **postos aposentados** (config encerrada sem sucessora) vêm na view mas o app os **omite**
  (regra da view de produção: config vigente = `effective_from <= hoje` e `effective_until` nulo ou `> hoje`).
- `employees` já carrega os `employee_records` aninhados e o papel (`role`) vindo de `sector_members`.

## 2. `gp-pessoal-auditoria.json`

Só a categoria `DATA` (alocações e registros — é o que o Histórico do Turno e o "criado por" usam), da
janela desejada. Padrão usado: **60 dias**. É um **array** JSON.

```sql
SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.created_at),'[]'::jsonb)::text AS arquivo
FROM audit_logs l
WHERE l.sector_id = 'SETOR_ID'::uuid
  AND l.category = 'DATA'
  AND l.created_at >= now() - interval '60 days';
```

Para uma janela fixa (ex.: desde julho): `AND l.created_at >= '2026-07-01'`. Atenção ao tamanho
(≈ 0,6 KB por registro): 16 mil registros ≈ 10 MB, pesado para carregar a cada abertura.

## Conferência rápida

Antes de subir, valide o JSON (`python3 -m json.tool arquivo.json > /dev/null`) e confira contagens:
empregados, registros, alocações e, no de auditoria, o intervalo de datas.
