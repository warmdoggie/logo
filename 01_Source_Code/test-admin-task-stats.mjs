import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm,mkdir,writeFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';

test('每日任务统计仅管理员可读，拒绝无效日期，返回账号数量而非私有任务内容',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'admin-task-stats-'));
 const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PORT:'0',HOST:'127.0.0.1',APP_ALLOWED_HOSTS:'127.0.0.1',APP_DATA_DIR:dir,S7_SPACE_DIR:join(dir,'user-spaces'),APP_NO_SEED:'1',APP_MULTI_USER:'1',APP_PUBLIC_ORIGIN:''},stdio:['ignore','pipe','pipe']});
 try{
  const base=await new Promise((resolve,reject)=>{let output='';child.stdout.on('data',chunk=>{output+=chunk;const match=output.match(/http:\/\/127\.0\.0\.1:\d+/);if(match)resolve(match[0]);});child.once('error',reject);child.once('exit',code=>reject(Error('startup '+code)));setTimeout(()=>reject(Error('startup timeout')),10000).unref();});
  const call=(path,cookie='',body)=>fetch(base+path,{method:body===undefined?'GET':'POST',headers:{cookie,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const login=async(username,password)=>(await call('/api/auth/login','',{username,password})).headers.get('set-cookie').split(';')[0];
  const password=(await readFile(join(dir,'workspace-admin.txt'),'utf8')).match(/密码：([^\r\n]+)/)[1];
  const admin=await login('admin',password);
  const aliceUser=await(await call('/api/auth/users',admin,{username:'alice',password:'Alice-pass-123'})).json();
  const alice=await login('alice','Alice-pass-123');
  const path='/api/auth/task-stats?date=2026-11-23';
  assert.equal((await call(path)).status,401);
  assert.equal((await call(path,alice)).status,403);
  const response=await call(path,admin);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const result=await response.json();
  assert.equal(result.date,'2026-11-23');
  assert.deepEqual(result.accounts,[{username:'admin',customerCount:0,imageCount:0},{username:'alice',customerCount:0,imageCount:0}]);
  const root=join(dir,'user-spaces',aliceUser.id);
  async function record(taskId,createdAt,imageCount){const folder=join(root,randomUUID());await mkdir(folder,{recursive:true});await writeFile(join(folder,'record.json'),JSON.stringify({taskId,createdAt,images:Array.from({length:imageCount},()=>({name:'no-image-on-disk.png'}))}));}
  await record('customer-a','2026-11-22T16:00:00.000Z',2);
  await record('customer-a','2026-11-23T15:59:59.999Z',1);
  await record('customer-b','2026-11-23T03:00:00.000Z',3);
  await record('customer-c','2026-11-22T15:59:59.999Z',7);
  await record('customer-d','2026-11-23T16:00:00.000Z',8);
  await record(null,'2026-11-23T04:00:00.000Z',5);
  await record('empty','2026-11-23T05:00:00.000Z',0);
  const before=await readdir(root,{recursive:true});
  const stats=await(await call(path,admin)).json();
  assert.deepEqual(stats.accounts.find(account=>account.username==='alice'),{username:'alice',customerCount:2,imageCount:6});
  assert.deepEqual(await readdir(root,{recursive:true}),before,'统计不能写文件或生成缩略图');
  await record('customer-b','2026-11-23T06:00:00.000Z',2);
  const fresh=await(await call(path,admin)).json();
  assert.deepEqual(fresh.accounts.find(account=>account.username==='alice'),{username:'alice',customerCount:2,imageCount:8});
  for(const date of ['2026-02-30','2026-13-01','23-11-2026',''])assert.equal((await call('/api/auth/task-stats?date='+date,admin)).status,400);
 }finally{if(child.exitCode===null){const done=once(child,'exit');child.kill();await done;}await rm(dir,{recursive:true,force:true});}
});
