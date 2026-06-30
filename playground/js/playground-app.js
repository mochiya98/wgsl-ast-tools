import { minify } from "../../dist/es/index.js";
import { AstTreeView } from "./ast-tree-view.js";
import { createElement, getRequiredElement } from "./dom.js";
import { defaultSource } from "./default-source.js";
import { OptionsPopover } from "./options-popover.js";
import { PanelResizer } from "./panel-resizer.js";
import { SourceEditor } from "./source-editor.js";
import { WgslHighlighter } from "./wgsl-highlighter.js";

class MinifyOptionsForm {
  constructor({ documentRef, onChange }) {
    this.document = documentRef;
    this.onChange = onChange;
    this.renameEl = getRequiredElement(this.document, "opt-rename");
    this.parensEl = getRequiredElement(this.document, "opt-parens");
    this.literalsEl = getRequiredElement(this.document, "opt-literals");
    this.foldEl = getRequiredElement(this.document, "opt-fold");
    this.unusedEl = getRequiredElement(this.document, "opt-unused");
    this.keepTopLevelEl = getRequiredElement(this.document, "opt-keep-top-level");
    this.fallbackEl = getRequiredElement(this.document, "opt-fallback");
  }

  bind() {
    for (const element of this.optionElements()) {
      element.addEventListener("change", this.onChange);
    }
  }

  value() {
    return {
      renameLocals: this.renameEl.checked,
      removeRedundantParens: this.parensEl.checked,
      normalizeLiterals: this.literalsEl.checked,
      foldConstants: this.foldEl.checked,
      removeUnused: this.unusedEl.checked,
      keepTopLevelUnused: this.keepTopLevelEl.checked,
      fallbackToTokenMinify: this.fallbackEl.checked,
    };
  }

  optionElements() {
    return [
      this.renameEl,
      this.parensEl,
      this.literalsEl,
      this.foldEl,
      this.unusedEl,
      this.keepTopLevelEl,
      this.fallbackEl,
    ];
  }
}

class MinifiedOutputView {
  constructor({ documentRef, rootEl, statusEl, highlighter }) {
    this.document = documentRef;
    this.rootEl = rootEl;
    this.statusEl = statusEl;
    this.highlighter = highlighter;
  }

  renderEmpty() {
    this.rootEl.textContent = "Start typing to minify...";
    this.rootEl.className = "output empty";
    this.setStatus("ok", "Ready");
  }

  renderCode(code, tokens) {
    this.rootEl.className = "output";
    this.highlighter.setHighlightedCode(this.rootEl, code, tokens);
  }

  renderError(error) {
    this.rootEl.className = "output";
    const box = createElement(this.document, "div", {
      className: "error-box",
      textContent: error instanceof Error ? error.message : String(error),
    });
    this.rootEl.replaceChildren(box);
    this.setStatus("error", "Minify error");
  }

  setStatus(type, message) {
    this.statusEl.className = "status " + type;
    this.statusEl.textContent = message;
  }
}

