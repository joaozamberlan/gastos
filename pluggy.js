import fs from 'node:fs';

const API = 'https://api.pluggy.ai';
const CODIGO = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

async function pedir(caminho, opcoes) {
  let resposta;
  try {
    resposta = await fetch(API + caminho, { ...opcoes, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new Error('Não consegui falar com o Pluggy. Confira a internet e tente de novo.');
  }
  const corpo = await resposta.json().catch(() => ({}));
  if (resposta.ok) return corpo;
  throw Object.assign(new Error(`O Pluggy respondeu com o erro ${resposta.status}. Tente de novo mais tarde.`),
    { status: resposta.status, codigo: corpo.codeDescription });
}

async function autenticar({ clientId, clientSecret }) {
  try {
    const { apiKey } = await pedir('/auth', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId, clientSecret }),
    });
    return apiKey;
  } catch (erro) {
    if (erro.codigo === 'CLIENT_SECRET_EXPIRED') throw new Error('O Client Secret venceu: ele vale 180 dias. Gere outro em Acesso à API e cole aqui.');
    if ([400, 401].includes(erro.status)) throw new Error('O Pluggy não aceitou o Client ID ou o Client Secret. Confira se os dois foram copiados inteiros.');
    throw erro;
  }
}

async function lerConta({ id, type, name, marketingName, number, creditData }, opcoes) {
  const cartao = type === 'CREDIT';
  const transacoes = [];
  const lerTransacoes = async () => {
    let pagina = `?accountId=${id}`;
    while (pagina) {
      const { results, next } = await pedir(`/v2/transactions${pagina}`, opcoes);
      transacoes.push(...results.map(({ paymentData, ...t }) => t)); // sem CPF e conta de terceiros
      pagina = next;
    }
  };
  // Sem as faturas fechadas, o mês de cada parcela vem só da previsão do banco.
  const [faturas] = await Promise.all([
    cartao ? pedir(`/bills?accountId=${id}`, opcoes).then((r) => r.results, () => []) : [], lerTransacoes(),
  ]);
  return { id, cartao, nome: marketingName || name, final: number?.slice(-4) ?? '', vencimento: creditData?.balanceDueDate?.slice(0, 10) ?? null, faturas, transacoes };
}

function resumirConta({ nome, final, cartao, vencimento, transacoes }) {
  const quantas = (teste) => transacoes.filter(teste).length;
  return {
    nome, final, cartao, vencimento,
    lancamentos: transacoes.length,
    desde: transacoes.map((t) => t.date.slice(0, 10)).sort()[0] ?? null,
    parceladas: quantas((t) => t.creditCardMetadata?.installmentNumber && t.creditCardMetadata.totalInstallments > 1),
    pix: quantas((t) => t.operationType === 'PIX'),
    boletos: quantas((t) => ['BOLETO', 'CONVENIO_ARRECADACAO'].includes(t.operationType)),
  };
}

// No acesso pessoal todo banco chega com o nome “MeuPluggy”. O nome de verdade está na conta corrente.
const APELIDOS = [
  [/^nu (pagamentos|financeira)/i, 'Nubank'], [/\bbanco inter\b/i, 'Inter'], [/\bita[uú]/i, 'Itaú'], [/\bdigio\b/i, 'Digio'],
  [/\bbradesco\b/i, 'Bradesco'], [/\bsantander\b/i, 'Santander'], [/\bcaixa econ/i, 'Caixa'], [/\b(banco|bco) do brasil\b/i, 'Banco do Brasil'],
  [/\bc6\b/i, 'C6'], [/\bpicpay\b/i, 'PicPay'],
];
function nomeDoBanco(item, contas) {
  const conector = item?.connector?.name;
  const [so] = contas; // banco em que a pessoa só tem cartão
  const nome = contas.find((c) => c.type === 'BANK')?.name ?? (conector !== 'MeuPluggy' && conector || so?.marketingName || so?.name || 'Banco');
  return APELIDOS.find(([padrao]) => padrao.test(nome))?.[1] ?? nome;
}

