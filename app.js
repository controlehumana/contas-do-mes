// Contas do mês: aplicação inteira.
// Dados no Firestore, coleção `contratos`. Cada contrato guarda o histórico
// no mapa `meses` ({"2026-08": "pego"}), o que deixa a marcação mensal em uma
// única escrita de campo e o carregamento em uma leitura de 50 e poucos docs.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  getFirestore, collection, onSnapshot, doc, setDoc, updateDoc, deleteField, writeBatch, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

import { firebaseConfig, MES_INICIO } from "./firebase-config.js";

// Enquanto o firebase-config.js não estiver preenchido, o app roda em
// demonstração: carrega o seed.json na memória para ver as telas funcionando.
// Nada é salvo nesse modo.
const DEMO = !firebaseConfig.apiKey || firebaseConfig.apiKey === "COLE_AQUI";

const app = DEMO ? null : initializeApp(firebaseConfig);
const auth = DEMO ? null : getAuth(app);
const db = DEMO ? null : getFirestore(app);
const colContratos = DEMO ? null : collection(db, "contratos");

/* ------------------------------------------------------------------ estado */

const STATUS = {
  pendente:  { rotulo: "Pendente",      curto: "" },
  pego:      { rotulo: "Pega",          curto: "OK" },
  na:        { rotulo: "Não se aplica", curto: "" },
  cancelado: { rotulo: "Cancelada",     curto: "C" },
};

const CATEGORIAS = {
  energia: "Energia elétrica",
  agua:    "Água e esgoto",
  telecom: "Internet / telefonia",
  monitoramento: "Monitoramento",
  locacao: "Locação",
};

// Faixas do mês, como no carnê: a primeira semana concentra energia e água,
// a segunda concentra telecom.
const FAIXAS = [
  { rotulo: "Dias 1 a 7",   de: 1,  ate: 7 },
  { rotulo: "Dias 8 a 14",  de: 8,  ate: 14 },
  { rotulo: "Dias 15 a 21", de: 15, ate: 21 },
  { rotulo: "Dias 22 a 31", de: 22, ate: 31 },
];

const estado = {
  contratos: [],
  mes: mesDeHoje(),
  visao: "mes",
  agrupamento: "vencimento",
  categoria: "todas",
  situacao: "todas",
  operadora: "todas",
  abertos: new Set(),
  busca: "",
  buscaMes: "",
  carregado: false,
};

/* ------------------------------------------------------------------- meses */

function mesDeHoje() {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}`;
}

function somaMeses(chave, n) {
  const [a, m] = chave.split("-").map(Number);
  const d = new Date(a, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// A lista de meses cresce sozinha: vai do início do controle até dois meses
// à frente do mês corrente, para nunca faltar coluna quando a virada chega.
function mesesDisponiveis() {
  const fim = somaMeses(mesDeHoje(), 2);
  const lista = [];
  let m = MES_INICIO;
  while (m <= fim) {
    lista.push(m);
    m = somaMeses(m, 1);
  }
  return lista;
}

function nomeMes(chave) {
  const [a, m] = chave.split("-").map(Number);
  const nome = new Date(a, m - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return nome.charAt(0).toUpperCase() + nome.slice(1);
}

function nomeMesCurto(chave) {
  const [a, m] = chave.split("-").map(Number);
  const nome = new Date(a, m - 1, 1).toLocaleDateString("pt-BR", { month: "short" });
  return `${nome.replace(".", "")}/${String(a).slice(2)}`;
}

/* ------------------------------------------------------------ regras de uso */

function statusDe(contrato, mes) {
  return contrato.meses?.[mes] || "pendente";
}

// Conta que entra no placar do mês. As marcadas como não se aplica ou
// canceladas ficam de fora, como já ficavam na planilha.
function contaNoPlacar(contrato, mes) {
  return !["na", "cancelado"].includes(statusDe(contrato, mes));
}

// Vencida é a conta pendente que ainda dá para correr atrás: o mês corrente
// depois do dia do vencimento, ou o mês passado. Mais para trás é histórico
// que a planilha nunca preencheu, e pintar tudo de vermelho só faz ruído.
function estaVencida(contrato, mes) {
  if (statusDe(contrato, mes) !== "pendente") return false;
  const hoje = mesDeHoje();
  if (mes > hoje) return false;
  if (mes < somaMeses(hoje, -1)) return false;
  if (mes < hoje) return true;
  const dia = contrato.diaVencimento;
  return dia ? new Date().getDate() > dia : false;
}

// Valor da fatura, guardado em `valores` ({"2026-08": 123.45}) no mesmo
// documento da conta, como os status.
function valorDe(contrato, mes) {
  const v = contrato.valores?.[mes];
  return typeof v === "number" ? v : null;
}

function moeda(n) {
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

// Aceita "1.234,56", "1234,56" e "1234.56".
function lerValor(texto) {
  let t = String(texto).replace(/[^\d,.-]/g, "");
  if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
}

function somaValores(lista, mes) {
  return lista.reduce((t, c) => t + (valorDe(c, mes) || 0), 0);
}

function contratosAtivos() {
  return estado.contratos.filter((c) => c.ativo !== false);
}

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

const $ = (sel) => document.querySelector(sel);

function aviso(texto, tipo = "") {
  const el = document.createElement("div");
  el.className = `aviso ${tipo}`;
  el.textContent = texto;
  $("#avisos").append(el);
  setTimeout(() => el.remove(), 2800);
}

const ICONE_INFO = `<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
  <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.2"/>
  <path d="M8 7.2v3.6M8 4.9v.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;
