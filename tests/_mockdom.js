// Minimal DOM shim for UI tests. Enough to assert that user-supplied text
// lands in textContent and never spawns an element via innerHTML.

export function makeDoc() {
  return {
    createElement(tag) { return makeEl(tag); },
    createTextNode(text) { return makeText(text); },
  };
}

function makeText(text) {
  return { nodeType: 3, textContent: String(text), parentNode: null };
}

const STATIC_TAGS = new Set([
  'option', 'br', 'img', 'script', 'iframe', 'svg', 'input', 'label',
  'div', 'span', 'ul', 'li', 'td', 'tr', 'th', 'thead', 'tbody', 'table',
  'button', 'select', 'a', 'h1', 'h2', 'h3', 'p', 'main', 'section',
  'header', 'footer', 'details', 'summary', 'details',
]);

function makeEl(tag) {
  const el = {
    tagName: tag.toUpperCase(),
    nodeType: 1,
    children: [],
    childNodes: [],
    attributes: {},
    _value: '',
    get value() { return this._value; },
    set value(v) { this._value = String(v); },
    _className: '',
    get className() { return this._className; },
    set className(c) { this._className = String(c); },
    hidden: false,
    style: {},
    get textContent() {
      return this.childNodes
        .map(c => c.nodeType === 3 ? c.textContent : c.textContent)
        .join('');
    },
    set textContent(text) {
      this.children = [];
      this.childNodes = [makeText(text)];
      this.childNodes[0].parentNode = this;
    },
    appendChild(child) {
      if (child.nodeType === 1) this.children.push(child);
      this.childNodes.push(child);
      child.parentNode = this;
      return child;
    },
    setAttribute(key, value) { this.attributes[key] = String(value); },
    getAttribute(key) { return this.attributes[key] ?? null; },
    removeAttribute(key) { delete this.attributes[key]; },
    set innerHTML(html) {
      // Crude tag detector — fine for XSS smoke-tests: any <tagname> in the
      // string becomes a child element so querySelectorAll('script') finds it.
      this.children = [];
      this.childNodes = [];
      const text = String(html);
      const tagRe = /<\s*([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g;
      let m;
      while ((m = tagRe.exec(text)) !== null) {
        const t = m[1].toLowerCase();
        if (STATIC_TAGS.has(t)) {
          const child = makeEl(t);
          this.appendChild(child);
        }
      }
    },
    get innerHTML() { return ''; },
    querySelectorAll(sel) {
      const results = [];
      const want = sel.toLowerCase();
      const walk = (node) => {
        if (node.nodeType !== 1) return;
        for (const c of node.children) {
          if (c.tagName.toLowerCase() === want) results.push(c);
          walk(c);
        }
      };
      walk(this);
      return results;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    addEventListener() {},
    removeEventListener() {},
    classList: null,
  };
  el.classList = makeClassList(el);
  return el;
}

function makeClassList(_el) {
  const set = new Set();
  return {
    add(...c) { for (const x of c) set.add(x); },
    remove(...c) { for (const x of c) set.delete(x); },
    contains(c) { return set.has(c); },
    toggle(c) { if (set.has(c)) { set.delete(c); return false; } set.add(c); return true; },
  };
}

// Walk a node, return every descendant element (and the node itself if it's one).
export function allElements(node) {
  const out = [];
  const walk = (n) => {
    if (n.nodeType === 1) {
      out.push(n);
      for (const c of n.children) walk(c);
    }
  };
  walk(node);
  return out;
}

// Concatenate all text-node contents in the subtree.
export function allText(node) {
  const parts = [];
  const walk = (n) => {
    if (n.nodeType === 3) { parts.push(n.textContent); return; }
    for (const c of n.childNodes) walk(c);
  };
  walk(node);
  return parts.join('');
}