async function lerBanco(codigo, opcoes) {
  try {
    const [{ results }, item] = await Promise.all([
      pedir(`/accounts?itemId=${codigo}`, opcoes),
      pedir(`/items/${codigo}`, opcoes).catch(() => null), // só dá o estado da autorização
    ]);
    const contas = await Promise.all(results.map((conta) => lerConta(conta, opcoes)));
    return {
      codigo, nome: nomeDoBanco(item, results), contas,
      // Quando o Pluggy falou com o banco e quando vai falar de novo: no acesso pessoal, só ele decide.
      ultimaBusca: item?.lastUpdatedAt ?? null, proximaBusca: item?.nextAutoSyncAt ?? null,
      erro: item?.status === 'LOGIN_ERROR' ? 'Este banco precisa ser autorizado de novo na carteira do Pluggy.'
        : contas.length ? '' : 'Nenhuma conta veio deste banco. Se você acabou de conectar, espere alguns minutos e teste de novo.',
    };
  } catch (erro) {
    return {
      codigo, nome: 'Banco', contas: [],
      erro: [400, 403, 404].includes(erro.status)
        ? 'O Pluggy não achou este código. Confira se copiou o itemId e se o banco está marcado em Acesso à API.' : erro.message,
    };
  }
}

// `cofre` é o safeStorage do Electron: a chave fica no Keychain e o arquivo só guarda o texto cifrado.
export function abrirPluggy({ arquivo, cofre }) {
  const ler = async () => {
    try {
      return JSON.parse((await cofre.decryptStringAsync(fs.readFileSync(arquivo))).result);
    } catch {
      return null; // nunca conectou, ou a chave do Keychain mudou: a pessoa cola os códigos de novo
    }
  };

  return {
    // O Client Secret nunca volta para a tela.
    async acessoPluggy() {
      const { clientId = '', codigos = [] } = await ler() ?? {};
      return { clientId, codigos };
    },

    async conectarPluggy({ clientId, clientSecret, codigos: texto }) {
      const guardado = await ler();
      const acesso = {
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim() || (guardado?.clientId === clientId.trim() ? guardado.clientSecret : ''),
        codigos: [...new Set(texto.toLowerCase().match(CODIGO))],
      };
      if (!acesso.clientSecret) return { erro: 'Cole o Client Secret.', bancos: [] };
      try {
        const opcoes = { headers: { 'X-API-KEY': await autenticar(acesso) } };
        fs.writeFileSync(arquivo, await cofre.encryptStringAsync(JSON.stringify(acesso)), { mode: 0o600 });
        const bancos = await Promise.all(acesso.codigos.map((codigo) => lerBanco(codigo, opcoes)));
        return { erro: '', bancos: bancos.map((b) => ({ ...b, contas: b.contas.map(resumirConta) })) };
      } catch (erro) {
        return { erro: erro.message, bancos: [] };
      }
    },

    // Tudo o que os bancos mandaram, para a tela de importar.
    async lerBancos() {
      const acesso = await ler();
      if (!acesso) {
        const negado = fs.existsSync(arquivo); // o acesso está lá, mas o Keychain não abriu
        const saida = process.platform === 'darwin' ? 'Feche e abra o Gastos, digite a senha do Mac e clique em “Sempre Permitir”.' : 'Cole o acesso de novo em Bancos.';
        return { erro: negado ? `O computador não liberou o acesso guardado dos bancos. ${saida}` : '', bancos: [] };
      }
      try {
        const opcoes = { headers: { 'X-API-KEY': await autenticar(acesso) } };
        return { erro: '', bancos: await Promise.all(acesso.codigos.map((codigo) => lerBanco(codigo, opcoes))) };
      } catch (erro) {
        return { erro: erro.message, bancos: [] };
      }
    },

    esquecerPluggy() {
      fs.rmSync(arquivo, { force: true });
    },
  };
}
