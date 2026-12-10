import {readdir,writeFile} from 'node:fs/promises';

const directory=new URL('../public/bubble-logos/',import.meta.url);
const files=(await readdir(directory,{withFileTypes:true}))
  .filter(entry=>entry.isFile()&&/\.(webp|png|jpe?g|avif|svg)$/i.test(entry.name))
  .map(entry=>'bubble-logos/'+encodeURIComponent(entry.name))
  .sort();
await writeFile(new URL('../public/streaming-logos.js',import.meta.url),
  'export default '+JSON.stringify(files,null,2)+';\n');
