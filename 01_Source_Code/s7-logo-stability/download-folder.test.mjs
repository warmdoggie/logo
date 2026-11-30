import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readdir,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';

let folder;
try{folder=await import('./download-folder.mjs');}catch(error){if(error.code!=='ERR_MODULE_NOT_FOUND')throw error;}
async function fixture(t){
 const path=await mkdtemp(join(tmpdir(),'s7-folder-download-'));t.after(()=>rm(path,{recursive:true,force:true}));
 function directory(path){return {name:path.split(/[\\/]/).at(-1),async getDirectoryHandle(name,{create=false}={}){const target=join(path,name);try{if(!(await stat(target)).isDirectory())throw new DOMException('File exists','TypeMismatchError');}catch(error){if(error.code!=='ENOENT')throw error;if(!create)throw new DOMException('Missing','NotFoundError');await mkdir(target,{recursive:true});}return directory(target);},async getFileHandle(name,{create=false}={}){const target=join(path,name);try{if(!(await stat(target)).isFile())throw new DOMException('Directory exists','TypeMismatchError');}catch(error){if(error.code!=='ENOENT')throw error;if(!create)throw new DOMException('Missing','NotFoundError');await writeFile(target,'');}return {async createWritable(){let bytes;return {async write(value){bytes=value;},async close(){await writeFile(target,bytes);},async abort(){}};}};}};}
 return {path,parent:directory(path)};
}
const files=[{url:'/original',name:'1-L0048 · ORIGINAL.png'},{url:'/black',name:'2-L0049 · BLACK.png'}];
const request=async url=>new Response(url==='/original'?'first original PNG':'second original PNG');

test('所选图片按原文件名和字节直接保存到客户文件夹，不生成 ZIP',async t=>{
 assert.equal(typeof folder?.saveDownloadFolder,'function');const {path,parent}=await fixture(t),progress=[];
 const result=await folder.saveDownloadFolder(parent,'上海客户',files,{request,onProgress:(done,total)=>progress.push([done,total])});
 assert.equal(result.name,'上海客户');assert.equal(result.count,2);
 assert.equal(result.directory.name,'上海客户');
 assert.deepEqual((await readdir(join(path,'上海客户'))).sort(),files.map(file=>file.name).sort());
 assert.equal(await readFile(join(path,'上海客户',files[0].name),'utf8'),'first original PNG');
 assert.equal(await readFile(join(path,'上海客户',files[1].name),'utf8'),'second original PNG');
 assert.deepEqual(progress,[[1,2],[2,2]]);
});

function locationDatabase(){
 const records=new Map();let failure=false;
 return {fail(){failure=true;},open(){
  const request={};
  queueMicrotask(()=>{
   if(failure){request.error=Error('storage unavailable');request.onerror();return;}
   const db={createObjectStore(){},close(){},transaction(){
    const transaction={objectStore:()=>({get(key){const result={result:records.get(key)};queueMicrotask(()=>transaction.oncomplete());return result;},put(value,key){records.set(key,structuredClone(value));queueMicrotask(()=>transaction.oncomplete());return {result:key};}})};
    return transaction;
   }};
   request.result=db;request.onupgradeneeded();request.onsuccess();
  });return request;
 }};
}

test('刷新后恢复保存目录，定位客户文件夹，下一次保存仍从原父目录开始',async()=>{
 assert.equal(typeof folder.createDownloadLocation,'function');
 const indexedDB=locationDatabase(),picks=[],parent={name:'测试'},directory={name:'客户x (2)'};
 const options={indexedDB,pickDirectory:options=>{picks.push({kind:'directory',...options});return Promise.resolve(parent);},pickFile:options=>{picks.push({kind:'file',...options});return Promise.resolve([]);}};
 const first=folder.createDownloadLocation('alice',options);await first.load();assert.equal(first.label,'');
 await first.pickSaveDirectory();assert.equal(picks[0].startIn,'downloads');
 assert.equal(await first.remember(parent,directory),true);
 const refreshed=folder.createDownloadLocation('alice',options);await refreshed.load();
 assert.equal(refreshed.label,'测试 / 客户x (2)');
 await refreshed.locate();assert.deepEqual(picks[1].startIn,directory);assert.equal(picks[1].kind,'file');assert.deepEqual(picks[1].types,[{description:'已保存图片',accept:{'image/png':['.png'],'image/jpeg':['.jpg','.jpeg'],'image/webp':['.webp']}}]);
 await refreshed.pickSaveDirectory();assert.deepEqual(picks[2].startIn,parent);assert.equal(picks[2].mode,'readwrite');
 const bob=folder.createDownloadLocation('bob',options);await bob.load();assert.equal(bob.label,'');
});

