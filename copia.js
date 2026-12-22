import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const NOME = /^gastos-\d{4}-\d{2}-\d{2}\.db$/;
const GUARDAR = 30;

// Guarda uma cópia do banco por dia, antes de qualquer mudança do dia, e apaga as que passam de 30.
export function copiarHoje(banco, pasta, hoje) {
  const destino = path.join(pasta, `gastos-${hoje}.db`);
  if (!fs.existsSync(banco) || fs.existsSync(destino)) return;
  fs.mkdirSync(pasta, { recursive: true, mode: 0o700 });
  const parcial = `${destino}.parcial`; // se faltar luz no meio, a cópia incompleta não passa por boa
  fs.rmSync(parcial, { force: true });
  const db = new DatabaseSync(banco);
  try {
    db.prepare('VACUUM INTO ?').run(parcial);
  } finally {
    db.close();
  }
  fs.renameSync(parcial, destino);
  for (const velha of fs.readdirSync(pasta).filter((n) => NOME.test(n)).sort().slice(0, -GUARDAR)) fs.rmSync(path.join(pasta, velha));
}
