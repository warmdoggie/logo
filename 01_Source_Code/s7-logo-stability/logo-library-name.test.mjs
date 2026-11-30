import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {saveLogo,loadSavedLogo} from './saved-logo.mjs';

const source=await readFile(new URL('./demo.js',import.meta.url),'utf8');
function workspace(request=async(_url,options)=>Response.json({id:'library-a',name:JSON.parse(options.body).name})){
 const a={id:'a',libraryId:'library-a',name:'客户－Logo 1－透明底.png',sourceName:'original.png'},b={id:'b',libraryId:'library-b',name:'客户－Logo 2－透明底.png'},calls=[],values=new Map();
 const c=vm.createContext({taskLogos:[a,b],loadedTaskLogoId:'a',logoLibraryItems:[{id:'library-a',name:a.name},{id:'library-b',name:b.name}],logoNameEditor:{hidden:true},logoLibraryNameInput:{value:'',dataset:{}},saveLogoNameButton:{},logoLibraryNameStatus:{dataset:{}},logoNameSaving:false,logoSelectionBusy:false,logoDecoding:false,logoImportBusy:false,generationBusy:false,generationSubmitting:false,multiPackageBusy:false,copyingProductPreset:false,
 currentTaskId:'task',logoStorage:{getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)},saveLogo,loadSavedLogo,
 fetch:async(url,options)=>{calls.push({url,...options});return request(url,options);},logoLibraryPath:path=>'http://workspace'+path,
 document:{querySelector:()=>({textContent:''})},renderLogoLibrary(){},renderMultiProductResults(){},updateGenerateButton(){c.renderLogoNameEditor();},taskDraft:{schedule(){},async flush(){}},
 });
 const start=source.indexOf('function renderLogoNameEditor(){');assert.ok(start>=0,'需要展示并编辑关联库名称');
 vm.runInContext(source.slice(start,source.indexOf('async function processSelectedLogo(){',start)),c);
 return {c,a,b,calls};
}

test('展示实际库名称，切换后新上传的第二张 Logo 也能编辑并保存',()=>{
 const {c,a,b}=workspace();c.renderLogoNameEditor();assert.equal(c.logoLibraryNameInput.value,a.name);assert.equal(c.logoNameEditor.hidden,false);
 c.loadedTaskLogoId='b';c.renderLogoNameEditor();assert.equal(c.logoLibraryNameInput.value,b.name);
 delete b.libraryId;c.renderLogoNameEditor();assert.equal(c.logoLibraryNameInput.disabled,false);assert.equal(c.saveLogoNameButton.disabled,false);
});

test('新上传的第二张改名先入库，后续修改同一记录，不影响其他未入库图片',async()=>{
 const {c,a,b,calls}=workspace(async(_url,options)=>Response.json({id:'new-library',name:JSON.parse(options.body).name}));
 delete b.libraryId;b.logoImage='second-png';c.taskLogos.push({id:'third',name:'third.png'});c.loadedTaskLogoId='b';c.renderLogoNameEditor();
 c.logoLibraryNameInput.value='HECI';await c.saveLogoNameButton.onclick();
 assert.equal(calls.length,1);assert.equal(calls[0].method,'POST');assert.equal(calls[0].url,'/api/save-logo');
 assert.deepEqual(JSON.parse(calls[0].body),{taskId:'task',logoImage:'second-png',name:'HECI',aiRefined:false});
 assert.equal(b.libraryId,'new-library');assert.equal(b.name,'HECI');assert.equal(c.logoLibraryItems.find(item=>item.id===b.libraryId).name,'HECI');
 assert.equal(a.name,'客户－Logo 1－透明底.png');assert.equal(c.taskLogos[2].name,'third.png');assert.equal(c.taskLogos[2].libraryId,undefined);
 c.logoLibraryNameInput.value='HECI 新名称';await c.saveLogoNameButton.onclick();
 assert.equal(calls[1].method,'PATCH');assert.equal(calls[1].url,'http://workspace/api/logo-library/new-library');assert.equal(b.name,'HECI 新名称');
});

