import { readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
const execute = promisify(execFile), directory = '.desktop-test/seamless';
const mode = process.env.ELMA_PLAYBACK_MODE || 'after', duration = Number(process.env.ELMA_PLAYBACK_SECONDS || 25);
const report = JSON.parse(await readFile(`${directory}/${mode}-trace.json`, 'utf8'));
const reference = process.env.ELMA_PLAYBACK_REFERENCE || '.desktop-test/release-acceptance/documentary.mp4';
const results = [];
for (const [index, trial] of report.trials.entries()) {
  assert.equal(trial.segments.length, 1, 'One continuous media element');
  assert.ok(trial.visibility?.length && trial.visibility.every(v=>v.state==='visible'), 'Foreground presentation measurement stayed visible');
  const segment = trial.segments[0], events = segment.events;
  const playingAt = events.find(e => e.type === 'playing').now;
  assert.equal(segment.dropped, 0, 'No reported dropped frames');
  assert.ok(!events.some(e => e.now > playingAt && ['waiting', 'stalled', 'error'].includes(e.type)), 'No in-playback underrun');
  assert.ok(trial.prepared.every(s => s.retainedEnd - s.retainedStart <= 30.001), 'Retained media is bounded');
  const activeFrames = segment.frames.filter(f => f.now >= playingAt);
  let callbackSkips=0,maxAddedWallMs=0;
  for(let i=1;i<activeFrames.length;i++){
    const a=activeFrames[i-1],b=activeFrames[i],stride=Math.round((b.mediaTime-a.mediaTime)*30);
    assert.ok(Math.abs(b.mediaTime*30-Math.round(b.mediaTime*30))<0.00004,'Callback PTS is on project grid');
    assert.ok(stride>=0,'Presentation timestamps never go backwards');
    if(stride>1){callbackSkips+=stride-1;assert.ok(b.presentedFrames-a.presentedFrames>=stride,'Compositor counter accounts for missed callbacks');}
    maxAddedWallMs=Math.max(maxAddedWallMs,b.now-a.now-(b.mediaTime-a.mediaTime)*1000);
  }
  const boundaries = [];
  for (const time of Array.from({length:Math.ceil(duration/5)-1},(_,i)=>(i+1)*5)) {
    const i = segment.frames.findIndex((f,i,a) => i && a[i-1].mediaTime < time && f.mediaTime >= time);
    assert.ok(i > 0, 'Boundary presentation observed');
    const before = segment.frames[i-1], after = segment.frames[i];
    const unexpectedMs = after.now - before.now - (after.mediaTime - before.mediaTime) * 1000;
    assert.ok(unexpectedMs <= 1000/30, 'No more than one unexpected boundary interval');
    assert.ok(Math.abs(after.mediaTime - before.mediaTime - 1/30) < 0.000002, 'Consecutive output-clock frames');
    boundaries.push({ time, before, after, unexpectedMs });
  }
  const { stdout } = await execute('ffmpeg', ['-v','error','-ss',String(trial.startSeconds),'-i',reference,'-t',String(duration+1),'-map','0:a','-af','pan=mono|c0=c0','-ar','48000','-f','f32le','pipe:1'], { encoding:'buffer', maxBuffer:(duration+2)*48000*4 });
  const raw = await readFile(`${directory}/${mode}-${index}.f32`);
  const captured = new Float32Array(raw.buffer,raw.byteOffset,raw.length/4), expected = new Float32Array(stdout.buffer,stdout.byteOffset,stdout.length/4);
  const loss = (offset, length) => { let error=0; for(let i=0;i<length;i++)error+=(captured[offset+i]-expected[i])**2; return error; };
  let offset=0,best=Infinity;
  for(let i=0;i<8192;i+=16){const value=loss(i,4800);if(value<best){best=value;offset=i;}}
  const coarse=offset;best=Infinity;
  for(let i=Math.max(0,coarse-32);i<=coarse+32;i++){const value=loss(i,48000);if(value<best){best=value;offset=i;}}
  const count=Math.min(duration*48000,captured.length-offset);let energy=0,error=0;
  for(let i=0;i<count;i++){error+=(captured[offset+i]-expected[i])**2;energy+=expected[i]**2;}
  assert.ok(error/energy < 0.005, 'Captured full mix matches accepted export within AAC tolerance');
  const audioBoundaries=[];
  for(const time of Array.from({length:Math.ceil(duration/5)-1},(_,i)=>(i+1)*5)){
    const left=time*48000-2400,right=left+4800;let zeros=0,maxZeros=0,lag=0,min=Infinity;
    for(let i=left;i<right;i++){zeros=Math.abs(captured[offset+i])<1e-8?zeros+1:0;maxZeros=Math.max(maxZeros,zeros);}
    for(let d=-3;d<=3;d++){let sum=0;for(let i=left;i<right;i++)sum+=(captured[offset+i+d]-expected[i])**2;if(sum<min){min=sum;lag=d;}}
    assert.equal(maxZeros,0,'Continuous intended audio has no zero-sample gap at boundary');
    assert.equal(lag,0,'No accumulating sample lag at boundary');audioBoundaries.push({time,lag,maxZeroRun:maxZeros});
  }
  results.push({index,startSeconds:trial.startSeconds,startLatencyMs:playingAt-trial.requestedAt,decoded:segment.decoded,dropped:segment.dropped,longTasks:trial.longTasks,callbackSkips,maxAddedWallMs,boundaries,audio:{alignmentSamples:offset,comparedSamples:count,errorEnergy:error/energy,boundaries:audioBoundaries},prepared:trial.prepared});
}
await writeFile(`${directory}/${mode}-verification.json`,JSON.stringify({pass:true,peakProcessTreeRssKiB:report.peakRssKiB,trials:results},null,2));
console.log('CONTINUOUS PLAYBACK VERIFICATION PASS',results.map(r=>({startLatencyMs:r.startLatencyMs,audioError:r.audio.errorEnergy,boundaryMs:r.boundaries.map(b=>b.after.now-b.before.now)})));
