import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import sharp from 'sharp';
import {createDemoServer} from './demo-server.mjs';

async function workspace(t,{failOriginal=false}={}){
 const dir=await mkdtemp(join(tmpdir(),'s7-logo-names-')),saved=[];
 const png=await sharp({create:{width:64,height:32,channels:4,background:{r:80,g:40,b:20,alpha:1}}}).extend({top:8,bottom:8,left:8,right:8,background:{r:0,g:0,b:0,alpha:0}}).png().toBuffer();
 const server=createDemoServer({spaceDir:dir,authenticate:async req=>({id:req.headers.cookie||'alice'}),aiProcessor:async()=>png,saveLogoToLibrary:async(_req,bytes,name)=>{if(failOriginal&&name.endsWith('-原图.png'))throw Error('存储暂不可用');const item={id:String(saved.length+1),name,bytes};saved.push(item);return {id:item.id,name};}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));assert.ok(resolve(dir).startsWith(resolve(tmpdir())+sep));await rm(dir,{recursive:true,force:true});});
 const call=(path,input,method='POST',cookie='alice')=>fetch(`http://127.0.0.1:${server.address().port}${path}`,{method,headers:{'content-type':'application/json',cookie},body:JSON.stringify(input)});
 const task=await(await call('/api/my-space/tasks',{title:'张三客户'})).json();
 const process=async(input={},path='/api/process-logo')=>{const response=await call(path,{taskId:task.id,logoImage:png.toString('base64'),targetColor:'original',preserveDetails:true,...input});assert.equal(response.status,200,await response.clone().text());return response.json();};
 return {call,task,process,saved,png};
}

test('两种处理仅按客户名称保存原图和透明底，不包含上传文件名',async t=>{
 const {process,saved}=await workspace(t);
 await process({logoName:'BLUSH.png'});
 await process({logoName:'BLUSH（透明底）（AI精细化）.png'},'/api/ai-process-logo');
 assert.deepEqual(saved.map(item=>item.name),['张三客户-原图.png','张三客户-透明底.png','张三客户-原图.png','张三客户-透明底.png']);
});

test('多 Logo 同名图片按序号区分，没有名称时仍可识别',async t=>{
 const {process,saved}=await workspace(t);
 await process({logoName:'BLUSH.png',logoIndex:1});
 await process({logoName:'BLUSH.png',logoIndex:2});
 await process({logoIndex:3},'/api/ai-process-logo');
 assert.deepEqual(saved.map(item=>item.name),['张三客户-Logo1-原图.png','张三客户-Logo1-透明底.png','张三客户-Logo2-原图.png','张三客户-Logo2-透明底.png','张三客户-Logo3-原图.png','张三客户-Logo3-透明底.png']);
});

test('任务改名后使用最新名称，清理文件名中的路径字符',async t=>{
 const {call,task,process,saved}=await workspace(t);
 const updated=await call(`/api/my-space/tasks/${task.id}`,{revision:task.revision,title:'新客户/华东'},'PUT');assert.equal(updated.status,200);
 await process({logoName:'品牌:一.png',taskTitle:'过时任务名'});
 assert.equal(saved[0].name,'新客户_华东-原图.png');assert.equal(saved[1].name,'新客户_华东-透明底.png');
});

test('无任务时保留原命名，其他账号不能用此任务处理和入库',async t=>{
 const {call,task,process,saved,png}=await workspace(t);
 await process({taskId:undefined,logoName:'BLUSH.png'});
 assert.equal(saved[0].name,'Logo-原图.png');assert.equal(saved[1].name,'本地加工 Logo（保留主色）.png');
 const denied=await call('/api/process-logo',{taskId:task.id,logoImage:png.toString('base64')},'POST','bob');
 assert.equal(denied.status,404);assert.equal(saved.length,2);
});

test('AI 再处理时原图库保存最初上传图，透明底仍关联处理结果',async t=>{
 const {process,saved}=await workspace(t);
 const original=await sharp({create:{width:100,height:60,channels:4,background:'#abcdef'}}).png().toBuffer();
 const result=await process({originalLogoImage:original.toString('base64')},'/api/ai-process-logo');
 assert.equal(result.originalLogoLibrary.name,'张三客户-原图.png');assert.equal(result.logoLibrary.name,'张三客户-透明底.png');
 assert.deepEqual(await sharp(saved[0].bytes).raw().toBuffer(),await sharp(original).raw().toBuffer());
 assert.deepEqual(saved[1].bytes,Buffer.from(result.dataUrl.split(',')[1],'base64'));
});

test('原图入库失败仍保存透明底，并明确返回原图失败原因',async t=>{
 const {process,saved}=await workspace(t,{failOriginal:true});const result=await process();
 assert.equal(result.originalLogoLibrary,null);assert.equal(result.logoLibrary.name,'张三客户-透明底.png');
 assert.match(result.logoLibraryError,/原图入库失败：存储暂不可用/);assert.equal(saved.length,1);
});

test('未处理 Logo 可按用户输入名称入库，保留图片像素',async t=>{
 const {call,task,png,saved}=await workspace(t);
 const response=await call('/api/save-logo',{taskId:task.id,logoImage:png.toString('base64'),name:' HECI ',aiRefined:false});
 assert.equal(response.status,200,await response.clone().text());assert.deepEqual(await response.json(),{id:'1',name:'HECI'});
 assert.deepEqual(await sharp(saved[0].bytes).raw().toBuffer(),await sharp(png).raw().toBuffer());
});

test('直接入库校验名称与任务归属，失败不新增记录',async t=>{
 const {call,task,png,saved}=await workspace(t),input={taskId:task.id,logoImage:png.toString('base64'),name:'HECI'};
 assert.equal((await call('/api/save-logo',input,'POST','bob')).status,404);
 for(const name of ['', ' ', 'a'.repeat(121)])assert.equal((await call('/api/save-logo',{...input,name})).status,400);
 assert.equal(saved.length,0);
});
