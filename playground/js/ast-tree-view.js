import { appendText, createElement } from "./dom.js";

const HIDDEN_OBJECT_KEYS = new Set([
  "kind",
  "span",
]);

function tokenStartPositionsAreEqual(left, right) {
  if (left === right) return true;
  if (!left || !right) return false;
  const leftStart = left.span?.start;
  const rightStart = right.span?.start;
  if (!leftStart || !rightStart) return false;
  return (
    leftStart.line === rightStart.line &&
    leftStart.column === rightStart.column &&
    leftStart.offset === rightStart.offset
  );
}

export class AstTreeView {
  constructor({ documentRef, rootEl }) {
    this.document = documentRef;
    this.rootEl = rootEl;
  }

  render(module) {
    this.rootEl.replaceChildren(this.renderTreeNode(module, "Module", true));
  }

  renderWelcome(message) {
    const welcome = createElement(this.document, "div", {
      className: "welcome",
      textContent: message,
    });
    this.rootEl.replaceChildren(welcome);
  }

  expandAll() {
    this.rootEl
      .querySelectorAll(".node")
      .forEach((node) => node.classList.add("expanded"));
  }

  collapseAll() {
    this.rootEl
      .querySelectorAll(".node")
      .forEach((node) => node.classList.remove("expanded"));
  }

  formatSpan(span) {
    if (!span) return "";
    const start = `${span.start.line}:${span.start.column}`;
    const end = `${span.end.line}:${span.end.column}`;
    return `${start}–${end}`;
  }

  renderValue(value) {
    if (value === null) return { text: "null", cls: "bool" };
    if (typeof value === "undefined") {
      return { text: "undefined", cls: "bool" };
    }
    if (typeof value === "boolean") return { text: String(value), cls: "bool" };
    if (typeof value === "number")
      return { text: String(value), cls: "number" };
    if (typeof value === "string")
      return { text: JSON.stringify(value), cls: "string" };
    return null;
  }

  summarizeNode(node) {
    const parts = [];
    if (node && typeof node === "object") {
      if ("name" in node && typeof node.name === "string") {
        parts.push(["name", node.name]);
      }
      if ("literalKind" in node) parts.push(["literalKind", node.literalKind]);
      if ("value" in node && typeof node.value === "string") {
        parts.push(["value", node.value]);
      }
      if ("op" in node && typeof node.op === "string")
        parts.push(["op", node.op]);
      if ("member" in node && typeof node.member === "string") {
        parts.push(["member", node.member]);
      }
      if ("addressSpace" in node && typeof node.addressSpace === "string") {
        parts.push(["addressSpace", node.addressSpace]);
      }
      if ("accessMode" in node && typeof node.accessMode === "string") {
        parts.push(["accessMode", node.accessMode]);
      }
      if ("severity" in node && typeof node.severity === "string") {
        parts.push(["severity", node.severity]);
      }
      if ("rule" in node && typeof node.rule === "string") {
        parts.push(["rule", node.rule]);
      }
    }
    return parts;
  }

  createNodeHeader(node, keyName) {
    const header = createElement(this.document, "div", {
      className: "node-header",
    });
    const kind = node && node.kind ? String(node.kind) : keyName || "Object";
    header.appendChild(
      createElement(this.document, "span", {
        className: "kind",
        textContent: kind,
      }),
    );

    for (const [key, value] of this.summarizeNode(node)) {
      const rendered = this.renderValue(value);
      header.appendChild(this.createPropertySummary(key, rendered));
    }

    if (node && node.span) {
      header.appendChild(
        createElement(this.document, "span", {
          className: "span",
          textContent: this.formatSpan(node.span),
        }),
      );
    }

    header.addEventListener("click", (event) => {
      event.stopPropagation();
      header.parentElement?.classList.toggle("expanded");
    });

    return header;
  }

