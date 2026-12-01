import exifr from '../node_modules/exifr/dist/full.esm.mjs';
import { heicTo, isHeic } from '../node_modules/heic-to/dist/heic-to.js';
import { generateThumbnail } from './image-pipeline.js';

function parseExifDate(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

export function isImageCandidate(file) {
  return file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.name);
}

export async function preparePhoto(file) {
  const metadata = await exifr.parse(file, {
    pick: ['DateTimeOriginal', 'CreateDate', 'ModifyDate', 'Orientation'],
    translateValues: false,
    reviveValues: false,
  }).catch(() => null);
  const captureTimeRaw = metadata?.DateTimeOriginal || metadata?.CreateDate || metadata?.ModifyDate || null;
  const exifTime = parseExifDate(captureTimeRaw);
  const capturedAt = exifTime || file.lastModified;
  const heic = /\.(heic|heif)$/i.test(file.name) || file.type === 'image/heic' || file.type === 'image/heif' || await isHeic(file);
  const displayBlob = heic ? await heicTo({ blob: file, type: 'image/jpeg', quality: .92 }) : file;
  const thumbnailResult = await generateThumbnail(displayBlob);
  const originalSrc = URL.createObjectURL(file);
  return {
    role: 'unassigned',
    hasLabel: false,
    originalSrc,
    src: heic ? URL.createObjectURL(displayBlob) : originalSrc,
    thumbnailSrc: URL.createObjectURL(thumbnailResult.thumbnail),
    points: null,
    capturedAt,
    captureTimeRaw,
    captureTimeSource: exifTime ? 'exif' : 'file-modified',
    timeZoneSource: exifTime ? 'device-local' : 'file-system',
    orientation: Number(metadata?.Orientation) || 1,
    time: new Date(capturedAt).toLocaleTimeString('zh-CN', { hour12: false }),
    fileName: file.name,
    originalMimeType: file.type || (heic ? 'image/heic' : 'application/octet-stream'),
    displayMimeType: displayBlob.type || 'image/jpeg',
    sourceBytes: file.size,
    thumbnailBytes: thumbnailResult.thumbnail.size,
    width: thumbnailResult.width,
    height: thumbnailResult.height,
    thumbnailSource: thumbnailResult.source,
    formatConverted: heic,
  };
}
