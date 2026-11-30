import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import sharp from 'sharp';
import {createDemoServer} from './demo-server.mjs';
import {userSpace} from './user-space.mjs';

async function workspace(t,entries){
 const dir=await mkdtemp(join(tmpdir(),'s7-legacy-name-')),user={id:'alice'},spaces=userSpace(dir);
 const png=await sharp({create:{width:24,height:12,channels:4,background:'#442211'}}).png().toBuffer();
 const padded=await sharp(png).extend({top:10,bottom:10,left:10,right:10,background:{r:0,g:0,b:0,alpha:0}}).png().toBuffer();
 const task=await spaces.createTask(user,{title:'旧任务'});
 await spaces.updateTask(user,task.id,{revision:0,state:{taskLogos:[{id:'old-logo',name:'旧文件（透明底）.png',logoImage:padded.toString('base64'),localProcessed:true},{id:'raw-upload',name:'旧文件（透明底）.png',logoImage:padded.toString('base64')}]}});
 const server=createDemoServer({spaceDir:dir,authenticate:async req=>({id:req.headers.cookie||'alice'}),logoCatalog:async()=>entries,logoImage:async(_req,id)=>id==='different'?sharp(png).negate({alpha:false}).png().toBuffer():png});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));assert.ok(resolve(dir).startsWith(resolve(tmpdir())+sep));await rm(dir,{recursive:true,force:true});});
 return {request:cookie=>fetch(`http://127.0.0.1:${server.address().port}/api/my-space/tasks/${task.id}/logo-library-links`,{method:'POST',headers:cookie?{cookie}:{}}),spaces,task,user};
}

test('旧任务按相同可见像素恢复库关联，忽略透明留白和同名不同图片',async t=>{
 const {request,spaces,task,user}=await workspace(t,[{id:'different',name:'同名图片'},{id:'match',name:'库中名称.png'}]);
 const response=await request();assert.equal(response.status,200,await response.clone().text());assert.deepEqual(await response.json(),{links:[{logoId:'old-logo',libraryId:'match',name:'库中名称.png'}]});
 assert.equal((await spaces.task(user,task.id)).state.taskLogos[0].libraryId,undefined,'查询不直接写入任务，交给页面草稿串行保存');
 assert.equal((await request('bob')).status,404);
});

test('库内同名同图的历史重复记录恢复到较新的一份',async t=>{
 const {request}=await workspace(t,[{id:'older',name:'本地加工 Logo.png',createdAt:'2026-01-01'},{id:'newer',name:'本地加工 Logo.png',createdAt:'2026-11-23'}]);
 const response=await request();assert.equal(response.status,200,await response.clone().text());assert.deepEqual(await response.json(),{links:[{logoId:'old-logo',libraryId:'newer',name:'本地加工 Logo.png'}]});
});

test('相同图片已有不同名称时不猜测关联',async t=>{
 const {request}=await workspace(t,[{id:'one',name:'客户一'},{id:'two',name:'客户二'}]);
 const response=await request();assert.equal(response.status,200,await response.clone().text());assert.deepEqual(await response.json(),{links:[]});
});
