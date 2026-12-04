import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

function jpegWithExif(source, dateTime, orientation) {
  const tiff = Buffer.alloc(76);
  tiff.write('II', 0);
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  tiff.writeUInt16LE(0x8769, 22);
  tiff.writeUInt16LE(4, 24);
  tiff.writeUInt32LE(1, 26);
  tiff.writeUInt32LE(38, 30);
  tiff.writeUInt32LE(0, 34);
  tiff.writeUInt16LE(1, 38);
  tiff.writeUInt16LE(0x9003, 40);
  tiff.writeUInt16LE(2, 42);
  tiff.writeUInt32LE(20, 44);
  tiff.writeUInt32LE(56, 48);
  tiff.writeUInt32LE(0, 52);
  tiff.write(`${dateTime}\0`, 56, 'ascii');
  const payload = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  const header = Buffer.alloc(4);
  header.writeUInt16BE(0xffe1, 0);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([source.subarray(0, 2), header, payload, source.subarray(2)]);
}

export function makeImportFixtures(shotsDirectory) {
  mkdirSync(shotsDirectory, { recursive: true });
  const sourcePath = fileURLToPath(new URL('../assets/the-bedroom.jpg', import.meta.url));
  const source = readFileSync(sourcePath);
  const dates = ['2026:11:18 14:32:08', '2026:11:18 14:33:16', '2026:11:18 14:50:00'];
  const exif = dates.map((date, index) => {
    const path = join(shotsDirectory, `exif-${index + 1}.jpg`);
    writeFileSync(path, jpegWithExif(source, date, index === 0 ? 6 : 1));
    return path;
  });
  const corrupt = join(shotsDirectory, 'corrupt-image.jpg');
  writeFileSync(corrupt, 'not a valid jpeg');
  const heic = join(shotsDirectory, 'iphone-sample.heic');
  execFileSync('sips', ['-s', 'format', 'heic', sourcePath, '--out', heic], { stdio: 'ignore' });
  const blank = join(shotsDirectory, 'blank-label.png');
  writeFileSync(blank, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=', 'base64'));
  return { exif, corrupt, heic, blank };
}

export async function attachBackupFixture(page, path) {
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.id = 'probeBackupFixture';
    input.hidden = true;
    document.body.append(input);
  });
  await page.locator('#probeBackupFixture').setInputFiles(path);
}
