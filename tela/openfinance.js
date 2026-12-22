import { somarMeses, ultimoMes } from './faturas.js';
import { arrumarNome, mesmaPalavra, nomeParecido } from './importar.js';

// Categorias do Pluggy pelo começo do código. O mais comprido vence: 0804 é roupa, o resto do 08 é compra.
const CATEGORIAS = {
  '07': 'Serviços', '0702': 'Educação', '0703': 'Saúde', '08': 'Compras', '0804': 'Vestuário', '0807': 'Esportes',
  '09': 'Assinaturas', '0901': 'Entretenimento', 10: 'Supermercado', 11: 'Restaurantes', 12: 'Viagem', 14: 'Entretenimento',
  17: 'Moradia', 18: 'Saúde', 19: 'Transporte', 20: 'Serviços', 21: 'Entretenimento',
};
const categoria = ({ categoryId }) => CATEGORIAS[categoryId?.slice(0, 4)] ?? CATEGORIAS[categoryId?.slice(0, 2)] ?? 'Outros';

// Hora 00:00 exata é data sem hora; as outras vêm em UTC e à noite cairiam no dia seguinte.
const dia = (data) =>
  (data.slice(11, 19) === '00:00:00' ? data.slice(0, 10) : new Date(data).toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' }));
const centavos = (t) => Math.round((t.amountInAccountCurrency ?? t.amount) * 100);
const mesesAte = (de, ate) => {
  const [a, b] = [de, ate].map((m) => m.slice(0, 4) * 12 + Number(m.slice(5, 7)));
  return b - a;
};

// A primeira fatura que ainda vai vencer. Sem faturas na conta, é a deste mês.
export function faturaAberta({ faturas }, hoje) {
  const meses = faturas.map((x) => x.dueDate.slice(0, 10)).sort();
  const aVencer = meses.find((d) => d >= hoje);
  return aVencer?.slice(0, 7) ?? (meses.length ? somarMeses(meses.at(-1).slice(0, 7), 1) : hoje.slice(0, 7));
}

// Dias do cartão pelas três últimas faturas. Fim de semana empurra o vencimento para depois e o fechamento para antes.
// Compra no dia em que a fatura fecha já cai na seguinte: é o melhor dia para compra.
export function diasDoCartao({ faturas }) {
  const dias = (campo) => faturas.filter((x) => x[campo]).map((x) => x[campo].slice(0, 10)).sort().slice(-3).map((d) => Number(d.slice(8)));
  const [fecha, vence] = [dias('billClosingDate'), dias('dueDate')];
  return { fechamento: fecha.length ? Math.max(...fecha) : null, vencimento: vence.length ? Math.min(...vence) : null };
}

// O total que o banco cobrou em cada fatura fechada, por mês de vencimento. Há banco que manda zero no lugar do total.
export const totaisCobrados = ({ faturas }) =>
  faturas.filter((x) => x.totalAmount > 0).map((x) => [x.dueDate.slice(0, 7), Math.round(x.totalAmount * 100)]);

// O banco manda cada parcela como uma linha, sem dizer de qual compra ela é. Aqui elas voltam a ser uma compra só.
// O nome pode vir cortado nas parcelas futuras, então basta um ser o começo do outro.
function juntarParcelas(linhas) {
  const compras = [];
  for (const l of linhas) {
    const mesma = l.parcelas > 1 && compras.find((c) =>
      c.data_compra === l.data_compra && c.parcelas === l.parcelas && Math.abs(c.valor - l.valor) < l.parcelas &&
      !c.linhas.some((x) => x.parcela === l.parcela) &&
      mesmaPalavra(c.descricao.slice(0, l.descricao.length), l.descricao.slice(0, c.descricao.length)));
    if (!mesma) compras.push({ ...l, linhas: [l] });
    else {
      mesma.linhas.push(l);
      if (l.descricao.length > mesma.descricao.length) mesma.descricao = l.descricao;
    }
  }
  return compras;
}

// Assinatura é a cobrança que veio também um e dois meses antes, na mesma loja e com valor próximo. Sem cobrança recente, foi cancelada.
const DIA = 86400000;
const umMesAntes = (depois, antes) => {
  const dias = (Date.parse(depois) - Date.parse(antes)) / DIA;
  return dias >= 28 && dias <= 33;
};
function acharAssinaturas(linhas, hoje) {
  const avulsas = linhas.filter((l) => l.parcelas === 1 && !/^(iof|juros)\b/i.test(l.descricao));
  const anterior = (l) => avulsas.find((a) =>
    umMesAntes(l.data_compra, a.data_compra) && nomeParecido(a.descricao, l.descricao) && Math.abs(a.valor - l.valor) <= 0.4 * Math.max(a.valor, l.valor));
  return avulsas.filter((l) => {
    const antes = Date.parse(hoje) - Date.parse(l.data_compra) <= 33 * DIA && anterior(l);
    return antes && anterior(antes) && !avulsas.some((depois) => anterior(depois) === l);
  });
}

// Compras do cartão com alguma parcela na fatura de `desde` ou depois, mais as assinaturas que ainda vão ser cobradas nela.
export function comprasDoCartao({ faturas, transacoes }, cartao_id, desde, hoje) {
  const vencimento = new Map(faturas.map((x) => [x.id, x.dueDate.slice(0, 7)]));
  const linhas = [];
  const fora = [];
  for (const t of transacoes) {
    const m = t.creditCardMetadata ?? {};
    const fechada = vencimento.get(m.billId);
    const mes = fechada ?? m.billForecastDate?.slice(0, 7) ?? dia(t.date).slice(0, 7);
    const descricao = arrumarNome(t.description).replace(/ \d+\/\d+$/, '') || 'Sem nome';
    const valor = centavos(t);
    if (valor > 0) {
      linhas.push({
        descricao, valor, mes, fechada: Boolean(fechada), categoria: categoria(t), data_compra: dia(m.purchaseDate ?? m.transactionDateTime ?? t.date),
        parcela: m.installmentNumber || 1, parcelas: Math.max(m.totalInstallments || 1, m.installmentNumber || 1),
      });
    } else if (valor < 0 && mes >= desde) {
      const pagamento = t.operationType === 'PAGAMENTO_FATURA' || /^pagamento/i.test(descricao);
      fora.push({ nome: descricao, valor, motivo: pagamento ? 'pagamento da fatura' : 'crédito ou estorno' });
    }
  }
  const assinaturas = acharAssinaturas(linhas, hoje);
  const itens = juntarParcelas(linhas).filter((c) => c.linhas.some((l) => l.mes >= desde || assinaturas.includes(l))).map(({ linhas: todas, mes, fechada, ...c }) => {
    // A fatura que já fechou vale mais que a previsão, que às vezes vem um mês errada.
    const fechadas = todas.filter((l) => l.fechada).sort((a, b) => a.parcela - b.parcela);
    const abertas = todas.filter((l) => !l.fechada).sort((a, b) => a.parcela - b.parcela);
    const certa = fechadas.at(-1) ?? abertas[0];
    const recorrente = Number(assinaturas.includes(certa));
    const primeiro_mes = recorrente && certa.mes < desde ? desde : somarMeses(certa.mes, 1 - certa.parcela);
    return {
      ...c, valor: (abertas.at(-1) ?? certa).valor, forma: 'cartao', cartao_id, recorrente, primeiro_mes, ultimo_mes: null, entrada: 0,
      parcela: Math.min(c.parcelas, Math.max(1, mesesAte(primeiro_mes, desde) + 1)),
      outroMes: abertas.some((l) => l.mes !== somarMeses(primeiro_mes, l.parcela - 1)),
    };
  });
  return { itens: itens.filter((i) => i.recorrente || ultimoMes(i) >= desde).sort((a, b) => b.data_compra.localeCompare(a.data_compra)), fora };
}

const FORA_DA_CONTA = [
  [(t) => /pagamento (de )?fatura/i.test(t.description) || t.categoryId === '05100000', 'pagamento de fatura'],
  [(t) => t.categoryId?.startsWith('04'), 'transferência entre contas suas'],
  [(t) => t.categoryId?.startsWith('03'), 'investimento'],
];
const nomeNaConta = (texto) => texto
  .replace(/^(?:Pix|Transferência|Pagamento)(?: Pix)? (?:enviad|recebid|efetuad)[oa](?: pelo Pix)?\s*[-|]?\s*(?!devolvid)(?=\S)/i, '')
  .replace(/[|\s]+/g, ' ').trim() || 'Sem nome';

// Entradas e saídas da conta em um mês. shortcut: débito e saque entram como Pix, até o app ter essas formas de pagamento.
export function movimentosDaConta({ transacoes }, mes) {
  const itens = [];
  const fora = [];
  for (const t of transacoes) {
    const data_compra = dia(t.date);
    const valor = Math.abs(centavos(t));
    if (!valor || data_compra.slice(0, 7) !== mes) continue;
    const motivo = FORA_DA_CONTA.find(([teste]) => teste(t))?.[1];
    if (motivo) {
      fora.push({ nome: nomeNaConta(t.description), valor: centavos(t), motivo });
      continue;
    }
    const entrada = Number(t.type === 'CREDIT');
    const boleto = !entrada && ['BOLETO', 'CONVENIO_ARRECADACAO'].includes(t.operationType);
    itens.push({
      descricao: nomeNaConta(t.description), categoria: entrada ? 'Outros' : categoria(t), valor, data_compra,
      forma: boleto ? 'boleto' : 'pix', cartao_id: null, recorrente: 0, parcelas: 1, parcela: 1, primeiro_mes: mes, ultimo_mes: null, entrada,
    });
  }
  return { itens: itens.sort((a, b) => b.data_compra.localeCompare(a.data_compra)), fora };
}
