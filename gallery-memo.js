import { loadAppState, saveAppState } from './src/persistence.js';
import { alternateAuthor, knownAuthor, primaryAuthor, rankAuthors } from './src/author-filters.js';
import { clonePoints, detectArtworkFrames, isOrderedQuad } from './src/boundary-detection.js';
import { isImageCandidate, preparePhoto } from './src/photo-import.js';
import { generateThumbnail } from './src/image-pipeline.js';
import { recognizeLabel } from './src/local-ocr.js';
import { applyManualLabelField, applyOcrFields, distinctLabelName, DISPLAY_LABEL_FIELDS, LABEL_FIELDS, SUPPLEMENTAL_LABEL_FIELDS } from './src/label-fields.js';
import { createBackup, readBackup, restoreBackup } from './src/backup.js';
import { analyzePhoto } from './src/visual-analysis.js';
import { createVisualPlan } from './src/visual-features.js';
import { estimateStorage, reclaimUnusedAssets, registerLibraryTab, scanUnusedAssets } from './src/storage-maintenance.js';

import { CopyError, bilingualCopy, copyAttribute, copyText, errorCopy, escapeHTML, formatCopy, initializeLocale, joinCopy, languageSwitch, message, rawCopy, setCopy } from './src/locale.js';

initializeLocale();

const ASSETS = './assets/';
const PAGE_SIZE = 100;
const LOAD_BATCH = 24;
const ROLE_LABELS = { subject: '作品主体', context: '现场环境', label: '展签', extra: '补充照片', unassigned: '待指定' };
const ROLE_SHORT_LABELS = { subject: '主体', context: '环境', label: '展签', extra: '补充照片' };
const DEMO_METADATA = {
  water: { title: '睡莲', originalTitle: 'Water Lilies', artist: '克劳德·莫奈', artistEn: 'Claude Monet', year: '1906', medium: '布面油画' },
  bedroom: { title: '在阿尔勒的卧室', originalTitle: 'The Bedroom in Arles', artist: '文森特·梵高', artistEn: 'Vincent van Gogh', year: '1889', medium: '布面油画' },
  cliff: { title: '普尔维尔的悬崖漫步', originalTitle: 'Cliff Walk at Pourville', artist: '克劳德·莫奈', artistEn: 'Claude Monet', year: '1882', medium: '布面油画' },
  wheat: { title: '麦垛：日落，雪景', originalTitle: 'Stacks of Wheat', artist: '克劳德·莫奈', artistEn: 'Claude Monet', year: '1890–91', medium: '布面油画' },
};

const seedWorks = [
  { id: 'W-001', ...DEMO_METADATA.bedroom, image: `${ASSETS}the-bedroom.jpg`, sourceCount: 3, status: '展签确认' },
  { id: 'W-002', ...DEMO_METADATA.water, image: `${ASSETS}water-lilies.jpg`, sourceCount: 3, status: '展签确认' },
  { id: 'W-003', title: '自画像', originalTitle: 'Self-Portrait', artist: '文森特·梵高', artistEn: 'Vincent van Gogh', year: '1887', medium: '纸板油画', image: `${ASSETS}self-portrait.jpg`, sourceCount: 2, status: '展签确认' },
  { id: 'W-004', ...DEMO_METADATA.cliff, image: `${ASSETS}cliff-walk.jpg`, sourceCount: 1, status: '用户填写' },
  { id: 'W-005', title: '睡莲与日本桥', originalTitle: 'Water Lilies and Japanese Bridge', artist: '克劳德·莫奈', artistEn: 'Claude Monet', year: '1897–99', medium: '布面油画', image: `${ASSETS}japanese-bridge.jpg`, sourceCount: 3, status: '展签确认' },
  { id: 'W-006', ...DEMO_METADATA.wheat, image: `${ASSETS}stacks-of-wheat.jpg`, sourceCount: 2, status: '展签确认' },
];

const state = {
  view: 'library',
  works: seedWorks.map((work) => ({ ...work })),
  groups: [],
  activeGroupId: null,
  activePhotoId: null,
  selectedGroups: new Set(),
  selectedPhotos: new Set(),
  lastSelectedPhoto: null,
  filter: 'all',
  density: 3,
  page: 0,
  visibleCount: 30,
  detailWorkId: null,
  detailTab: 'work',
  editingLabel: false,
  detailEvidencePhotoId: null,
  evidenceZoom: false,
  editingWorkId: null,
  zen: false,
  correction: null,
  inspectorPreview: 'original',
  saveReview: false,
  shareLabelSource: null,
  shareLabelTargets: new Set(),
  contextPhoto: null,
  ocrLanguage: 'eng+hye',
  tonalDraft: null,
  tonalDirty: false,
  visualMerges: [],
  visualStats: createVisualStats(),
  visualAnalyzedAt: null,
};

const $ = (selector) => document.querySelector(selector);
const mainContent = $('#mainContent');
const libraryView = $('#libraryView');
const organizerView = $('#organizerView');
const artworkGrid = $('#artworkGrid');
const groupsList = $('#groupsList');
const inspector = $('#inspector');
const detailDialog = $('#detailDialog');
const evidenceDialog = $('#evidenceDialog');
const shareLabelDialog = $('#shareLabelDialog');
const correctionDialog = $('#correctionDialog');
const backupDialog = $('#backupDialog');
const storageDialog = $('#storageDialog');
const correctionStage = $('#correctionStage');
const correctionImage = $('#correctionImage');
const correctionHandles = [...correctionStage.querySelectorAll('.corner-handle')];
const correctionHint = $('#correctionHint');
const defaultCorrectionHint = correctionHint.dataset.copy;
const labelRecognitionProgress = new WeakMap();
const labelRecognitionErrors = new WeakMap();
let toastTimer;
let demoGroupsPromise;
let dragCorner = null;
let modalLocks = 0;
let masonryFrame = null;
let longPressTimer = null;
let longPressOrigin = null;
let suppressPhotoClickUntil = 0;
let saveTimer = null;
let saveRevision = 0;
let savedRevision = 0;
let persistenceReady = false;
let restoration;
let backupController = null;
let pendingBackup = null;
let backupBusy = false;
let replacingLibrary = false;
let savingDetailLabel = false;
let storageBusy = false;
let inspectedAssets = [];
let visualBusy = false;

function seedFor(work) {
  return seedWorks.find((seed) => seed.id === work.id && (seed.image === work.image
    || (!work.evidence?.length && seed.originalTitle === work.originalTitle && seed.artistEn === work.artistEn
      && seed.year === work.year)));
}

function displayTitle(work) {
  const seed = seedFor(work);
  if (seed && seed.title === work.title && work.fieldSources?.title !== 'manual') {
    return bilingualCopy(work.title, seed.originalTitle);
  }
  if (!work.fieldSources?.title && /^未命名作品(?: \d+)?$/u.test(work.title)) {
    const number = work.title.split(' ')[1];
    return number ? message('未命名作品 {0}', number) : '未命名作品';
  }
  return work.title ? rawCopy(work.title) : '未命名作品';
}

function displayArtist(work) {
  const artist = primaryAuthor(work);
  const seed = seedFor(work);
  if (seed && seed.artist === artist && work.fieldSources?.artist !== 'manual') return bilingualCopy(seed.artist, seed.artistEn);
  return artist ? rawCopy(artist) : '作者待确认';
}

function visualReason(reason) {
  // Existing drafts store the Chinese reason. Interpret only the app's known formats.
  const geometry = /^几何一致对应 (\d+) 点 · 画面覆盖 (\d+)%$/u.exec(reason);
  if (geometry) return message('几何一致对应 {0} 点 · 画面覆盖 {1}%', geometry[1], geometry[2]);
  const similarity = /^颜色 (\d+)% · 结构 (\d+)%$/u.exec(reason);
  if (similarity) return message('颜色 {0}% · 结构 {1}%', similarity[1], similarity[2]);
  return reason;
}

function ocrErrorCopy(error) {
  if (typeof error !== 'string') return error;
  const legacy = /^识别失败：(.*)，可调整区域后重试。$/su.exec(error);
  return legacy ? message('识别失败：{0}，可调整区域后重试。', legacy[1]) : error;
}

function labelFieldValues(metadata, fieldSources = metadata.fieldSources) {
  const authors = { artist: metadata.artist, artistEn: metadata.artistEn, fieldSources };
  const artist = primaryAuthor(authors);
  return {
    title: metadata.title,
    artist,
    year: metadata.year,
    medium: metadata.medium,
    originalTitle: fieldSources?.originalTitle === 'ocr' ? '' : distinctLabelName(metadata.originalTitle, metadata.title),
    artistEn: distinctLabelName(alternateAuthor(authors), artist),
  };
}

function showToast(message) {
  const toast = $('#toast');
  setCopy(toast, message);
  toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 2600);
}

function setSaveStatus(message, isError = false) {
  const status = $('#saveStatus');
  setCopy(status, message);
  status.classList.toggle('is-error', isError);
}

async function flushPersistence() {
  if (!persistenceReady || replacingLibrary || saveRevision === savedRevision) return;
  clearTimeout(saveTimer);
  const revision = saveRevision;
  setSaveStatus('正在保存到本地…');
  try {
    await saveAppState(state);
    savedRevision = revision;
    if (revision === saveRevision) setSaveStatus('已保存到此浏览器');
    return revision === saveRevision;
  } catch (error) {
    if (revision === saveRevision) {
      setSaveStatus('本地保存失败 · 请导出备份', true);
      showToast('本地保存失败 · 请导出备份');
    }
    console.error('保存本地作品库失败', error);
  }
}

function schedulePersistence() {
  if (!persistenceReady) return;
  saveRevision += 1;
  clearTimeout(saveTimer);
  setSaveStatus('有待保存的修改');
  saveTimer = setTimeout(flushPersistence, 300);
}

function applyPersistedState(persisted) {
  state.works = persisted.works;
  state.groups = persisted.groups;
  state.activeGroupId = persisted.meta?.activeGroupId || persisted.groups[0]?.id || null;
  state.activePhotoId = persisted.meta?.activePhotoId || persisted.groups[0]?.photos[0]?.id || null;
  const restoredGroup = state.groups.find((group) => group.id === state.activeGroupId);
  const restoredPhoto = restoredGroup?.photos.find((photo) => photo.id === state.activePhotoId);
  state.inspectorPreview = restoredPhoto?.role === 'subject' && restoredGroup.corrected && restoredGroup.correctedSrc ? 'corrected' : 'original';
  state.editingWorkId = persisted.meta?.editingWorkId || null;
  state.filter = persisted.meta?.filter || 'all';
  state.density = persisted.meta?.density || 3;
  state.page = persisted.meta?.page || 0;
  state.visibleCount = persisted.meta?.visibleCount || 30;
  state.selectedGroups.clear();
  state.selectedPhotos.clear();
  state.lastSelectedPhoto = null;
  state.tonalDraft = null;
  state.tonalDirty = false;
  state.visualMerges = persisted.meta?.visualMerges || [];
  state.visualStats = { ...createVisualStats(), ...persisted.meta?.visualStats };
  state.visualAnalyzedAt = persisted.meta?.visualAnalyzedAt || null;
  document.querySelectorAll('[data-density]').forEach((button) => button.classList.toggle('is-active', Number(button.dataset.density) === state.density));
  renderLibrary();
  if (state.view === 'organizer') renderOrganizer();
}

async function restorePersistentState() {
  try {
    await registerLibraryTab();
    const persisted = await loadAppState({
      onInterruptedWrite: () => showToast('上次保存中断，已回到最近一次成功保存的状态'),
    });
    if (persisted) applyPersistedState(persisted);
    persistenceReady = true;
    setSaveStatus('已保存到此浏览器');
  } catch (error) {
    setSaveStatus('本地存储不可用 · 当前为临时状态', true);
    console.error('恢复本地作品库失败', error);
  }
}

function lockBackground() {
  modalLocks += 1;
  document.documentElement.classList.add('modal-open');
  document.body.classList.add('modal-open');
}

function unlockBackground() {
  modalLocks = Math.max(0, modalLocks - 1);
  if (!modalLocks) {
    document.documentElement.classList.remove('modal-open');
    document.body.classList.remove('modal-open');
  }
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

function addPhotoGrain(context, width, height, seed) {
  let value = seed + 17;
  for (let index = 0; index < 1300; index += 1) {
    value = (value * 16807) % 2147483647;
    const x = value % width;
    value = (value * 16807) % 2147483647;
    const y = value % height;
    context.fillStyle = index % 2 ? 'rgba(255,255,255,.025)' : 'rgba(30,25,20,.025)';
    context.fillRect(x, y, 1.4, 1.4);
  }
}

function createSubjectPhoto(image, work, index) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 900;
  const context = canvas.getContext('2d');
  const wall = context.createLinearGradient(0, 0, 1200, 900);
  wall.addColorStop(0, '#c7c0b3');
  wall.addColorStop(1, '#aaa397');
  context.fillStyle = wall;
  context.fillRect(0, 0, 1200, 900);
  context.fillStyle = '#8e887e';
  context.fillRect(0, 820, 1200, 80);
  context.fillStyle = '#b7b0a4';
  context.fillRect(0, 813, 1200, 8);

  let width = index % 2 ? 690 : 730;
  let height = width * image.naturalHeight / image.naturalWidth;
  if (height > 620) {
    height = 620;
    width = height * image.naturalWidth / image.naturalHeight;
  }
  context.save();
  context.translate(590, 425);
  context.rotate((-3.2 + index * 1.1) * Math.PI / 180);
  context.transform(1, 0.025, -0.055 + index * 0.008, 1, 0, 0);
  context.shadowColor = 'rgba(25,22,18,.32)';
  context.shadowBlur = 28;
  context.shadowOffsetY = 16;
  context.fillStyle = '#51483a';
  context.fillRect(-width / 2 - 13, -height / 2 - 13, width + 26, height + 26);
  context.shadowColor = 'transparent';
  context.drawImage(image, -width / 2, -height / 2, width, height);
  const matrix = context.getTransform();
  const localPoints = [
    [-width / 2, -height / 2],
    [width / 2, -height / 2],
    [width / 2, height / 2],
    [-width / 2, height / 2],
  ];
  const projectPoints = (sourcePoints) => sourcePoints.map(([x, y]) => {
    const point = matrix.transformPoint(new DOMPoint(x, y));
    return { x: point.x / 12, y: point.y / 9 };
  });
  const points = projectPoints(localPoints);
  const framePoints = projectPoints(localPoints.map(([x, y]) => [x + Math.sign(x) * 13, y + Math.sign(y) * 13]));
  context.restore();
  addPhotoGrain(context, 1200, 900, index + 2);
  return { src: canvas.toDataURL('image/jpeg', .91), points, framePoints };
}

function createContextPhoto(image, work, index) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 900;
  const context = canvas.getContext('2d');
  context.fillStyle = index % 2 ? '#b9b4aa' : '#c4bfb5';
  context.fillRect(0, 0, 1200, 900);
  context.fillStyle = '#a29d93';
  context.fillRect(0, 790, 1200, 110);
  let width = 515;
  let height = width * image.naturalHeight / image.naturalWidth;
  if (height > 490) {
    height = 490;
    width = height * image.naturalWidth / image.naturalHeight;
  }
  context.save();
  context.translate(115, 150);
  context.rotate(-.012);
  context.shadowColor = 'rgba(30,25,20,.2)';
  context.shadowBlur = 18;
  context.shadowOffsetY = 12;
  context.fillStyle = '#4a443a';
  context.fillRect(-10, -10, width + 20, height + 20);
  context.shadowColor = 'transparent';
  context.drawImage(image, 0, 0, width, height);
  context.restore();
  context.fillStyle = '#e6e2d7';
  context.fillRect(765, 350, 245, 178);
  context.fillStyle = '#393c38';
  context.font = '18px Georgia';
  context.fillText(work.artistEn, 790, 392);
  context.font = 'italic 24px Georgia';
  context.fillText(work.originalTitle, 790, 435, 195);
  context.font = '15px Georgia';
  context.fillText(work.year, 790, 478);
  context.fillStyle = '#454a45';
  context.beginPath();
  context.ellipse(1080, 680, 54, 145, -.1, 0, Math.PI * 2);
  context.fill();
  context.beginPath();
  context.arc(1075, 490, 43, 0, Math.PI * 2);
  context.fill();
  addPhotoGrain(context, 1200, 900, index + 29);
  return canvas.toDataURL('image/jpeg', .9);
}

