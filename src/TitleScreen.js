class TitleScreen {
  constructor({ progress }) {
    this.progress = progress;
    this.element = null;
  }

  async showLogin(container) {
    if (!this.progress.hasRemoteSession()) {
      await new Promise((resolveLogin) => {
        new window.LoginForm({
          onComplete: (dadosSessao) => {
            this.progress.setSessao(dadosSessao);
            resolveLogin();
          }
        }).init(container);
      });
    }
  }

  /**
   * NOVO: Exibe o menu de escolha de campanha e retorna a campanha selecionada.
   * @param {HTMLElement} container
   * @returns {Promise<"fundamental"|"medio">}
   */
  async chooseCampanha(container) {
    return new Promise((resolve) => {
      const screen = document.createElement("div");
      screen.classList.add("TitleScreen");
      screen.innerHTML = `
        <img class="TitleScreen_logo" src="imagens/mapas/menu/artemenu.png" alt="Jornada Matemágica" />
      `;
      // UX-D: monta em document.body (resolução nativa). Se montasse no
      // .game-container (escalado 3.5x), `position: fixed` herdaria o
      // contexto transformado e a tela ficaria gigante.
      document.body.appendChild(screen);

      const menu = new window.KeyboardMenu();
      menu.init(screen);

      let escListener = null;
      const cleanup = () => {
        menu.end();
        screen.remove();
        if (escListener) escListener.unbind();
      };

      escListener = new window.KeyPressListener("Escape", () => {
        cleanup();
        resolve(null);
      });

      // Módulo travado nesta aplicação: continua visível (com 🔒), mas não
      // entra — mostra o aviso e mantém o jogador nesta tela.
      const opcaoCampanha = (campanha, label, description) => {
        if (window.utils.isCampanhaDisponivel(campanha)) {
          return { label, description, handler: () => { cleanup(); resolve(campanha); } };
        }
        return {
          label,
          description: window.utils.MSG_MODULO_INDISPONIVEL,
          locked: true,
          handler: () => window.utils.avisarModuloIndisponivel(),
        };
      };

      menu.setOptions([
        opcaoCampanha("fundamental", "Ensino Fundamental", "Questões do 6º ao 9º ano"),
        opcaoCampanha("medio", "Modo ENEM", "Desafios no estilo ENEM — modo arcade!"),
        {
          label: "Voltar",
          description: "Voltar ao menu principal (ou pressione Esc)",
          handler: () => { cleanup(); resolve(null); }
        }
      ]);
    });
  }

  async getOptions(resolve, container) {
    const safeFile = this.progress.getSaveFile();
    const remoteSave = await this.progress.getRemoteSaveFile();
    // "Continuar" carrega o save remoto se houver; senão, o local (ver load()).
    const saveAtual = remoteSave || safeFile;
    const saveDisponivel = !!saveAtual &&
      window.utils.isCampanhaDisponivel(saveAtual.campanha || "fundamental");
    const fasesDisponiveis = window.utils.isCampanhaDisponivel("fundamental");
    const opcaoTravada = (label) => ({
      label,
      description: window.utils.MSG_MODULO_INDISPONIVEL,
      locked: true,
      handler: () => window.utils.avisarModuloIndisponivel(),
    });

    return [
      {
        label: "Novo jogo",
        description: "Comece uma nova aventura!",
        handler: async () => {
          this.hide();
          const campanha = await this.chooseCampanha(container);
          if (campanha === null) {
            this.show();
            return;
          }
          // Zera o flag de onboarding ANTES de chamar showOnboarding — assim
          // "Novo Jogo" sempre re-exibe o tutorial, mesmo que sessões
          // anteriores já o tenham marcado como concluído.
          if (window.playerState && window.playerState.storyFlags) {
            delete window.playerState.storyFlags.onboarding_done;
          }
          await this.showOnboarding(container, campanha);
          this.close();
          this.progress.campanha = campanha;
          resolve({ action: "new" });
        }
      },
      // Save de um módulo travado (ex.: história do Ensino Fundamental):
      // a opção aparece com 🔒 e só mostra o aviso.
      saveAtual && !saveDisponivel && opcaoTravada("Continuar jogo"),
      saveAtual && saveDisponivel && {
        label: "Continuar jogo",
        description: "Continue sua aventura!",
        handler: async () => {
          // load() usa o save remoto e cai para o local (convidado) — antes
          // o save local nunca era aplicado aqui.
          await this.progress.load();
          if (!window.utils.isCampanhaDisponivel(this.progress.campanha)) {
            window.utils.avisarModuloIndisponivel();
            return;
          }
          this.close();
          resolve({ action: "continue" });
        }
      },
      this.hasArcadeHistory() && {
        label: "Boletim",
        description: "Veja seu rank, XP e melhores provas da Gincana Acadêmica",
        handler: () => {
          this.keyboardMenu.pause();
          this.showArcadeRanking(container, () => this.keyboardMenu.resume());
        }
      },
      // Seleção de fases — atalho que coexiste com o modo história.
      // Modo história: Alex anda pelas salas, encontra cada mago e dispara
      // a fase pelo diálogo (com cutscenes de provocação/redenção).
      // Selecionar Fase: teleporta direto pra arena. Útil pra replay/treino
      // sem precisar re-assistir as cutscenes.
      // As fases (arenas dos magos) são todas do Ensino Fundamental: com o
      // módulo travado, a opção aparece com 🔒 e só mostra o aviso.
      this.progress.hasRemoteSession() && !fasesDisponiveis && opcaoTravada("Selecionar Fase"),
      this.progress.hasRemoteSession() && fasesDisponiveis && {
        label: "Selecionar Fase",
        description: "Acesso direto às arenas — replay/treino",
        handler: () => {
          this.keyboardMenu.pause();
          this.hide();
          new window.FaseSelector({
            onSelect: async (fase) => {
              // FaseSelector vive em document.body (fora do canvas) — então o
              // popup de dificuldade também vai pro body pra ficar sobre tudo.
              const dificuldadeManual = await window.PopupWindow.askDifficulty({
                title: `Replay: ${fase.nome}`,
                text: "Como você quer enfrentar este desafio?<br><span style='opacity:0.75;font-size:0.85em;'>(Automática se ajusta ao seu desempenho.)</span>",
                container: document.body,
              });
              this.close();
              this.progress.campanha = fase.campanha;
              this.progress.startFase(fase, { viaSelector: true, dificuldadeManual });
              // Overworld.init decide o que fazer com isso — teleporta direto
              // pra fase.mapId (arena), sem passar pelo Corredor.
              resolve({ action: "fase", fase });
            },
            onCancel: () => {
              this.show();
              this.keyboardMenu.resume();
            },
          }).init();
        }
      },
      {
        label: "Ranking Global",
        description: "Veja os melhores jogadores da Gincana Acadêmica",
        handler: () => {
          this.keyboardMenu.pause();
          this.showGlobalRanking(container, () => this.keyboardMenu.resume());
        }
      },
      // "Sair" só aparece quando há sessão autenticada. Para convidado, o menu
      // já não persiste nada e não precisa de logout.
      this.progress.hasRemoteSession() && {
        label: "Sair",
        description: "Encerra a sessão e volta para a tela de login",
        handler: () => {
          this.progress.logout();
          // Recarregar a página é a forma mais simples de voltar à tela de login
          // sem reconstruir todo o estado do jogo manualmente.
          window.location.reload();
        }
      }
    ].filter(Boolean);
  }

  async showArcadeRanking(container, onClose) {
    const [meta, top] = await Promise.all([
      window.arcadeMeta.getMeta(),
      window.arcadeMeta.getLeaderboard(10),
    ]);
    const rank = meta.rank || window.arcadeMeta.getRankInfo(meta.xp || 0);

    const rows = top.map((s, i) => {
      const result = s.victory ? "✓" : "✗";
      const ms = s.elapsedMs || 0;
      const mm = Math.floor(ms / 60000);
      const ss = Math.floor((ms % 60000) / 1000);
      const timeStr = ms > 0 ? `${mm}m${ss.toString().padStart(2, "0")}s` : "--";
      return `<tr>
        <td>${i + 1}</td>
        <td>${result}</td>
        <td>${s.score}</td>
        <td>${s.correct}/${s.total}</td>
        <td>${s.questionsPerMage || "-"}</td>
        <td>${s.maxStreak}</td>
        <td>${timeStr}</td>
      </tr>`;
    }).join("");

    const xpPct = Math.round(rank.progress * 100);
    const nextLine = rank.isMax
      ? `<i>Rank máximo!</i>`
      : `Próximo: <b>${rank.nextName}</b> (${rank.xp - rank.currentXp}/${rank.nextXp - rank.currentXp} XP)`;

    const html = `
      <div style="text-align:center; margin-bottom:14px;">
        <div style="font-size:24px; color:#ffeb3b; margin-bottom:8px;"><b>${rank.name}</b></div>
        <div class="ArcadeRunEnd_xpBar" style="margin:6px auto; height:10px;"><div class="ArcadeRunEnd_xpFill" style="width:${xpPct}%"></div></div>
        <div style="font-size:14px; color:#cce0ff;">${nextLine}</div>
      </div>
      <div style="font-size:16px; margin:8px 0; text-align:center;">
        Provas: <b>${meta.totalRuns}</b> · Aprovações: <b>${meta.victories}</b> · Melhor: <b>${meta.bestScore}</b> · Streak máx: <b>${meta.maxStreak}</b>
      </div>
      <div style="font-size:16px; margin:8px 0; text-align:center;">
        🏆 ${meta.medals.semFalhas} · ⚡ ${meta.medals.velocista} · 📚 ${meta.medals.tempestade}
      </div>
      <table style="width:100%; border-collapse:collapse; font-size:15px; text-align:center; margin-top:12px;">
        <tr style="border-bottom:2px solid var(--menu-border-color); color:#ffeb3b;">
          <th style="padding:4px;">#</th><th>R</th><th>Pts</th><th>Acer</th><th>Etapas</th><th>Streak</th><th>Tempo</th>
        </tr>
        ${rows || `<tr><td colspan="7" style="padding:12px;">Sem provas ainda.</td></tr>`}
      </table>
    `;

    const popup = new window.PopupWindow({
      title: "Boletim",
      text: html,
      size: "large",
      onComplete: () => { if (onClose) onClose(); },
    });
    // Mounta no body (regra UX-D): TitleScreen e seus popups vivem em escala nativa.
    popup.init(document.body);
  }

  hasArcadeHistory() {
    if (window.progress && window.progress.hasRemoteSession()) return true;
    return !!(window.arcadeMeta && window.arcadeMeta.hasLocalHistory());
  }

  async showGlobalRanking(container, onClose) {
    const data = await window.arcadeMeta.getGlobalRanking(10);
    const loggedIn = !!(window.progress && window.progress.hasRemoteSession());

    const renderTable = (list, cols, sortKey) => {
      if (!list || list.length === 0) {
        return `<div style="font-size:15px;text-align:center;padding:12px;opacity:0.7;">Sem jogadores ainda.</div>`;
      }
      const headerRow = `<tr style="border-bottom:2px solid var(--menu-border-color);color:#ffeb3b;">
        <th style="padding:4px;">#</th><th style="text-align:left;padding:4px 6px;">Jogador</th>${cols.map(c => `<th style="padding:4px;">${c.label}</th>`).join("")}
      </tr>`;
      const rows = list.map((p, i) => `<tr>
        <td style="padding:3px;">${i + 1}</td>
        <td style="text-align:left;padding:3px 6px;">${p.nome}</td>
        ${cols.map(c => `<td style="padding:3px;">${c.fmt(p)}</td>`).join("")}
      </tr>`).join("");
      const posLine = (loggedIn && data.playerPositions && data.playerPositions[sortKey])
        ? `<div style="font-size:14px;text-align:center;margin-top:8px;color:#88ff99;">Sua posição: <b>#${data.playerPositions[sortKey]}</b></div>`
        : (loggedIn
            ? `<div style="font-size:14px;text-align:center;margin-top:8px;color:#cce0ff;"><i>Jogue uma prova para entrar no ranking.</i></div>`
            : `<div style="font-size:14px;text-align:center;margin-top:8px;color:#ffaa33;"><i>Faça login para participar do ranking.</i></div>`);
      return `<table style="width:100%;border-collapse:collapse;font-size:15px;text-align:center;">
        ${headerRow}${rows}
      </table>${posLine}`;
    };

    const section = (title, list, cols, sortKey) => `
      <div style="font-size:18px;color:#ffeb3b;margin-top:16px;margin-bottom:6px;text-align:center;">
        <b>${title}</b>
      </div>
      ${renderTable(list, cols, sortKey)}
    `;

    const colsXp = [
      { label: "XP",   fmt: p => p.xp },
      { label: "Rank", fmt: p => p.rank?.name || "-" },
    ];
    const colsScore = [
      { label: "Score", fmt: p => p.bestScore },
      { label: "Provas", fmt: p => p.totalRuns },
    ];
    const colsVic = [
      { label: "Vit.",  fmt: p => p.victories },
      { label: "Total", fmt: p => p.totalRuns },
    ];

    const html = `
      ${section("🏆 Por XP", data.xp, colsXp, "xp")}
      ${section("🎯 Por Melhor Score", data.bestScore, colsScore, "bestScore")}
      ${section("✓ Por Vitórias", data.victories, colsVic, "victories")}
    `;

    const popup = new window.PopupWindow({
      title: "Ranking Global",
      text: html,
      size: "large",
      onComplete: () => { if (onClose) onClose(); },
    });
    popup.init(document.body);
  }

  createElement() {
    this.element = document.createElement("div");
    this.element.classList.add("TitleScreen");
    this.element.innerHTML = `
      <img class="TitleScreen_logo" src="imagens/mapas/menu/artemenu.png" alt="Jornada Matemágica" />
    `;
  }

  close() {
    if (this.keyboardMenu) {
      this.keyboardMenu.end();
    }
    if (this.element) {
      this.element.remove();
      this.element = null;
    }
  }

  hide() {
    if (this.element) this.element.style.display = "none";
    if (this.keyboardMenu) this.keyboardMenu.pause();
  }

  show() {
    if (this.element) this.element.style.display = "";
    if (this.keyboardMenu) this.keyboardMenu.resume();
  }

  // Onboarding interativo na primeira partida (após login bem-sucedido).
  // Cada passo de mecânica exige uma ação real (apertar a tecla) antes de
  // avançar — assim o jogador aprende fazendo, não só lendo. Jogador convidado
  // também passa pelo onboarding (uma vez por navegador).
  //
  // É específico por campanha: "fundamental" mostra os passos da história
  // (magos, salas, progressão); "medio" mostra um tutorial enxuto do arcade
  // (Gincana/ENEM), sem menção a magos/salas. A seta ← volta um passo.
  async showOnboarding(container, campanha = "fundamental") {
    const flags = window.playerState && window.playerState.storyFlags;
    if (flags && flags.onboarding_done) return;

    const steps = campanha === "medio"
      ? this._onboardingStepsMedio()
      : this._onboardingStepsFundamental();
    const total = steps.length;

    // Driver navegável: cada passo resolve "next" ou "back" (← ou botão Voltar).
    // O índice nunca vai abaixo de 0 — Voltar some no passo 1 (canGoBack=false).
    let i = 0;
    while (i < total) {
      const step = steps[i];
      const ctx = { badge: `Passo ${i + 1} de ${total}`, canGoBack: i > 0 };
      const dir = step.kind === "interactive"
        ? await this._showOnboardingInteractiveStep({ ...step, ...ctx })
        : await this._showOnboardingPopup({ ...step, ...ctx });
      i += dir === "back" ? -1 : 1;
    }

    if (flags) {
      flags.onboarding_done = true;
      if (window.playerState && typeof window.playerState.save === "function") {
        window.playerState.save();
      }
    }
  }

  // Passos do modo história (Ensino Fundamental): campanha narrativa dos 6
  // magos. NÃO menciona a Gincana/ENEM — esse é outro modo (escolhido no menu).
  _onboardingStepsFundamental() {
    return [
      {
        kind: "read",
        title: "Boas-vindas à Jornada Matemágica!",
        text:
          "Você é <b>Alex</b>. O colégio caiu sob a influência de <b>6 magos da matemática</b> " +
          "que zombam dos alunos e prendem o saber em salas seladas. Sua missão é " +
          "<b>estudar, enfrentar e libertar</b> uma sala de cada vez." +
          "<br><br>Vamos treinar os controles em 30 segundos — na prática, apertando as teclas.",
      },
      {
        kind: "interactive",
        title: "Como andar",
        text:
          "Use as <b>setas do teclado</b> (ou <b>WASD</b>) para mover Alex pelo mapa." +
          "<br><br>Em celular/tablet, use o <b>D-pad</b> que aparece na tela.",
        hint: "Pressione ↑ ↓ → ou W/A/S/D para continuar · ← volta",
        isMatch: (e) => [
          "ArrowUp", "ArrowDown", "ArrowRight",
          "KeyW", "KeyA", "KeyS", "KeyD"
        ].includes(e.code),
      },
      {
        kind: "interactive",
        title: "Conversar e enfrentar desafios",
        text:
          "Encoste em um colega, professor ou mago e aperte <b>Enter</b> " +
          "(ou o botão <b>A</b> no D-pad) para interagir." +
          "<br><br>Magos abrem <b>duelos de matemática</b>: uma sequência de questões. " +
          "Acerte a meta e a sala é libertada.",
        hint: "Pressione Enter para continuar · ← volta",
        isMatch: (e) => e.code === "Enter" || e.code === "NumpadEnter" || e.code === "Space",
      },
      {
        kind: "interactive",
        title: "Pausa e ajustes",
        text:
          "Aperte <b>Esc</b> a qualquer momento para abrir o <b>menu de pausa</b>: " +
          "salvar, ver o mapa, ajustar volume ou voltar pra tela inicial." +
          "<br><br>Seu progresso é salvo no servidor — pode fechar e voltar depois.",
        hint: "Pressione Esc para continuar · ← volta",
        isMatch: (e) => e.code === "Escape",
      },
      {
        kind: "read",
        title: "Errar faz parte",
        text:
          "Em cada questão, escolha a alternativa que você acha correta. Depois do clique:" +
          "<br>&nbsp;• Se <b>acertou</b>, ganha pontos e vê a explicação do raciocínio." +
          "<br>&nbsp;• Se <b>errou</b>, a alternativa correta fica destacada e a explicação aparece." +
          "<br><br>O jogo <b>se adapta</b> ao seu desempenho — quanto mais você acerta num assunto, " +
          "mais ele aumenta a dificuldade.",
      },
      {
        kind: "read",
        title: "Progressão pelas salas",
        text:
          "Você enfrenta os magos <b>em ordem</b>: " +
          "Decimais → Aproximação → Primos → Frações → Racionais → Porcentagem." +
          "<br><br>Cada sala libertada rende <b>até 3 estrelas</b> (% de acertos, sem buffs, sem erros) " +
          "e uma <b>medalha temática</b>. Você pode repetir qualquer fase pelo menu " +
          "<b>Selecionar Fase</b> a qualquer momento.",
      },
    ];
  }

  // Passos do modo arcade (ENEM/Gincana). Enxuto de propósito: tentativas,
  // streak, altares e ranking são detalhados no popup de entrada do Auditório.
  _onboardingStepsMedio() {
    return [
      {
        kind: "read",
        title: "Boas-vindas à Gincana Acadêmica!",
        text:
          "Você está no <b>Modo ENEM</b>: um <b>arcade de questões</b> no estilo da prova. " +
          "Seu objetivo é <b>concluir a gincana</b>, manter suas <b>tentativas</b> e " +
          "<b>subir no ranking</b>." +
          "<br><br>Vamos treinar os controles em 30 segundos — na prática, apertando as teclas.",
      },
      {
        kind: "interactive",
        title: "Como andar",
        text:
          "Use as <b>setas do teclado</b> (ou <b>WASD</b>) para circular pelo auditório." +
          "<br><br>Em celular/tablet, use o <b>D-pad</b> que aparece na tela.",
        hint: "Pressione ↑ ↓ → ou W/A/S/D para continuar · ← volta",
        isMatch: (e) => [
          "ArrowUp", "ArrowDown", "ArrowRight",
          "KeyW", "KeyA", "KeyS", "KeyD"
        ].includes(e.code),
      },
      {
        kind: "interactive",
        title: "Iniciar a gincana",
        text:
          "Encoste no <b>professor</b> no palco e aperte <b>Enter</b> " +
          "(ou o botão <b>A</b> no D-pad) para começar." +
          "<br><br>Você escolhe <b>quantas questões</b> enfrentar — de <b>5 a 15</b>.",
        hint: "Pressione Enter para continuar · ← volta",
        isMatch: (e) => e.code === "Enter" || e.code === "NumpadEnter" || e.code === "Space",
      },
      {
        kind: "interactive",
        title: "Pausa e ajustes",
        text:
          "Aperte <b>Esc</b> a qualquer momento para abrir o <b>menu de pausa</b>: " +
          "ver o mapa, ajustar volume ou voltar pra tela inicial.",
        hint: "Pressione Esc para continuar · ← volta",
        isMatch: (e) => e.code === "Escape",
      },
      {
        kind: "read",
        title: "Tentativas, streak e ranking",
        text:
          "Cada <b>erro</b> consome uma <b>tentativa ◆</b> (você começa com 3). " +
          "Sequências de <b>acertos</b> rendem bônus, e <b>altares</b> no caminho dão buffs." +
          "<br><br>Os detalhes completos aparecem assim que a gincana começa. " +
          "Cada acerto vira <b>XP</b> que aumenta seu rank " +
          "(Calouro → Estudante → Bolsista → Destaque → Campeão Nacional)." +
          "<br><br>Bons estudos!",
      },
    ];
  }

  // Helper: passo só-leitura. Resolve "next" (Continuar / Enter / Espaço) ou
  // "back" (botão Voltar / ←). Retorna Promise<"next"|"back">.
  _showOnboardingPopup({ badge, title, text, canGoBack }) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (dir) => {
        if (settled) return;
        settled = true;
        document.removeEventListener("keydown", listener, true);
        resolve(dir);
      };
      // Botão de avançar PRIMEIRO (vira o foco padrão do PopupWindow), pra que
      // um Enter/Espaço distraído avance — nunca volte sem querer. A seta ← e o
      // botão Voltar cuidam de retroceder.
      const buttons = [{ label: "Continuar", value: "next" }];
      if (canGoBack) buttons.push({ label: "◀ Voltar", value: "back" });

      const popup = new window.PopupWindow({
        badge,
        title,
        text,
        size: "large",
        buttons,
        onComplete: (value) => finish(value === "back" ? "back" : "next"),
      });
      popup.init(document.body);

      // Captura: ← volta (quando permitido); Enter/Espaço avança.
      const listener = (e) => {
        if (e.code === "ArrowLeft") {
          if (!canGoBack) return;
          e.preventDefault();
          e.stopPropagation();
          popup.close("back");
        } else if (e.code === "Enter" || e.code === "NumpadEnter" || e.code === "Space") {
          e.preventDefault();
          e.stopPropagation();
          popup.close("next");
        }
      };
      document.addEventListener("keydown", listener, true);
    });
  }

  // Helper: passo que ESPERA o jogador pressionar uma tecla específica (isMatch)
  // pra avançar. A seta ← SEMPRE volta um passo (tem precedência sobre o match
  // de avanço, inclusive no passo de movimento), e o botão "Pular" continua
  // disponível pra acessibilidade. Retorna Promise<"next"|"back">.
  _showOnboardingInteractiveStep({ badge, title, text, hint, isMatch, canGoBack }) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (dir) => {
        if (settled) return;
        settled = true;
        document.removeEventListener("keydown", listener, true);
        resolve(dir);
      };
      const stepHint = `
        <div class="OnboardingHint" data-onboarding-hint>
          <span class="OnboardingHint_pulse"></span>
          <span class="OnboardingHint_text">${hint}</span>
        </div>
      `;
      // Avançar/Pular PRIMEIRO (foco padrão) — um Enter/Espaço distraído pula,
      // nunca volta. A seta ← e o botão Voltar retrocedem.
      const buttons = [{ label: "Pular", value: "next" }];
      if (canGoBack) buttons.push({ label: "◀ Voltar", value: "back" });

      const popup = new window.PopupWindow({
        badge,
        title,
        text: text + stepHint,
        size: "large",
        buttons,
        onComplete: (value) => finish(value === "back" ? "back" : "next"),
      });
      popup.init(document.body);

      // Listener com captura — pega a tecla antes de qualquer outro handler
      // do jogo (ex.: o KeyPressListener global do Overworld).
      const listener = (e) => {
        // ← tem precedência: volta um passo (mesmo nos passos de movimento,
        // onde a ← deixa de contar como avanço justamente por causa disso).
        if (e.code === "ArrowLeft") {
          if (!canGoBack) return;
          e.preventDefault();
          e.stopPropagation();
          popup.close("back");
          return;
        }
        if (!isMatch(e)) return;
        e.preventDefault();
        e.stopPropagation();
        // Feedback visual rápido + som antes de fechar.
        const hintEl = document.querySelector("[data-onboarding-hint]");
        if (hintEl) hintEl.classList.add("OnboardingHint--done");
        if (window.audioManager) window.audioManager.playSfx("correct");
        setTimeout(() => popup.close("next"), 220);
      };
      document.addEventListener("keydown", listener, true);
    });
  }

  async init(container) {
    await this.showLogin(container);

    // Onboarding NÃO é mais chamado aqui antes do menu — agora é disparado
    // dentro do handler de "Novo Jogo" (após zerar storyFlags), garantindo
    // que sempre apareça quando o jogador inicia uma run nova,
    // independentemente de já ter visto antes em outra sessão.

    return new Promise(async (resolve) => {
      this.createElement();
      // Regra UX-D: TitleScreen vive em document.body (resolução nativa)
      // pra não ser comprimida pela escala 3.5x do canvas. O `container`
      // ainda é passado em getOptions pelos handlers que precisam dele.
      document.body.appendChild(this.element);

      this.keyboardMenu = new window.KeyboardMenu();
      this.keyboardMenu.init(this.element);

      const options = await this.getOptions(resolve, container);
      this.keyboardMenu.setOptions(options);
    });
  }
}
// Expor para o escopo global (compat com modo legacy de scripts soltos)
window.TitleScreen = TitleScreen;
