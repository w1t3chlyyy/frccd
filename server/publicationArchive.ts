import type { Readable } from 'node:stream';
import * as yauzl from './vendor/yauzl/index.js';

// A preflight only: never executes, stores, publishes or claims to scan for malware.
export const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 10 * 1024 * 1024;
const MAX_ENTRIES = 200;
const ALLOWED_EXTENSIONS = new Set(['html','htm','css','js','mjs','json','txt','png','jpg','jpeg','gif','webp','ico','svg','woff','woff2','ttf','otf','webmanifest','map']);

export class ArchiveError extends Error {}
const invalid = (message: string) => new ArchiveError(message);
export type ArchiveReport = { files: number; expandedBytes: number };

/** Inspect a small static-site archive in memory. Success is NOT an antivirus verdict. */
export async function inspectStaticArchive(input: Buffer): Promise<ArchiveReport> {
  if (!Buffer.isBuffer(input) || input.length < 22 || input.length > MAX_ARCHIVE_BYTES) throw invalid('Нужен ZIP размером до 2 МБ.');
  const zip = await new Promise<any>((resolve, reject) => {
    yauzl.fromBuffer(input, {lazyEntries:true, autoClose:true, strictFileNames:true, validateEntrySizes:true}, (err: Error | null, file: any) => {
      if (err || !file) reject(invalid('Не удалось прочитать ZIP-архив.')); else resolve(file);
    });
  });
  return await new Promise<ArchiveReport>((resolve, reject) => {
    let settled = false, entries = 0, files = 0, total = 0, hasIndex = false;
    const seen = new Set<string>();
    const fail = (message: string) => { if (settled) return; settled = true; zip.close(); reject(invalid(message)); };
    zip.on('error', () => fail('Архив повреждён или содержит недопустимые пути.'));
    zip.on('end', () => {
      if (settled) return;
      if (!hasIndex) return fail('В корне архива нужен непустой index.html с HTML-разметкой.');
      settled = true; resolve({files, expandedBytes:total});
    });
    zip.on('entry', (entry: any) => {
      if (++entries > MAX_ENTRIES) return fail('В архиве не должно быть больше 200 элементов.');
      const name: string = entry.fileName; const isDirectory = name.endsWith('/');
      const parts = name.replace(/\/$/, '').split('/');
      if (name.length > 240 || parts.some(p => !p || p === '.' || p === '..' || p.startsWith('.') || /[\x00-\x1f\x7f\\:*?"<>|]/.test(p)) || name.startsWith('/')) return fail('В архиве есть недопустимый путь или скрытый файл.');
      const canonical = parts.join('/').normalize('NFC').toLowerCase();
      if (seen.has(canonical)) return fail('В архиве есть повторяющиеся пути.');
      seen.add(canonical);
      // Unix symlinks and special files are not regular static assets.
      const unixMode = (entry.externalFileAttributes >>> 16) & 0xffff;
      const fileType = unixMode & 0xf000;
      if (fileType && fileType !== 0x8000 && fileType !== 0x4000) return fail('Ссылки и специальные файлы запрещены.');
      if ((entry.generalPurposeBitFlag & 1) || ![0,8].includes(entry.compressionMethod)) return fail('Зашифрованные и неподдерживаемые архивы не принимаются.');
      if (isDirectory) { zip.readEntry(); return; }
      const ext = parts.at(-1)?.split('.').pop()?.toLowerCase() || '';
      if (!parts.at(-1)?.includes('.') || !ALLOWED_EXTENSIONS.has(ext)) return fail('Архив должен содержать только файлы статического сайта. Серверный код пока не поддерживается.');
      if (entry.uncompressedSize > MAX_FILE_BYTES || (entry.uncompressedSize > 100_000 && entry.uncompressedSize > Math.max(entry.compressedSize, 1) * 100)) return fail('Файл слишком большой или слишком сильно сжат.');
      total += entry.uncompressedSize;
      if (total > MAX_EXPANDED_BYTES) return fail('Размер распакованного сайта превышает 10 МБ.');
      files++;
      zip.openReadStream(entry, (err: Error | null, stream: Readable | null) => {
        if (err || !stream) return fail('Не удалось прочитать файл внутри архива.');
        let actual = 0; const htmlChunks: Buffer[] = [];
        stream.on('data', (chunk: Buffer) => {
          actual += chunk.length;
          if (actual > entry.uncompressedSize || actual > MAX_FILE_BYTES) { stream.destroy(); fail('Размер файла в архиве некорректен.'); return; }
          if (canonical === 'index.html') htmlChunks.push(chunk);
        });
        stream.on('error', () => fail('Архив повреждён.'));
        stream.on('end', () => {
          if (settled) return;
          if (actual !== entry.uncompressedSize) return fail('Размер файла в архиве некорректен.');
          if (canonical === 'index.html') {
            const html = Buffer.concat(htmlChunks).toString('utf8');
            if (actual < 30 || !/<(?:html|body|main)[\s>]/i.test(html)) return fail('В корне архива нужен непустой index.html с HTML-разметкой.');
            hasIndex = true;
          }
          zip.readEntry();
        });
      });
    });
    zip.readEntry();
  });
}