function createLabelPhoto(work, index) {
  const canvas = document.createElement('canvas');
  canvas.width = 1100;
  canvas.height = 780;
  const context = canvas.getContext('2d');
  context.fillStyle = index % 2 ? '#5a5952' : '#65635b';
  context.fillRect(0, 0, 1100, 780);
  context.save();
  context.translate(550, 390);
  context.rotate((index % 2 ? -2.4 : 1.8) * Math.PI / 180);
  context.shadowColor = 'rgba(0,0,0,.25)';
  context.shadowBlur = 25;
  context.fillStyle = '#e8e5dc';
  context.fillRect(-410, -245, 820, 490);
  context.shadowColor = 'transparent';
  context.fillStyle = '#76766f';
  context.font = '16px Arial';
  context.fillText('THE ART INSTITUTE OF CHICAGO', -350, -180);
  context.fillStyle = '#2d322f';
  context.font = '30px Georgia';
  context.fillText(work.artistEn, -350, -105);
  context.font = 'italic 42px Georgia';
  context.fillText(work.originalTitle, -350, -30, 700);
  context.font = '25px Georgia';
  context.fillText(work.year, -350, 32);
  context.fillStyle = '#6b6d67';
  context.font = '19px Georgia';
  context.fillText(work.medium === '布面油画' ? 'Oil on canvas' : 'Oil on artist board', -350, 83);
  context.fillRect(-350, 127, 700, 1);
  context.font = '15px Georgia';
  context.fillText('Gallery collection · Public domain', -350, 170);
  context.restore();
  addPhotoGrain(context, 1100, 780, index + 51);
  return canvas.toDataURL('image/jpeg', .91);
}

async function buildDemoGroups() {
  const definitions = [
    { id: 'A–01', key: 'water', image: `${ASSETS}water-lilies.jpg`, times: ['14:32:08', '14:32:41', '14:33:16'], roles: ['subject', 'context', 'label'] },
    { id: 'A–02', key: 'bedroom', image: `${ASSETS}the-bedroom.jpg`, times: ['14:41:03', '14:41:50', '14:42:12'], roles: ['subject', 'context', 'label'] },
    { id: 'A–03', key: 'cliff', image: `${ASSETS}cliff-walk.jpg`, times: ['15:06:22'], roles: ['subject'] },
    { id: 'A–04', key: 'wheat', image: `${ASSETS}stacks-of-wheat.jpg`, times: ['15:18:04', '15:18:45'], roles: ['subject', 'label'] },
  ];
  const groups = [];
  for (let groupIndex = 0; groupIndex < definitions.length; groupIndex += 1) {
    const definition = definitions[groupIndex];
    const work = DEMO_METADATA[definition.key];
    const image = await loadImage(definition.image);
    const photos = [];
    for (let photoIndex = 0; photoIndex < definition.roles.length; photoIndex += 1) {
      const role = definition.roles[photoIndex];
      let generated;
      if (role === 'subject') generated = createSubjectPhoto(image, work, groupIndex);
      if (role === 'context') generated = { src: createContextPhoto(image, work, groupIndex) };
      if (role === 'label') generated = { src: createLabelPhoto(work, groupIndex) };
      photos.push({
        id: `${definition.id}-P${photoIndex + 1}`,
        role,
        src: generated.src,
        points: generated.points || null,
        framePoints: generated.framePoints || null,
        hasLabel: false,
        time: definition.times[photoIndex],
      });
    }
    groups.push({ id: definition.id, photos, metadata: { ...work }, ocrDone: false, corrected: false, correctedSrc: null });
  }
  const evidenceByWork = { 'W-001': groups[1], 'W-002': groups[0], 'W-004': groups[2], 'W-006': groups[3] };
  Object.entries(evidenceByWork).forEach(([workId, group]) => {
    const work = state.works.find((item) => item.id === workId);
    if (work) work.evidence = group.photos;
  });
  return groups;
}

async function ensureDemoGroups() {
  if (!demoGroupsPromise) demoGroupsPromise = buildDemoGroups();
  state.groups = await demoGroupsPromise;
  if (!state.activeGroupId || !state.groups.some((group) => group.id === state.activeGroupId)) {
    state.activeGroupId = state.groups[0]?.id || null;
    state.activePhotoId = state.groups[0]?.photos[0]?.id || null;
  }
}

