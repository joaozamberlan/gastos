import { itensDoMes, lerValor, somarMeses } from './faturas.js';

export const mesmaPalavra = (a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }) === 0;

// “Netflix.com” e “Netflix Entretenimento” são a mesma loja: basta uma palavra comprida em comum.
const palavras = (nome) => nome.toLowerCase().split(/[^\p{L}\d]+/u).filter((p) => p.length >= 5);
export const nomeParecido = (a, b) => mesmaPalavra(a, b) || palavras(a).some((p) => palavras(b).includes(p));

// O Inter manda as categorias em maiúsculas e sem acento.
const COM_ACENTO = ['Alimentação', 'Construção', 'Educação', 'Saúde', 'Serviços', 'Vestuário'];
const arrumarCategoria = (nome) =>
  COM_ACENTO.find((c) => mesmaPalavra(c, nome)) ?? (nome.charAt(0).toUpperCase() + nome.slice(1).toLowerCase() || 'Outros');

// O nome vem em colunas fixas: 22 letras da loja, 13 da cidade e o país. Fica só a loja.
export const arrumarNome = (nome) => nome.replace(/^(.{22}) .{13} \w{2,3}$/, '$1').replace(/\s+/g, ' ').trim();

const separar = (linha) =>
  [...linha.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(([, comAspas, sem]) => comAspas?.replaceAll('""', '"') ?? sem);

// Lê o CSV de fatura do Inter. `fora` traz o que não vira lançamento, com o motivo.
// shortcut: estornos ficam de fora porque o app só guarda valor positivo; aceitar negativo quando aparecer o primeiro.
export function lerFatura(texto, cartao_id, mes) {
  const [cabecalho, ...linhas] = texto.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (separar(cabecalho ?? '').join() !== 'Data,Lançamento,Categoria,Tipo,Valor') {
    throw new Error('Este arquivo não parece uma fatura do Inter em CSV.');
  }
  const itens = [];
  const fora = [];
  for (const linha of linhas) {
    const [data = '', nome = '', categoria = '', tipo = '', valorTexto = ''] = separar(linha);
    const [, dia, m, ano] = data.match(/^(\d{2})\/(\d{2})\/(\d{4})$/) ?? [];
    const [parcela, parcelas] = (tipo.match(/(\d+)\/(\d+)/) ?? [0, 1, 1]).slice(1).map(Number);
    const valor = lerValor(valorTexto);
    if (valorTexto.startsWith('-')) {
      fora.push({ data, nome, valorTexto, motivo: /^PAGAMENTO/i.test(nome) ? 'pagamento da fatura' : 'crédito ou estorno' });
    } else if (!dia || !nome.trim() || !valor || parcela < 1 || parcela > parcelas) {
      fora.push({ data, nome, valorTexto, motivo: 'linha não reconhecida' });
    } else {
      itens.push({
        descricao: arrumarNome(nome), categoria: arrumarCategoria(categoria), valor, data_compra: `${ano}-${m}-${dia}`,
        forma: 'cartao', cartao_id, recorrente: 0, parcelas, parcela, primeiro_mes: somarMeses(mes, 1 - parcela), ultimo_mes: null, entrada: 0,
      });
    }
  }
  return { itens, fora };
}

// O banco erra a categoria de muita loja. Se no app todas as compras dela têm a mesma, vale a do app.
export function categoriaDaLoja(item, lancamentos) {
  const usadas = new Set(lancamentos.filter((l) => l.entrada === item.entrada && l.descricao === item.descricao).map((l) => l.categoria));
  return usadas.size === 1 ? [...usadas][0] : item.categoria;
}

// Liga cada item ao lançamento que já está no app (`igualA`), um para um. Um fixo vale uma vez em cada mês.
// O nome não decide: o banco troca o texto da compra depois de alguns dias, e a pessoa pode ter renomeado.
const diaParecido = (a, b) => {
  const dias = Math.abs(Number(a.slice(8)) - Number(b.slice(8)));
  return Math.min(dias, 31 - dias) <= 3;
};
export function marcarRepetidos(itens, lancamentos, cartao_id) {
  const meses = [...new Set(itens.map((i) => i.primeiro_mes))];
  const livres = lancamentos.filter((l) => l.cartao_id === cartao_id).flatMap((l) =>
    (l.recorrente ? meses.flatMap((mes) => itensDoMes([l], mes).map((x) => ({ ...x, mes }))) : [l]));
  const mesmaCompra = (i, l) =>
    !l.recorrente && i.entrada === l.entrada && i.data_compra === l.data_compra && i.parcelas === l.parcelas &&
    Math.abs(i.valor - l.valor) < i.parcelas; // a divisão em parcelas sobra no máximo um centavo por parcela
  const regras = [
    (i, l) => mesmaCompra(i, l) && i.descricao === l.descricao,
    mesmaCompra,
    (i, l) => l.mes === i.primeiro_mes && i.entrada === l.entrada && i.parcelas === 1 && i.valor === l.valor,
    // Assinatura em dólar ou que subiu de preço: o valor muda, a loja e o dia não.
    (i, l) => l.mes === i.primeiro_mes && i.entrada === l.entrada && i.parcelas === 1 && nomeParecido(i.descricao, l.descricao) && diaParecido(i.data_compra, l.data_compra),
  ];
  const pares = new Map();
  for (const regra of regras) {
    for (const item of itens) {
      const n = pares.has(item) ? -1 : livres.findIndex((l) => regra(item, l));
      if (n >= 0) pares.set(item, livres.splice(n, 1)[0]);
    }
  }
  return itens.map((item) => ({ ...item, igualA: pares.get(item) ?? null }));
}
