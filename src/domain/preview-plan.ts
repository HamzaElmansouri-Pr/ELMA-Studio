import {textFonts} from '../shared/text.ts';
import {curveExpression} from '../shared/animation.ts';
import { renderUnsupportedReason } from './render-support.ts';
import { parseProject, ProjectError } from '../shared/project.ts';
import type { Project } from '../shared/project.ts';
import type { Clip } from '../shared/timeline.ts';
import type { Time } from '../shared/time.ts';
import { add, subtract, compare, frameTime, framesFloor, seconds, zero } from '../shared/time.ts';
import { timelineFrames } from '../shared/preview.ts';
export const previewPlanVersion = 'elma-render-7';
export const decimal = (t: Time) => seconds(t).toFixed(12);
const BufferByteLength = (value: string) => new TextEncoder().encode(value).byteLength;
const expression = (t: Time) => `(${t.numerator}/${t.denominator})`;
const sample = (t: Time) => { const value = Number((BigInt(t.numerator) * 48000n * 2n + BigInt(t.denominator)) / (2n * BigInt(t.denominator))); if (!Number.isSafeInteger(value)) throw new ProjectError('INVALID_RANGE', 'Preview sample position exceeds exact integer limits.'); return value; };
export function compilePreview(input: Project, kind: 'still' | 'segment', frame: number) {
  return compileTimeline(input, kind, frame);
}
export type ExportQuality = 'draft' | 'balanced' | 'high';
export function compileExport(input: Project, quality: ExportQuality = 'balanced') {
  return compileTimeline(input, 'export', 0, quality);
}
// Bounded-range export: identical graph semantics to a full export, restricted to
// [startFrame, startFrame + frameCount). Clips outside the range are excluded by the
// existing intersection filter, so unrelated material never blocks a Short.
export function compileRange(input: Project, startFrame: number, frameCount: number, quality: ExportQuality = 'balanced') {
  return compileTimeline(input, 'range', startFrame, quality, frameCount);
}
function compileTimeline(input: Project, kind: 'still' | 'segment' | 'export' | 'range', frame: number, quality: ExportQuality = 'balanced', rangeCount = 0) {
  const project = parseProject(input);
  const fps = project.settings.fps, totalFrames = timelineFrames(project);
  if (!Number.isSafeInteger(frame) || frame < 0 || frame > totalFrames) throw new ProjectError('INVALID_RANGE', 'Preview frame is outside the timeline.');
  if (kind === 'range' && (!Number.isSafeInteger(rangeCount) || rangeCount <= 0 || frame + rangeCount > totalFrames))
    throw new ProjectError('INVALID_RANGE', 'Requested range is outside the timeline.');
  const count = kind === 'export' ? totalFrames : kind === 'range' ? rangeCount : kind === 'still' ? 1 : Math.min(Math.max(1, Math.round(5 * fps.numerator / fps.denominator)), totalFrames - frame);
  if (count <= 0) throw new ProjectError('END_OF_TIMELINE', kind === 'export' ? 'Add enabled clips before exporting an empty timeline.' : 'Move the playhead before the end to play.');
  const start = frameTime(frame, fps), end = frameTime(frame + count, fps), duration = subtract(end, start);
  const unsupported = renderUnsupportedReason(project, kind === 'export' ? undefined : { start, end, still: kind === 'still' });
  if (unsupported) throw new ProjectError('UNSUPPORTED_RENDER', unsupported);
  if (kind !== 'still' && kind !== 'segment' && (project.settings.width % 2 || project.settings.height % 2)) throw new ProjectError('UNSUPPORTED_DIMENSIONS', 'H.264 4:2:0 export requires even project dimensions.');
  const factor = kind === 'export' || kind === 'range' ? 1 : Math.min(1280 / project.settings.width, 720 / project.settings.height);
  const width = Math.max(2, Math.round(project.settings.width * factor / 2) * 2), height = Math.max(2, Math.round(project.settings.height * factor / 2) * 2);
  const rate = `${fps.numerator}/${fps.denominator}`, timeline = project.timelines[project.activeTimelineId];
  const clips = Object.values(timeline.clips).filter(c => c.enabled && timeline.tracks[c.trackId].enabled && compare(c.start, end) < 0 && compare(add(c.start, c.duration), start) > 0)
    .sort((a, b) => timeline.trackIds.indexOf(a.trackId) - timeline.trackIds.indexOf(b.trackId) || compare(a.start, b.start) || a.id.localeCompare(b.id));
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-copyts', '-max_alloc', '268435456', '-filter_complex_threads', '1'];
  const textResources:{token:string;text:string}[]=[];
  const filters: string[] = [], assetIds = new Set<string>(); let inputIndex = 0;
  const intersect = (clip: Clip) => ({ left: compare(clip.start, start) > 0 ? clip.start : start, right: compare(add(clip.start, clip.duration), end) < 0 ? add(clip.start, clip.duration) : end });
  const source = (clip: Clip, target: Time) => {
    if(clip.source.kind!=='media')throw new ProjectError('INVALID_SOURCE','Expected media source.');
    const asset = project.mediaAssets[clip.source.assetId];
    if (asset.availability.status !== 'online') throw new ProjectError('UNAVAILABLE_MEDIA', `${asset.label}: ${asset.availability.detail}`);
    const stream = asset.streams.find(s => s.index === (clip.source.kind==='media'?clip.source.streamIndex:-1))!;
    if (['smpte2084', 'arib-std-b67'].includes(stream.colorTransfer ?? '')) throw new ProjectError('UNSUPPORTED_MEDIA', 'HDR preview is not supported.');
    assetIds.add(asset.id);
    if (asset.kind === 'image') args.push('-f', 'image2', '-pattern_type', 'none', '-framerate', rate);
    else args.push('-noaccurate_seek', '-ss', decimal(compare(target, zero) > 0 ? target : zero));
    args.push('-threads', '1', '-protocol_whitelist', 'file', '-i', asset.locator.path);
    return { index: inputIndex++, asset, stream };
  };
  // Compose directly onto a finite black clock. Every overlay is transparent outside
  // its exact half-open frame window; no gap on an upper track covers lower content.
  filters.push(`color=c=black:s=${width}x${height}:r=${rate},trim=end_frame=${count},settb=expr=1/${fps.numerator},setpts=N*${fps.denominator},format=yuv420p[base0]`);
  let layer = 0;
  for (const clip of clips.filter(c => timeline.tracks[c.trackId].kind === 'video')) {
    if(clip.source.kind==='text'){
      const style=clip.source.text,token=`ELMA_TEXT_${clip.id.replaceAll('-','')}`,left=Math.max(frame,Number(framesFloor(clip.start,fps)))-frame,right=Math.min(frame+count,Number(framesFloor(add(clip.start,clip.duration),fps)))-frame;
      textResources.push({token,text:style.content});const f=`(t*${fps.numerator}/${fps.denominator}+${frame-Number(framesFloor(clip.start,fps))})`,t=clip.transform??{x:0,y:0,scale:1,rotation:0};
      const x=style.alignment==='left'?'0':style.alignment==='right'?'w-text_w':'(w-text_w)/2',y=style.anchor==='bottom'?'h-text_h-h*0.06':'(h-text_h)/2';
      filters.push(`[base${layer}]drawtext=fontfile=${textFonts[style.font]}:textfile=${token}:expansion=none:fontsize=${style.fontSize*width/project.settings.width}:fontcolor=${style.color.replace('#','0x')}:x='${x}+(${curveExpression(clip.keyframes?.x,f,t.x)})*${width/project.settings.width}':y='${y}+(${curveExpression(clip.keyframes?.y,f,t.y)})*${height/project.settings.height}':alpha='${curveExpression(clip.keyframes?.opacity,f,clip.opacity??1)}':box=${style.background?1:0}:boxcolor=black@0.65:boxborderw=8:shadowcolor=black@0.8:shadowx=${style.shadow?2:0}:shadowy=${style.shadow?2:0}:enable='gte(n,${left})*lt(n,${right})'[base${layer+1}]`);layer++;continue;
    }
    const { left, right } = intersect(clip), asset = project.mediaAssets[clip.source.assetId], stream = asset.streams.find(s => s.index === (clip.source.kind==='media'?clip.source.streamIndex:-1))!;
    let leftFrame = Number(framesFloor(left, fps)); const rightFrame = Number(framesFloor(right, fps));
    if (asset.kind !== 'image') {
      const firstTime = add(clip.start, subtract(subtract(stream.startTime ?? asset.startTime ?? zero, asset.startTime ?? zero), clip.sourceIn));
      const firstFloor = framesFloor(firstTime, fps), firstCeil = Number(firstFloor) + (compare(frameTime(firstFloor, fps), firstTime) < 0 ? 1 : 0);
      leftFrame = Math.max(leftFrame, firstCeil);
    }
    if (leftFrame >= rightFrame) continue;
    const target = add(clip.sourceIn, subtract(frameTime(leftFrame, fps), clip.start)), { index } = source(clip, target), label = `layer${layer}`;
    // Keep the preceding keyframe and original PTS. Round source transitions upward onto
    // the output grid, selecting the frame whose presentation interval contains each time.
    const origin = asset.startTime ?? zero;
    const mapped = add(origin, asset.kind === 'image' ? zero : target);
    const gcd = (a: bigint, b: bigint): bigint => b ? gcd(b, a % b) : a;
    let clock = BigInt(fps.numerator);
    for (const denominator of [stream.timeBase?.denominator ?? 1, mapped.denominator]) {
      const d = BigInt(denominator); clock = clock / gcd(clock, d) * d;
    }
    if (clock > 2147483647n) throw new ProjectError('UNSUPPORTED_TIMEBASE', 'Source and project clocks cannot be represented exactly by this FFmpeg preview plan.');
    const ticks = BigInt(mapped.numerator) * clock / BigInt(mapped.denominator);
    if (ticks > BigInt(Number.MAX_SAFE_INTEGER) || ticks < -BigInt(Number.MAX_SAFE_INTEGER)) throw new ProjectError('INVALID_RANGE', 'Source timestamp exceeds exact FFmpeg expression limits.');
    const transform = clip.transform ?? { x: 0, y: 0, scale: 1, rotation: 0 };
    const scaledWidth = Math.max(2, Math.round(width * transform.scale / 2) * 2), scaledHeight = Math.max(2, Math.round(height * transform.scale / 2) * 2);
    const angle = transform.rotation * Math.PI / 180;
    const offset=leftFrame-Number(framesFloor(clip.start,fps)),fullFrames=Number(framesFloor(clip.duration,fps));
    const animated=Boolean(Object.values(clip.keyframes??{}).some(k=>k.length)),local=`(T*${fps.numerator}/${fps.denominator}+${offset})`,rateNumber=fps.numerator/fps.denominator;
    const incoming=clip.videoIn?`clip((T*${fps.numerator}/${fps.denominator}+${offset})/${Number(framesFloor(clip.videoIn.duration,fps))||1},0,1)`:'1';
    const outgoing=clip.videoOut?`clip((${fullFrames}-(T*${fps.numerator}/${fps.denominator}+${offset}))/${Number(framesFloor(clip.videoOut,fps))||1},0,1)`:'1';
    const black=`(${clip.videoIn?.kind==='black'?incoming:'1'})*(${outgoing})`,alpha=`(${clip.videoIn?.kind==='dissolve'?incoming:'1'})*(${curveExpression(clip.keyframes?.opacity,local,1)})`;
    const transition=clip.videoIn||clip.videoOut||clip.keyframes?.opacity?.length?`geq=r='r(X,Y)*${black}':g='g(X,Y)*${black}':b='b(X,Y)*${black}':a='alpha(X,Y)*${alpha}',`:'';
    filters.push(`[${index}:${clip.source.streamIndex}]settb=expr=1/${clock},setpts=PTS-(${ticks}),fps=fps=${rate}:start_time=0:round=up:eof_action=pass,` +
      `scale=w=trunc(iw*sar/2)*2:h=ih,setsar=1,format=rgba,scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black@0,` + (asset.kind==='image'&&(clip.videoIn||clip.videoOut||animated)?`loop=loop=-1:size=1:start=0,settb=expr=1/${fps.numerator},setpts=N*${fps.denominator},`:'') + (clip.keyframes?.scale?.length?`scale=w='max(2,trunc(${width}*(${curveExpression(clip.keyframes.scale,`(t*${fps.numerator}/${fps.denominator}+${offset})`,transform.scale)})/2)*2)':h='max(2,trunc(${height}*(${curveExpression(clip.keyframes.scale,`(t*${fps.numerator}/${fps.denominator}+${offset})`,transform.scale)})/2)*2)':eval=frame,pad=${Math.max(2,Math.round(width*Math.max(transform.scale,...clip.keyframes.scale.map(k=>k.value))/2)*2)}:${Math.max(2,Math.round(height*Math.max(transform.scale,...clip.keyframes.scale.map(k=>k.value))/2)*2)}:(ow-iw)/2:(oh-ih)/2:color=black@0:eval=frame,`:`scale=${scaledWidth}:${scaledHeight},`) +
      (clip.keyframes?.rotation?.length?`rotate=angle='(${curveExpression(clip.keyframes.rotation,`(t*${rateNumber}+${offset})`,transform.rotation)})*PI/180':ow='ceil(hypot(iw,ih)/2)*2':oh='ceil(hypot(iw,ih)/2)*2':c=none,`:transform.rotation ? `rotate=${angle}:ow=ceil(rotw(${angle})/2)*2:oh=ceil(roth(${angle})/2)*2:c=none,` : '') +
      transition + `colorchannelmixer=aa=${clip.keyframes?.opacity?.length?1:clip.opacity ?? 1},scale=out_color_matrix=bt709:out_range=tv,format=yuva420p,` +
      // A still has no changing pixels. Repeat its final transformed frame rather
      // than decoding/scaling/rotating it again for every output frame. The finite
      // trim and exact clock below remain identical to moving-video timing.
      (asset.kind === 'image'&&!clip.videoIn&&!clip.videoOut&&!animated ? 'loop=loop=-1:size=1:start=0,' : '') +
      `trim=end_frame=${rightFrame - leftFrame},settb=expr=1/${fps.numerator},setpts=(N+${leftFrame - frame})*${fps.denominator}[${label}]`);
    filters.push(`[base${layer}][${label}]overlay=x='(W-w)/2+(${curveExpression(clip.keyframes?.x,`(t*${rateNumber}+${frame-Number(framesFloor(clip.start,fps))})`,transform.x)})*${width/project.settings.width}':y='(H-h)/2+(${curveExpression(clip.keyframes?.y,`(t*${rateNumber}+${frame-Number(framesFloor(clip.start,fps))})`,transform.y)})*${height/project.settings.height}':eval=${clip.keyframes?.x?.length||clip.keyframes?.y?.length?'frame':'init'}:format=yuv420:alpha=straight:eof_action=pass:repeatlast=0:enable='gte(t,${leftFrame - frame}*${fps.denominator}/${fps.numerator}-0.000000001)*lt(t,${rightFrame - frame}*${fps.denominator}/${fps.numerator}-0.000000001)'[base${layer + 1}]`);
    layer++;
  }
  filters.push(`[base${layer}]format=yuv420p,setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709[v]`);
  if (kind !== 'still') {
    const samples = sample(end) - sample(start), buses: string[] = [];
    for (const trackId of timeline.trackIds.filter(id => timeline.tracks[id].kind === 'audio' && timeline.tracks[id].enabled && clips.some(c => c.trackId === id))) {
      const audioLabels: string[] = []; let audioCursor = 0;
      const silence = (length: number) => {
        if (!length) return; const label = `a${buses.length}_${audioLabels.length}`;
        filters.push(`anullsrc=r=48000:cl=stereo,atrim=end_sample=${length},aformat=sample_fmts=fltp,asetpts=N/SR/TB[${label}]`); audioLabels.push(`[${label}]`);
      };
      for (const clip of clips.filter(c => c.trackId === trackId)) {
        if(clip.source.kind!=='media')throw new ProjectError('INVALID_SOURCE','Audio requires media.');
        const { left, right } = intersect(clip), offset = sample(left) - sample(start), length = sample(right) - sample(left);
        if (length <= 0) continue;
        const target = add(clip.sourceIn, subtract(left, clip.start)), { index, asset } = source(clip, target), origin = asset.startTime ?? zero;
        silence(offset - audioCursor); const label = `a${buses.length}_${audioLabels.length}`;
        const consumed = sample(left) - sample(clip.start), fullLength = sample(add(clip.start, clip.duration)) - sample(clip.start);
        const fadeIn = sample(add(clip.start, clip.fadeIn ?? zero)) - sample(clip.start);
        const fadeOutStart = sample(subtract(add(clip.start, clip.duration), clip.fadeOut ?? zero)) - sample(clip.start), fadeOut = fullLength - fadeOutStart;
        // Clip-relative sample indices keep fades identical when a preview starts inside one.
        const envelope = `(${fadeIn > 0 ? `min(1,(n+${consumed})/${fadeIn})` : '1'})*(${fadeOut > 0 ? `min(1,max(0,(${fullLength}-(n+${consumed}))/${fadeOut}))` : '1'})`;
    filters.push(`[${index}:${clip.source.streamIndex}]atrim=start=${decimal(add(origin, target))},asetpts=PTS-${expression(add(origin, target))}/TB,` +
          `aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_len=${length},atrim=end_sample=${length},asetpts=N/SR/TB,` +
          `volume=${clip.gainDb ?? 0}dB,aeval=exprs='val(0)*${envelope}|val(1)*${envelope}'[${label}]`);
        audioLabels.push(`[${label}]`); audioCursor = offset + length;
      }
      silence(samples - audioCursor);
      const label = `bus${buses.length}`; filters.push(`${audioLabels.join('')}concat=n=${audioLabels.length}:v=0:a=1,atrim=end_sample=${samples},asetpts=N/SR/TB[${label}]`); buses.push(`[${label}]`);
    }
    if (!buses.length) { filters.push(`anullsrc=r=48000:cl=stereo,atrim=end_sample=${samples},asetpts=N/SR/TB[bus0]`); buses.push('[bus0]'); }
    filters.push(`${buses.join('')}amix=inputs=${buses.length}:normalize=0:duration=longest:dropout_transition=0,atrim=end_sample=${samples},asetpts=N/SR/TB,` +
      `astats=metadata=1:reset=0:measure_perchannel=none:measure_overall=Peak_level,ametadata=mode=print:key=lavfi.astats.Overall.Peak_level:file=-:direct=1[a]`);
  }
  if (BufferByteLength(filters.join(';')) > 64000) throw new ProjectError('RENDER_LIMIT', 'Filtergraph exceeds 64 kB. Reduce the number of clips in this project.');
  args.push('-filter_complex', filters.join(';'), '-map', '[v]');
  if (kind === 'still') args.push('-frames:v', '1', '-threads', '1', '-c:v', 'png', '-f', 'image2');
  else args.push('-map', '[a]', '-frames:v', String(count), '-c:v', 'libx264', '-threads', '2', '-preset', kind === 'export' || kind === 'range' ? ({ draft: 'veryfast', balanced: 'medium', high: 'slow' }[quality]) : 'ultrafast', '-crf', kind === 'export' || kind === 'range' ? ({ draft: '23', balanced: '20', high: '18' }[quality]) : '20', '-pix_fmt', 'yuv420p',
    '-r', rate, '-video_track_timescale', String(fps.numerator), '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-t', decimal(duration), '-movflags', '+faststart', '-f', 'mp4');
  return { args, textResources, graph: filters.join(';'), assetIds: [...assetIds].sort(), startFrame: frame, frameCount: count, totalFrames, width, height, duration, fps };
}
