class PopupWindow {
  constructor({ title, text, buttons, onComplete, size, badge }) {
    this.title = title || "";
    this.text = text || "";
    this.buttons = buttons || null; // [{ label: "Ok", value: "ok" }]
    this.onComplete = onComplete;   // recebe o value do botão clicado
    this.size = size || "default";  // 'default' | 'large' (onboarding etc)
    this.badge = badge || null;     // pequena etiqueta acima do título (ex.: "Passo 1 de 4")
    this.element = null;
  }

  createElement() {
    this.element = document.createElement("div");
    this.element.classList.add("PopupWindow");

    const buttonsHtml = this.buttons
      ? this.buttons.map(b =>
          `<button class="PopupWindow_button" data-value="${b.value}">${b.label}</button>`
        ).join("")
      : `<button class="PopupWindow_button" data-value="ok">Entendi</button>`;

    const boxClass = `PopupWindow_box PopupWindow_box--${this.size}`;
    const badgeHtml = this.badge
      ? `<div class="PopupWindow_badge">${this.badge}</div>`
      : "";

    this.element.innerHTML = `
      <div class="PopupWindow_overlay"></div>
      <div class="${boxClass}">
        ${badgeHtml}
        ${this.title ? `<h2 class="PopupWindow_title">${this.title}</h2>` : ""}
        <div class="PopupWindow_text">${this.text}</div>
        <div class="PopupWindow_buttons">${buttonsHtml}</div>
      </div>
    `;

    this.element.querySelectorAll(".PopupWindow_button").forEach(btn => {
      btn.addEventListener("click", () => {
        this.close(btn.dataset.value);
      });
    });

    // Se só tem um botão (ou nenhum = "Entendi" default), Enter e Esc fecham com o valor dele.
    if (!this.buttons || this.buttons.length === 1) {
      const defaultValue = this.buttons ? this.buttons[0].value : "ok";
      this.enterListener = new window.KeyPressListener("Enter", () => this.close(defaultValue));
      this.escapeListener = new window.KeyPressListener("Escape", () => this.close(defaultValue));
    }

    // Foca o primeiro botão pra capturar Enter e evitar que algo atrás capture.
    setTimeout(() => {
      const firstBtn = this.element.querySelector(".PopupWindow_button");
      if (firstBtn) firstBtn.focus();
    }, 10);
  }

  close(value) {
    if (this.element) {
      this.element.remove();
      if (this.enterListener) this.enterListener.unbind();
      if (this.escapeListener) this.escapeListener.unbind();
      this.onComplete(value);
    }
  }

  init(container) {
    this.createElement();
    container.appendChild(this.element);
  }
}

// Pergunta dificuldade ao jogador. Retorna Promise<"1"|"2"|"3"|null>.
// `null` significa "automática" (preserva o comportamento adaptativo via
// PlayerState.getDifficultyForAssunto). O popup vai pro game-container por
// padrão pra ficar sobre o canvas; FaseSelector roda fora dele, então passe
// container=document.body nesse caso.
PopupWindow.askDifficulty = function ({
  title = "Escolha a dificuldade",
  text = "Como você quer enfrentar este desafio?<br><span style='opacity:0.75;font-size:0.85em;'>(Automática se ajusta ao seu desempenho.)</span>",
  container = null,
  size,
} = {}) {
  const target = container || document.querySelector(".game-container") || document.body;
  // Dentro do .game-container o canvas tem scale 3.5x, então o tamanho 'default'
  // (300px) já fica visualmente grande. Fora dele (ex.: replay via TitleScreen
  // que monta no document.body), o tamanho nativo é minúsculo — usa 'large'.
  const finalSize = size || (target === document.body ? "large" : "default");
  return new Promise((resolve) => {
    const popup = new PopupWindow({
      title,
      text,
      size: finalSize,
      buttons: [
        { label: "Automática (recomendada)", value: "auto" },
        { label: "Fácil",   value: "1" },
        { label: "Média",   value: "2" },
        { label: "Difícil", value: "3" },
      ],
      onComplete: (value) => {
        resolve(value === "auto" ? null : value);
      },
    });
    popup.init(target);
  });
};

// Escolha múltipla: cada opção liga/desliga ao clicar e "confirmLabel" fecha.
// Retorna Promise<string[]> com os values marcados, na ordem de `options`.
// `selected` = values que já começam marcados (padrão: todos). O botão de
// confirmar fica desabilitado enquanto nenhuma opção estiver marcada.
PopupWindow.askMultiple = function ({
  title = "",
  text = "",
  options = [],              // [{ label, value }]
  selected = null,
  confirmLabel = "Confirmar",
  emptyHint = "Marque pelo menos uma opção.",
  container = null,
} = {}) {
  const target = container || document.querySelector(".game-container") || document.body;
  const marcadas = new Set(selected || options.map((o) => o.value));

  return new Promise((resolve) => {
    const el = document.createElement("div");
    el.classList.add("PopupWindow");
    el.innerHTML = `
      <div class="PopupWindow_overlay"></div>
      <div class="PopupWindow_box PopupWindow_box--multi">
        ${title ? `<h2 class="PopupWindow_title">${title}</h2>` : ""}
        <div class="PopupWindow_text">${text}</div>
        <div class="PopupWindow_toggles">
          ${options.map((o) => `
            <button type="button" class="PopupWindow_button PopupWindow_toggle"
              role="checkbox" data-value="${o.value}">${o.label}</button>
          `).join("")}
        </div>
        <button type="button" class="PopupWindow_toggleAll"></button>
        <div class="PopupWindow_hint">${emptyHint}</div>
        <div class="PopupWindow_buttons">
          <button type="button" class="PopupWindow_button PopupWindow_confirm">${confirmLabel}</button>
        </div>
      </div>
    `;

    const toggles = [...el.querySelectorAll(".PopupWindow_toggle")];
    const toggleAll = el.querySelector(".PopupWindow_toggleAll");
    const hint = el.querySelector(".PopupWindow_hint");
    const confirm = el.querySelector(".PopupWindow_confirm");

    const sync = () => {
      toggles.forEach((btn) => {
        const on = marcadas.has(btn.dataset.value);
        btn.classList.toggle("is-selected", on);
        btn.setAttribute("aria-checked", on ? "true" : "false");
      });
      const todas = marcadas.size === options.length;
      toggleAll.textContent = todas ? "Desmarcar todas" : "Marcar todas";
      confirm.disabled = marcadas.size === 0;
      hint.hidden = marcadas.size > 0;
    };

    toggles.forEach((btn) => {
      btn.addEventListener("click", () => {
        const v = btn.dataset.value;
        if (marcadas.has(v)) marcadas.delete(v); else marcadas.add(v);
        sync();
      });
    });
    toggleAll.addEventListener("click", () => {
      if (marcadas.size === options.length) marcadas.clear();
      else options.forEach((o) => marcadas.add(o.value));
      sync();
    });
    confirm.addEventListener("click", () => {
      if (marcadas.size === 0) return;
      el.remove();
      resolve(options.map((o) => o.value).filter((v) => marcadas.has(v)));
    });

    sync();
    target.appendChild(el);
    // Foco no primeiro item: Tab percorre as opções e Enter/Espaço alternam.
    setTimeout(() => { if (toggles[0]) toggles[0].focus(); }, 10);
  });
};

// Expor para o escopo global (compat com modo legacy de scripts soltos)
window.PopupWindow = PopupWindow;
