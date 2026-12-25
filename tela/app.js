import { acertos, dataDoFixo, dinheiro, dividirFixo, emReais, faltaDoDiaADia, itensDoMes, lerValor, mesAtual, mesDaFatura, minhaParte, parcelasRestantes, porCategoria, somar, somarMeses, ultimoMes } from './faturas.js';
import { categoriaDaLoja, lerFatura, marcarRepetidos, mesmaPalavra } from './importar.js';
import { comprasDoCartao, diasDoCartao, faturaAberta, movimentosDaConta, totaisCobrados } from './openfinance.js';
import { contarMes } from './resumo.js';

const { banco } = window;
const $ = (id) => document.getElementById(id);
const hoje = () => new Date().toLocaleDateString('sv'); // AAAA-MM-DD no fuso local

const CATEGORIAS = [
  ['Alimentação', 'Assinaturas', 'Compras', 'Educação', 'Lazer', 'Moradia', 'Revenda', 'Saúde', 'Transporte', 'Outros'],
  ['Revenda', 'Salário', 'Venda', 'Outros'], // de entrada
];

let dados = { cartoes: [], lancamentos: [], dia_a_dia: 0 };
let mes; // começa na fatura atual, assim que os dados chegam
let inicioDaFaixa;
let soCategoria = null; // quando a pessoa clica numa categoria, a lista mostra só ela
let tela = 'mes';
let destinoAberto = null; // cartão, Pix ou boleto escolhido na tela do mês; nulo é a visão geral
const NA_VISAO_GERAL = 5; // lançamentos de cada cartão
let categoriaAberta = null; // na tela de categorias; continua a mesma quando o mês muda

// Formatação