const ICONE_ENCERRAR = `<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
  <rect x="2.4" y="4.4" width="11.2" height="8.2" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.2"/>
  <path d="M2.4 6.9h11.2M6.3 9.4h3.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;

/* --------------------------------------------------------------- desenhar */

function desenhar() {
  const meses = mesesDisponiveis();
  $("#mes-atual").textContent = nomeMesCurto(estado.mes);
  $("#mes-atual").title = nomeMes(estado.mes);
  $("#mes-anterior").disabled = estado.mes <= meses[0];
  $("#mes-seguinte").disabled = estado.mes >= meses[meses.length - 1];

  for (const b of document.querySelectorAll("#nav-telas button")) {
    b.setAttribute("aria-current", String(b.dataset.visao === estado.visao));
  }
  for (const b of document.querySelectorAll("#seg-agrupamento button")) {
    b.setAttribute("aria-pressed", String(b.dataset.agrupar === estado.agrupamento));
  }
  for (const b of document.querySelectorAll("#seg-situacao button")) {
    b.setAttribute("aria-pressed", String(b.dataset.situacao === estado.situacao));
  }

  const soMes = estado.visao === "mes";
  $("#seg-situacao").hidden = !soMes;
  $("#filtro-operadora").hidden = !soMes;
  $("#busca-mes").hidden = !soMes;
  $("#progresso").hidden = !soMes;
  // o mês não muda nada no cadastro, só em Este mês e no Histórico
  $(".mes").hidden = estado.visao === "contas";
  $("#barra-titulo").textContent = soMes
    ? (estado.agrupamento === "vencimento" ? "Por vencimento" : "Por operadora")
    : (estado.visao === "historico" ? "Histórico" : "Cadastro de contas");

  $("#visao-mes").hidden = estado.visao !== "mes";
  $("#visao-historico").hidden = estado.visao !== "historico";
  $("#visao-contas").hidden = estado.visao !== "contas";

  desenharLateral();
  desenharProgresso();
  desenharSeletorOperadora();

  if (estado.visao === "mes") desenharMes();
  if (estado.visao === "historico") desenharHistorico();
  if (estado.visao === "contas") desenharContas();

  desenharRodape();
}

function placar(lista) {
  const validas = lista.filter((c) => contaNoPlacar(c, estado.mes));
  const pegas = validas.filter((c) => statusDe(c, estado.mes) === "pego").length;
  return { pegas, total: validas.length };
}

function desenharLateral() {
  const ativos = contratosAtivos();
  const itens = [{ chave: "todas", rotulo: "Todas as contas", lista: ativos }];
  for (const [chave, rotulo] of Object.entries(CATEGORIAS)) {
    itens.push({ chave, rotulo, lista: ativos.filter((c) => c.categoria === chave) });
  }

  $("#filtros-categoria").innerHTML = itens.map(({ chave, rotulo, lista }) => {
    const { pegas, total } = placar(lista);
    return `<button data-categoria="${chave}" aria-current="${estado.categoria === chave}">
      <i class="marca ${chave === "todas" ? "" : chave}"></i>
      <span class="rotulo">${esc(rotulo)}</span>
      <span class="contador">${pegas}/${total}</span>
    </button>`;
  }).join("");

  for (const b of document.querySelectorAll("[data-categoria]")) {
    b.onclick = () => { estado.categoria = b.dataset.categoria; desenhar(); };
  }
}

function desenharProgresso() {
  const { pegas, total } = placar(contratosDaCategoria());
  const pct = total ? Math.round((pegas / total) * 100) : 0;
  $("#progresso").innerHTML = `
    <span>${pegas}/${total}</span>
    <span class="total-mes" title="Soma das faturas lançadas no mês">${moeda(somaValores(contratosDaCategoria(), estado.mes))}</span>
    <span class="trilho"><span class="cheio" style="width:${pct}%"></span></span>`;
}

function desenharSeletorOperadora() {
  const operadoras = [...new Set(contratosDaCategoria().map((c) => c.operadora))]
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
  if (!operadoras.includes(estado.operadora)) estado.operadora = "todas";
  $("#filtro-operadora").innerHTML =
    `<option value="todas">Todas as operadoras</option>` +
    operadoras.map((o) => `<option value="${esc(o)}" ${o === estado.operadora ? "selected" : ""}>${esc(o)}</option>`).join("");
}

function desenharRodape() {
  const total = contratosAtivos().length;
  const encerradas = estado.contratos.length - total;
  $("#rodape").textContent =
    `${total} contas ativas${encerradas ? `, ${encerradas} encerradas` : ""}. ` +
    `Clique no ícone de informação para ver link, login e senha do portal.`;
}

function contratosDaCategoria() {
  const ativos = contratosAtivos();
  return estado.categoria === "todas" ? ativos : ativos.filter((c) => c.categoria === estado.categoria);
}

/* --------------------------------------------------------------- este mês */

function desenharMes() {
  const alvo = $("#visao-mes");

  if (!estado.carregado) {
    alvo.innerHTML = `<div class="vazio"><h3>Carregando</h3><p>Buscando as contas.</p></div>`;
    return;
  }
  if (estado.contratos.length === 0) {
    alvo.innerHTML = `
      <div class="vazio">
        <h3>Nenhuma conta cadastrada</h3>
        <p>Traga o histórico da planilha de uma vez ou cadastre a primeira conta à mão.</p>
        <div class="acoes-vazio">
          <button class="botao botao-azul" id="btn-importar">Importar da planilha</button>
          <button class="botao" id="btn-nova-vazio">Cadastrar conta</button>
        </div>
      </div>`;
    $("#btn-importar").onclick = importarSeed;
    $("#btn-nova-vazio").onclick = () => abrirFormulario(null);
    return;
  }

  let lista = contratosDaCategoria();
  if (estado.operadora !== "todas") lista = lista.filter((c) => c.operadora === estado.operadora);
  const termoMes = estado.buscaMes.trim().toLowerCase();
  if (termoMes) lista = lista.filter((c) => [c.operadora, c.razaoSocial, c.cidade, c.identificador, c.cnpj, c.servico]
    .some((v) => String(v || "").toLowerCase().includes(termoMes)));
  if (estado.situacao === "pendentes") lista = lista.filter((c) => statusDe(c, estado.mes) === "pendente");
  if (estado.situacao === "pegas") lista = lista.filter((c) => statusDe(c, estado.mes) === "pego");

  if (lista.length === 0) {
    alvo.innerHTML = `<div class="vazio"><h3>Nada aqui</h3><p>Nenhuma conta corresponde a esses filtros em ${esc(nomeMes(estado.mes))}.</p></div>`;
    return;
  }

  const blocos = estado.agrupamento === "vencimento" ? agruparPorVencimento(lista) : agruparPorOperadora(lista);

  alvo.innerHTML = blocos.map(({ rotulo, contas }) => {
    const { pegas, total } = placar(contas);
    return `
      <p class="grupo-rotulo">${esc(rotulo)} <span class="parcial">${pegas}/${total}</span>${
        somaValores(contas, estado.mes) ? ` <span class="parcial">${moeda(somaValores(contas, estado.mes))}</span>` : ""}</p>
      <div class="bloco">${contas.map(linhaConta).join("")}</div>`;
  }).join("");

  ligarEventosMes();
}

function agruparPorVencimento(lista) {
  const blocos = FAIXAS.map((f) => ({
    rotulo: f.rotulo,
    contas: lista.filter((c) => c.diaVencimento >= f.de && c.diaVencimento <= f.ate),
  }));
  const semDia = lista.filter((c) => !c.diaVencimento);
  if (semDia.length) blocos.push({ rotulo: "Sem dia definido", contas: semDia });
  for (const b of blocos) {
    b.contas.sort((x, y) => (x.diaVencimento || 99) - (y.diaVencimento || 99)
      || x.operadora.localeCompare(y.operadora, "pt-BR"));
  }
  return blocos.filter((b) => b.contas.length);
}

function agruparPorOperadora(lista) {
  const mapa = new Map();
  for (const c of lista) {
    if (!mapa.has(c.operadora)) mapa.set(c.operadora, []);
    mapa.get(c.operadora).push(c);
  }
  return [...mapa.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], "pt-BR"))
    .map(([operadora, contas]) => ({
      rotulo: operadora,
      contas: contas.sort((x, y) => (x.diaVencimento || 99) - (y.diaVencimento || 99)),
    }));
}

function linhaConta(c) {
  const s = statusDe(c, estado.mes);
  const vencida = estaVencida(c, estado.mes);
  const aberta = estado.abertos.has(c.id);
  const foraDoPlacar = !contaNoPlacar(c, estado.mes);

  const etiqueta = c.servico || c.operadora;

  return `
  <div class="linha ${vencida ? "vencida" : ""}">
    <button class="check ${foraDoPlacar ? "na" : ""}" data-marcar="${esc(c.id)}"
      aria-pressed="${s === "pego"}"
      title="${s === "pego" ? "Desmarcar" : "Marcar como pega"}">✓</button>
    <i class="ponto ${esc(c.categoria)}"></i>
    <span class="etiqueta ${esc(c.categoria)}">${esc(etiqueta)}</span>
    <span class="identidade">
      <span class="nome" title="${esc(c.razaoSocial)}">${esc(c.razaoSocial)}</span>
      <span class="cidade">${esc(c.cidade || "")}</span>
      ${foraDoPlacar ? `<span class="etiqueta fraca">${esc(STATUS[s].rotulo.toLowerCase())}</span>` : ""}
    </span>
    <span class="venc">
      <span class="dia">venc. <b>${c.diaVencimento ?? "?"}</b></span>
      <span class="numero" title="${esc(c.rotuloIdentificador || "")}">${esc(c.identificador || "")}</span>
    </span>
    <input class="valor" data-valor="${esc(c.id)}" inputmode="decimal" autocomplete="off"
      aria-label="Valor da fatura"
      value="${valorDe(c, estado.mes) !== null ? esc(valorDe(c, estado.mes).toLocaleString("pt-BR", { minimumFractionDigits: 2 })) : ""}"
      placeholder="${valorDe(c, somaMeses(estado.mes, -1)) !== null ? esc(valorDe(c, somaMeses(estado.mes, -1)).toLocaleString("pt-BR", { minimumFractionDigits: 2 })) : "R$"}"
      title="Valor da fatura de ${esc(nomeMes(estado.mes))}${valorDe(c, somaMeses(estado.mes, -1)) !== null ? " (o texto cinza é o mês anterior)" : ""}">
    <span class="acoes">
      <button class="icone" data-detalhe="${esc(c.id)}" aria-expanded="${aberta}" title="Link, login e senha">${ICONE_INFO}</button>
      <button class="icone" data-encerrar="${esc(c.id)}" title="Encerrar conta">${ICONE_ENCERRAR}</button>
    </span>
  </div>
  ${aberta ? painelDetalhe(c) : ""}`;
}

function painelDetalhe(c) {
  const nota = c.notas?.[estado.mes];
  const campo = (rotulo, conteudo) => conteudo
    ? `<div><dt>${esc(rotulo)}</dt><dd>${conteudo}</dd></div>` : "";
  const comCopia = (valor) =>
    `${esc(valor)}<button class="copiar" data-copiar="${esc(valor)}">copiar</button>`;

  return `<dl class="detalhe">
    ${campo(c.rotuloIdentificador || "Número da conta", c.identificador ? comCopia(c.identificador) : "")}
    ${campo("Link de acesso", c.link ? `<a href="${esc(c.link)}" target="_blank" rel="noopener">${esc(c.link)}</a>` : "")}
    ${campo("CNPJ / CPF", c.cnpj ? comCopia(c.cnpj) : "")}
    ${campo("Login", c.login ? comCopia(c.login) : "")}
    ${campo("Senha", c.senha
      ? `<span data-senha="${esc(c.senha)}">${"•".repeat(Math.min(c.senha.length, 10))}</span>
         <button class="copiar" data-mostrar>mostrar</button>
         <button class="copiar" data-copiar="${esc(c.senha)}">copiar</button>` : "")}
    ${campo("E-mail de recebimento", c.emailRecebimento ? esc(c.emailRecebimento) : "")}
    ${campo("Acesso", c.acesso ? esc(c.acesso) : "")}
    ${campo("Anotação da planilha", nota ? esc(nota) : "")}
  </dl>`;
}

function ligarEventosMes() {
  for (const b of document.querySelectorAll("[data-marcar]")) {
    b.onclick = () => {
      const atual = b.getAttribute("aria-pressed") === "true";
      marcar(b.dataset.marcar, estado.mes, atual ? "pendente" : "pego");
    };
  }
  for (const i of document.querySelectorAll("[data-valor]")) {
    i.onkeydown = (ev) => { if (ev.key === "Enter") i.blur(); };
    i.onchange = () => salvarValor(i.dataset.valor, estado.mes, i.value);
  }
  for (const b of document.querySelectorAll("[data-detalhe]")) {
    b.onclick = () => {
      const id = b.dataset.detalhe;
      estado.abertos.has(id) ? estado.abertos.delete(id) : estado.abertos.add(id);
      desenhar();
    };
  }
  for (const b of document.querySelectorAll("[data-encerrar]")) {
    b.onclick = () => encerrar(b.dataset.encerrar);
  }
  ligarCopias();
}

function ligarCopias() {
  for (const b of document.querySelectorAll("[data-copiar]")) {
    b.onclick = async (ev) => {
      ev.stopPropagation();
      try {
        await navigator.clipboard.writeText(b.dataset.copiar);
        aviso("Copiado");
      } catch {
        aviso("O navegador bloqueou a cópia", "erro");
      }
    };
  }
  for (const b of document.querySelectorAll("[data-mostrar]")) {
    b.onclick = () => {
      const alvo = b.parentElement.querySelector("[data-senha]");
      const escondida = b.textContent === "mostrar";
      alvo.textContent = escondida ? alvo.dataset.senha : "•".repeat(Math.min(alvo.dataset.senha.length, 10));
      b.textContent = escondida ? "esconder" : "mostrar";
    };
  }
}

/* -------------------------------------------------------------- histórico */

function desenharHistorico() {
  const meses = mesesDisponiveis();
  const contratos = [...contratosDaCategoria()].sort((a, b) =>
    a.operadora.localeCompare(b.operadora, "pt-BR") || (a.ordem ?? 0) - (b.ordem ?? 0));

  const cabecalho = meses.map((m) =>
    `<th class="${m === estado.mes ? "mes-corrente" : ""}">${nomeMesCurto(m)}</th>`).join("");

  const linhas = contratos.map((c) => `
    <tr>
      <th class="rotulo">
        <span class="op">${esc(c.operadora)}</span>
        <span class="nome" title="${esc(c.razaoSocial)}">${esc(c.cidade || c.razaoSocial)} · ${esc(c.identificador || "")}</span>
      </th>
      ${meses.map((m) => {
        const s = statusDe(c, m);
        const classe = s === "pendente" && estaVencida(c, m) ? "atrasado" : s;
        return `<td><button class="celula ${classe} ${m === estado.mes ? "mes-corrente" : ""}"
          data-celula="${esc(c.id)}" data-mes="${m}"
          title="${esc(c.razaoSocial)} · ${nomeMes(m)} · ${STATUS[s].rotulo}${valorDe(c, m) !== null ? " · " + moeda(valorDe(c, m)) : ""}">${STATUS[s].curto}</button></td>`;
      }).join("")}
    </tr>`).join("");

  $("#visao-historico").innerHTML = `
    <p class="secao-titulo">Clique em uma célula para mudar o status</p>
    <div class="tabela-caixa">
      <table class="grade">
        <thead><tr><th class="rotulo">Conta</th>${cabecalho}</tr></thead>
        <tbody>${linhas}</tbody>
      </table>
    </div>
    <div class="legenda">
      <span><i style="background:var(--ok-suave);border-color:var(--ok)"></i>Pega</span>
      <span><i></i>Pendente</span>
      <span><i style="background:var(--alerta-suave);border-color:var(--alerta)"></i>Vencida</span>
      <span><i style="background:repeating-linear-gradient(45deg,transparent,transparent 4px,var(--linha-suave) 4px,var(--linha-suave) 5px)"></i>Não se aplica</span>
      <span><i style="background:var(--linha-suave)"></i>Cancelada</span>
    </div>`;

  // ciclo de status na grade, para conferir o histórico sem sair da tabela
  const ordem = ["pendente", "pego", "na", "cancelado"];
  for (const b of document.querySelectorAll("[data-celula]")) {
    b.onclick = () => {
      const c = estado.contratos.find((x) => x.id === b.dataset.celula);
      const proximo = ordem[(ordem.indexOf(statusDe(c, b.dataset.mes)) + 1) % ordem.length];
      marcar(b.dataset.celula, b.dataset.mes, proximo);
    };
  }
}

/* ----------------------------------------------------------------- contas */

function desenharContas() {
  // A barra de busca é montada uma vez só e fica fora do que se regera.
  // Regerá-la a cada tecla destruía o próprio campo no meio da digitação: o
  // cursor pulava e as teclas mortas (ç, ã) não fechavam o acento.
  if (!$("#campo-busca")) {
    $("#visao-contas").innerHTML = `
      <div class="barra-contas">
        <input class="busca" id="campo-busca" placeholder="Buscar por operadora, empresa, cidade, número da conta…">
        <span class="contador" id="contador-contas"></span>
      </div>
      <div class="bloco" id="lista-contas"></div>`;
    const campo = $("#campo-busca");
    campo.value = estado.busca;
    campo.oninput = () => { estado.busca = campo.value; desenharContas(); };
  }

  const termo = estado.busca.trim().toLowerCase();
  const lista = estado.contratos
    .filter((c) => estado.categoria === "todas" || c.categoria === estado.categoria)
    .filter((c) => !termo || [c.operadora, c.razaoSocial, c.cidade, c.identificador, c.cnpj, c.servico]
      .some((v) => String(v || "").toLowerCase().includes(termo)))
    .sort((a, b) => a.operadora.localeCompare(b.operadora, "pt-BR") || (a.ordem ?? 0) - (b.ordem ?? 0));

  const campo = $("#campo-busca");
  if (campo !== document.activeElement && campo.value !== estado.busca) campo.value = estado.busca;

  $("#contador-contas").textContent = `${lista.length} ${lista.length === 1 ? "conta" : "contas"}`;
  $("#lista-contas").innerHTML = `
      ${lista.map((c) => `
        <div class="linha-conta ${c.ativo === false ? "inativa" : ""}">
          <i class="ponto ${esc(c.categoria)}"></i>
          <span class="etiqueta ${esc(c.categoria)}">${esc(c.operadora)}</span>
          <span>
            <span class="nome">${esc(c.razaoSocial)}</span>
            <span class="sub">${esc(c.cidade || "")}${c.servico ? ` · ${esc(c.servico)}` : ""} ·
              <span class="mono">${esc(c.identificador || "")}</span>${c.ativo === false ? " · encerrada" : ""}</span>
          </span>
          <span class="venc"><span class="dia">venc. <b>${c.diaVencimento ?? "?"}</b></span></span>
          <button class="botao" data-editar="${esc(c.id)}">Editar</button>
        </div>`).join("")}`;

  for (const b of document.querySelectorAll("[data-editar]")) {
    b.onclick = () => abrirFormulario(estado.contratos.find((c) => c.id === b.dataset.editar));
  }
}

/* -------------------------------------------------- cadastro e edição */

let contratoEmEdicao = null;

function abrirFormulario(contrato) {
  contratoEmEdicao = contrato;
  $("#dlg-titulo").textContent = contrato ? "Editar conta" : "Nova conta";
  $("#btn-desativar").hidden = !contrato;
  $("#btn-desativar").textContent = contrato?.ativo === false ? "Reativar conta" : "Encerrar conta";

  const v = {
    operadora: "", categoria: "telecom", servico: "", diaVencimento: "",
    razaoSocial: "", cidade: "", cnpj: "", identificador: "",
    rotuloIdentificador: "Numero da Conta", link: "", login: "", senha: "",
    emailRecebimento: "", acesso: "", ...(contrato || {}),
  };
  $("#f-operadora").value = v.operadora;
  $("#f-categoria").value = v.categoria;
  $("#f-servico").value = v.servico || "";
  $("#f-vencimento").value = v.diaVencimento || "";
  $("#f-razao").value = v.razaoSocial;
  $("#f-cidade").value = v.cidade || "";
  $("#f-cnpj").value = v.cnpj || "";
  $("#f-identificador").value = v.identificador || "";
  $("#f-rotulo").value = v.rotuloIdentificador || "";
  $("#f-link").value = v.link || "";
  $("#f-login").value = v.login || "";
  $("#f-senha").value = v.senha || "";
  $("#f-email").value = v.emailRecebimento || "";
  $("#f-acesso").value = v.acesso || "";

  const operadoras = [...new Set(estado.contratos.map((c) => c.operadora))].sort();
  $("#lista-operadoras").innerHTML = operadoras.map((o) => `<option value="${esc(o)}">`).join("");
  $("#dlg-conta").showModal();
  $("#f-operadora").focus();
}

async function salvarConta() {
  const operadora = $("#f-operadora").value.trim();
  const razaoSocial = $("#f-razao").value.trim();
  if (!operadora || !razaoSocial) {
    aviso("Informe ao menos a operadora e a razão social", "erro");
    return;
  }
  const dia = parseInt($("#f-vencimento").value, 10);
  const dados = {
    operadora,
    categoria: $("#f-categoria").value,
    servico: $("#f-servico").value.trim() || null,
    diaVencimento: dia >= 1 && dia <= 31 ? dia : null,
    razaoSocial,
    cidade: $("#f-cidade").value.trim() || null,
    cnpj: $("#f-cnpj").value.trim() || null,
    identificador: $("#f-identificador").value.trim() || null,
    rotuloIdentificador: $("#f-rotulo").value.trim() || "Numero da Conta",
    link: $("#f-link").value.trim() || null,
    login: $("#f-login").value.trim() || null,
    senha: $("#f-senha").value.trim() || null,
    emailRecebimento: $("#f-email").value.trim() || null,
    acesso: $("#f-acesso").value.trim() || null,
    atualizadoEm: serverTimestamp(),
  };

  if (DEMO) {
    delete dados.atualizadoEm;
    if (contratoEmEdicao) {
      Object.assign(contratoEmEdicao, dados);
    } else {
      estado.contratos.push({ ...dados, id: `demo-${Date.now()}`, ativo: true, meses: {}, notas: {} });
    }
    $("#dlg-conta").close();
    aviso("Salvo só nesta sessão: o app está em demonstração");
    desenhar();
    return;
  }

  try {
    if (contratoEmEdicao) {
      await updateDoc(doc(db, "contratos", contratoEmEdicao.id), dados);
      aviso("Conta atualizada");
    } else {
      const id = `${trecho(operadora)}-${trecho(razaoSocial, 24)}-${trecho($("#f-cidade").value || "sc", 14)}-${Date.now().toString(36)}`;
      await setDoc(doc(db, "contratos", id), {
        ...dados, ativo: true, meses: {}, notas: {},
        ordem: estado.contratos.length,
      });
      aviso("Conta cadastrada");
    }
    $("#dlg-conta").close();
  } catch (e) {
    aviso(`Não deu para salvar: ${e.message}`, "erro");
  }
}

function trecho(txt, max = 20) {
  return txt.normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, max);
}

async function alternarAtivo() {
  if (!contratoEmEdicao) return;
  const novo = contratoEmEdicao.ativo === false;
  await definirAtivo(contratoEmEdicao.id, novo);
  $("#dlg-conta").close();
}

// Encerrar não apaga nada: a conta some da lista do mês e continua no
// histórico. Dá para reativar pela tela de cadastro.
async function encerrar(id) {
  await definirAtivo(id, false);
  aviso("Conta encerrada. Dá para reativar em Contas.");
}

async function definirAtivo(id, ativo) {
  if (DEMO) {
    const c = estado.contratos.find((x) => x.id === id);
    c.ativo = ativo;
    desenhar();
    return;
  }
  try {
    await updateDoc(doc(db, "contratos", id), { ativo });
  } catch (e) {
    aviso(`Não deu para alterar: ${e.message}`, "erro");
  }
}

/* ------------------------------------------------------------- gravações */

async function marcar(id, mes, status) {
  if (DEMO) {
    const c = estado.contratos.find((x) => x.id === id);
    c.meses = { ...c.meses, [mes]: status };
    desenhar();
    return;
  }
  try {
    await updateDoc(doc(db, "contratos", id), {
      [`meses.${mes}`]: status,
      atualizadoEm: serverTimestamp(),
    });
  } catch (e) {
    aviso(`Não deu para marcar: ${e.message}`, "erro");
  }
}

async function salvarValor(id, mes, texto) {
  const valor = lerValor(texto);
  if (Number.isNaN(valor)) { aviso("Valor inválido", "erro"); desenhar(); return; }
  if (DEMO) {
    const c = estado.contratos.find((x) => x.id === id);
    const valores = { ...c.valores };
    if (valor === null) delete valores[mes]; else valores[mes] = valor;
    c.valores = valores;
    desenhar();
    return;
  }
  try {
    await updateDoc(doc(db, "contratos", id), {
      [`valores.${mes}`]: valor === null ? deleteField() : valor,
      atualizadoEm: serverTimestamp(),
    });
  } catch (e) {
    aviso(`Não deu para salvar o valor: ${e.message}`, "erro");
  }
}

// Carga inicial: lê seed.json (gerado por scripts/extrair_planilha.py) e
// grava tudo de uma vez. Só aparece enquanto a coleção estiver vazia.
async function importarSeed() {
  const botao = $("#btn-importar");
  botao.disabled = true;
  botao.textContent = "Importando…";
  try {
    const resposta = await fetch("seed.json");
    if (!resposta.ok) throw new Error("seed.json não encontrado ao lado do index.html");
    const { contratos } = await resposta.json();

    for (let i = 0; i < contratos.length; i += 400) {
      const lote = writeBatch(db);
      for (const c of contratos.slice(i, i + 400)) {
        const { id, ...resto } = c;
        lote.set(doc(db, "contratos", id), resto);
      }
      await lote.commit();
    }
    aviso(`${contratos.length} contas importadas`);
  } catch (e) {
    aviso(`Importação falhou: ${e.message}`, "erro");
    botao.disabled = false;
    botao.textContent = "Importar da planilha";
  }
}

/* ----------------------------------------------------------------- eventos */

$("#form-login").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  $("#login-erro").textContent = "";
  $("#btn-entrar").disabled = true;
  try {
    await signInWithEmailAndPassword(auth, $("#login-email").value.trim(), $("#login-senha").value);
  } catch (e) {
    const conhecidos = {
      "auth/invalid-credential": "E-mail ou senha não conferem.",
      "auth/invalid-email": "Esse e-mail não é válido.",
      "auth/too-many-requests": "Muitas tentativas. Espere um minuto e tente de novo.",
      "auth/network-request-failed": "Sem conexão com o Firebase.",
    };
    $("#login-erro").textContent = conhecidos[e.code] || `Não deu para entrar (${e.code}).`;
  } finally {
    $("#btn-entrar").disabled = false;
  }
});

$("#btn-sair").onclick = () => signOut(auth);
$("#mes-anterior").onclick = () => { estado.mes = somaMeses(estado.mes, -1); desenhar(); };
$("#mes-seguinte").onclick = () => { estado.mes = somaMeses(estado.mes, 1); desenhar(); };
$("#btn-nova-conta").onclick = () => abrirFormulario(null);
$("#btn-salvar-conta").onclick = salvarConta;
$("#btn-fechar-dlg").onclick = () => $("#dlg-conta").close();
$("#btn-desativar").onclick = alternarAtivo;
$("#busca-mes").oninput = (ev) => { estado.buscaMes = ev.target.value; desenharMes(); };
$("#filtro-operadora").onchange = (ev) => { estado.operadora = ev.target.value; desenhar(); };

for (const b of document.querySelectorAll("#nav-telas button")) {
  b.onclick = () => { estado.visao = b.dataset.visao; desenhar(); };
}
for (const b of document.querySelectorAll("#seg-agrupamento button")) {
  b.onclick = () => { estado.agrupamento = b.dataset.agrupar; desenhar(); };
}
for (const b of document.querySelectorAll("#seg-situacao button")) {
  b.onclick = () => { estado.situacao = b.dataset.situacao; desenhar(); };
}

/* --------------------------------------------------------------- sessão */

let pararEscuta = null;

if (DEMO) {
  $("#app").insertAdjacentHTML("afterbegin",
    `<p class="faixa-demo" style="margin:0">Demonstração: o Firebase ainda não foi configurado, então nada aqui é salvo.
      Preencha o <span class="mono">firebase-config.js</span> para ligar o banco.</p>`);
  $("#app").hidden = false;
  $("#usuario-email").textContent = "demonstração";
  $("#btn-sair").hidden = true;
  fetch("seed.json")
    .then((r) => r.json())
    .then(({ contratos }) => {
      estado.contratos = contratos;
      estado.carregado = true;
      desenhar();
    })
    .catch(() => { estado.carregado = true; desenhar(); });
  desenhar();
}

if (!DEMO) onAuthStateChanged(auth, (usuario) => {
  $("#tela-login").hidden = !!usuario;
  $("#app").hidden = !usuario;

  if (!usuario) {
    pararEscuta?.();
    pararEscuta = null;
    estado.contratos = [];
    estado.carregado = false;
    return;
  }

  $("#usuario-email").textContent = usuario.email;
  // onSnapshot: marcar em um dispositivo aparece no outro sem recarregar
  pararEscuta = onSnapshot(colContratos, (snap) => {
    estado.contratos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    estado.carregado = true;
    desenhar();
  }, (erro) => {
    aviso(`Firestore recusou a leitura: ${erro.code}`, "erro");
  });

  desenhar();
});
