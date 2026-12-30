/* A stand-in DOM for the compact chart script: the tree edits and selectors it uses, without layout or styles. */
export class Element {
  constructor(tagName) {
    this.tagName = tagName; this.attributes = {}; this.children = []; this.text = '';
    this.style = { setProperty() {} };
  }
  get childNodes() { return this.children; }
  get parentNode() { return this.parent; }
  get dataset() {
    return Object.fromEntries(Object.entries(this.attributes).filter(([name]) => name.startsWith('data-'))
      .map(([name, value]) => [name.slice(5), value]));
  }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
  set textContent(text) { this.replaceChildren(); this.text = text; }
  get previousElementSibling() { return this.parent.children[this.parent.children.indexOf(this) - 1] ?? null; }
  get nextElementSibling() { return this.parent.children[this.parent.children.indexOf(this) + 1] ?? null; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  hasAttribute(name) { return name in this.attributes; }
  getBBox() { return { x: 0, y: 0, width: 0, height: 0 }; }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (typeof node === 'string') { this.text += node; continue; }
      node.remove();
      node.parent = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove();
    this.text = '';
    this.append(...nodes);
  }
  before(node) {
    node.remove();
    node.parent = this.parent;
    this.parent.children.splice(this.parent.children.indexOf(this), 0, node);
  }
  cloneNode() {
    const copy = new Element(this.tagName);
    copy.attributes = { ...this.attributes };
    copy.text = this.text;
    copy.append(...this.children.map(child => child.cloneNode()));
    return copy;
  }
  // A list of `tag`, `[name]`, `[name="value"]` or `tag[name]`.
  matches(selector) {
    return selector.split(',').some(part => {
      const [, tag, name, value] = part.trim().match(/^([\w-]+)?(?:\[([\w-]+)(?:="([^"]*)")?\])?$/);
      return (!tag || tag === this.tagName) &&
        (!name || name in this.attributes && (value === undefined || this.attributes[name] === value));
    });
  }
  closest(selector) {
    for (let node = this; node; node = node.parent) if (node.matches(selector)) return node;
    return null;
  }
  querySelectorAll(selector) {
    if (selector.startsWith(':scope > ')) return this.children.filter(child => child.matches(selector.slice(9)));
    return this.children.flatMap(child => [...child.matches(selector) ? [child] : [], ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

// Reads the SVG the reports write: double-quoted attributes and no markup inside attribute values.
export function parseSvg(source) {
  const root = new Element('#root');
  let parent = root;
  const tokens = /<(\/)?([\w:-]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/)?>|([^<]+)/g;
  for (const [, close, tag, attributes, empty, text] of source.replace(/<!--[\s\S]*?-->/g, '').matchAll(tokens)) {
    if (text !== undefined) {
      if (text.trim()) parent.text += text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
    } else if (close) {
      parent = parent.parent;
    } else {
      const node = new Element(tag);
      for (const [, name, value] of attributes.matchAll(/([\w:-]+)="([^"]*)"/g)) node.attributes[name] = value;
      parent.append(node);
      if (!empty) parent = node;
    }
  }
  return root.children[0];
}
