import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mesAtual, dataDoFixo, dividirFixo, somarMeses, mesDaFatura, itensDoMes, ultimoMes, parcelasRestantes, somar, lerValor, minhaParte, acertos, porCategoria, faltaDoDiaADia } from './tela/faturas.js';

const compra = { valor: 10000, recorrente: 0, parcelas: 10, primeiro_mes: '2026-09', ultimo_mes: null };
const fixo = { valor: 5000, recorrente: 1, parcelas: 1, data_compra: '2026-09-10', primeiro_mes: '2026-09', ultimo_mes: null };

test('soma meses atravessando o ano', () => {
  assert.equal(somarMeses('2026-12', 1), '2027-01');
  assert.equal(somarMeses('2027-01', -1), '2026-12');
  assert.equal(somarMeses('2026-09', 17), '2028-02');
});

test('mês da fatura respeita fechamento e vencimento', () => {
  const venceDepois = { fechamento: 3, vencimento: 10 };
  assert.equal(mesDaFatura('2026-12-02', venceDepois), '2026-12');
  assert.equal(mesDaFatura('2026-12-03', venceDepois), '2027-01', 'no dia do fechamento já é a próxima');
  const viraOMes = { fechamento: 25, vencimento: 5 };
  assert.equal(mesDaFatura('2026-11-24', viraOMes), '2026-12');
  assert.equal(mesDaFatura('2026-11-25', viraOMes), '2027-01');
});

test('fechamento dia 31 vale como último dia em mês curto', () => {
  assert.equal(mesDaFatura('2027-02-28', { fechamento: 31, vencimento: 10 }), '2027-04');
  assert.equal(mesDaFatura('2027-02-27', { fechamento: 31, vencimento: 10 }), '2027-03');
});

test('sem cartão ou sem dias cadastrados, vale o mês da data', () => {
  assert.equal(mesDaFatura('2026-12-28', undefined), '2026-12');
  assert.equal(mesDaFatura('2026-12-28', { fechamento: null, vencimento: null }), '2026-12');
});

test('contador de parcela é calculado e para na última', () => {
  const parcela = (mes) => itensDoMes([compra], mes)[0]?.parcela;
  assert.equal(parcela('2026-08'), undefined);
  assert.equal(parcela('2026-09'), 1);
  assert.equal(parcela('2026-12'), 4);
  assert.equal(parcela('2027-06'), 10);
  assert.equal(parcela('2027-07'), undefined);
  assert.equal(ultimoMes(compra), '2027-06');
});

test('fixo continua até ser encerrado', () => {
  assert.equal(itensDoMes([fixo], '2030-01').length, 1);
  assert.equal(ultimoMes(fixo), null);
  const encerrado = { ...fixo, ultimo_mes: '2026-11' };
  assert.equal(itensDoMes([encerrado], '2026-11').length, 1);
  assert.equal(itensDoMes([encerrado], '2026-12').length, 0);
});

test('parcelas restantes não contam a fatura que já venceu', () => {
  const cartao = { vencimento: 10 };
  assert.equal(parcelasRestantes(compra, cartao, '2026-12-10'), 7, 'no dia do vencimento ainda conta');
  assert.equal(parcelasRestantes(compra, cartao, '2026-12-21'), 6);
  assert.equal(parcelasRestantes(compra, { vencimento: null }, '2026-12-21'), 7);
  assert.equal(parcelasRestantes(compra, cartao, '2027-06-21'), 0);
  assert.equal(parcelasRestantes(compra, cartao, '2026-01-05'), 10, 'compra que ainda vai começar');
});

test('novo valor de um fixo não mexe nos meses passados', () => {
  const partes = dividirFixo({ ...fixo, id: 7 }, { ...fixo, id: 7, valor: 6000 }, '2026-12');
  const valor = (mes) => itensDoMes(partes, mes).map((i) => i.valor);
  assert.deepEqual(['2026-09', '2026-11', '2026-12', '2028-01'].map(valor), [[5000], [5000], [6000], [6000]]);
  assert.deepEqual(partes.map((p) => p.id), [7, undefined]);
});

test('soma em centavos', () => {
  assert.equal(somar(itensDoMes([compra, fixo], '2026-10')), 15000);
  assert.equal(somar([]), 0);
});

