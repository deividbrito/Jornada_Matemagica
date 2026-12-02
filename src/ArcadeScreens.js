// src/ArcadeScreens.js
// Telas da Gincana Acadêmica (Modo ENEM) em tela cheia: Boletim, Ranking
// Global e o resultado da partida.
//
// Montadas no <body>, em resolução nativa (regra UX-D: o .game-container é
// escalado 3.5x, e tabelas lá dentro ficariam minúsculas). Mesmo idioma
// visual do FaseResult: lousa verde com moldura de madeira.
//
// API (window.arcadeScreens):
//   mostrarBoletim({ onClose })
//   mostrarRanking({ onClose })
//   mostrarResultado({ victory, run, resultado, meta, onEscolha })
//     onEscolha recebe "replay" ou "menu".

const MEDALHAS = [
  { id: "semFalhas",  icon: "🏆", label: "Gabarito",  regra: "Passar sem perder nenhuma tentativa" },
  { id: "velocista",  icon: "⚡", label: "Velocista", regra: "Passar com média abaixo de 10 s por questão" },
  { id: "tempestade", icon: "📚", label: "Maratona",  regra: "Acertar 10 questões seguidas" },
];

// Insígnia de cada faixa de rank (o nome começa com a faixa: "Bolsista II").
const INSIGNIAS = [
  ["Calouro", "🎒"],
  ["Estudante", "📖"],
  ["Bolsista", "🎓"],
  ["Destaque", "⭐"],
  ["Campeão", "🏆"],
];

// Teclas que o jogo escuta: com uma tela aberta, nenhuma delas chega lá.
const TECLAS_DO_JOGO = new Set([
  "Enter", "NumpadEnter", "Space", "Escape",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
  "KeyW", "KeyA", "KeyS", "KeyD",
]);

let proximoId = 0;
const novoId = (prefixo) => `${prefixo}${++proximoId}`;

