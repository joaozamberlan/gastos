import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } from 'electron';
import { abrirBanco } from './banco.js';
import { copiarHoje } from './copia.js';
import { abrirPluggy } from './pluggy.js';

app.commandLine.appendSwitch('lang', 'pt-BR'); // datas dd/mm/aaaa nos campos

// No Windows, clicar de novo no atalho abriria outro Gastos com os mesmos dados: volta para o que já está aberto.
if (!app.requestSingleInstanceLock()) app.exit();
app.on('second-instance', () => {
  const [janela] = BrowserWindow.getAllWindows();
  if (janela?.isMinimized()) janela.restore();
  janela?.focus();
});

app.on('web-contents-created', (_, conteudo) => {
  conteudo.on('will-navigate', (evento) => evento.preventDefault());
  conteudo.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://passport.pluggy.ai/')) shell.openExternal(url); // abre no navegador da pessoa
    return { action: 'deny' };
  });
});

const naPasta = (nome) => path.join(app.getPath('userData'), nome);

let copiaFalhou = false; // avisa uma vez só, para não repetir a cada volta à janela
function copiar() {
  try {
    copiarHoje(naPasta('gastos.db'), naPasta('copias'), new Date().toLocaleDateString('sv'));
  } catch (erro) {
    if (!copiaFalhou) dialog.showErrorBox('A cópia de segurança de hoje não foi feita', `Seus dados continuam no app. Confira se há espaço no computador.\n\n${erro.message}`);
    copiaFalhou = true;
  }
}

async function mostrarCopias() {
  const erro = await shell.openPath(naPasta('copias'));
  if (erro) dialog.showErrorBox('Não foi possível abrir as cópias', erro);
}

const mac = process.platform === 'darwin';
const separador = { type: 'separator' };
const menu = [
  { label: 'Gastos', submenu: [
    { role: 'about', label: 'Sobre o Gastos' }, separador,
    { role: 'hide', label: 'Ocultar Gastos' }, { role: 'hideOthers', label: 'Ocultar Outros' }, { role: 'unhide', label: 'Mostrar Tudo' }, separador,
    { role: 'quit', label: 'Encerrar Gastos' },
  ] },
  { label: 'Arquivo', submenu: [
    { label: 'Mostrar Cópias de Segurança', click: mostrarCopias }, separador, { role: 'close', label: 'Fechar Janela' },
  ] },
  { label: 'Editar', submenu: [
    { role: 'undo', label: 'Desfazer' }, { role: 'redo', label: 'Refazer' }, separador,
    { role: 'cut', label: 'Recortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Colar' }, { role: 'selectAll', label: 'Selecionar Tudo' },
  ] },
  { label: 'Visualizar', submenu: [
    { role: 'resetZoom', label: 'Tamanho Real' }, { role: 'zoomIn', label: 'Aumentar' }, { role: 'zoomOut', label: 'Diminuir' }, separador,
    { role: 'togglefullscreen', label: 'Tela Cheia' },
  ] },
  { label: 'Janela', submenu: [{ role: 'minimize', label: 'Minimizar' }, { role: 'zoom', label: 'Zoom' }] },
];

function abrirJanela() {
  const janela = new BrowserWindow({
    width: 1180,
    height: 840,
    minWidth: mac ? 760 : 840, // fora do Mac, os botões da janela ocupam a direita da barra
    minHeight: 560,
    show: false,
    // Os botões da janela ficam dentro da barra preta do app.
    ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 19 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#0f0f0f', symbolColor: '#aaaaaa', height: 52 } }),
    webPreferences: { preload: path.join(import.meta.dirname, 'preload.cjs') },
  });
  janela.once('ready-to-show', () => janela.show());
  janela.loadFile('tela/index.html');
}

app.on('window-all-closed', () => {
  if (!mac) app.quit();
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate(mac ? menu : menu.slice(1, -1)));
  copiar(); // antes de abrir o banco, que pode mudar de versão
  app.on('browser-window-focus', copiar); // o app fica aberto por dias
  const banco = abrirBanco(naPasta('gastos.db'));
  const pluggy = abrirPluggy({ arquivo: naPasta('pluggy.bin'), cofre: safeStorage });
  for (const [nome, funcao] of Object.entries({ ...banco, ...pluggy })) ipcMain.handle(nome, (_, dado) => funcao(dado));
  abrirJanela();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) abrirJanela();
  });
});