function renderAuthorFilters(topAuthors) {
  const filters = [{ id: 'all', label: '全部' }, ...topAuthors];
  if (!filters.some(({ id }) => id === state.filter)) {
    state.filter = 'all';
    state.page = 0;
    state.visibleCount = 30;
  }
  const bar = $('#authorFilters');
  const current = [...bar.children];
  if (current.length !== filters.length || filters.some(({ id, label }, index) => current[index].dataset.filter !== id
    || current[index].textContent !== formatCopy(['all', 'monet', 'gogh'].includes(id) ? label : rawCopy(label)))) {
    bar.innerHTML = filters.map(({ id, label }) => {
      const copy = ['all', 'monet', 'gogh'].includes(id) ? label : rawCopy(label);
      return `<button type="button" data-filter="${escapeHTML(id)}" ${copyAttribute('title', copy)}>${copyText(copy)}</button>`;
    }).join('');
  }
  for (const button of bar.children) {
    const active = button.dataset.filter === state.filter;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function getFilteredWorks(byWork) {
  const query = $('#searchInput').value.trim().toLowerCase();
  const authors = state.filter === 'all' ? null : byWork || rankAuthors(state.works).byWork;
  return state.works.filter((work) => {
    if (authors && authors.get(work) !== state.filter) return false;
    if (!query) return true;
    const { title, originalTitle, artist, artistEn } = labelFieldValues(work);
    return `${title} ${originalTitle} ${artist} ${artistEn} ${formatCopy(displayTitle(work), 'en')} ${formatCopy(displayArtist(work), 'en')}`.toLowerCase().includes(query);
  });
}

function originalPhotoKey(photo) {
  return photo.originalAssetId || photo.originalSrc;
}

function collectionOriginals(works) {
  const originals = new Map();
  for (const work of works) {
    for (const photo of work.evidence || []) {
      const source = originalPhotoKey(photo);
      if (source) originals.set(source, photo);
    }
  }
  return originals;
}

function captureDateRange(photos) {
  const dates = [...photos]
    .filter((photo) => photo.captureTimeSource === 'exif' && Number.isFinite(photo.capturedAt))
    .map((photo) => new Date(photo.capturedAt).toLocaleDateString('sv-SE').replaceAll('-', '.'))
    .sort();
  return dates[0] === dates.at(-1) ? dates[0] || '' : `${dates[0]} — ${dates.at(-1)}`;
}

function renderMuseumCollection() {
  const originals = collectionOriginals(state.works);
  const hasOnlyDemoWorks = state.works.length > 0 && state.works.every((work) => seedFor(work));
  setCopy($('#museumCollectionTitle'), hasOnlyDemoWorks ? '欧洲绘画 · 演示收藏' : '个人收藏');
  $('#museumCollectionDate').textContent = captureDateRange(originals.values());
  $('#museumPhotoCount').textContent = originals.size;
  setCopy($('#collectionPhotosLabel'), message('张现场原片', originals.size));
}

function artworkCard(work, index) {
  const originals = collectionOriginals([work]).size;
  const title = displayTitle(work);
  return `<article class="artwork-card" style="--i:${index % 12}">
    <button class="artwork-open" data-work-id="${work.id}" ${copyAttribute("aria-label", message("查看{0}", title))}>
      <div class="artwork-image-wrap">
        <span class="artwork-index">${work.id}</span>
        <img src="${work.thumbnail || work.image}" ${copyAttribute('alt', title)} loading="lazy">
        <span class="artwork-source-count retro-copy">${copyText(message("{0} 张现场证据", work.sourceCount))}</span>
        ${originals ? `<span class="artwork-source-count museum-copy">${copyText(message("{0} 张现场原片", originals))}</span>` : ''}
      </div>
      <div class="artwork-meta">
        <h2 class="artwork-title">${copyText(title)}</h2>
        <p class="artwork-artist">${copyText(displayArtist(work))}</p>
        <span class="artwork-year">${escapeHTML(work.year)}</span>
      </div>
    </button>
  </article>`;
}

function queueMasonryLayout() {
  cancelAnimationFrame(masonryFrame);
  masonryFrame = requestAnimationFrame(() => {
    if (state.density !== 2 || state.view !== 'library') return;
    const rowHeight = parseFloat(getComputedStyle(artworkGrid).gridAutoRows) || 8;
    artworkGrid.querySelectorAll('.artwork-card').forEach((card) => {
      const image = card.querySelector('img');
      if (!image?.complete || !image.naturalWidth) return;
      const marginBottom = parseFloat(getComputedStyle(card).marginBottom) || 0;
      const height = card.getBoundingClientRect().height + marginBottom;
      card.style.setProperty('--row-span', Math.max(1, Math.ceil(height / rowHeight)));
    });
  });
}

function renderLibrary({ append = false } = {}) {
  const { top, byWork } = rankAuthors(state.works);
  renderAuthorFilters(top);
  const filtered = getFilteredWorks(byWork);
  const pageStart = state.page * PAGE_SIZE;
  const pageWorks = filtered.slice(pageStart, pageStart + PAGE_SIZE);
  const visibleWorks = pageWorks.slice(0, state.visibleCount);
  const existingCount = artworkGrid.children.length;
  $('#workCount').textContent = state.works.length;
  $('#collectionWorks').textContent = state.works.length;
  setCopy($('#collectionWorksLabel'), message('件作品', state.works.length));
  renderMuseumCollection();
  artworkGrid.classList.toggle('density-2', state.density === 2);
  if (append && existingCount <= visibleWorks.length) {
    artworkGrid.insertAdjacentHTML('beforeend', visibleWorks.slice(existingCount).map((work, index) => artworkCard(work, existingCount + index)).join(''));
  } else {
    artworkGrid.innerHTML = visibleWorks.map(artworkCard).join('');
  }
  $('#emptyState').hidden = filtered.length > 0;
  $('#libraryLoadStatus').hidden = filtered.length === 0;
  const hasMoreInPage = visibleWorks.length < pageWorks.length;
  setCopy($('#visibleSummary'), hasMoreInPage
    ? message("本页已展开 {0} / {1} 件", visibleWorks.length, pageWorks.length)
    : filtered.length > PAGE_SIZE
      ? message("第 {0} 页 · {1} 件已展开", state.page + 1, visibleWorks.length)
      : message("共 {0} 件 · 已全部展开", filtered.length));
  $('#scrollHint').hidden = !hasMoreInPage;
  const showPagination = filtered.length > PAGE_SIZE && !hasMoreInPage;
  $('#collectionPagination').hidden = !showPagination;
  const pageCount = Math.ceil(filtered.length / PAGE_SIZE);
  $('#pageIndicator').textContent = `${String(state.page + 1).padStart(2, '0')} / ${String(pageCount).padStart(2, '0')}`;
  $('#previousPage').disabled = state.page === 0;
  $('#nextPage').disabled = state.page >= pageCount - 1;
  const nextCount = Math.min(PAGE_SIZE, Math.max(0, filtered.length - (state.page + 1) * PAGE_SIZE));
  $('#nextPage').innerHTML = `${copyText(message("下一页 · 再展开 {0} 件", nextCount))} <span>→</span>`;
  queueMasonryLayout();
}

function loadNextBatch() {
  const filtered = getFilteredWorks();
  const pageWorks = filtered.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);
  if (state.visibleCount >= pageWorks.length) return;
  state.visibleCount = Math.min(pageWorks.length, state.visibleCount + LOAD_BATCH);
  renderLibrary({ append: true });
}

function goToPage(page) {
  state.page = Math.max(0, page);
  state.visibleCount = 30;
  renderLibrary();
  const top = artworkGrid.getBoundingClientRect().top + window.scrollY - 24;
  window.scrollTo({ top, behavior: 'instant' });
}

async function switchView(view) {
  await restoration;
  if (correctionDialog.open) correctionDialog.close();
  closePhotoContextMenu();
  if (view === 'library' && state.editingWorkId) {
    state.editingWorkId = null;
    state.selectedPhotos.clear();
    state.lastSelectedPhoto = null;
    state.groups = [];
    state.activeGroupId = null;
    state.activePhotoId = null;
    demoGroupsPromise = null;
    schedulePersistence();
  }
  state.view = view;
  libraryView.hidden = view !== 'library';
  organizerView.hidden = view !== 'organizer';
  document.querySelectorAll('.nav-item').forEach((button) => button.classList.toggle('is-active', button.dataset.action === view));
  if (view === 'organizer') {
    if (!state.groups.length) await ensureDemoGroups();
    renderOrganizer();
  } else {
    renderLibrary();
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function photoHasLabel(photo) {
  return photo.role === 'label' || photo.hasLabel === true;
}

function photoRoleText(photo) {
  const base = ROLE_LABELS[photo.role] || ROLE_LABELS.unassigned;
  return photo.role !== 'label' && photo.hasLabel ? message("{0}＋展签", base) : base;
}

function createVisualStats() {
  return {
    suggestedRoles: 0,
    acceptedRoles: 0,
    correctedRoles: 0,
    ignoredRoles: 0,
    suggestedMerges: 0,
    acceptedMerges: 0,
    rejectedMerges: 0,
    manualRoleChanges: 0,
    manualMerges: 0,
    manualSplits: 0,
  };
}

function allOrganizerPhotos() {
  return state.groups.flatMap((group) => group.photos.map((photo) => ({ group, photo })));
}

function updateRoleSuggestionStatus(photo, status) {
  const suggestion = photo.visualSuggestion;
  if (!suggestion || suggestion.status === status) return;
  const stats = state.visualStats;
  if (suggestion.status === 'accepted') stats.acceptedRoles -= 1;
  if (suggestion.status === 'corrected') stats.correctedRoles -= 1;
  if (suggestion.status === 'ignored') stats.ignoredRoles -= 1;
  if (status === 'accepted') stats.acceptedRoles += 1;
  if (status === 'corrected') stats.correctedRoles += 1;
  if (status === 'ignored') stats.ignoredRoles += 1;
  suggestion.status = status;
}

function assignPhotoRole(group, photo, role) {
  if (!photo || photo.role === role) return false;
  if (['subject', 'label'].includes(role)) {
    group.photos.forEach((item) => {
      if (item !== photo && item.role === role) item.role = 'extra';
    });
  }
  if (role === 'subject') {
    group.corrected = false;
    group.correctedSrc = null;
    group.correctedAssetId = null;
  }
  if (role === 'label') photo.hasLabel = true;
  photo.role = role;
  return true;
}

function applyPhotoRoleSuggestion(group, photo) {
  if (photo.visualSuggestion?.status !== 'pending') return false;
  assignPhotoRole(group, photo, photo.visualSuggestion.role);
  updateRoleSuggestionStatus(photo, 'accepted');
  return true;
}

function applyAllVisualRoles() {
  let applied = 0;
  allOrganizerPhotos().forEach(({ group, photo }) => {
    if (applyPhotoRoleSuggestion(group, photo)) applied += 1;
  });
  if (!applied) return;
  state.inspectorPreview = 'original';
  state.saveReview = false;
  renderOrganizer();
  schedulePersistence();
  showToast(message("已采用 {0} 项角色建议，可在右侧继续修正", applied));
}

function applyOneVisualRole(photoId) {
  const target = allOrganizerPhotos().find(({ photo }) => photo.id === photoId);
  if (!target || !applyPhotoRoleSuggestion(target.group, target.photo)) return;
  state.saveReview = false;
  renderOrganizer();
  schedulePersistence();
}

function ignoreVisualRole(photoId) {
  const target = allOrganizerPhotos().find(({ photo }) => photo.id === photoId);
  if (!target?.photo.visualSuggestion || target.photo.visualSuggestion.status === 'ignored') return;
  const { group, photo } = target;
  const previousRole = photo.visualSuggestion.previousRole || 'unassigned';
  updateRoleSuggestionStatus(photo, 'ignored');
  assignPhotoRole(group, photo, previousRole);
  renderOrganizer();
  schedulePersistence();
}

function renderVisualPanel() {
  const panel = $('#visualPanel');
  panel.hidden = !state.visualAnalyzedAt && !visualBusy;
  if (panel.hidden) return;
  const pendingMerges = state.visualMerges.filter((suggestion) => suggestion.status === 'pending'
    && state.groups.some((group) => group.id === suggestion.sourceId)
    && state.groups.some((group) => group.id === suggestion.targetId));
  $('#visualMergeList').innerHTML = pendingMerges.map((suggestion) => `<div class="visual-merge-item"><span><strong>${suggestion.sourceId} ↔ ${suggestion.targetId}</strong> ${copyText("· 可能是同一作品")} <b>${suggestion.confidence}%</b><small>${copyText(visualReason(suggestion.reason))}</small></span><button class="text-button" data-accept-visual-merge="${suggestion.id}">${copyText("确认合并")}</button><button class="text-button" data-ignore-visual-merge="${suggestion.id}">${copyText("忽略")}</button></div>`).join('');
  const stats = state.visualStats;
  const directRate = stats.suggestedRoles ? Math.round(stats.acceptedRoles / stats.suggestedRoles * 100) : 0;
  const savedOperations = stats.acceptedRoles + stats.acceptedMerges;
  setCopy($('#visualStats'), message("角色建议 {0} 项 · 直接采用 {1} · 修正 {2} · 忽略 {3} ｜ 合并建议 {4} 项 · 采用 {5} · 忽略 {6} ｜ 直接采用率 {7}% · 约少做 {8} 次手动操作", stats.suggestedRoles, stats.acceptedRoles, stats.correctedRoles, stats.ignoredRoles, stats.suggestedMerges, stats.acceptedMerges, stats.rejectedMerges, directRate, savedOperations));
  $('#applyVisualRoles').disabled = !allOrganizerPhotos().some(({ photo }) => photo.visualSuggestion?.status === 'pending');
}

async function runVisualSuggestions(announce = true) {
  if (visualBusy || !state.groups.length) return;
  visualBusy = true;
  const button = $('#visualAnalysisButton');
  button.disabled = true;
  try {
    const photos = allOrganizerPhotos();
    for (let index = 0; index < photos.length; index += 1) {
      const { photo } = photos[index];
      setCopy(button, message("视觉分析 {0} / {1}", index + 1, photos.length));
      if (!photo.visualFeatures) {
        const response = await fetch(photo.src);
        if (!response.ok) throw new CopyError(message("无法读取 {0}", photo.id));
        photo.visualFeatures = await analyzePhoto(await response.blob());
      }
    }
    const labelCandidates = photos.filter(({ photo }) => photo.visualFeatures?.labelCandidate && !photo.visualFeatures.textChecked);
    for (let index = 0; index < labelCandidates.length; index += 1) {
      const { photo } = labelCandidates[index];
      setCopy(button, message("验证展签文字 {0} / {1}", index + 1, labelCandidates.length));
      try {
        const result = await recognizeLabel(photo, state.ocrLanguage, null, { preprocess: false });
        const compactLength = result.text.replace(/\s/g, '').length;
        const letterCount = (result.text.match(/[\p{L}]/gu) || []).length;
        photo.visualFeatures.textLength = compactLength;
        photo.visualFeatures.textValidated = compactLength >= 24 && letterCount >= 12;
      } catch (error) {
        photo.visualFeatures.textValidated = false;
      }
      photo.visualFeatures.textChecked = true;
    }
    const plan = createVisualPlan(state.groups);
    for (const [photoId, suggestion] of Object.entries(plan.roles)) {
      const target = allOrganizerPhotos().find(({ photo }) => photo.id === photoId);
      if (!target) continue;
      const existing = target.photo.visualSuggestion;
      if (existing && existing.role === suggestion.role) {
        target.photo.visualSuggestion = { ...suggestion, status: existing.status, previousRole: existing.previousRole };
      } else {
        target.photo.visualSuggestion = suggestion;
        state.visualStats.suggestedRoles += 1;
      }
    }
    for (const suggestion of plan.merges) {
      if (state.visualMerges.some((item) => item.id === suggestion.id)) continue;
      state.visualMerges.push(suggestion);
      state.visualStats.suggestedMerges += 1;
    }
    state.visualAnalyzedAt = new Date().toISOString();
    renderOrganizer();
    schedulePersistence();
    if (announce) showToast(message("视觉分析完成：{0} 项角色建议，{1} 项跨组相似建议", Object.keys(plan.roles).length, plan.merges.length));
  } catch (error) {
    showToast(message("视觉分析失败：{0}", errorCopy(error)));
  } finally {
    visualBusy = false;
    button.disabled = false;
    setCopy(button, state.visualAnalyzedAt ? '重新分析' : '视觉建议');
    renderVisualPanel();
  }
}

function groupStatus(group) {
  const hasSubject = group.photos.some((photo) => photo.role === 'subject');
  const hasLabel = group.photos.some(photoHasLabel);
  if (hasSubject && hasLabel) return { text: '证据完整', complete: true };
  if (hasSubject) return { text: '无展签', complete: false };
  return { text: '待指定主体', complete: false };
}

function renderOrganizer() {
  const photoCount = new Set(state.groups.flatMap((group) => group.photos.map((photo) => photo.sourcePhotoId || photo.id))).size;
  setCopy($('#photoStepCount'), message("{0} 张照片", photoCount));
  setCopy($('#batchSummary'), message("{0} 张照片 → {1} 件作品", photoCount, state.groups.length));
  $('#mergeButton').disabled = state.selectedGroups.size < 2;
  groupsList.innerHTML = state.groups.map((group, groupIndex) => {
    const status = groupStatus(group);
    const photos = group.photos.map((photo) => `
      <div class="evidence-photo ${photo.id === state.activePhotoId ? 'is-current' : ''} ${state.selectedPhotos.has(photo.id) ? 'is-selected' : ''}" data-group-id="${group.id}" data-photo-id="${photo.id}" role="button" tabindex="0" ${copyAttribute("aria-label", message("查看{0}", photoRoleText(photo)))}>
        <input class="photo-select" type="checkbox" data-select-photo="${photo.id}" data-photo-group="${group.id}" ${state.selectedPhotos.has(photo.id) ? 'checked' : ''} ${copyAttribute("aria-label", message("选择{0}", photoRoleText(photo)))}>
        <img src="${photo.thumbnailSrc || photo.src}" ${copyAttribute('alt', photoRoleText(photo))}>
        <span class="photo-time">${photo.time}</span>
        <span class="photo-role ${photo.role === 'unassigned' ? 'unassigned' : ''}">${copyText(photoRoleText(photo))}</span>
        ${photo.visualSuggestion ? `<span class="visual-role-badge">${copyText(message("视觉 {0}%", photo.visualSuggestion.confidence))}</span>` : ''}
      </div>`).join('');
    return `${groupIndex ? `<div class="timeline-gap">${copyText("间隔 04:12")}</div>` : ''}
      <article class="work-group ${group.id === state.activeGroupId ? 'is-active' : ''} ${state.selectedGroups.has(group.id) ? 'is-selected' : ''}" data-group="${group.id}">
        <div class="group-header">
          <input class="group-checkbox" type="checkbox" data-select-group="${group.id}" ${state.selectedGroups.has(group.id) ? 'checked' : ''} ${copyAttribute("aria-label", message("选择{0}", group.id))}>
          <button class="group-open" data-open-group="${group.id}">
            <span class="group-id">${group.id}</span>
            <span class="group-time">${group.photos[0]?.time || '—'} — ${group.photos.at(-1)?.time || '—'}</span>
            ${group.corrected ? `<span class="corrected-flag">${copyText("已校正")}</span>` : ''}
            ${group.photos.some((photo) => photo.sharedLabel) ? `<span class="shared-flag">${copyText("共享展签")}</span>` : group.photos.some((photo) => photo.sharedSource) ? `<span class="shared-flag">${copyText("同图复用")}</span>` : ''}
            <span class="group-status ${status.complete ? '' : 'incomplete'}">${copyText(message("{0} 张 · {1}", group.photos.length, status.text))}</span>
          </button>
        </div>
        <div class="group-photos count-${group.photos.length}">${photos || `<p class="group-empty">${copyText("此分组暂无照片")}</p>`}</div>
      </article>`;
  }).join('');
  renderPhotoSelection();
  renderVisualPanel();
  renderInspector();
  renderSaveReview();
}

function renderPhotoSelection() {
  const count = state.selectedPhotos.size;
  $('#photoSelectionBar').hidden = count === 0;
  setCopy($('#photoSelectionSummary'), message("已选择 {0} 张照片{1}", count, count > 1 ? ' · 可一次拆成新作品' : ''));
}

function renderSaveReview() {
  const correctedCount = state.groups.filter((group) => group.corrected).length;
  const editing = !!state.editingWorkId;
  setCopy($('#saveSummary'), editing
    ? message("正在重新整理 {0} · 原片与历史处理图都会保留", state.editingWorkId)
    : message("{0} 件作品待入库 · {1} 件已校正 · 原片都会保留", state.groups.length, correctedCount));
  $('#saveWorksButton').hidden = state.saveReview;
  $('#saveWorksButton').innerHTML = editing ? `${copyText("检查并保存修改")} <span>→</span>` : `${copyText("检查并完成入库")} <span>→</span>`;
  $('#saveReview').hidden = !state.saveReview;
  if (state.saveReview) {
    const uncorrected = state.groups.length - correctedCount;
    setCopy($('#saveReviewText'), editing
      ? message("将更新 {0}，不会重复创建原作品；主动拆出的照片可以形成新作品。确认保存？", state.editingWorkId)
      : message("将创建 {0} 件作品。{1} 确认入库？", state.groups.length, uncorrected ? message("{0} 件尚未校正，会使用当前主体图。", uncorrected) : '所有作品均已校正。'));
  }
}

function reviewSaveWorks() {
  if (!state.groups.length) return;
  const missingSubject = state.groups.filter((group) => !group.photos.some((photo) => photo.role === 'subject'));
  if (missingSubject.length) {
    showToast(message("{0} 尚未指定作品主体", missingSubject.map((group) => group.id).join('、')));
    return;
  }
  state.saveReview = true;
  renderSaveReview();
}

function ocrLanguageSelector(group) {
  const selected = group.ocrLanguage || state.ocrLanguage;
  const options = [
    ['eng+hye', 'English + Հայերեն'],
    ['eng', 'English'],
    ['hye', 'Հայերեն'],
    ['chi_sim+eng', '中文 + English'],
    ['rus+eng', 'Русский + English'],
  ];
  return `<label class="ocr-language"><span>${copyText("识别语言")}</span><select id="ocrLanguage">${options.map(([value, label]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`;
}

function ocrRegionAction(group, photo) {
  const progress = labelRecognitionProgress.get(group);
  const buttonClass = group.ocrDone ? 'text-button' : 'button button-small button-primary ocr-button';
  const label = photo.labelPoints
    ? (group.ocrDone ? '调整区域并重新识别' : '核对区域并重试')
    : '框选展签区域';
  return `<div class="ocr-actions">
    ${progress ? `<p class="ocr-source" id="ocrProgress" role="status">${copyText(progress)}</p>` : `<button type="button" class="${buttonClass}" id="adjustLabelRegion">${copyText(label)}</button>`}
    ${group.ocrError ? `<p class="ocr-error" role="status">${copyText(labelRecognitionErrors.get(group) || ocrErrorCopy(group.ocrError))}</p>` : ''}
  </div>`;
}

function ocrRawEditor(group, photo) {
  const recognizing = labelRecognitionProgress.has(group);
  return `<div class="ocr-raw"><label for="ocrRawText">${copyText("展签原文")}</label><textarea id="ocrRawText" rows="5" ${copyAttribute("placeholder", "识别原文会显示在这里")}${recognizing ? ' readonly' : ''}>${escapeHTML(group.labelText || '')}</textarea><p class="ocr-source">${copyText(message("✓ 本地 OCR{0}{1}", Number.isFinite(group.ocrConfidence) ? message(" · 置信度 {0}%", Math.round(group.ocrConfidence)) : '', recognizing ? '' : ' · 原文可修改'))}</p>${photoHasLabel(photo) ? `${ocrLanguageSelector(group)}${ocrRegionAction(group, photo)}` : ''}</div>`;
}

function renderLabelFields(metadata, fieldSources, prefix) {
  const values = labelFieldValues(metadata, fieldSources);
  const renderField = ([field, label]) => `<div class="ocr-field"><label for="${prefix}-${field}">${copyText(label)}${values[field] && fieldSources?.[field] === 'ocr' ? `<span class="field-source">${copyText("自动填入")}</span>` : ''}</label><input id="${prefix}-${field}" name="${field}" ${prefix === 'organizer-label' ? `data-ocr-field="${field}"` : ''} value="${escapeHTML(values[field] ?? '')}" ${copyAttribute("placeholder", "待确认")}></div>`;
  return `<p class="label-fields-hint">${copyText("作品库和详情顶部显示这里的作品名和作者。")}</p>
    ${DISPLAY_LABEL_FIELDS.map(renderField).join('')}
    <details class="label-supplement"><summary>${copyText("原始题名与作者外文名（可选）")}</summary><div class="ocr-fields">${SUPPLEMENTAL_LABEL_FIELDS.map(renderField).join('')}</div></details>`;
}

const DEFAULT_TONAL = { brightness: 100, exposure: 0, contrast: 100 };

function normalizedTonal(values) {
  return {
    brightness: Number(values?.brightness ?? DEFAULT_TONAL.brightness),
    exposure: Number(values?.exposure ?? DEFAULT_TONAL.exposure),
    contrast: Number(values?.contrast ?? DEFAULT_TONAL.contrast),
  };
}

function sameTonal(left, right) {
  return normalizedTonal(left).brightness === normalizedTonal(right).brightness
    && normalizedTonal(left).exposure === normalizedTonal(right).exposure
    && normalizedTonal(left).contrast === normalizedTonal(right).contrast;
}

function tonalHistoryFor(group) {
  if (!Array.isArray(group.tonalHistory) || !group.tonalHistory.length) {
    group.tonalHistory = [normalizedTonal(group.tonalAdjustments)];
    group.tonalHistoryIndex = 0;
  }
  group.tonalHistoryIndex = Math.max(0, Math.min(group.tonalHistoryIndex || 0, group.tonalHistory.length - 1));
  return group.tonalHistory;
}

function tonalDraftFor(group) {
  const history = tonalHistoryFor(group);
  if (!state.tonalDraft) {
    const applied = normalizedTonal(group.tonalAdjustments);
    const appliedIndex = history.findLastIndex((values) => sameTonal(values, applied));
    if (appliedIndex >= 0) group.tonalHistoryIndex = appliedIndex;
    else {
      history.push(applied);
      group.tonalHistoryIndex = history.length - 1;
    }
    state.tonalDraft = { ...applied };
  }
  return state.tonalDraft;
}

function recordTonalHistory(group) {
  const history = tonalHistoryFor(group);
  const values = { ...tonalDraftFor(group) };
  const index = group.tonalHistoryIndex;
  if (sameTonal(history[index], values)) return;
  history.splice(index + 1);
  history.push(values);
  group.tonalHistoryIndex = history.length - 1;
}

function updateTonalButtons(group) {
  const history = tonalHistoryFor(group);
  if ($('#undoTonalButton')) $('#undoTonalButton').disabled = group.tonalHistoryIndex <= 0;
  if ($('#redoTonalButton')) $('#redoTonalButton').disabled = group.tonalHistoryIndex >= history.length - 1;
  if ($('#resetTonalButton')) $('#resetTonalButton').disabled = sameTonal(tonalDraftFor(group), DEFAULT_TONAL);
  if ($('#applyTonalButton')) $('#applyTonalButton').disabled = !state.tonalDirty;
}

function moveTonalHistory(step) {
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  if (!group) return;
  tonalDraftFor(group);
  const history = tonalHistoryFor(group);
  const nextIndex = Math.max(0, Math.min(group.tonalHistoryIndex + step, history.length - 1));
  if (nextIndex === group.tonalHistoryIndex) return;
  group.tonalHistoryIndex = nextIndex;
  state.tonalDraft = { ...history[nextIndex] };
  state.tonalDirty = !sameTonal(state.tonalDraft, group.tonalAdjustments);
  renderInspector();
  schedulePersistence();
}

function resetTonal() {
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  if (!group) return;
  tonalDraftFor(group);
  state.tonalDraft = { ...DEFAULT_TONAL };
  recordTonalHistory(group);
  state.tonalDirty = !sameTonal(state.tonalDraft, group.tonalAdjustments);
  renderInspector();
  schedulePersistence();
}

function tonalFilter(group) {
  const values = tonalDraftFor(group);
  return `brightness(${values.brightness / 100}) brightness(${2 ** values.exposure}) contrast(${values.contrast / 100})`;
}

function tonalControls(group) {
  const values = tonalDraftFor(group);
  const history = tonalHistoryFor(group);
  return `<section class="tonal-controls"><div class="tonal-heading"><strong>${copyText("图像微调")}</strong><small>${copyText("从原始校正图重新计算")}</small></div>
    ${[['brightness', '亮度', 50, 150, 1, `${values.brightness}%`], ['exposure', '曝光', -1, 1, .05, `${Number(values.exposure).toFixed(2)} EV`], ['contrast', '对比度', 50, 160, 1, `${values.contrast}%`]].map(([field, label, min, max, step, display]) => `<label class="tonal-row"><span>${copyText(label)}</span><input type="range" data-tonal-field="${field}" min="${min}" max="${max}" step="${step}" value="${values[field]}"><output data-tonal-value="${field}">${display}</output></label>`).join('')}
    <div class="tonal-history-actions" role="group" ${copyAttribute("aria-label", "图像微调历史")}><button id="undoTonalButton" ${group.tonalHistoryIndex <= 0 ? 'disabled' : ''}>${copyText("← 撤销")}</button><button id="resetTonalButton" ${sameTonal(values, DEFAULT_TONAL) ? 'disabled' : ''}>${copyText("还原")}</button><button id="redoTonalButton" ${group.tonalHistoryIndex >= history.length - 1 ? 'disabled' : ''}>${copyText("重做 →")}</button></div>
    <button class="button button-small button-primary" id="applyTonalButton" ${state.tonalDirty ? '' : 'disabled'}>${copyText("应用调整")}</button></section>`;
}

async function applyTonalChanges() {
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  if (!group?.corrected || !state.tonalDirty) return;
  recordTonalHistory(group);
  const button = $('#applyTonalButton');
  button.disabled = true;
  setCopy(button, '正在生成调整图…');
  try {
    const baseSource = group.tonalBaseSrc || group.correctedSrc;
    const response = await fetch(baseSource);
    const result = await generateThumbnail(await response.blob(), 1800, { tonal: tonalDraftFor(group) });
    group.correctedSrc = await blobToDataURL(result.thumbnail);
    group.correctedAssetId = null;
    group.tonalAdjustments = { ...tonalDraftFor(group) };
    state.tonalDirty = false;
    renderOrganizer();
    schedulePersistence();
    showToast('亮度、曝光与对比度调整已应用，原始校正图仍保留');
  } catch (error) {
    button.disabled = false;
    setCopy(button, '应用调整');
    showToast(message("调整失败：{0}", errorCopy(error)));
  }
}

function renderInspector() {
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  const photo = group?.photos.find((item) => item.id === state.activePhotoId) || group?.photos[0];
  if (!group || !photo) {
    inspector.innerHTML = `<div class="inspector-heading"><strong>${copyText("照片检查器")}</strong></div><p class="group-empty">${copyText("导入照片后开始整理")}</p>`;
    return;
  }
  state.activePhotoId = photo.id;
  const groupHasLabel = group.photos.some(photoHasLabel);
  const canCompare = photo.role === 'subject' && group.corrected && group.correctedSrc;
  const showCorrected = canCompare && state.inspectorPreview === 'corrected';
  const previewSrc = showCorrected
    ? (state.tonalDirty ? group.tonalBaseSrc || group.correctedSrc : group.correctedSrc)
    : photo.src;
  let ocrContent;
  if (group.ocrDone || !groupHasLabel) {
    ocrContent = `${group.ocrDone ? ocrRawEditor(group, photo) : ''}<div class="ocr-fields">
      ${renderLabelFields(group.metadata, group.fieldSources, 'organizer-label')}
      <p class="ocr-source">${copyText(group.ocrDone ? '原文与字段均可人工修正' : '暂无展签 · 当前信息由用户填写')}</p>
    </div>`;
  } else if (photoHasLabel(photo)) {
    ocrContent = `<div class="ocr-intro"><span class="ocr-symbol" aria-hidden="true">Aa</span><div><strong>${copyText("展签识别")}</strong><p>${copyText("本地 OCR · 照片不会上传")}</p></div></div>${ocrLanguageSelector(group)}${ocrRegionAction(group, photo)}`;
  } else {
    ocrContent = `<div class="ocr-intro"><span class="ocr-symbol">Aa</span><div><strong>${copyText("展签信息尚未读取")}</strong><p>${copyText("选择组内包含展签的照片，提取作者与作品名")}</p></div></div>`;
  }
  inspector.innerHTML = `
    <div class="inspector-heading"><strong>${copyText("照片检查器")}</strong><span>${group.id} / ${photo.id.split('-').at(-1)}</span></div>
    ${canCompare ? `<div class="preview-switch" role="group" ${copyAttribute("aria-label", "校正前后对照")}><button data-preview-mode="original" class="${showCorrected ? '' : 'is-active'}">${copyText("现场原片")}</button><button data-preview-mode="corrected" class="${showCorrected ? 'is-active' : ''}">${copyText("校正后")}</button></div>` : ''}
    <div class="inspector-preview"><img src="${previewSrc}" ${copyAttribute('alt', showCorrected ? '校正后作品' : message("{0}预览", photoRoleText(photo)))} style="filter:${showCorrected && state.tonalDirty ? tonalFilter(group) : 'none'}"></div>
    ${showCorrected ? tonalControls(group) : ''}
    <div class="inspector-section">
      ${photo.visualSuggestion ? `<div class="visual-role-suggestion"><strong>${copyText(message("视觉建议：{0} · {1}%", ROLE_LABELS[photo.visualSuggestion.role], photo.visualSuggestion.confidence))}</strong><p>${copyText(message("{0}。当前状态：{1}", visualReason(photo.visualSuggestion.reason), { pending: '待确认', accepted: '已采用', corrected: '已修正', ignored: '已忽略' }[photo.visualSuggestion.status]))}</p><div><button class="text-button" data-accept-visual-role="${photo.id}" ${photo.visualSuggestion.status !== 'pending' ? 'disabled' : ''}>${copyText("采用建议")}</button><button class="text-button" data-ignore-visual-role="${photo.id}" ${photo.visualSuggestion.status === 'ignored' ? 'disabled' : ''}>${copyText("忽略建议")}</button></div></div>` : ''}
      <span class="field-label">${copyText("主要用途")}</span>
      <div class="role-switch">${Object.entries(ROLE_SHORT_LABELS).map(([role, label]) => `<button data-role="${role}" class="${photo.role === role ? 'is-active' : ''}">${copyText(label)}</button>`).join('')}</div>
      <label class="label-presence"><input type="checkbox" id="containsLabel" ${photoHasLabel(photo) ? 'checked' : ''}><span><strong>${copyText("这张照片包含展签")}</strong><small>${copyText("不改变主要用途，可直接用于 OCR")}</small></span></label>
      <div class="photo-actions"><span class="field-label" style="margin:0">${photo.time}</span><span class="photo-action-links"><button class="text-button" id="addLinkedWorkButton">${copyText("一图多作")}</button>${photoHasLabel(photo) ? `<button class="text-button" id="shareLabelButton">${copyText("共享展签")}</button>` : ''}${group.photos.length > 1 ? `<button class="text-button" id="splitPhotoButton">${copyText("拆为独立作品")}</button>` : ''}</span></div>
    </div>
    <div class="ocr-block">${ocrContent}</div>`;
}

function closePhotoContextMenu() {
  $('#photoContextMenu').hidden = true;
}

function openPhotoContextMenu(groupId, photoId, clientX, clientY) {
  selectGroup(groupId, photoId);
  state.contextPhoto = { groupId, photoId };
  const group = state.groups.find((item) => item.id === groupId);
  const photo = group?.photos.find((item) => item.id === photoId);
  const menu = $('#photoContextMenu');
  setCopy($('#contextPhotoLabel'), message('{0} · {1}', groupId, photo?.time || '照片操作'));
  menu.querySelector('[data-photo-action="share"]').disabled = !photoHasLabel(photo);
  menu.querySelector('[data-photo-action="split"]').disabled = !group || group.photos.length < 2;
  menu.hidden = false;
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(10, Math.min(window.innerWidth - rect.width - 10, clientX))}px`;
  menu.style.top = `${Math.max(10, Math.min(window.innerHeight - rect.height - 10, clientY))}px`;
  requestAnimationFrame(() => menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true }));
}

function correctContextPhoto() {
  const target = state.contextPhoto;
  const group = state.groups.find((item) => item.id === target?.groupId);
  const photo = group?.photos.find((item) => item.id === target?.photoId);
  if (!group || !photo) return;
  if (photo.role !== 'subject') {
    group.photos.forEach((item) => {
      if (item !== photo && item.role === 'subject') item.role = 'extra';
    });
    photo.role = 'subject';
    group.corrected = false;
    group.correctedSrc = null;
    group.correctedAssetId = null;
    schedulePersistence();
  }
  openCorrection();
}

function clearLongPress() {
  clearTimeout(longPressTimer);
  longPressTimer = null;
  longPressOrigin = null;
}

function selectGroup(groupId, photoId = null) {
  const group = state.groups.find((item) => item.id === groupId);
  if (!group) return;
  state.activeGroupId = groupId;
  state.activePhotoId = photoId || group.photos[0]?.id || null;
  const selectedPhoto = group.photos.find((photo) => photo.id === state.activePhotoId);
  state.inspectorPreview = selectedPhoto?.role === 'subject' && group.corrected && group.correctedSrc ? 'corrected' : 'original';
  state.tonalDraft = null;
  state.tonalDirty = false;
  state.saveReview = false;
  renderOrganizer();
}

function mergeSelectedGroups(visualSuggestion = null) {
  const selected = visualSuggestion
    ? state.groups.filter((group) => [visualSuggestion.sourceId, visualSuggestion.targetId].includes(group.id))
    : state.groups.filter((group) => state.selectedGroups.has(group.id));
  if (selected.length < 2) return;
  const target = selected[0];
  const mergeIds = new Set(selected.map((group) => group.id));
  target.photos = selected.flatMap((group) => group.photos);
  state.groups = state.groups.filter((group) => !mergeIds.has(group.id) || group.id === target.id);
  state.selectedGroups.clear();
  state.selectedPhotos.clear();
  state.lastSelectedPhoto = null;
  state.saveReview = false;
  state.inspectorPreview = 'original';
  state.activeGroupId = target.id;
  state.activePhotoId = target.photos[0]?.id || null;
  const selectedIds = selected.map((group) => group.id).sort().join('::');
  const matchingSuggestion = visualSuggestion || state.visualMerges.find((suggestion) => suggestion.status === 'pending'
    && [suggestion.sourceId, suggestion.targetId].sort().join('::') === selectedIds);
  if (matchingSuggestion?.status === 'pending') {
    matchingSuggestion.status = 'accepted';
    state.visualStats.acceptedMerges += 1;
  } else if (!visualSuggestion) {
    state.visualStats.manualMerges += 1;
  }
  renderOrganizer();
  schedulePersistence();
  showToast(message("已将 {0} 个分组合并为 {1}", selected.length, target.id));
}

function ignoreVisualMerge(id) {
  const suggestion = state.visualMerges.find((item) => item.id === id && item.status === 'pending');
  if (!suggestion) return;
  suggestion.status = 'rejected';
  state.visualStats.rejectedMerges += 1;
  renderOrganizer();
  schedulePersistence();
}

function splitActivePhoto() {
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  const photoIndex = group?.photos.findIndex((photo) => photo.id === state.activePhotoId) ?? -1;
  if (!group || photoIndex < 0 || group.photos.length < 2) return;
  state.visualStats.manualSplits += 1;
  const [photo] = group.photos.splice(photoIndex, 1);
  const numericIds = state.groups.map((item) => Number(item.id.replace(/\D/g, '')) || 0);
  const id = `A–${String(Math.max(...numericIds) + 1).padStart(2, '0')}`;
  const newGroup = { id, photos: [photo], metadata: { ...group.metadata }, ocrDone: false, corrected: false, correctedSrc: null };
  state.groups.splice(state.groups.indexOf(group) + 1, 0, newGroup);
  state.activeGroupId = id;
  state.activePhotoId = photo.id;
  state.selectedPhotos.clear();
  state.lastSelectedPhoto = null;
  state.saveReview = false;
  state.inspectorPreview = 'original';
  renderOrganizer();
  schedulePersistence();
  showToast(message("{0} 已拆为 {1}，可重新指定作品关系", photo.id, id));
}

function addLinkedWork() {
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  const photo = group?.photos.find((item) => item.id === state.activePhotoId);
  if (!group || !photo) return;
  const sourcePhotoId = photo.sourcePhotoId || photo.id;
  const linked = structuredClone(photo);
  const linkCount = state.groups.flatMap((item) => item.photos).filter((item) => item.sourcePhotoId === sourcePhotoId).length + 1;
  linked.id = `${sourcePhotoId}-S${linkCount}`;
  linked.sourcePhotoId = sourcePhotoId;
  linked.sharedSource = true;
  linked.role = 'subject';
  linked.points = null;
  linked.framePoints = null;
  linked.includeFrame = false;
  delete linked.savedPoints;
  delete linked.correctionFrames;
  delete linked.autoFrames;
  const numericIds = state.groups.map((item) => Number(item.id.replace(/\D/g, '')) || 0);
  const id = `A–${String(Math.max(0, ...numericIds) + 1).padStart(2, '0')}`;
  state.groups.splice(state.groups.indexOf(group) + 1, 0, {
    id,
    workId: null,
    photos: [linked],
    metadata: { ...group.metadata },
    ocrDone: group.ocrDone,
    corrected: false,
    correctedSrc: null,
    correctedAssetId: null,
  });
  state.activeGroupId = id;
  state.activePhotoId = linked.id;
  state.selectedPhotos.clear();
  state.lastSelectedPhoto = null;
  state.saveReview = false;
  state.inspectorPreview = 'original';
  renderOrganizer();
  schedulePersistence();
  openCorrection();
}

async function handleFiles(files) {
  const images = [...files].filter(isImageCandidate);
  if (!images.length) {
    showToast('没有找到可导入的图片文件');
    return;
  }
  const preparedPhotos = [];
  const failures = [];
  const uploadButton = $('#uploadButton');
  const importStepButton = $('#importStepButton');
  uploadButton.disabled = true;
  importStepButton.disabled = true;
  try {
    for (let index = 0; index < images.length; index += 1) {
      setCopy(uploadButton, message("正在读取 {0} / {1}", index + 1, images.length));
      setCopy($('#batchSummary'), message("正在读取照片 {0} / {1} · EXIF、格式与缩略图", index + 1, images.length));
      try {
        preparedPhotos.push(await preparePhoto(images[index]));
      } catch (error) {
        failures.push(message('{0}（{1}）', rawCopy(images[index].name), errorCopy(error)));
      }
    }
    if (!preparedPhotos.length) {
      showToast(message("照片未能导入：{0}", joinCopy(failures, '、')));
      return;
    }
    preparedPhotos.sort((a, b) => a.capturedAt - b.capturedAt);
    const groups = [];
    let previousTime = null;
    preparedPhotos.forEach((photo) => {
      if (!previousTime || photo.capturedAt - previousTime > 120000) {
        groups.push({
          id: `A–${String(groups.length + 1).padStart(2, '0')}`,
          photos: [],
          metadata: { title: '', artist: '', year: '', originalTitle: '', medium: '' },
          ocrDone: false,
          corrected: false,
          correctedSrc: null,
        });
      }
      const group = groups.at(-1);
      group.photos.push({ ...photo, id: `${group.id}-P${group.photos.length + 1}` });
      previousTime = photo.capturedAt;
    });
    state.groups = groups;
    state.editingWorkId = null;
    state.saveReview = false;
    state.inspectorPreview = 'original';
    state.selectedGroups.clear();
    state.selectedPhotos.clear();
    state.lastSelectedPhoto = null;
    state.visualMerges = [];
    state.visualStats = createVisualStats();
    state.visualAnalyzedAt = null;
    state.activeGroupId = groups[0].id;
    state.activePhotoId = groups[0].photos[0].id;
    await switchView('organizer');
    schedulePersistence();
    const convertedCount = preparedPhotos.filter((photo) => photo.formatConverted).length;
    const details = joinCopy([
      message("已按拍摄时间将 {0} 张照片整理为 {1} 组", preparedPhotos.length, groups.length),
      convertedCount ? message("{0} 张 HEIC 已生成本地预览，原片保留", convertedCount) : '',
      failures.length ? message("{0} 张失败：{1}", failures.length, joinCopy(failures, '、')) : '',
    ], '；');
    showToast(details);
    runVisualSuggestions(false);
  } finally {
    uploadButton.disabled = false;
    importStepButton.disabled = false;
    setCopy(uploadButton, '导入照片');
    $('#fileInput').value = '';
  }
}

function splitChosenPhotos() {
  if (!state.selectedPhotos.size) return;
  const chosen = [];
  const sourceGroups = [];
  let insertAfter = -1;
  state.groups.forEach((group, groupIndex) => {
    const selected = group.photos.filter((photo) => state.selectedPhotos.has(photo.id));
    if (!selected.length) return;
    sourceGroups.push(group);
    chosen.push(...selected);
    insertAfter = Math.max(insertAfter, groupIndex);
    const subjectRemoved = group.photos.some((photo) => photo.role === 'subject' && state.selectedPhotos.has(photo.id));
    if (subjectRemoved) {
      group.corrected = false;
      group.correctedSrc = null;
      group.correctedAssetId = null;
    }
    group.photos = group.photos.filter((photo) => !state.selectedPhotos.has(photo.id));
  });
  if (!chosen.length) return;
  state.visualStats.manualSplits += 1;
  const source = sourceGroups.length === 1 ? sourceGroups[0] : null;
  const numericIds = state.groups.map((item) => Number(item.id.replace(/\D/g, '')) || 0);
  const id = `A–${String(Math.max(0, ...numericIds) + 1).padStart(2, '0')}`;
  state.groups = state.groups.filter((group) => group.photos.length > 0);
  const newGroup = {
    id,
    photos: chosen,
    workId: null,
    metadata: source ? { ...source.metadata } : { title: '', artist: '', year: '', originalTitle: '', medium: '' },
    ocrDone: source?.ocrDone || false,
    corrected: false,
    correctedSrc: null,
  };
  state.groups.splice(Math.min(insertAfter + 1, state.groups.length), 0, newGroup);
  state.selectedPhotos.clear();
  state.lastSelectedPhoto = null;
  state.activeGroupId = id;
  state.activePhotoId = chosen[0].id;
  state.saveReview = false;
  state.inspectorPreview = 'original';
  renderOrganizer();
  schedulePersistence();
  showToast(message("已将 {0} 张照片一次拆为 {1}", chosen.length, id));
}

async function saveWorks() {
  if (!state.groups.length) return;
  const missingSubject = state.groups.filter((group) => !group.photos.some((photo) => photo.role === 'subject'));
  if (missingSubject.length) {
    showToast(message("{0} 尚未指定作品主体", missingSubject.map((group) => group.id).join('、')));
    return;
  }
  let addedCount = 0;
  let updatedCount = 0;
  let nextWorkNumber = state.works.length + 1;
  state.groups.forEach((group, index) => {
    const existing = group.workId ? state.works.find((work) => work.id === group.workId) : null;
    const subject = group.photos.find((photo) => photo.role === 'subject');
    const image = group.correctedSrc || subject.src;
    const fieldSources = { ...(group.fieldSources || existing?.fieldSources) };
    if (group.artistTouched) fieldSources.artist = 'manual';
    const hasManualArtist = fieldSources.artist === 'manual';
    const staleAlternate = hasManualArtist && fieldSources.artistEn === 'ocr';
    const alternateArtist = staleAlternate ? '' : group.metadata.artistEn ?? existing?.artistEn;
    const artist = hasManualArtist ? group.metadata.artist : [group.metadata.artist, existing?.artist, alternateArtist].find(knownAuthor);
    if (staleAlternate) delete fieldSources.artistEn;
    const nextWork = {
      ...existing,
      ...group.metadata,
      title: String(group.metadata.title ?? existing?.title ?? '').trim() || `未命名作品 ${index + 1}`,
      artist: knownAuthor(artist) ? artist.trim() : '作者待确认',
      artistEn: knownAuthor(alternateArtist) ? alternateArtist.trim() : '',
      year: (group.metadata.year ?? existing?.year) || '年代未知',
      image,
      thumbnail: group.corrected ? null : subject.thumbnailSrc || existing?.thumbnail || null,
      sourceCount: group.photos.length,
      evidence: group.photos,
      status: group.ocrDone ? '展签确认' : '用户填写',
      corrected: group.corrected,
      labelText: group.labelText ?? existing?.labelText ?? '',
      ocrConfidence: group.ocrConfidence ?? existing?.ocrConfidence,
      ocrLanguage: group.ocrLanguage || existing?.ocrLanguage,
      ocrEngine: group.ocrEngine || existing?.ocrEngine,
      ocrEdited: group.ocrEdited || existing?.ocrEdited || false,
      fieldSources,
      tonalBaseSrc: group.tonalBaseSrc || existing?.tonalBaseSrc || null,
      tonalBaseAssetId: group.tonalBaseAssetId || existing?.tonalBaseAssetId || null,
      tonalAdjustments: group.tonalAdjustments || existing?.tonalAdjustments || { ...DEFAULT_TONAL },
    };
    if (!existing || image !== existing.image) delete nextWork.imageAssetId;
    if (!existing || nextWork.tonalBaseSrc !== existing.tonalBaseSrc) delete nextWork.tonalBaseAssetId;
    if (existing) {
      nextWork.id = existing.id;
      state.works[state.works.indexOf(existing)] = nextWork;
      updatedCount += 1;
    } else {
      nextWork.id = `W-${String(nextWorkNumber).padStart(3, '0')}`;
      nextWorkNumber += 1;
      state.works.push(nextWork);
      addedCount += 1;
    }
  });
  state.page = 0;
  state.visibleCount = 30;
  state.groups = [];
  state.selectedPhotos.clear();
  state.lastSelectedPhoto = null;
  state.saveReview = false;
  state.editingWorkId = null;
  state.activeGroupId = null;
  state.activePhotoId = null;
  demoGroupsPromise = null;
  schedulePersistence();
  switchView('library');
  const summary = joinCopy([
    addedCount ? message('新增 {0} 件作品', addedCount) : '',
    updatedCount ? message('更新 {0} 件作品', updatedCount) : '',
  ], '，');
  showToast(message('{0}，{1}', summary, persistenceReady ? '正在保存到本地…' : '当前为临时状态'));
  if (await flushPersistence()) showToast(message('{0}，已保存到此浏览器', summary));
}

function getWorkEvidence(work) {
  return work.evidence?.length ? work.evidence : [{ id: `${work.id}-source`, role: 'subject', src: work.image, time: '原始图像' }];
}

function renderDetailLabelEditor(work) {
  return `<form id="detailLabelForm" class="detail-label-editor" ${copyAttribute("aria-label", "编辑展签")}>
    <fieldset>
      <div class="ocr-fields">${renderLabelFields(work, work.fieldSources, 'detail-label')}</div>
      <div class="ocr-raw"><label for="detail-labelText">${copyText("展签原文")}</label><textarea id="detail-labelText" name="labelText" rows="4">${escapeHTML(work.labelText ?? '')}</textarea></div>
      <p class="ocr-error" role="alert" hidden></p>
      <div class="detail-label-actions"><button class="button button-small button-quiet" type="button" data-cancel-label>${copyText("取消")}</button><button class="button button-small button-primary" type="submit">${copyText("保存展签")}</button></div>
    </fieldset>
  </form>`;
}

function renderDetail() {
  const work = state.works.find((item) => item.id === state.detailWorkId);
  if (!work) return;
  const museum = document.documentElement.dataset.theme === 'museum';
  const evidence = museum ? (work.evidence || []).filter(originalPhotoKey) : getWorkEvidence(work);
  const realOriginalCount = museum ? collectionOriginals([work]).size : evidence.length;
  const visitDate = museum ? captureDateRange(evidence) : '';
  let tabContent;
  if (state.editingLabel) {
    tabContent = renderDetailLabelEditor(work);
  } else if (state.detailTab === 'evidence') {
    tabContent = evidence.length
      ? `<div class="evidence-grid">${evidence.map((photo) => `<button class="evidence-item" data-evidence-photo-id="${photo.id}" ${copyAttribute("aria-label", message("放大查看{0}", photoRoleText(photo)))}><img src="${photo.src}" ${copyAttribute('alt', photoRoleText(photo))}><span class="evidence-caption"><span>${copyText(photoRoleText(photo))}</span><span>${photo.time}</span></span></button>`).join('')}</div>`
      : `<p class="detail-evidence-empty">${copyText("这件作品还没有现场原片。")}</p>`;
  } else if (state.detailTab === 'record') {
    tabContent = `<div class="process-record">
      ${realOriginalCount ? `<div class="process-step"><strong>${copyText("现场原片已保留")}</strong><p>${copyText(message("{0} 张照片作为这件作品的原始证据，不会被处理图替代。", realOriginalCount))}</p></div>` : ''}
      <div class="process-step"><strong>${copyText(work.corrected ? '四点透视校正' : '主体图已确认')}</strong><p>${copyText(work.corrected ? '处理图由当前作品主体生成，可随时回到原片对照。' : '演示收藏使用馆藏公开图像作为干净主体。')}</p></div>
      <div class="process-step"><strong>${copyText(message("身份来源 · {0}", work.status))}</strong><p>${copyText("作者、作品名与年代保留来源状态，后续修改不会覆盖展签原文。")}</p></div>
    </div>`;
  } else {
    const { originalTitle, artistEn } = labelFieldValues(work);
    tabContent = `<dl class="metadata-list">
      ${originalTitle ? `<div><dt>${copyText("原始题名")}</dt><dd>${escapeHTML(originalTitle)}</dd></div>` : ''}
      ${artistEn ? `<div><dt>${copyText("作者外文名")}</dt><dd>${escapeHTML(artistEn)}</dd></div>` : ''}
      <div><dt>${copyText("创作年代")}</dt><dd>${copyText(work.year && (work.year !== '年代未知' || work.fieldSources?.year) ? rawCopy(work.year) : '年代未知')}</dd></div>
      <div><dt>${copyText("媒介")}</dt><dd>${copyText(!work.medium ? '待确认' : seedFor(work)?.medium === work.medium && work.fieldSources?.medium !== 'manual' ? work.medium : rawCopy(work.medium))}</dd></div>
      ${work.labelText ? `<div><dt>${copyText("展签原文")}</dt><dd style="white-space:pre-wrap">${escapeHTML(work.labelText)}</dd></div>` : ''}
      ${museum ? (visitDate ? `<div><dt>${copyText("拍摄日期")}</dt><dd>${visitDate}</dd></div>` : '') : `<div><dt>${copyText("观看记录")}</dt><dd>${copyText("欧洲绘画 · 演示收藏")}<br>2026.11.18</dd></div>`}
      <div><dt>${copyText(museum ? '现场原片' : '现场证据')}</dt><dd>${copyText(message("{0} 张照片", realOriginalCount))}</dd></div>
    </dl><div class="detail-label-footer"><span class="source-badge">✓ ${copyText(work.status || "待确认")}</span><p id="detailLabelStatus" role="status"></p><button class="text-button" type="button" data-edit-label>${copyText("编辑展签")}</button></div>`;
  }
  $('#detailContent').innerHTML = `
    <div class="detail-shell ${state.zen ? 'is-zen' : ''}">
      <header class="detail-topbar"><span class="detail-breadcrumb"><span class="retro-copy">COLLECTION 01 / </span>${work.id}</span><div class="dialog-tools">${languageSwitch()}<button class="icon-button" data-detail-close ${copyAttribute("aria-label", "关闭作品详情")}>×</button></div></header>
      <div class="detail-main">
        <div class="detail-visual"><figure class="detail-artboard"><img src="${work.image}" ${copyAttribute('alt', displayTitle(work))}><span class="detail-visual-number">${work.id.slice(-2)}</span></figure><button class="icon-button zen-exit" data-zen ${copyAttribute("aria-label", "退出全屏欣赏")}>×</button></div>
        <aside class="detail-info">
          <p class="eyebrow">${work.id} · THE ARTWORK</p>
          <h2 id="detailWorkTitle">${copyText(displayTitle(work))}</h2>
          <p class="detail-artist">${copyText(displayArtist(work))}</p>
          ${state.editingLabel ? '' : `<div class="detail-tabs">${[['work', '作品信息'], ['evidence', '现场证据'], ['record', '处理记录']].map(([tab, label]) => `<button data-detail-tab="${tab}" class="${state.detailTab === tab ? 'is-active' : ''}">${copyText(label)}</button>`).join('')}</div>`}
          ${tabContent}
          ${state.editingLabel ? '' : `<div class="detail-actions"><button class="button button-primary detail-primary-action" data-zen>${copyText("全屏欣赏")}</button>${work.evidence?.some((photo) => photo.role === 'subject') ? `<button class="button button-quiet detail-edit-action" data-reedit-work>${copyText("重新整理 / 校正")}</button>` : ''}<button class="detail-return-action" data-detail-close>${copyText("← 返回作品库")}</button></div>`}
        </aside>
      </div>
    </div>`;
}

function openDetail(workId) {
  state.detailWorkId = workId;
  state.detailTab = 'work';
  state.editingLabel = false;
  state.zen = false;
  renderDetail();
  lockBackground();
  detailDialog.showModal();
}

function closeDetailLabelEditor(message = '') {
  state.editingLabel = false;
  renderDetail();
  setCopy($('#detailLabelStatus'), message);
  $('[data-edit-label]').focus();
}

function patchLabelFields(metadata, fieldSources, changes) {
  const label = { metadata: { ...metadata }, fieldSources: { ...fieldSources } };
  const artist = primaryAuthor({ artist: metadata.artist, artistEn: metadata.artistEn, fieldSources });
  if (artist && !knownAuthor(metadata.artist)) label.metadata.artist = artist;
  for (const [field, value] of changes) applyManualLabelField(label, field, value);
  return label;
}

async function saveDetailLabel(form) {
  if (savingDetailLabel) return;
  const work = state.works.find((item) => item.id === state.detailWorkId);
  if (!work) return;
  const values = new FormData(form);
  const previousValues = labelFieldValues(work);
  const changes = LABEL_FIELDS.map(([field]) => [field, values.get(field).trim()])
    .filter(([field, value]) => value !== String(previousValues[field] ?? '').trim());
  const rawText = values.get('labelText');
  const rawChanged = rawText !== (work.labelText ?? '');
  if (!changes.length && !rawChanged) {
    closeDetailLabelEditor();
    return;
  }
  const error = form.querySelector('[role="alert"]');
  if (!persistenceReady || replacingLibrary) {
    setCopy(error, '本地存储暂不可用，展签还未保存。');
    error.hidden = false;
    return;
  }

  savingDetailLabel = true;
  error.hidden = true;
  const fieldset = form.querySelector('fieldset');
  fieldset.disabled = true;
  const rawPatch = rawChanged ? { labelText: rawText, ocrEdited: true } : {};
  const { metadata, fieldSources } = patchLabelFields(work, work.fieldSources, changes);
  const updatedWork = { ...metadata, title: metadata.title || '未命名作品', fieldSources, ...rawPatch };
  const draft = state.groups.find((group) => group.workId === work.id);
  const previousDraftLabel = draft && {
    metadata: draft.metadata, fieldSources: draft.fieldSources, labelText: draft.labelText, ocrEdited: draft.ocrEdited,
  };
  if (draft) Object.assign(draft, patchLabelFields(draft.metadata, draft.fieldSources, changes), rawPatch);
  state.works = state.works.map((item) => item === work ? updatedWork : item);
  schedulePersistence();
  const saved = await flushPersistence();
  savingDetailLabel = false;
  if (saved === undefined) {
    state.works = state.works.map((item) => item === updatedWork ? work : item);
    if (draft) Object.assign(draft, previousDraftLabel);
    fieldset.disabled = false;
    setCopy(error, '展签保存失败，请重试。');
    error.hidden = false;
    return;
  }
  renderLibrary();
  closeDetailLabelEditor('已保存展签');
}

function renderEvidenceViewer() {
  const work = state.works.find((item) => item.id === state.detailWorkId);
  const photo = getWorkEvidence(work).find((item) => item.id === state.detailEvidencePhotoId);
  if (!work || !photo) return;
  setCopy($('#evidenceViewerTitle'), message('{0} · {1}', rawCopy(work.id), photoRoleText(photo)));
  setCopy($('#evidenceSourceNote'), work.evidence?.length ? '这是未经处理的真实输入照片' : '演示作品图 · 这条预置数据没有现场原片');
  $('#evidenceViewerImage').src = photo.src;
  $('#evidenceViewerStage').classList.toggle('is-original-size', state.evidenceZoom);
  setCopy($('#evidenceZoomButton'), state.evidenceZoom ? '适应屏幕' : '查看原始尺寸');
  $('#reeditEvidenceButton').hidden = photo.role !== 'subject' || !work.evidence?.length;
}

function openEvidence(photoId) {
  state.detailEvidencePhotoId = photoId;
  state.evidenceZoom = false;
  renderEvidenceViewer();
  lockBackground();
  evidenceDialog.showModal();
}

function renderShareLabelTargets() {
  const source = state.shareLabelSource;
  if (!source) return;
  const targets = state.groups.filter((group) => group.id !== source.groupId);
  $('#shareLabelTargetList').innerHTML = targets.length ? targets.map((group) => `
    <label class="share-target"><input type="checkbox" data-share-target="${group.id}" ${state.shareLabelTargets.has(group.id) ? 'checked' : ''}><span><strong>${group.id} · ${copyText(group.metadata.title ? rawCopy(group.metadata.title) : '未命名作品')}</strong><small>${copyText(message("{0} 张照片 · {1}", group.photos.length, groupStatus(group).text))}</small></span></label>`).join('') : `<p class="group-empty">${copyText("当前没有其他作品分组")}</p>`;
  setCopy($('#shareLabelCount'), state.shareLabelTargets.size ? message("将跟随 {0} 件作品", state.shareLabelTargets.size) : '尚未选择作品');
  $('#confirmShareLabel').disabled = state.shareLabelTargets.size === 0;
}

function openShareLabel() {
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  const photo = group?.photos.find((item) => item.id === state.activePhotoId);
  if (!group || !photo || !photoHasLabel(photo)) return;
  state.shareLabelSource = { groupId: group.id, photoId: photo.id };
  state.shareLabelTargets.clear();
  renderShareLabelTargets();
  lockBackground();
  shareLabelDialog.showModal();
}

function shareLabelWithTargets() {
  const source = state.shareLabelSource;
  const sourceGroup = state.groups.find((group) => group.id === source?.groupId);
  const sourcePhoto = sourceGroup?.photos.find((photo) => photo.id === source?.photoId);
  if (!sourceGroup || !sourcePhoto || !state.shareLabelTargets.size) return;
  const sourcePhotoId = sourcePhoto.sourcePhotoId || sourcePhoto.id;
  const syncMetadata = $('#shareLabelMetadata').checked;
  let sharedCount = 0;
  state.groups.forEach((group) => {
    if (!state.shareLabelTargets.has(group.id)) return;
    const alreadyShared = group.photos.some((photo) => photo.role === 'label' && (photo.sourcePhotoId || photo.id) === sourcePhotoId);
    if (alreadyShared) return;
    const linked = structuredClone(sourcePhoto);
    const linkCount = state.groups.flatMap((item) => item.photos).filter((photo) => photo.sharedLabel && (photo.sourcePhotoId || photo.id) === sourcePhotoId).length + 1;
    linked.id = `${sourcePhotoId}-L${linkCount}`;
    linked.sourcePhotoId = sourcePhotoId;
    linked.labelSourceId = sourcePhotoId;
    linked.sharedSource = true;
    linked.sharedLabel = true;
    linked.role = 'label';
    linked.hasLabel = true;
    linked.points = null;
    linked.framePoints = null;
    linked.includeFrame = false;
    delete linked.savedPoints;
    delete linked.correctionFrames;
    delete linked.autoFrames;
    group.photos.push(linked);
    if (syncMetadata) {
      ['artist', 'artistEn', 'year', 'medium'].forEach((field) => {
        if (sourceGroup.metadata[field]) group.metadata[field] = sourceGroup.metadata[field];
      });
    }
    group.ocrDone = group.ocrDone || sourceGroup.ocrDone;
    group.labelText = sourceGroup.labelText || group.labelText || '';
    group.ocrConfidence = sourceGroup.ocrConfidence ?? group.ocrConfidence;
    group.ocrLanguage = sourceGroup.ocrLanguage || group.ocrLanguage;
    group.ocrEngine = sourceGroup.ocrEngine || group.ocrEngine;
    sharedCount += 1;
  });
  shareLabelDialog.close();
  state.saveReview = false;
  renderOrganizer();
  schedulePersistence();
  showToast(message("同一张展签已跟随 {0} 件作品，原始文件仍只保存一份", sharedCount));
}

async function startReedit(workId, photoId = null) {
  const work = state.works.find((item) => item.id === workId);
  const evidence = work?.evidence;
  if (!work || !evidence?.length) {
    showToast('这件演示作品没有可重新编辑的现场原片');
    return;
  }
  const subject = evidence.find((photo) => photo.id === photoId) || evidence.find((photo) => photo.role === 'subject');
  state.editingWorkId = workId;
  state.groups = [{
    id: work.id,
    workId: work.id,
    photos: structuredClone(evidence),
    metadata: {
      title: work.title,
      originalTitle: work.originalTitle,
      artist: primaryAuthor(work),
      artistEn: knownAuthor(work.artistEn) ? work.artistEn : '',
      year: work.year,
      medium: work.medium,
    },
    ocrDone: work.status === '展签确认',
    labelText: work.labelText || '',
    ocrConfidence: work.ocrConfidence,
    ocrLanguage: work.ocrLanguage,
    ocrEngine: work.ocrEngine,
    ocrEdited: work.ocrEdited || false,
    fieldSources: { ...work.fieldSources },
    corrected: !!work.corrected,
    correctedSrc: work.corrected ? work.image : null,
    correctedAssetId: work.corrected ? work.imageAssetId || null : null,
    tonalBaseSrc: work.tonalBaseSrc || (work.corrected ? work.image : null),
    tonalBaseAssetId: work.tonalBaseAssetId || null,
    tonalAdjustments: work.tonalAdjustments || { ...DEFAULT_TONAL },
    tonalHistory: [normalizedTonal(work.tonalAdjustments)],
    tonalHistoryIndex: 0,
  }];
  state.activeGroupId = work.id;
  state.activePhotoId = subject?.id || evidence[0].id;
  state.selectedGroups.clear();
  state.selectedPhotos.clear();
  state.lastSelectedPhoto = null;
  state.saveReview = false;
  state.inspectorPreview = work.corrected ? 'corrected' : 'original';
  state.tonalDraft = null;
  state.tonalDirty = false;
  await switchView('organizer');
  openCorrection();
}

function defaultCorrectionPoints() {
  return [{ x: 4, y: 4 }, { x: 96, y: 4 }, { x: 96, y: 96 }, { x: 4, y: 96 }];
}

function hasValidCorrectionOrder(points, image) {
  return isOrderedQuad(points, image.naturalWidth / image.naturalHeight);
}

function setCorrectionOrderHint(blockedHandle = null) {
  const text = blockedHandle
    ? message("请把 {0} 留在对应方向，避免画面翻转。", blockedHandle.dataset.copyAriaLabel)
    : defaultCorrectionHint;
  if (correctionHint.textContent === formatCopy(text)) return;
  setCopy(correctionHint, text);
  correctionHint.classList.toggle('is-order-blocked', Boolean(blockedHandle));
  correctionHandles.forEach((handle) => handle.classList.toggle('is-order-blocked', handle === blockedHandle));
}

function updateCorrectionPoints() {
  if (!state.correction) return;
  const points = state.correction.points;
  $('#correctionPolygon').setAttribute('points', points.map((point) => `${point.x},${point.y}`).join(' '));
  correctionHandles.forEach((handle, index) => {
    handle.style.left = `${points[index].x}%`;
    handle.style.top = `${points[index].y}%`;
  });
  if (correctionImage.naturalWidth) {
    const pixels = points.map((point) => ({ x: point.x * correctionImage.naturalWidth / 100, y: point.y * correctionImage.naturalHeight / 100 }));
    const width = (Math.hypot(pixels[1].x - pixels[0].x, pixels[1].y - pixels[0].y) + Math.hypot(pixels[2].x - pixels[3].x, pixels[2].y - pixels[3].y)) / 2;
    const height = (Math.hypot(pixels[3].x - pixels[0].x, pixels[3].y - pixels[0].y) + Math.hypot(pixels[2].x - pixels[1].x, pixels[2].y - pixels[1].y)) / 2;
    const outputWidth = Math.round(Math.min(1000, Math.max(400, width)));
    const outputHeight = Math.round(outputWidth * height / Math.max(width, 1));
    $('#outputSize').textContent = `${outputWidth} × ${outputHeight} px`;
  }
}

function hideCorrectionLoupe() {
  $('#correctionLoupe').hidden = true;
}

function finishCornerDrag() {
  dragCorner = null;
  hideCorrectionLoupe();
}

function updateCorrectionLoupe(clientX, clientY) {
  if (dragCorner === null || !state.correction?.sourceImage) return;
  const loupe = $('#correctionLoupe');
  const canvas = $('#loupeCanvas');
  const image = state.correction.sourceImage;
  const size = 180;
  const stageRect = correctionStage.getBoundingClientRect();
  const point = state.correction.points[dragCorner];
  const sourceWidth = image.naturalWidth * 54 / stageRect.width;
  const sourceHeight = image.naturalHeight * 54 / stageRect.height;
  const centerX = point.x / 100 * image.naturalWidth;
  const centerY = point.y / 100 * image.naturalHeight;
  const sourceX = Math.max(0, Math.min(image.naturalWidth - sourceWidth, centerX - sourceWidth / 2));
  const sourceY = Math.max(0, Math.min(image.naturalHeight - sourceHeight, centerY - sourceHeight / 2));
  const context = canvas.getContext('2d');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.clearRect(0, 0, size, size);
  context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, size, size);
  const margin = 14;
  let left = clientX + 30;
  let top = window.innerWidth <= 600 ? clientY - 215 : clientY - size / 2;
  if (left + size > window.innerWidth - margin) left = clientX - size - 30;
  left = Math.max(margin, Math.min(window.innerWidth - size - margin, left));
  top = Math.max(margin, Math.min(window.innerHeight - size - margin, top));
  loupe.style.left = `${left}px`;
  loupe.style.top = `${top}px`;
  loupe.hidden = false;
}

function fitCorrectionStage() {
  if (!correctionDialog.open || !state.correction || !correctionImage.naturalWidth) return;
  const area = $('.correction-canvas-area');
  const areaStyle = getComputedStyle(area);
  const shellStyle = getComputedStyle($('.correction-shell'));
  const hint = $('.canvas-hint');
  const hintStyle = getComputedStyle(hint);
  const ratio = correctionImage.naturalWidth / correctionImage.naturalHeight;
  const stacked = getComputedStyle($('.correction-body')).display === 'flex';
  const maxWidth = area.clientWidth - parseFloat(areaStyle.paddingLeft) - parseFloat(areaStyle.paddingRight);
  const pageChrome = $('.correction-header').offsetHeight + parseFloat(shellStyle.paddingTop) + parseFloat(shellStyle.paddingBottom);
  const canvasChrome = parseFloat(areaStyle.paddingTop) + parseFloat(areaStyle.paddingBottom) + hint.offsetHeight + parseFloat(hintStyle.marginTop);
  const maxHeight = stacked
    ? correctionDialog.clientHeight * .45
    : Math.max(240, correctionDialog.clientHeight - pageChrome - canvasChrome);
  const width = Math.min(maxWidth, maxHeight * ratio);
  if (width <= 0) return;
  correctionStage.style.width = `${width}px`;
  correctionStage.style.height = `${width / ratio}px`;
  updateCorrectionPoints();
}

function showCorrectionDialog() {
  const mode = state.correction.mode;
  correctionDialog.dataset.mode = mode;
  $('#correctionKicker').textContent = mode === 'label' ? 'LABEL OCR' : 'MANUAL RECTIFICATION';
  setCopy(correctionImage, mode === 'label' ? '待框选展签的照片' : '待校正的作品主体照片', 'alt');
  setCorrectionOrderHint();
  lockBackground();
  if (document.documentElement.dataset.theme === 'museum') {
    mainContent.inert = true;
    correctionDialog.show();
  } else {
    correctionDialog.showModal();
  }
  correctionDialog.scrollTop = 0;
  requestAnimationFrame(fitCorrectionStage);
}

async function initializeCorrectionFrames(photo) {
  const correction = state.correction;
  if (!correction) return;
  const valid = (points) => hasValidCorrectionOrder(points, correction.sourceImage);
  const hadSavedPoints = Boolean(photo.savedPoints);
  const savedPoints = valid(photo.savedPoints) ? photo.savedPoints : null;
  let initialFrames = { art: photo.points, frame: photo.framePoints };
  let status = '已自动定位作品边界，请核对并微调';
  // Refresh the reset target for uploaded photos, even when reopening previously saved manual points.
  if (!valid(initialFrames.art) || !valid(initialFrames.frame)) {
    setCopy($('#detectionStatus'), '正在自动估计作品边界…');
    const detected = await detectArtworkFrames(correction.sourceImage);
    initialFrames = { art: detected.artPoints, frame: detected.framePoints };
    if (detected.detection === 'fallback') status = '未能可靠识别边界，已用原片范围起框，请手动调整';
    else if (detected.separateFrame) status = '已分别估计画框外沿与画面边界，请核对并微调';
    else status = '已估计作品边界，可分别微调含框和去框选区';
  }
  if (state.correction !== correction || !correctionDialog.open) return;
  const mode = correction.includeFrame ? 'frame' : 'art';
  correction.frames = Object.fromEntries(['art', 'frame'].map((key) => {
    const saved = photo.correctionFrames?.[key];
    return [key, clonePoints(valid(saved) ? saved : initialFrames[key])];
  }));
  correction.points = clonePoints(savedPoints || (hadSavedPoints ? initialFrames[mode] : correction.frames[mode]));
  correction.initialFrames = initialFrames;
  correction.initialStatus = status;
  $('#includeFrame').checked = correction.includeFrame;
  setCopy($('#detectionStatus'), savedPoints ? '已恢复上次校正角点，可继续微调'
    : hadSavedPoints ? message("上次角点顺序异常。{0}", status) : status);
  $('#applyCorrection').disabled = false;
  updateCorrectionPoints();
}

async function initializeLabelRegion(photo) {
  const correction = state.correction;
  if (!correction) return;
  let points = photo.labelPoints;
  let status = '已恢复上次展签区域，可继续微调';
  if (!hasValidCorrectionOrder(points, correction.sourceImage)) {
    setCopy($('#detectionStatus'), '正在估计展签区域…');
    const detected = await detectArtworkFrames(correction.sourceImage);
    points = detected.framePoints;
    status = detected.detection === 'auto'
      ? '已建议展签区域，请核对四角。'
      : '未能可靠识别展签，请手动框选文字区域';
    if (photo.labelPoints) status = message("上次角点顺序异常。{0}", status);
  }
  if (state.correction !== correction || !correctionDialog.open) return;
  correction.points = clonePoints(points);
  correction.initialFrames = { art: points, frame: points };
  correction.frames = { art: clonePoints(points), frame: clonePoints(points) };
  setCopy($('#detectionStatus'), status);
  $('#applyCorrection').disabled = false;
  updateCorrectionPoints();
}

function openLabelCorrection() {
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  const photo = group?.photos.find((item) => item.id === state.activePhotoId);
  if (!group || !photo || labelRecognitionProgress.has(group)) return;
  if (!photoHasLabel(photo)) {
    showToast('请先确认这张照片包含展签');
    return;
  }
  state.correction = {
    mode: 'label',
    groupId: group.id,
    photoId: photo.id,
    language: $('#ocrLanguage')?.value || group.ocrLanguage || state.ocrLanguage,
    points: defaultCorrectionPoints(),
    includeFrame: false,
    frames: null,
    initialFrames: null,
  };
  $('#correctionWorkId').textContent = `LABEL ${group.id}`;
  setCopy($('#correctionTitle'), '框选展签，再识别文字。');
  setCopy($('#correctionPanelTitle'), '展签区域');
  setCopy($('#correctionDescription'), '框住展签文字，尽量避开画作、墙面和其他标签。');
  $('#frameOption').hidden = true;
  $('#applyCorrection').innerHTML = `${copyText("识别此区域")} <span>→</span>`;
  setCopy($('#processingNote'), '区域预处理与 OCR 均在当前浏览器内完成');
  setCopy($('#detectionStatus'), '正在准备展签区域…');
  $('#applyCorrection').disabled = true;
  correctionImage.onload = async () => {
    if (!state.correction) return;
    state.correction.sourceImage = correctionImage;
    fitCorrectionStage();
    await initializeLabelRegion(photo);
  };
  correctionImage.src = photo.src;
  showCorrectionDialog();
}

function openCorrection() {
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  const photo = group?.photos.find((item) => item.role === 'subject');
  if (!group || !photo) {
    showToast('请先在当前分组中指定一张作品主体');
    return;
  }
  state.activePhotoId = photo.id;
  if (group.corrected && group.correctedSrc) state.inspectorPreview = 'corrected';
  state.correction = {
    mode: 'artwork',
    groupId: group.id,
    photoId: photo.id,
    points: defaultCorrectionPoints(),
    includeFrame: photo.includeFrame === true,
    frames: null,
    initialFrames: null,
  };
  $('#correctionWorkId').textContent = `WORK ${group.id}`;
  setCopy($('#correctionTitle'), document.documentElement.dataset.theme === 'museum'
    ? '把现场照片还原成画作。'
    : '把现场照片，还原成作品。');
  setCopy($('#correctionPanelTitle'), '四点透视校正');
  setCopy($('#correctionDescription'), '保留作品，去掉墙面与拍摄角度。原片不会被修改。');
  $('#frameOption').hidden = false;
  $('#applyCorrection').innerHTML = `${copyText("应用校正")} <span>→</span>`;
  setCopy($('#processingNote'), '自动定位与透视计算均在当前浏览器内完成');
  setCopy($('#detectionStatus'), '正在准备作品边界…');
  $('#applyCorrection').disabled = true;
  correctionImage.onload = async () => {
    if (!state.correction) return;
    state.correction.sourceImage = correctionImage;
    fitCorrectionStage();
    await initializeCorrectionFrames(photo);
  };
  correctionImage.src = photo.src;
  showCorrectionDialog();
}

async function runOcr(group, photo, source, language) {
  if (labelRecognitionProgress.has(group)) return;
  state.ocrLanguage = language;
  group.ocrError = null;
  labelRecognitionErrors.delete(group);
  const viewShowsGroup = () => state.groups.find((item) => item.id === state.activeGroupId) === group;
  const photoStillInGroup = () => state.groups.includes(group) && group.photos.includes(photo) && photoHasLabel(photo);
  labelRecognitionProgress.set(group, '正在准备展签识别…');
  if (viewShowsGroup()) renderInspector();
  try {
    const result = await recognizeLabel(photo, language, (recognition) => {
      if (recognition.status !== 'recognizing text') return;
      const progress = message("正在识别文字 {0}%", Math.round((recognition.progress || 0) * 100));
      labelRecognitionProgress.set(group, progress);
      const status = viewShowsGroup() && $('#ocrProgress');
      if (status) setCopy(status, progress);
    }, { source, preprocess: true });
    if (!photoStillInGroup()) return;
    group.ocrAttempted = true;
    if (result.text) {
      group.labelText = result.text;
      applyOcrFields(group, result.text);
      group.ocrConfidence = result.confidence;
      group.ocrLanguage = language;
      group.ocrEngine = result.engine;
      group.ocrPreprocess = 'grayscale-contrast';
      group.ocrDone = true;
      showToast('本地 OCR 已完成，请核对原文与作品字段');
    } else {
      group.ocrError = '没有识别到清晰文字，可调整区域或换语言重试。';
    }
  } catch (error) {
    if (photoStillInGroup()) {
      const copy = message('识别失败：{0}，可调整区域后重试。', errorCopy(error));
      labelRecognitionErrors.set(group, copy);
      group.ocrError = formatCopy(copy, 'zh-CN');
    }
  } finally {
    labelRecognitionProgress.delete(group);
    if (viewShowsGroup()) renderInspector();
    if (photoStillInGroup()) schedulePersistence();
  }
}

function solveLinearSystem(matrix, vector) {
  const size = vector.length;
  const augmented = matrix.map((row, index) => [...row, vector[index]]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    }
    [augmented[column], augmented[pivot]] = [augmented[pivot], augmented[column]];
    if (Math.abs(augmented[column][column]) < 1e-10) return null;
    for (let row = column + 1; row < size; row += 1) {
      const factor = augmented[row][column] / augmented[column][column];
      for (let index = column; index <= size; index += 1) augmented[row][index] -= factor * augmented[column][index];
    }
  }
  const solution = Array(size).fill(0);
  for (let row = size - 1; row >= 0; row -= 1) {
    let sum = augmented[row][size];
    for (let column = row + 1; column < size; column += 1) sum -= augmented[row][column] * solution[column];
    solution[row] = sum / augmented[row][row];
  }
  return solution;
}

function homographyToSource(destination, source) {
  const matrix = [];
  const vector = [];
  destination.forEach(([x, y], index) => {
    const [u, v] = source[index];
    matrix.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    vector.push(u);
    matrix.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    vector.push(v);
  });
  return solveLinearSystem(matrix, vector);
}

function warpPerspective(image, points) {
  if (!hasValidCorrectionOrder(points, image)) throw new CopyError('请按 01 左上、02 右上、03 右下、04 左下重新框选。');
  const sourceWidth = image.naturalWidth;
  const sourceHeight = image.naturalHeight;
  const sourcePoints = points.map((point) => [point.x * sourceWidth / 100, point.y * sourceHeight / 100]);
  const widthEstimate = (Math.hypot(sourcePoints[1][0] - sourcePoints[0][0], sourcePoints[1][1] - sourcePoints[0][1]) + Math.hypot(sourcePoints[2][0] - sourcePoints[3][0], sourcePoints[2][1] - sourcePoints[3][1])) / 2;
  const heightEstimate = (Math.hypot(sourcePoints[3][0] - sourcePoints[0][0], sourcePoints[3][1] - sourcePoints[0][1]) + Math.hypot(sourcePoints[2][0] - sourcePoints[1][0], sourcePoints[2][1] - sourcePoints[1][1])) / 2;
  const outputWidth = Math.round(Math.min(1000, Math.max(400, widthEstimate)));
  const outputHeight = Math.round(Math.min(1200, Math.max(400, outputWidth * heightEstimate / Math.max(widthEstimate, 1))));
  const coefficients = homographyToSource([[0, 0], [outputWidth - 1, 0], [outputWidth - 1, outputHeight - 1], [0, outputHeight - 1]], sourcePoints);
  if (!coefficients) throw new CopyError('无法根据当前角点计算透视');
  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = sourceWidth;
  sourceCanvas.height = sourceHeight;
  const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
  sourceContext.drawImage(image, 0, 0);
  const sourceData = sourceContext.getImageData(0, 0, sourceWidth, sourceHeight).data;
  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = outputWidth;
  outputCanvas.height = outputHeight;
  const outputContext = outputCanvas.getContext('2d');
  const outputImage = outputContext.createImageData(outputWidth, outputHeight);
  const outputData = outputImage.data;
  const [a, b, c, d, e, f, g, h] = coefficients;
  for (let y = 0; y < outputHeight; y += 1) {
    for (let x = 0; x < outputWidth; x += 1) {
      const denominator = g * x + h * y + 1;
      const sourceX = (a * x + b * y + c) / denominator;
      const sourceY = (d * x + e * y + f) / denominator;
      const targetIndex = (y * outputWidth + x) * 4;
      if (sourceX < 0 || sourceY < 0 || sourceX >= sourceWidth - 1 || sourceY >= sourceHeight - 1) {
        outputData[targetIndex + 3] = 255;
        outputData[targetIndex] = 232;
        outputData[targetIndex + 1] = 229;
        outputData[targetIndex + 2] = 220;
        continue;
      }
      const x0 = Math.floor(sourceX);
      const y0 = Math.floor(sourceY);
      const dx = sourceX - x0;
      const dy = sourceY - y0;
      for (let channel = 0; channel < 3; channel += 1) {
        const topLeft = sourceData[(y0 * sourceWidth + x0) * 4 + channel];
        const topRight = sourceData[(y0 * sourceWidth + x0 + 1) * 4 + channel];
        const bottomLeft = sourceData[((y0 + 1) * sourceWidth + x0) * 4 + channel];
        const bottomRight = sourceData[((y0 + 1) * sourceWidth + x0 + 1) * 4 + channel];
        const top = topLeft + (topRight - topLeft) * dx;
        const bottom = bottomLeft + (bottomRight - bottomLeft) * dx;
        outputData[targetIndex + channel] = top + (bottom - top) * dy;
      }
      outputData[targetIndex + 3] = 255;
    }
  }
  outputContext.putImageData(outputImage, 0, 0);
  return outputCanvas.toDataURL('image/jpeg', .93);
}

async function applyCorrection() {
  const correction = state.correction;
  if (!correction?.sourceImage) return;
  hideCorrectionLoupe();
  const button = $('#applyCorrection');
  button.disabled = true;
  setCopy($('#processingNote'), correction.mode === 'label' ? '正在截取展签区域…' : '正在逐像素重建作品…');
  await new Promise((resolve) => setTimeout(resolve, 60));
  if (!correctionDialog.open || state.correction !== correction) return;
  try {
    if (state.correction.mode === 'label') {
      const group = state.groups.find((item) => item.id === state.correction.groupId);
      const photo = group.photos.find((item) => item.id === state.correction.photoId);
      const cropSource = warpPerspective(state.correction.sourceImage, state.correction.points);
      photo.labelPoints = clonePoints(state.correction.points);
      correctionDialog.close();
      schedulePersistence();
      await runOcr(group, photo, cropSource, correction.language);
      return;
    }
    const mode = state.correction.includeFrame ? 'frame' : 'art';
    state.correction.frames[mode] = clonePoints(state.correction.points);
    const correctedSrc = warpPerspective(state.correction.sourceImage, state.correction.points);
    const group = state.groups.find((item) => item.id === state.correction.groupId);
    group.correctedAssetId = null;
    const photo = group.photos.find((item) => item.id === state.correction.photoId);
    photo.savedPoints = clonePoints(state.correction.points);
    photo.correctionFrames = { art: clonePoints(state.correction.frames.art), frame: clonePoints(state.correction.frames.frame) };
    photo.autoFrames = { art: clonePoints(state.correction.initialFrames.art), frame: clonePoints(state.correction.initialFrames.frame) };
    photo.includeFrame = state.correction.includeFrame;
    group.corrected = true;
    group.correctedSrc = correctedSrc;
    group.tonalBaseSrc = correctedSrc;
    group.tonalBaseAssetId = null;
    group.tonalAdjustments = { ...DEFAULT_TONAL };
    group.tonalHistory = [{ ...DEFAULT_TONAL }];
    group.tonalHistoryIndex = 0;
    state.tonalDraft = { ...DEFAULT_TONAL };
    state.tonalDirty = false;
    state.inspectorPreview = 'corrected';
    state.saveReview = false;
    correctionDialog.close();
    renderOrganizer();
    schedulePersistence();
    showToast(message("{0} 已生成校正图，可在右侧对照现场原片", group.id));
  } catch (error) {
    setCopy($('#processingNote'), errorCopy(error));
    button.disabled = false;
  }
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(1)} TB`;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function refreshStorageQuota() {
  const estimate = await estimateStorage();
  $('#storageUsed').textContent = estimate ? formatBytes(estimate.usage) : '—';
  $('#storageQuota').textContent = estimate ? formatBytes(estimate.quota) : '—';
  $('#storageAvailable').textContent = estimate ? formatBytes(estimate.available) : '—';
  const note = $('#storageQuotaNote');
  note.classList.toggle('is-low', Boolean(estimate?.low));
  const warning = estimate?.low ? '用量已接近配额，建议先检查可回收图片。' : '';
  setCopy(note, estimate ? message("以上是浏览器估算的站点用量。{0}", warning) : '当前浏览器暂未提供配额估算。');
}

function setStorageBusy(busy) {
  storageBusy = busy;
  $('#scanStorage').disabled = busy || !persistenceReady;
  $('#reclaimStorage').disabled = busy;
}

async function openStorage() {
  await restoration;
  if (storageDialog.open || storageBusy) return;
  inspectedAssets = [];
  $('#reclaimStorage').hidden = true;
  setCopy($('#storageResult'), persistenceReady
    ? '检查作品库和整理分组已不再引用的本地图片。'
    : '作品库暂时无法读取，回收不可用。');
  setStorageBusy(false);
  storageDialog.showModal();
  lockBackground();
  await refreshStorageQuota();
}

async function inspectStorage() {
  if (storageBusy || !persistenceReady) return;
  setStorageBusy(true);
  inspectedAssets = [];
  const reclaim = $('#reclaimStorage');
  reclaim.hidden = true;
  setCopy($('#storageResult'), '正在检查图片引用…');
  try {
    const { ids, bytes } = await scanUnusedAssets(state);
    inspectedAssets = ids;
    reclaim.hidden = ids.length === 0;
    setCopy(reclaim, message("回收 {0} 张图片", ids.length));
    setCopy($('#storageResult'), ids.length
      ? message("可回收 {0} 张未引用图片，约 {1}。", ids.length, formatBytes(bytes))
      : '没有可回收的图片。');
  } catch (error) {
    setCopy($('#storageResult'), message("检查未完成。{0}", errorCopy(error)));
  } finally {
    setStorageBusy(false);
  }
}

async function reclaimStorage() {
  if (storageBusy || !persistenceReady || !inspectedAssets.length) return;
  setStorageBusy(true);
  setCopy($('#storageResult'), '正在复核引用并回收图片…');
  try {
    const { removed, bytes, skipped, failed } = await reclaimUnusedAssets(state, inspectedAssets);
    inspectedAssets = [];
    $('#reclaimStorage').hidden = true;
    const skippedNote = skipped ? message(" {0} 张已被引用或已处理，已跳过。", skipped) : '';
    const failedNote = failed ? message(" {0} 张未能全部回收，可以重新检查。", failed) : '';
    setCopy($('#storageResult'), message("已回收 {0} 张图片，约 {1}。{2}{3}", removed, formatBytes(bytes), skippedNote, failedNote));
    await refreshStorageQuota();
  } catch (error) {
    setCopy($('#storageResult'), message("回收未完成。{0}", errorCopy(error)));
  } finally {
    setStorageBusy(false);
  }
}

function updateBackupProgress(progress) {
  $('#backupProgress').hidden = false;
  const bar = $('#backupProgressBar');
  if (progress.total) {
    bar.max = progress.total;
    bar.value = progress.current;
  } else {
    bar.removeAttribute('value');
  }
  const labels = {
    collect: message("正在读取图片 {0}", progress.current || 0),
    verify: message("正在校验图片 {0} / {1}", progress.current, progress.total),
    pack: message("正在打包图片 {0} / {1}", progress.current, progress.total),
    restore: message("正在恢复图片 {0} / {1}", progress.current, progress.total),
  };
  setCopy($('#backupProgressText'), labels[progress.phase] || '正在处理备份…');
}

function beginBackupOperation(title, description) {
  backupBusy = true;
  backupController = new AbortController();
  setCopy($('#backupTitle'), title);
  setCopy($('#backupDescription'), description);
  $('#backupStats').hidden = true;
  $('#backupError').hidden = true;
  $('#confirmBackup').hidden = true;
  $('#backupProgress').hidden = false;
  $('#backupProgressBar').removeAttribute('value');
  setCopy($('#backupProgressText'), '正在准备…');
  setCopy($('#cancelBackup'), '取消');
  if (!backupDialog.open) {
    backupDialog.showModal();
    lockBackground();
  }
}

function finishBackupOperation() {
  backupBusy = false;
  backupController = null;
}

function showBackupError(error) {
  finishBackupOperation();
  setCopy($('#backupTitle'), '备份操作未完成');
  setCopy($('#backupDescription'), '现有作品库没有被修改。你可以关闭窗口后重试。');
  $('#backupProgress').hidden = true;
  $('#confirmBackup').hidden = true;
  setCopy($('#backupError'), errorCopy(error));
  $('#backupError').hidden = false;
  setCopy($('#cancelBackup'), '关闭');
}

function closeBackupOperation() {
  backupController?.abort();
  pendingBackup = null;
  if (backupDialog.open) backupDialog.close();
}

async function exportArchive() {
  if (backupBusy) return;
  pendingBackup = null;
  beginBackupOperation('正在生成完整备份', '作品、分组、原图、处理图和整理状态都会在本地打包，不会上传。');
  try {
    const { blob, manifest } = await createBackup(state, {
      signal: backupController.signal,
      onProgress: updateBackupProgress,
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gallery-memo-${new Date().toISOString().slice(0, 10)}.zip`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    finishBackupOperation();
    closeBackupOperation();
    showToast(message("完整备份已导出 · {0} 件作品 · {1} 张图片", manifest.workCount, manifest.assetCount));
  } catch (error) {
    if (error.name === 'AbortError') {
      finishBackupOperation();
      showToast('已取消完整备份');
    } else showBackupError(error);
  }
}

async function selectBackupFile(file) {
  if (!file || backupBusy) return;
  beginBackupOperation('正在检查备份', '先核对格式版本、作品关系与每张图片的完整性，此时不会修改当前作品库。');
  try {
    pendingBackup = await readBackup(file, {
      signal: backupController.signal,
      onProgress: updateBackupProgress,
    });
    finishBackupOperation();
    const { manifest } = pendingBackup;
    setCopy($('#backupTitle'), '确认恢复这份备份？');
    setCopy($('#backupDescription'), message("当前浏览器有 {0} 件作品，备份中有 {1} 件。恢复会替换当前作品库；如需保留现状，请先取消并导出当前备份。", state.works.length, manifest.workCount));
    setCopy($('#backupWorkCount'), message("{0} 件", manifest.workCount));
    setCopy($('#backupGroupCount'), message("{0} 组", manifest.groupCount));
    setCopy($('#backupAssetCount'), message("{0} 张", manifest.assetCount));
    $('#backupByteSize').textContent = formatBytes(manifest.totalBytes);
    $('#backupStats').hidden = false;
    $('#backupProgress').hidden = true;
    $('#confirmBackup').hidden = false;
    setCopy($('#cancelBackup'), '取消');
  } catch (error) {
    pendingBackup = null;
    if (error.name === 'AbortError') {
      finishBackupOperation();
      showToast('已取消备份检查');
    } else showBackupError(error);
  }
}

async function confirmBackupRestore() {
  if (!pendingBackup || backupBusy) return;
  const backup = pendingBackup;
  beginBackupOperation('正在恢复完整作品库', '图片先写入临时资产并验证可读，全部完成后才一次性更新作品库。');
  replacingLibrary = true;
  clearTimeout(saveTimer);
  try {
    const restored = await restoreBackup(backup, {
      signal: backupController.signal,
      onProgress: updateBackupProgress,
    });
    applyPersistedState(restored);
    pendingBackup = null;
    persistenceReady = true;
    savedRevision = saveRevision;
    setSaveStatus('已保存到此浏览器');
    finishBackupOperation();
    closeBackupOperation();
    renderLibrary();
    showToast(message("恢复完成 · {0} 件作品 · {1} 个整理分组", restored.works.length, restored.groups.length));
  } catch (error) {
    if (error.name === 'AbortError') {
      finishBackupOperation();
      pendingBackup = null;
      showToast('已取消恢复，现有作品库未改变');
    } else showBackupError(error);
  } finally {
    replacingLibrary = false;
    if (saveRevision !== savedRevision) schedulePersistence();
  }
}

document.addEventListener('click', async (event) => {
  const action = event.target.closest('[data-action]');
  if (action?.dataset.action === 'darkroom') {
    if (correctionDialog.open) return;
    if (state.view !== 'organizer') await switchView('organizer');
    openCorrection();
  } else if (action) await switchView(action.dataset.action);
});

artworkGrid.addEventListener('click', (event) => {
  const button = event.target.closest('[data-work-id]');
  if (button) openDetail(button.dataset.workId);
});
artworkGrid.addEventListener('load', (event) => {
  if (event.target.matches('img')) queueMasonryLayout();
}, true);

$('#searchInput').addEventListener('input', () => {
  state.page = 0;
  state.visibleCount = 30;
  renderLibrary();
});
$('#authorFilters').addEventListener('click', (event) => {
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  state.filter = button.dataset.filter;
  state.page = 0;
  state.visibleCount = 30;
  renderLibrary();
});
document.querySelectorAll('[data-density]').forEach((button) => button.addEventListener('click', () => {
  state.density = Number(button.dataset.density);
  document.querySelectorAll('[data-density]').forEach((item) => item.classList.toggle('is-active', item === button));
  renderLibrary();
}));
$('#exportButton').addEventListener('click', exportArchive);
$('#storageButton').addEventListener('click', openStorage);
$('#closeStorage').addEventListener('click', () => storageDialog.close());
$('#scanStorage').addEventListener('click', inspectStorage);
$('#reclaimStorage').addEventListener('click', reclaimStorage);
storageDialog.addEventListener('close', unlockBackground);
$('#importBackupButton').addEventListener('click', () => $('#backupInput').click());
$('#backupInput').addEventListener('change', (event) => {
  selectBackupFile(event.target.files[0]);
  event.target.value = '';
});
$('#confirmBackup').addEventListener('click', confirmBackupRestore);
$('#cancelBackup').addEventListener('click', closeBackupOperation);
$('#closeBackup').addEventListener('click', closeBackupOperation);
backupDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeBackupOperation();
});
$('#previousPage').addEventListener('click', () => goToPage(state.page - 1));
$('#nextPage').addEventListener('click', () => goToPage(state.page + 1));
const loadObserver = new IntersectionObserver((entries) => {
  if (entries.some((entry) => entry.isIntersecting) && state.view === 'library') loadNextBatch();
}, { rootMargin: '600px 0px' });
loadObserver.observe($('#scrollSentinel'));
$('#mergeButton').addEventListener('click', () => mergeSelectedGroups());
$('#visualAnalysisButton').addEventListener('click', () => runVisualSuggestions());
$('#applyVisualRoles').addEventListener('click', applyAllVisualRoles);
$('#visualMergeList').addEventListener('click', (event) => {
  const accept = event.target.closest('[data-accept-visual-merge]');
  if (accept) {
    const suggestion = state.visualMerges.find((item) => item.id === accept.dataset.acceptVisualMerge);
    if (suggestion) mergeSelectedGroups(suggestion);
  }
  const ignore = event.target.closest('[data-ignore-visual-merge]');
  if (ignore) ignoreVisualMerge(ignore.dataset.ignoreVisualMerge);
});
$('#correctButton').addEventListener('click', openCorrection);
$('#saveWorksButton').addEventListener('click', reviewSaveWorks);
$('#cancelSaveWorks').addEventListener('click', () => {
  state.saveReview = false;
  renderSaveReview();
});
$('#confirmSaveWorksButton').addEventListener('click', saveWorks);
$('#uploadButton').addEventListener('click', () => $('#fileInput').click());
$('#importStepButton').addEventListener('click', () => $('#fileInput').click());
$('#fileInput').addEventListener('change', (event) => handleFiles(event.target.files));
$('#clearPhotoSelection').addEventListener('click', () => {
  state.selectedPhotos.clear();
  state.lastSelectedPhoto = null;
  renderOrganizer();
});
$('#splitSelectedPhotos').addEventListener('click', splitChosenPhotos);
$('#photoContextMenu').addEventListener('click', (event) => {
  const item = event.target.closest('[data-photo-action]');
  if (!item || item.disabled) return;
  const action = item.dataset.photoAction;
  closePhotoContextMenu();
  if (action === 'correct') correctContextPhoto();
  if (action === 'share') openShareLabel();
  if (action === 'linked') addLinkedWork();
  if (action === 'split') splitActivePhoto();
});
document.addEventListener('click', (event) => {
  if (Date.now() < suppressPhotoClickUntil) return;
  if (!$('#photoContextMenu').hidden && !event.target.closest('#photoContextMenu, .language-switch')) closePhotoContextMenu();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closePhotoContextMenu();
});
document.addEventListener('scroll', closePhotoContextMenu, true);
window.addEventListener('resize', closePhotoContextMenu);
$('#demoResetButton').addEventListener('click', async () => {
  $('#demoResetButton').disabled = true;
  demoGroupsPromise = buildDemoGroups();
  await ensureDemoGroups();
  state.selectedGroups.clear();
  state.selectedPhotos.clear();
  state.lastSelectedPhoto = null;
  state.visualMerges = [];
  state.visualStats = createVisualStats();
  state.visualAnalyzedAt = null;
  state.activeGroupId = state.groups[0].id;
  state.activePhotoId = state.groups[0].photos[0].id;
  renderOrganizer();
  $('#demoResetButton').disabled = false;
  schedulePersistence();
  showToast('演示批次已恢复为 4 件作品、9 张照片');
});

groupsList.addEventListener('contextmenu', (event) => {
  const photo = event.target.closest('[data-photo-id]');
  if (!photo) return;
  event.preventDefault();
  openPhotoContextMenu(photo.dataset.groupId, photo.dataset.photoId, event.clientX, event.clientY);
});
groupsList.addEventListener('pointerdown', (event) => {
  if (event.pointerType !== 'touch' || event.button !== 0 || event.target.closest('input')) return;
  const photo = event.target.closest('[data-photo-id]');
  if (!photo) return;
  clearLongPress();
  longPressOrigin = { x: event.clientX, y: event.clientY, groupId: photo.dataset.groupId, photoId: photo.dataset.photoId };
  longPressTimer = setTimeout(() => {
    suppressPhotoClickUntil = Date.now() + 800;
    openPhotoContextMenu(photo.dataset.groupId, photo.dataset.photoId, event.clientX, event.clientY);
  }, 560);
});
groupsList.addEventListener('pointermove', (event) => {
  if (longPressOrigin && Math.hypot(event.clientX - longPressOrigin.x, event.clientY - longPressOrigin.y) > 10) clearLongPress();
});
groupsList.addEventListener('pointerup', clearLongPress);
groupsList.addEventListener('pointercancel', clearLongPress);
groupsList.addEventListener('click', (event) => {
  if (Date.now() < suppressPhotoClickUntil) {
    event.preventDefault();
    return;
  }
  if (event.target.closest('[data-select-photo]')) return;
  const photo = event.target.closest('[data-photo-id]');
  if (photo) selectGroup(photo.dataset.groupId, photo.dataset.photoId);
  const group = event.target.closest('[data-open-group]');
  if (group) selectGroup(group.dataset.openGroup);
});
groupsList.addEventListener('keydown', (event) => {
  if (!['Enter', ' '].includes(event.key) || event.target.matches('input')) return;
  const photo = event.target.closest('[data-photo-id]');
  if (photo) {
    event.preventDefault();
    selectGroup(photo.dataset.groupId, photo.dataset.photoId);
  }
});
groupsList.addEventListener('change', (event) => {
  const photoCheckbox = event.target.closest('[data-select-photo]');
  if (photoCheckbox) {
    const photoId = photoCheckbox.dataset.selectPhoto;
    const groupId = photoCheckbox.dataset.photoGroup;
    const group = state.groups.find((item) => item.id === groupId);
    const previous = state.lastSelectedPhoto;
    if (group && event.shiftKey && previous?.groupId === groupId) {
      const from = group.photos.findIndex((photo) => photo.id === previous.photoId);
      const to = group.photos.findIndex((photo) => photo.id === photoId);
      const start = Math.min(from, to);
      const end = Math.max(from, to);
      if (from >= 0 && to >= 0) {
        group.photos.slice(start, end + 1).forEach((photo) => {
          if (photoCheckbox.checked) state.selectedPhotos.add(photo.id);
          else state.selectedPhotos.delete(photo.id);
        });
      }
    } else if (photoCheckbox.checked) state.selectedPhotos.add(photoId);
    else state.selectedPhotos.delete(photoId);
    state.lastSelectedPhoto = { groupId, photoId };
    renderOrganizer();
    return;
  }
  const checkbox = event.target.closest('[data-select-group]');
  if (!checkbox) return;
  if (checkbox.checked) state.selectedGroups.add(checkbox.dataset.selectGroup);
  else state.selectedGroups.delete(checkbox.dataset.selectGroup);
  renderOrganizer();
});

inspector.addEventListener('click', async (event) => {
  if (event.target.closest('#undoTonalButton')) moveTonalHistory(-1);
  if (event.target.closest('#redoTonalButton')) moveTonalHistory(1);
  if (event.target.closest('#resetTonalButton')) resetTonal();
  if (event.target.closest('#applyTonalButton')) await applyTonalChanges();
  const acceptVisualRole = event.target.closest('[data-accept-visual-role]');
  if (acceptVisualRole) applyOneVisualRole(acceptVisualRole.dataset.acceptVisualRole);
  const ignoreVisualRoleButton = event.target.closest('[data-ignore-visual-role]');
  if (ignoreVisualRoleButton) ignoreVisualRole(ignoreVisualRoleButton.dataset.ignoreVisualRole);
  const roleButton = event.target.closest('[data-role]');
  if (roleButton) {
    const group = state.groups.find((item) => item.id === state.activeGroupId);
    const photo = group?.photos.find((item) => item.id === state.activePhotoId);
    const role = roleButton.dataset.role;
    if (photo) {
      const changed = assignPhotoRole(group, photo, role);
      if (changed && photo.visualSuggestion) {
        updateRoleSuggestionStatus(photo, photo.visualSuggestion.role === role ? 'accepted' : 'corrected');
      } else if (changed) {
        state.visualStats.manualRoleChanges += 1;
      }
      state.inspectorPreview = 'original';
      state.saveReview = false;
    }
    renderOrganizer();
    schedulePersistence();
    showToast(message("已指定为{0}", ROLE_LABELS[role]));
  }
  const previewMode = event.target.closest('[data-preview-mode]');
  if (previewMode) {
    state.inspectorPreview = previewMode.dataset.previewMode;
    renderInspector();
  }
  if (event.target.closest('#addLinkedWorkButton')) addLinkedWork();
  if (event.target.closest('#shareLabelButton')) openShareLabel();
  if (event.target.closest('#splitPhotoButton')) splitActivePhoto();
  if (event.target.closest('#adjustLabelRegion')) openLabelCorrection();
});
inspector.addEventListener('change', (event) => {
  if (event.target.dataset.tonalField) {
    const group = state.groups.find((item) => item.id === state.activeGroupId);
    if (group) {
      recordTonalHistory(group);
      updateTonalButtons(group);
      schedulePersistence();
    }
    return;
  }
  if (event.target.id === 'ocrLanguage') {
    state.ocrLanguage = event.target.value;
    return;
  }
  if (event.target.id !== 'containsLabel') return;
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  const photo = group?.photos.find((item) => item.id === state.activePhotoId);
  if (!photo) return;
  photo.hasLabel = event.target.checked;
  if (!photo.hasLabel && photo.role === 'label') photo.role = 'extra';
  state.saveReview = false;
  renderOrganizer();
  schedulePersistence();
});
inspector.addEventListener('input', (event) => {
  const tonalField = event.target.dataset.tonalField;
  if (tonalField) {
    const group = state.groups.find((item) => item.id === state.activeGroupId);
    if (!group) return;
    tonalDraftFor(group)[tonalField] = Number(event.target.value);
    state.tonalDirty = !sameTonal(state.tonalDraft, group.tonalAdjustments);
    const output = document.querySelector(`[data-tonal-value="${tonalField}"]`);
    if (output) output.textContent = tonalField === 'exposure' ? `${Number(event.target.value).toFixed(2)} EV` : `${event.target.value}%`;
    const preview = document.querySelector('.inspector-preview img');
    if (preview) {
      preview.src = state.tonalDirty ? group.tonalBaseSrc || group.correctedSrc : group.correctedSrc;
      preview.style.filter = state.tonalDirty ? tonalFilter(group) : 'none';
    }
    updateTonalButtons(group);
    return;
  }
  if (event.target.id === 'ocrRawText') {
    const group = state.groups.find((item) => item.id === state.activeGroupId);
    if (group) {
      group.labelText = event.target.value;
      group.ocrEdited = true;
      schedulePersistence();
    }
    return;
  }
  if (!event.target.dataset.ocrField) return;
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  if (group) {
    const field = event.target.dataset.ocrField;
    group.fieldSources = group.fieldSources || {};
    if (field === 'artistEn' && !knownAuthor(group.metadata.artist)) {
      const displayed = labelFieldValues(group.metadata, group.fieldSources).artist;
      if (displayed) group.metadata.artist = displayed;
    }
    applyManualLabelField(group, field, event.target.value);
    const values = labelFieldValues(group.metadata, group.fieldSources);
    for (const input of inspector.querySelectorAll('[data-ocr-field]')) {
      if (input !== event.target) {
        const value = values[input.dataset.ocrField] ?? '';
        if (input.value !== value) input.value = value;
      }
      if (group.fieldSources[input.dataset.ocrField] !== 'ocr') input.parentElement.querySelector('.field-source')?.remove();
    }
    schedulePersistence();
  }
});

detailDialog.addEventListener('close', unlockBackground);
evidenceDialog.addEventListener('close', unlockBackground);
shareLabelDialog.addEventListener('close', unlockBackground);
correctionDialog.addEventListener('close', () => {
  if (!correctionDialog.open) mainContent.inert = false;
  unlockBackground();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && correctionDialog.matches('[open]:not(:modal)')) correctionDialog.close();
});
backupDialog.addEventListener('close', unlockBackground);
correctionDialog.addEventListener('close', finishCornerDrag);
detailDialog.addEventListener('cancel', (event) => {
  if (!state.editingLabel) return;
  event.preventDefault();
  if (!savingDetailLabel) closeDetailLabelEditor();
});
detailDialog.addEventListener('submit', (event) => {
  if (event.target.id !== 'detailLabelForm') return;
  event.preventDefault();
  saveDetailLabel(event.target);
});
detailDialog.addEventListener('click', async (event) => {
  if (savingDetailLabel) return;
  if (event.target === detailDialog) {
    const rect = detailDialog.getBoundingClientRect();
    const outside = event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
    if (outside) {
      detailDialog.close();
      return;
    }
  }
  if (event.target.closest('[data-edit-label]')) {
    state.editingLabel = true;
    renderDetail();
    $('#detail-label-title').focus();
    return;
  }
  if (event.target.closest('[data-cancel-label]')) {
    closeDetailLabelEditor();
    return;
  }
  const evidenceButton = event.target.closest('[data-evidence-photo-id]');
  if (evidenceButton) openEvidence(evidenceButton.dataset.evidencePhotoId);
  if (event.target.closest('[data-reedit-work]')) {
    detailDialog.close();
    await startReedit(state.detailWorkId);
  }
  if (event.target.closest('[data-detail-close]')) detailDialog.close();
  const tab = event.target.closest('[data-detail-tab]');
  if (tab) {
    state.detailTab = tab.dataset.detailTab;
    renderDetail();
  }
  if (event.target.closest('[data-zen]')) {
    state.zen = !state.zen;
    renderDetail();
  }
});

evidenceDialog.addEventListener('click', async (event) => {
  if (event.target.closest('[data-evidence-close]')) evidenceDialog.close();
});
$('#evidenceZoomButton').addEventListener('click', () => {
  state.evidenceZoom = !state.evidenceZoom;
  renderEvidenceViewer();
});
$('#reeditEvidenceButton').addEventListener('click', async () => {
  const workId = state.detailWorkId;
  const photoId = state.detailEvidencePhotoId;
  evidenceDialog.close();
  detailDialog.close();
  await startReedit(workId, photoId);
});
$('#shareLabelTargetList').addEventListener('change', (event) => {
  const target = event.target.closest('[data-share-target]');
  if (!target) return;
  if (target.checked) state.shareLabelTargets.add(target.dataset.shareTarget);
  else state.shareLabelTargets.delete(target.dataset.shareTarget);
  renderShareLabelTargets();
});
$('#confirmShareLabel').addEventListener('click', shareLabelWithTargets);
$('#cancelShareLabel').addEventListener('click', () => shareLabelDialog.close());
$('#closeCorrection').addEventListener('click', () => correctionDialog.close());
$('#includeFrame').addEventListener('change', (event) => {
  if (!state.correction?.frames) return;
  const previousMode = state.correction.includeFrame ? 'frame' : 'art';
  state.correction.frames[previousMode] = clonePoints(state.correction.points);
  state.correction.includeFrame = event.target.checked;
  const nextMode = state.correction.includeFrame ? 'frame' : 'art';
  state.correction.points = clonePoints(state.correction.frames[nextMode]);
  setCorrectionOrderHint();
  updateCorrectionPoints();
});
$('#resetPoints').addEventListener('click', () => {
  if (!state.correction?.initialFrames) return;
  const mode = state.correction.includeFrame ? 'frame' : 'art';
  state.correction.points = clonePoints(state.correction.initialFrames[mode]);
  state.correction.frames[mode] = clonePoints(state.correction.points);
  if (state.correction.initialStatus) setCopy($('#detectionStatus'), state.correction.initialStatus);
  setCorrectionOrderHint();
  updateCorrectionPoints();
});
correctionHandles.forEach((handle) => handle.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || dragCorner !== null || $('#applyCorrection').disabled) return;
  dragCorner = Number(handle.dataset.corner);
  handle.setPointerCapture(event.pointerId);
  setCopy($('#correctionLoupeCaption'), message('3× · {0}', handle.dataset.copyAriaLabel));
  updateCorrectionLoupe(event.clientX, event.clientY);
  event.preventDefault();
}));
correctionStage.addEventListener('pointermove', (event) => {
  if (dragCorner === null || !state.correction || !correctionHandles[dragCorner].hasPointerCapture(event.pointerId)) return;
  const rect = correctionStage.getBoundingClientRect();
  const points = state.correction.points.slice();
  points[dragCorner] = {
    x: Math.max(0, Math.min(100, (event.clientX - rect.left) / rect.width * 100)),
    y: Math.max(0, Math.min(100, (event.clientY - rect.top) / rect.height * 100)),
  };
  const valid = hasValidCorrectionOrder(points, state.correction.sourceImage);
  setCorrectionOrderHint(valid ? null : correctionHandles[dragCorner]);
  if (!valid) return;
  state.correction.points = points;
  updateCorrectionPoints();
  updateCorrectionLoupe(event.clientX, event.clientY);
});
correctionStage.addEventListener('lostpointercapture', finishCornerDrag);
$('#applyCorrection').addEventListener('click', applyCorrection);
window.addEventListener('resize', fitCorrectionStage);
window.addEventListener('resize', queueMasonryLayout);
document.addEventListener('languagechange', () => {
  queueMasonryLayout();
  requestAnimationFrame(fitCorrectionStage);
  if (document.fonts) requestAnimationFrame(() => document.fonts.ready.then(queueMasonryLayout));
});

renderLibrary();
restoration = restorePersistentState();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPersistence();
});
window.addEventListener('pagehide', flushPersistence);

export { state, renderLibrary };
