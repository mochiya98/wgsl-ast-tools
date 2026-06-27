export function getRequiredElement(documentRef, id) {
  const element = documentRef.getElementById(id);
  if (!element) throw new Error(`Missing playground element: #${id}`);
  return element;
}

export function createElement(documentRef, tagName, options = {}) {
  const element = documentRef.createElement(tagName);
  if (options.className) element.className = options.className;
  if (options.textContent !== undefined) element.textContent = options.textContent;
  if (options.attributes) {
    for (const [name, value] of Object.entries(options.attributes)) {
      element.setAttribute(name, value);
    }
  }
  return element;
}

export function appendText(parent, text) {
  if (text) parent.appendChild(parent.ownerDocument.createTextNode(text));
}
