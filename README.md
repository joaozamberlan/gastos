# Gastos

App para acompanhar a fatura dos cartões, os Pix, os boletos e quanto sobra no mês. Roda no Mac e no Windows.

Tudo fica no seu computador. O app lê seus bancos pelo [Pluggy](https://passport.pluggy.ai), com um acesso gratuito que é só seu, e **só consegue ler**: não faz Pix nem paga nada. Quem te passou o app não vê os seus dados.

## 1. Instalar

Abra o **Claude Code** (a aba **Code** do app do Claude no computador; a conversa comum não instala programas) e cole:

```text
Instale no meu computador o app https://github.com/joaozamberlan/gastos seguindo o arquivo CLAUDE.md do projeto. Quando ele abrir, me guie para conectar meus bancos.
```

Sem o Claude Code, dá para [instalar à mão](#instalar-à-mão).

## 2. Conectar os bancos

Leva uns 15 minutos. Faça no computador, com o celular por perto para autorizar.

> **Nunca cole o Client Secret na conversa com o Claude.** Ele é a senha de leitura dos seus bancos e vai só na tela **Bancos** do app.

**No site do Pluggy**

1. Entre em [passport.pluggy.ai](https://passport.pluggy.ai) e crie sua conta. É o **Passport**, não o Dashboard, que é para empresas.
2. Em [Conexões](https://passport.pluggy.ai/connections), conecte cada banco. Em geral aparece um QR code: leia com a câmera do celular e autorize no app do banco. São até 5 bancos.
3. Em [Acesso à API](https://passport.pluggy.ai/acesso-api), confirme o CPF e crie um time, se ele pedir. Marque os bancos e clique em **Criar acesso**.
4. Deixe essa página aberta: ela mostra o **Client ID** e o **Client Secret**. O Secret aparece uma vez só, mas dá para gerar outro.

**No Gastos**

5. Clique em **Bancos**, na barra de cima, e cole o Client ID e o Client Secret.
6. No campo dos códigos, cole o de cada banco, um por linha. O código fica embaixo do nome do banco, na lista de conexões da página Acesso à API.
7. Clique em **Salvar e testar**. O app mostra o que leu de cada banco e cria os cartões.

**Se der problema**

- **Um banco não conecta:** não fique tentando. O histórico completo só pode ser buscado 4 vezes por mês em cada banco. Espere e tente mais tarde.
- **Não aparece o código do banco:** ele foi conectado, mas não foi marcado em Acesso à API.
- **Parou de funcionar depois de meses:** o Client Secret vale 180 dias, e a autorização de cada banco, 1 ano. Gere outro Secret ou renove o banco no Pluggy.

## 3. Começar a usar

1. Em **Cartões**, confira o melhor dia para compra e o vencimento. Se algum ficou vazio, copie do app do banco.
2. Em **Importar**, escolha um cartão, confira a lista e importe. Repita para cada um. Nada entra sem você conferir.
3. Ainda em **Importar**, escolha a conta para trazer Pix e boletos. Marque só o que é gasto de verdade.
4. Em **Novo lançamento**, cadastre o salário (Entrada, Fixo todo mês) e as contas fixas fora do cartão.

Depois disso, o app lê os bancos uma vez por dia e avisa quando há compra nova. Para olhar na hora, clique em **Sincronizar**. O Pluggy busca nos bancos uma vez por dia, no horário dele, então uma compra de hoje pode aparecer só amanhã.

Emprestou o cartão ou dividiu uma compra? Abra a compra e diga de quem ela é. O app conta só a sua parte e mostra quem te deve.

## Atualizar

Peça ao Claude Code: “Atualize o app Gastos”. Seus dados não mudam.

## Onde ficam os dados

| | Pasta |
|---|---|
| Mac | `~/Library/Application Support/Gastos` |
| Windows | `%APPDATA%\Gastos` |

- `gastos.db`: os lançamentos, os cartões e a previsão
- `copias`: uma cópia por dia de uso, as 30 últimas
- `pluggy.bin`: o acesso aos bancos, criptografado pelo sistema

**Voltar a uma cópia:** feche o app, guarde o `gastos.db` atual com outro nome, copie o arquivo do dia que você quer para a mesma pasta e troque o nome dele para `gastos.db`.

**Parar de usar:** em **Bancos**, clique em **Excluir acesso** e revogue também no Pluggy. Depois apague o app e a pasta acima.

## Instalar à mão

Precisa do [Node](https://nodejs.org) 24 ou mais novo. No GitHub, baixe em **Code > Download ZIP**, descompacte e abra o terminal na pasta.

```bash
npm install
npm start       # abre o app
npm run app     # só no Mac: monta o Gastos.app nesta pasta
npm test
```

No Mac, ao montar de novo, o sistema pede a senha do computador quando o app abre, porque o programa mudou. Digite e clique em “Sempre Permitir”.