// Nomes de jogadores vêm do cadastro: SEMPRE escapar antes de pôr no HTML.
function esc(valor) {
  return String(valor ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

const num = (n) => Number(n || 0).toLocaleString("pt-BR");
const pct = (parte, total) => (total > 0 ? Math.round((parte / total) * 100) : 0);

function tempo(ms) {
  if (!ms || ms < 0) return "—";
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}min ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

function segundos(ms) {
  if (!ms || ms < 0) return "—";
  return `${(ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`;
}

function dataCurta(valor) {
  const d = valor ? new Date(valor) : null;
  if (!d || Number.isNaN(d.getTime())) return "—";
  const dia = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return `${dia} <small class="AScreen_hora">${hora}</small>`;
}

function insignia(nomeRank) {
  const achada = INSIGNIAS.find(([faixa]) => String(nomeRank || "").startsWith(faixa));
  return achada ? achada[1] : INSIGNIAS[0][1];
}

function linhaProximoRank(rank) {
  if (!rank) return "";
  if (rank.isMax) return `${num(rank.xp)} XP · <b>rank máximo!</b>`;
  return `${num(rank.xp)} XP · faltam <b>${num(rank.nextXp - rank.xp)} XP</b> para <b>${esc(rank.nextName)}</b>`;
}

const reduzMovimento = () =>
  !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

// Mostra o LoadingOverlay só se a espera passar de `atrasoMs` (evita piscar
// quando a resposta é rápida). Devolve a função que encerra o carregamento.
function carregando(label, atrasoMs = 250) {
  let mostrou = false;
  const timer = setTimeout(() => {
    if (window.loadingOverlay) {
      window.loadingOverlay.show(label);
      mostrou = true;
    }
  }, atrasoMs);
  return () => {
    clearTimeout(timer);
    if (mostrou) window.loadingOverlay.hide();
  };
}

// --- Blocos reutilizados -------------------------------------------------------

function blocoTiles(tiles) {
  return `<div class="AScreen_tiles">${tiles.map((t) => `
    <div class="AScreen_tile">
      <span class="AScreen_tileValue">${t.valor}</span>
      <span class="AScreen_tileLabel">${t.label}</span>
    </div>`).join("")}</div>`;
}

function blocoMedalha(medalha, contagem = null) {
  const vazia = contagem === 0;
  const qtd = contagem == null ? "" : ` <b>×${contagem}</b>`;
  return `
    <div class="AScreen_medal${vazia ? " is-zero" : ""}">
      <span class="AScreen_medalIcon" aria-hidden="true">${medalha.icon}</span>
      <span class="AScreen_medalName">${medalha.label}${qtd}</span>
      <span class="AScreen_medalRule">${medalha.regra}</span>
    </div>`;
}

function blocoBarra(progresso01, de01 = null) {
  const para = Math.round(Math.max(0, Math.min(1, progresso01 || 0)) * 100);
  const de = de01 == null ? 0 : Math.round(Math.max(0, Math.min(1, de01)) * 100);
  return `
    <div class="AScreen_bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"
      aria-valuenow="${para}" aria-label="Progresso até o próximo rank">
      <div class="AScreen_barFill" data-de="${de}" data-largura="${para}"></div>
    </div>`;
}

function nota(tipo, html) {
  return `<div class="AScreen_note AScreen_note--${tipo}">${html}</div>`;
}

// Abas acessíveis: botões role="tab" controlam painéis role="tabpanel".
// Só gera o HTML; abrirTela liga os cliques e as setas (ligarAbas).
function blocoAbas(rotulo, abas) {
  const ids = abas.map(() => ({ aba: novoId("AScreen_aba"), painel: novoId("AScreen_painel") }));
  const html = `
    <div class="AScreen_tabs" role="tablist" aria-label="${esc(rotulo)}">
      ${abas.map((a, i) => `
        <button type="button" role="tab" class="AScreen_tab" id="${ids[i].aba}"
          aria-controls="${ids[i].painel}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${a.titulo}</button>`).join("")}
      <span class="AScreen_tabHint" aria-hidden="true">← → trocam a aba</span>
    </div>
    ${abas.map((a, i) => `
      <div role="tabpanel" class="AScreen_tabpanel" id="${ids[i].painel}"
        aria-labelledby="${ids[i].aba}"${i === 0 ? "" : " hidden"}>${a.conteudo}</div>`).join("")}`;
  return html;
}

function ligarAbas(raiz) {
  const abas = [...raiz.querySelectorAll('[role="tab"]')];
  if (abas.length === 0) return null;
  const selecionar = (alvo, focar) => {
    abas.forEach((aba) => {
      const ativa = aba === alvo;
      aba.setAttribute("aria-selected", ativa ? "true" : "false");
      aba.tabIndex = ativa ? 0 : -1;
      const painel = raiz.querySelector(`#${aba.getAttribute("aria-controls")}`);
      if (painel) painel.hidden = !ativa;
    });
    if (focar) alvo.focus();
    if (window.audioManager) window.audioManager.playSfx("click");
  };
  abas.forEach((aba) => aba.addEventListener("click", () => selecionar(aba, false)));
  return (delta) => {
    const atual = abas.findIndex((a) => a.getAttribute("aria-selected") === "true");
    selecionar(abas[(atual + delta + abas.length) % abas.length], true);
  };
}

