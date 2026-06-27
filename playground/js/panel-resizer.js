const directionAxis = {
  row: {
    clientProperty: "clientX",
    rectProperty: "width",
    ariaOrientation: "vertical",
    decreaseKey: "ArrowLeft",
    increaseKey: "ArrowRight",
  },
  column: {
    clientProperty: "clientY",
    rectProperty: "height",
    ariaOrientation: "horizontal",
    decreaseKey: "ArrowUp",
    increaseKey: "ArrowDown",
  },
};

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export class PanelResizer {
  constructor({
    windowRef = window,
    documentRef = document,
    containerEl,
    splitterEl,
    primaryEl,
    secondaryEl,
    minPrimary = 220,
    minSecondary = 220,
  }) {
    this.window = windowRef;
    this.document = documentRef;
    if (!containerEl || !splitterEl || !primaryEl || !secondaryEl) {
      throw new Error("PanelResizer requires container, splitter, and pane elements.");
    }

    this.containerEl = containerEl;
    this.splitterEl = splitterEl;
    this.primaryEl = primaryEl;
    this.secondaryEl = secondaryEl;
    this.minPrimary = minPrimary;
    this.minSecondary = minSecondary;
    this.sizes = new Map();
    this.drag = undefined;
    this.resizeObserver = undefined;

    this.handlePointerMove = (event) => this.onPointerMove(event);
    this.handlePointerUp = (event) => this.onPointerUp(event);
  }

  bind() {
    this.splitterEl.addEventListener("pointerdown", (event) => {
      this.onPointerDown(event);
    });
    this.splitterEl.addEventListener("keydown", (event) => {
      this.onKeyDown(event);
    });

    if (typeof this.window.ResizeObserver === "function") {
      this.resizeObserver = new this.window.ResizeObserver(() => {
        this.applyCurrentDirection();
      });
      this.resizeObserver.observe(this.containerEl);
    } else {
      this.window.addEventListener("resize", () => this.applyCurrentDirection());
    }

    this.applyCurrentDirection();
  }

  onPointerDown(event) {
    if (event.button !== 0) {
      return;
    }

    const direction = this.currentDirection();
    const axis = directionAxis[direction];
    const startSize = this.primaryEl.getBoundingClientRect()[axis.rectProperty];

    this.drag = {
      pointerId: event.pointerId,
      direction,
      startClient: event[axis.clientProperty],
      startSize,
    };
    this.sizes.set(direction, startSize);
    this.applySize(startSize, direction);

    this.splitterEl.setPointerCapture?.(event.pointerId);
    this.document.body.classList.add("is-resizing");
    this.document.body.dataset.resizeDirection = direction;
    this.splitterEl.classList.add("is-dragging");
    this.window.addEventListener("pointermove", this.handlePointerMove);
    this.window.addEventListener("pointerup", this.handlePointerUp);
    this.window.addEventListener("pointercancel", this.handlePointerUp);
    event.preventDefault();
  }

  onPointerMove(event) {
    if (!this.drag || event.pointerId !== this.drag.pointerId) {
      return;
    }

    const axis = directionAxis[this.drag.direction];
    const delta = event[axis.clientProperty] - this.drag.startClient;
    this.applySize(this.drag.startSize + delta, this.drag.direction);
    event.preventDefault();
  }

  onPointerUp(event) {
    if (!this.drag || event.pointerId !== this.drag.pointerId) {
      return;
    }

    this.splitterEl.releasePointerCapture?.(event.pointerId);
    this.drag = undefined;
    this.document.body.classList.remove("is-resizing");
    delete this.document.body.dataset.resizeDirection;
    this.splitterEl.classList.remove("is-dragging");
    this.window.removeEventListener("pointermove", this.handlePointerMove);
    this.window.removeEventListener("pointerup", this.handlePointerUp);
    this.window.removeEventListener("pointercancel", this.handlePointerUp);
    event.preventDefault();
  }

  onKeyDown(event) {
    const direction = this.currentDirection();
    const axis = directionAxis[direction];
    if (event.key !== axis.decreaseKey && event.key !== axis.increaseKey) {
      return;
    }

    const currentSize =
      this.sizes.get(direction) ??
      this.primaryEl.getBoundingClientRect()[axis.rectProperty];
    const step = event.shiftKey ? 40 : 10;
    const delta = event.key === axis.increaseKey ? step : -step;
    this.applySize(currentSize + delta, direction);
    event.preventDefault();
  }

  applyCurrentDirection() {
    const direction = this.currentDirection();
    this.splitterEl.setAttribute(
      "aria-orientation",
      directionAxis[direction].ariaOrientation,
    );

    const storedSize = this.sizes.get(direction);
    if (typeof storedSize === "number") {
      this.applySize(storedSize, direction);
    } else {
      this.primaryEl.style.flex = "";
      this.secondaryEl.style.flex = "";
      this.splitterEl.removeAttribute("aria-valuenow");
      this.splitterEl.removeAttribute("aria-valuemin");
      this.splitterEl.removeAttribute("aria-valuemax");
    }
  }

  applySize(size, direction) {
    const clamped = this.clampSize(size, direction);
    this.sizes.set(direction, clamped);
    this.primaryEl.style.flex = `0 0 ${clamped}px`;
    this.secondaryEl.style.flex = "1 1 0";
    this.splitterEl.setAttribute("aria-valuenow", String(Math.round(clamped)));
  }

  clampSize(size, direction) {
    const axis = directionAxis[direction];
    const containerSize = this.containerEl.getBoundingClientRect()[axis.rectProperty];
    const splitterSize = this.splitterEl.getBoundingClientRect()[axis.rectProperty];
    const availableSize = Math.max(0, containerSize - splitterSize);
    const minPrimary = Math.min(this.minPrimary, availableSize * 0.8);
    const minSecondary = Math.min(
      this.minSecondary,
      Math.max(0, availableSize - minPrimary),
    );
    const min = Math.round(minPrimary);
    const max = Math.max(min, Math.round(availableSize - minSecondary));

    this.splitterEl.setAttribute("aria-valuemin", String(min));
    this.splitterEl.setAttribute("aria-valuemax", String(max));

    return clamp(Math.round(size), min, max);
  }

  currentDirection() {
    const flexDirection = this.window.getComputedStyle(this.containerEl).flexDirection;
    return flexDirection.startsWith("column") ? "column" : "row";
  }
}
