# Contas do mês: notas para o Claude

Site estático (HTML + CSS + JS puro, sem build) sobre Firebase Auth e
Firestore. Substitui a aba *Controle Marco* de `CONTROLE CONTAS.xlsx`.

## Arquivos

| Arquivo | O que é |
| --- | --- |
| `index.html` | estrutura das três telas e do diálogo de cadastro |
| `app.js` | módulo ES único: estado, render, gravações, sessão |
| `styles.css` | tokens de cor, claro e escuro; sem framework |
| `firebase-config.js` | credenciais do projeto e `MES_INICIO` |
| `firestore.rules` | regra travada por UID |
| `scripts/extrair_planilha.py` | gera `seed.json` a partir do `.xlsx` |

## Decisões que já foram tomadas

- **Um documento por conta, com o histórico dentro.** O mapa `meses`
  (`{"2026-08": "pego"}`) vive no próprio documento. Marcar é `updateDoc` de um
  campo; carregar é uma leitura de 50 e poucos docs. Não crie uma coleção
  separada de marcações: o volume não justifica e o custo de leitura sobe.
- **A casca imita um app de janela do macOS.** Barra de título com semáforo,
  barra lateral com os tipos de conta e as telas, barra de ferramentas com os
  filtros. Foi o desenho aprovado pelo usuário, vindo do protótipo dele; uma
  primeira versão em cartões por portal foi recusada. Ao mexer no visual,
  mantenha essa linguagem.
- **Agrupamento por faixa de vencimento, com alternativa por operadora.** O
  padrão é vencimento, que é como ele varre o mês. Por operadora ajuda quando
  o objetivo é entrar em um portal só e resolver várias contas de uma vez.
- **Senhas em texto no Firestore.** Foi decisão do usuário, para ter o acesso
  ao portal na mão junto com a conta. O que protege é o `firestore.rules`
  travado no UID dele. Por isso `seed.json` e `*.xlsx` estão no `.gitignore`:
  se o repositório for público, as senhas não podem estar lá.
- **Modo demonstração.** Se `firebaseConfig.apiKey` ainda for `"COLE_AQUI"`, o
  app carrega o `seed.json` na memória e não grava nada. Serve para ver as
  telas sem Firebase e para testar mudanças de UI localmente
  (`py -m http.server 8099`).
- **Vencida só nos dois meses mais recentes.** Ver README. A planilha tem
  muitos meses em branco que nunca foram controlados.

## Publicação

No ar em <https://controlehumana.github.io/contas-do-mes/>, a partir do
repositório **público** `controlehumana/contas-do-mes`, branch `main`, raiz.
Push na main republica sozinho.

Duas consequências de ser público, ambas já tratadas: o `seed.json` e o `.xlsx`
estão no `.gitignore`, e a documentação não pode conter dados reais de conta.
Um exemplo com senha e CPF reais já precisou ser removido do README antes da
publicação.

O remote usa `https://controlehumana@github.com/...` porque o `gh` da máquina
está autenticado como `supportsolucoes`, que é a conta pessoal do usuário e não
tem acesso ao repositório da empresa.

## Ao mexer

- Não há build nem testes. Para conferir uma mudança de tela, suba
  `py -m http.server 8099` na pasta e abra no navegador. O modo demonstração
  já traz as 52 contas reais.
- Se a planilha mudar e for preciso reimportar, rode
  `py scripts\extrair_planilha.py` e apague a coleção `contratos` antes, senão
  o `setDoc` sobrescreve os documentos de mesmo id e perde marcações feitas no
  app depois da última importação.
- O `esc()` em `app.js` é o único escape de HTML. Todo dado de contrato passa
  por ele antes de entrar em template string.

## Pendências conhecidas

- As abas `INF. IMOVEIS` (aluguéis, IPTU, seguro) e `Controle CRIS` (valores,
  número de título) da planilha ficaram de fora da primeira versão, por
  escolha do usuário. Se entrarem, provavelmente são coleções separadas, porque a
  natureza do dado é outra.
- Um usuário só, sem papéis. Se entrar mais gente, a regra por UID precisa
  virar uma lista ou uma coleção `usuarios`.