// Anima contadores ([data-contar]) e barras ([data-largura]).
function animar(raiz) {
  const instantaneo = reduzMovimento();
  raiz.querySelectorAll("[data-contar]").forEach((el) => {
    const alvo = Number(el.dataset.contar) || 0;
    if (instantaneo || alvo <= 0) { el.textContent = num(alvo); return; }
    const duracao = 900;
    const inicio = performance.now();
    const passo = (agora) => {
      const k = Math.min(1, (agora - inicio) / duracao);
      el.textContent = num(Math.round(alvo * (1 - Math.pow(1 - k, 3))));
      if (k < 1) requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  });
  raiz.querySelectorAll(".AScreen_barFill[data-largura]").forEach((fill) => {
    fill.style.width = `${fill.dataset.de || 0}%`;
    void fill.offsetWidth; // registra a largura inicial antes da transição
    requestAnimationFrame(() => { fill.style.width = `${fill.dataset.largura}%`; });
  });
}

// --- Base: tela cheia ----------------------------------------------------------

function abrirTela({ classe = "", kicker = "", titulo, corpo, botoes = [], fechavel = true, onFechar }) {
  const idTitulo = novoId("AScreen_titulo");
  const el = document.createElement("div");
  el.className = `AScreen ${classe}`.trim();
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-labelledby", idTitulo);
  el.innerHTML = `
    <div class="AScreen_panel">
      <header class="AScreen_head">
        ${kicker ? `<div class="AScreen_kicker">${kicker}</div>` : ""}
        <h2 class="AScreen_title" id="${idTitulo}">${titulo}</h2>
        ${fechavel ? `<button type="button" class="AScreen_x" data-valor="fechar" aria-label="Fechar (Esc)" title="Fechar (Esc)">✕</button>` : ""}
      </header>
      <div class="AScreen_body">${corpo}</div>
      ${botoes.length ? `<footer class="AScreen_foot">${botoes.map((b) => `
        <button type="button" class="AScreen_btn${b.primario ? " AScreen_btn--primary" : ""}"
          data-valor="${b.valor}">${b.label}</button>`).join("")}</footer>` : ""}
    </div>`;

  const trocarAba = ligarAbas(el);
  let fechada = false;

  const onKey = (e) => {
    if (e.code === "Escape") {
      e.preventDefault();
      if (fechavel) fechar("fechar");
    } else if ((e.code === "ArrowLeft" || e.code === "ArrowRight") && trocarAba) {
      e.preventDefault();
      trocarAba(e.code === "ArrowRight" ? 1 : -1);
    } else if (e.code === "Tab") {
      // Mantém o foco dentro da tela (modal).
      const focaveis = [...el.querySelectorAll("button:not([disabled])")]
        .filter((b) => b.offsetParent !== null && b.tabIndex >= 0);
      if (focaveis.length) {
        const primeiro = focaveis[0];
        const ultimo = focaveis[focaveis.length - 1];
        if (e.shiftKey && document.activeElement === primeiro) { e.preventDefault(); ultimo.focus(); }
        else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primeiro.focus(); }
        else if (!el.contains(document.activeElement)) { e.preventDefault(); primeiro.focus(); }
      }
    }
    // stopPropagation não impede o Enter de acionar o botão focado (ação padrão).
    if (TECLAS_DO_JOGO.has(e.code)) e.stopPropagation();
  };

  function fechar(valor) {
    if (fechada) return;
    fechada = true;
    document.removeEventListener("keydown", onKey, true);
    el.remove();
    if (onFechar) onFechar(valor);
  }

  el.addEventListener("click", (e) => {
    const alvo = e.target.closest("[data-valor]");
    if (!alvo || !el.contains(alvo)) return;
    if (window.audioManager) window.audioManager.playSfx("click");
    fechar(alvo.dataset.valor);
  });
  document.addEventListener("keydown", onKey, true);

  (document.fullscreenElement || document.body).appendChild(el);
  animar(el);
  setTimeout(() => {
    const foco = el.querySelector(".AScreen_btn--primary") || el.querySelector("button");
    if (foco && !fechada) foco.focus();
  }, 30);

  return { el, fechar };
}

// --- Boletim -------------------------------------------------------------------

function linhaProva(r) {
  const medalhas = (r.medals || [])
    .map((id) => MEDALHAS.find((m) => m.id === id))
    .filter(Boolean)
    .map((m) => `<span title="${m.label}">${m.icon}</span>`)
    .join("");
  const resultado = r.victory
    ? `<span class="AScreen_pill AScreen_pill--ok">Aprovado</span>`
    : `<span class="AScreen_pill AScreen_pill--fail">Não passou</span>`;
  const acertoPct = r.pct != null ? r.pct : pct(r.correct, r.total);
  return `
    <tr>
      <td>${dataCurta(r.date)}</td>
      <td>${resultado}${medalhas ? `<span class="AScreen_rowMedals">${medalhas}</span>` : ""}</td>
      <td class="AScreen_main">${num(r.score)}</td>
      <td>${num(r.correct)}/${num(r.total)}<small>${acertoPct}%</small></td>
      <td class="is-opt">${num(r.questionsPerMage)}</td>
      <td class="is-opt">🔥 ${num(r.maxStreak)}</td>
      <td class="is-opt">${tempo(r.elapsedMs)}</td>
    </tr>`;
}

function tabelaProvas(lista) {
  return `
    <div class="AScreen_tableWrap">
      <table class="AScreen_table">
        <thead><tr>
          <th scope="col">Data</th><th scope="col">Resultado</th><th scope="col">Pontos</th>
          <th scope="col">Acertos</th><th scope="col" class="is-opt">Questões</th>
          <th scope="col" class="is-opt">Sequência</th><th scope="col" class="is-opt">Tempo</th>
        </tr></thead>
        <tbody>${lista.map(linhaProva).join("")}</tbody>
      </table>
    </div>`;
}