test('浏览器存储失败不影响当前页面定位，取消定位不改变保存记录',async()=>{
 assert.equal(typeof folder.createDownloadLocation,'function');
 const indexedDB=locationDatabase();indexedDB.fail();
 const location=folder.createDownloadLocation('alice',{indexedDB,pickFile:()=>Promise.reject(new DOMException('cancel','AbortError'))});
 await location.load();assert.equal(location.label,'');
 assert.equal(await location.remember({name:'测试'},{name:'客户x'}),false);
 await assert.rejects(location.locate(),{name:'AbortError'});assert.equal(location.label,'测试 / 客户x');
});

test('客户后续新增方案保存到原文件夹并保留已有图片',async t=>{
 assert.equal(typeof folder?.saveDownloadFolder,'function');const {path,parent}=await fixture(t);
 await folder.saveDownloadFolder(parent,'客户',[files[0]],{request});
 assert.equal((await folder.saveDownloadFolder(parent,'客户',[files[1]],{request})).name,'客户');
 assert.deepEqual(await readdir(path),['客户']);
 assert.equal(await readFile(join(path,'客户',files[0].name),'utf8'),'first original PNG');
 assert.equal(await readFile(join(path,'客户',files[1].name),'utf8'),'second original PNG');
});

test('图片重名时只给图片加序号，保留已有文件及目录',async t=>{
 const {path,parent}=await fixture(t);
 await mkdir(join(path,'客户','方案 (2).png'),{recursive:true});
 await writeFile(join(path,'客户','方案.png'),'old');
 const result=await folder.saveDownloadFolder(parent,'客户',[{url:'/original',name:'方案.png'},{url:'/black',name:'方案 (3).png'}],{request});
 assert.equal(result.name,'客户');assert.deepEqual(await readdir(path),['客户']);
 assert.equal(await readFile(join(path,'客户','方案.png'),'utf8'),'old');
 assert.equal((await stat(join(path,'客户','方案 (2).png'))).isDirectory(),true);
 const saved=await readdir(join(path,'客户'));
 assert.equal(saved.length,4);
 assert.deepEqual((await Promise.all(saved.filter(name=>!['方案.png','方案 (2).png'].includes(name)).map(name=>readFile(join(path,'客户',name),'utf8')))).sort(),['first original PNG','second original PNG']);
});

test('客户目录名被普通文件占用时提示失败，不创建序号文件夹',async t=>{
 const {path,parent}=await fixture(t);await writeFile(join(path,'客户'),'occupied');
 await assert.rejects(folder.saveDownloadFolder(parent,'客户',files,{request}),{name:'TypeMismatchError'});
 assert.deepEqual(await readdir(path),['客户']);assert.equal(await readFile(join(path,'客户'),'utf8'),'occupied');
});

test('同时保存同名客户时共用目录，不覆盖另一页面的图片',async t=>{
 assert.equal(typeof folder?.saveDownloadFolder,'function');const {path,parent}=await fixture(t);
 const [a,b]=await Promise.all(['first','second'].map(bytes=>folder.saveDownloadFolder(parent,'客户',[files[0]],{request:async()=>new Response(bytes)})));
 assert.equal(a.name,'客户');assert.equal(b.name,'客户');assert.deepEqual(await readdir(path),['客户']);
 const saved=await readdir(join(path,'客户'));
 assert.deepEqual(saved.sort(),['1-L0048 · ORIGINAL (2).png','1-L0048 · ORIGINAL.png']);
 assert.deepEqual((await Promise.all(saved.map(name=>readFile(join(path,'客户',name),'utf8')))).sort(),['first','second']);
});

test('危险或重复文件名在创建文件夹及读取图片前拒绝',async t=>{
 assert.equal(typeof folder?.saveDownloadFolder,'function');const {path,parent}=await fixture(t);let reads=0;
 for(const invalid of [[{url:'/a',name:'../outside.png'}],[files[0],files[0]],[]])await assert.rejects(folder.saveDownloadFolder(parent,'客户',invalid,{request:async()=>{reads++;return new Response('');}}));
 assert.deepEqual(await readdir(path),[]);assert.equal(reads,0);
});

test('图片失败时等待其他写入结束，明确保留的部分图片数量和目录',async t=>{
 assert.equal(typeof folder?.saveDownloadFolder,'function');const {path,parent}=await fixture(t);
 await assert.rejects(folder.saveDownloadFolder(parent,'客户',files,{request:async url=>url==='/original'?new Response('saved'):new Response('',{status:503})}),/客户.*\d.*2/);
 const before=await readdir(join(path,'客户'));await new Promise(resolve=>setTimeout(resolve,20));assert.deepEqual(await readdir(join(path,'客户')),before);
});

