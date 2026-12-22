import tls from 'node:tls';
import type { ArchiveScanner } from './publicationArchive.ts';

/** A ClamAV INSTREAM service behind a TLS proxy with a trusted certificate.
 * This is not configured or used until a scanner service is actually provisioned.
 * An OK result is not a guarantee that a file is harmless.
 */
export function createClamdScanner(options:{host:string;port:number;serverName:string;ca?:string}):ArchiveScanner {
  const {host,port,serverName,ca}=options;
  if(!host || !serverName || !Number.isInteger(port) || port<1 || port>65535) throw new Error('invalid scanner configuration');
  return {
    scan: async (_name,content,signal) => {
      if(signal.aborted || content.length>2*1024*1024) throw new Error('scanner unavailable');
      await new Promise<void>((resolve,reject)=>{
        let done=false, response=Buffer.alloc(0);
        const socket=tls.connect({host,port,servername:serverName,ca, rejectUnauthorized:true});
        const abort=()=>finish(new Error('scanner timeout'));
        function finish(error?:Error){
          if(done)return;done=true;signal.removeEventListener('abort',abort);socket.destroy();
          if(error)reject(error);else resolve();
        }
        signal.addEventListener('abort',abort,{once:true});
        socket.setTimeout(12_000,abort);
        socket.once('secureConnect',()=>{
          if(signal.aborted)return abort();
          const size=Buffer.alloc(4),end=Buffer.alloc(4);size.writeUInt32BE(content.length);
          socket.write(Buffer.concat([Buffer.from('zINSTREAM\0'),size,content,end]));
        });
        socket.on('data',(chunk:Buffer)=>{
          response=Buffer.concat([response,chunk]);
          if(response.length>4096)return finish(new Error('invalid scanner response'));
          const end=response.indexOf(0);if(end<0)return;
          const result=response.subarray(0,end).toString('utf8');
          if(result==='stream: OK')finish();else finish(new Error('file rejected or scanner unavailable'));
        });
        socket.once('error',()=>finish(new Error('scanner unavailable')));
        socket.once('close',()=>{if(!done)finish(new Error('scanner closed'))});
        if(signal.aborted)abort();
      });
    },
  };
}
