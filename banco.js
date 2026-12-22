import { DatabaseSync } from 'node:sqlite';

const MES = "GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]' AND substr(#, 6) BETWEEN '01' AND '12'";
const mes = (coluna) => `${coluna} ${MES.replace('#', coluna)}`;

// Cada item leva o banco de uma versão para a seguinte. Nunca edite um que já foi usado: acrescente outro.
const VERSOES = [`
  CREATE TABLE cartoes (
    id INTEGER PRIMARY KEY,
    nome TEXT NOT NULL UNIQUE CHECK (trim(nome) <> ''),
    fechamento INTEGER CHECK (fechamento BETWEEN 1 AND 31),
    vencimento INTEGER CHECK (vencimento BETWEEN 1 AND 31)
  ) STRICT;

  CREATE TABLE lancamentos (
    id INTEGER PRIMARY KEY,
    descricao TEXT NOT NULL CHECK (trim(descricao) <> ''),
    categoria TEXT NOT NULL CHECK (trim(categoria) <> ''),
    valor INTEGER NOT NULL CHECK (valor > 0), -- centavos, de uma parcela
    data_compra TEXT NOT NULL CHECK (date(data_compra) IS data_compra),
    forma TEXT NOT NULL CHECK (forma IN ('cartao', 'pix', 'boleto')),
    cartao_id INTEGER REFERENCES cartoes (id),
    recorrente INTEGER NOT NULL CHECK (recorrente IN (0, 1)),
    parcelas INTEGER NOT NULL CHECK (parcelas BETWEEN 1 AND 99),
    primeiro_mes TEXT NOT NULL CHECK (${mes('primeiro_mes')}),
    ultimo_mes TEXT CHECK (ultimo_mes IS NULL OR (${mes('ultimo_mes')} AND ultimo_mes >= primeiro_mes)),
    CHECK ((forma = 'cartao') = (cartao_id IS NOT NULL)),
    CHECK (recorrente = 0 OR parcelas = 1),
    CHECK (recorrente = 1 OR ultimo_mes IS NULL)
  ) STRICT;

  INSERT INTO cartoes (nome) VALUES ('Inter'), ('Mercado Pago'), ('Nubank'), ('Digio');
`, `
  -- Entrada é dinheiro que chega (salário, venda). Nela a forma de pagamento não significa nada e fica 'pix'.
  ALTER TABLE lancamentos ADD COLUMN entrada INTEGER NOT NULL DEFAULT 0
    CHECK (entrada IN (0, 1) AND (entrada = 0 OR forma = 'pix'));
`, `
  -- 'valor' continua sendo o da fatura. Sem 'minha_parte', a compra é toda sua; o resto é de 'pessoa'.
  -- Em cartão com 'dono', o resto é do dono e 'pessoa' fica vazia.
  ALTER TABLE cartoes ADD COLUMN dono TEXT CHECK (dono IS NULL OR trim(dono) <> '');
  ALTER TABLE lancamentos ADD COLUMN minha_parte INTEGER
    CHECK (minha_parte IS NULL OR (minha_parte >= 0 AND minha_parte < valor AND entrada = 0));
  ALTER TABLE lancamentos ADD COLUMN pessoa TEXT
    CHECK (pessoa IS NULL OR (trim(pessoa) <> '' AND minha_parte IS NOT NULL));
`, `
  CREATE TABLE ajustes (
    id INTEGER PRIMARY KEY CHECK (id = 1), -- uma linha só
    dia_a_dia INTEGER NOT NULL DEFAULT 0 CHECK (dia_a_dia >= 0) -- centavos previstos por mês; 0 é sem previsão
  ) STRICT;
  INSERT INTO ajustes (id) VALUES (1);
`, `
  -- 'banco' é o nome que o banco manda: o cartão continua sendo achado mesmo se a pessoa mudar o nome dele.
  ALTER TABLE cartoes ADD COLUMN banco TEXT;
  -- Quem começa do zero começa sem cartões: eles nascem dos bancos conectados ou da tela Cartões.
  DELETE FROM cartoes WHERE fechamento IS NULL AND vencimento IS NULL AND dono IS NULL AND NOT EXISTS (SELECT 1 FROM lancamentos);
`];

export function abrirBanco(caminho) {
  const db = new DatabaseSync(caminho); // já liga foreign_keys por padrão
  const { user_version: versao } = db.prepare('PRAGMA user_version').get();
  VERSOES.slice(versao).forEach((sql, n) => db.exec(`BEGIN; ${sql} PRAGMA user_version = ${versao + n + 1}; COMMIT;`));

  const salvar = (tabela, colunas) => {
    const inserir = db.prepare(`INSERT INTO ${tabela} (${colunas}) VALUES (${colunas.map((c) => ':' + c)})`);
    const editar = db.prepare(`UPDATE ${tabela} SET ${colunas.map((c) => `${c} = :${c}`)} WHERE id = :id`);
    return (dados) => {
      const valores = Object.fromEntries(colunas.map((c) => [c, dados[c] ?? null]));
      if (dados.id) editar.run({ ...valores, id: dados.id });
      else inserir.run(valores);
    };
  };
  const excluir = (tabela) => {
    const comando = db.prepare(`DELETE FROM ${tabela} WHERE id = ?`);
    return (id) => void comando.run(id);
  };
  const tudoOuNada = (acao) => {
    db.exec('BEGIN');
    try {
      acao();
      db.exec('COMMIT');
    } catch (erro) {
      db.exec('ROLLBACK');
      throw erro;
    }
  };
  const salvarLancamento = salvar('lancamentos', ['descricao', 'categoria', 'valor', 'data_compra', 'forma',
    'cartao_id', 'recorrente', 'parcelas', 'primeiro_mes', 'ultimo_mes', 'entrada', 'minha_parte', 'pessoa']);
  const salvarCartao = salvar('cartoes', ['nome', 'fechamento', 'vencimento', 'dono', 'banco']);
  const excluirCartao = excluir('cartoes');
  const preencherDias = db.prepare(`UPDATE cartoes SET fechamento = coalesce(fechamento, :fechamento), vencimento = coalesce(vencimento, :vencimento)
    WHERE id = :id AND (fechamento IS NULL OR vencimento IS NULL)`);

  return {
    carregar: () => ({
      cartoes: db.prepare('SELECT * FROM cartoes ORDER BY id').all(),
      lancamentos: db.prepare('SELECT * FROM lancamentos ORDER BY data_compra, id').all(),
      ...db.prepare('SELECT dia_a_dia FROM ajustes').get(),
    }),
    salvarDiaADia: (centavos) => void db.prepare('UPDATE ajustes SET dia_a_dia = ?').run(centavos),
    salvarLancamento,
    salvarLancamentos: (lancamentos) => tudoOuNada(() => lancamentos.forEach(salvarLancamento)),
    excluirLancamento: excluir('lancamentos'),
    // Só o que está vazio: o dia que a pessoa escreveu fica.
    preencherDias: (cartoes) => tudoOuNada(() => cartoes.forEach((c) => preencherDias.run(c))),
    // Recebe a lista completa: o cartão que não estiver nela é excluído.
    salvarCartoes: (cartoes) => tudoOuNada(() => {
      for (const { id } of db.prepare('SELECT id FROM cartoes').all()) {
        if (!cartoes.some((c) => c.id === id)) excluirCartao(id);
      }
      cartoes.forEach(salvarCartao);
    }),
  };
}