async function mostrarBoletim({ onClose } = {}) {
  const arcade = window.arcadeMeta;
  const concluir = () => { if (onClose) onClose(); };
  const pronto = carregando("Carregando boletim…");
  let meta;
  let melhores = [];
  let recentes = [];
  try {
    [meta, melhores, recentes] = await Promise.all([
      arcade.getMeta(),
      arcade.getHistory(10, "score"),
      arcade.getHistory(10, "recent"),
    ]);
  } catch (err) {
    console.warn("Boletim indisponível:", err);
    meta = { _fallback: true };
  } finally {
    pronto();
  }

  if (!meta || meta._fallback) {
    abrirTela({
      classe: "AScreen--boletim",
      titulo: "📋 Boletim",
      corpo: `<div class="AScreen_empty"><b aria-hidden="true">📡</b>Não foi possível carregar seu boletim agora.<br>Verifique sua conexão e tente de novo.</div>`,
      botoes: [{ label: "Fechar", valor: "fechar", primario: true }],
      onFechar: concluir,
    });
    return;
  }

  const rank = meta.rank || arcade.getRankInfo(meta.xp || 0);
  const totalProvas = meta.totalRuns || 0;

  const rankHtml = `
    <section class="AScreen_rank">
      <div class="AScreen_insignia" aria-hidden="true">${insignia(rank.name)}</div>
      <div class="AScreen_rankInfo">
        <div class="AScreen_label">Seu rank</div>
        <div class="AScreen_rankName">${esc(rank.name)}</div>
        ${blocoBarra(rank.progress)}
        <div class="AScreen_rankNext">${linhaProximoRank(rank)}</div>
      </div>
    </section>`;

  const tilesHtml = blocoTiles([
    { valor: num(totalProvas), label: "Provas feitas" },
    {
      valor: `${num(meta.victories)}${totalProvas ? `<small>${pct(meta.victories, totalProvas)}%</small>` : ""}`,
      label: "Aprovações",
    },
    { valor: num(meta.bestScore), label: "Melhor pontuação" },
    { valor: `🔥 ${num(meta.maxStreak)}`, label: "Maior sequência" },
  ]);

  const medalhasHtml = `
    <div class="AScreen_medals">
      ${MEDALHAS.map((m) => blocoMedalha(m, (meta.medals && meta.medals[m.id]) || 0)).join("")}
    </div>`;

  let provasHtml;
  if (totalProvas === 0) {
    provasHtml = `<div class="AScreen_empty"><b aria-hidden="true">📝</b>Nenhuma prova ainda.<br>Fale com o Prof.-chefe no Auditório para fazer a primeira!</div>`;
  } else if (melhores.length === 0 && recentes.length === 0) {
    provasHtml = nota("warn", "⚠ Não foi possível carregar a lista de provas agora.");
  } else {
    provasHtml = blocoAbas("Provas", [
      { titulo: "Melhores", conteudo: tabelaProvas(melhores) },
      { titulo: "Mais recentes", conteudo: tabelaProvas(recentes) },
    ]);
  }

  const convidadoHtml = arcade.isLogado()
    ? ""
    : nota("info", "ℹ Modo <b>convidado</b>: este boletim fica salvo só neste navegador. Entre com uma conta para guardar seu progresso e aparecer no ranking.");

  abrirTela({
    classe: "AScreen--boletim",
    titulo: "📋 Boletim",
    corpo: `
      ${rankHtml}
      <section class="AScreen_section">${tilesHtml}</section>
      <section class="AScreen_section">
        <h3 class="AScreen_sectionTitle">Medalhas</h3>
        ${medalhasHtml}
      </section>
      <section class="AScreen_section">
        <h3 class="AScreen_sectionTitle">Suas provas</h3>
        ${provasHtml}
      </section>
      ${convidadoHtml}`,
    botoes: [{ label: "Fechar", valor: "fechar", primario: true }],
    onFechar: concluir,
  });
}

// --- Ranking Global ------------------------------------------------------------

