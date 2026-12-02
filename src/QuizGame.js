class QuizGame {
  constructor({ onComplete, idAssunto = null, dificuldade = null, campanha = null, area = null, useFiftyFifty = false }) {
    this.useFiftyFifty = useFiftyFifty;
    // Área(s) do ENEM pedida(s) ao backend (só campanha "medio"): um código
    // ("matematica", "linguagens", "ciencias-natureza", "ciencias-humanas"),
    // uma lista deles ou null (todas).
    this.area = area;
    // Preenchidos pela resposta do backend, usados na etiqueta da questão.
    this.areaInfo = null;
    this.enemAno = null;
    this.text = "Carregando pergunta…";
    this.options = [];
    this.feedback = "";
    this.idAssunto = idAssunto;
    this.dificuldade = dificuldade;
    this.questionDifficulty = dificuldade || null;
    this.campanha = campanha || "fundamental";
    this.onComplete = onComplete;
    this.element = null;

    this.quizId = null;
    this.timeTaken = 0;
    this.files = []; // NOVO: imagens do enunciado
    this._preloadedImages = []; // Image() já baixadas (ver _preloadImages)

    this.canProceed = false;
    this.lastResult = null;
    this.actionListener = null;
    this.startTime = 0;
    // true quando a questão não pôde ser carregada e caímos no botão "OK".
    // Sinaliza pra done()/onComplete NÃO pontuar essa "resposta".
    this.loadFailed = false;
    // true quando a resposta foi dada mas o backend não conseguiu verificá-la
    // (rede caiu, erro do servidor). Também não pontua — ver done().
    this.submitFailed = false;
    this.correctAlternativeId = null;
    this.finished = false; // done() já rodou (evita onComplete duplicado)
    this.scratchpad = null; // lousa de rascunho (Scratchpad), criada sob demanda
  }

  static get AREA_LABELS() {
    return {
      "matematica": "Matemática",
      "linguagens": "Linguagens",
      "ciencias-natureza": "Ciências da Natureza",
      "ciencias-humanas": "Ciências Humanas",
    };
  }

  // Texto de questão do ENEM (vem em Markdown da API enem.dev). Escapa todo
  // HTML, reaproveita só negrito/itálico e um punhado de tags sem atributos
  // (<br>, <sub>, <sup>, <i>, <b>, <em>, <strong>) e remove links/imagens
  // em Markdown. As quebras de linha são mantidas via CSS (white-space: pre-line).
  static formatEnemText(text) {
    let t = String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    t = t
      .replace(/&lt;br\s*\/?&gt;/gi, "<br>")
      .replace(/&lt;(\/?)(sub|sup|i|b|em|strong)&gt;/gi, "<$1$2>")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, "$1<i>$2</i>")
      .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, "$1<i>$2</i>");
    return t;
  }

  // Quantas vezes tentamos buscar uma questão antes de desistir e mostrar o
  // fallback amigável. Cada tentativa pede uma NOVA questão aleatória ao
  // backend — então se uma questão específica veio quebrada (sem alternativas)
  // ou a requisição falhou de forma transitória, re-rolar costuma resolver.
  static get MAX_FETCH_ATTEMPTS() { return 3; }
  static get FETCH_RETRY_DELAY_MS() { return 400; }
  // Prazo para cada imagem da questão carregar no pré-carregamento.
  static get IMAGE_TIMEOUT_MS() { return 8000; }

  // O banco guarda as URLs originais do enem.dev; o jogo serve uma cópia
  // delas em public/enem (ver scripts/espelhar-imagens-enem.mjs), no mesmo
  // caminho. Devolve null se a URL não é de questão do enem.dev.
  static localImageUrl(url) {
    const m = /^https:\/\/enem\.dev\/(\d{4}\/questions\/[^?#]+)$/.exec(String(url));
    return m ? `/enem/${m[1]}` : null;
  }

  // Carrega uma imagem; resolve true se ela carregar dentro do prazo. O
  // objeto Image fica guardado em `keep` para o navegador reaproveitar a
  // imagem já baixada na hora de renderizar.
  static _loadImage(url, keep) {
    return new Promise((resolve) => {
      const img = new Image();
      let timer = null;
      const finish = (ok) => {
        clearTimeout(timer);
        img.onload = img.onerror = null;
        resolve(ok);
      };
      timer = setTimeout(() => finish(false), QuizGame.IMAGE_TIMEOUT_MS);
      img.onload = () => finish(img.naturalWidth > 0);
      img.onerror = () => finish(false);
      img.src = url;
      keep.push(img);
    });
  }

  // Resolve a URL que de fato carregou: primeiro a cópia local, depois a
  // original no enem.dev (questão que ainda não foi espelhada, ou cópia
  // indisponível). null se nenhuma carregar.
  static async _resolveImage(url, keep) {
    for (const candidata of [QuizGame.localImageUrl(url), url]) {
      if (candidata && await QuizGame._loadImage(candidata, keep)) return candidata;
    }
    return null;
  }

  // Se mesmo assim uma imagem falhar na renderização, troca o ícone de
  // imagem quebrada (com o texto alternativo enorme) por um aviso discreto.
  static _fallbackOnImageError(img) {
    img.addEventListener("error", () => {
      const aviso = document.createElement("div");
      aviso.classList.add("QuizTutorial_imageError");
      aviso.textContent = "Não foi possível carregar a imagem.";
      img.replaceWith(aviso);
    }, { once: true });
  }

  // Uma questão só é "carregável" se tiver enunciado e pelo menos 2 alternativas.
  // O backend pode devolver 200 com payload incompleto (ex.: quiz sem
  // alternativas cadastradas); isso conta como falha pra acionar o re-roll.
  _isValidQuestion(data) {
    return !!(
      data &&
      data.id != null &&
      typeof data.pergunta === "string" &&
      data.pergunta.trim().length > 0 &&
      Array.isArray(data.options) &&
      data.options.length >= 2
    );
  }

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async fetchQuestion() {
    const params = new URLSearchParams();
    if (this.idAssunto !== null && this.idAssunto !== undefined) {
      params.append("id_assunto", this.idAssunto);
    }
    // Envia a dificuldade sempre que o cliente tiver uma (manual ou adaptativa).
    // Exceção: campanha "medio" (ENEM) tem pool de nível único (tudo 2) —
    // filtrar por dificuldade adaptativa "1"/"3" esvaziaria o resultado.
    if (this.dificuldade && this.campanha !== "medio") {
      params.append("dificuldade", this.dificuldade);
    }
    params.append("campanha", this.campanha);
    if (this.area && this.campanha === "medio") {
      // Várias áreas vão separadas por vírgula: area=matematica,linguagens
      const areas = Array.isArray(this.area) ? this.area : [this.area];
      if (areas.length) params.append("area", areas.join(","));
    }
    if (this.useFiftyFifty) params.append("fiftyFifty", "true");

    const query = params.toString();
    const maxAttempts = QuizGame.MAX_FETCH_ATTEMPTS;

    // Overlay de carregamento com revelação adiada: o caso comum (resposta
    // rápida) NÃO pisca o spinner; mas se a 1ª busca demora, ou caímos em
    // retry, o jogador vê feedback em vez de uma tela parada por segundos.
    let overlayShown = false;
    const revealOverlay = (label) => {
      if (!window.loadingOverlay) return;
      if (overlayShown) { window.loadingOverlay.setLabel(label); return; }
      window.loadingOverlay.show(label);
      overlayShown = true;
    };
    const overlayTimer = setTimeout(() => revealOverlay("Carregando pergunta…"), 400);

    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          // `silent: true` evita que o apiClient empilhe um toast (+ som de erro)
          // a cada tentativa — só avisamos o usuário se TODAS as tentativas falham.
          const data = await window.api.fetch(`/api/quizzes/random?${query}`, { silent: true });

          if (!this._isValidQuestion(data)) {
            // Questão malformada (sem enunciado ou sem alternativas). Trata como
            // falha pra cair no re-roll por uma nova questão.
            throw Object.assign(new Error("Questão recebida está incompleta."), { malformed: true });
          }

          // Questão com imagem só é exibida se a imagem carregar: sem ela o
          // enunciado fica impossível de responder. Falhou → re-roll.
          const files = Array.isArray(data.files) ? data.files : [];
          const imagens = [...new Set([
            ...files,
            ...data.options.map((o) => o && o.file).filter(Boolean),
          ])];
          const resolvidas = new Map(); // URL do banco → URL que carregou
          if (imagens.length > 0) {
            const preloaded = [];
            const urls = await Promise.all(imagens.map((u) => QuizGame._resolveImage(u, preloaded)));
            if (urls.some((u) => !u)) {
              throw Object.assign(new Error("Imagem da questão não carregou."), { imageFailed: true });
            }
            imagens.forEach((u, i) => resolvidas.set(u, urls[i]));
            this._preloadedImages = preloaded;
          }

          this.quizId = data.id;
          this.text = data.pergunta;
          this.options = data.options.map((o) =>
            o && o.file ? { ...o, file: resolvidas.get(o.file) } : o
          );
          this.questionDifficulty = data.dificuldade ?? this.dificuldade ?? "1";
          this.files = files.map((u) => resolvidas.get(u));
          this.areaInfo = data.area || null;
          this.enemAno = data.enem_ano || null;
          this.loadFailed = false;
          return; // sucesso
        } catch (err) {
          console.error(`Erro ao buscar quiz aleatório (tentativa ${attempt}/${maxAttempts}):`, err);

          // 404 = não existe NENHUMA pergunta pra esses filtros, mesmo após o
          // relaxamento do backend. Re-rolar com os mesmos parâmetros devolveria
          // o mesmo 404 — então vai direto pro fallback.
          const isNotFound = err && err.status === 404;
          const hasMoreAttempts = attempt < maxAttempts;

          if (!isNotFound && hasMoreAttempts) {
            revealOverlay("Tentando outra pergunta…");
            await this._sleep(QuizGame.FETCH_RETRY_DELAY_MS);
            continue; // tenta uma NOVA questão como fallback
          }

          // Esgotou as tentativas (ou 404 definitivo) → fallback amigável,
          // com mensagem condizente com a causa real.
          this._applyLoadFailure(err);
          return;
        }
      }
    } finally {
      clearTimeout(overlayTimer);
      if (overlayShown && window.loadingOverlay) window.loadingOverlay.hide();
    }
  }

  // Estado de "não deu pra carregar a pergunta": mostra um aviso adequado à
  // causa (conexão x sem perguntas x dado quebrado) e deixa só o botão "OK".
  // Marca loadFailed pra que essa "resposta" NÃO seja pontuada — ver done() e
  // os onComplete em OverworldEvent (fase e arcade).
  _applyLoadFailure(err) {
    const isNotFound = err && err.status === 404;
    const isMalformed = err && err.malformed === true;
    const isImageFailed = err && err.imageFailed === true;

    let toastMsg;
    let boxMsg;
    if (isNotFound) {
      toastMsg = "Não há perguntas disponíveis para este desafio agora.";
      boxMsg = "Não encontramos uma pergunta para este desafio. Tente novamente mais tarde.";
    } else if (isImageFailed) {
      toastMsg = "Não foi possível carregar as imagens da pergunta. Verifique sua conexão.";
      boxMsg = "Não foi possível carregar a pergunta. Tente novamente mais tarde.";
    } else if (isMalformed) {
      toastMsg = "A pergunta veio com um problema. Tente novamente.";
      boxMsg = "Não foi possível carregar a pergunta. Tente novamente mais tarde.";
    } else {
      toastMsg = "Não foi possível carregar a pergunta. Verifique sua conexão.";
      boxMsg = "Não foi possível carregar a pergunta. Tente novamente mais tarde.";
    }

    if (window.toast) window.toast.error(toastMsg);
    this.text = boxMsg;
    this.options = [{ id: "fallback", texto: "OK" }];
    this.questionDifficulty = this.dificuldade || "1";
    this.files = [];
    this.areaInfo = null;
    this.enemAno = null;
    this.loadFailed = true;
  }

  async init(container) {
    await this.fetchQuestion();
    // Cronômetro só começa DEPOIS que a questão carregou (e renderizou), pra
    // que latência de rede / retries não entrem no tempo de resposta do jogador
    // (que vira bônus de pontos no arcade e tempo_resposta_ms no backend).
    this.startTime = Date.now();
    this.createElement();
    container.appendChild(this.element);
    this.bindOptionButtons();
    if (this.revealingText) this.revealingText.init();
    this.actionListener = new window.KeyPressListener("Enter", () => {
      if (this.canProceed) this.done();
    });
  }

  createElement() {
    this.element = document.createElement("div");
    this.element.classList.add("QuizTutorial");
    // Modifier pro Arcade ENEM: textos longos precisam de mais espaço vertical
    // (sem sobrepor o HUD) e fonte ligeiramente menor pra reduzir scroll.
    if (this.campanha === "medio") {
      this.element.classList.add("QuizTutorial--medio");
    }

    // --- Cabeçalho: etiqueta do ENEM (esq.) + botão de rascunho (dir.) ---
    const head = document.createElement("div");
    head.classList.add("QuizTutorial_head");

    // Etiqueta da questão (ENEM): "Matemática · ENEM 2019".
    // Usa <div>, não <span>: spans dentro do quiz são dos efeitos de texto.
    if (this.campanha === "medio" && !this.loadFailed && (this.areaInfo || this.enemAno)) {
      const parts = [];
      if (this.areaInfo) parts.push(QuizGame.AREA_LABELS[this.areaInfo] || this.areaInfo);
      if (this.enemAno) parts.push(`ENEM ${this.enemAno}`);
      const tag = document.createElement("div");
      tag.classList.add("QuizTutorial_tag");
      tag.textContent = parts.join(" · ");
      head.appendChild(tag);
    }

    // Lousa de rascunho: criada sob demanda e mantida até o fim da questão,
    // então fechar e reabrir preserva as contas. Some em done().
    if (!this.loadFailed) {
      const scratchBtn = document.createElement("button");
      scratchBtn.type = "button";
      scratchBtn.classList.add("QuizTutorial_scratchBtn");
      scratchBtn.textContent = "✏ Rascunho";
      scratchBtn.title = "Abrir lousa de rascunho";
      scratchBtn.addEventListener("click", () => {
        // Tira o foco: senão um Enter depois de fechar a lousa reabriria ela.
        scratchBtn.blur();
        if (!this.scratchpad) this.scratchpad = new window.Scratchpad();
        this.scratchpad.open();
      });
      head.appendChild(scratchBtn);
    }

    if (head.childElementCount > 0) this.element.appendChild(head);

    // --- Texto da pergunta ---
    const p = document.createElement("p");
    p.classList.add("QuizTutorial_p");
    // Só o texto do ENEM passa por HTML (já escapado em formatEnemText); o
    // resto vai como texto puro.
    if (this.campanha === "medio" && !this.loadFailed) {
      p.innerHTML = QuizGame.formatEnemText(this.text);
    } else {
      p.textContent = this.text;
    }
    this.element.appendChild(p);

    // --- NOVO: imagens do enunciado (acima das alternativas) ---
    if (this.files.length > 0) {
      const imgContainer = document.createElement("div");
      imgContainer.classList.add("QuizTutorial_images");
      this.files.forEach(url => {
        const img = document.createElement("img");
        img.src = url;
        img.classList.add("QuizTutorial_image");
        img.alt = "Imagem da questão";
        QuizGame._fallbackOnImageError(img);
        imgContainer.appendChild(img);
      });
      this.element.appendChild(imgContainer);
    }

    // --- Grid de alternativas ---
    const optionsContainer = document.createElement("div");
    optionsContainer.classList.add("QuizTutorial_options");

    this.options.forEach((option) => {
      const btn = document.createElement("button");
      btn.classList.add("QuizTutorial_button2");
      btn.dataset.id = option.id;
      btn.type = "button";

      if (option.file) {
        // NOVO: alternativa com imagem — mostra a imagem dentro do botão
        const img = document.createElement("img");
        img.src = option.file;
        img.classList.add("QuizTutorial_button_image");
        img.alt = option.texto || "Alternativa";
        QuizGame._fallbackOnImageError(img);
        btn.appendChild(img);
        // Se tiver texto além da imagem, mostra embaixo
        if (option.texto && option.texto.trim()) {
          const span = document.createElement("span");
          span.textContent = option.texto;
          btn.appendChild(span);
        }
      } else {
        btn.textContent = option.texto;
      }

      optionsContainer.appendChild(btn);
    });

    this.element.appendChild(optionsContainer);

    // Buff 50/50 — o servidor marca 2 alternativas erradas como `hidden`.
    // Cliente só aplica o visual nas que vieram marcadas.
    if (this.useFiftyFifty) {
      const btns = optionsContainer.querySelectorAll(".QuizTutorial_button2");
      this.options.forEach((opt, i) => {
        if (opt.hidden && btns[i]) {
          btns[i].disabled = true;
          btns[i].style.opacity = "0.25";
          btns[i].style.textDecoration = "line-through";
        }
      });
    }

    // ENEM (médio): texto aparece completo de uma vez, sem animação.
    // Fundamental: mantém o efeito de "escrita" letra-por-letra.
    if (this.campanha === "medio") {
      this.revealingText = null;
      // p.innerHTML já tem this.text (seteado acima), nada a fazer.
    } else {
      this.revealingText = new window.RevealingText({
        element: p,
        text: this.text
      });
      p.innerHTML = "";
    }

    // Não auto-focar a 1ª alternativa: o destaque visual fazia parecer
    // pré-marcada/sugerida. Tab continua entrando nas alternativas
    // normalmente quando o jogador quiser navegar via teclado.
  }

  bindOptionButtons() {
    this.element.querySelectorAll(".QuizTutorial_button2").forEach(button => {
      button.addEventListener("click", () => {
        this.element.querySelectorAll(".QuizTutorial_button2").forEach(b => b.disabled = true);
        this.handleAnswer(button.getAttribute("data-id"));
      });
    });
  }

  async handleAnswer(selectedAlternativaId) {
    this.timeTaken = Date.now() - this.startTime;

    if (window.audioManager) window.audioManager.playSfx("click");

    let isCorrect = false;
    let feedback = "Ocorreu um erro ao verificar sua resposta.";
    let xpInfo = null; // backend retorna { xpGained, rankBefore, rankAfter, rankedUp } se acertou autenticado
    // true só se o backend confirmou o erro — evita pedir explicação de IA
    // quando /responder falhou (aí não sabemos se a resposta estava errada).
    let wrongConfirmed = false;

    if (selectedAlternativaId === "fallback") {
      isCorrect = true;
      feedback = "";
    } else {
      try {
        const payload = {
          id_quiz: this.quizId,
          id_alternativa_escolhida: parseInt(selectedAlternativaId),
          tempo_resposta_ms: this.timeTaken,
        };
        const result = await window.api.fetch("/api/historico/responder", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        isCorrect = result.foi_correta;
        feedback = result.feedback;
        xpInfo = result.xp || null;
        wrongConfirmed = !isCorrect;
        // Backend devolve `id_alternativa_correta` apenas em erro (em acerto a
        // própria escolha é a certa). Usado pra destacar visualmente.
        if (!isCorrect && result.id_alternativa_correta) {
          this.correctAlternativeId = String(result.id_alternativa_correta);
        }
      } catch (err) {
        // Não dá pra saber se a resposta estava certa: não conta como erro
        // (no arcade custaria uma tentativa por causa da rede).
        console.error("Erro ao submeter resposta:", err);
        this.submitFailed = true;
      }
    }

    if (this.submitFailed) {
      this._showSubmitFailure(selectedAlternativaId);
      return;
    }

    if (window.audioManager) {
      window.audioManager.playSfx(isCorrect ? "correct" : "wrong");
    }

    // Feedback visual: pulse verde quando acerta, shake vermelho quando erra.
    // A animação CSS roda em paralelo ao texto pedagógico.
    this.element.classList.remove("QuizTutorial--correct", "QuizTutorial--wrong");
    void this.element.offsetWidth; // força reflow pra reiniciar a animação
    this.element.classList.add(isCorrect ? "QuizTutorial--correct" : "QuizTutorial--wrong");

    // Floating "+X XP" sobre a caixa + evento pra XpBar + Toast de rank-up.
    if (xpInfo) {
      this._showFloatingXp(xpInfo.xpGained);
      document.dispatchEvent(new CustomEvent("jm:xp-updated", { detail: xpInfo.rankAfter }));
      if (xpInfo.rankedUp) {
        this._showRankUpToast(xpInfo.rankAfter);
      }
    }

    this.lastResult = isCorrect;
    this.feedback = feedback;

    // Delay de leitura: em acerto libera "Continuar" em 1s; em erro 4s (mais
    // tempo pra ler a explicação E olhar a alternativa correta destacada).
    this.canProceed = false;
    const readDelayMs = isCorrect ? 1000 : 4000;
    this._renderContinueIndicator(readDelayMs);

    // Marca visualmente as alternativas em vez de removê-las.
    //   - acerto: a escolhida vira verde (Tutorial_button2--correct)
    //   - erro:   a escolhida vira vermelha + correta destacada em verde
    //   - todas as outras ficam esmaecidas pra não distrair
    const optionButtons = this.element.querySelectorAll(".QuizTutorial_button2");
    optionButtons.forEach(btn => {
      btn.disabled = true;
      btn.classList.remove("QuizTutorial_button2--correct", "QuizTutorial_button2--wrong");
      const btnId = btn.dataset.id;
      const isChosen = btnId === String(selectedAlternativaId);
      const isCorrectAlt = isCorrect
        ? isChosen
        : (this.correctAlternativeId && btnId === this.correctAlternativeId);

      if (isCorrectAlt) {
        btn.classList.add("QuizTutorial_button2--correct");
      } else if (isChosen) {
        btn.classList.add("QuizTutorial_button2--wrong");
      } else {
        btn.classList.add("QuizTutorial_button2--dimmed");
      }
    });

    // Remove só as imagens do enunciado (que ocupam muito espaço pra a leitura
    // do feedback). Os botões ficam pra revelar a alternativa correta.
    const imgContainer = this.element.querySelector(".QuizTutorial_images");
    if (imgContainer) imgContainer.remove();

    const pEl = this.element.querySelector(".QuizTutorial_p");
    pEl.innerHTML = "";

    const successMessages = ["Muito bem! Você acertou! ", "Mandou super bem! ", "Ótimo trabalho! ", "Que incrível! Você conseguiu! "];
    const errorMessages = ["Quase lá! Vamos entender juntos: ", "Não foi dessa vez! Veja só: ", "Boa tentativa! Agora veja: ", "Errar faz parte! Vamos aprender: "];

    const messageArray = isCorrect ? successMessages : errorMessages;
    const randomMessage = messageArray[Math.floor(Math.random() * messageArray.length)];
    const symbol = isCorrect ? "✅" : "❌";
    const feedbackText = `${symbol} ${randomMessage}${this.feedback}`;

    if (this.campanha === "medio") {
      pEl.textContent = feedbackText;
      this.revealingText = null;
    } else {
      this.revealingText = new window.RevealingText({
        element: pEl,
        text: feedbackText
      });
      this.revealingText.init();
    }

    if (wrongConfirmed) this._loadAiExplanation(selectedAlternativaId);
  }

  // /responder falhou: mostra um aviso neutro (sem som/animação de erro) e
  // libera o "continuar". done() marca a questão como unscored.
  _showSubmitFailure(selectedAlternativaId) {
    this.lastResult = null;

    this.element.querySelectorAll(".QuizTutorial_button2").forEach(btn => {
      btn.disabled = true;
      if (btn.dataset.id !== String(selectedAlternativaId)) {
        btn.classList.add("QuizTutorial_button2--dimmed");
      }
    });

    const imgContainer = this.element.querySelector(".QuizTutorial_images");
    if (imgContainer) imgContainer.remove();

    // Encerra a digitação do enunciado (se ainda rodando) antes de trocar o texto.
    if (this.revealingText && !this.revealingText.isDone) this.revealingText.warpToDone();
    this.revealingText = null;

    const pEl = this.element.querySelector(".QuizTutorial_p");
    pEl.textContent =
      "⚠ Não foi possível verificar sua resposta (problema de conexão). " +
      "Esta questão não vai contar — nem como acerto, nem como erro.";

    this.canProceed = false;
    this._renderContinueIndicator(1000);
  }

  // --- Explicação do erro gerada por IA ------------------------------------
  // Pedida DEPOIS de mostrar o erro: o LLM pode levar alguns segundos e o
  // feedback imediato (acima) não deve esperar. Mostra "preparando…" logo
  // abaixo do feedback e troca pelo texto quando chega. Se a IA estiver
  // indisponível (503, timeout, rede), o bloco some sem alarde — o feedback
  // padrão já está na tela.
  async _loadAiExplanation(idAlternativa) {
    const pEl = this.element && this.element.querySelector(".QuizTutorial_p");
    if (!pEl) return;

    // <div>s, não <span>: spans dentro do quiz são dos efeitos de texto.
    const box = document.createElement("div");
    box.className = "QuizTutorial_ai QuizTutorial_ai--loading";
    box.setAttribute("aria-live", "polite");
    box.innerHTML = `
      <div class="QuizTutorial_aiTitle">🤖 Tutor</div>
      <div class="QuizTutorial_aiText">Preparando uma explicação sobre o seu erro…</div>
    `;
    pEl.after(box);

    try {
      const data = await window.api.fetch("/api/historico/explicacao", {
        method: "POST",
        body: JSON.stringify({
          id_quiz: this.quizId,
          id_alternativa_escolhida: parseInt(idAlternativa),
        }),
        silent: true,       // sem toast de rede: a explicação é um extra
        // O backend pode tentar o LLM mais de uma vez (até 30s cada); enquanto
        // isso o jogador lê o feedback e a alternativa correta destacada.
        timeoutMs: 60000,
      });
      if (!box.isConnected) return; // jogador já seguiu em frente
      if (!data || !data.explicacao) throw new Error("Explicação vazia.");
      box.querySelector(".QuizTutorial_aiText").textContent = data.explicacao;
      box.classList.remove("QuizTutorial_ai--loading");
    } catch (err) {
      console.warn("Explicação por IA indisponível:", err && err.message);
      box.remove();
    }
  }

  // --- Indicador de "continuar" -------------------------------------------
  // Cria um pequeno bloco no rodapé do quiz com:
  //   - barra de progresso (preenche em `delayMs`)
  //   - texto "Aguarde…" → "Pressione Enter ▶" (ou "Toque para continuar ▶"
  //     em tela de toque) quando libera
  // O bloco também é clicável/tocável, além do Enter e do botão A.
  static get IS_TOUCH() {
    return "ontouchstart" in window || navigator.maxTouchPoints > 0;
  }

  _renderContinueIndicator(delayMs) {
    if (!this.element) return;

    // Limpa indicador anterior se existir (defensivo)
    const old = this.element.querySelector(".QuizTutorial_continue");
    if (old) old.remove();

    const wrap = document.createElement("div");
    wrap.className = "QuizTutorial_continue";
    wrap.innerHTML = `
      <span class="QuizTutorial_continueLabel">Aguarde…</span>
      <div class="QuizTutorial_continueBar" aria-hidden="true">
        <div class="QuizTutorial_continueBarFill"></div>
      </div>
    `;
    this.element.appendChild(wrap);
    wrap.addEventListener("click", () => {
      if (this.canProceed) this.done();
    });

    const fill = wrap.querySelector(".QuizTutorial_continueBarFill");
    // Anima a largura por CSS transition. Setamos transition + width num
    // próximo frame pra garantir que o browser registra a mudança.
    fill.style.transitionDuration = `${delayMs}ms`;
    requestAnimationFrame(() => { fill.style.width = "100%"; });

    setTimeout(() => {
      this.canProceed = true;
      wrap.classList.add("QuizTutorial_continueReady");
      wrap.querySelector(".QuizTutorial_continueLabel").textContent =
        QuizGame.IS_TOUCH ? "Toque para continuar ▶" : "Pressione Enter ▶";
    }, delayMs);
  }

  // --- HUD de XP -----------------------------------------------------------
  _showFloatingXp(amount) {
    if (!amount || amount <= 0 || !this.element) return;
    const float = document.createElement("div");
    float.className = "FloatingXp";
    float.textContent = `+${amount} XP`;
    // Posiciona acima da caixa do quiz.
    const rect = this.element.getBoundingClientRect();
    float.style.left = `${rect.left + rect.width / 2 - 30}px`;
    float.style.top = `${rect.top - 8}px`;
    document.body.appendChild(float);
    setTimeout(() => float.remove(), 1500);
  }

  _showRankUpToast(rank) {
    if (!rank || !rank.name) return;
    // Som de conquista: rank-up é o momento mais celebratório da progressão.
    if (window.audioManager) window.audioManager.playSfx("correct");
    const toast = document.createElement("div");
    toast.className = "RankUpToast";
    toast.innerHTML = `
      <div class="RankUpToast_label">NOVO RANK</div>
      <div class="RankUpToast_rank">${rank.name}</div>
    `;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 2300);
  }

  done() {
    if (this.finished) return; // Enter + clique no mesmo instante
    if (this.revealingText && !this.revealingText.isDone) {
      this.revealingText.warpToDone();
      return;
    }
    this.finished = true;
    if (this.element) this.element.remove();
    if (this.actionListener) this.actionListener.unbind();
    if (this.scratchpad) {
      this.scratchpad.destroy();
      this.scratchpad = null;
    }

    if (this.onComplete) {
      this.onComplete({
        isCorrect: !!this.lastResult,
        idAssunto: this.idAssunto,
        dificuldade: this.questionDifficulty || this.dificuldade || "1",
        timeTaken: this.timeTaken,
        // Questão não carregou (jogador só clicou "OK") ou a resposta não pôde
        // ser verificada: não deve pontuar, ajustar dificuldade, mexer no
        // streak/vidas nem contar acerto.
        unscored: this.loadFailed || this.submitFailed,
      });
    }
  }
}
// Expor para o escopo global (compat com modo legacy de scripts soltos)
window.QuizGame = QuizGame;
