import { createHash } from 'node:crypto';
import { defaultSettings, parseProject } from '../src/shared/project.ts';
import type { MediaAsset } from '../src/shared/media.ts';
import { frameTime } from '../src/shared/time.ts';
const fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps);
const id=(name:string)=>{const h=createHash('sha256').update('elma-long-1:'+name).digest('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;};
export function documentaryFixture(assets: MediaAsset[]) {
 const timelineId=id('timeline'),t:any={id:timelineId,name:'Main timeline',trackIds:[],tracks:{},clips:{}};
 const project:any={schemaVersion:1,id:id('project'),name:'Long documentary acceptance',revision:1,createdAt:'2026-12-04T00:00:00.000Z',updatedAt:'2026-12-04T00:00:00.000Z',settings:{...defaultSettings,width:1920,height:1080,fps},mediaAssets:Object.fromEntries(assets.map(a=>[a.id,a])),timelines:{[timelineId]:t},activeTimelineId:timelineId,scenes:{},animations:{}};
 const tracks=['Background','Screen recording','Evidence overlays','Original sound','Narration','Music','Sound effects'];for(const[name,index]of tracks.map((x,i)=>[x,i]as const)){const trackId=id(name);t.trackIds.push(trackId);t.tracks[trackId]={id:trackId,name,kind:index<3?'video':'audio',enabled:true,locked:false,gainDb:0};}
 const asset=(name:string)=>assets.find(a=>a.label===name)!;
 const clip=(name:string,file:string,track:number,start:number,duration:number,sourceIn=0,link?:string)=>{
  const a=asset(file),stream=a.streams.find(x=>x.kind===(track<3?'video':'audio')&&!x.attachedPicture)!,clipId=id(name);t.clips[clipId]={id:clipId,trackId:t.trackIds[track],label:name,enabled:true,start:at(start),sourceIn:at(sourceIn),duration:at(duration),source:{kind:'media',assetId:a.id,streamIndex:stream.index},...(link?{linkGroupId:link}:{}),...(track>=3?{gainDb:track===5?-18:-12,fadeIn:at(5),fadeOut:at(10)}:{})};return t.clips[clipId];
 };
 for(let i=0;i<18;i++)for(const track of [0,3])clip(`Footage ${i+1} ${track===0?'picture':'sound'}`,'footage.mp4',track,i*300,i===17?300:288,i%2?15:5,id('linked-'+i));
 const starts=[15,915,1815,2715,3615,5265];for(const[start,i]of starts.map((x,i)=>[x,i]as const)){
  const screen=clip('Screen '+i,'screen.mp4',1,start,120,15);screen.transform={x:380,y:-200,scale:.45,rotation:0};screen.opacity=.9;
  const image=clip('Evidence '+i,'evidence.png',2,start,90);image.transform={x:-400,y:220,scale:.35,rotation:10};image.opacity=.8;
  clip('Effect '+i,'effect.wav',6,start-5,60,5);
  clip('Narration '+i,'narration.wav',4,i===5?4800:i*900,600,5);
 }
 for(let i=0;i<4;i++)clip('Music '+i,'music.wav',5,i*1350,1350,5);
 t.markers=Object.fromEntries(['Introduction','Evidence','Demonstration','Analysis','Conclusion'].map((name,i)=>{const markerId=id('marker-'+name);return[markerId,{id:markerId,name,notes:'Deterministic documentary acceptance section',position:at(i*1080)}];}));
 return parseProject(project);
}
