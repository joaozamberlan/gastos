import assert from 'node:assert/strict';
import { test } from 'node:test';
import { marcarRepetidos } from './tela/importar.js';
import { comprasDoCartao, diasDoCartao, faturaAberta, movimentosDaConta, totaisCobrados } from './tela/openfinance.js';

const faturas = [{ id: 'nov', dueDate: '2026-11-12T00:00:00.000Z' }, { id: 'dez', dueDate: '2026-12-12T00:00:00.000Z' }];
const parcela = (n, de, mes, extra = {}, meta = {}) => ({
  description: 'LOJA DO CENTRO', amount: 50, date: '2027-01-02T03:00:00.000Z', categoryId: '08040000', operationType: 'PAGAMENTO', ...extra,
  creditCardMetadata: { installmentNumber: n, totalInstallments: de, purchaseDate: '2026-10-20T15:00:00.000Z', billForecastDate: mes, ...meta },
});
const ler = (transacoes, desde = '2027-01') => comprasDoCartao({ faturas, transacoes }, 1, desde, '2026-12-21');
const resumo = ({ itens }) => itens.map((i) => [i.descricao, i.valor, i.parcela, i.parcelas, i.primeiro_mes]);

test('junta as parcelas de uma compra, mesmo com o nome cortado e centavo de diferença', () => {
  const { itens } = ler([
    parcela(1, 4, '2026-11', { amount: 50.02 }, { billId: 'nov' }), parcela(2, 4, '2026-12', {}, { billId: 'dez' }),
    parcela(3, 4, '2027-01', { description: 'LOJA DO' }), parcela(4, 4, '2027-02', { description: 'LOJA DO' }),
  ]);
  assert.deepEqual(itens, [{
    descricao: 'LOJA DO CENTRO', valor: 5000, categoria: 'Vestuário', data_compra: '2026-10-20', parcela: 3, parcelas: 4,
    forma: 'cartao', cartao_id: 1, recorrente: 0, primeiro_mes: '2026-11', ultimo_mes: null, entrada: 0, outroMes: false,
  }]);
});

test('duas compras iguais no mesmo dia e lojas diferentes não se misturam', () => {
  const duas = [1, 2].flatMap((n) => [parcela(n, 2, `2027-0${n}`), parcela(n, 2, `2027-0${n}`), parcela(n, 2, `2027-0${n}`, { description: 'OUTRA' })]);
  assert.deepEqual(resumo(ler(duas)), [
    ['LOJA DO CENTRO', 5000, 1, 2, '2027-01'], ['LOJA DO CENTRO', 5000, 1, 2, '2027-01'], ['OUTRA', 5000, 1, 2, '2027-01']]);
});

test('a fatura fechada vale mais que a previsão, e o desencontro fica marcado', () => {
  const { itens } = ler([parcela(1, 3, '2026-12', {}, { billId: 'dez' }), parcela(2, 3, '2026-12'), parcela(3, 3, '2027-01')]);
  assert.equal(itens[0].primeiro_mes, '2026-12');
  assert.equal(itens[0].outroMes, true);
});

test('compra que já acabou não entra, e voltar o mês traz a fatura fechada', () => {
  const antiga = parcela(1, 1, '2026-12', {}, { billId: 'dez' });
  assert.deepEqual(ler([antiga]).itens, []);
  assert.deepEqual(resumo(ler([antiga], '2026-12')), [['LOJA DO CENTRO', 5000, 1, 1, '2026-12']]);
});

test('dólar vira real, a noite não muda o dia e o que é crédito fica de fora com motivo', () => {
  const { itens, fora } = ler([
    parcela(null, null, '2027-01', { amount: 10, amountInAccountCurrency: 57.3 }, { purchaseDate: null, transactionDateTime: '2026-12-20T01:30:00.000Z' }),
    parcela(null, null, '2027-01', { description: 'DATA SEM HORA' }, { purchaseDate: '2026-12-20T00:00:00.000Z' }),
    parcela(null, null, '2027-01', { amount: -300, description: 'PAGAMENTO ON LINE' }), parcela(null, null, '2027-01', { amount: -20 }),
  ]);
  assert.deepEqual(itens.map((i) => [i.valor, i.data_compra]), [[5000, '2026-12-20'], [5730, '2026-12-19']]);
  assert.deepEqual(fora, [
    { nome: 'PAGAMENTO ON LINE', valor: -30000, motivo: 'pagamento da fatura' }, { nome: 'LOJA DO CENTRO', valor: -2000, motivo: 'crédito ou estorno' }]);
});

test('importar de novo não repete, e um fixo vale uma vez por mês', () => {
  const { itens } = ler([parcela(1, 2, '2027-01'), parcela(2, 2, '2027-02'), ...['2027-01', '2027-02'].map((m) =>
    parcela(null, null, m, { description: 'STREAMING', amount: 30 }, { purchaseDate: `${m}-01T00:00:00.000Z` }))]);
  const noApp = [{ ...itens.find((i) => i.parcelas === 2), id: 1, primeiro_mes: '2027-02' },
    { id: 2, descricao: 'Streaming', valor: 3000, cartao_id: 1, recorrente: 1, parcelas: 1, primeiro_mes: '2026-01', ultimo_mes: null, entrada: 0 }];
  assert.deepEqual(marcarRepetidos(itens, noApp, 1).map((i) => i.igualA?.id), [2, 2, 1]);
});

