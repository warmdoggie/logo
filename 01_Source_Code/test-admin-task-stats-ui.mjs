import test from 'node:test';
import assert from 'node:assert/strict';
import * as accounts from './public/account-ui.js';

test('统计切换日期与自动刷新读取最新数据，离开页面停止刷新',async()=>{
 const saved=new Map(['document','fetch','setInterval','clearInterval'].map(key=>[key,globalThis[key]]));
 const elements=new Map();
 const main={innerHTML:'',querySelector(selector){if(!elements.has(selector))elements.set(selector,{value:'',textContent:'',innerHTML:'',disabled:false});return elements.get(selector);}};
 let tick,cleared=false,count=1;
 const urls=[];
 try{
  globalThis.document={hidden:false};
  globalThis.fetch=async url=>{urls.push(url);return {ok:true,json:async()=>({accounts:[{username:'alice',customerCount:count,imageCount:count*3}],refreshedAt:'2026-11-23T04:00:00Z'})};};
  globalThis.setInterval=fn=>{tick=fn;return 123;};
  globalThis.clearInterval=id=>{if(id===123)cleared=true;};
  assert.equal(typeof accounts.renderTaskStats,'function');
  await accounts.renderTaskStats(main);
  assert.match(main.querySelector('#task-stats-rows').innerHTML,/alice/);
  assert.match(main.querySelector('#task-stats-rows').innerHTML,/>1</);
  assert.match(main.querySelector('#task-stats-rows').innerHTML,/>3</);
  main.querySelector('#task-stats-date').value='2026-11-22';
  await main.querySelector('#task-stats-date').onchange();
  assert.equal(urls.at(-1),'/api/auth/task-stats?date=2026-11-22');
  count=2;await tick();
  assert.match(main.querySelector('#task-stats-rows').innerHTML,/>2</);
  assert.match(main.querySelector('#task-stats-rows').innerHTML,/>6</);
  const requests=urls.length;document.hidden=true;await tick();assert.equal(urls.length,requests);
  accounts.leaveTaskStats();assert.equal(cleared,true);
 }finally{accounts.leaveTaskStats?.();for(const [key,value]of saved)globalThis[key]=value;}
});
