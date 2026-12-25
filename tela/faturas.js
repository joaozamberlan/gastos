// Meses são 'AAAA-MM', datas são 'AAAA-MM-DD' e valores são centavos inteiros.

const indice = (mes) => {
  const [ano, m] = mes.split('-').map(Number);
  return ano * 12 + m - 1;
};

export function somarMeses(mes, n) {
  const i = indice(mes) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

// Mês em que vence a fatura onde a compra cai. Compra no dia do fechamento já vai para a próxima.
export function mesDaFatura(data, cartao) {
  const mes = data.slice(0, 7);
  if (!cartao?.fechamento || !cartao?.vencimento) return mes;
  const [ano, m, dia] = data.split('-').map(Number);
  const ultimoDia = new Date(ano, m, 0).getDate();
  const jaFechou = dia >= Math.min(cartao.fechamento, ultimoDia);
  const venceNoMesSeguinte = cartao.vencimento <= cartao.fechamento;
  return somarMeses(mes, jaFechou + venceNoMesSeguinte);
}

// O mês da fatura que se paga agora. Depois do último vencimento do mês, a atual já é a do mês seguinte.
export function mesAtual(hoje, vencimentos) {
  const venceramTodas = vencimentos.length > 0 && Number(hoje.slice(8)) > Math.max(...vencimentos);
  return somarMeses(hoje.slice(0, 7), Number(venceramTodas));
}

export function ultimoMes(l) {
  return l.recorrente ? l.ultimo_mes : somarMeses(l.primeiro_mes, l.parcelas - 1);
}

export function itensDoMes(lancamentos, mes) {
  return lancamentos
    .filter((l) => l.primeiro_mes <= mes && (ultimoMes(l) ?? mes) >= mes)
    .map((l) => ({ ...l, parcela: indice(mes) - indice(l.primeiro_mes) + 1 }));
}

// Mudança num fixo que só vale de `mes` em diante: o antigo termina no mês anterior e nasce outro.
export const dividirFixo = (antigo, novo, mes) => [
  { ...antigo, ultimo_mes: somarMeses(mes, -1) },
  { ...novo, id: undefined, primeiro_mes: mes, data_compra: novo.data_compra === antigo.data_compra ? dataDoFixo(antigo, mes) : novo.data_compra },
];

// O dia em que o fixo é cobrado na fatura de `mes`: a primeira cobrança, tantos meses depois.
export function dataDoFixo({ data_compra, primeiro_mes }, mes) {
  const destino = somarMeses(data_compra.slice(0, 7), indice(mes) - indice(primeiro_mes));
  const ultimoDia = new Date(...destino.split('-').map(Number), 0).getDate();
  return `${destino}-${String(Math.min(data_compra.slice(8), ultimoDia)).padStart(2, '0')}`;
}

// Parcelas que ainda vão vencer. Sem o dia de vencimento do cartão, a do mês atual conta como não paga.
export function parcelasRestantes(l, cartao, hoje) {
  const mesAtual = hoje.slice(0, 7);
  const jaVenceu = cartao?.vencimento && Number(hoje.slice(8)) > cartao.vencimento;
  const proximo = jaVenceu ? somarMeses(mesAtual, 1) : mesAtual;
  return Math.min(l.parcelas, Math.max(0, indice(ultimoMes(l)) - indice(proximo) + 1));
}

export const dinheiro = (centavos) =>
  (centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const emReais = (centavos) => `R$ ${dinheiro(centavos)}`;

export const somar = (itens) => itens.reduce((total, i) => total + i.valor, 0);

// Pares [categoria, total], do maior para o menor.
export function porCategoria(itens) {
  const totais = new Map();
  for (const i of itens.filter((x) => x.valor)) totais.set(i.categoria, (totais.get(i.categoria) ?? 0) + i.valor);
  return [...totais].sort((a, b) => b[1] - a[1]);
}

// O item com o valor que é seu. Sem divisão, a compra é toda sua.
export const minhaParte = (i) => ({ ...i, valor: i.minha_parte ?? i.valor });

// Quanto ainda falta gastar da previsão do dia a dia: cada compra à vista lançada no mês ocupa o lugar dela.
export const faltaDoDiaADia = (gastos, previsto) =>
  Math.max(0, previsto - somar(gastos.filter((i) => !i.recorrente && i.parcelas === 1)));

// Saldo com cada pessoa: positivo é o que ela te deve, negativo é o que você deve a ela.
export function acertos(itens, cartoes) {
  const saldos = new Map();
  for (const i of itens.filter((x) => !x.entrada)) {
    const dono = cartoes.find((c) => c.id === i.cartao_id)?.dono;
    const minha = minhaParte(i).valor;
    const [pessoa, valor] = dono ? [dono, -minha] : [i.pessoa ?? 'Sem nome', i.valor - minha];
    if (valor) saldos.set(pessoa, (saldos.get(pessoa) ?? 0) + valor);
  }
  return saldos;
}

// '1.234,56', '1234,5', '12.50' e 'R$ 10' viram centavos; o que não for valor positivo vira null.
export function lerValor(texto) {
  let s = texto.replace(/R\$|\s/g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replaceAll('.', '');
  else if (!/^\d+([.,]\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s.replace(',', '.')) * 100) || null;
}
