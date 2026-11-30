import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,stat,chmod,chown} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {userSpace} from './s7-logo-stability/user-space.mjs';
import {cleanupLocalCopies} from './logo-local-copies.mjs';

for(const differentOwner of [false,true])test('OSS cleanup preserves history file permissions'+(differentOwner?' across service identities':''),{skip:process.platform==='win32'||differentOwner&&process.getuid()!==0},async()=>{
 const root=await mkdtemp(join(tmpdir(),'history-permissions-')),user={id:'alice'},spaces=userSpace(root);
 let previousMask;
 try{
  const record=await spaces.save(user,{kind:'Logo加工',images:[{label:'Logo',bytes:Buffer.from('logo')}]});
  const file=join(root,user.id,record.id,'record.json');
  if(differentOwner)await chown(file,65534,65534);
  await chmod(file,0o640);const before=await stat(file);
  previousMask=process.umask(0o077);
  const descriptor={original:'original',preview:'preview'},storage={async publish(){return descriptor;},async verify(){}};
  const report=await cleanupLocalCopies({spaceDir:root,directory:root,storage,completedIds:[]});
  const after=await stat(file);
  assert.deepEqual({uid:after.uid,gid:after.gid,mode:after.mode&0o777},{uid:before.uid,gid:before.gid,mode:0o640});
  assert.equal(report.uploadedImages,1);assert.equal(report.removedFiles,1);
  assert.deepEqual((await spaces.history(user))[0].images[0].storage,descriptor);
 }finally{if(previousMask!==undefined)process.umask(previousMask);await rm(root,{recursive:true,force:true});}
});
