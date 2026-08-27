# Contas do mês

Controle das contas de energia, água e telecom que precisam ser buscadas nos
portais das operadoras todo mês. Substitui a planilha `CONTROLE CONTAS.xlsx`,
aba *Controle Marco*.

Três telas, escolhidas na barra lateral:

- **Este mês**: a lista do mês, agrupada por faixa de vencimento (dias 1 a 7,
  8 a 14, e assim por diante) ou por operadora. Cada linha tem a caixa de
  marcar, a etiqueta do serviço, a razão social, o dia do vencimento e o
  número da conta. O ícone de informação abre link do portal, login e senha.
  O ícone ao lado encerra a conta.
- **Histórico**: a grade contas × meses, como na planilha, para conferência.
- **Contas**: cadastro, edição e reativação das contas.

A barra lateral também filtra por tipo (energia, água, telecom) e mostra
quantas contas de cada tipo já foram pegas no mês. Na barra de cima ficam o
botão **Nova conta**, o filtro Todas / Pendentes / Pegas, o filtro por
operadora, o seletor de mês e o placar do mês.

Site estático, sem servidor. Os dados ficam no Firestore e a marcação aparece
na hora em qualquer dispositivo que estiver com o app aberto.

## Estado atual

O app roda em **demonstração** enquanto o `firebase-config.js` não estiver
preenchido: carrega o `seed.json` na memória para você ver as telas, e nada é
salvo. Assim que colar a configuração do Firebase, ele passa a pedir login e
gravar de verdade.

---

## O Firebase já está ligado

Projeto **contas-ef18f**, plano Spark (gratuito). Feito em 27/08/2026:

- App da Web registrado e a configuração já está no `firebase-config.js`.
- Authentication ativado com o provedor **E-mail/senha**.
- Cloud Firestore criado na região **southamerica-east1 (São Paulo)**, em modo
  produção. A região não pode ser alterada depois.
- Regras publicadas a partir do `firestore.rules`: só o e-mail
  `controle@humanaalimentar.com.br` lê ou escreve. Como o Authentication não
  permite duas contas com o mesmo e-mail, travar pelo e-mail protege tanto
  quanto travar pelo UID, e não depende de a conta já existir.

### Falta você fazer

**1. Criar o usuário.** No console, Authentication > Users > Adicionar usuário,
com `controle@humanaalimentar.com.br` e a senha que quiser. Essa parte é sua:
senha não passa por aqui.

**2. Carregar o histórico da planilha.** A carga inicial precisa do
`seed.json`, que **não vai para o repositório** porque carrega as senhas dos
portais. Rode o site localmente:

```powershell
cd "<pasta do projeto>"
py scripts\extrair_planilha.py    # regera o seed.json a partir do .xlsx
py -m http.server 8099
```

Abra <http://127.0.0.1:8099>, entre com o usuário do passo 1 e clique em
**Importar da planilha**. As 52 contas e os 26 meses de histórico vão para o
Firestore de uma vez. Esse botão só aparece enquanto não existe nenhuma conta
cadastrada, então não há risco de importar duas vezes.

## O site está no ar

<https://controlehumana.github.io/contas-do-mes/>

Repositório: <https://github.com/controlehumana/contas-do-mes>, público, branch
`main`, GitHub Pages servindo a raiz. Para publicar uma mudança, basta:

```powershell
git add -A
git commit -m "o que mudou"
git push
```

O Pages reconstrói sozinho em um ou dois minutos.

O domínio `controlehumana.github.io` está na lista de domínios autorizados do
Firebase Authentication. Sem isso o login falharia com `auth/unauthorized-domain`.
Se um dia o site mudar de endereço, esse é o primeiro lugar a conferir.

### Por que dá para o repositório ser público

O `.gitignore` mantém o `seed.json` e o `.xlsx` fora do versionamento, que são
os únicos arquivos com as senhas dos portais. O que fica visível é o código e a
`firebaseConfig`, que é pública por natureza: qualquer visitante do site a
recebe de qualquer forma. Quem protege os dados é a regra do Firestore, que
exige um login com o e-mail autorizado.

Ao mexer na documentação, não cole dados reais de conta (senha, CPF, CNPJ,
número de conta) nos exemplos. O repositório é público.

---

## Como o dado é guardado

Uma coleção só, `contratos`. Cada documento é uma conta e guarda o histórico
inteiro dentro dele:

```json
{
  "operadora": "Vivo",
  "categoria": "telecom",
  "servico": "Vivo - Fibra",
  "razaoSocial": "RAZAO SOCIAL DA FILIAL LTDA",
  "cidade": "Bauru",
  "identificador": "8999 0000 0000",
  "rotuloIdentificador": "Numero da Conta",
  "link": "https://mve.vivo.com.br/...",
  "cnpj": "00.000.000/0000-00",
  "login": "000.000.000-00",
  "senha": "a senha do portal",
  "diaVencimento": 20,
  "ativo": true,
  "meses": { "2026-07": "pego", "2026-08": "pego" },
  "notas":  { "2026-05": "NT" }
}
```

Marcar uma conta é a escrita de um campo só (`meses.2026-08`). Carregar o app
é a leitura de 50 e poucos documentos. Fica muito longe do limite gratuito do
Firestore, mesmo abrindo o app várias vezes por dia.

Os quatro status são `pego`, `pendente`, `na` (não se aplica) e `cancelado`.
Mês sem chave no mapa conta como pendente.

### O que veio da planilha

O `scripts/extrair_planilha.py` lê a aba *Controle Marco* e traduz as marcações:

| Planilha | Vira |
| --- | --- |
| `OK`, `ok`, `Ok` | `pego` |
| vazio | `pendente` |
| `XX`, `XXXX` | `na` |
| `C` | `cancelado` |
| `P`, `N`, `NT`, `?`, `Conta Nova` | `pendente`, com o código original guardado em `notas` |

Os códigos da última linha aparecem em 16 células. Nenhum deles se perdeu: o
texto original fica visível na tela ao lado da conta, como `planilha: NT`.
Se algum deles tiver um significado próprio que valha virar status, dá para
mudar o mapa `STATUS` no script e reimportar.

O script também conserta uma sujeira da planilha: em algumas linhas a coluna
do link do portal traz o CNPJ repetido. Nesses casos o link é herdado das
outras linhas da mesma operadora.

## Vencidas

Uma conta aparece em vermelho quando está pendente e o vencimento já passou:
no mês corrente, depois do dia do vencimento; ou no mês anterior inteiro.
Mais para trás não pinta de vermelho, porque a planilha tem meses que simplesmente
nunca foram preenchidos, e destacar tudo aquilo só faria ruído.

## Meses

A lista vai de `MES_INICIO` (em `firebase-config.js`, hoje `2024-08`) até dois
meses à frente do mês corrente. A virada acontece sozinha, sem precisar
adicionar coluna como na planilha.
