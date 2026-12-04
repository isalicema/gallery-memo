const unknownAuthors = new Set(['unknown artist', 'unknown', '作者待确认', '作者未知', '未知作者', '不详', '—', '-']);

const demoAuthors = [
  { id: 'monet', label: '莫奈', names: ['Claude Monet', '克劳德·莫奈', '莫奈'] },
  { id: 'gogh', label: '梵高', names: ['Vincent van Gogh', '文森特·梵高', '梵高'] },
];

function normalizeAuthor(name) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function knownAuthor(value) {
  return typeof value === 'string' && value.trim() && !unknownAuthors.has(normalizeAuthor(value));
}

export function primaryAuthor({ artist, artistEn, fieldSources }) {
  if (knownAuthor(artist)) return artist.trim();
  return fieldSources?.artist !== 'manual' && knownAuthor(artistEn) ? artistEn.trim() : '';
}

export function alternateAuthor({ artistEn, fieldSources }) {
  return fieldSources?.artistEn !== 'ocr' && knownAuthor(artistEn) ? artistEn.trim() : '';
}

const demoByName = new Map(demoAuthors.flatMap((author) => author.names.map((name) => [normalizeAuthor(name), author])));

export function rankAuthors(works) {
  const translations = new Map();
  for (const work of works) {
    const artist = primaryAuthor(work);
    const artistEn = alternateAuthor(work);
    if (!artist || !artistEn) continue;
    const primary = normalizeAuthor(artist);
    const alternate = normalizeAuthor(artistEn);
    if (primary === alternate) continue;
    if (!translations.has(primary)) translations.set(primary, new Set());
    translations.get(primary).add(alternate);
  }

  const authors = new Map();
  const byWork = new Map();
  for (const work of works) {
    const name = primaryAuthor(work);
    if (!name) continue;
    const primary = normalizeAuthor(name);
    const alternate = normalizeAuthor(alternateAuthor(work));
    const demo = demoByName.get(primary) || demoByName.get(alternate);
    const translationsForName = translations.get(primary);
    const translated = translationsForName?.size === 1 ? [...translationsForName][0] : primary;
    const id = demo?.id || `artist:${alternate && alternate !== primary ? alternate : translated}`;
    const label = demo?.label || name;
    const entry = authors.get(id) || { id, label, count: 0 };
    if (/\p{Script=Han}/u.test(label)) entry.label = label;
    entry.count += 1;
    authors.set(id, entry);
    byWork.set(work, id);
  }

  const top = [...authors.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN')).slice(0, 3);
  return { top, byWork };
}
