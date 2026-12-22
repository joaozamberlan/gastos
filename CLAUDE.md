# Gastos

App de gastos pessoais em Electron, sem etapa de build. O `README.md` é o guia da pessoa.

## Regras

- **Nunca peça, leia nem mostre o Client Secret do Pluggy**, senhas ou códigos dos bancos. A pessoa cola o Secret só na tela **Bancos** do app. Se ela colar aqui, peça que gere outro no Pluggy.
- Não crie conta nem entre no Pluggy pela pessoa. Diga o passo e espere.
- Os dados ficam fora do projeto (veja o README). Não abra, mude nem apague essa pasta sem ela pedir.
- Fale em português, um passo por vez, sem termos técnicos. Quem usa o app pode não ser programador.

## Instalar

1. Confira o Node 24 ou mais novo (`node -v`). Se faltar, instale o LTS com o ok da pessoa: `winget install OpenJS.NodeJS.LTS` no Windows; `brew install node` ou o instalador de nodejs.org no Mac.
2. Ponha o projeto numa pasta que ela não vá apagar, como `Projects/gastos` na pasta do usuário. Com git, clone; sem git, baixe o ZIP do GitHub.
3. Na pasta, rode `npm install`, `npx install-electron` e `npm test`. No PowerShell, se `npm` for bloqueado, use `npm.cmd` e `npx.cmd`.

**Mac:** `sh montar.sh /Applications` monta o app no próprio computador, então o macOS não bloqueia. Abra com `open /Applications/Gastos.app`.

**Windows:** não há instalador. Crie um atalho na área de trabalho e abra por ele. A pasta do projeto precisa continuar no lugar.

```powershell
$pasta = (Get-Location).Path
$atalho = (New-Object -ComObject WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Desktop'))\Gastos.lnk")
$atalho.TargetPath = "$pasta\node_modules\electron\dist\electron.exe"
$atalho.Arguments = "`"$pasta`""
$atalho.WorkingDirectory = $pasta
$atalho.Save()
```

Quando o app abrir, guie a pessoa pelas partes 2 e 3 do README, um passo por vez.

## Atualizar

Peça para fechar o app. Rode `git pull` (ou baixe o ZIP de novo) e `npm install`. No Mac, rode `sh montar.sh /Applications` e avise: ao abrir, o macOS pede a senha do computador, e ela deve clicar em “Sempre Permitir”.

## Mudar o código

- Valores em centavos inteiros; meses em `'AAAA-MM'`. O mês de uma compra é o mês em que a fatura vence.
- `banco.js`: nunca edite uma versão já usada em `VERSOES`; acrescente outra no fim.
- Função nova do processo principal também entra na lista de `preload.cjs`.
- Rode `npm test` antes de montar o app.