test('新上传图片入库失败仍可重试，不产生错误的库关联',async()=>{
 const {c,b,calls}=workspace(async()=>Response.json({error:'入库失败'},{status:503}));delete b.libraryId;b.logoImage='png';c.loadedTaskLogoId='b';c.renderLogoNameEditor();
 c.logoLibraryNameInput.value='HECI';await c.saveLogoNameButton.onclick();
 assert.equal(calls.length,1);assert.equal(b.libraryId,undefined);assert.equal(c.logoLibraryNameInput.value,'HECI');assert.equal(c.logoLibraryNameInput.disabled,false);assert.match(c.logoLibraryNameStatus.textContent,/入库失败/);
});

test('保存名称同步库接口、当前任务和缓存，不改变其他 Logo 和原始名称',async()=>{
 const {c,a,b,calls}=workspace();saveLogo(c.logoStorage,{data:'png',name:a.name,libraryId:a.libraryId,sourceName:a.sourceName});c.renderLogoNameEditor();
 c.logoLibraryNameInput.value='新客户 Logo.png';await c.saveLogoNameButton.onclick();
 assert.equal(calls[0].url,'http://workspace/api/logo-library/library-a');assert.equal(calls[0].method,'PATCH');assert.equal(JSON.parse(calls[0].body).name,'新客户 Logo.png');
 assert.equal(a.name,'新客户 Logo.png');assert.equal(a.sourceName,'original.png');assert.equal(b.name,'客户－Logo 2－透明底.png');
 assert.equal(c.logoLibraryItems[0].name,a.name);assert.equal(loadSavedLogo(c.logoStorage).name,a.name);assert.match(c.logoLibraryNameStatus.textContent,/已同步/);
});

test('保存失败保留旧名称和输入内容，空名称不发送请求',async()=>{
 const {c,a,calls}=workspace(async()=>Response.json({error:'Logo 不存在'},{status:404}));c.renderLogoNameEditor();const old=a.name;
 c.logoLibraryNameInput.value='  ';await c.saveLogoNameButton.onclick();assert.equal(calls.length,0);
 c.logoLibraryNameInput.value='想改的名字';await c.saveLogoNameButton.onclick();assert.equal(a.name,old);assert.equal(c.logoLibraryNameInput.value,'想改的名字');assert.match(c.logoLibraryNameStatus.textContent,/Logo 不存在/);assert.equal(c.logoNameSaving,false);
});

test('保存期间切换 Logo 不会改错另一条库记录或覆盖其输入',async()=>{
 let release;const {c,a,b}=workspace(()=>new Promise(resolve=>release=resolve));c.renderLogoNameEditor();c.logoLibraryNameInput.value='第一张新名称';
 const pending=c.saveLogoNameButton.onclick();c.loadedTaskLogoId='b';c.renderLogoNameEditor();release(Response.json({id:a.libraryId,name:'第一张新名称'}));await pending;
 assert.equal(a.name,'第一张新名称');assert.equal(b.name,'客户－Logo 2－透明底.png');assert.equal(c.logoLibraryNameInput.value,b.name);
});

test('从库刷新名称时恢复已有库关联，未入库图片不会按名称误关联',()=>{
 const {c,a,b}=workspace();delete b.libraryId;b.id='library-b';
 c.taskLogos.push({id:'upload',name:'库中的新名称'});
 c.syncLogoLibraryNames([{id:'library-a',name:'库中的新名称'},{id:'library-b',name:'第二张新名称'}]);
 assert.equal(a.name,'库中的新名称');assert.equal(b.name,'第二张新名称');assert.equal(b.libraryId,'library-b');assert.equal(c.taskLogos[2].libraryId,undefined);
 c.renderLogoNameEditor();assert.equal(c.logoLibraryNameInput.value,'库中的新名称');
});

test('旧处理结果恢复库编号后解除灰色禁用并保存草稿',async()=>{
 const {c,a}=workspace(async()=>Response.json({links:[{logoId:'a',libraryId:'recovered',name:'原库名称.png'}]}));
 delete a.libraryId;a.localProcessed=true;c.currentTaskId='task';c.s7User={id:'alice'};let scheduled=0;c.taskDraft.schedule=()=>scheduled++;
 c.renderLogoNameEditor();assert.equal(c.logoLibraryNameInput.disabled,false);
 await c.restoreLogoLibraryLinks();c.renderLogoNameEditor();
 assert.equal(a.libraryId,'recovered');assert.equal(c.logoLibraryNameInput.value,'原库名称.png');assert.equal(c.logoLibraryNameInput.disabled,false);assert.equal(scheduled,1);
});