const formatarMes = (m, opcoes) => new Date(`${m}-15T12:00`).toLocaleDateString('pt-BR', opcoes);
const mesLongo = (m) => formatarMes(m, { month: 'long', year: 'numeric' });
const mesCurto = (m) => `${formatarMes(m, { month: 'short' }).replace('.', '')}/${m.slice(2, 4)}`;
const dataCurta = (d) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(2, 4)}`;
const tipo = (i) => (i.recorrente ? 'Fixo' : i.parcelas === 1 ? (i.entrada ? 'Uma vez' : 'À vista') : `Parcela ${i.parcela}/${i.parcelas}`);

function el(tag, props = {}, ...filhos) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...filhos);
  return e;
}
const celula = (texto, className = '') => el('td', { className }, texto);
const corDoValor = (centavos) => (centavos < 0 ? 'falta' : centavos ? '' : 'zero');
const celulaValor = (centavos) => celula(dinheiro(centavos), `num ${corDoValor(centavos)}`);
const cabecalho = (...colunas) =>
  el('thead', {}, el('tr', {}, ...colunas.map(([texto, className = '']) => el('th', { className }, texto))));
const placar = (tag, centavos, className = '') =>
  el(tag, { className: `placar ${className}` }, el('small', {}, 'R$'), dinheiro(centavos));
const numeros = (...pares) => pares.map(([nome, valor]) => el('div', {}, el('dt', {}, nome), valor));

// Acima de 24 os blocos não cabem na coluna, e o texto ao lado já diz o número.
const blocos = (cheios, total) => el('span', { className: 'blocos', ariaHidden: 'true' },
  ...Array.from({ length: total > 24 ? 0 : total }, (_, n) => el('i', { className: n < cheios ? 'cheio' : '' })));

let relogioDoAviso;
function avisar(texto) {
  $('aviso').textContent = texto;
  clearTimeout(relogioDoAviso);
  relogioDoAviso = setTimeout(() => { $('aviso').textContent = ''; }, 5000);
}

function confirmar(titulo, texto) {
  const dialogo = $('dialogo-confirmar');
  $('titulo-confirmar').textContent = titulo;
  $('texto-confirmar').textContent = texto;
  dialogo.returnValue = '';
  dialogo.showModal();
  return new Promise((responder) => { dialogo.onclose = () => responder(dialogo.returnValue === 'sim'); });
}

// Destino é por onde o gasto sai: um cartão, Pix ou boleto. Entrada fica num grupo só dela.

const ENTRADAS = { id: 'entrada', nome: 'Entradas' };
const destinoDe = (l) => (l.entrada ? ENTRADAS.id : l.forma === 'cartao' ? `cartao:${l.cartao_id}` : l.forma);
const destinos = () => [
  ...dados.cartoes.map((cartao) => ({ id: `cartao:${cartao.id}`, nome: cartao.nome, cartao })),
  { id: 'pix', nome: 'Pix' },
  { id: 'boleto', nome: 'Boleto' },
];
const itensDe = (itens, destino) => itens.filter((i) => destinoDe(i) === destino.id);
const donoDe = (i) => dados.cartoes.find((c) => c.id === i.cartao_id)?.dono;

// Gasto é só a sua parte. O que sai por uma forma é a fatura inteira, menos em cartão de outra pessoa.
const gastosDe = (itens) => itens.filter((i) => !i.entrada).map(minhaParte);
const saidasDe = (itens) => itens.filter((i) => !i.entrada).map((i) => (donoDe(i) ? minhaParte(i) : i));
// Só nos próximos meses: do mês atual para trás vale o que foi lançado.
const previstoEm = (m, itens) => (m > hoje().slice(0, 7) ? faltaDoDiaADia(gastosDe(itens), dados.dia_a_dia) : 0);
const textoAcerto = (pessoa, saldo) => (saldo > 0 ? `${pessoa} te deve` : `Você deve a ${pessoa}`);

// Quem já apareceu numa compra ou num cartão. Reaproveita o nome para “joão” e “João” não virarem duas pessoas.
function listarPessoas() {
  const nomes = new Set([...dados.cartoes.map((c) => c.dono), ...dados.lancamentos.map((l) => l.pessoa)].filter(Boolean));
  $('pessoas').replaceChildren(...[...nomes].map((nome) => new Option('', nome)));
}
function nomeDaPessoa(texto) {
  const nome = texto.trim();
  return [...$('pessoas').options].find((o) => mesmaPalavra(o.value, nome))?.value ?? nome;
}
// Só contam os cartões com fatura neste mês.
function faturaAtual() {
  const usados = new Set(itensDoMes(dados.lancamentos, hoje().slice(0, 7)).map((i) => i.cartao_id));
  return mesAtual(hoje(), dados.cartoes.filter((c) => c.vencimento && usados.has(c.id)).map((c) => c.vencimento));
}
const dozeMeses = (inicio) => Array.from({ length: 12 }, (_, n) => somarMeses(inicio, n));

// Tela do mês

function desenharMes() {
  const comUso = destinos().filter((d) => dados.lancamentos.some((l) => destinoDe(l) === d.id));
  const aberto = tela === 'mes' ? comUso.find((d) => d.id === destinoAberto) : undefined;
  const filtrados = (todos) => (aberto ? itensDe(todos, aberto) : todos);
  const doMes = itensDoMes(dados.lancamentos, mes);
  const itens = filtrados(doMes);
  const gastos = gastosDe(itens);
  const entradas = itensDe(itens, ENTRADAS);
  const categoriasDoMes = porCategoria(gastos);
  const terminam = gastos.filter((i) => i.valor && i.parcelas > 1 && i.parcela === i.parcelas);
  $('nome-mes').textContent = mesLongo(mes);
  $('sobre-mes').textContent = tela === 'categorias' ? resumoDaCategoria(categoriasDoMes) : [
    mes === faturaAtual() && 'Fatura atual',
    itens.length === 1 ? '1 lançamento' : `${itens.length || 'Nenhum'} lançamento${itens.length ? 's' : ''}`,
    terminam.length && (terminam.length === 1 ? '1 parcelamento termina neste mês' : `${terminam.length} parcelamentos terminam neste mês`),
  ].filter(Boolean).join(' · ');
  $('hoje').hidden = mes === faturaAtual();
  $('faixa').hidden = $('resumo').hidden = !dados.lancamentos.length;
  desenharNovidades();

  $('filtro-destino').hidden = tela !== 'mes' || comUso.length < 2;
  $('filtro-destino').replaceChildren(...[{ id: null, nome: 'Visão geral' }, ...comUso].map((d) => {
    const botao = el('button', { type: 'button', onclick: () => abrirDestino(d.id) }, d.nome);
    botao.setAttribute('aria-pressed', d.id === (aberto?.id ?? null));
    return botao;
  }));

  if (mes < inicioDaFaixa) inicioDaFaixa = mes;
  if (mes > somarMeses(inicioDaFaixa, 11)) inicioDaFaixa = somarMeses(mes, -11);
  const naFaixa = (i) => tela !== 'categorias' || !categoriaAberta || i.categoria === categoriaAberta;
  const totais = dozeMeses(inicioDaFaixa).map((m) => {
    const todos = filtrados(itensDoMes(dados.lancamentos, m));
    return [m, somar(aberto ? saidasDe(todos) : gastosDe(todos).filter(naFaixa))];
  });
  $('faixa').ariaLabel = aberto ? `Total de cada mês: ${aberto.nome}`
    : `Gastos de cada mês${tela === 'categorias' && categoriaAberta ? ` em ${categoriaAberta}` : ''}`;
  const maior = Math.max(1, ...totais.map(([, total]) => total));
  $('faixa').replaceChildren(...totais.map(([m, total]) => {
    const barra = el('span', { className: 'barra' });
    barra.style.height = `${(total / maior) * 100}%`;
    const botao = el('button', { type: 'button', onclick: () => { irPara(m); $('faixa').querySelector('[aria-pressed=true]').focus(); } },
      el('span', { className: 'placar' }, el('small', {}, 'R$'), Math.round(total / 100).toLocaleString('pt-BR')),
      el('span', { className: 'coluna' }, barra),
      el('span', { className: 'rotulo' }, mesCurto(m)));
    botao.setAttribute('aria-pressed', m === mes);
    return botao;
  }));

  const previsto = previstoEm(mes, itens);
  const sobra = somar(entradas) - somar(gastos) - previsto;
  const total = somar(saidasDe(itens));
  const deOutros = total - somar(gastos);
  $('resumo').replaceChildren(...(aberto ? numeros(
    [aberto.cartao ? 'Fatura' : 'Total', placar('dd', total)],
    ['Sua parte', placar('dd', somar(gastos))],
    ['De outras pessoas', placar('dd', deOutros, corDoValor(deOutros))],
  ) : numeros(
    [previsto ? `Gastos, mais ${emReais(previsto)} previstos` : 'Gastos', placar('dd', somar(gastos))],
    ['Entradas', placar('dd', somar(entradas), corDoValor(somar(entradas)))],
    !entradas.length ? ['Sobra', el('dd', { className: 'placar zero' }, '–')]
      : [sobra < 0 ? 'Falta' : 'Sobra', placar('dd', Math.abs(sobra), corDoValor(sobra))],
  )));

  const usados = [ENTRADAS, ...destinos()].filter((d) => itensDe(itens, d).length);
  desenharFormas(comUso.filter((d) => itensDe(doMes, d).length), saidasDe(doMes), aberto);
  const saldos = [...acertos(itens, dados.cartoes)].filter(([, saldo]) => saldo);
  $('acertos').hidden = !saldos.length;
  $('lista-acertos').replaceChildren(...saldos.map(([pessoa, saldo]) => el('li', {}, el('div', {},
    el('span', { className: 'rotulo', title: pessoa }, textoAcerto(pessoa, saldo)), el('span'),
    el('span', { className: 'placar' }, dinheiro(Math.abs(saldo)))))));

  $('seu-mes').hidden = Boolean(aberto) || !itens.length;
  $('texto-mes').replaceChildren(...contarMes({
    passado: mes < faturaAtual(), entradas, gastos, terminam, previsto, saldos,
    saidas: usados.filter((d) => d !== ENTRADAS).map((d) => ({ ...d, total: somar(itensDe(saidasDe(itens), d)) })),
    diferencas: usados.filter((d) => d.cartao).map((d) => [d.nome, diferencaDoBanco(d.cartao, itensDe(itens, d))]).filter(([, diferenca]) => diferenca),
  }).map((texto) => el('p', {}, ...texto.split(/(R\$\s[\d.]+,\d\d)/).map((parte, n) => (n % 2 ? el('b', {}, parte) : parte)))));

  if (!categoriasDoMes.some(([categoria]) => categoria === soCategoria)) soCategoria = null;
  $('categorias').hidden = !categoriasDoMes.length;
  $('lista-categorias').replaceChildren(...categoriasDoMes.map(([categoria, total]) => {
    const botao = el('button', { type: 'button', value: categoria, title: `Ver só ${categoria}`, onclick: () => filtrar(categoria) },
      ...linhaDeTotal(categoria, total, somar(gastos)));
    botao.setAttribute('aria-pressed', categoria === soCategoria);
    return el('li', {}, botao);
  }));

  const lista = soCategoria ? itens.filter((i) => !i.entrada && i.categoria === soCategoria) : itens;
  const resumir = (d) => !aberto && !soCategoria && comUso.length > 1 && d !== ENTRADAS;
  const grupos = usados.filter((d) => itensDe(lista, d).length).map((d) => desenharGrupo(d, itensDe(lista, d), resumir(d)));
  if (soCategoria) {
    grupos.unshift(el('p', { className: 'filtro' }, `Mostrando só ${soCategoria}`,
      el('button', { type: 'button', className: 'secundario', onclick: () => filtrar(soCategoria) }, 'Mostrar tudo')));
  }
  $('grupos').replaceChildren(...(grupos.length ? grupos : [desenharVazio(aberto)]));
  desenharCategorias(gastos, categoriasDoMes);
}

function abrirDestino(id) {
  destinoAberto = id;
  soCategoria = null;
  desenharMes();
  scrollTo(0, 0);
  $('filtro-destino').querySelector('[aria-pressed=true]').focus({ preventScroll: true });
}

// Desenhar troca os botões; o foco volta para o que foi clicado.
function redesenharCom(lista, categoria) {
  desenharMes();
  [...$(lista).querySelectorAll('button')].find((b) => b.value === categoria)?.focus({ preventScroll: true });
}
function filtrar(categoria) {
  soCategoria = categoria === soCategoria ? null : categoria;
  redesenharCom('lista-categorias', categoria);
}

const linhaDeTotal = (nome, total, soma) => [
  el('span', { className: 'rotulo' }, nome), blocos(Math.ceil((total / soma) * 10), 10),
  el('span', { className: 'placar' }, dinheiro(total))];

function desenharFormas(usados, saidas, aberto) {
  const linha = (nome, total) => linhaDeTotal(nome, total, somar(saidas));
  const cartoes = usados.filter((d) => d.cartao);
  const linhas = usados.map((d) => {
    const botao = el('button', { type: 'button', title: `Ver só ${d.nome}`, onclick: () => abrirDestino(d === aberto ? null : d.id) },
      ...linha(d.nome, somar(itensDe(saidas, d))));
    botao.setAttribute('aria-pressed', d === aberto);
    return el('li', {}, botao);
  });
  if (cartoes.length > 1) {
    linhas.splice(cartoes.length, 0, el('li', {}, el('div', {}, ...linha('Todos os cartões', somar(saidas.filter((i) => i.forma === 'cartao'))))));
  }
  $('formas').hidden = !usados.length;
  $('lista-formas').replaceChildren(...linhas);
}

function desenharGrupo(destino, itens, resumido) {
  const { fechamento, vencimento, dono } = destino.cartao ?? {};
  const total = somar(destino === ENTRADAS ? itens : saidasDe(itens));
  const minha = destino === ENTRADAS ? total : somar(gastosDe(itens));
  const cortado = resumido && itens.length > NA_VISAO_GERAL;
  const linhas = cortado ? [...itens].sort((a, b) => b.valor - a.valor).slice(0, NA_VISAO_GERAL) : itens;
  const sobre = [
    dono && `cartão de ${dono}, só a sua parte`, vencimento && `vencimento: ${vencimento}`,
    fechamento && `melhor dia para compra: ${fechamento}`, minha !== total && `sua parte: ${emReais(minha)}`,
  ];
  return el('section', {},
    el('header', {},
      el('h2', {}, destino.nome),
      el('p', {}, sobre.filter(Boolean).join(' · ')),
      placar('strong', total)),
    destino.cartao && !soCategoria ? conferirFatura(destino.cartao, itens) : '',
    destino.cartao && !soCategoria ? separarPrevisto(destino.cartao, itens) : '',
    el('table', {},
      cabecalho([cortado ? `Os ${NA_VISAO_GERAL} maiores` : 'Lançamento'], ['Parcela'], ['Data'], ['Valor', 'num']),
      el('tbody', {}, ...linhas.map((i) => el('tr', {},
        el('td', { className: 'principal' },
          el('button', { type: 'button', className: 'abrir', title: i.descricao, onclick: () => abrirLancamento(i.id) }, i.descricao),
          el('small', {}, i.categoria + (i.pessoa ? ` · ${i.minha_parte ? 'com' : 'de'} ${i.pessoa}` : ''))),
        i.parcelas > 1
          ? el('td', {}, el('span', { className: 'vezes' }, `${i.parcela}/${i.parcelas}`), blocos(i.parcela, i.parcelas),
            i.parcela === i.parcelas ? el('span', { className: 'fim' }, 'última') : '')
          : celula(tipo(i)),
        celula(dataCurta(i.data_compra)),
        celulaDividida(i, dono))))),
    cortado ? el('button', { type: 'button', className: 'fantasma ver-tudo', onclick: () => abrirDestino(destino.id) },
      `Ver os ${itens.length} lançamentos`) : '');
}

// Quanto o banco cobrou a mais que o app. Até R$ 1 é centavo de parcela; nulo é banco que não disse o total.
const cobradoPeloBanco = (cartao) => lidos.find((x) => x.cartao.id === cartao.id)?.cobrado.get(mes);
function diferencaDoBanco(cartao, itens) {
  const cobrado = cobradoPeloBanco(cartao);
  if (!cobrado) return null;
  const diferenca = cobrado - somar(itens);
  return Math.abs(diferenca) <= 100 ? 0 : diferenca;
}

function conferirFatura(cartao, itens) {
  const cobrado = cobradoPeloBanco(cartao);
  const diferenca = diferencaDoBanco(cartao, itens);
  if (diferenca === null) return '';
  if (!diferenca) return el('p', { className: 'conferencia' }, 'Confere com o total que o banco cobrou.');
  return el('p', { className: 'conferencia' }, `O banco cobrou ${emReais(cobrado)}, `,
    el('b', {}, `${emReais(Math.abs(diferenca))} a ${diferenca > 0 ? 'mais' : 'menos'} que aqui`),
    diferenca > 0 ? '. Pode ser compra que falta importar, juros ou tarifa.' : '. Pode ser estorno ou pagamento antecipado.');
}

// Na fatura aberta, o app já soma assinaturas que o banco ainda não cobrou. Sem elas, o total é o do app do banco.
function separarPrevisto(cartao, itens) {
  const previstos = itens.filter((i) => i.recorrente && dataDoFixo(i, mes) > hoje());
  if (!previstos.length || mes > mesDaFatura(hoje(), cartao)) return '';
  const falta = somar(saidasDe(previstos));
  return el('p', { className: 'previsto' }, 'Já cobrado: ', el('b', {}, emReais(somar(saidasDe(itens)) - falta)),
    `. Previsto: ${emReais(falta)} (${new Intl.ListFormat('pt-BR').format(previstos.map((i) => i.descricao))}).`);
}

function celulaDividida(i, dono) {
  const minha = minhaParte(i).valor;
  const celulaDele = celulaValor(dono ? minha : i.valor);
  if (i.minha_parte !== null) celulaDele.append(el('small', {}, dono ? `de ${dinheiro(i.valor)}` : `sua parte ${dinheiro(minha)}`));
  return celulaDele;
}

function desenharVazio(aberto) {
  const primeiro = dados.lancamentos.length === 0;
  const botao = (texto, onclick) => el('button', { type: 'button', className: 'secundario', onclick }, texto);
  return el('div', { className: 'vazio' },
    el('h2', {}, primeiro ? 'Comece conectando seus bancos' : `Nada ${aberto ? `no ${aberto.nome} ` : ''}em ${mesLongo(mes)}`),
    el('p', {}, primeiro
      ? 'As compras vêm dos cartões, e o app calcula todas as faturas. Salário e contas fixas você cadastra à mão.'
      : aberto ? 'Nenhum gasto cai neste mês.' : 'Nenhuma fatura, gasto fixo ou entrada cai neste mês.'),
    primeiro ? el('div', {}, botao('Conectar bancos', abrirBancos), botao('Importar', () => abrirImportar()), botao('Cadastrar à mão', () => abrirLancamento())) : '');
}

function irPara(novoMes) {
  mes = novoMes;
  soCategoria = null;
  desenharMes();
}

// Tela de categorias

const porcento = (parte, total) => `${Math.round((parte / total) * 100) || '<1'}%`;

function resumoDaCategoria(totais) {
  const total = totais.reduce((soma, [, valor]) => soma + valor, 0);
  if (!categoriaAberta) return total ? `${emReais(total)} em ${contar(totais.length, 'categoria', 'categorias')}` : 'Nenhum gasto';
  const valor = totais.find(([categoria]) => categoria === categoriaAberta)?.[1];
  return valor ? `${categoriaAberta}: ${emReais(valor)}, ${porcento(valor, total)} dos gastos do mês` : `${categoriaAberta}: nenhum gasto no mês`;
}

function abrirCategoria(categoria) {
  categoriaAberta = categoria === categoriaAberta ? null : categoria;
  redesenharCom('grafico-categorias', categoria);
}

function desenharCategorias(gastos, totais) {
  const total = somar(gastos);
  $('com-gastos').hidden = !total;
  $('sem-gastos').replaceChildren(total ? '' : desenharVazio());
  if (!total) return;

  $('grafico-categorias').replaceChildren(...totais.map(([categoria, valor]) => {
    const barra = el('span', { className: 'barra' });
    barra.style.width = `${(valor / totais[0][1]) * 100}%`;
    const botao = el('button', { type: 'button', value: categoria, title: `Ver só ${categoria}`, onclick: () => abrirCategoria(categoria) },
    el('span', { className: 'rotulo' }, categoria), el('span', {}, barra), placar('span', valor),
    el('span', { className: 'parte' }, porcento(valor, total)));
    botao.setAttribute('aria-pressed', categoria === categoriaAberta);
    return el('li', {}, botao);
  }));

  const nomes = Object.fromEntries(destinos().map((d) => [d.id, d.nome]));
  const compras = gastos.filter((i) => i.valor && (!categoriaAberta || i.categoria === categoriaAberta)).sort((a, b) => b.valor - a.valor);
  $('titulo-compras').textContent = categoriaAberta ?? 'Maiores gastos';
  $('sobre-compras').textContent = !categoriaAberta ? '' : compras.length ? contar(compras.length, 'lançamento', 'lançamentos') : 'nenhum gasto no mês';
  $('tabela-compras').hidden = !compras.length;
  $('ver-todas').hidden = !categoriaAberta;
  $('tabela-compras').replaceChildren(
    cabecalho(['Lançamento'], ['R$', 'num']),
    el('tbody', {}, ...(categoriaAberta ? compras : compras.slice(0, 10)).map((i) => el('tr', {},
      el('td', { className: 'principal' },
        el('button', { type: 'button', className: 'abrir', title: i.descricao, onclick: () => abrirLancamento(i.id) }, i.descricao),
        el('small', {}, [!categoriaAberta && i.categoria, nomes[destinoDe(i)], tipo(i), i.minha_parte !== null && 'só a sua parte'].filter(Boolean).join(' · '))),
      celulaValor(i.valor)))));
}

// Tela de projeção

function desenharProjecao() {
  const meses = dozeMeses(faturaAtual()).map((m) => {
    const itens = itensDoMes(dados.lancamentos, m);
    return { m, itens, previsto: previstoEm(m, itens) };
  });
  $('sobre-projecao').textContent = dados.dia_a_dia
    ? `A sobra já desconta ${emReais(dados.dia_a_dia)} por mês de dia a dia previsto.`
    : 'A sobra ainda não conta mercado, farmácia e outras compras do dia a dia que você vai fazer.';
  const usados = destinos().filter((d) => meses.some(({ itens }) => itensDe(itens, d).length));
  const colunas = cabecalho(['R$'], ...meses.map(({ m }) => [mesCurto(m), 'num']));
  const deOutros = meses.map(({ itens }) => somar(gastosDe(itens)) - somar(saidasDe(itens)));
  $('tabela-projecao').replaceChildren(
    colunas,
    el('tbody', {}, ...usados.map((d) => el('tr', {},
      celula(d.nome, 'principal'), ...meses.map(({ itens }) => celulaValor(somar(saidasDe(itensDe(itens, d))))))),
      ...(deOutros.some(Boolean) ? [el('tr', {}, celula('Parte de outras pessoas', 'principal'), ...deOutros.map((v) => celula(dinheiro(v), v ? 'num' : 'num zero')))] : [])),
    el('tfoot', {}, ...[
      ['Gastos', ({ itens }) => somar(gastosDe(itens))],
      ...(dados.dia_a_dia ? [['Dia a dia previsto', ({ previsto }) => previsto]] : []),
      ...(meses.some(({ itens }) => itensDe(itens, ENTRADAS).length) ? [
        ['Entradas', ({ itens }) => somar(itensDe(itens, ENTRADAS))],
        ['Sobra', ({ itens, previsto }) => somar(itensDe(itens, ENTRADAS)) - somar(gastosDe(itens)) - previsto],
      ] : []),
    ].map(([nome, quanto]) => el('tr', {}, celula(nome), ...meses.map((m) => celulaValor(quanto(m)))))));

  const saldos = meses.map(({ itens }) => acertos(itens, dados.cartoes));
  const pessoas = [...new Set(saldos.flatMap((s) => [...s.keys()]))];
  $('projecao-acertos').hidden = !pessoas.length;
  $('tabela-acertos').replaceChildren(
    colunas.cloneNode(true),
    el('tbody', {}, ...pessoas.map((pessoa) => el('tr', {}, celula(pessoa, 'principal'), ...saldos.map((s) => celulaValor(s.get(pessoa) ?? 0))))));

  const porId = Object.fromEntries(destinos().map((d) => [d.id, d]));
  const abertos = gastosDe(dados.lancamentos)
    .filter((l) => l.valor && l.parcelas > 1)
    .map((l) => {
      const destino = porId[destinoDe(l)];
      return { ...l, destino, fim: ultimoMes(l), faltam: parcelasRestantes(l, destino.cartao, hoje()) };
    })
    .filter((l) => l.faltam > 0)
    .sort((a, b) => a.fim.localeCompare(b.fim) || b.valor - a.valor);
  const restante = abertos.reduce((total, l) => total + l.valor * l.faltam, 0);
  const semVencimento = [...new Set(abertos.map((l) => l.destino.cartao).filter((c) => c && !c.vencimento).map((c) => c.nome))];
  $('resumo-projecao').replaceChildren(...numeros(
    ['Falta pagar em parcelas', placar('dd', restante, corDoValor(restante))],
    ['Parcelamentos em aberto', el('dd', { className: 'placar' }, String(abertos.length))],
    ['O último termina em', el('dd', { className: 'placar' }, abertos.length ? mesCurto(abertos.at(-1).fim) : '–')],
  ));
  $('resumo-parcelas').textContent = !abertos.length
    ? 'Nenhuma compra parcelada em aberto.'
    : semVencimento.length
      ? `A parcela de ${mesLongo(hoje().slice(0, 7))} conta como não paga porque falta o vencimento em Cartões: ${semVencimento.join(', ')}.` : '';
  $('tabela-parcelas').parentElement.hidden = !abertos.length;
  $('tabela-parcelas').replaceChildren(
    cabecalho(['Termina em'], ['Lançamento'], ['Já pagas'], ['Parcela', 'num'], ['Falta pagar', 'num']),
    el('tbody', {}, ...abertos.map((l) => el('tr', {},
      celula(mesCurto(l.fim), 'principal'), el('td', { className: 'principal' }, l.descricao,
        el('small', {}, l.destino.nome + (l.minha_parte === null ? '' : ' · só a sua parte'))),
      el('td', {}, el('span', { className: 'vezes' }, `${l.parcelas - l.faltam}/${l.parcelas}`), blocos(l.parcelas - l.faltam, l.parcelas)),
      celulaValor(l.valor), celulaValor(l.valor * l.faltam)))));
}

// Formulário de lançamento

const form = $('form-lancamento');
const f = form.elements;
let editando = null;
let mesManual = false; // depois que a pessoa escolhe o mês, o app para de sugerir

const categorias = (entrada) => [...new Set([
  ...CATEGORIAS[entrada], ...dados.lancamentos.filter((l) => l.entrada === entrada).map((l) => l.categoria),
])].sort((a, b) => a.localeCompare(b, 'pt-BR'));

function listarCategorias(escolhida) {
  const nomes = categorias(Number(f.entrada.value));
  f.categoria.replaceChildren(...nomes.map((c) => new Option(c, c)), new Option('Nova categoria…', ''));
  f.categoria.value = nomes.includes(escolhida) ? escolhida : 'Outros';
}

function abrirLancamento(id) {
  const l = editando = dados.lancamentos.find((x) => x.id === id) ?? null;
  form.reset();
  $('titulo-lancamento').textContent = l ? 'Editar lançamento' : 'Novo lançamento';
  $('erro-lancamento').textContent = '';
  $('excluir').hidden = !l;
  f.destino.replaceChildren(...destinos().map((d) => new Option(d.nome, d.id)));
  f.entrada.value = l?.entrada ?? 0;
  listarCategorias(l?.categoria);

  f.descricao.value = l?.descricao ?? '';
  f.valor.value = l ? dinheiro(l.valor) : '';
  f.data.value = l?.data_compra ?? hoje();
  if (l && !l.entrada) f.destino.value = destinoDe(l);
  if (!l && tela === 'mes' && destinoAberto) f.destino.value = destinoAberto;
  f.repete.value = l?.recorrente ? 'fixo' : l?.parcelas > 1 ? 'parcelado' : 'nao';
  f.parcela.value = 1;
  f.parcelas.value = l?.parcelas > 1 ? l.parcelas : 2;
  f.mes.value = l?.primeiro_mes ?? '';
  f.ate.value = l?.ultimo_mes ?? '';
  f.dali.checked = f.todas.checked = true;
  f.quem.value = !l || l.minha_parte === null ? 'minha' : l.minha_parte === 0 && !donoDe(l) ? 'outra' : 'dividida';
  f.minha_parte.value = l?.minha_parte ? dinheiro(l.minha_parte) : '';
  f.pessoa.value = l?.pessoa ?? '';
  mesManual = Boolean(l);
  atualizarForm();
  $('dialogo-lancamento').showModal();
  f.descricao.focus();
}

function lerForm() {
  const parcelado = f.repete.value === 'parcelado';
  const fixo = f.repete.value === 'fixo';
  const entrada = Number(f.entrada.value);
  const [forma, cartao] = entrada ? ['pix'] : f.destino.value.split(':');
  const nova = f.nova_categoria.value.trim();
  const quem = entrada ? 'minha' : f.quem.value;
  const cartao_id = cartao ? Number(cartao) : null;
  return {
    id: editando?.id,
    descricao: f.descricao.value.trim(),
    categoria: f.categoria.value || (categorias(entrada).find((c) => mesmaPalavra(c, nova)) ?? nova),
    valor: lerValor(f.valor.value),
    data_compra: f.data.value,
    forma,
    cartao_id,
    recorrente: Number(fixo),
    parcelas: parcelado ? Number(f.parcelas.value) : 1,
    primeiro_mes: f.mes.value && somarMeses(f.mes.value, parcelado ? 1 - Number(f.parcela.value) : 0),
    ultimo_mes: (fixo && f.ate.value) || null,
    entrada,
    minha_parte: { minha: null, dividida: lerValor(f.minha_parte.value), outra: 0 }[quem],
    pessoa: quem === 'minha' || donoDe({ cartao_id }) ? null : nomeDaPessoa(f.pessoa.value),
  };
}

// Campo escondido também não pode travar o envio nem ir junto.
function mostrar(id, visivel) {
  $(id).hidden = !visivel;
  for (const campo of $(id).querySelectorAll('input, select')) campo.disabled = !visivel;
}

// As outras compras da mesma loja que têm a categoria antiga. Quem já foi ajustada à parte fica de fora.
const outrasDaLoja = () => (!editando || editando.entrada ? [] : dados.lancamentos.filter((l) =>
  l.id !== editando.id && !l.entrada && l.descricao === editando.descricao && l.categoria === editando.categoria));

function atualizarForm() {
  const parcelado = f.repete.value === 'parcelado';
  const fixo = f.repete.value === 'fixo';
  const entrada = f.entrada.value === '1';
  const cartao = entrada ? undefined : destinos().find((d) => d.id === f.destino.value)?.cartao;
  mostrar('campo-nova-categoria', f.categoria.value === '');
  mostrar('campo-parcelas', parcelado);
  mostrar('campo-ate', fixo);
  $('campo-destino').hidden = $('campo-quem').hidden = entrada;
  const dono = cartao?.dono;
  if (dono && f.quem.value === 'outra') f.quem.value = 'minha';
  const quem = entrada ? 'minha' : f.quem.value;
  $('opcao-outra').hidden = Boolean(dono);
  mostrar('campo-minha-parte', quem === 'dividida');
  mostrar('campo-pessoa', quem !== 'minha' && !dono);

  if (!mesManual && f.data.value) {
    f.mes.value = somarMeses(mesDaFatura(f.data.value, cartao), parcelado ? (Number(f.parcela.value) || 1) - 1 : 0);
  }
  f.ate.min = f.mes.value;
  $('rotulo-valor').textContent = parcelado ? 'Valor de cada parcela' : fixo ? 'Valor por mês' : 'Valor';
  $('rotulo-minha-parte').textContent = parcelado ? 'Minha parte em cada parcela' : fixo ? 'Minha parte por mês' : 'Minha parte';
  $('rotulo-pessoa').textContent = quem === 'outra' ? 'Nome da pessoa' : 'O resto é de';
  $('rotulo-mes').textContent = fixo ? 'Começa em' : entrada ? 'Recebido em' : cartao ? 'Na fatura que vence em' : 'Pago em';
  $('rotulo-data').textContent = entrada ? 'Data' : 'Data da compra';
  $('rotulo-nao').textContent = entrada ? 'Uma vez' : 'À vista';

  const l = lerForm();
  const outras = outrasDaLoja().length;
  $('campo-todas').hidden = !(outras && l.categoria && l.categoria !== editando.categoria && !l.entrada);
  $('rotulo-todas').textContent = `Mudar também ${outras === 1 ? 'na outra compra' : `nas outras ${outras} compras`} de ${editando?.descricao}`;
  $('campo-dali').hidden = !(fixo && editando?.recorrente && mes > editando.primeiro_mes
    && ['valor', 'minha_parte', 'pessoa'].some((campo) => l[campo] !== editando[campo]));
  $('rotulo-dali').textContent = `Mudar só de ${mesCurto(mes)} em diante. Os meses anteriores ficam como estavam.`;
  f.descricao.setCustomValidity(l.descricao ? '' : 'Escreva uma descrição.');
  f.nova_categoria.setCustomValidity(l.categoria ? '' : 'Escreva o nome da categoria.');
  f.valor.setCustomValidity(l.valor ? '' : 'Digite um valor maior que zero, como 1.234,56.');
  f.parcela.setCustomValidity(parcelado && Number(f.parcela.value) > l.parcelas ? 'A parcela não pode passar do total.' : '');

  f.minha_parte.setCustomValidity(l.minha_parte > 0 && l.minha_parte < l.valor ? '' : 'Digite um valor maior que zero e menor que o da compra.');
  f.pessoa.setCustomValidity(l.pessoa ? '' : 'Escreva o nome da pessoa.');

  const avisos = [];
  const [acerto] = l.valor && f.minha_parte.checkValidity() ? acertos([l], dados.cartoes) : [];
  if (acerto?.[0]) {
    avisos.push(`${textoAcerto(...acerto)} ${emReais(Math.abs(acerto[1]))}${parcelado ? ' em cada parcela' : fixo ? ' por mês' : ''}.`);
  }
  if (parcelado && l.primeiro_mes && l.valor && f.parcela.checkValidity() && f.parcelas.checkValidity()) {
    avisos.push(`Primeira parcela em ${mesCurto(l.primeiro_mes)}, última em ${mesCurto(ultimoMes(l))}. Total de ${emReais(l.valor * l.parcelas)}.`);
  }
  if (!mesManual && cartao && !(cartao.fechamento && cartao.vencimento)) {
    avisos.push(`Confira o mês: falta cadastrar o melhor dia para compra e o vencimento do ${cartao.nome} em Cartões.`);
  }
  $('previa').textContent = avisos.join(' ');
}

async function gravar(idErro, acao, idDialogo, aviso) {
  try {
    await acao();
  } catch (erro) {
    $(idErro).textContent = erro.message.includes('UNIQUE')
      ? 'Já existe um cartão com esse nome.'
      : `Não foi possível gravar. ${erro.message}`;
    await recarregar();
    return;
  }
  await recarregar();
  $(idDialogo).close();
  avisar(aviso);
}

form.oninput = (evento) => {
  if (evento.target === f.mes) mesManual = true;
  if (evento.target.name === 'entrada') listarCategorias(f.categoria.value);
  atualizarForm();
};
form.onsubmit = (evento) => {
  evento.preventDefault();
  const l = lerForm();
  if (!editando && destinoDe(l) !== destinoAberto) destinoAberto = null; // senão o novo ficaria fora da tela
  const partes = !$('campo-dali').hidden && f.dali.checked ? dividirFixo(editando, l, mes) : [l];
  const onde = itensDoMes(partes, mes).length ? '' : ` Aparece em ${mesCurto(l.primeiro_mes)}.`;
  const outras = !$('campo-todas').hidden && f.todas.checked ? outrasDaLoja().map((o) => ({ ...o, categoria: l.categoria })) : [];
  const mudou = outras.length ? ` Categoria mudada em mais ${outras.length}.` : '';
  gravar('erro-lancamento', () => banco.salvarLancamentos([...partes, ...outras]), 'dialogo-lancamento', `Salvo: ${l.descricao}.${onde}${mudou}`);
};
$('excluir').onclick = async () => {
  const { id, descricao, recorrente, parcelas } = editando;
  const perde = recorrente
    ? 'Sai de todos os meses, inclusive os passados. Para só encerrar, cancele e preencha o último mês.'
    : parcelas > 1 ? `As ${parcelas} parcelas saem de todas as faturas.` : 'Não dá para desfazer.';
  if (await confirmar(`Excluir “${descricao}”?`, perde)) {
    gravar('erro-lancamento', () => banco.excluirLancamento(id), 'dialogo-lancamento', `Excluído: ${descricao}.`);
  }
};

// Cartões

function linhaCartao(cartao = {}) {
  const usado = dados.lancamentos.some((l) => l.cartao_id === cartao.id);
  const dia = (nome, rotulo) => {
    const campo = el('input', { type: 'number', name: nome, min: 1, max: 31, value: cartao[nome] ?? '' });
    campo.setAttribute('aria-label', rotulo);
    return el('td', {}, campo);
  };
  const nome = el('input', { name: 'nome', required: true, maxLength: 40, value: cartao.nome ?? '', pattern: '.*\\S.*' });
  nome.setAttribute('aria-label', 'Nome do cartão');
  const dono = el('input', { name: 'dono', maxLength: 40, value: cartao.dono ?? '', placeholder: 'Meu', autocomplete: 'off' });
  dono.setAttribute('list', 'pessoas');
  dono.setAttribute('aria-label', 'De quem é o cartão, se não for seu');
  const linha = el('tr', {}, el('td', {}, nome), el('td', {}, dono), dia('fechamento', 'Melhor dia para compra'), dia('vencimento', 'Dia do vencimento'),
    el('td', {}, el('button', {
      type: 'button', className: usado ? 'fantasma' : 'fantasma perigo', disabled: usado, textContent: usado ? 'Em uso' : 'Remover', onclick: () => linha.remove(),
    })));
  linha.cartaoId = cartao.id;
  linha.banco = cartao.banco;
  return linha;
}

function abrirCartoes() {
  $('erro-cartoes').textContent = '';
  $('linhas-cartoes').replaceChildren(...dados.cartoes.map(linhaCartao));
  $('dialogo-cartoes').showModal();
  $('linhas-cartoes').querySelector('input')?.focus();
}

$('form-cartoes').onsubmit = (evento) => {
  evento.preventDefault();
  const linhas = [...$('linhas-cartoes').children];
  const cartoes = linhas.map((linha) => {
    const [nome, dono, fechamento, vencimento] = [...linha.querySelectorAll('input')].map((i) => i.value.trim());
    return { id: linha.cartaoId, banco: linha.banco, nome, dono: nomeDaPessoa(dono) || null, fechamento: Number(fechamento) || null, vencimento: Number(vencimento) || null };
  });
  gravar('erro-cartoes', () => banco.salvarCartoes(cartoes), 'dialogo-cartoes', 'Cartões salvos.');
};
$('novo-cartao').onclick = () => {
  const linha = linhaCartao();
  $('linhas-cartoes').append(linha);
  linha.querySelector('input').focus();
};

// Dia a dia previsto

const formDiaADia = $('form-dia-a-dia');
$('abrir-dia-a-dia').onclick = () => {
  const { valor } = formDiaADia.elements;
  valor.value = dados.dia_a_dia ? dinheiro(dados.dia_a_dia) : '';
  valor.setCustomValidity('');
  $('erro-dia-a-dia').textContent = '';
  $('dialogo-dia-a-dia').showModal();
};
formDiaADia.oninput = ({ target }) =>
  target.setCustomValidity(!target.value.trim() || lerValor(target.value) ? '' : 'Digite um valor como 1.234,56, ou deixe vazio para não prever.');
formDiaADia.onsubmit = (evento) => {
  evento.preventDefault();
  const centavos = lerValor(formDiaADia.elements.valor.value) ?? 0;
  gravar('erro-dia-a-dia', () => banco.salvarDiaADia(centavos), 'dialogo-dia-a-dia', centavos ? 'Previsão salva.' : 'Previsão retirada.');
};

// Leitura dos bancos: ao abrir o app e, se ele ficar aberto, uma vez por dia

const DEZ_MINUTOS = 600_000;
let leitura = null; // a última, para Importar não ler tudo de novo logo em seguida
let lidos = []; // cada cartão do app que veio de um banco, com as compras da fatura aberta em diante
let falhaDosBancos = '';
let nadaNovo = ''; // resposta do botão Sincronizar
let diaDaLeitura = '';

// Quem pede a leitura ao mesmo tempo (o app abrindo e Importar) recebe a mesma, já com os cartões ligados.
async function lerELigar() {
  const lida = await banco.lerBancos();
  // Cada cartão do banco tem um no app. shortcut: o primeiro leva o nome do banco; se o banco trocar a ordem deles, trocam de lugar.
  const cartoesLidos = lida.bancos.flatMap((b) => b.contas.filter((c) => c.cartao && c.transacoes.length)
    .map((conta, n) => Object.assign(conta, { noApp: n ? `${b.nome} ${conta.final}` : b.nome })));
  await ligarCartoes(cartoesLidos.map((c) => c.noApp));
  return { ...lida, cartoesLidos };
}

async function lerBancos() {
  if (!leitura || Date.now() - leitura.quando > DEZ_MINUTOS) leitura = { quando: Date.now(), promessa: lerELigar() };
  const esta = leitura;
  const lida = await esta.promessa;
  if (esta !== leitura) return lida;
  const { cartoesLidos } = lida;
  nadaNovo = '';
  $('sincronizar').hidden = !(lida.erro || lida.bancos.length);
  falhaDosBancos = lida.erro || lida.bancos.filter((b) => b.erro).map((b) => `${b.nome}: ${b.erro}`).join(' ');
  if (falhaDosBancos) leitura = null; // a próxima tentativa lê de verdade
  lidos = cartoesLidos.map((conta) => {
    const cartao = cartaoDoBanco(conta.noApp);
    return { cartao, conta, cobrado: new Map(totaisCobrados(conta)), itens: comprasDoCartao(conta, cartao.id, faturaAberta(conta, hoje()), hoje()).itens };
  });
  const vazios = lidos.map(({ cartao, conta }) => ({ id: cartao.id, ...diasDoCartao(conta) }))
    .filter((d) => ['fechamento', 'vencimento'].some((dia) => d[dia] && !dados.cartoes.find((c) => c.id === d.id)?.[dia]));
  if (vazios.length) {
    await banco.preencherDias(vazios);
    avisar('Dias dos cartões preenchidos com o que o banco informa.');
  }
  await recarregar();
  return lida;
}

const cartaoDoBanco = (nome) => dados.cartoes.find((c) => c.banco === nome);

// Liga o que veio do banco ao cartão de mesmo nome que já está no app, ou cria um.
async function ligarCartoes(nomes) {
  dados = await banco.carregar();
  const faltam = nomes.filter((nome) => !cartaoDoBanco(nome));
  if (!faltam.length) return;
  const cartoes = dados.cartoes.map((c) => ({ ...c, banco: c.banco ?? faltam.find((nome) => mesmaPalavra(nome, c.nome)) ?? null }));
  const novos = faltam.filter((nome) => !cartoes.some((c) => c.banco === nome)).map((nome) => ({ nome, banco: nome }));
  await banco.salvarCartoes([...cartoes, ...novos]);
  dados = await banco.carregar();
}

// O nome fica fora da marca de "já vi" porque o banco troca o texto da compra depois de alguns dias.
const marcaDe = (i) => [i.cartao_id, i.data_compra, i.valor, i.parcelas].join();
const novasDe = ({ cartao, itens }) => {
  const vistas = JSON.parse(localStorage.getItem('vistas') ?? '[]');
  return marcarRepetidos(itens, dados.lancamentos, cartao.id).filter((i) => !i.igualA && !vistas.includes(marcaDe(i)));
};

function desenharNovidades() {
  const novas = lidos.map((x) => ({ ...x, quantas: novasDe(x).length })).filter((x) => x.quantas);
  const total = novas.reduce((soma, x) => soma + x.quantas, 0);
  $('novidades').hidden = tela !== 'mes' || !(total || falhaDosBancos || nadaNovo);
  $('ver-novidades').hidden = !(total || falhaDosBancos);
  $('texto-novidades').textContent = !total ? falhaDosBancos || nadaNovo : [
    `${contar(total, 'lançamento novo', 'lançamentos novos')} ${novas.length === 1 ? `no ${novas[0].cartao.nome}` : `nos bancos: ${novas.map((x) => `${x.cartao.nome} ${x.quantas}`).join(', ')}`}.`,
    falhaDosBancos,
  ].filter(Boolean).join(' ');
  $('ver-novidades').textContent = total ? 'Conferir' : 'Tentar de novo';
  $('ver-novidades').onclick = () => (total ? abrirImportar(novas[0].conta.id) : lerBancos());
}
$('dispensar-novidades').onclick = () => {
  const antigas = JSON.parse(localStorage.getItem('vistas') ?? '[]');
  const aindaNovas = lidos.flatMap(({ itens }) => itens.map(marcaDe));
  localStorage.setItem('vistas', JSON.stringify([...antigas.filter((m) => aindaNovas.includes(m)), ...lidos.flatMap(novasDe).map(marcaDe)]));
  falhaDosBancos = nadaNovo = '';
  desenharMes();
  $('novo').focus();
};

// O Pluggy não aceita pedido de busca no banco em acesso pessoal: o botão lê o que ele já tem e diz quando vem mais.
$('sincronizar').onclick = async () => {
  const rotulo = $('sincronizar').querySelector('span');
  $('sincronizar').disabled = true;
  rotulo.textContent = 'Sincronizando…';
  leitura = null;
  const { bancos } = await lerBancos();
  $('sincronizar').disabled = false;
  rotulo.textContent = 'Sincronizar';
  const quando = (data) => new Date(data).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(', ', ' às ');
  const ultima = bancos.map((b) => b.ultimaBusca).filter(Boolean).sort()[0];
  const proxima = bancos.map((b) => b.proximaBusca).filter(Boolean).sort().at(-1);
  nadaNovo = ['Nada novo nos cartões.', ultima && `O Pluggy buscou nos bancos em ${quando(ultima)}${proxima ? ` e busca de novo em ${quando(proxima)}` : ''}.`].filter(Boolean).join(' ');
  desenharMes();
  if ($('novidades').hidden) avisar($('texto-novidades').textContent); // em Categorias a faixa não aparece
};

function lerNoDia() {
  if (diaDaLeitura === hoje()) return;
  diaDaLeitura = hoje();
  lerBancos();
}

// Bancos (Pluggy)

const formBancos = $('form-bancos');
const contar = (n, um, varios) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;

function mostrarAcesso({ clientId, codigos }) {
  formBancos.reset();
  const { elements: campo } = formBancos;
  campo.clientId.value = clientId;
  campo.clientSecret.required = !clientId;
  campo.clientSecret.placeholder = clientId ? 'Guardado. Preencha só para trocar' : '';
  campo.codigos.value = codigos.join('\n');
  $('esquecer-pluggy').hidden = !clientId;
}

async function abrirBancos() {
  mostrarAcesso(await banco.acessoPluggy());
  $('erro-bancos').textContent = '';
  $('bancos-lidos').replaceChildren();
  $('dialogo-bancos').showModal();
  formBancos.elements.clientId.focus();
}

const contaLida = (c) => el('li', {},
  el('strong', {}, c.nome, c.final && ` · final ${c.final}`),
  el('p', {}, [
    contar(c.lancamentos, 'lançamento', 'lançamentos') + (c.desde ? ` desde ${dataCurta(c.desde)}` : ''),
    ...(c.cartao
      ? [contar(c.parceladas, 'parcela', 'parcelas'), c.vencimento && `fatura vence em ${dataCurta(c.vencimento)}`]
      : [`${c.pix} Pix`, contar(c.boletos, 'boleto', 'boletos')]),
  ].filter(Boolean).join(' · ')));

formBancos.onsubmit = async (evento) => {
  evento.preventDefault();
  const botao = $('testar-bancos');
  const acesso = Object.fromEntries(new FormData(formBancos));
  botao.disabled = true;
  botao.textContent = 'Testando…';
  $('erro-bancos').textContent = '';
  $('bancos-lidos').replaceChildren();
  const { erro, bancos } = await banco.conectarPluggy(acesso);
  botao.disabled = false;
  botao.textContent = 'Salvar e testar';
  if (!erro) {
    mostrarAcesso(await banco.acessoPluggy());
    leitura = null;
    lerBancos();
  }
  $('erro-bancos').textContent = erro || (bancos.length ? '' : 'Acesso guardado. Falta colar o código de cada banco.');
  $('bancos-lidos').replaceChildren(...bancos.map((b) => el('div', {},
    el('h2', {}, b.nome),
    b.erro ? el('p', { className: 'erro' }, b.contas.length ? b.erro : `${b.erro} Código: ${b.codigo}`) : '',
    el('ul', {}, ...b.contas.map(contaLida)))));
  ($('bancos-lidos').firstChild ?? $('erro-bancos')).scrollIntoView({ block: 'nearest' });
};
$('esquecer-pluggy').onclick = async () => {
  if (!await confirmar('Excluir o acesso aos bancos?', 'O app deixa de ler os bancos, e seus lançamentos continuam aqui. Para cancelar o acesso de vez, revogue também no Pluggy.')) return;
  await banco.esquecerPluggy();
  leitura = null;
  lidos = [];
  falhaDosBancos = nadaNovo = '';
  $('sincronizar').hidden = true;
  desenharMes();
  $('dialogo-bancos').close();
  avisar('Acesso aos bancos excluído.');
};

// Importação: direto dos bancos ou do CSV do Inter

const formImportar = $('form-importar');
const campos = formImportar.elements;
const ARQUIVO = 'arquivo';
let textoDaFatura = '';
let contas = []; // cartões e contas que vieram dos bancos
let conferidos = []; // itens lidos, cada um com o lançamento igual que já está no app

const contaEscolhida = () => contas.find((c) => c.id === campos.origem.value);

async function abrirImportar(contaId) {
  formImportar.reset();
  textoDaFatura = '';
  contas = [];
  campos.cartao.replaceChildren(...dados.cartoes.map((c) => new Option(c.nome, c.id)));
  campos.origem.replaceChildren(new Option('Arquivo CSV do Inter', ARQUIVO));
  trocarOrigem();
  $('dialogo-importar').showModal();
  if (!(await banco.acessoPluggy()).codigos.length) return;
  const espera = new Option('Lendo os bancos…', '', true, true);
  campos.origem.prepend(espera);
  trocarOrigem();
  const { erro, bancos } = await lerBancos();
  if (!espera.isConnected) return; // fechou e abriu de novo enquanto lia
  contas = bancos.flatMap((b) => b.contas.map((c) => ({ ...c, banco: b.nome }))).filter((c) => c.transacoes.length)
    .sort((a, b) => b.cartao - a.cartao);
  const estavaEsperando = espera.selected;
  espera.replaceWith(...contas.map((c) => new Option(`${c.banco}, ${c.cartao ? `cartão final ${c.final}` : 'conta'}`, c.id)));
  if (estavaEsperando) campos.origem.selectedIndex = Math.max(0, contas.findIndex((c) => c.id === contaId));
  trocarOrigem();
  $('erro-importar').textContent = erro || bancos.filter((b) => b.erro).map((b) => `${b.nome}: ${b.erro}`).join(' ');
}

function trocarOrigem() {
  const conta = contaEscolhida();
  const arquivo = campos.origem.value === ARQUIVO;
  mostrar('campo-arquivo', arquivo);
  mostrar('campo-cartao', arquivo || Boolean(conta?.cartao));
  mostrar('campo-mes-importar', arquivo || Boolean(conta));
  $('rotulo-mes-importar').textContent = arquivo ? 'Fatura que vence em' : conta?.cartao === false ? 'Mês' : 'A partir da fatura de';
  campos.mes.value = !conta ? '' : conta.cartao ? faturaAberta(conta, hoje()) : hoje().slice(0, 7);
  if (conta?.cartao) campos.cartao.value = cartaoDoBanco(conta.noApp)?.id ?? '';
  else if (!campos.cartao.value) campos.cartao.selectedIndex = 0;
  conferir();
}

// O que a origem escolhida tem para o mês, ou nada enquanto faltar algum campo.
function lerOrigem() {
  const conta = contaEscolhida();
  const cartao = Number(campos.cartao.value);
  const mesEscolhido = campos.mes.value;
  if (conta && !mesEscolhido) throw new Error('Escolha o mês.');
  if (conta?.cartao === false) return { ...movimentosDaConta(conta, mesEscolhido), cartao: null };
  if (conta && !cartao) throw new Error('Escolha qual cartão do app é este.');
  if (conta) return { ...comprasDoCartao(conta, cartao, mesEscolhido, hoje()), cartao };
  if (!textoDaFatura || campos.origem.value !== ARQUIVO) return { itens: [], fora: [] };
  if (!cartao) throw new Error('Antes, crie o cartão do Inter em Cartões.');
  const lida = lerFatura(textoDaFatura, cartao, mesEscolhido || hoje().slice(0, 7));
  if (!mesEscolhido) throw new Error('Escolha em que mês esta fatura vence.');
  return { ...lida, cartao };
}

const ordem = (i) => (!i.igualA ? 0 : i.virarFixo ? 1 : 2);

function conferir() {
  let lida = { itens: [], fora: [] };
  $('erro-importar').textContent = '';
  try {
    lida = lerOrigem();
  } catch (erro) {
    $('erro-importar').textContent = erro.message;
  }
  conferidos = marcarRepetidos(lida.itens, dados.lancamentos, lida.cartao)
    .map((i) => ({ ...i, categoria: categoriaDaLoja(i, dados.lancamentos) }))
    .map((i) => ({ ...i, virarFixo: Boolean(i.recorrente && i.igualA && !i.igualA.recorrente) }))
    .sort((a, b) => ordem(a) - ordem(b)); // o que é novo vem primeiro
  const daConta = contaEscolhida()?.cartao === false;
  $('lista-importar').hidden = $('dica-importar').hidden = !conferidos.length;
  $('dica-importar').textContent = daConta
    ? 'Marque só o que é gasto seu ou entrada de verdade. Salário e contas fixas: marque também “Todo mês”. Investimentos, pagamentos de fatura e transferências entre suas contas já ficaram de fora.'
    : 'Emprestou o cartão? Em “De quem é”, escreva o nome da pessoa: a compra entra na fatura, mas não nos seus gastos. Para dividir uma compra, abra ela depois de importar.';
  $('tabela-importar').replaceChildren(
    cabecalho([''], ['Data'], ['Lançamento'], ['Categoria'], ['Tipo'], ['Valor', 'num'], ['Todo mês'], ['De quem é'], ['No app']),
    el('tbody', {}, ...conferidos.map((i, n) => {
      const marcado = el('input', { type: 'checkbox', name: 'item', value: n, checked: i.virarFixo || (!i.igualA && !daConta) });
      marcado.setAttribute('aria-label', `Importar ${i.descricao}`);
      const fixo = el('input', { type: 'checkbox', name: 'fixo', checked: Boolean(i.recorrente) });
      fixo.setAttribute('aria-label', `${i.descricao} se repete todo mês`);
      const pessoa = el('input', { name: 'pessoa', maxLength: 40, placeholder: 'Minha', autocomplete: 'off' });
      pessoa.setAttribute('list', 'pessoas');
      pessoa.setAttribute('aria-label', `De quem é ${i.descricao}, se não for sua`);
      return el('tr', {}, el('td', {}, marcado), celula(dataCurta(i.data_compra)), celula(i.descricao, 'principal'),
        celula(i.categoria), celula(!daConta ? tipo({ ...i, recorrente: 0 }) : i.entrada ? 'Entrada' : i.forma === 'boleto' ? 'Boleto' : 'Pix'), celulaValor(i.valor),
        i.parcelas > 1 || i.igualA?.recorrente || i.igualA?.parcelas > 1 ? celula('') : el('td', {}, fixo),
        i.igualA || i.entrada || donoDe(i) ? celula(i.igualA?.pessoa ?? '') : el('td', {}, pessoa), celula(notaDoItem(i)));
    })));
  resumirImportacao(lida.fora);
}

function notaDoItem({ igualA, primeiro_mes, outroMes, valor, virarFixo }) {
  if (igualA?.recorrente) return igualA.valor === valor ? 'Já está (fixo)' : `Fixo de ${dinheiro(igualA.valor)}`;
  if (virarFixo) return 'Vira fixo';
  if (igualA) return igualA.primeiro_mes === primeiro_mes ? 'Já está' : `Está desde ${mesCurto(igualA.primeiro_mes)}`;
  return outroMes ? 'Confira o mês' : '';
}

const marcados = () => conferidos.flatMap((item, n) => {
  const linha = $('tabela-importar').tBodies[0].rows[n];
  if (!linha.querySelector('[name=item]').checked) return [];
  const pessoa = nomeDaPessoa(linha.querySelector('[name=pessoa]')?.value ?? '');
  const recorrente = Number(linha.querySelector('[name=fixo]')?.checked ?? 0);
  const base = recorrente && item.igualA ? item.igualA : item; // o que já está no app vira fixo, sem repetir
  return [{ ...base, recorrente, ...(pessoa && { pessoa, minha_parte: 0 }) }];
});

function resumoDaLeitura(fora) {
  const mesEscolhido = campos.mes.value;
  const conta = contaEscolhida();
  if (!conferidos.length) return conta && mesEscolhido ? `Nada para importar em ${mesCurto(mesEscolhido)}.` : '';
  const novos = conferidos.filter((i) => !i.igualA).length;
  const motivos = Map.groupBy(fora, (x) => x.motivo);
  return [
    `${contar(novos, 'item novo', 'itens novos')} de ${conferidos.length}.`,
    conta?.cartao === false ? '' : `Compras na fatura de ${mesCurto(mesEscolhido)}: ${emReais(somar(itensDoMes(conferidos, mesEscolhido)))}.`,
    motivos.size ? `Fica de fora: ${[...motivos].map(([motivo, itens]) =>
      `${itens.length > 1 ? `${itens.length}x ` : ''}${motivo} (${itens.length > 1 ? 'soma ' : ''}${emReais(Math.abs(somar(itens)))})`).join(', ')}.` : '',
    conferidos.some((i) => i.recorrente && !i.igualA?.recorrente) ? '“Todo mês” marcado: parece assinatura e conta em todas as próximas faturas, mesmo antes da cobrança. Desmarque o que você cancelou.' : '',
    conferidos.some((i) => i.outroMes && !i.igualA) ? '“Confira o mês”: o banco pôs uma parcela em outra fatura, e o app conta uma por mês.' : '',
  ].filter(Boolean).join(' ');
}

function resumirImportacao(fora) {
  if (fora) $('resumo-importar').textContent = resumoDaLeitura(fora);
  const quantos = marcados().length;
  $('confirmar-importar').textContent = quantos ? `Importar ${quantos}` : 'Importar';
  $('confirmar-importar').disabled = !quantos;
}

campos.arquivo.onchange = async () => {
  const arquivo = campos.arquivo.files[0];
  textoDaFatura = arquivo ? await arquivo.text() : '';
  const nome = arquivo?.name ?? '';
  const cartao = dados.cartoes.find((c) => nome.toLowerCase().includes(c.nome.toLowerCase()));
  if (cartao) campos.cartao.value = cartao.id;
  campos.mes.value = nome.match(/20\d\d-(0[1-9]|1[0-2])/)?.[0] ?? campos.mes.value;
  conferir();
};
campos.origem.onchange = trocarOrigem;
campos.cartao.onchange = campos.mes.onchange = conferir;
$('tabela-importar').onchange = ({ target }) => {
  if (target.name === 'fixo') {
    const linha = target.closest('tr');
    const jaEsta = conferidos[linha.sectionRowIndex].igualA;
    if (target.checked || jaEsta) linha.querySelector('[name=item]').checked = target.checked; // o que já está só entra para virar fixo
  }
  if (target.name === 'pessoa' && target.value.trim()) {
    target.value = nomeDaPessoa(target.value);
    $('pessoas').append(new Option('', target.value)); // já aparece como sugestão na próxima linha
  }
  resumirImportacao();
};
formImportar.onsubmit = (evento) => {
  evento.preventDefault();
  const mesEscolhido = campos.mes.value;
  const itens = marcados();
  gravar('erro-importar', async () => {
    await banco.salvarLancamentos(itens);
    mes = mesEscolhido;
    destinoAberto = null;
  }, 'dialogo-importar', `${contar(itens.length, 'item importado', 'itens importados')} em ${mesCurto(mesEscolhido)}.`);
};

// Tema: segue o sistema até a pessoa escolher um

function usarTema(tema) {
  document.documentElement.dataset.tema = tema;
  document.documentElement.style.colorScheme = tema;
  $('tema').ariaLabel = $('tema').title = tema === 'dark' ? 'Usar tema claro' : 'Usar tema escuro';
}
const temaDoSistema = matchMedia('(prefers-color-scheme: dark)');
const temaAtual = () => localStorage.getItem('tema') ?? (temaDoSistema.matches ? 'dark' : 'light');
temaDoSistema.onchange = () => usarTema(temaAtual());
$('tema').onclick = () => {
  localStorage.setItem('tema', temaAtual() === 'dark' ? 'light' : 'dark');
  usarTema(temaAtual());
};
usarTema(temaAtual());

// Navegação

async function recarregar() {
  dados = await banco.carregar();
  mes ??= faturaAtual();
  inicioDaFaixa ??= mes;
  if (!dados.lancamentos.some((l) => l.categoria === categoriaAberta)) categoriaAberta = null;
  listarPessoas();
  desenharMes();
  desenharProjecao();
}

for (const botao of document.querySelectorAll('[data-tela]')) {
  botao.onclick = () => {
    for (const outro of document.querySelectorAll('[data-tela]')) {
      outro.setAttribute('aria-current', outro === botao ? 'page' : 'false');
      $(`tela-${outro.dataset.tela}`).hidden = outro !== botao;
    }
    tela = botao.dataset.tela;
    $('periodo').hidden = tela === 'projecao'; // Mês e Categorias dividem o título e a faixa de meses
    desenharMes();
  };
}
for (const botao of document.querySelectorAll('[data-fechar]')) botao.onclick = () => botao.closest('dialog').close();
$('novo').onclick = () => abrirLancamento();
$('ver-todas').onclick = () => abrirCategoria(categoriaAberta);
$('abrir-bancos').onclick = abrirBancos;
$('abrir-cartoes').onclick = abrirCartoes;
$('abrir-importar').onclick = () => abrirImportar();
$('anterior').onclick = () => irPara(somarMeses(mes, -1));
$('proximo').onclick = () => irPara(somarMeses(mes, 1));
$('hoje').onclick = () => irPara(faturaAtual());

await recarregar();
lerNoDia();
addEventListener('focus', lerNoDia);