test('a fatura aberta é a que ainda vai vencer', () => {
  assert.equal(faturaAberta({ faturas }, '2026-12-12'), '2026-12');
  assert.equal(faturaAberta({ faturas }, '2026-12-21'), '2027-01');
  assert.equal(faturaAberta({ faturas: [] }, '2026-12-21'), '2026-12');
});

test('conta separa entrada, Pix e boleto, e tira o que não é gasto', () => {
  const m = (description, amount, extra) => ({ description, amount, type: amount > 0 ? 'CREDIT' : 'DEBIT', operationType: 'PIX', date: '2026-12-05T13:00:00.000Z', categoryId: '05070000', ...extra });
  const { itens, fora } = movimentosDaConta({ transacoes: [
    m('Pix enviado  - Padaria', -12.5, { categoryId: '11010000' }), m('Transferência Recebida|Empresa|Ltda', 3200),
    m('Pagamento efetuado - Luz', -90, { operationType: 'BOLETO' }), m('Pix enviado devolvido - Fulano', 5),
    m('Pagamento de fatura', -500), m('Pix enviado Eu Mesmo', -70, { categoryId: '04000000' }), m('Rendimentos', 0.02, { categoryId: '03060000' }),
    m('Pix enviado - Outro mês', -1, { date: '2026-11-30T13:00:00.000Z' }),
  ] }, '2026-12');
  assert.deepEqual(itens.map((i) => [i.descricao, i.valor, i.forma, i.entrada, i.categoria]), [
    ['Padaria', 1250, 'pix', 0, 'Restaurantes'], ['Empresa Ltda', 320000, 'pix', 1, 'Outros'],
    ['Luz', 9000, 'boleto', 0, 'Outros'], ['Pix enviado devolvido - Fulano', 500, 'pix', 1, 'Outros']]);
  assert.deepEqual(fora.map((f) => f.motivo), ['pagamento de fatura', 'transferência entre contas suas', 'investimento']);
});

test('assinatura entra como fixa antes da próxima cobrança; cancelada, avulsa e IOF não', () => {
  const cobranca = (description, data, amount = 20.9) => parcela(null, null, data < '2026-12-05' ? '2026-12' : '2027-01', { description, amount }, { purchaseDate: `${data}T15:00:00.000Z` });
  const tresMeses = (nome, ...datas) => datas.map((d) => cobranca(nome, d));
  const { itens } = ler([
    cobranca('NETFLIX.COM', '2026-09-26'), cobranca('NETFLIX ENTRETENIMENTO', '2026-10-26'), cobranca('NETFLIX.COM', '2026-11-26', 25.9),
    ...tresMeses('SOFTWARE', '2026-10-16', '2026-11-16', '2026-12-16'),
    ...tresMeses('CANCELADA', '2026-08-10', '2026-09-10', '2026-10-10'),
    ...tresMeses('IOF INTERNACIONAL', '2026-10-16', '2026-11-16', '2026-12-16'),
    ...tresMeses('PADARIA', '2026-11-02', '2026-11-20', '2026-12-16'),
  ]);
  assert.deepEqual(itens.map((i) => [i.descricao, i.valor, i.recorrente, i.primeiro_mes]), [
    ['SOFTWARE', 2090, 1, '2027-01'], ['IOF INTERNACIONAL', 2090, 0, '2027-01'], ['PADARIA', 2090, 0, '2027-01'], ['NETFLIX.COM', 2590, 1, '2027-01']]);
});

test('dias do cartão vêm das três últimas faturas, sem o empurrão do fim de semana', () => {
  const f = (fecha, vence) => ({ billClosingDate: fecha && `${fecha}T00:00:00.000Z`, dueDate: `${vence}T00:00:00.000Z` });
  const inter = [f('2026-04-30', '2026-05-07'), f('2026-12-04', '2026-12-12'), f('2026-10-05', '2026-10-12'), f('2026-11-05', '2026-11-12')];
  assert.deepEqual(diasDoCartao({ faturas: inter }), { fechamento: 5, vencimento: 12 }, 'o dia antigo não conta mais');
  const nubank = [f('2026-09-30', '2026-10-07'), f('2026-10-31', '2026-11-09'), f('2026-11-30', '2026-12-07')];
  assert.deepEqual(diasDoCartao({ faturas: nubank }), { fechamento: 31, vencimento: 7 });
  assert.deepEqual(diasDoCartao({ faturas: [f(null, '2026-12-14')] }), { fechamento: null, vencimento: 14 });
  assert.deepEqual(diasDoCartao({ faturas: [] }), { fechamento: null, vencimento: null });
});

test('total cobrado sai em centavos, e zero é banco que não informou', () => {
  const f = (dueDate, totalAmount) => ({ dueDate: `${dueDate}T00:00:00.000Z`, totalAmount });
  assert.deepEqual(totaisCobrados({ faturas: [f('2026-11-09', 1234.5678), f('2026-12-14', 0), f('2026-12-07', null)] }), [['2026-11', 123457]]);
});
