import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { abrirPluggy } from './pluggy.js';

const INTER = 'a0922d6f-2007-4169-a181-b961500608db';
const OUTRO = 'b0922d6f-2007-4169-a181-b961500608db';
const cofre = { // troca letras só para provar que o arquivo não guarda o texto puro
  encryptStringAsync: async (texto) => Buffer.from(texto).map((b) => b ^ 7),
  decryptStringAsync: async (bytes) => ({ result: Buffer.from(bytes.map((b) => b ^ 7)).toString() }),
};
const compra = (extra) => ({ date: '2026-12-01T00:00:00.000Z', amount: 10, ...extra });
const parcelada = compra({ date: '2026-01-10T00:00:00.000Z', creditCardMetadata: { installmentNumber: 3, totalInstallments: 10 } });
const fetchReal = globalThis.fetch;
let pasta, arquivo, pluggy, pedidos, respostas;

beforeEach(() => {
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'pluggy-'));
  arquivo = path.join(pasta, 'pluggy.bin');
  pluggy = abrirPluggy({ arquivo, cofre });
  pedidos = [];
  respostas = {
    '/auth': [200, { apiKey: 'chave' }],
    [`/items/${INTER}`]: [200, { status: 'UPDATED', connector: { name: 'MeuPluggy' }, lastUpdatedAt: '2026-12-24T22:38:00.636Z', nextAutoSyncAt: '2026-12-25T22:38:00.636Z' }],
    [`/accounts?itemId=${INTER}`]: [200, { results: [
      { id: 'c1', type: 'CREDIT', name: 'Cartão', number: 'xxxx8670', creditData: { balanceDueDate: '2027-01-10' } },
      { id: 'c2', type: 'BANK', name: 'BANCO INTER', number: '0001/12345-0' }] }],
    '/v2/transactions?accountId=c1': [200, { results: [parcelada, compra({ creditCardMetadata: { installmentNumber: 1, totalInstallments: 1 } })], next: '?accountId=c1&after=x' }],
    '/v2/transactions?accountId=c1&after=x': [200, { results: [parcelada], next: null }],
    '/v2/transactions?accountId=c2': [200, { results: ['PIX', 'PIX', 'BOLETO', 'CONVENIO_ARRECADACAO', 'TED'].map((operationType) => compra({ operationType })), next: null }],
  };
  globalThis.fetch = async (url, opcoes) => {
    const caminho = url.replace('https://api.pluggy.ai', '');
    pedidos.push([caminho, opcoes]);
    if (!respostas[caminho]) return new Response('{}', { status: 404 });
    const [status, corpo] = respostas[caminho];
    return new Response(JSON.stringify(corpo), { status });
  };
});
afterEach(() => {
  globalThis.fetch = fetchReal;
  fs.rmSync(pasta, { recursive: true });
});
const conectar = (extra) => pluggy.conectarPluggy({ clientId: ' id ', clientSecret: ' segredo ', codigos: `Inter: ${INTER.toUpperCase()}\n${INTER}`, ...extra });

test('conecta, lê todas as páginas e resume cada conta', async () => {
  const { erro, bancos } = await conectar();
  assert.equal(erro, '');
  assert.deepEqual(bancos, [{ codigo: INTER, nome: 'Inter', erro: '', ultimaBusca: '2026-12-24T22:38:00.636Z', proximaBusca: '2026-12-25T22:38:00.636Z', contas: [
    { nome: 'Cartão', final: '8670', cartao: true, vencimento: '2027-01-10', lancamentos: 3, desde: '2026-01-10', parceladas: 2, pix: 0, boletos: 0 },
    { nome: 'BANCO INTER', final: '45-0', cartao: false, vencimento: null, lancamentos: 5, desde: '2026-12-01', parceladas: 0, pix: 2, boletos: 2 },
  ] }]);
  assert.deepEqual(JSON.parse(pedidos[0][1].body), { clientId: 'id', clientSecret: 'segredo' });
  assert.ok(pedidos.slice(1).every(([, o]) => o.headers['X-API-KEY'] === 'chave' && !o.method), 'depois de entrar, só lê');
});

