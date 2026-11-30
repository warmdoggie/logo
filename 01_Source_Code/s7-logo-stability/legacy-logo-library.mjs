import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {processLogo} from './logo-processing.mjs';

async function visibleImageHash(bytes){
 const cropped=await processLogo(bytes,{removeWhiteBackground:false});
 const {data,info}=await sharp(cropped).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 for(let i=0;i<data.length;i+=4)if(data[i+3]===0)data.fill(0,i,i+3);
 return createHash('sha256').update(`${info.width}x${info.height}:`).update(data).digest('hex');
}

export async function recoverLogoLibraryLinks(logos,library,readImage){
 const legacy=logos.filter(logo=>!logo.libraryId&&(logo.localProcessed||logo.aiRefined)&&logo.logoImage);
 if(!legacy.length)return [];
 const targets=await Promise.all(legacy.map(async logo=>({logo,hash:await visibleImageHash(Buffer.from(logo.logoImage,'base64'))})));
 const matches=new Map(targets.map(({hash})=>[hash,[]]));
 for(const item of library){
  let bytes;
  try{bytes=await readImage(item.id);}catch(error){if(error.status===404||error.code==='ENOENT')continue;throw error;}
  const hash=await visibleImageHash(bytes);matches.get(hash)?.push(item);
 }
 return targets.flatMap(({logo,hash})=>{
  const candidates=matches.get(hash);
  if(!candidates.length||new Set(candidates.map(item=>item.name)).size!==1)return [];
  const item=[...candidates].sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))||String(a.id).localeCompare(String(b.id)))[0];
  return [{logoId:logo.id,libraryId:item.id,name:item.name}];
 });
}