const CRITERIOS_RANKING = [
  {
    id: "xp",
    titulo: "XP",
    colunas: [
      { titulo: "Rank", opcional: true, valor: (p) => `<span aria-hidden="true">${insignia(p.rank && p.rank.name)}</span> ${esc((p.rank && p.rank.name) || "—")}` },
      { titulo: "XP", principal: true, valor: (p) => num(p.xp) },
    ],
  },
  {
    id: "bestScore",
    titulo: "Melhor pontuação",
    colunas: [
      { titulo: "Provas", opcional: true, valor: (p) => num(p.totalRuns) },
      { titulo: "Pontos", principal: true, valor: (p) => num(p.bestScore) },
    ],
  },
  {
    id: "victories",
    titulo: "Aprovações",
    colunas: [
      { titulo: "Provas", opcional: true, valor: (p) => num(p.totalRuns) },
      { titulo: "Aprovações", principal: true, valor: (p) => `${num(p.victories)}<small>${pct(p.victories, p.totalRuns)}%</small>` },
    ],
  },
];

function tabelaRanking(criterio, lista, { meuId, minhaPosicao, eu }) {
  const linha = (p, pos) => {
    const souEu = meuId != null && p.id === meuId;
    const trofeu = { 1: "🥇", 2: "🥈", 3: "🥉" }[pos];
    const classes = [pos <= 3 ? `AScreen_row--${pos}` : "", souEu ? "AScreen_row--me" : ""].join(" ").trim();
    return `
      <tr${classes ? ` class="${classes}"` : ""}>
        <td class="AScreen_pos">${trofeu ? `<span role="img" aria-label="${pos}º lugar">${trofeu}</span>` : `${pos}º`}</td>
        <td class="is-left"><span class="AScreen_name">${esc(p.nome)}</span>${souEu ? `<span class="AScreen_you">você</span>` : ""}</td>
        ${criterio.colunas.map((c) => `<td class="${c.principal ? "AScreen_main" : ""}${c.opcional ? " is-opt" : ""}">${c.valor(p)}</td>`).join("")}
      </tr>`;
  };

  if (lista.length === 0) {
    return `<div class="AScreen_empty"><b aria-hidden="true">🏁</b>Ninguém pontuou ainda — seja o primeiro!</div>`;
  }

  // Fora do top: mostra "⋯" e a própria linha, pra o jogador se achar.
  const estouNaLista = lista.some((p) => p.id === meuId);
  const minhaLinha = !estouNaLista && eu && minhaPosicao > lista.length
    ? `<tr class="AScreen_gap" aria-hidden="true"><td colspan="${2 + criterio.colunas.length}">⋯</td></tr>${linha(eu, minhaPosicao)}`
    : "";

  const rodape = minhaPosicao
    ? nota("ok", `Sua posição neste ranking: <b>${minhaPosicao}º</b>`)
    : nota("info", "Faça sua primeira prova no Auditório para entrar no ranking.");

  return `
    <div class="AScreen_tableWrap">
      <table class="AScreen_table AScreen_table--ranking">
        <thead><tr>
          <th scope="col">#</th><th scope="col" class="is-left">Jogador</th>
          ${criterio.colunas.map((c) => `<th scope="col"${c.opcional ? ` class="is-opt"` : ""}>${c.titulo}</th>`).join("")}
        </tr></thead>
        <tbody>${lista.map((p, i) => linha(p, i + 1)).join("")}${minhaLinha}</tbody>
      </table>
    </div>
    ${rodape}`;
}

