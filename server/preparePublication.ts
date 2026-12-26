import {posix} from 'node:path';
import {parse, type DefaultTreeAdapterMap} from 'parse5';
import {ArchiveError,collectPublicationInput} from './publicationArchive.ts';
import {createClamdScanner} from './clamdScanner.ts';
import {planPublication} from './publicationAi.ts';

type Options = {entry?: string; repair?:boolean; ai?:boolean};
const html = /\.html?$/i;
const index = /(^|\/)index\.html?$/i;
const build = /(^|\/)(dist|build|out|public)\/index\.html?$/i;
const fail = (reason:string):never => {throw new ArchiveError(reason)};

export function decodeArchive(raw:unknown, max:number) {
  if (typeof raw!=='string' || !raw.length || raw.length>Math.ceil(max/3)*4 || raw.length%4 || /[^A-Za-z0-9+/=]/.test(raw)) return fail('Выберите ZIP до 2 МБ.');
  const data=Buffer.from(raw,'base64');
  if (data.length>max || data.toString('base64')!==raw) return fail('Некорректный ZIP.');
  return data;
}

export async function preparePublication(archive:Buffer, options:Options={}, choose=planPublication) {
  const host=process.env.FRACS_CLAMD_HOST;
  if (!host && process.env.FRACS_CLAMD_REQUIRED==='true') return fail('Антивирусная проверка недоступна.');
  const scanner=host?createClamdScanner({host,serverName:host,port:Number(process.env.FRACS_CLAMD_PORT||3310)}):undefined;
  const {files}=await collectPublicationInput(archive,scanner);
  const pages=files.map(f=>f.path).filter(p=>html.test(p));
  if(!pages.length) return fail('Нет HTML-страниц. Для React или Vue загрузите готовую статическую сборку.');
  const ai=options.ai===true;
  const plan=ai?await choose(pages,files.map(f=>f.path).filter(p=>!html.test(p))):undefined;
  const preferred=pages.filter(p=>build.test(p));
  const defaults=pages.filter(p=>index.test(p)).sort((a,b)=>a.split('/').length-b.split('/').length);
  const entry=plan?pages[plan.entry]:options.entry || (preferred.length===1?preferred[0]:defaults[0]||pages[0]);
  if(!pages.includes(entry)) return fail('Главная страница отсутствует в архиве.');
  const repair=plan?.repair ?? (options.repair!==false);
  let root=entry.slice(0,entry.lastIndexOf('/')+1);
  // For a non-index page, retain shared assets above its directory.
  if (!index.test(entry)) while(root && files.some(f=>!f.path.startsWith(root))) root=root.slice(0,root.lastIndexOf('/',root.length-2)+1);
  const selected=files.filter(f=>f.path.startsWith(root)).map(f=>({...f,path:f.path.slice(root.length)}));
  if(selected.some(f=>/^(?:api|server|node_modules)\/|^(?:server|dev-server)\.[cm]?js$/i.test(f.path))) {
    return fail('В папке публикации есть серверные файлы. Загрузите отдельно готовую статическую сборку.');
  }
  const main=selected.find(f=>f.path===entry.slice(root.length))!;
  const otherIndex=selected.find(f=>f!==main && /^index\.html?$/i.test(f.path));
  if(otherIndex && index.test(main.path)) return fail('Оставьте один index.html или index.htm в папке публикации.');
  if(otherIndex) selected.splice(selected.indexOf(otherIndex),1);
  if (main.path.toLowerCase()!=='index.html') {
    if(!/^index\.htm$/i.test(main.path)) selected.push({...main});
  }
  const original=main.path;
  main.path='index.html';
  const byName=new Map(selected.map(f=>[f.path.toLowerCase(),f.path]));
  if(byName.size!==selected.length || selected.length>200) return fail('Дублирующиеся имена или больше 200 файлов.');
  let fixes=0;
  for(const file of selected) {
    if(!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,239}$/.test(file.path)||file.path.includes('..')) return fail('Переименуйте файл для хостинга: '+file.path);
    if(!file.content.length) return fail('Пустой файл: '+file.path);
    if(!html.test(file.path)) continue;
    const source=file.content.toString('utf8');
    if(source.includes('\u0000') || !Buffer.from(source).equals(file.content)) return fail('Сохраните HTML в UTF-8.');
    if(file===main && !/<(?:html|body|main|head|div|section|h1)[\s>]/i.test(source)) return fail('Главная страница не содержит HTML-разметки.');
    const doc=parse(source,{sourceCodeLocationInfo:true});
    const pending:DefaultTreeAdapterMap['node'][]=[doc];
    const edits:{start:number;end:number;value:string}[]=[];
    while(pending.length) {
      const node=pending.pop()!;
      if('childNodes' in node) for(const child of node.childNodes) pending.push(child);
      if(!('attrs' in node)) continue;
      for(const attr of node.attrs) {
        if(!['src','href','poster'].includes(attr.name)||attr.prefix) continue;
        const loc=node.sourceCodeLocation?.attrs?.[attr.name];
        const raw=attr.value.trim();
        if(!loc||!raw||/^(?:[a-z][\w+.-]*:|\/\/|#|\?)/i.test(raw)) continue;
        const [name]=raw.split(/[?#]/);
        if(node.tagName==='script' && /\.(?:tsx?|jsx|vue)$/i.test(name)) return fail('Загрузите собранный сайт из dist или build.');

        const base=posix.dirname(file===main?original:file.path);
        const local=posix.resolve('/',base,name).slice(1);
        const candidates=[local];

        const folder=local.match(/(?:^|\/)((?:assets|static|images|css|js)\/.+)$/i);
        if(folder) candidates.push(folder[1]);
        for(const prefix of [root,root.split('/').at(-2)+'/']) if(prefix && local.startsWith(prefix)) candidates.push(local.slice(prefix.length));
        const match=repair?candidates.map(n=>byName.get(n.toLowerCase())).find(Boolean):selected.find(f=>f.path===local)?.path;
        if (!match && (node.tagName==='script' || (node.tagName==='link' && node.attrs.some(a=>a.name==='rel'&&a.value==='stylesheet')))) return fail('Не найден ресурс страницы: '+name.slice(0,120));
        if(!match || (match===local && !(file===main && base!=='.'))) continue;
        const value=('/'+match+raw.slice(name.length)).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
        edits.push({start:loc.startOffset,end:loc.endOffset,value:attr.name+'="'+value+'"'});
      }
    }
    if(edits.length){
      let out='',start=0;
      for(const edit of edits.sort((a,b)=>a.start-b.start)){out+=source.slice(start,edit.start)+edit.value;start=edit.end}
      file.content=Buffer.from(out+source.slice(start));fixes+=edits.length;
    }
    if(file===main && !/<(?:html|body|main)[\s>]/i.test(source)){
      file.content=Buffer.from('<!doctype html><html><head><meta charset="utf-8"></head><body>'+file.content.toString('utf8')+'</body></html>');
    }
    if(file.content.toString('utf8')!==source){
      if(file.content.length>2097152) return fail('Размер HTML после подготовки превышает 2 МБ.');
      if(scanner) {
        try { await scanner.scan(file.path,file.content,AbortSignal.timeout(15000)); }
        catch { return fail('Подготовленный файл не прошёл антивирусную проверку.'); }
      }
    }
  }
  const expandedBytes=selected.reduce((n,f)=>n+f.content.length,0);
  if(expandedBytes>8500000) return fail('После подготовки сайт превышает лимит хостинга 8,5 МБ.');
  return {files:selected,report:{files:selected.length,expandedBytes,entry,pages,repair,fixes,ai,scanned:!!scanner,excluded:Number(!!otherIndex)+files.length-files.filter(f=>f.path.startsWith(root)).length}};
}
