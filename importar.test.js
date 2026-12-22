import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoriaDaLoja, lerFatura, marcarRepetidos } from './tela/importar.js';

const cab = '\uFEFF"Data","Lançamento","Categoria","Tipo","Valor"\r\n';
const linha = (data, nome, tipo, valor, categoria = 'SERVICOS') => `"${data}","${nome}","${categoria}","${tipo}","${valor}"\r\n`;
const ler = (...linhas) => lerFatura(cab + linhas.join(''), 1, '2027-01');

test('lê parcela, compra à vista e nome do banco', () => {
  const { itens, fora } = ler(
    linha('12/11/2026', 'PG  LOJA DO CENTRO     SAO PAULO     BRA', 'Parcela 2/6', 'R$ 1.050,15', 'VESTUARIO'),
    linha('20/12/2026', 'IFD*PADARIA ""DO ZE"", LTDA', 'Compra à vista', 'R$ 30,89', 'RESTAURANTES'),
  );
  assert.deepEqual(fora, []);
  assert.deepEqual(itens[0], {
    descricao: 'PG LOJA DO CENTRO', categoria: 'Vestuário', valor: 105015, data_compra: '2026-11-12', forma: 'cartao',
    cartao_id: 1, recorrente: 0, parcelas: 6, parcela: 2, primeiro_mes: '2026-12', ultimo_mes: null, entrada: 0,
  });
  assert.equal(itens[1].descricao, 'IFD*PADARIA "DO ZE", LTDA');
  assert.equal(itens[1].categoria, 'Restaurantes');
  assert.equal(itens[1].primeiro_mes, '2027-01');
  assert.equal(itens[1].parcelas, 1);
});

test('nada some em silêncio: o que não entra vem com o motivo', () => {
  const { itens, fora } = ler(
    linha('05/12/2026', 'PAGAMENTO ON LINE', 'Compra à vista', '-R$ 1.234,56'),
    linha('06/12/2026', 'LOJA', 'Compra à vista', '-R$ 10,00'),
    linha('2026-12-06', 'LOJA', 'Compra à vista', 'R$ 10,00'),
    linha('06/12/2026', 'LOJA', 'Parcela 7/6', 'R$ 10,00'),
  );
  assert.equal(itens.length, 0);
  assert.deepEqual(fora.map((f) => f.motivo), ['pagamento da fatura', 'crédito ou estorno', 'linha não reconhecida', 'linha não reconhecida']);
});

test('recusa arquivo que não é fatura do Inter', () => {
  assert.throws(() => lerFatura('a;b;c\n1;2;3', 1, '2027-01'), /fatura do Inter/);
});

const repetidos = (itens, lancamentos) =>
  marcarRepetidos(itens, lancamentos, 1).map((i) => i.igualA?.id ?? null);
const gravar = (itens) => itens.map((i, n) => ({ ...i, id: n + 1 }));

test('importar o mesmo arquivo de novo não repete nada', () => {
  const { itens } = ler(
    linha('16/12/2026', '99APP', 'Compra à vista', 'R$ 8,80'),
    linha('16/12/2026', '99APP', 'Compra à vista', 'R$ 8,80'),
    linha('12/11/2026', 'LOJA', 'Parcela 2/6', 'R$ 50,15'),
  );
  assert.deepEqual(repetidos(itens, gravar(itens)), [1, 2, 3]);
  assert.deepEqual(repetidos(itens, gravar(itens.slice(0, 1))), [1, null, null], 'duas corridas iguais no mesmo dia são duas');
});

test('reconhece a parcela do mês seguinte com outro nome e centavo de arredondamento', () => {
  const dezembro = ler(linha('21/12/2026', 'MP *ALIEXPRESS', 'Parcela 1/3', 'R$ 33,34')).itens;
  const janeiro = lerFatura(cab + linha('21/12/2026', 'MP  ALIEXPRESS         Osasco        BRA', 'Parcela 2/3', 'R$ 33,33'), 1, '2027-02').itens;
  assert.deepEqual(repetidos(janeiro, gravar(dezembro)), [1]);
});

test('usa a categoria que a loja já tem no app, se for uma só', () => {
  const item = { descricao: 'DISNEY', categoria: 'Pagamentos', entrada: 0 };
  const no = (...categorias) => categoriaDaLoja(item, categorias.map((categoria) => ({ descricao: 'DISNEY', categoria, entrada: 0 })));
  assert.equal(no('Assinaturas', 'Assinaturas'), 'Assinaturas');
  assert.equal(no('Assinaturas', 'Lazer'), 'Pagamentos', 'loja que vende de tudo fica com a do banco');
  assert.equal(no(), 'Pagamentos');
  assert.equal(categoriaDaLoja(item, [{ descricao: 'OUTRA', categoria: 'Casa', entrada: 0 }]), 'Pagamentos');
});

test('mesma data e valor em lojas diferentes: só a que falta é nova', () => {
  const { itens } = ler(
    linha('16/12/2026', 'PADARIA', 'Compra à vista', 'R$ 10,00'),
    linha('16/12/2026', 'FARMACIA', 'Compra à vista', 'R$ 10,00'),
  );
  assert.deepEqual(repetidos(itens, gravar(itens.slice(1))), [null, 1]);
});

test('assinatura já cadastrada como fixo não entra de novo, e outro cartão não conta', () => {
  const { itens } = ler(linha('15/12/2026', 'STREAMING', 'Compra à vista', 'R$ 29,66'));
  const fixo = { ...itens[0], id: 9, descricao: 'Minha assinatura', recorrente: 1, data_compra: '2026-08-15', primeiro_mes: '2026-08' };
  assert.deepEqual(repetidos(itens, [fixo]), [9]);
  assert.deepEqual(repetidos(itens, [{ ...fixo, cartao_id: 2 }]), [null]);
});

test('fixo que veio com outro valor é o mesmo pela loja e pelo dia', () => {
  const { itens } = ler(linha('16/12/2026', 'NETFLIX.COM', 'Compra à vista', 'R$ 30,29'), linha('18/12/2026', 'NETFLIX.COM', 'Compra à vista', 'R$ 9,00'));
  const fixo = { ...itens[0], id: 9, descricao: 'Netflix Entretenimento', valor: 2705, recorrente: 1, data_compra: '2026-08-15', primeiro_mes: '2026-08' };
  assert.deepEqual(repetidos(itens, [fixo]), [9, null], 'um fixo vale uma cobrança por mês');
  assert.deepEqual(repetidos(itens, [{ ...fixo, data_compra: '2026-08-04' }]), [null, null], 'outro dia é outra assinatura');
});