  createPropertySummary(key, rendered) {
    const item = createElement(this.document, "span");
    this.appendPropertyValue(item, key, rendered);
    return item;
  }

  appendPropertyValue(parent, key, rendered) {
    if (key !== null && key !== undefined) {
      parent.appendChild(
        createElement(this.document, "span", {
          className: "prop-key",
          textContent: `${key}:`,
        }),
      );
      appendText(parent, " ");
    }
    parent.appendChild(
      createElement(this.document, "span", {
        className: rendered.cls ? `prop-value ${rendered.cls}` : "prop-value",
        textContent: rendered.text,
      }),
    );
  }

  renderTreeNode(value, keyName = null, defaultExpanded = false) {
    if (value === null || typeof value !== "object") {
      const rendered = this.renderValue(value);
      const line = createElement(this.document, "div", {
        className: "leaf-line",
      });
      this.appendPropertyValue(line, keyName, rendered);
      return line;
    }

    if (Array.isArray(value)) {
      return this.renderArrayNode(value, keyName, defaultExpanded);
    }

    return this.renderObjectNode(value, keyName, defaultExpanded);
  }

  renderArrayNode(value, keyName, defaultExpanded) {
    if (value.length === 0) {
      const line = createElement(this.document, "div", {
        className: "leaf-line",
      });
      this.appendPropertyValue(line, keyName, { text: "[]" });
      return line;
    }

    const container = this.createNodeContainer(defaultExpanded);
    const header = this.createArrayHeader(
      keyName || "Array",
      value.length,
      container,
    );
    container.appendChild(header);

    const children = createElement(this.document, "div", {
      className: "node-children",
    });
    value.forEach((item, index) => {
      children.appendChild(this.renderTreeNode(item, String(index), false));
    });
    container.appendChild(children);
    return container;
  }

  renderObjectNode(value, keyName, defaultExpanded) {
    const container = this.createNodeContainer(defaultExpanded);
    container.appendChild(this.createNodeHeader(value, keyName));

    const children = createElement(this.document, "div", {
      className: "node-children",
    });
    for (const key of this.getOrderedObjectKeys(value)) {
      children.appendChild(this.renderTreeNode(value[key], key, false));
    }

    if (children.children.length === 0) container.classList.add("leaf");
    container.appendChild(children);
    return container;
  }

  getOrderedObjectKeys(value) {
    const keys = Object.keys(value)
      .filter((key) => !this.isHiddenObjectKey(value, key))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    const branchKeys = [];
    const leafKeys = [];
    for (const key of keys) {
      (this.isLeafValue(value[key]) ? leafKeys : branchKeys).push(key);
    }
    return branchKeys.concat(leafKeys);
  }

  isHiddenObjectKey(value, key) {
    if (HIDDEN_OBJECT_KEYS.has(key)) return true;
    if (
      key === "spanTokenEnd" &&
      tokenStartPositionsAreEqual(value.spanTokenStart, value.spanTokenEnd)
    ) {
      return true;
    }
    return false;
  }

  isLeafValue(value) {
    if (value === null || typeof value !== "object") return true;
    if (Array.isArray(value)) return value.length === 0;
    return Object.keys(value).every((key) => this.isHiddenObjectKey(value, key));
  }

  createNodeContainer(defaultExpanded) {
    return createElement(this.document, "div", {
      className: "node" + (defaultExpanded ? " expanded" : ""),
    });
  }

  createArrayHeader(label, length, container) {
    const header = createElement(this.document, "div", {
      className: "node-header",
    });
    header.appendChild(
      createElement(this.document, "span", {
        className: "kind",
        textContent: label,
      }),
    );
    appendText(header, " ");
    header.appendChild(
      createElement(this.document, "span", {
        className: "span",
        textContent: `[${length}]`,
      }),
    );
    header.addEventListener("click", (event) => {
      event.stopPropagation();
      container.classList.toggle("expanded");
    });
    return header;
  }
}
