import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import sharp from 'sharp';
import {userSpace} from './s7-logo-stability/user-space.mjs';
import {processScheduledImage} from './generation-scheduler/images.mjs';
import {createGenerationStorage} from './logo-generation-storage.mjs';
import {createServer} from 'node:http';
import {businessApi} from './generation-scheduler/business-api.mjs';
import {createScheduledGenerations} from './s7-logo-stability/scheduled-generation.mjs';

const missing=path=>assert.rejects(access(path),{code:'ENOENT'});

test('cloud history stores metadata without a local image and reads originals and previews from OSS',async()=>{
 const root=await mkdtemp(join(tmpdir(),'oss-history-')),user={id:'alice'},id=randomUUID();
 const bytes=await sharp({create:{width:20,height:20,channels:4,background:'#123456'}}).png().toBuffer();
 const descriptor={original:'original',preview:'preview'};
 const storage={async publish(recordId,input){assert.equal(recordId,id);assert.deepEqual(input,bytes);return descriptor;},async read(value,preview){assert.deepEqual(value,descriptor);return preview?Buffer.from('preview'):bytes;}};
 const spaces=userSpace(root,{storage});
 try{
  const task=await spaces.createTask(user,{title:'cloud'});
  const record=await spaces.save(user,{recordId:id,taskId:task.id,kind:'本地Logo',images:[{label:'Logo',bytes}]});
  assert.deepEqual(record.images[0].storage,descriptor);
  await missing(join(root,user.id,id,'image-0.png'));
  assert.deepEqual(await spaces.image(user,id,'image-0.png',task.id),bytes);
  assert.deepEqual(await spaces.image(user,id,'image-0.png',task.id,true),Buffer.from('preview'));
  await assert.rejects(spaces.image({id:'bob'},id,'image-0.png',task.id),{status:404});
 }finally{await rm(root,{recursive:true,force:true});}
});

test('upload failure preserves the local image; later OSS synchronization removes original and preview',async()=>{
 const root=await mkdtemp(join(tmpdir(),'oss-retry-')),user={id:'alice'},id=randomUUID();
 const bytes=await sharp({create:{width:20,height:20,channels:4,background:'#123456'}}).png().toBuffer();
 let unavailable=true;const descriptor={original:'original',preview:'preview'};
 const spaces=userSpace(root,{storage:{async publish(){if(unavailable)throw Error('offline');return descriptor;},async verify(value){assert.deepEqual(value,descriptor);}}});
 try{
  const task=await spaces.createTask(user,{title:'retry'}),input={recordId:id,taskId:task.id,kind:'Logo加工',images:[{label:'Logo',bytes}]};
  const first=await spaces.save(user,input);assert.equal(first.images[0].storage,undefined);
  assert.deepEqual(await readFile(join(root,user.id,id,'image-0.png')),bytes);
  await writeFile(join(root,user.id,id,'preview-v1-image-0.webp'),'old preview');
  unavailable=false;const saved=await spaces.save(user,input);
  assert.deepEqual(saved.images[0].storage,descriptor);
  await missing(join(root,user.id,id,'image-0.png'));await missing(join(root,user.id,id,'preview-v1-image-0.webp'));
  assert.equal((await spaces.history(user,task.id)).length,1);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('worker removes its result and downloaded source only after a durable cloud descriptor',async()=>{
 const root=await mkdtemp(join(tmpdir(),'oss-worker-')),id=randomUUID(),source=join(root,id+'.original');
 const bytes=await sharp({create:{width:20,height:20,channels:4,background:'#123456'}}).png().toBuffer();
 const descriptor={original:'original',preview:'preview'};await writeFile(source,bytes);await writeFile(join(root,id+'.png'),bytes);
 try{
  const job={id,lease_token:randomUUID(),params:{batchId:randomUUID()},file_path:source,error_code:'storage_pending'};
  await assert.rejects(processScheduledImage(job,{directory:root,storage:{async publish(){throw Error('offline');}}}),{code:'STORAGE_PENDING'});
  await access(source);await access(join(root,id+'.png'));
  const storage={async publish(){return descriptor;},async verify(value){assert.deepEqual(value,descriptor);}};
  await processScheduledImage(job,{directory:root,storage});
  assert.deepEqual(JSON.parse(await readFile(join(root,id+'.storage.json'),'utf8')),descriptor);
  await missing(source);await missing(join(root,id+'.png'));
  await processScheduledImage({...job,error_code:null},{directory:root,storage});
 }finally{await rm(root,{recursive:true,force:true});}
});

test('generation storage accepts image bytes, verifies cloud reads, and rejects corrupted contents',async()=>{
 const bytes=await sharp({create:{width:20,height:20,channels:4,background:'#123456'}}).png().toBuffer(),objects=new Map();
 const storage=createGenerationStorage({client:async()=>({async put(key,value){objects.set(key,value);},async get(key){return {content:objects.get(key)};},async head(key){assert.ok(objects.has(key));return {res:{status:200}};}})});
 const descriptor=await storage.publish(randomUUID(),bytes);
 assert.equal(descriptor.original.split('/').at(-1),createHash('sha256').update(bytes).digest('hex')+'.png');
 await storage.verify(descriptor);assert.deepEqual(await storage.read(descriptor),bytes);
 objects.set(descriptor.original,Buffer.from('corrupted'));
 await assert.rejects(storage.read(descriptor),/checksum/i);
});

test('scheduler projection needs no result download after upload, and the result API reads OSS after eviction',async()=>{
 const root=await mkdtemp(join(tmpdir(),'oss-projection-')),user={id:'alice'},jobId=randomUUID(),batchId=randomUUID();
 const bytes=Buffer.from('cloud original'),descriptor={original:'original',preview:'preview'};
 const storage={async read(value){assert.deepEqual(value,descriptor);return bytes;},async url(){return 'https://example.test/original';}};
 const spaces=userSpace(join(root,'spaces'),{storage}),task=await spaces.createTask(user,{title:'cloud only'});
 const job={id:jobId,user_id:user.id,status:'SUCCEEDED',params:{batchId,key:'BLACK'}};
 const batch={id:batchId,user_id:user.id,status:'READY',created_at:new Date().toISOString(),descriptor:{taskId:task.id,generation:{id:batchId,model:'local',createdAt:new Date().toISOString()},items:[{key:'BLACK',version:'BLACK',label:'BLACK'}]},jobs:[job]};
 const store={async get(owner,id){return owner===user.id&&id===jobId?job:null;},async batch(owner,id){return owner===user.id&&id===batchId?batch:null;},async latestBatch(){return {id:batchId};},async acknowledgeBatch(){}};
 let resultReads=0;const server=createServer(async(req,res)=>{try{if(req.url.endsWith('/result'))resultReads++;if(!await businessApi(req,res,{store,user:req.headers['x-user-id'],directory:root,enabled:false,generationStorage:storage,send(res,status,value){res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));}})){res.writeHead(404);res.end();}}catch(error){res.writeHead(error.status||503);res.end(JSON.stringify({error:error.message}));}});
 try{
  await writeFile(join(root,jobId+'.storage.json'),JSON.stringify(descriptor));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url='http://127.0.0.1:'+server.address().port;
  const service=createScheduledGenerations({spaces,url,token:'x'.repeat(48),autoStart:false});
  const projected=await service.read(user,task.id);assert.equal(projected.status,'complete');assert.equal(resultReads,0);
  await missing(join(root,'spaces',user.id,jobId,'image-0.png'));
  const response=await fetch(url+'/v1/jobs/'+jobId+'/result',{headers:{'X-User-ID':user.id}});
  assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
  assert.equal((await fetch(url+'/v1/jobs/'+jobId+'/result',{headers:{'X-User-ID':'bob'}})).status,404);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true});}
});

