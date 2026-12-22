const { contextBridge, ipcRenderer } = require('electron');

const funcoes = [
  'carregar', 'salvarLancamentos', 'excluirLancamento', 'salvarCartoes', 'preencherDias', 'salvarDiaADia',
  'acessoPluggy', 'conectarPluggy', 'lerBancos', 'esquecerPluggy',
];
contextBridge.exposeInMainWorld(
  'banco',
  Object.fromEntries(funcoes.map((nome) => [nome, (dado) => ipcRenderer.invoke(nome, dado)])),
);
