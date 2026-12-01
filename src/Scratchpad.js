// src/Scratchpad.js
// Lousa digital de rascunho para as telas de desafio (QuizGame).
//
// Overlay em tela cheia montado no <body> — NÃO dentro do .game-container,
// que é escalado via transform (scale 3.5x): um canvas lá dentro ficaria
// borrado e as coordenadas do ponteiro teriam que ser corrigidas pela escala.
// O fullscreen do jogo é aplicado no <body>, então o overlay continua visível.
//
// API:
//   const pad = new Scratchpad();
//   pad.open();     // mostra (mantém o que já foi rabiscado)
//   pad.close();    // esconde (rabiscos ficam guardados)
//   pad.destroy();  // remove do DOM e descarta tudo (fim da questão)
//   pad.isOpen
//
// Atalhos com a lousa aberta: Esc fecha, Ctrl+Z desfaz, Ctrl+Y / Ctrl+Shift+Z
// refaz. Enter/Esc não vazam para o jogo (não avançam o quiz nem abrem pausa).

class Scratchpad {
  static get COLORS() {
    return [
      { value: "#f3f4f6", label: "Giz branco" },
      { value: "#ffeb3b", label: "Giz amarelo" },
      { value: "#66ddff", label: "Giz azul" },
      { value: "#ff8a80", label: "Giz vermelho" },
      { value: "#88ff99", label: "Giz verde" },
    ];
  }

  static get SIZES() {
    return [
      { value: 3, label: "Fino" },
      { value: 6, label: "Médio" },
      { value: 12, label: "Grosso" },
    ];
  }

  // Borracha é mais larga que o giz para apagar sem precisar de precisão.
  static get ERASER_SCALE() { return 4; }

  constructor({ onClose = null } = {}) {
    this.onClose = onClose;
    this.element = null;
    this.canvas = null;
    this.ctx = null;
    this.isOpen = false;

    this.tool = "chalk"; // "chalk" | "eraser"
    this.color = Scratchpad.COLORS[0].value;
    this.size = Scratchpad.SIZES[1].value;
    // "see": fundo translúcido (a questão aparece por trás) | "board": lousa opaca
    this.background = "see";

    // Histórico: cada item é um traço { tool, color, size, points } ou um
    // marcador { clear: true }. "Limpar" entra no histórico pra poder ser desfeito.
    this.history = [];
    this.redoStack = [];
    this.currentStroke = null;
    this.activePointerId = null;

    this._onResize = () => this._resizeCanvas();
    this._onKeyDown = (e) => this._handleKey(e);
  }

  open() {
    if (!this.element) this._build();
    if (this.isOpen) return;
    this.isOpen = true;
    this.element.hidden = false;
    this._resizeCanvas();
    window.addEventListener("resize", this._onResize);
    // Captura em window pra rodar antes dos KeyPressListener (document).
    window.addEventListener("keydown", this._onKeyDown, true);
    if (window.audioManager) window.audioManager.playSfx("click");
  }

  close() {
    if (!this.isOpen) return;
    this._endStroke();
    this.isOpen = false;
    this.element.hidden = true;
    window.removeEventListener("resize", this._onResize);
    window.removeEventListener("keydown", this._onKeyDown, true);
    if (this.onClose) this.onClose();
  }

  destroy() {
    this.close();
    if (this.element) this.element.remove();
    this.element = null;
    this.history = [];
    this.redoStack = [];
  }

  // --- DOM ------------------------------------------------------------------
  _build() {
    const el = document.createElement("div");
    el.className = "Scratchpad Scratchpad--see";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "Lousa de rascunho");
    el.hidden = true;

    const colorButtons = Scratchpad.COLORS.map((c) => `
      <button type="button" class="Scratchpad_chalk" data-color="${c.value}"
        style="--chalk:${c.value}" title="${c.label}" aria-label="${c.label}"></button>
    `).join("");

    const sizeButtons = Scratchpad.SIZES.map((s) => `
      <button type="button" class="Scratchpad_btn Scratchpad_size" data-size="${s.value}"
        title="Traço ${s.label.toLowerCase()}" aria-label="Traço ${s.label.toLowerCase()}">
        <i style="--dot:${Math.max(4, s.value + 2)}px"></i>
      </button>
    `).join("");