test('historical cleanup uploads auxiliary images, evicts verified copies, and retains unverifiable results',async()=>{
 const {cleanupLocalCopies}=await import('./logo-local-copies.mjs');
 const root=await mkdtemp(join(tmpdir(),'oss-cleanup-')),user={id:'alice'},jobId=randomUUID();
 const bytes=await sharp({create:{width:20,height:20,channels:4,background:'#123456'}}).png().toBuffer(),hash=createHash('sha256').update(bytes).digest('hex');
 const descriptor={original:'s7-logo/generations/v1/'+jobId+'/'+hash+'.png',preview:'s7-logo/generations/v1/'+jobId+'/'+hash+'.webp'};
 const spaces=userSpace(join(root,'spaces')),task=await spaces.createTask(user,{title:'old'});
 const record=await spaces.save(user,{taskId:task.id,kind:'本地Logo',images:[{label:'Logo',bytes}]});
 let unavailable=true;const storage={async publish(){return descriptor;},async verify(){if(unavailable)throw Error('cloud unavailable');}};
 try{
  await writeFile(join(root,jobId+'.png'),bytes);await writeFile(join(root,jobId+'.storage.json'),JSON.stringify(descriptor));
  await cleanupLocalCopies({spaceDir:join(root,'spaces'),directory:root,storage,completedIds:[jobId]});
  await access(join(root,jobId+'.png'));
  unavailable=false;await cleanupLocalCopies({spaceDir:join(root,'spaces'),directory:root,storage,completedIds:[jobId]});
  await missing(join(root,jobId+'.png'));await missing(join(root,'spaces',user.id,record.id,'image-0.png'));
  assert.deepEqual((await spaces.history(user,task.id))[0].images[0].storage,descriptor);
  await writeFile(join(root,jobId+'.png'),'unexpected file');
  await cleanupLocalCopies({spaceDir:join(root,'spaces'),directory:root,storage,completedIds:[jobId]});
  assert.equal(await readFile(join(root,jobId+'.png'),'utf8'),'unexpected file');
 }finally{await rm(root,{recursive:true,force:true});}
});
