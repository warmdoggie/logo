import {fetchDownloadFiles} from './download-archive.mjs';

export async function saveDownloadFolder(parent,folderName,files,{request,onProgress=()=>{}}={}){
 if(!Array.isArray(files)||!files.length||files.length>200)throw Error('请选择 1–200 张图片');
 if(files.some(file=>typeof file.name!=='string'||!file.name||file.name==='.'||file.name==='..'||/[<>:"/\\|?*\u0000-\u001f]/.test(file.name))||new Set(files.map(file=>file.name.normalize('NFC').toLowerCase())).size!==files.length)throw Error('图片文件名无效，请刷新后重试');
 let base=String(folderName||'客户效果图').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').slice(0,120).replace(/[. ]+$/,'')||'客户效果图';
 if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base))base='_'+base;
 if(!globalThis.navigator?.locks?.request)throw Error('当前浏览器不支持安全保存文件夹，请用最新版 Chrome 或 Edge 打开后下载。');
 const directory=await parent.getDirectoryHandle(base,{create:true});
 let count=0;
 try{
  await fetchDownloadFiles(files,{request,onFile:async({name,bytes})=>{
   await navigator.locks.request('s7-customer-download-directory',async()=>{
    const dot=name.lastIndexOf('.'),stem=dot>0?name.slice(0,dot):name,extension=dot>0?name.slice(dot):'';
    let available=name;
    for(let number=2;;number++){
     try{await directory.getFileHandle(available);}
     catch(error){if(error.name==='NotFoundError')break;if(error.name!=='TypeMismatchError')throw error;}
     available=`${stem} (${number})${extension}`;
    }
    const file=await directory.getFileHandle(available,{create:true}),writable=await file.createWritable();
    try{await writable.write(bytes);await writable.close();}catch(error){await writable.abort().catch(()=>{});throw error;}
   });
   count++;onProgress(count,files.length);
  }});
 }catch(error){throw Error(`文件夹“${directory.name}”已保存 ${count}/${files.length} 张图片：${error.message}`,{cause:error});}
 return {name:directory.name,count,directory};
}

export function createDownloadLocation(owner,{indexedDB=globalThis.indexedDB,pickDirectory=options=>window.showDirectoryPicker(options),pickFile=options=>window.showOpenFilePicker(options)}={}){
 let saved=null;
 function record(mode,value){
  return new Promise((resolve,reject)=>{
   const request=indexedDB.open('s7-download-locations',1);
   request.onupgradeneeded=()=>request.result.createObjectStore('locations');
   request.onerror=()=>reject(request.error);
   request.onblocked=()=>reject(Error('保存位置记录暂时不可用'));
   request.onsuccess=()=>{
    const db=request.result;
    try{
     const transaction=db.transaction('locations',mode),store=transaction.objectStore('locations');
     const result=mode==='readonly'?store.get(owner):store.put(value,owner);
     transaction.oncomplete=()=>{db.close();resolve(result.result);};
     transaction.onabort=transaction.onerror=()=>{db.close();reject(transaction.error||Error('保存位置记录失败'));};
    }catch(error){db.close();reject(error);}
   };
  });
 }
 return {
  get label(){return saved?`${saved.parent.name} / ${saved.directory.name}`:'';},
  async load(){try{saved=await record('readonly')||null;}catch{saved=null;}},
  pickSaveDirectory(){return pickDirectory({mode:'readwrite',id:'customer-task-images',startIn:saved?.parent||'downloads'});},
  async remember(parent,directory){
   saved={parent,directory};
   try{await record('readwrite',saved);return true;}catch{return false;}
  },
  locate(){return pickFile({id:'customer-saved-images',startIn:saved.directory,multiple:false,types:[{description:'已保存图片',accept:{'image/png':['.png'],'image/jpeg':['.jpg','.jpeg'],'image/webp':['.webp']}}]});}
 };
}
