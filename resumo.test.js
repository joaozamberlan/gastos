import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contarMes } from './tela/resumo.js';

const gasto = (valor, extra) => ({ valor, categoria: 'Compras', recorrente: 0, parcelas: 1, parcela: 1, ...extra });
const salario = { valor: 650000, categoria: 'Salário' };
const base = { passado: false, entradas: [], saidas: [], diferencas: [], saldos: [], gastos: [], terminam: [], previsto: 0 };
const contar = (extra) => contarMes({ ...base, ...extra }).map((p) => p.replaceAll('\u00a0', ' '));

test('conta o mês inteiro, e a sobra com e sem o que os outros devem', () => {
  const ultima = gasto(100000, { parcelas: 3, parcela: 3 });
  assert.deepEqual(contar({
    entradas: [salario, { valor: 50000, categoria: 'Venda' }],
    saidas: [
      { nome: 'Inter', total: 500000, cartao: { vencimento: 12 } },
      { nome: 'Azul', total: 60000, cartao: { dono: 'Ana', vencimento: null } },
      { nome: 'Pix', total: 40000 }, { nome: 'Boleto', total: 10000 },
    ],
    diferencas: [['Inter', 1234]],
    saldos: [['Bia', 50000], ['Caio', 150000], ['Ana', -60000]],
    gastos: [ultima, gasto(210000, { recorrente: 1, categoria: 'Moradia' }), gasto(100000)],
    terminam: [ultima], previsto: 200000,
  }), [
    'Entram R$ 7.000,00: salário R$ 6.500,00 e venda R$ 500,00.',
    'Os cartões somam R$ 5.600,00: Inter R$ 5.000,00 (dia 12) e Azul R$ 600,00 (cartão de Ana, só a sua parte). Fora do cartão, mais R$ 400,00 no Pix e R$ 100,00 em boleto. O banco cobrou R$ 12,34 a mais no Inter do que está aqui.',
    'Te devem R$ 2.000,00: Caio R$ 1.500,00 e Bia R$ 500,00. Você deve R$ 600,00 a Ana. Tirando a parte dos outros, seus gastos são R$ 4.100,00: R$ 1.000,00 em parcelas, R$ 2.100,00 em gastos fixos e R$ 1.000,00 à vista. A categoria que mais pesa é Moradia, com R$ 2.100,00. Um parcelamento termina neste mês e libera R$ 1.000,00 por mês.',
    'Com mais R$ 2.000,00 previstos para o dia a dia, vai sobrar R$ 900,00, contando com o que te devem. Sem isso, vai faltar R$ 1.100,00.',
  ]);
});

test('mês simples fica curto, e mês passado fala no passado', () => {
  const simples = { entradas: [salario], saidas: [{ nome: 'Inter', total: 660000, cartao: {} }], gastos: [gasto(660000)] };
  assert.deepEqual(contar({ ...simples, passado: true }), [
    'Entraram R$ 6.500,00 de salário.', 'No cartão: Inter R$ 6.600,00.',
    'Seus gastos foram R$ 6.600,00. A categoria que mais pesou é Compras, com R$ 6.600,00.', 'Faltou R$ 100,00.',
  ]);
  assert.equal(contar(simples).at(-1), 'Com o que já está lançado, vai faltar R$ 100,00.');
});

test('sem entrada não inventa sobra, e só com entrada não fala de gasto', () => {
  const [saiu, seu, fim] = contar({ saidas: [{ nome: 'Pix', total: 5000 }], gastos: [gasto(4000, { categoria: 'Outros' }), gasto(1000)] });
  assert.equal(saiu, 'Os gastos são R$ 50,00 no Pix.');
  assert.equal(seu, 'Seus gastos são R$ 50,00. Fora Outros, a categoria que mais pesa é Compras, com R$ 10,00.');
  assert.equal(fim, 'Nenhuma entrada foi cadastrada neste mês, então não dá para dizer quanto sobra.');
  assert.deepEqual(contar({ entradas: [salario] }), ['Entram R$ 6.500,00 de salário.', 'Com o que já está lançado, vai sobrar R$ 6.500,00.']);
});