export class PlaygroundApp {
  constructor({ documentRef = document, windowRef = window } = {}) {
    this.document = documentRef;
    this.window = windowRef;
    this.debounceTimer = undefined;

    this.highlighter = new WgslHighlighter();
    this.outputView = new MinifiedOutputView({
      documentRef: this.document,
      rootEl: getRequiredElement(this.document, "minified"),
      statusEl: getRequiredElement(this.document, "min-status"),
      highlighter: this.highlighter,
    });
    this.astTreeView = new AstTreeView({
      documentRef: this.document,
      rootEl: getRequiredElement(this.document, "ast-tree"),
    });
    this.sourceEditor = new SourceEditor({
      windowRef: this.window,
      sourceEl: getRequiredElement(this.document, "source"),
      highlightEl: getRequiredElement(this.document, "source-highlight"),
      highlighter: this.highlighter,
      onChange: () => this.scheduleUpdate(),
    });
    this.optionsForm = new MinifyOptionsForm({
      documentRef: this.document,
      onChange: () => this.update(),
    });
    this.optionsPopover = new OptionsPopover({
      documentRef: this.document,
      windowRef: this.window,
      controlEl: getRequiredElement(this.document, "options-control"),
      buttonEl: getRequiredElement(this.document, "btn-options"),
      menuEl: getRequiredElement(this.document, "options-menu"),
    });
    this.mainResizer = new PanelResizer({
      documentRef: this.document,
      windowRef: this.window,
      containerEl: this.document.querySelector(".main"),
      splitterEl: getRequiredElement(this.document, "main-splitter"),
      primaryEl: this.document.querySelector(".pane-left"),
      secondaryEl: this.document.querySelector(".pane-right"),
      minPrimary: 240,
      minSecondary: 320,
    });
    this.rightResizer = new PanelResizer({
      documentRef: this.document,
      windowRef: this.window,
      containerEl: this.document.querySelector(".right-stack"),
      splitterEl: getRequiredElement(this.document, "right-splitter"),
      primaryEl: this.document.querySelector(".right-top"),
      secondaryEl: this.document.querySelector(".right-bottom"),
      minPrimary: 160,
      minSecondary: 160,
    });

    this.sampleButton = getRequiredElement(this.document, "btn-sample");
    this.clearButton = getRequiredElement(this.document, "btn-clear");
    this.copyMinifiedButton = getRequiredElement(this.document, "btn-copy-min");
    this.expandButton = getRequiredElement(this.document, "btn-expand");
    this.collapseButton = getRequiredElement(this.document, "btn-collapse");
  }

  init() {
    this.bindEvents();
    this.sourceEditor.value = defaultSource;
    this.update();
  }

  bindEvents() {
    this.sourceEditor.bind();
    this.optionsForm.bind();
    this.optionsPopover.bind();
    this.mainResizer.bind();
    this.rightResizer.bind();

    this.sampleButton.addEventListener("click", () => {
      this.sourceEditor.value = defaultSource;
      this.update();
    });

    this.clearButton.addEventListener("click", () => {
      this.sourceEditor.value = "";
      this.update();
    });

    this.copyMinifiedButton.addEventListener("click", () => this.copyMinified());
    this.expandButton.addEventListener("click", () => this.astTreeView.expandAll());
    this.collapseButton.addEventListener("click", () => this.astTreeView.collapseAll());
  }

  async copyMinified() {
    try {
      await this.window.navigator.clipboard.writeText(this.outputView.rootEl.textContent);
      const original = this.copyMinifiedButton.textContent;
      this.copyMinifiedButton.textContent = "Copied!";
      this.window.setTimeout(() => {
        this.copyMinifiedButton.textContent = original;
      }, 1200);
    } catch {
      // Clipboard access may be denied outside secure contexts.
    }
  }

  update() {
    const source = this.sourceEditor.value;
    if (!source.trim()) {
      this.sourceEditor.updateHighlight([]);
      this.outputView.renderEmpty();
      this.astTreeView.renderWelcome("Parsed AST will appear here.");
      return;
    }

    try {
      const result = minify(source, this.optionsForm.value());
      this.sourceEditor.updateHighlight(result.tokens.before);
      this.outputView.renderCode(result.code, result.tokens.after);

      if (result.mode === "tokens") {
        const reason = result.fallback?.message ? ` · ${result.fallback.message}` : "";
        this.outputView.setStatus(
          "warn",
          `Token fallback — ${result.code.length} chars${reason}`,
        );
        this.astTreeView.renderWelcome(
          "Full AST parsing failed. Token fallback output is shown above.",
        );
        return;
      }

      const stats = [
        `${result.code.length} chars`,
        `${result.plan.renames.length} renames`,
        `${result.plan.removedRedundantParens} parens removed`,
        `${result.plan.normalizedLiterals} literals normalized`,
        `${result.plan.foldedConstants} constants folded`,
        `${result.plan.removedUnused} unused removed`,
      ];
      this.outputView.setStatus("ok", "Minified — " + stats.join(" · "));
      this.astTreeView.render(result.ast);
    } catch (error) {
      this.sourceEditor.updateHighlight();
      this.outputView.renderError(error);
      this.astTreeView.renderWelcome("Fix the source to view the AST.");
    }
  }

  scheduleUpdate() {
    this.window.clearTimeout(this.debounceTimer);
    this.debounceTimer = this.window.setTimeout(() => this.update(), 80);
  }
}