test('guarda cifrado, não devolve o segredo e o reaproveita', async () => {
  await conectar();
  assert.ok(!fs.readFileSync(arquivo).includes('segredo'));
  if (process.platform !== 'win32') assert.equal(fs.statSync(arquivo).mode & 0o777, 0o600);
  assert.deepEqual(await pluggy.acessoPluggy(), { clientId: 'id', codigos: [INTER] });
  assert.equal((await conectar({ clientSecret: '' })).erro, '');
  assert.equal((await conectar({ clientSecret: '', clientId: 'outro' })).erro, 'Cole o Client Secret.', 'o segredo é daquele Client ID');
  pluggy.esquecerPluggy();
  assert.deepEqual(await pluggy.acessoPluggy(), { clientId: '', codigos: [] });
});

test('acesso recusado não apaga o que já estava guardado', async () => {
  await conectar();
  respostas['/auth'] = [401, { codeDescription: 'CLIENT_KEYS_UNAUTHORIZED' }];
  assert.match((await conectar({ clientSecret: 'errado' })).erro, /não aceitou/);
  respostas['/auth'] = [401, { codeDescription: 'CLIENT_SECRET_EXPIRED' }];
  assert.match((await conectar({ clientSecret: '' })).erro, /venceu/);
  respostas['/auth'] = [200, { apiKey: 'chave' }];
  assert.equal((await conectar({ clientSecret: '' })).erro, '');
});

test('sem código de banco, o acesso já fica guardado', async () => {
  assert.deepEqual(await conectar({ codigos: 'inter' }), { erro: '', bancos: [] });
  assert.equal((await pluggy.acessoPluggy()).clientId, 'id');
});

test('um banco com problema não derruba o outro', async () => {
  respostas[`/items/${INTER}`][1].status = 'LOGIN_ERROR';
  const { bancos } = await conectar({ codigos: `${INTER} ${OUTRO}` });
  assert.match(bancos[0].erro, /autorizado de novo/);
  assert.equal(bancos[0].contas.length, 2);
  assert.match(bancos[1].erro, /não achou/);
});

test('sem internet, avisa e não grava nada', async () => {
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  assert.match((await conectar()).erro, /internet/);
  assert.equal(fs.existsSync(arquivo), false);
});

test('acesso guardado que o macOS não libera vira aviso, e sem acesso guardado não diz nada', async () => {
  assert.deepEqual(await pluggy.lerBancos(), { erro: '', bancos: [] });
  await conectar();
  const negado = abrirPluggy({ arquivo, cofre: { decryptStringAsync: async () => { throw new Error('negado'); } } });
  const { erro, bancos } = await negado.lerBancos();
  assert.match(erro, process.platform === 'darwin' ? /Sempre Permitir/ : /Cole o acesso de novo/);
  assert.deepEqual(bancos, []);
});

test('banco em que a pessoa só tem cartão leva o nome do cartão, não o do Pluggy', async () => {
  let marketingName;
  const semConta = async (url, opcoes) => {
    const { pathname } = new URL(url);
    const corpo = pathname === '/auth' ? { apiKey: 'x' } : pathname.startsWith('/items/') ? { connector: { name: 'MeuPluggy' } }
      : pathname === '/accounts' ? { results: [{ id: '1', type: 'CREDIT', name: 'gold', marketingName }] } : { results: [], next: null };
    return new Response(JSON.stringify(corpo));
  };
  globalThis.fetch = semConta;
  await conectar();
  for (const [doBanco, nome] of [['Banco Digio Gold', 'Digio'], ['ITAÚ UNIBANCO S.A.', 'Itaú'], ['Cartão da Loja', 'Cartão da Loja']]) {
    marketingName = doBanco;
    assert.deepEqual((await pluggy.lerBancos()).bancos.map((b) => b.nome), [nome]);
  }
});
