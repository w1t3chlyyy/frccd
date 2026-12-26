import {build} from 'esbuild';

const targets = {api:['server/vercel.ts','api/index.js'],node:['dev-server.ts','server.js']};
for (const name of process.argv.slice(2)) {
  const [entry,outfile] = targets[name];
  await build({
    entryPoints:[entry],outfile,bundle:true,platform:'node',format:'esm',target:'node20',packages:'external',
    banner:{js:'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);'},
  });
}
