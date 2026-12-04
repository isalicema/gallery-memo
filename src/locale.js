import { english } from './locale-en.js';

const key = 'gallery-memo-language';
const root = globalThis.document?.documentElement;
const textAttribute = 'data-copy';
const localAttributes = ['aria-label', 'alt', 'placeholder', 'title'];
const selector = [textAttribute, ...localAttributes.map((attribute) => `${textAttribute}-${attribute}`)]
  .map((attribute) => `[${attribute}]`).join(',');

export function escapeHTML(value = '') {
  return String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
}

export function message(source, ...values) {
  return { source, values };
}

export function bilingualCopy(source, translation) {
  return { source, translation };
}

export function rawCopy(raw) {
  return { raw: String(raw ?? '') };
}

export function formatCopy(copy, language = root?.lang || 'zh-CN') {
  if (copy?.raw !== undefined) return String(copy.raw);
  const source = copy?.source ?? String(copy ?? '');
  const values = copy?.values || [];
  const entry = language === 'en' ? (copy?.translation ?? (Object.hasOwn(english, source) ? english[source] : source)) : source;
  return entry.replace(/\{(\d+)(?:\|([^{}|]*)\|([^{}|]*))?\}/g, (match, index, one, other) => {
    if (index >= values.length) return match;
    const value = values[index];
    return one === undefined ? formatCopy(value, language) : (value === 1 ? one : other);
  });
}

export class CopyError extends Error {
  constructor(copy) {
    super(formatCopy(copy, 'zh-CN'));
    this.copy = copy;
  }
}

export function errorCopy(error) {
  if (error?.copy) return error.copy;
  const detail = error?.message;
  return detail && Object.hasOwn(english, detail) ? detail : '操作未完成，请重试。';
}

export function joinCopy(parts, separator) {
  const copies = parts.filter(Boolean);
  const pieces = copies.map((_, index) => `{${index}}`);
  const englishSeparators = { '、': ', ', '；': ' ', '，': ' · ' };
  return { ...message(pieces.join(separator), ...copies), translation: pieces.join(englishSeparators[separator] ?? separator) };
}

function encodeCopy(copy) {
  if (copy == null) return '';
  if (typeof copy === 'string' && !copy.startsWith(':')) return copy;
  return ':' + JSON.stringify(copy);
}

export function copyText(copy) {
  return `<span ${textAttribute}="${escapeHTML(encodeCopy(copy))}">${escapeHTML(formatCopy(copy))}</span>`;
}

export function copyAttribute(attribute, copy) {
  return `${attribute}="${escapeHTML(formatCopy(copy))}" ${textAttribute}-${attribute}="${escapeHTML(encodeCopy(copy))}"`;
}

export function setCopy(element, copy, attribute) {
  const binding = attribute ? `${textAttribute}-${attribute}` : textAttribute;
  const encoded = encodeCopy(copy);
  if (element.getAttribute(binding) !== encoded) element.setAttribute(binding, encoded);
  const text = formatCopy(copy);
  if (attribute) element.setAttribute(attribute, text);
  else if (element.textContent !== text) element.textContent = text;
}

function decodeCopy(value) {
  return value.startsWith(':') ? JSON.parse(value.slice(1)) : value;
}

export function refreshCopy(container = document) {
  for (const element of container.querySelectorAll(selector)) {
    if (element.hasAttribute(textAttribute)) setCopy(element, decodeCopy(element.getAttribute(textAttribute)));
    for (const attribute of localAttributes) {
      const data = element.getAttribute(`${textAttribute}-${attribute}`);
      if (data !== null) setCopy(element, decodeCopy(data), attribute);
    }
  }
}

export function languageSwitch() {
  const label = '界面语言（英语）';
  return `<button class="theme-switch language-switch" type="button" role="switch" ${copyAttribute('aria-label', label)} aria-checked="${root.lang === 'en'}"><span lang="zh-CN" aria-hidden="true">中文</span><span lang="en" aria-hidden="true">English</span></button>`;
}

export function initializeLocale() {
  try {
    if (localStorage.getItem(key) === 'en') root.lang = 'en';
  } catch {
    // language remains available for this page when storage is unavailable
  }
  document.querySelectorAll('[data-language-switch]').forEach((slot) => {
    slot.outerHTML = languageSwitch();
  });
  refreshCopy();
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.language-switch')) return;
    root.lang = root.lang === 'en' ? 'zh-CN' : 'en';
    try {
      localStorage.setItem(key, root.lang);
    } catch {
      // apply to the current page even when the preference cannot be saved
    }
    refreshCopy();
    document.querySelectorAll('.language-switch').forEach((button) => {
      button.setAttribute('aria-checked', String(root.lang === 'en'));
    });
    document.dispatchEvent(new Event('languagechange'));
  });
}
