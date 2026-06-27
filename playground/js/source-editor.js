export class SourceEditor {
  constructor({ windowRef, sourceEl, highlightEl, highlighter, onChange }) {
    this.window = windowRef;
    this.sourceEl = sourceEl;
    this.highlightEl = highlightEl;
    this.highlighter = highlighter;
    this.onChange = onChange;

    this.handleInput = () => {
      this.updateHighlight();
      this.onChange?.();
    };
    this.handleScroll = () => this.syncHighlightScroll();
    this.handleKeydown = (event) => this.toggleCommentSelection(event);
  }

  bind() {
    this.sourceEl.addEventListener("input", this.handleInput);
    this.sourceEl.addEventListener("scroll", this.handleScroll);
    this.sourceEl.addEventListener("keydown", this.handleKeydown);
  }

  get value() {
    return this.sourceEl.value;
  }

  set value(value) {
    this.sourceEl.value = value;
  }

  updateHighlight(tokens = this.highlighter.safeTokens(this.value)) {
    this.highlighter.setHighlightedCode(this.highlightEl, this.value, tokens);
    this.syncHighlightScroll();
  }

  syncHighlightScroll() {
    this.highlightEl.scrollTop = this.sourceEl.scrollTop;
    this.highlightEl.scrollLeft = this.sourceEl.scrollLeft;
  }

  toggleCommentSelection(event) {
    if (!(event.metaKey || event.ctrlKey) || event.key !== "/") return;

    event.preventDefault();
    const start = this.sourceEl.selectionStart;
    const end = this.sourceEl.selectionEnd;
    const selected = this.value.slice(start, end);
    const lines = selected.split("\n");
    const allCommented = lines.every((line) => line.trimStart().startsWith("//"));
    const newLines = lines.map((line) => {
      if (allCommented) {
        const index = line.indexOf("//");
        return line.slice(0, index) + line.slice(index + 2);
      }
      return "//" + line;
    });
    this.sourceEl.setRangeText(newLines.join("\n"));
    this.updateHighlight();
    this.onChange?.();
  }
}