    el.innerHTML = `
      <canvas class="Scratchpad_canvas"></canvas>
      <div class="Scratchpad_hint">Rascunho — use à vontade, nada aqui vale nota.</div>
      <div class="Scratchpad_tray" role="toolbar" aria-label="Ferramentas da lousa">
        <div class="Scratchpad_group">${colorButtons}</div>
        <div class="Scratchpad_group">${sizeButtons}</div>
        <div class="Scratchpad_group">
          <button type="button" class="Scratchpad_btn" data-action="eraser" title="Borracha">🧽<span>Borracha</span></button>
          <button type="button" class="Scratchpad_btn" data-action="undo" title="Desfazer (Ctrl+Z)">↶<span>Desfazer</span></button>
          <button type="button" class="Scratchpad_btn" data-action="redo" title="Refazer (Ctrl+Y)">↷<span>Refazer</span></button>
          <button type="button" class="Scratchpad_btn" data-action="clear" title="Apagar tudo">🗑<span>Limpar</span></button>
        </div>
        <div class="Scratchpad_group">
          <button type="button" class="Scratchpad_btn" data-action="background" title="Alternar fundo"></button>
          <button type="button" class="Scratchpad_btn Scratchpad_close" data-action="close" title="Voltar para a questão (Esc)">✕<span>Fechar</span></button>
        </div>
      </div>
    `;

    this.element = el;
    this.canvas = el.querySelector(".Scratchpad_canvas");
    this.ctx = this.canvas.getContext("2d");

