let currentUser=null;
let stopTaskStats=null;
export function leaveTaskStats(){stopTaskStats?.();stopTaskStats=null;}
export async function renderTaskStats(main){
 leaveTaskStats();
 main.innerHTML='<h1>任务统计</h1><section class="panel account-panel task-stats"><div class="toolbar"><label>日期（北京时间）<input type="date" id="task-stats-date"></label><button class="btn" id="task-stats-refresh">刷新</button></div><p id="task-stats-status" role="status">每 10 秒自动刷新</p><table><thead><tr><th scope="col">账号名称</th><th scope="col">客户数</th><th scope="col">图片数</th></tr></thead><tbody id="task-stats-rows"></tbody></table></section>';
 const date=main.querySelector('#task-stats-date'),button=main.querySelector('#task-stats-refresh'),status=main.querySelector('#task-stats-status'),rows=main.querySelector('#task-stats-rows');
 date.value=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 let controller=null,stopped=false,timer;
 async function refresh(){
  controller?.abort();const requestController=new AbortController();controller=requestController;
  if(!date.value){rows.innerHTML='';status.textContent='请选择日期';button.disabled=false;return;}
  button.disabled=true;
  try{
   const response=await fetch('/api/auth/task-stats?date='+encodeURIComponent(date.value),{cache:'no-store',signal:requestController.signal});
   const result=await response.json();if(stopped||controller!==requestController)return;
   if(!response.ok)throw Error(result.error||'统计读取失败');
   rows.innerHTML=result.accounts.map(account=>`<tr><td>${esc(account.username)}</td><td>${esc(account.customerCount)}</td><td>${esc(account.imageCount)}</td></tr>`).join('');
   status.textContent=`每 10 秒自动刷新 · 已更新 ${new Date(result.refreshedAt).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}`;
  }catch(error){if(!stopped&&controller===requestController&&error.name!=='AbortError'){rows.innerHTML='';status.textContent=error.message+'，可点击刷新重试';}}
  finally{if(!stopped&&controller===requestController)button.disabled=false;}
 }
 stopTaskStats=()=>{stopped=true;controller?.abort();clearInterval(timer);};
 date.onchange=refresh;button.onclick=refresh;
 timer=setInterval(()=>{if(!document.hidden&&!button.disabled)return refresh();},10000);
 await refresh();
}
export function clearWorkspace(){leaveTaskStats();document.querySelector('#main').replaceChildren();document.querySelector('#s7-module-panel')?.remove();}
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const roleName=role=>({ADMIN:'管理员',DESIGNER:'设计师',BUSINESS:'业务员'}[role]);
const roleOptions=selected=>['BUSINESS','DESIGNER'].map(role=>`<option value="${role}"${role===selected?' selected':''}>${roleName(role)}</option>`).join('');
async function request(path,body){const response=await fetch(path,{...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});const value=await response.json();if(!response.ok)throw Error(value.error||'账号操作失败');return value;}
export async function initializeAccounts(){
 const config=await request('/api/auth/config');if(!config.enabled)return null;
 const style=document.createElement('link');style.rel='stylesheet';style.href='/account.css';document.head.append(style);
 document.querySelector('.sidebar').classList.add('has-accounts');document.querySelector('.sidebar-bottom').classList.add('account-status');
 document.querySelector('.sidebar-bottom').innerHTML='<span id="current-user">请先登录</span><small>私有任务与素材 · 共享产品图库</small>';
 try{currentUser=await request('/api/auth/session');}catch{
  document.querySelector('#main').innerHTML='<section class="panel account-panel"><h1 id="account-heading">登录工作空间</h1><p>任务、素材和生成结果按账号隔离，产品图库共享。</p><div class="toolbar"><button type="button" class="btn" id="show-login" aria-pressed="true">登录</button><button type="button" class="btn" id="show-register" aria-pressed="false">注册账号</button></div><p id="account-notice" role="status"></p><form id="account-login"><label>账号<input name="username" autocomplete="username" required></label><label>密码<input name="password" type="password" autocomplete="current-password" required></label><p id="account-error" role="alert"></p><button class="btn primary">登录</button></form><form id="account-register" hidden><p>注册后需管理员审核通过，才能使用工作空间。</p><label>账号<input name="username" minlength="3" maxlength="40" pattern="[a-zA-Z0-9][a-zA-Z0-9_.\\-]{2,39}" autocomplete="username" required><small>3–40 位字母、数字、点、横线或下划线，首位为字母或数字</small></label><label>角色<select name="role" required><option value="">请选择自己的角色</option>'+roleOptions()+'</select><small>业务员仅可给 Logo 上样；设计师可编辑产品图库和母版。</small></label><label>密码<input name="password" type="password" minlength="12" maxlength="200" autocomplete="new-password" required></label><label>确认密码<input name="passwordConfirm" type="password" minlength="12" maxlength="200" autocomplete="new-password" required></label><p id="register-error" role="alert"></p><button class="btn primary">提交注册申请</button></form></section>';
  const loginForm=document.querySelector('#account-login'),registerForm=document.querySelector('#account-register');
  function showRegistration(show){loginForm.hidden=show;registerForm.hidden=!show;document.querySelector('#account-heading').textContent=show?'注册工作空间账号':'登录工作空间';document.querySelector('#show-login').setAttribute('aria-pressed',String(!show));document.querySelector('#show-register').setAttribute('aria-pressed',String(show));}
  document.querySelector('#show-login').onclick=()=>showRegistration(false);document.querySelector('#show-register').onclick=()=>showRegistration(true);
  registerForm.onsubmit=async event=>{event.preventDefault();const values=Object.fromEntries(new FormData(registerForm)),error=document.querySelector('#register-error');error.textContent='';if(values.password!==values.passwordConfirm){error.textContent='两次输入的密码不一致';return;}const button=registerForm.querySelector('button');button.disabled=true;try{await request('/api/auth/register',{username:values.username,password:values.password,role:values.role});registerForm.reset();loginForm.elements.username.value=values.username;loginForm.elements.password.value='';document.querySelector('#account-error').textContent='';document.querySelector('#account-notice').textContent='注册申请已提交，请等待管理员审核通过后登录。';showRegistration(false);}catch(cause){error.textContent=cause.message;}finally{button.disabled=false;}};
  await new Promise(resolve=>{loginForm.onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('button');button.disabled=true;try{currentUser=await request('/api/auth/login',Object.fromEntries(new FormData(form)));resolve();}catch(error){document.querySelector('#account-error').textContent=error.message;}finally{button.disabled=false;}};});
 }
 document.querySelector('#current-user').textContent=`${currentUser.username} · ${roleName(currentUser.role)}`;
 const logout=document.createElement('button');logout.className='btn';logout.textContent='退出登录';logout.onclick=async()=>{clearWorkspace();await request('/api/auth/logout',{});location.reload();};document.querySelector('.sidebar-bottom').append(logout);
 if(currentUser.role==='ADMIN'){for(const [href,label]of [['#/settings/accounts','账号管理'],['#/settings/task-stats','任务统计']]){const link=document.createElement('a');link.href=href;link.textContent=label;document.querySelector('nav').append(link);}}
 // A session replaced or revoked in another tab must not leave the previous user's page visible.
 setInterval(async()=>{try{const user=await request('/api/auth/session');if(user.id!==currentUser.id||user.role!==currentUser.role){clearWorkspace();location.reload();}}catch{clearWorkspace();location.reload();}},10000);
 return currentUser;
}
export async function renderAccounts(main){
 const users=await request('/api/auth/users');
 const pending=users.filter(user=>user.approvalStatus==='PENDING');
 main.innerHTML=`<h1>账号管理</h1><div class="account-management-layout"><div class="account-management-actions"><section class="panel account-panel"><h2>待审核申请（${pending.length}）</h2><p>业务员仅可给 Logo 上样；管理员和设计师可编辑共享产品图库及母版。请核对申请角色后审核。</p><p id="review-message" role="alert"></p>${pending.length?pending.map(user=>`<div class="toolbar"><strong>${esc(user.username)}</strong><label>角色<select data-role="${user.id}" aria-label="${esc(user.username)} 的角色">${roleOptions(user.role)}</select></label><span>申请时间：${esc(new Date(user.createdAt).toLocaleString())}</span><button class="btn primary" data-review="${user.id}" data-decision="APPROVED">通过</button><button class="btn" data-review="${user.id}" data-decision="REJECTED">拒绝</button></div>`).join(''):'<p>暂无待审核申请。</p>'}</section><section class="panel account-panel"><h2>创建用户</h2><p>管理员直接创建的用户无需再次审核。</p><form id="create-account"><label>账号<input name="username" minlength="3" maxlength="40" required autocomplete="off"></label><label>初始密码（至少 12 位）<input name="password" type="password" minlength="12" maxlength="200" required autocomplete="new-password"></label><label>角色<select name="role" required><option value="">请选择角色</option>${roleOptions()}</select></label><button class="btn primary">创建用户</button><p role="status" id="account-message"></p></form></section></div><section class="panel account-panel"><h2>用户列表</h2>${users.filter(user=>user.approvalStatus!=='PENDING').map(user=>`<div class="toolbar"><strong>${esc(user.username)}</strong><span>${roleName(user.role)}</span><span>${user.approvalStatus==='REJECTED'?'审核未通过':user.disabled?'已停用':'已启用'}</span>${user.approvalStatus!=='REJECTED'?`<button class="btn" data-reset="${user.id}">重设密码</button>${user.role!=='ADMIN'?`<button class="btn" data-user="${user.id}" data-disabled="${!user.disabled}">${user.disabled?'启用':'停用'}</button><label>角色<select data-role="${user.id}" aria-label="${esc(user.username)} 的角色">${roleOptions(user.role)}</select></label>`:''}`:''}</div>`).join('')}</section></div>`;
 for(const button of main.querySelectorAll('[data-review]'))button.onclick=async()=>{const buttons=[...main.querySelectorAll('[data-review]')];buttons.forEach(item=>item.disabled=true);try{await request('/api/auth/users/'+button.dataset.review+'/review',{decision:button.dataset.decision});await renderAccounts(main);}catch(error){main.querySelector('#review-message').textContent=error.message;buttons.forEach(item=>item.disabled=false);}};
 main.querySelector('#create-account').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget;try{await request('/api/auth/users',Object.fromEntries(new FormData(form)));await renderAccounts(main);}catch(error){main.querySelector('#account-message').textContent=error.message;}};
 for(const button of main.querySelectorAll('[data-user]'))button.onclick=async()=>{try{await request('/api/auth/users/'+button.dataset.user,{disabled:button.dataset.disabled==='true'});await renderAccounts(main);}catch(error){alert(error.message);}};
 for(const select of main.querySelectorAll('[data-role]'))select.onchange=async()=>{select.disabled=true;try{await request('/api/auth/users/'+select.dataset.role,{role:select.value});await renderAccounts(main);}catch(error){select.value=users.find(user=>user.id===select.dataset.role).role;select.disabled=false;alert(error.message);}};
 for(const button of main.querySelectorAll('[data-reset]'))button.onclick=()=>{const id=button.dataset.reset;button.outerHTML=`<form data-password="${id}"><label>新密码<input type="password" name="password" minlength="12" maxlength="200" autocomplete="new-password" required></label><button class="btn">保存新密码</button><span role="status"></span></form>`;const form=main.querySelector(`[data-password="${id}"]`);form.onsubmit=async event=>{event.preventDefault();try{await request('/api/auth/users/'+id,{password:new FormData(form).get('password')});if(id===currentUser.id)location.reload();else await renderAccounts(main);}catch(error){form.querySelector('span').textContent=error.message;}};};
}
