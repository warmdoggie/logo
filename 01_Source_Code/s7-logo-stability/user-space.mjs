import {mkdir,readdir,readFile,writeFile,rename,rm,stat,chown,chmod} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import sharp from 'sharp';
const fail=(message,status)=>{throw Object.assign(Error(message),{status});};
const safe=value=>{if(typeof value!=='string'||! /^[a-zA-Z0-9_-]{1,80}$/.test(value))fail('文件不存在',404);return value;};
export async function authenticateWorkspace(req){
 const base=process.env.S7_WORKSPACE_URL||'http://127.0.0.1:3210';
 const response=await fetch(base+'/api/auth/session',{headers:{cookie:req.headers.cookie||''},signal:AbortSignal.timeout(5000)});
 if(!response.ok)fail(response.status===401?'请先在主工作空间登录':'工作空间认证暂不可用',response.status===401?401:503);
 return response.json();
}
export function userSpace(root,{storage}={}){
 const directory=user=>join(root,safe(user.id));
 const taskFile=(user,id)=>join(directory(user),'tasks',safe(id),'task.json');
 const updates=new Map();
 async function serialized(file,operation){const previous=updates.get(file)||Promise.resolve(),current=previous.catch(()=>{}).then(operation);updates.set(file,current);try{return await current;}finally{if(updates.get(file)===current)updates.delete(file);}}
 async function task(user,id){try{return JSON.parse(await readFile(taskFile(user,id),'utf8'));}catch(e){if(e.code==='ENOENT')fail('任务不存在',404);throw e;}}
 async function ensureTask(user,id){try{await stat(taskFile(user,id));}catch(e){if(e.code==='ENOENT')fail('任务不存在',404);throw e;}}
 async function saveTaskAsset(user,id,bytes,contentType){
  const extension={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[contentType];if(!extension)fail('图片格式不支持',400);
  const name=createHash('sha256').update(bytes).digest('hex')+'.'+extension,file=taskFile(user,id);
  return serialized(file,async()=>{
   await ensureTask(user,id);const folder=join(file,'..','assets');await mkdir(folder,{recursive:true});
   const target=join(folder,name);
   try{await stat(target);}catch(error){
    if(error.code!=='ENOENT')throw error;const temporary=target+'.'+randomUUID();
    try{await writeFile(temporary,bytes,{flag:'wx'});await rename(temporary,target);}finally{await rm(temporary,{force:true});}
   }
   return `/api/my-space/tasks/${id}/assets/${name}`;
  });
 }
 async function taskAsset(user,id,name){
  if(!/^[a-f0-9]{64}\.(png|jpg|webp)$/.test(name))fail('文件不存在',404);await ensureTask(user,id);
  try{return {bytes:await readFile(join(taskFile(user,id),'..','assets',name)),contentType:{png:'image/png',jpg:'image/jpeg',webp:'image/webp'}[name.split('.').at(-1)]};}catch(error){if(error.code==='ENOENT')fail('文件不存在',404);throw error;}
 }
 function taskAssetFromUrl(user,id,url){
  if(!user)fail('请先登录',401);const prefix=`/api/my-space/tasks/${id}/assets/`;
  if(typeof url!=='string'||!url.startsWith(prefix))fail('图片快照不属于当前任务',400);
  return taskAsset(user,id,url.slice(prefix.length));
 }
 const summary=({state,...record})=>({...record,...(state?.mode?{mode:state.mode}:{})});
 async function taskSummary(user,id){await ensureTask(user,id);try{return JSON.parse(await readFile(join(taskFile(user,id),'..','summary.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return summary(await task(user,id));throw e;}}
 async function writeSummary(file,record){const path=join(file,'..','summary.json'),temporary=path+'.'+randomUUID();try{await writeFile(temporary,JSON.stringify(summary(record)),{flag:'wx'});await rename(temporary,path);}finally{await rm(temporary,{force:true});}}
 function title(value){if(typeof value!=='string'||!value.trim()||value.trim().length>80)fail('任务名称需为 1–80 个字',400);return value.trim();}
 async function createTask(user,input){const stamp=new Date().toISOString(),record={id:randomUUID(),title:title(input.title),createdAt:stamp,updatedAt:stamp,revision:0,state:{}};const file=taskFile(user,record.id);await mkdir(join(file,'..'),{recursive:true});await writeFile(file,JSON.stringify(record),{flag:'wx'});await writeSummary(file,record);return record;}
 async function tasks(user){let names;try{names=await readdir(join(directory(user),'tasks'));}catch(e){if(e.code==='ENOENT')return [];throw e;}const list=await Promise.all(names.map(async id=>{try{return await taskSummary(user,id);}catch(e){if(e.status===404)return null;throw e;}}));return list.filter(Boolean).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));}
 async function updateTask(user,id,input){
  const file=taskFile(user,id);return serialized(file,async()=>{
   const record=await task(user,id);if(input.revision!==record.revision)fail('任务已在其他页面更新，请刷新后继续',409);
   if(input.state!==undefined){if(!input.state||typeof input.state!=='object'||Array.isArray(input.state))fail('任务草稿格式不正确',400);record.state=input.mergeState?{...record.state,...input.state}:input.state;for(const key of ['base','logo'])if(record.state[key+'Data']&&record.state[key+'DataUrl']===`data:image/png;base64,${record.state[key+'Data']}`)delete record.state[key+'DataUrl'];}
   if(input.title!==undefined)record.title=title(input.title);
   if(input.state!==undefined)record.revision++;record.updatedAt=new Date().toISOString();const temporary=file+'.'+randomUUID();
   try{await writeFile(temporary,JSON.stringify(record),{flag:'wx'});await rename(temporary,file);await writeSummary(file,record);}catch(e){await rm(temporary,{force:true});throw e;}return input.summary?summary(record):record;
  });
 }
 async function deleteTask(user,id,{online=true}={}){
  const file=taskFile(user,id),folder=join(directory(user),'tasks',safe(id));return serialized(file,async()=>{
   if((await readGeneration(user,id))?.status==='running')fail('任务正在生成，请完成后再删除',409);
   await task(user,id);let names;try{names=await readdir(directory(user));}catch(e){if(e.code==='ENOENT')names=[];else throw e;}
   const records=[];
   for(const name of names){if(!/^[a-f0-9-]{36}$/.test(name))continue;const recordFile=join(directory(user),name,'record.json');let record;try{record=JSON.parse(await readFile(recordFile,'utf8'));}catch(e){if(e.code==='ENOENT')continue;throw e;}if(record.taskId===id)records.push({record,folder:join(directory(user),name)});}
   if(online)for(const {record}of records)for(const image of record.images)if(image.storage){if(!storage?.remove)fail('线上存储清理尚未配置，未删除任务',503);await storage.remove(image.storage);}
   for(const target of [...records.map(record=>record.folder),folder]){
    if(!resolve(target).startsWith(resolve(directory(user))+sep))fail('删除路径无效',400);
    await rm(target,{recursive:true,force:true});
   }
  });
 }
 async function deleteAllTasks(user){
  const rows=await tasks(user);
  for(const row of rows)if((await generation(user,row.id))?.status==='running')fail('有任务正在生成，请完成后再全部删除',409);
  for(const row of rows)for(const record of await history(user,row.id))for(const image of record.images)if(image.storage){if(!storage?.remove)fail('线上存储清理尚未配置，未删除任务',503);await storage.remove(image.storage);}
  for(const row of rows)await deleteTask(user,row.id,{online:false});
  return {deleted:rows.length};
 }
 async function cloudImage(id,image){
  if(image.storage)return image.storage;
  if(!storage||!image.bytes)return null;
  try{return await storage.publish(id,image.bytes);}catch{console.error('generation_image_upload_pending');return null;}
 }
 async function removeLocalImages(folder,images){
  if(!storage)return;
  for(const image of images)if(image.storage){
   if(!/^image-\d+\.png$/.test(image.name))fail('文件不存在',404);
   const files=[join(folder,image.name),join(folder,'preview-v1-'+image.name.replace(/\.png$/,'.webp'))];
   let local=false;for(const file of files)try{await stat(file);local=true;}catch(error){if(error.code!=='ENOENT')throw error;}
   if(!local)continue;
   await storage.verify(image.storage);
   await rm(join(folder,image.name),{force:true});
   await rm(join(folder,'preview-v1-'+image.name.replace(/\.png$/,'.webp')),{force:true});
  }
 }
 async function save(user,{taskId,kind,model,images,recordId}){
  const persist=async()=>{
  if(taskId)await ensureTask(user,taskId);
  if(recordId&&!/^[0-9a-f-]{36}$/.test(recordId))fail('结果编号无效',400);
  const parent=directory(user),id=recordId||randomUUID(),pending=join(parent,'.'+randomUUID()),target=join(parent,id);
  if(recordId){
   let existing;try{existing=JSON.parse(await readFile(join(target,'record.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
   if(existing){
    if(existing.taskId!==taskId||existing.kind!==kind||existing.model!==(model||null)||existing.images.map(image=>image.label).join('\n')!==images.map(image=>image.label).join('\n'))fail('结果编号冲突',409);
    let changed=false;
    for(let n=0;n<images.length;n++){
     const descriptor=existing.images[n].storage||await cloudImage(id,images[n]);
     if(descriptor&&JSON.stringify(existing.images[n].storage)!==JSON.stringify(descriptor)){existing.images[n].storage=descriptor;changed=true;}
    }
    if(changed){
     const file=join(target,'record.json'),temporary=file+'.'+randomUUID(),metadata=await stat(file);
     try{
      await writeFile(temporary,JSON.stringify(existing),{flag:'wx'});
      if(process.platform!=='win32'){await chown(temporary,metadata.uid,metadata.gid);await chmod(temporary,metadata.mode&0o777);}
      await rename(temporary,file);
     }finally{await rm(temporary,{force:true});}
    }
    await removeLocalImages(target,existing.images);return existing;
   }
  }
  await mkdir(pending,{recursive:true});
  try{const entries=[];for(let i=0;i<images.length;i++){const image=images[i],name=`image-${i}.png`,descriptor=await cloudImage(id,image);if(!descriptor)await writeFile(join(pending,name),image.bytes,{flag:'wx'});entries.push({name,label:image.label,url:taskId?`/api/my-space/tasks/${taskId}/image/${id}/${name}`:`/api/my-space/image/${id}/${name}`,...(descriptor?{storage:descriptor}:{})});}
   const record={id,taskId:taskId||null,kind,model:model||null,createdAt:new Date().toISOString(),images:entries};await writeFile(join(pending,'record.json'),JSON.stringify(record),{flag:'wx'});await rename(pending,target);return record;
  }catch(error){await rm(pending,{recursive:true,force:true});throw error;}
  };
  return taskId?serialized(taskFile(user,taskId),persist):persist();
 }
 async function history(user,taskId){if(taskId)await ensureTask(user,taskId);let names;try{names=await readdir(directory(user));}catch(e){if(e.code==='ENOENT')return [];throw e;}const records=[];for(const name of names){if(!/^[a-f0-9-]{36}$/.test(name))continue;let record;try{record=JSON.parse(await readFile(join(directory(user),name,'record.json'),'utf8'));}catch(e){if(e.code==='ENOENT')continue;throw e;}if((record.taskId||null)===(taskId||null))records.push(record);}return records.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));}
 async function imageRedirect(user,id,name,taskId,preview=false){
  if(!storage)return null;safe(id);if(!/^image-\d+\.png$/.test(name))fail('文件不存在',404);if(taskId)await ensureTask(user,taskId);
  try{const record=JSON.parse(await readFile(join(directory(user),id,'record.json'),'utf8'));if((record.taskId||null)!==(taskId||null))fail('文件不存在',404);const image=record.images.find(image=>image.name===name);if(!image)fail('文件不存在',404);if(!image.storage)return null;try{return await storage.url(image.storage,preview);}catch{console.error('generation_image_signing_failed');return null;}}catch(error){if(error.code==='ENOENT')fail('文件不存在',404);throw error;}
 }
 async function image(user,id,name,taskId,preview=false){safe(id);if(!/^image-\d+\.png$/.test(name))fail('文件不存在',404);if(taskId)await ensureTask(user,taskId);try{
  const folder=join(directory(user),id),record=JSON.parse(await readFile(join(folder,'record.json'),'utf8'));if((record.taskId||null)!==(taskId||null))fail('文件不存在',404);
  const entry=record.images.find(image=>image.name===name);if(!entry)fail('文件不存在',404);
  if(entry.storage&&storage)return storage.read(entry.storage,preview);
  if(!preview)return await readFile(join(folder,name));
  const file=join(folder,'preview-v1-'+name.replace(/\.png$/,'.webp'));
  try{return await readFile(file);}catch(error){if(error.code!=='ENOENT')throw error;}
  const bytes=await sharp(await readFile(join(folder,name))).resize({width:1200,height:1200,fit:'inside',withoutEnlargement:true}).webp({quality:84}).toBuffer(),temporary=file+'.'+randomUUID();
  try{await writeFile(temporary,bytes,{flag:'wx'});await rename(temporary,file);}finally{await rm(temporary,{force:true});}return bytes;
 }catch(e){if(e.code==='ENOENT')fail('文件不存在',404);throw e;}}
 async function readGeneration(user,id){await ensureTask(user,id);try{return JSON.parse(await readFile(join(taskFile(user,id),'..','generation.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
 function generation(user,id){return serialized(taskFile(user,id),()=>readGeneration(user,id));}
 async function updateGeneration(user,id,change){return serialized(taskFile(user,id),async()=>{
  const record=await change(await readGeneration(user,id)),file=join(taskFile(user,id),'..','generation.json'),temporary=file+'.'+randomUUID();
  try{await writeFile(temporary,JSON.stringify(record),{flag:'wx'});await rename(temporary,file);}catch(e){await rm(temporary,{force:true});throw e;}return record;
 });}
 return {save,history,image,imageRedirect,task,taskSummary,tasks,createTask,updateTask,deleteTask,deleteAllTasks,generation,updateGeneration,saveTaskAsset,taskAsset,taskAssetFromUrl};
}