test('下载点击先选择目录再保存草稿及读取清单，取消时不发起下载',async()=>{
 const source=await readFile(new URL('./demo.js',import.meta.url),'utf8'),events=[],button={},picked={name:'downloads'},downloadStatus={hidden:true,dataset:{}};
 const c=vm.createContext({downloadSelectedButton:button,downloadStatus,selectedDownloadOutputs:()=>[{dataUrl:'/s7/api/image.png'}],downloadSelection:{},taskDownloadOutputs:()=>[],downloadingSelected:false,updateDownloadSelection(){},window:{showDirectoryPicker:()=>{events.push('picker');return Promise.resolve(picked);}},taskDraft:{flush:async()=>events.push('flush')},currentTaskId:'task',s7User:{id:'alice'},fetch:async()=>{events.push('manifest');return {ok:true,json:async()=>({folderName:'客户',files})};},saveDownloadFolder:async(parent,name,images)=>{assert.equal(parent,picked);assert.equal(name,'客户');assert.deepEqual(images,files);events.push('save');return {name:'客户',count:2,directory:{name:'客户'}};},downloadLocation:{pickSaveDirectory(){return c.window.showDirectoryPicker();},async remember(parent,directory){assert.equal(parent,picked);assert.equal(directory.name,'客户');events.push('remember');return true;}},renderDownloadLocation(){events.push('location-ui');},openSavedFolderButton:{},setStatus(){},multiPackageProducts:[]});
 vm.runInContext(source.slice(source.indexOf('downloadSelectedButton.onclick='),source.indexOf('function updateSchemeSelection(')),c);
 await button.onclick();assert.deepEqual(events,['picker','flush','manifest','save','remember','location-ui']);assert.equal(c.downloadingSelected,false);
 events.length=0;c.window.showDirectoryPicker=()=>{events.push('picker');return Promise.reject(new DOMException('cancel','AbortError'));};
 await button.onclick();assert.deepEqual(events,['picker']);assert.equal(c.downloadingSelected,false);assert.equal(downloadStatus.hidden,false);assert.match(downloadStatus.textContent,/已取消/);
 events.length=0;c.saveDownloadFolder=async()=>{events.push('failed-save');throw Error('图片写入失败');};c.window.showDirectoryPicker=async()=>{events.push('picker');return picked;};
 await button.onclick();assert.deepEqual(events,['picker','flush','manifest','failed-save']);assert.equal(downloadStatus.dataset.error,'true');
});

test('定位按钮只定位已有目录，取消不报错，失效时提示重新选择且恢复按钮',async()=>{
 const source=await readFile(new URL('./demo.js',import.meta.url),'utf8'),button={},downloadStatus={hidden:true,dataset:{}};
 let located=0;
 const c=vm.createContext({openSavedFolderButton:button,downloadStatus,downloadLocation:{async locate(){located++;throw new DOMException('cancel','AbortError');}}});
 vm.runInContext(source.slice(source.indexOf('openSavedFolderButton.onclick='),source.indexOf('function updateSchemeSelection(')),c);
 await button.onclick();assert.equal(located,1);assert.equal(downloadStatus.hidden,true);assert.equal(button.disabled,false);
 c.downloadLocation.locate=async()=>{throw new DOMException('missing','NotFoundError');};
 await button.onclick();assert.equal(downloadStatus.hidden,false);assert.equal(downloadStatus.dataset.error,'true');assert.match(downloadStatus.textContent,/重新选择/);assert.equal(button.disabled,false);
});

test('从保存文件窗口选择图片后仅打开本地预览，不重新保存或上传',async()=>{
 const source=await readFile(new URL('./demo.js',import.meta.url),'utf8'),button={},downloadStatus={hidden:true,dataset:{}},preview=[],file=new Blob(['hello'],{type:'image/png'});
 const c=vm.createContext({openSavedFolderButton:button,downloadStatus,downloadLocation:{async locate(){return [{name:'客户效果.png',async getFile(){return file;}}];}},fileData:async value=>{assert.equal(value,file);return {dataUrl:'data:image/png;base64,aGVsbG8='};},openImagePreview:async(...args)=>preview.push(args)});
 vm.runInContext(source.slice(source.indexOf('openSavedFolderButton.onclick='),source.indexOf('function updateSchemeSelection(')),c);
 await button.onclick();assert.deepEqual(preview,[['客户效果.png','data:image/png;base64,aGVsbG8=']]);assert.equal(downloadStatus.hidden,true);assert.equal(button.disabled,false);
});