async function mostrarRanking({ onClose } = {}) {
  const arcade = window.arcadeMeta;
  const concluir = () => { if (onClose) onClose(); };
  const telaSimples = (icone, texto) => abrirTela({
    classe: "AScreen--ranking",
    titulo: "🏆 Ranking Global",
    corpo: `<div class="AScreen_empty"><b aria-hidden="true">${icone}</b>${texto}</div>`,
    botoes: [{ label: "Fechar", valor: "fechar", primario: true }],
    onFechar: concluir,
  });

  // O ranking vive no servidor e exige conta (o convidado nem é consultado).
  if (!arcade.isLogado()) {
    telaSimples("🔒", "O ranking reúne quem joga com conta.<br>Entre com sua conta para ver os melhores jogadores e disputar uma posição.");
    return;
  }

  const pronto = carregando("Carregando ranking…");
  let dados;
  let meta;
  try {
    [dados, meta] = await Promise.all([arcade.getGlobalRanking(10), arcade.getMeta()]);
  } catch (err) {
    console.warn("Ranking indisponível:", err);
    dados = { _fallback: true };
  } finally {
    pronto();
  }

  if (!dados || dados._fallback) {
    telaSimples("📡", "Não foi possível carregar o ranking agora.<br>Verifique sua conexão e tente de novo.");
    return;
  }

  const jogador = (window.progress && window.progress.sessaoData && window.progress.sessaoData.jogador) || {};
  const meuId = jogador.id != null ? jogador.id : null;
  const posicoes = dados.playerPositions || {};
  const eu = meta && !meta._fallback ? {
    id: meuId,
    nome: jogador.nome || "Você",
    xp: meta.xp,
    rank: meta.rank || arcade.getRankInfo(meta.xp || 0),
    totalRuns: meta.totalRuns,
    bestScore: meta.bestScore,
    victories: meta.victories,
  } : null;

  const abas = CRITERIOS_RANKING.map((c) => ({
    titulo: c.titulo,
    conteudo: tabelaRanking(c, dados[c.id] || [], { meuId, minhaPosicao: posicoes[c.id] || null, eu }),
  }));

  abrirTela({
    classe: "AScreen--ranking",
    titulo: "🏆 Ranking Global",
    corpo: `
      <p class="AScreen_intro">Os 10 melhores da Gincana Acadêmica em cada critério.</p>
      ${blocoAbas("Critério do ranking", abas)}`,
    botoes: [{ label: "Fechar", valor: "fechar", primario: true }],
    onFechar: concluir,
  });
}

// --- Resultado da partida ------------------------------------------------------

const MARCAS_QUESTAO = {
  ok:   { simbolo: "✓", texto: "acerto" },
  err:  { simbolo: "✗", texto: "erro" },
  skip: { simbolo: "?", texto: "não carregou (não contou)" },
  pend: { simbolo: "·", texto: "não respondida" },
};

function descreverAreas(area) {
  if (!area || (Array.isArray(area) && area.length === 0)) return "Todas as áreas";
  const rotulos = (window.QuizGame && window.QuizGame.AREA_LABELS) || {};
  const lista = Array.isArray(area) ? area : [area];
  return lista.map((a) => rotulos[a] || a).join(", ");
}

