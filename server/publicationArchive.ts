import { crc32 } from 'node:zlib';
import type { Readable } from 'node:stream';
import * as yauzl from './vendor/yauzl/index.js';

// A preflight only: never executes, stores, publishes or claims to scan for malware.
export const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 10 * 1024 * 1024;
const MAX_ENTRIES = 200;
const ALLOWED_EXTENSIONS = new Set(['html','htm','css','js','mjs','json','txt','png','jpg','jpeg','gif','webp','ico','svg','woff','woff2','ttf','otf','webmanifest','map','md','avif','webm','mp4','mp3','wav','xml','wasm']);

export class ArchiveError extends Error {}
const invalid = (message: string) => new ArchiveError(message);
export type ArchiveReport = { files: number; expandedBytes: number };
export type ScannedFile = { path: string; content: Buffer };
type ArchiveResult = { report: ArchiveReport; files: ScannedFile[] };
/** Implementations must throw for malware, errors and indeterminate results. */
export type ArchiveScanner = { scan: (name:string, content:Buffer, signal:AbortSignal) => Promise<void> };

/** Mandatory scan gate for a future publishing flow. No scanner means no publication. */
export async function inspectScannedArchive(input:Buffer, scanner:ArchiveScanner):Promise<ArchiveReport> {
  if (!scanner || typeof scanner.scan !== 'function') throw invalid('Антивирусная проверка недоступна.');
  return (await inspectArchive(input, scanner, false)).report;
}

/** Return files only after every entry passes validation and the supplied scanner. */
export async function collectScannedArchive(input:Buffer, scanner:ArchiveScanner):Promise<ArchiveResult> {
  if (!scanner || typeof scanner.scan !== 'function') throw invalid('Антивирусная проверка недоступна.');
  return inspectArchive(input, scanner, true);
}

/** Inspect a small static-site archive in memory. Success is NOT an antivirus verdict. */
export async function inspectStaticArchive(input: Buffer): Promise<ArchiveReport> {
  return (await inspectArchive(input, undefined, false)).report;
}

/** Collect a structurally valid static site for publication. This is not a malware verdict. */
export async function collectStaticArchive(input: Buffer): Promise<ArchiveResult> {
  return inspectArchive(input, undefined, true);
}
// Keep every path intact until the entry document and deployment root are known.
export function collectPublicationInput(input: Buffer, scanner?: ArchiveScanner) {
  return inspectArchive(input, scanner, true, true);
}

