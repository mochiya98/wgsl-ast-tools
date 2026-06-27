export class OptionsPopover {
  constructor({ documentRef, windowRef, controlEl, buttonEl, menuEl }) {
    this.document = documentRef;
    this.window = windowRef;
    this.controlEl = controlEl;
    this.buttonEl = buttonEl;
    this.menuEl = menuEl;

    this.handleButtonClick = (event) => {
      event.stopPropagation();
      this.setOpen(this.menuEl.hidden);
    };
    this.stopMenuClickPropagation = (event) => event.stopPropagation();
    this.handleDocumentClick = () => this.setOpen(false);
    this.handleDocumentKeydown = (event) => {
      if (event.key === "Escape") this.setOpen(false);
    };
    this.handleWindowResize = () => {
      if (!this.menuEl.hidden) this.updateMaxHeight();
    };
  }

  bind() {
    this.buttonEl.addEventListener("click", this.handleButtonClick);
    this.menuEl.addEventListener("click", this.stopMenuClickPropagation);
    this.document.addEventListener("click", this.handleDocumentClick);
    this.document.addEventListener("keydown", this.handleDocumentKeydown);
    this.window.addEventListener("resize", this.handleWindowResize);
  }

  updateMaxHeight() {
    const rect = this.buttonEl.getBoundingClientRect();
    const popoverOffset = 0;
    const viewportGap = 12;
    const maxHeight = Math.round(
      Math.max(
        0,
        this.window.innerHeight - rect.bottom - popoverOffset - viewportGap,
      ),
    );
    this.menuEl.style.setProperty("--options-popover-max-height", `${maxHeight}px`);
  }

  setOpen(open) {
    if (open) this.updateMaxHeight();
    this.controlEl.classList.toggle("open", open);
    this.buttonEl.setAttribute("aria-expanded", String(open));
    this.menuEl.hidden = !open;
  }
}
