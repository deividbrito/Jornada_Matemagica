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
        description: "Seu rank, XP, medalhas e histórico de provas da Gincana Acadêmica",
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
        description: "Os melhores da Gincana Acadêmica por XP, pontuação e aprovações",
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

  // Boletim e Ranking Global: telas cheias do ArcadeScreens (fora do canvas).
  // `onClose` devolve o controle ao menu (que fica pausado enquanto isso).
  async showArcadeRanking(container, onClose) {
    try {
      await window.arcadeScreens.mostrarBoletim({ onClose });
    } catch (err) {
      console.error("Erro ao abrir o boletim:", err);
      if (window.toast) window.toast.error("Não foi possível abrir o boletim.");
      if (onClose) onClose();
    }
  }

  hasArcadeHistory() {
    if (window.progress && window.progress.hasRemoteSession()) return true;
    return !!(window.arcadeMeta && window.arcadeMeta.hasLocalHistory());
  }

  async showGlobalRanking(container, onClose) {
    try {
      await window.arcadeScreens.mostrarRanking({ onClose });
    } catch (err) {
      console.error("Erro ao abrir o ranking:", err);
      if (window.toast) window.toast.error("Não foi possível abrir o ranking.");
      if (onClose) onClose();
    }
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
      let dir;
      if (step.kind === "interactive") dir = await this._showOnboardingInteractiveStep({ ...step, ...ctx });
      else if (step.kind === "scratchpad") dir = await this._showOnboardingScratchpadStep({ ...step, ...ctx });
      else dir = await this._showOnboardingPopup({ ...step, ...ctx });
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

  // Passos do modo arcade (ENEM/Gincana). As regras completas (recompensas
  // de streak, lista de buffs) continuam no popup de entrada do Auditório;
  // aqui entram os controles e as ferramentas de cada questão (rascunho,
  // Tutor), com prévias de como elas aparecem.
  _onboardingStepsMedio() {
    return [
      {
        kind: "read",
        title: "Boas-vindas à Gincana Acadêmica!",
        text:
          "Você está no <b>Modo ENEM</b>: um <b>arcade</b> com questões de " +
          "<b>provas reais do ENEM</b>. Seu objetivo é <b>concluir a gincana</b> sem " +
          "perder todas as <b>tentativas</b>, ganhar <b>XP</b> e <b>subir no ranking</b>." +
          "<br><br>Vamos treinar em 1 minuto — na prática, apertando as teclas.",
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
        title: "Montar a sua prova",
        text:
          "Encoste no <b>professor</b> no palco e aperte <b>Enter</b> " +
          "(ou o botão <b>A</b> no D-pad) para começar." +
          "<br><br>Antes da primeira questão, você escolhe:" +
          "<br>&nbsp;• <b>quantas questões</b>: 5, 10 ou 15;" +
          "<br>&nbsp;• <b>quais áreas do ENEM</b>: Matemática, Linguagens, Ciências da " +
          "Natureza e Ciências Humanas — marque uma ou várias.",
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
        kind: "scratchpad",
        title: "Lousa de rascunho",
        text:
          "Toda questão tem o botão <b>✏ Rascunho</b>, no canto de cima: ele abre uma " +
          "<b>lousa</b> por cima da questão para você fazer as contas, com giz colorido, " +
          "<b>borracha</b> e <b>desfazer</b> (Ctrl+Z). O fundo pode ser transparente " +
          "(para ver o enunciado) ou de lousa." +
          "<br>Os rabiscos ficam guardados até você responder e não valem nota." +
          this._demoQuestao({ respondida: false }),
        hint: "Abra a lousa, rabisque à vontade e feche com Esc ou ✕ · ← volta",
      },
      {
        kind: "read",
        title: "Errou? O Tutor explica",
        text:
          "Quando você erra, a sua alternativa fica em <b>vermelho</b> e a correta, em " +
          "<b>verde</b>. Logo abaixo aparece o <b>🤖 Tutor</b>: uma explicação gerada por IA " +
          "sobre <b>o seu erro</b> — por que aquela alternativa engana e como chegar à resposta." +
          "<br><br>Ela leva alguns segundos para chegar. Quando terminar de ler, aperte " +
          "<b>Enter</b> para seguir." +
          this._demoQuestao({ respondida: true }),
      },
      {
        kind: "read",
        title: "Pontos, tentativas e altares",
        text:
          "&nbsp;• Cada <b>erro</b> gasta uma <b>tentativa ◆</b> (você começa com 3)." +
          "<br>&nbsp;• <b>Acertos seguidos</b> multiplicam os pontos, e responder <b>rápido</b> rende bônus." +
          "<br>&nbsp;• A cada <b>5 acertos seguidos</b> você ganha uma recompensa (tentativa ou revisão)." +
          "<br>&nbsp;• Nos <b>altares</b> do caminho, escolha <b>1 de 3 buffs</b>: revisão, dica 50/50, " +
          "concentração ou nota dupla." +
          "<br><br>As regras completas aparecem quando você entra no Auditório.",
      },
      {
        kind: "read",
        title: "Boletim e ranking",
        text:
          "No fim de cada gincana você vê sua <b>nota questão a questão</b>, as medalhas " +
          "conquistadas e o <b>XP</b> ganho. O XP sobe seu rank: " +
          "Calouro → Estudante → Bolsista → Destaque → Campeão Nacional." +
          "<br><br>No menu inicial:" +
          "<br>&nbsp;• <b>Boletim</b> — seu rank, medalhas e histórico de provas;" +
          "<br>&nbsp;• <b>Ranking Global</b> — os melhores jogadores (precisa de conta)." +
          "<br><br>Bons estudos!",
      },
    ];
  }

  // Prévia (só ilustração) da tela de questão do Modo ENEM, em escala nativa.
  // respondida=false: etiqueta + botão de rascunho; true: erro + Tutor.
  _demoQuestao({ respondida }) {
    const alternativas = [
      { texto: "A) 24 m²", estado: respondida ? "is-wrong" : "" },
      { texto: "B) 32 m²", estado: respondida ? "is-right" : "" },
      { texto: "C) 40 m²", estado: respondida ? "is-dim" : "" },
      { texto: "D) 48 m²", estado: respondida ? "is-dim" : "" },
    ];
    const enunciado = respondida
      ? "❌ Quase lá! Vamos entender juntos: a área de um retângulo é base × altura."
      : "Um terreno retangular mede 8 m de frente por 4 m de fundo. Qual é a área do terreno?";
    const tutor = respondida
      ? `<div class="OnbDemo_ai">
           <div class="OnbDemo_aiTitle">🤖 Tutor</div>
           <div class="OnbDemo_aiText">Você somou os lados (8 + 4 + 8 + 4 = 24): isso é o perímetro, o contorno do terreno. A área mede o espaço dentro dele: 8 × 4 = 32 m².</div>
         </div>`
      : "";
    return `
      <div class="OnbDemo" aria-hidden="true">
        <div class="OnbDemo_label">Prévia</div>
        <div class="OnbDemo_head">
          <span class="OnbDemo_tag">Matemática · ENEM</span>
          ${respondida ? "" : `<span class="OnbDemo_scratch">✏ Rascunho</span>`}
        </div>
        <div class="OnbDemo_text">${enunciado}</div>
        ${tutor}
        <div class="OnbDemo_opts">
          ${alternativas.map((a) => `<span class="OnbDemo_opt ${a.estado}">${a.texto}</span>`).join("")}
        </div>
      </div>`;
  }

  // Passo prático da lousa: o jogador abre a lousa DE VERDADE (a mesma das
  // questões) e o passo conclui quando ela é fechada. Enter/Espaço abrem a
  // lousa; ← volta; "Pular" continua disponível. Com a lousa aberta, as
  // teclas são dela (Esc fecha, Ctrl+Z desfaz). Retorna Promise<"next"|"back">.
  _showOnboardingScratchpadStep({ badge, title, text, hint, canGoBack }) {
    return new Promise((resolve) => {
      let settled = false;
      let concluido = false;
      let lousa = null;

      const finish = (dir) => {
        if (settled) return;
        settled = true;
        document.removeEventListener("keydown", listener, true);
        if (lousa) { lousa.destroy(); lousa = null; }
        resolve(dir);
      };

      const stepHint = `
        <div class="OnboardingHint" data-onboarding-hint>
          <span class="OnboardingHint_pulse"></span>
          <span class="OnboardingHint_text">${hint}</span>
        </div>
      `;
      const tryButton = `
        <div class="OnbDemo_tryWrap">
          <button type="button" class="OnbDemo_try" data-onb-try>✏ Experimentar a lousa</button>
        </div>
      `;
      const buttons = [{ label: "Pular", value: "next" }];
      if (canGoBack) buttons.push({ label: "◀ Voltar", value: "back" });

      const popup = new window.PopupWindow({
        badge,
        title,
        text: text + tryButton + stepHint,
        size: "large",
        buttons,
        onComplete: (value) => finish(value === "back" ? "back" : "next"),
      });
      popup.init(document.body);

      const abrirLousa = () => {
        if (settled || concluido) return;
        if (!lousa) {
          lousa = new window.Scratchpad({
            onClose: () => {
              if (settled || concluido) return;
              concluido = true;
              const hintEl = document.querySelector("[data-onboarding-hint]");
              if (hintEl) hintEl.classList.add("OnboardingHint--done");
              if (window.audioManager) window.audioManager.playSfx("correct");
              setTimeout(() => popup.close("next"), 450);
            },
          });
        }
        lousa.open();
      };

      const tryBtn = popup.element.querySelector("[data-onb-try]");
      tryBtn.addEventListener("click", abrirLousa);
      // O PopupWindow foca o 1º botão dele ("Pular"); aqui o foco vai para a
      // ação principal do passo. preventScroll: sem isso a caixa rolaria e
      // esconderia o "Passo X de Y" no topo.
      setTimeout(() => { if (!settled) tryBtn.focus({ preventScroll: true }); }, 30);

      const listener = (e) => {
        if (lousa && lousa.isOpen) return; // a lousa cuida das próprias teclas
        if (e.code === "ArrowLeft") {
          if (!canGoBack) return;
          e.preventDefault();
          e.stopPropagation();
          popup.close("back");
          return;
        }
        if (e.code === "Enter" || e.code === "NumpadEnter" || e.code === "Space") {
          // Com foco em "Pular"/"Voltar", Enter aciona o botão focado.
          if (document.activeElement && document.activeElement.classList.contains("PopupWindow_button")) return;
          e.preventDefault();
          e.stopPropagation();
          abrirLousa();
        }
      };
      document.addEventListener("keydown", listener, true);
    });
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