    el.querySelectorAll(".Scratchpad_chalk").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.color = btn.dataset.color;
        this.tool = "chalk";
        this._syncToolbar();
      });
    });
    el.querySelectorAll(".Scratchpad_size").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.size = Number(btn.dataset.size);
        this._syncToolbar();
      });
    });
    el.querySelectorAll("[data-action]").forEach((btn) => {
      btn.addEventListener("click", () => this._runAction(btn.dataset.action));
    });

    this._bindPointer();
    this._syncToolbar();
    (document.fullscreenElement || document.body).appendChild(el);
  }

  _runAction(action) {
    switch (action) {
      case "eraser":
        this.tool = this.tool === "eraser" ? "chalk" : "eraser";
        break;
      case "undo": this._undo(); break;
      case "redo": this._redo(); break;
      case "clear":
        if (this._visibleStrokes().length === 0) return;
        this.history.push({ clear: true });
        this.redoStack = [];
        this._redraw();
        break;
      case "background":
        this.background = this.background === "see" ? "board" : "see";
        break;
      case "close":
        this.close();
        return;
    }
    this._syncToolbar();
  }

  _syncToolbar() {
    const el = this.element;
    if (!el) return;
    el.classList.toggle("Scratchpad--see", this.background === "see");
    el.classList.toggle("Scratchpad--board", this.background === "board");
    el.classList.toggle("Scratchpad--erasing", this.tool === "eraser");

    el.querySelectorAll(".Scratchpad_chalk").forEach((btn) => {
      btn.classList.toggle("is-active", this.tool === "chalk" && btn.dataset.color === this.color);
    });
    el.querySelectorAll(".Scratchpad_size").forEach((btn) => {
      btn.classList.toggle("is-active", Number(btn.dataset.size) === this.size);
    });
    el.querySelector('[data-action="eraser"]').classList.toggle("is-active", this.tool === "eraser");
    el.querySelector('[data-action="undo"]').disabled = this.history.length === 0;
    el.querySelector('[data-action="redo"]').disabled = this.redoStack.length === 0;
    el.querySelector('[data-action="clear"]').disabled = this._visibleStrokes().length === 0;
    el.querySelector('[data-action="background"]').innerHTML = this.background === "see"
      ? "▦<span>Lousa</span>"
      : "👁<span>Ver questão</span>";
  }

  _handleKey(e) {
    if (!this.isOpen) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.code === "Escape") {
      this.close();
    } else if (ctrl && e.code === "KeyZ") {
      e.shiftKey ? this._redo() : this._undo();
      this._syncToolbar();
    } else if (ctrl && e.code === "KeyY") {
      this._redo();
      this._syncToolbar();
    } else if (e.code !== "Enter") {
      return; // demais teclas seguem normalmente (ex.: F para tela cheia)
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  // --- Desenho --------------------------------------------------------------
  _bindPointer() {
    const c = this.canvas;
    c.addEventListener("pointerdown", (e) => {
      if (this.activePointerId !== null) return; // ignora segundo dedo
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      c.setPointerCapture(e.pointerId);
      this.activePointerId = e.pointerId;
      this.currentStroke = {
        tool: this.tool,
        color: this.color,
        size: this.tool === "eraser" ? this.size * Scratchpad.ERASER_SCALE : this.size,
        points: [this._point(e)],
      };
      this._drawStroke(this.currentStroke);
    });
    c.addEventListener("pointermove", (e) => {
      if (e.pointerId !== this.activePointerId || !this.currentStroke) return;
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      const pts = this.currentStroke.points;
      const from = pts.length - 1;
      (events.length ? events : [e]).forEach((ev) => pts.push(this._point(ev)));
      this._drawSegment(this.currentStroke, Math.max(0, from - 1));
    });
    const finish = (e) => {
      if (e.pointerId === this.activePointerId) this._endStroke();
    };
    c.addEventListener("pointerup", finish);
    c.addEventListener("pointercancel", finish);
  }

  _point(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  _endStroke() {
    if (this.currentStroke) {
      this.history.push(this.currentStroke);
      this.redoStack = [];
      this.currentStroke = null;
      this._syncToolbar();
    }
    this.activePointerId = null;
  }

  // Traços desde o último "Limpar" — é o que aparece na lousa.
  _visibleStrokes() {
    let start = 0;
    for (let i = this.history.length - 1; i >= 0; i--) {
      if (this.history[i].clear) { start = i + 1; break; }
    }
    return this.history.slice(start);
  }

  _undo() {
    if (this.history.length === 0) return;
    this.redoStack.push(this.history.pop());
    this._redraw();
  }

  _redo() {
    if (this.redoStack.length === 0) return;
    this.history.push(this.redoStack.pop());
    this._redraw();
  }

  _applyStyle(stroke) {
    const ctx = this.ctx;
    ctx.globalCompositeOperation = stroke.tool === "eraser" ? "destination-out" : "source-over";
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = stroke.size;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }

  // Desenha o traço inteiro, suavizado com curvas quadráticas entre os
  // pontos médios (evita o aspecto "serrilhado" de linhas retas).
  _drawStroke(stroke) {
    const pts = stroke.points;
    this._applyStyle(stroke);
    if (pts.length === 1) {
      this.ctx.beginPath();
      this.ctx.arc(pts[0].x, pts[0].y, stroke.size / 2, 0, Math.PI * 2);
      this.ctx.fill();
      return;
    }
    this._drawSegment(stroke, 0);
  }

  // Desenha a partir do ponto `from` — usado durante o arraste pra não
  // redesenhar o traço todo a cada pointermove.
  _drawSegment(stroke, from) {
    const pts = stroke.points;
    if (pts.length < 2) return;
    const ctx = this.ctx;
    this._applyStyle(stroke);
    ctx.beginPath();
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const start = from === 0 ? pts[0] : mid(pts[from], pts[from + 1]);
    ctx.moveTo(start.x, start.y);
    for (let i = from + 1; i < pts.length - 1; i++) {
      const m = mid(pts[i], pts[i + 1]);
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, m.x, m.y);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }

  _redraw() {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.restore();
    this._visibleStrokes().forEach((s) => this._drawStroke(s));
    if (this.currentStroke) this._drawStroke(this.currentStroke);
  }

  // Canvas na resolução real da tela (devicePixelRatio) pra traço nítido.
  // Redimensionar zera o canvas, então redesenha o histórico em seguida.
  _resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._redraw();
  }
}

window.Scratchpad = Scratchpad;