test('divide a compra e fecha o acerto com cada pessoa', () => {
  const cartoes = [{ id: 1, dono: null }, { id: 2, dono: 'Mãe' }];
  const itens = [
    { ...compra, cartao_id: 1 }, // toda minha
    { ...compra, cartao_id: 1, minha_parte: 0, pessoa: 'João' }, // emprestei o cartão
    { ...compra, cartao_id: 1, minha_parte: 4000, pessoa: 'Mãe' }, // ela me deve 60
    { ...compra, cartao_id: 2, minha_parte: 3000 }, // cartão dela, 30 meus
    { ...fixo, cartao_id: 2 }, // cartão dela, toda minha
    { ...fixo, cartao_id: null, entrada: 1 },
  ];
  assert.deepEqual(itens.map((i) => minhaParte(i).valor), [10000, 0, 4000, 3000, 5000, 5000]);
  assert.deepEqual([...acertos(itens, cartoes)], [['João', 10000], ['Mãe', 6000 - 3000 - 5000]]);
  assert.deepEqual([...acertos([itens[0]], cartoes)], []);
});

test('soma por categoria só o que é meu', () => {
  const itens = [
    { valor: 1000, categoria: 'Lazer' }, { valor: 5000, categoria: 'Casa', minha_parte: 3000 },
    { valor: 500, categoria: 'Lazer' }, { valor: 9900, categoria: 'Saúde', minha_parte: 0 },
  ].map(minhaParte);
  assert.deepEqual(porCategoria(itens), [['Casa', 3000], ['Lazer', 1500]]);
});

test('lê valores digitados em formato brasileiro', () => {
  for (const [texto, centavos] of [
    ['1.234,56', 123456], ['1234,56', 123456], ['R$ 89,9', 8990], ['10', 1000],
    ['12.50', 1250], ['1.234', 123400], ['1.234.567,00', 123456700], ['0,29', 29],
  ]) assert.equal(lerValor(texto), centavos, texto);
  for (const texto of ['', 'abc', '0', '0,00', '-5', '1,234', '12,3,4', '1.23.4'])
    assert.equal(lerValor(texto), null, texto);
});

test('compra à vista ocupa o lugar dela na previsão; fixo e parcela não', () => {
  const gastos = [
    { valor: 30000, recorrente: 0, parcelas: 1 }, { valor: 7000, recorrente: 1, parcelas: 1 }, { valor: 9000, recorrente: 0, parcelas: 3 },
  ];
  assert.equal(faltaDoDiaADia(gastos, 100000), 70000);
  assert.equal(faltaDoDiaADia(gastos, 20000), 0, 'passou da previsão');
  assert.equal(faltaDoDiaADia(gastos, 0), 0);
});

test('fatura atual é a que ainda vai vencer', () => {
  const dias = [12, 13, 7];
  assert.equal(mesAtual('2026-12-13', dias), '2026-12', 'no dia do último vencimento ainda é a deste mês');
  assert.equal(mesAtual('2026-12-14', dias), '2027-01');
  assert.equal(mesAtual('2026-12-21', dias), '2027-01');
  assert.equal(mesAtual('2027-01-05', dias), '2027-01');
  assert.equal(mesAtual('2026-12-21', []), '2026-12', 'sem vencimento cadastrado, vale o calendário');
});

test('melhor dia 6 e vencimento 12: a compra do dia 5 ainda entra na fatura', () => {
  const inter = { fechamento: 6, vencimento: 12 };
  assert.deepEqual(['2026-12-21', '2027-01-05', '2027-01-06'].map((d) => mesDaFatura(d, inter)), ['2027-01', '2027-01', '2027-02']);
});

test('o fixo cai no mesmo dia todo mês, e continua assim depois de mudar o valor', () => {
  const netflix = { ...fixo, data_compra: '2026-11-26', primeiro_mes: '2026-12' };
  assert.equal(dataDoFixo(netflix, '2026-12'), '2026-11-26');
  assert.equal(dataDoFixo(netflix, '2027-01'), '2026-12-26');
  assert.equal(dataDoFixo({ ...netflix, data_compra: '2026-12-31', primeiro_mes: '2027-01' }, '2027-03'), '2027-02-28', 'mês curto');
  const [, novo] = dividirFixo(netflix, { ...netflix, valor: 6000 }, '2027-03');
  assert.equal(novo.data_compra, '2027-02-26');
  assert.equal(dataDoFixo(novo, '2027-04'), '2027-03-26');
  assert.equal(dividirFixo(netflix, { ...netflix, data_compra: '2027-02-10' }, '2027-03')[1].data_compra, '2027-02-10', 'data que a pessoa escreveu fica');
});
