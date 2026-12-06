import {z} from 'zod';
export const animatedProperties=['opacity','x','y','scale','rotation'] as const;
export type AnimatedProperty=typeof animatedProperties[number];
export const AnimatedPropertySchema=z.enum(animatedProperties);
const ranges={opacity:[0,1],x:[-1000000,1000000],y:[-1000000,1000000],scale:[0.01,100],rotation:[-360,360]} as const;
const key=(property:AnimatedProperty)=>z.strictObject({frame:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),value:z.number().finite().min(ranges[property][0]).max(ranges[property][1]),interpolation:z.enum(['linear','constant'])});
export const AnimationSchema=z.strictObject({opacity:z.array(key('opacity')).max(64).optional(),x:z.array(key('x')).max(64).optional(),y:z.array(key('y')).max(64).optional(),scale:z.array(key('scale')).max(64).optional(),rotation:z.array(key('rotation')).max(64).optional()});
export type Animation=z.infer<typeof AnimationSchema>;
export type Keyframe={frame:number;value:number;interpolation:'linear'|'constant'};
export function valueAt(keys:Keyframe[]|undefined,frame:number,fallback:number):number{
 if(!keys?.length)return fallback;if(frame<=keys[0].frame)return keys[0].value;
 for(let i=1;i<keys.length;i++){const a=keys[i-1],b=keys[i];if(frame<b.frame)return a.interpolation==='constant'?a.value:a.value+(b.value-a.value)*(frame-a.frame)/(b.frame-a.frame);}
 return keys.at(-1)!.value;
}
// FFmpeg expressions use only validated numeric values; no user expression text.
export function curveExpression(keys:Keyframe[]|undefined,variable:string,fallback:number):string{
 if(!keys?.length)return String(fallback);let result=String(keys.at(-1)!.value);
 for(let i=keys.length-1;i>0;i--){const a=keys[i-1],b=keys[i],value=a.interpolation==='constant'?String(a.value):`(${a.value}+(${b.value-a.value})*((${variable})-${a.frame})/${b.frame-a.frame})`;result=`if(lt(${variable},${b.frame}),${value},${result})`;}
 return `if(lte(${variable},${keys[0].frame}),${keys[0].value},${result})`;
}
export function sliceAnimation(animation:Animation|undefined,start:number,end:number):Animation|undefined{
 if(!animation)return undefined;const out:Animation={};for(const property of animatedProperties){const keys=animation[property];if(!keys?.length)continue;const mode=(frame:number)=>keys.filter(k=>k.frame<=frame).at(-1)?.interpolation??keys[0].interpolation;out[property]=[{frame:0,value:valueAt(keys,start,0),interpolation:mode(start)},...keys.filter(k=>k.frame>start&&k.frame<end).map(k=>({...k,frame:k.frame-start})),{frame:end-start,value:valueAt(keys,end,0),interpolation:mode(end)}];}return out;
}
