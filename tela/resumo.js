import { emReais, porCategoria, somar } from './faturas.js';

const emLista = (partes) => new Intl.ListFormat('pt-BR').format(partes); // “a, b e c”
const soma = (pares) => pares.reduce((total, [, valor]) => total + valor, 0);

// O mês contado em parágrafos. Recebe os números que a tela já calculou, para os dois nunca discordarem.
// `saidas`: { nome, total, cartao } de cada forma de pagamento. `diferencas`: [cartão, quanto o banco cobrou a mais].
export function contarMes({ passado, entradas, saidas, diferencas, saldos, gastos, terminam, previsto }) {
  const resultado = (v) => `${v < 0 ? (passado ? 'faltou' : 'vai faltar') : (passado ? 'sobrou' : 'vai sobrar')} ${emReais(Math.abs(v))}`;

  const fontes = porCategoria(entradas).map(([nome, valor]) => [nome.toLowerCase(), valor]);
  const entrou = fontes.length && `${passado ? 'Entraram' : 'Entram'} ${emReais(soma(fontes))}${
    fontes.length > 1 ? `: ${emLista(fontes.map(([nome, valor]) => `${nome} ${emReais(valor)}`))}` : fontes[0][0] === 'outros' ? '' : ` de ${fontes[0][0]}`}.`;

  const cartoes = saidas.filter((s) => s.cartao).map(({ nome, total, cartao: { dono, vencimento } }) => {
    const nota = [dono && `cartão de ${dono}, só a sua parte`, vencimento && `dia ${vencimento}`].filter(Boolean).join(', ');
    return `${nome} ${emReais(total)}${nota && ` (${nota})`}`;
  });
  const fora = saidas.filter((s) => !s.cartao).map(({ nome, total }) => `${emReais(total)} ${nome === 'Pix' ? 'no Pix' : 'em boleto'}`);
  const saiu = [
    cartoes.length === 1 && `No cartão: ${cartoes[0]}.`,
    cartoes.length > 1 && `Os cartões ${passado ? 'somaram' : 'somam'} ${emReais(somar(saidas.filter((s) => s.cartao).map((s) => ({ valor: s.total }))))}: ${emLista(cartoes)}.`,
    fora.length && `${cartoes.length ? 'Fora do cartão, mais' : 'Os gastos são'} ${emLista(fora)}.`,
    diferencas.length && `O banco cobrou ${emLista(diferencas.map(([nome, d]) => `${emReais(Math.abs(d))} a ${d > 0 ? 'mais' : 'menos'} no ${nome}`))} do que está aqui.`,
  ];

  const teDevem = saldos.filter(([, saldo]) => saldo > 0).sort((a, b) => b[1] - a[1]);
  const voceDeve = saldos.filter(([, saldo]) => saldo < 0);
  const total = somar(gastos);
  const tipos = [['em parcelas', (i) => !i.recorrente && i.parcelas > 1], ['em gastos fixos', (i) => i.recorrente], ['à vista', (i) => !i.recorrente && i.parcelas === 1]]
    .map(([nome, teste]) => [nome, somar(gastos.filter(teste))]).filter(([, valor]) => valor);
  const categorias = porCategoria(gastos);
  const maior = categorias.find(([nome]) => nome !== 'Outros'); // “Outros” não diz onde o dinheiro foi
  const seu = [
    teDevem.length === 1 && `${teDevem[0][0]} te deve ${emReais(teDevem[0][1])}.`,
    teDevem.length > 1 && `Te devem ${emReais(soma(teDevem))}: ${emLista(teDevem.map(([pessoa, valor]) => `${pessoa} ${emReais(valor)}`))}.`,
    voceDeve.length && `Você deve ${emLista(voceDeve.map(([pessoa, saldo]) => `${emReais(-saldo)} a ${pessoa}`))}.`,
    total && `${total < soma(saidas.map((s) => [s.nome, s.total])) ? 'Tirando a parte dos outros, seus gastos' : 'Seus gastos'} ${passado ? 'foram' : 'são'} ${emReais(total)}${
      tipos.length > 1 ? `: ${emLista(tipos.map(([nome, valor]) => `${emReais(valor)} ${nome}`))}` : ''}.`,
    maior && `${maior === categorias[0] ? 'A' : 'Fora Outros, a'} categoria que mais ${passado ? 'pesou' : 'pesa'} é ${maior[0]}, com ${emReais(maior[1])}.`,
    terminam.length && (terminam.length === 1 ? `Um parcelamento termina neste mês e libera ${emReais(somar(terminam))} por mês.`
      : `${terminam.length} parcelamentos terminam neste mês e liberam ${emReais(somar(terminam))} por mês.`),
  ];

  const sobra = somar(entradas) - total - previsto;
  const contando = passado ? '' : previsto ? `Com mais ${emReais(previsto)} previstos para o dia a dia, ` : 'Com o que já está lançado, ';
  const frase = `${contando}${resultado(sobra)}${teDevem.length ? `, contando com o que te devem. Sem isso, ${resultado(sobra - soma(teDevem))}` : ''}.`;
  const fim = entradas.length ? frase[0].toUpperCase() + frase.slice(1)
    : 'Nenhuma entrada foi cadastrada neste mês, então não dá para dizer quanto sobra.';

  return [[entrou], saiu, seu, [fim]].map((frases) => frases.filter(Boolean).join(' ')).filter(Boolean);
}
