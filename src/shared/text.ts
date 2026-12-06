import {z} from 'zod';
import {frameTime} from './time.ts';
import type {Fps} from './time.ts';
export const TextStyleSchema=z.strictObject({content:z.string().min(1).max(4000),font:z.enum(['sans','serif','mono']),fontSize:z.number().int().min(8).max(256),color:z.string().regex(/^#[0-9a-fA-F]{6}$/),alignment:z.enum(['left','center','right']),anchor:z.enum(['center','bottom']),background:z.boolean(),shadow:z.boolean()});
export type TextStyle=z.infer<typeof TextStyleSchema>;
export const defaultText:TextStyle={content:'Title',font:'sans',fontSize:64,color:'#ffffff',alignment:'center',anchor:'center',background:false,shadow:true};
export const textFonts={sans:'/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',serif:'/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',mono:'/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'};
export function parseSrt(input:string,fps:Fps){
 if(new TextEncoder().encode(input).length>1048576)throw Error('SRT must be at most 1 MiB.');
 const stamp=(s:string)=>{const m=/^(\d{2,4}):([0-5]\d):([0-5]\d),(\d{3})$/.exec(s);if(!m)throw Error('Invalid SRT timestamp.');return ((BigInt(m[1])*60n+BigInt(m[2]))*60n+BigInt(m[3]))*1000n+BigInt(m[4]);};
 const grid=(ms:bigint)=>{const d=1000n*BigInt(fps.denominator);return (ms*BigInt(fps.numerator)*2n+d)/(2n*d);};
 let last=0n;const cues=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n\s*\n/).map(block=>{const lines=block.split('\n');if(!/^\d+$/.test(lines.shift()??''))throw Error('SRT cue requires a numeric index.');const match=/^(\S+) --> (\S+)$/.exec(lines.shift()??'');if(!match)throw Error('SRT cue requires start --> end.');const start=grid(stamp(match[1])),end=grid(stamp(match[2])),content=lines.join('\n');if(start<last||end<=start)throw Error('SRT cues must be ordered, non-overlapping and positive after frame rounding.');last=end;return {start:frameTime(start,fps),duration:frameTime(end-start,fps),text:TextStyleSchema.parse({...defaultText,content,fontSize:40,anchor:'bottom',background:true})};});
 if(cues.length>512)throw Error('At most 512 subtitle cues per import.');return cues;
}
