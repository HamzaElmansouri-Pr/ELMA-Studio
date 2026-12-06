import {textFonts} from '../shared/text.ts';
import {mkdtemp,writeFile,rm,access} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import { runMediaProcess } from './media-process.ts';
import { ProjectError } from '../shared/project.ts';
// Stream peak/progress records instead of accumulating per-audio-frame metadata.
// Bound glibc allocator arenas for many decoder threads; otherwise reserved
// address space alone can exhaust the cap before resident memory grows.
// Linux util-linux prlimit caps each render worker's virtual address space at 4 GiB.
export async function renderTimeline(args: string[], file: string, signal: AbortSignal, timeout: number, onProgress?: (microseconds: number) => void,textResources:{token:string;text:string}[]=[])  {
  if(textResources.length>512||textResources.reduce((n,r)=>n+Buffer.byteLength(r.text),0)>1048576||textResources.some(r=>!/^ELMA_TEXT_[a-f0-9]{32}$/.test(r.token)))throw new ProjectError('RENDER_LIMIT','Invalid or oversized text resources.');
  let directory:string|undefined;
  try{
  if(textResources.length){for(const font of Object.values(textFonts))if(args.some(a=>a.includes(`fontfile=${font}:`)))await access(font).catch(()=>{throw new ProjectError('FONT_UNAVAILABLE','Install fonts-dejavu-core to render the selected title font.');});directory=await mkdtemp(join(tmpdir(),'elma-text-'));for(const [i,r]of textResources.entries()){const path=join(directory,String(i));await writeFile(path,r.text,{mode:0o600,flag:'wx'});args=args.map(a=>a.replaceAll(r.token,path));}}
  let buffer = '', peak = -Infinity, sawPeak = false;
  const consume = (line: string) => {
    const measured = /^lavfi\.astats\.Overall\.Peak_level=(.+)$/.exec(line);
    if (measured) { const value = /^-inf(?:inity)?$/i.test(measured[1]) ? -Infinity : Number(measured[1]); if (Number.isNaN(value)) throw new Error('Invalid audio peak measurement.'); sawPeak = true; peak = Math.max(peak, value); if (peak > -1) throw new ProjectError('AUDIO_HEADROOM', `Audio mix peaks at ${peak.toFixed(2)} dBFS, above the -1 dBFS ceiling. Lower clip gain and retry; no normalization was applied.`); }
    const progress = /^out_time_us=(\d+)$/.exec(line); if (progress) onProgress?.(Number(progress[1]));
  };
  await runMediaProcess('env', ['MALLOC_ARENA_MAX=2', 'prlimit', '--as=4294967296', '--', 'ffmpeg', ...args, '-progress', 'pipe:1', '-nostats', file], signal, timeout, chunk => {
    buffer += chunk; const lines = buffer.split('\n'); buffer = lines.pop()!;
    if (buffer.length > 65536) throw new ProjectError('RENDER_LIMIT', 'FFmpeg output record exceeded its 64 kB limit.');
    for (const line of lines) consume(line);
  });
  if (buffer) consume(buffer);
  if (args.includes('[a]') && !sawPeak) throw new ProjectError('AUDIO_VALIDATION', 'FFmpeg did not report pre-encoder audio peak levels.');
  if (peak > -1) throw new ProjectError('AUDIO_HEADROOM', `Audio mix peaks at ${peak.toFixed(2)} dBFS, above the -1 dBFS ceiling. Lower clip gain and retry; no normalization was applied.`);
  return { peakDbfs: peak };
  }finally{if(directory)await rm(directory,{recursive:true,force:true});}
}