async function inspectArchive(input: Buffer, scanner:ArchiveScanner|undefined, collect:boolean, adapt=false): Promise<ArchiveResult> {
  if (!Buffer.isBuffer(input) || input.length < 22 || input.length > MAX_ARCHIVE_BYTES) throw invalid('Нужен ZIP размером до 2 МБ.');
  const zip = await new Promise<any>((resolve, reject) => {
    yauzl.fromBuffer(input, {lazyEntries:true, autoClose:true, strictFileNames:true, validateEntrySizes:true}, (err: Error | null, file: any) => {
      if (err || !file) reject(invalid('Не удалось прочитать ZIP-архив.')); else resolve(file);
    });
  });
  return await new Promise<ArchiveResult>((resolve, reject) => {
    let settled = false, entries = 0, files = 0, total = 0, hasIndex = false;
    let wrapperRoot: string|null = null;
    let scanAbort:AbortController|null=null; let totalTimer:ReturnType<typeof setTimeout>|undefined;
    const seen = new Set<string>();
    const scannedFiles:ScannedFile[] = [];
    const fail = (message: string) => { if (settled) return; settled = true; clearTimeout(totalTimer); scanAbort?.abort(); zip.close(); reject(invalid(message)); };
    if (scanner) totalTimer=setTimeout(()=>fail('Антивирусная проверка недоступна.'),45_000);
    zip.on('error', () => fail('Архив повреждён или содержит недопустимые пути.'));
    zip.on('end', () => {
      if (settled) return;
      if (!adapt && !hasIndex) return fail('В корне архива нужен непустой index.html с HTML-разметкой.');
      settled = true; clearTimeout(totalTimer); resolve({report:{files, expandedBytes:total},files:scannedFiles});
    });
    zip.on('entry', (entry: any) => {
      if (++entries > MAX_ENTRIES) return fail('В архиве не должно быть больше 200 элементов.');
      const name: string = entry.fileName; const isDirectory = name.endsWith('/');
      const rawParts = name.replace(/\/$/, '').split('/');
      if (!adapt && entries === 1 && isDirectory && rawParts.length === 1 && !rawParts[0].startsWith(".")) wrapperRoot = rawParts[0];
      if (wrapperRoot && name !== `${wrapperRoot}/` && !name.startsWith(`${wrapperRoot}/`)) return fail('Все файлы архива должны находиться внутри одной папки или в его корне.');
      // The wrapper directory itself is a normal ZIP directory entry, not a file path.
      if (wrapperRoot && name === `${wrapperRoot}/`) { zip.readEntry(); return; }
      const logicalName = wrapperRoot && name.startsWith(`${wrapperRoot}/`) ? name.slice(wrapperRoot.length + 1) : name;
      const parts = logicalName.replace(/\/$/, '').split('/');
      if (adapt && (parts.includes('__MACOSX') || parts.at(-1)==='.DS_Store')) { zip.readEntry(); return; }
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
      if (adapt && (/^(?:package(?:-lock)?|tsconfig|composer|vercel|firebase|credentials|secrets)\.json$/i.test(parts.at(-1)!) || /\.(?:map|tsx?|jsx|vue|svelte|scss|sass|less)$/i.test(name) || /^(?:vite|tailwind|postcss|next)\.config\./i.test(parts.at(-1)!))) { zip.readEntry(); return; }
      if (!parts.at(-1)?.includes('.') || !ALLOWED_EXTENSIONS.has(ext)) return fail('Архив должен содержать только файлы статического сайта. Серверный код пока не поддерживается.');
      if (entry.uncompressedSize > MAX_FILE_BYTES || (entry.uncompressedSize > 100_000 && entry.uncompressedSize > Math.max(entry.compressedSize, 1) * 100)) return fail('Файл слишком большой или слишком сильно сжат.');
      total += entry.uncompressedSize;
      if (total > MAX_EXPANDED_BYTES) return fail('Размер распакованного сайта превышает 10 МБ.');
      files++;
      zip.openReadStream(entry, (err: Error | null, stream: Readable | null) => {
        if (err || !stream) return fail('Не удалось прочитать файл внутри архива.');
        let actual = 0; const chunks: Buffer[] = [];
        stream.on('data', (chunk: Buffer) => {
          actual += chunk.length;
          if (actual > entry.uncompressedSize || actual > MAX_FILE_BYTES) { stream.destroy(); fail('Размер файла в архиве некорректен.'); return; }
          if (collect || scanner || canonical === 'index.html' || canonical === 'index.htm') chunks.push(chunk);
        });
        stream.on('error', () => fail('Архив повреждён.'));
        stream.on('end', () => {
          if (settled) return;
          if (actual !== entry.uncompressedSize) return fail('Размер файла в архиве некорректен.');
          const content = chunks.length ? Buffer.concat(chunks) : Buffer.alloc(0);
          if (adapt && crc32(content)!==(entry.crc32>>>0)) return fail('Повреждены данные файла в ZIP.');
          if (!adapt && (canonical === 'index.html' || canonical === 'index.htm')) {
            const html = content.toString('utf8');
            if (actual < 30 || !/<(?:html|body|main)[\s>]/i.test(html)) return fail('В корне архива нужен непустой index.html с HTML-разметкой.');
            hasIndex = true;
          }
          if (!scanner) { if (collect) scannedFiles.push({path:!adapt && canonical === 'index.htm' ? 'index.html' : logicalName,content}); zip.readEntry(); return; }
          // Each bounded decompressed file is scanned before reading the next one.
          const abort=new AbortController(); scanAbort=abort;
          const timer=setTimeout(()=>{abort.abort();fail('Антивирусная проверка недоступна.');}, 15_000);
          Promise.resolve().then(()=>scanner.scan(name,content,abort.signal)).then(()=>{
            clearTimeout(timer);scanAbort=null;if(!settled) { if (collect) scannedFiles.push({path:!adapt && canonical === 'index.htm' ? 'index.html' : logicalName,content}); zip.readEntry(); }
          },()=>{clearTimeout(timer);scanAbort=null;fail('Архив отклонён: файл не прошёл антивирусную проверку.');});
        });
      });
    });
    zip.readEntry();
  });
}
