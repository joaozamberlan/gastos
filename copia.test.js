import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { abrirBanco } from './banco.js';
import { copiarHoje } from './copia.js';

const gasto = (descricao) => ({
  descricao, categoria: 'Outros', valor: 1000, data_compra: '2026-12-21', forma: 'pix', cartao_id: null,
  recorrente: 0, parcelas: 1, primeiro_mes: '2026-12', ultimo_mes: null, entrada: 0,
});

test('guarda uma cópia por dia que abre sozinha, e só as 30 últimas', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gastos-'));
  const arquivo = path.join(dir, 'gastos.db');
  const copias = path.join(dir, 'copias');
  copiarHoje(arquivo, copias, '2026-12-20');
  assert.equal(fs.existsSync(arquivo) || fs.existsSync(copias), false, 'sem banco não há o que copiar');

  const banco = abrirBanco(arquivo);
  banco.salvarLancamento(gasto('antes'));
  copiarHoje(arquivo, copias, '2026-12-21');
  banco.salvarLancamento(gasto('depois'));
  copiarHoje(arquivo, copias, '2026-12-21');
  const copia = new DatabaseSync(path.join(copias, 'gastos-2026-12-21.db'));
  const daCopia = copia.prepare('SELECT descricao FROM lancamentos').all();
  copia.close(); // aberta, o Windows não deixaria apagar
  assert.deepEqual(daCopia.map((l) => l.descricao), ['antes'], 'a segunda cópia do dia não troca a primeira');

  fs.writeFileSync(path.join(copias, 'minha.db'), '');
  for (let n = 1; n <= 31; n++) copiarHoje(arquivo, copias, `2027-01-${String(n).padStart(2, '0')}`);
  const nomes = fs.readdirSync(copias).sort();
  assert.equal(nomes.length, 31);
  assert.equal(nomes[0], 'gastos-2027-01-02.db');
  assert.equal(nomes.at(-1), 'minha.db', 'arquivo que não é cópia fica');
  if (process.platform !== 'win32') fs.rmSync(dir, { recursive: true }); // o Windows não apaga arquivo aberto
});
