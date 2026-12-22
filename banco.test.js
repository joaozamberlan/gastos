import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { abrirBanco } from './banco.js';

const base = {
  descricao: 'Notebook', categoria: 'Compras', valor: 32000, data_compra: '2026-09-10',
  forma: 'cartao', cartao_id: 1, recorrente: 0, parcelas: 10, primeiro_mes: '2026-10', ultimo_mes: null, entrada: 0, minha_parte: null, pessoa: null,
};

const comCartoes = (caminho = ':memory:') => {
  const b = abrirBanco(caminho);
  b.salvarCartoes(['Inter', 'Mercado Pago', 'Nubank', 'Digio'].map((nome) => ({ nome })));
  return b;
};

test('grava, edita e exclui lançamento', () => {
  const b = comCartoes();
  b.salvarLancamento(base);
  const [l] = b.carregar().lancamentos;
  assert.deepEqual({ ...l }, { id: l.id, ...base });
  b.salvarLancamento({ ...l, valor: 33000 });
  assert.equal(b.carregar().lancamentos.length, 1);
  assert.equal(b.carregar().lancamentos[0].valor, 33000);
  b.excluirLancamento(l.id);
  assert.equal(b.carregar().lancamentos.length, 0);
});

test('recusa dados que quebrariam o cálculo', () => {
  const b = comCartoes();
  for (const ruim of [
    { valor: 0 }, { valor: 10.5 }, { parcelas: 0 }, { primeiro_mes: '2026-13' }, { data_compra: '10/09/2026' },
    { descricao: '  ' }, { cartao_id: null }, { cartao_id: 999 }, { forma: 'pix' }, { forma: 'cheque' },
    { recorrente: 1 }, { ultimo_mes: '2026-12' }, { recorrente: 1, parcelas: 1, ultimo_mes: '2026-09' },
    { entrada: 1 }, { entrada: 2, forma: 'pix', cartao_id: null },
    { minha_parte: -1 }, { minha_parte: 32000 }, { pessoa: 'João' }, { minha_parte: 0, pessoa: ' ' },
    { entrada: 1, forma: 'pix', cartao_id: null, minha_parte: 0 },
  ]) assert.throws(() => b.salvarLancamento({ ...base, ...ruim }), undefined, JSON.stringify(ruim));
  assert.equal(b.carregar().lancamentos.length, 0);
});

test('salva a lista de cartões inteira ou nada', () => {
  const b = comCartoes();
  b.salvarLancamento(base);
  const [inter, mercadoPago] = b.carregar().cartoes;
  b.salvarCartoes([{ ...inter, fechamento: 3, vencimento: 10 }, mercadoPago, { nome: 'Novo', fechamento: null, vencimento: null }]);
  const nomes = () => b.carregar().cartoes.map((c) => c.nome);
  assert.deepEqual(nomes(), ['Inter', 'Mercado Pago', 'Novo']);
  assert.equal(b.carregar().cartoes[0].fechamento, 3);
  assert.throws(() => b.salvarCartoes([mercadoPago]), undefined, 'Inter tem lançamento');
  assert.throws(() => b.salvarCartoes([inter, { nome: 'Outro', fechamento: null, vencimento: null }, { nome: 'Inter', fechamento: null, vencimento: null }]));
  assert.deepEqual(nomes(), ['Inter', 'Mercado Pago', 'Novo'], 'falha não deixa nada pela metade');
});

test('guarda a parte de cada um e o dono do cartão', () => {
  const b = comCartoes();
  b.salvarLancamentos([{ ...base, minha_parte: 0, pessoa: 'João' }, { ...base, minha_parte: 9600 }]);
  assert.deepEqual(b.carregar().lancamentos.map((l) => [l.minha_parte, l.pessoa]), [[0, 'João'], [9600, null]]);
  b.salvarCartoes(b.carregar().cartoes.map((c) => ({ ...c, dono: c.nome === 'Digio' ? 'Mãe' : null })));
  assert.deepEqual(b.carregar().cartoes.map((c) => c.dono), [null, null, null, 'Mãe']);
});

test('importa a lista de lançamentos inteira ou nada', () => {
  const b = comCartoes();
  assert.throws(() => b.salvarLancamentos([base, { ...base, valor: -1 }]));
  assert.equal(b.carregar().lancamentos.length, 0);
  b.salvarLancamentos([base, base]);
  assert.equal(b.carregar().lancamentos.length, 2);
});

test('banco da primeira versão ganha entradas e divisão sem perder o que já tinha', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'gastos-'));
  const arquivo = path.join(pasta, 'gastos.db');
  comCartoes(arquivo).salvarLancamento(base);
  const antigo = new DatabaseSync(arquivo);
  for (const coluna of ['pessoa', 'minha_parte', 'entrada']) antigo.exec(`ALTER TABLE lancamentos DROP COLUMN ${coluna}`);
  antigo.exec('DROP TABLE ajustes; ALTER TABLE cartoes DROP COLUMN dono; ALTER TABLE cartoes DROP COLUMN banco; PRAGMA user_version = 1;');
  antigo.close();

  const b = abrirBanco(arquivo);
  assert.deepEqual(b.carregar().lancamentos.map((l) => ({ ...l })), [{ id: 1, ...base }]);
  b.salvarLancamento({ ...base, entrada: 1, forma: 'pix', cartao_id: null });
  assert.equal(abrirBanco(arquivo).carregar().lancamentos.length, 2, 'abrir de novo não migra outra vez');
  if (process.platform !== 'win32') fs.rmSync(pasta, { recursive: true }); // o Windows não apaga arquivo aberto
});

test('guarda a previsão do dia a dia, e zero é sem previsão', () => {
  const b = comCartoes();
  assert.equal(b.carregar().dia_a_dia, 0);
  b.salvarDiaADia(120000);
  assert.equal(b.carregar().dia_a_dia, 120000);
  assert.throws(() => b.salvarDiaADia(-1));
});

test('preencher os dias do cartão não mexe no que a pessoa escreveu', () => {
  const b = comCartoes();
  const [inter, mp, ...resto] = b.carregar().cartoes;
  b.salvarCartoes([{ ...inter, vencimento: 20 }, mp, ...resto]);
  b.preencherDias([{ id: inter.id, fechamento: 5, vencimento: 12 }, { id: mp.id, fechamento: null, vencimento: 13 }]);
  assert.deepEqual(b.carregar().cartoes.slice(0, 2).map((c) => [c.fechamento, c.vencimento]), [[5, 20], [null, 13]]);
});

test('quem começa do zero começa sem cartões, e quem já usava fica com os seus', () => {
  assert.deepEqual(abrirBanco(':memory:').carregar().cartoes, []);
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'gastos-'));
  const arquivo = path.join(pasta, 'gastos.db');
  const voltarVersao = () => {
    const antigo = new DatabaseSync(arquivo);
    antigo.exec('ALTER TABLE cartoes DROP COLUMN banco; PRAGMA user_version = 4;');
    antigo.close();
  };
  comCartoes(arquivo).salvarLancamento(base);
  voltarVersao();
  const b = abrirBanco(arquivo);
  assert.equal(b.carregar().cartoes.length, 4);
  b.excluirLancamento(1);
  b.salvarCartoes(b.carregar().cartoes.map((c, n) => ({ ...c, vencimento: n ? null : 10 })));
  voltarVersao();
  assert.deepEqual(abrirBanco(arquivo).carregar().cartoes.map((c) => c.nome), ['Inter'], 'cartão que a pessoa preencheu fica');
  if (process.platform !== 'win32') fs.rmSync(pasta, { recursive: true }); // o Windows não apaga arquivo aberto
});
