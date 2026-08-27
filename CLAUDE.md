# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Site estático (HTML + CSS + JavaScript puro, sem build e sem dependências
instaladas) sobre Firebase Auth e Firestore. Substitui a aba *Controle Marco*
da planilha `CONTROLE CONTAS.xlsx`: o controle mensal das contas de energia,
água e telecom que precisam ser buscadas nos portais das operadoras.

Documentação de uso e passo a passo do Firebase estão no `README.md`.

## Comandos

Não há build, lint nem testes. Tudo é feito com o servidor estático do Python.

```powershell
py -m http.server 8099              # sobe o site; abra http://127.0.0.1:8099
py scripts\extrair_planilha.py      # regera o seed.json a partir do .xlsx
node --input-type=module --check < app.js   # confere a sintaxe do app.js
git push                            # republica no GitHub Pages
```

Para conferir uma mudança de tela, suba o servidor e abra no navegador. Não
abra o `index.html` por `file://`: o app é um módulo ES e precisa de HTTP.

## Arquitetura

**Uma coleção só, `contratos`, um documento por conta**, com o histórico
inteiro dentro do próprio documento:

```js
{ operadora, categoria, servico, razaoSocial, cidade, identificador,
  rotuloIdentificador, link, cnpj, login, senha, diaVencimento, ativo,
  meses: { "2026-08": "pego" },   // status por mês
  notas: { "2026-05": "NT" } }    // código original da planilha, quando houve
```

Isso é deliberado: marcar uma conta vira `updateDoc` de um campo só
(`meses.2026-08`), e carregar o app inteiro é uma leitura de 50 e poucos
documentos. **Não crie uma coleção separada de marcações**; o volume não
justifica e o custo de leitura sobe.

**O fluxo de dados é de mão única.** `onAuthStateChanged` abre um `onSnapshot`
sobre a coleção, que joga tudo em `estado.contratos` e chama `desenhar()`.
`desenhar()` regera o HTML das visões a partir do estado e religa os handlers.
As gravações não mexem no estado local (fora do modo demonstração): escrevem no
Firestore e esperam o snapshot voltar. Ao adicionar uma tela ou um filtro, o
padrão é: mexer em `estado`, chamar `desenhar()`, e ler o estado no render.

**Quatro status por mês**: `pego`, `pendente`, `na` (não se aplica) e
`cancelado`. Mês ausente do mapa conta como `pendente`. Na tela do mês a caixa
de marcar só alterna entre `pego` e `pendente`; `na` e `cancelado` vieram da
planilha e se editam clicando na célula do Histórico, que cicla pelos quatro.
As contas em `na` e `cancelado` ficam fora do placar do mês.

**Os meses são derivados, não cadastrados.** `mesesDisponiveis()` vai de
`MES_INICIO` (em `firebase-config.js`) até dois meses à frente do mês corrente.
A virada de mês e de ano acontece sozinha; não existe "abrir coluna".

**Modo demonstração**: se `firebaseConfig.apiKey` for `"COLE_AQUI"`, o app
carrega o `seed.json` na memória, não pede login e não grava nada. Hoje está
desligado (a config está preenchida), mas o caminho continua no código e é útil
para testar UI sem tocar no banco.

| Arquivo | O que é |
| --- | --- |
| `index.html` | estrutura das três telas e do diálogo de cadastro |
| `app.js` | módulo ES único: estado, render, gravações, sessão |
| `styles.css` | tokens de cor, claro e escuro; sem framework |
| `firebase-config.js` | configuração do projeto e `MES_INICIO` |
| `firestore.rules` | cópia versionada da regra publicada no console |
| `scripts/extrair_planilha.py` | gera `seed.json` a partir do `.xlsx` |

## Decisões que já foram tomadas

- **A casca imita um app de janela do macOS.** Barra de título com semáforo,
  barra lateral com os tipos de conta e as telas, barra de ferramentas com os
  filtros. Foi o desenho aprovado pelo usuário, vindo de um protótipo dele; uma
  primeira versão em cartões por portal foi recusada. Ao mexer no visual,
  mantenha essa linguagem.
- **Agrupamento por faixa de vencimento, com alternativa por operadora.** O
  padrão é vencimento, que é como ele varre o mês. Por operadora ajuda quando o
  objetivo é entrar em um portal só e resolver várias contas de uma vez.
- **Senhas dos portais em texto no Firestore**, decisão do usuário, para ter o
  acesso na mão junto com a conta. Elas aparecem escondidas no painel de
  detalhes, com botão de mostrar e de copiar.
- **Vencida só nos dois meses mais recentes** (mês corrente após o dia do
  vencimento, ou o mês passado inteiro). A planilha tem muitos meses em branco
  que nunca foram controlados, e pintar tudo de vermelho vira ruído.

## Armadilhas

- **A regra do Firestore trava no e-mail**, não no UID:
  `request.auth.token.email == 'controle@humanaalimentar.com.br'`. Se o e-mail
  de acesso mudar, tem que editar `firestore.rules` **e** publicar no console;
  o arquivo aqui é só uma cópia versionada, não é aplicado por deploy.
- **O repositório é público.** Nunca coloque dado real de conta (senha, CPF,
  CNPJ, número de conta) em exemplo de documentação. Um exemplo com senha e CPF
  reais já precisou ser removido do README antes de publicar. `seed.json` e
  `*.xlsx` estão no `.gitignore` e é assim que deve continuar.
- **Domínio novo exige autorização no Firebase.** `controlehumana.github.io` já
  está nos domínios autorizados do Authentication. Se o site mudar de endereço,
  o login quebra com `auth/unauthorized-domain` até adicionar o novo domínio.
- **Reimportar sobrescreve.** `importarSeed()` usa `setDoc` com id derivado dos
  dados, então rodar de novo por cima apaga as marcações feitas no app depois
  da última importação. O botão só aparece com a coleção vazia; se precisar
  reimportar de propósito, apague a coleção `contratos` antes.
- **O `esc()` em `app.js` é o único escape de HTML.** Todo dado de contrato
  passa por ele antes de entrar em template string.
- **A pasta tem dois espaços no nome** (`Contas do  mes`). Sempre entre aspas
  em comandos de shell.
- **O `gh` da máquina está autenticado como `supportsolucoes`**, a conta
  pessoal do usuário, que não alcança os repositórios da empresa. O remote usa
  `https://controlehumana@github.com/...` por isso.

## Pendências conhecidas

- As abas `INF. IMOVEIS` (aluguéis, IPTU, seguro) e `Controle CRIS` (valores,
  número de título) da planilha ficaram de fora da primeira versão, por escolha
  do usuário. Se entrarem, provavelmente são coleções separadas: a natureza do
  dado é outra.
- Um usuário só, sem papéis. Se entrar mais gente, a regra por e-mail precisa
  virar uma lista ou uma coleção `usuarios`.
