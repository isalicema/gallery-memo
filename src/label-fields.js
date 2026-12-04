export const DISPLAY_LABEL_FIELDS = [
  ['title', '作品名'], ['artist', '作者'], ['year', '年代'], ['medium', '媒介'],
];
export const SUPPLEMENTAL_LABEL_FIELDS = [['originalTitle', '原始题名'], ['artistEn', '作者外文名']];
export const LABEL_FIELDS = [...DISPLAY_LABEL_FIELDS, ...SUPPLEMENTAL_LABEL_FIELDS];

function normalizedName(value) {
  return String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function distinctLabelName(value, primary) {
  return normalizedName(value) !== normalizedName(primary) ? String(value ?? '').trim() : '';
}

export function applyManualLabelField({ metadata, fieldSources }, field, value) {
  const companion = { title: 'originalTitle', artist: 'artistEn' }[field];
  // Older versions copied OCR results into both fields.
  if (companion && fieldSources[companion] !== 'manual' && (
    fieldSources[companion] === 'ocr' || (metadata[companion] && !distinctLabelName(metadata[companion], metadata[field]))
  )) {
    metadata[companion] = '';
    delete fieldSources[companion];
  }
  metadata[field] = value;
  fieldSources[field] = 'manual';
}

function meaningfulLines(text) {
  return text.split(/\r?\n/)
    .map((line) => line.replace(/[|_]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 1)
    .filter((line) => !/museum|gallery|collection|institute|美术馆|博物馆|馆藏|展览/i.test(line));
}

export function extractLabelFields(text) {
  const lines = meaningfulLines(text);
  const result = {};
  const yearMatch = text.match(/\b((?:19|20)\d{2})(?:\s*[–—-]\s*((?:19|20)?\d{2}))?\b/);
  if (yearMatch) result.year = yearMatch[2] ? `${yearMatch[1]}–${yearMatch[2]}` : yearMatch[1];
  const mediumMatch = text.match(/acrylic(?:\s+on\s+canvas)?|oil\s+on\s+(?:canvas|artist'?s?\s+board)|watercolo(?:u)?r|gouache|pencil|charcoal|ink|lithograph|screenprint/i);
  if (mediumMatch) {
    const medium = mediumMatch[0].toLowerCase();
    if (medium.includes('acrylic')) result.medium = medium.includes('canvas') ? '布面丙烯' : '丙烯';
    else if (medium.includes('artist')) result.medium = '纸板油画';
    else if (medium.includes('oil')) result.medium = '布面油画';
    else if (medium.includes('watercolo')) result.medium = '水彩';
    else if (medium.includes('gouache')) result.medium = '水粉';
    else if (medium.includes('pencil')) result.medium = '铅笔';
    else if (medium.includes('charcoal')) result.medium = '炭笔';
    else if (medium.includes('ink')) result.medium = '水墨';
    else if (medium.includes('lithograph')) result.medium = '石版画';
    else if (medium.includes('screenprint')) result.medium = '丝网版画';
  }
  const candidateLines = lines.filter((line) => {
    if (yearMatch && line.includes(yearMatch[0])) return false;
    if (mediumMatch && line.toLowerCase().includes(mediumMatch[0].toLowerCase())) return false;
    return true;
  });
  if (candidateLines.length) result.artist = candidateLines[0];
  const quotedTitle = text.match(/["“]([^"”]{1,160})["”]/);
  if (quotedTitle) result.title = quotedTitle[1].trim();
  else if (candidateLines.length > 1) result.title = candidateLines[1];
  return result;
}

function isEmptyField(value) {
  return !value || ['Unknown artist', '作者待确认'].includes(value);
}

export function applyOcrFields(group, text) {
  const extracted = extractLabelFields(text);
  group.fieldSources = group.fieldSources || {};
  Object.entries(extracted).forEach(([field, value]) => {
    const manuallyEdited = group.fieldSources[field] === 'manual' || (field === 'artist' && group.artistTouched);
    if (isEmptyField(group.metadata[field]) && !manuallyEdited) {
      group.metadata[field] = value;
      group.fieldSources[field] = 'ocr';
    }
  });
}
