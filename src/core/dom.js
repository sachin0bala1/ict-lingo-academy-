// Escape-by-default HTML templating (CA-M12, PLAN P2-11).
//
//   setHtml(el, html`<p title="${userText}">${userText}</p>`);
//
// * Every ${value} in an html`` template is escaped (& < > " ') unless it is itself the
//   result of html`` or raw(). Arrays are rendered item by item (each item escaped the
//   same way), so lists can be built with .map(x => html`...`).
// * null, undefined and false render as nothing, so `${cond && html`...`}` works.
// * raw(str) marks a string as trusted markup. Use it only for constant markup written
//   in this repository, never for data from saves, files, the network or the curriculum.
// * setHtml() is the only place in src/ allowed to write innerHTML; it refuses plain
//   strings. tests/content/test_lint.py enforces this.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

export class SafeHtml {
  constructor(markup) {
    this.markup = String(markup);
    Object.freeze(this);
  }

  toString() {
    return this.markup;
  }
}

export function isSafeHtml(value) {
  return value instanceof SafeHtml;
}

export function raw(markup) {
  return new SafeHtml(markup);
}

function renderValue(value) {
  if (value === null || value === undefined || value === false) return '';
  if (value instanceof SafeHtml) return value.markup;
  if (Array.isArray(value)) return value.map(renderValue).join('');
  return escapeHtml(value);
}

export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) {
    out += renderValue(values[i]) + strings[i + 1];
  }
  return new SafeHtml(out);
}

// Allow only http(s) links; anything else (javascript:, data:, relative junk) becomes '#'.
export function safeUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '#';
  } catch {
    return '#';
  }
}

export function setHtml(element, content) {
  if (!(content instanceof SafeHtml)) {
    throw new TypeError('setHtml() needs html`` or raw() content, not a plain string');
  }
  element.innerHTML = content.markup;
  return element;
}