function mostrarResultado({ victory, run, resultado, meta, onEscolha }) {
  const total = run.totalCorrect + run.totalWrong;
  const persistiu = meta.reason === "server" || meta.reason === "local";

  // Faixa questão a questão (questões que nem chegaram a sair = "pend").
  const marcas = (run.results || []).slice(0, run.totalQuestions);
  while (marcas.length < run.totalQuestions) marcas.push("pend");
  const presentes = Object.keys(MARCAS_QUESTAO).filter((k) => marcas.includes(k));
  const faixaHtml = `
    <div class="AResult_strip" role="img" aria-label="Resultado de cada questão: ${marcas.map((m, i) => `${i + 1} ${MARCAS_QUESTAO[m].texto}`).join(", ")}">
      ${marcas.map((m, i) => `<span class="AResult_q AResult_q--${m}" title="Questão ${i + 1}: ${MARCAS_QUESTAO[m].texto}">${MARCAS_QUESTAO[m].simbolo}</span>`).join("")}
    </div>
    <div class="AResult_legend" aria-hidden="true">
      ${presentes.map((k) => `<span><i class="AResult_q AResult_q--${k}">${MARCAS_QUESTAO[k].simbolo}</i> ${MARCAS_QUESTAO[k].texto}</span>`).join("")}
    </div>`;

  // Recorde: comparado com a meta lida no início da gincana (run.metaAntes).
  const antes = run.metaAntes;
  let selo = "";
  if (persistiu && antes) {
    if (antes.totalRuns === 0) {
      selo = `<span class="AResult_badge AResult_badge--first">Primeira prova registrada!</span>`;
    } else if (run.score > antes.bestScore) {
      selo = `<span class="AResult_badge AResult_badge--record">★ Novo recorde! <small>antes: ${num(antes.bestScore)}</small></span>`;
    } else {
      selo = `<span class="AResult_badge AResult_badge--muted">Seu recorde: ${num(antes.bestScore)}</span>`;
    }
  }

  const vidas = "◆".repeat(Math.max(0, run.lives)) + "◇".repeat(Math.max(0, run.maxLives - run.lives));
  const tilesHtml = blocoTiles([
    { valor: `${num(run.totalCorrect)}/${num(total)}<small>${pct(run.totalCorrect, total)}%</small>`, label: "Acertos" },
    { valor: `<span class="AResult_lives" aria-label="${run.lives} de ${run.maxLives}">${vidas}</span>`, label: "Tentativas" },
    { valor: `🔥 ${num(run.maxStreak)}`, label: "Maior sequência" },
    { valor: tempo(resultado.elapsedMs), label: "Tempo total" },
    { valor: total ? segundos(resultado.avgTimeMs) : "—", label: "Média por questão" },
  ]);

  const ganhas = (meta.medalsEarned || [])
    .map((m) => MEDALHAS.find((x) => x.id === m.id) || { icon: m.icon, label: m.label, regra: "" });
  const medalhasHtml = ganhas.length
    ? `<section class="AScreen_section">
        <h3 class="AScreen_sectionTitle">Medalhas conquistadas</h3>
        <div class="AScreen_medals">${ganhas.map((m) => blocoMedalha(m)).join("")}</div>
      </section>`
    : "";

  const rankAntes = meta.rankBefore;
  const rankDepois = meta.rankAfter;
  const xpHtml = rankDepois ? `
    <section class="AResult_xp">
      <div class="AResult_xpTop">
        <span class="AResult_xpGain">+<span data-contar="${meta.xpGained || 0}">0</span> XP</span>
        <span class="AResult_rank"><span aria-hidden="true">${insignia(rankDepois.name)}</span> ${esc(rankDepois.name)}</span>
      </div>
      ${blocoBarra(rankDepois.progress, meta.rankedUp ? 0 : rankAntes && rankAntes.progress)}
      <div class="AScreen_rankNext">${linhaProximoRank(rankDepois)}</div>
      ${victory ? "" : `<div class="AResult_xpNote">Prova não concluída rende 30% do XP.</div>`}
      ${meta.rankedUp && rankAntes ? `<div class="AResult_rankUp">⬆ Novo rank! ${esc(rankAntes.name)} → <b>${esc(rankDepois.name)}</b></div>` : ""}
    </section>` : "";

  let avisoHtml = "";
  if (meta.reason === "local") {
    avisoHtml = nota("info", "ℹ Modo <b>convidado</b>: progresso salvo neste navegador. Entre com uma conta para guardar na nuvem e entrar no ranking.");
  } else if (meta.reason === "api-error") {
    avisoHtml = nota("warn", "⚠ <b>Falha ao contatar o servidor</b>: esta prova não foi salva. Verifique sua conexão.");
  } else if (meta.reason === "local-error") {
    avisoHtml = nota("warn", "⚠ Não foi possível salvar neste navegador (armazenamento cheio ou bloqueado).");
  }

  const subtitulo = victory
    ? `Você concluiu as ${run.totalQuestions} questões da gincana.`
    : `Suas tentativas acabaram na questão ${run.questionsAnswered} de ${run.totalQuestions}. Revise e tente de novo!`;

  if (window.audioManager) window.audioManager.playSfx(victory ? "correct" : "wrong");

  abrirTela({
    classe: `AScreen--result ${victory ? "AScreen--win" : "AScreen--fail"}`,
    kicker: `Gincana Acadêmica · ${run.totalQuestions} questões · ${esc(descreverAreas(run.area))}`,
    titulo: victory ? "🎓 Aprovado!" : "📚 Não foi dessa vez",
    fechavel: false,
    corpo: `
      <p class="AResult_sub">${subtitulo}</p>
      <div class="AResult_score">
        <span class="AScreen_label">Pontos</span>
        <span class="AResult_scoreValue" data-contar="${run.score}">0</span>
        ${selo}
      </div>
      <section class="AScreen_section">
        <h3 class="AScreen_sectionTitle">Sua prova</h3>
        ${faixaHtml}
      </section>
      <section class="AScreen_section">${tilesHtml}</section>
      ${medalhasHtml}
      ${xpHtml}
      ${avisoHtml}`,
    botoes: [
      { label: "Jogar novamente", valor: "replay", primario: true },
      { label: "Voltar ao menu", valor: "menu" },
    ],
    onFechar: (valor) => { if (onEscolha) onEscolha(valor); },
  });
}

window.arcadeScreens = { mostrarBoletim, mostrarRanking, mostrarResultado };
