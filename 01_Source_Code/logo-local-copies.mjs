import {readdir,readFile,lstat,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {userSpace} from './s7-logo-stability/user-space.mjs';

const uuid=/^[a-f0-9-]{36}$/;
async function details(file){try{const value=await lstat(file);if(!value.isFile())throw Error('Expected a regular image file');return value;}catch(error){if(error.code==='ENOENT')return null;throw error;}}
async function folders(path){try{return (await readdir(path,{withFileTypes:true})).filter(entry=>entry.isDirectory());}catch(error){if(error.code==='ENOENT')return [];throw error;}}
function matches(bytes,descriptor){return createHash('sha256').update(bytes).digest('hex')===descriptor.original.split('/').at(-1).split('.')[0];}

export async function cleanupLocalCopies({spaceDir,directory,storage,completedIds}){
 const report={uploadedImages:0,removedFiles:0,freedBytes:0,retained:0},spaces=userSpace(spaceDir,{storage});
 for(const userFolder of await folders(spaceDir)){
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(userFolder.name))continue;
  const user={id:userFolder.name};
  for(const recordFolder of await folders(join(spaceDir,user.id))){
   if(!uuid.test(recordFolder.name))continue;
   try{
    const folder=join(spaceDir,user.id,recordFolder.name),record=JSON.parse(await readFile(join(folder,'record.json'),'utf8')),images=[],files=[];
    if(record.id!==recordFolder.name)throw Error('History identifier mismatch');
    for(const image of record.images){
     if(!/^image-\d+\.png$/.test(image.name))throw Error('Invalid history image');
     const file=join(folder,image.name),local=await details(file),preview=join(folder,'preview-v1-'+image.name.replace(/\.png$/,'.webp')),previewDetails=await details(preview);
     if(local)files.push({file,bytes:local.size});if(previewDetails)files.push({file:preview,bytes:previewDetails.size});
     if(image.storage&&local&&!matches(await readFile(file),image.storage))throw Error('Local image checksum mismatch');
     images.push({label:image.label,...(image.storage?{storage:image.storage}:local?{bytes:await readFile(file)}:{})});
    }
    if(!files.length)continue;
    const saved=await spaces.save(user,{recordId:record.id,taskId:record.taskId,kind:record.kind,model:record.model,images});
    report.uploadedImages+=saved.images.filter((image,index)=>image.storage&&!record.images[index].storage).length;
    for(const file of files)if(!await details(file.file)){report.removedFiles++;report.freedBytes+=file.bytes;}
   }catch{report.retained++;}
  }
 }
 for(const id of completedIds){
  if(!uuid.test(id))throw Error('Invalid completed job identifier');
  try{
   const file=join(directory,id+'.png'),original=join(directory,id+'.original'),local=await details(file),source=await details(original);
   if(!local&&!source)continue;
   const descriptor=JSON.parse(await readFile(join(directory,id+'.storage.json'),'utf8'));
   if(local&&!matches(await readFile(file),descriptor))throw Error('Local result checksum mismatch');
   await storage.verify(descriptor);
   for(const [path,metadata] of [[file,local],[original,source]])if(metadata){await rm(path);report.removedFiles++;report.freedBytes+=metadata.size;}
  }catch{report.retained++;}
 }
 return report;
}
