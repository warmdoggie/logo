import {readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';

export async function dailyTaskStats(spaceDir,accounts,date){
 const start=Date.parse(`${date}T00:00:00+08:00`);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!Number.isFinite(start)||new Date(start+8*3600000).toISOString().slice(0,10)!==date)throw Object.assign(Error('请选择有效日期'),{status:400});
 const end=start+86400000,rows=[];
 for(const account of accounts){
  const folder=join(spaceDir,account.id),customers=new Set();let imageCount=0,names;
  try{names=await readdir(folder);}catch(error){if(error.code!=='ENOENT')throw error;names=[];}
  for(const name of names){
   if(!/^[a-f0-9-]{36}$/.test(name))continue;
   let record;
   try{record=JSON.parse(await readFile(join(folder,name,'record.json'),'utf8'));}catch(error){if(error.code==='ENOENT')continue;throw error;}
   const created=Date.parse(record.createdAt);
   if(!record.taskId||!(created>=start&&created<end)||!record.images?.length)continue;
   customers.add(record.taskId);imageCount+=record.images.length;
  }
  rows.push({username:account.username,customerCount:customers.size,imageCount});
 }
 return {date,accounts:rows,refreshedAt:new Date().toISOString()};
}
