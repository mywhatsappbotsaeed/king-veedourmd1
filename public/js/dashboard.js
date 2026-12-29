const loginScreen = document.getElementById('loginScreen');
const app = document.getElementById('app');

async function checkSession() {
  const res = await fetch('/api/session');
  const data = await res.json();
  if (data.authed) {
    loginScreen.style.display = 'none';
    app.style.display = 'flex';
    initDashboard();
  } else {
    loginScreen.style.display = 'flex';
    app.style.display = 'none';
  }
}

document.getElementById('loginBtn').addEventListener('click', async () => {
  const password = document.getElementById('loginPass').value;
  const res = await fetch('/api/login', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})});
  if (res.ok) checkSession();
  else document.getElementById('loginError').textContent = 'Invalid password.';
});

function initDashboard() {
  if (window.dashboardInitialised) return;
  window.dashboardInitialised = true;
  setupNav(); loadOverview(); loadWhatsapp(); loadCommands();
  if (typeof window.loadSettings === 'function') window.loadSettings();
  if (typeof window.loadAdminControls === 'function') window.loadAdminControls();
  loadLogs();
  loadStorage();
  setInterval(loadOverview,5000); setInterval(loadWhatsapp,5000);
}
function showSection(section) {
  const target = document.getElementById('sec-' + section);
  if (!target) return;
  document.querySelectorAll('.sidebar nav a[data-section]').forEach((link) => {
    link.classList.toggle('active', link.dataset.section === section);
  });
  document.querySelectorAll('.section').forEach((item) => item.classList.remove('active'));
  target.classList.add('active');
  if (section === 'storage') loadStorage();
}
function setupNav() {
  document.querySelectorAll('.sidebar nav a[data-section]').forEach((a) => a.addEventListener('click',(e)=>{
    e.preventDefault();
    showSection(a.dataset.section);
  }));
  document.querySelectorAll('[data-go-section]').forEach((a) => a.addEventListener('click',(e)=>{
    e.preventDefault();
    showSection(a.dataset.goSection);
    document.querySelector('.main')?.scrollTo({top:0,behavior:'smooth'});
  }));
  document.getElementById('logoutLink').addEventListener('click',async(e)=>{
    e.preventDefault(); await fetch('/api/logout-session',{method:'POST'});
    window.dashboardInitialised=false; checkSession();
  });
}
function fmtDuration(ms){const s=Math.floor(ms/1000);return Math.floor(s/3600)+'h '+Math.floor((s%3600)/60)+'m';}
function escapeHtml(value){return String(value??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}

async function loadOverview(){
  const res=await fetch('/api/overview');if(!res.ok)return;const d=await res.json();
  const grid=document.getElementById('overviewGrid');
  const stats=[['🤖 Bot',d.botName],['📱 Connected',d.connectedSessions+'/'+d.totalSessions],['🏷️ Version',d.version],['⏱️ Uptime',fmtDuration(d.uptimeMs)],['⚡ Commands',d.commandCount],['🟢 Enabled',d.enabledCommands],['🔴 Disabled',d.disabledCommands],['🚀 Commands run',d.commandsExecuted],['🟣 Node.js',d.system.nodeVersion],['💾 Free memory',d.system.freeMemMB+' MB'],['🧠 CPUs',d.system.cpuCount]];
  grid.innerHTML=stats.map(([label,value])=>'<div class="stat-card"><div class="label">'+escapeHtml(label)+'</div><div class="value">'+escapeHtml(value)+'</div></div>').join('');
}
let allSessions=[];
function renderWhatsappSessions(){
  const query=(document.getElementById('sessionSearch')?.value||'').trim().toLowerCase();
  const sessions=allSessions.filter((s)=>{const number=s.user?.id?s.user.id.split(':')[0]:(s.phoneNumber||'');return[number,s.label,s.id,s.state].some((v)=>String(v||'').toLowerCase().includes(query));});
  const body=document.getElementById('sessionsBody');const summary=document.getElementById('sessionSummary');
  const connected=allSessions.filter((s)=>s.state==='CONNECTED').length;
  if(summary)summary.textContent=connected+' connected · '+allSessions.length+' total sessions';
  if(!sessions.length){body.innerHTML='<tr><td colspan="5" class="muted-cell">'+(allSessions.length?'No sessions match your search.':'No numbers paired yet. Open the pairing page to add one.')+'</td></tr>';return;}
  body.innerHTML=sessions.map((s)=>{
    const number=s.user?.id?'+'+s.user.id.split(':')[0]:(s.phoneNumber?'+'+s.phoneNumber:'(pairing...)');
    const status=String(s.state||'UNKNOWN').toLowerCase().replace(/[^a-z_]/g,'');
    return '<tr><td><strong>'+escapeHtml(number)+'</strong><div class="muted-cell">'+escapeHtml(s.label||'WhatsApp session')+'</div><div class="muted-cell">ID: '+escapeHtml(s.id)+'</div></td><td><span class="status-pill status-'+status+'">'+escapeHtml(s.state||'UNKNOWN')+'</span>'+(s.lastError?'<div class="session-error">'+escapeHtml(s.lastError)+'</div>':'')+'</td><td>'+(s.createdAt?escapeHtml(new Date(s.createdAt).toLocaleString()):'—')+'</td><td><button data-id="'+escapeHtml(s.id)+'" class="session-logout" style="width:auto;padding:7px 11px" '+(['DISCONNECTED','LOGGED_OUT'].includes(s.state)?'disabled':'')+'>Log out</button> <button data-id="'+escapeHtml(s.id)+'" class="session-remove secondary" style="width:auto;padding:7px 11px">Remove</button></td></tr>';
  }).join('');
  body.querySelectorAll('.session-logout').forEach((btn)=>btn.addEventListener('click',async()=>{
    btn.disabled=true;const res=await fetch('/api/sessions/'+encodeURIComponent(btn.dataset.id)+'/logout',{method:'POST'});
    if(!res.ok)alert('Could not log out this session.');await loadWhatsapp();
  }));
  body.querySelectorAll('.session-remove').forEach((btn)=>btn.addEventListener('click',async()=>{
    if(!confirm('Remove this WhatsApp session? It will need to be paired again.'))return;
    btn.disabled=true;const res=await fetch('/api/sessions/'+encodeURIComponent(btn.dataset.id),{method:'DELETE'});
    if(!res.ok)alert('Could not remove this session.');await loadWhatsapp();
    if(typeof window.loadSettings==='function')window.loadSettings();
  }));
}
async function loadWhatsapp(){const res=await fetch('/api/sessions');if(!res.ok)return;allSessions=await res.json();renderWhatsappSessions();}
document.getElementById('sessionSearch')?.addEventListener('input',renderWhatsappSessions);
document.getElementById('refreshSessionsBtn')?.addEventListener('click',loadWhatsapp);

let allCommands=[];
async function loadCommands(){
  const res=await fetch('/api/commands');if(!res.ok)return;allCommands=await res.json();
  const select=document.getElementById('commandCategory');const previous=select.value;
  const categories=[...new Set(allCommands.map(c=>c.category))].sort();
  select.innerHTML='<option value="">All categories</option>'+categories.map(c=>'<option value="'+escapeHtml(c)+'">'+escapeHtml(c)+'</option>').join('');
  select.value=categories.includes(previous)?previous:'';
  renderCommands();
}
function renderCommands(){
  const query=(document.getElementById('commandSearch')?.value||'').trim().toLowerCase();
  const category=document.getElementById('commandCategory')?.value||'';
  const cmds=allCommands.filter(c=>(!category||c.category===category)&&[c.name,c.category,c.description].some(v=>String(v||'').toLowerCase().includes(query)));
  const body=document.getElementById('commandsBody');const summary=document.getElementById('commandSummary');
  if(summary)summary.textContent=cmds.length+' of '+allCommands.length+' commands';
  body.innerHTML=cmds.length?cmds.map(c=>'<tr><td><strong>.'+escapeHtml(c.name)+'</strong></td><td><span class="section-tag">'+escapeHtml(c.category)+'</span></td><td>'+escapeHtml(c.description)+'</td><td>'+(c.enabled?'<span class="status-pill status-connected">Enabled</span>':'<span class="status-pill status-error">Disabled</span>')+'</td><td><button data-cmd="'+escapeHtml(c.name)+'" data-enabled="'+c.enabled+'" class="toggle-cmd secondary" style="width:auto;padding:7px 11px">'+(c.enabled?'Disable':'Enable')+'</button></td></tr>').join(''):'<tr><td colspan="5" class="muted-cell">No commands match this filter.</td></tr>';
  body.querySelectorAll('.toggle-cmd').forEach(btn=>btn.addEventListener('click',async()=>{
    const res=await fetch('/api/commands/'+encodeURIComponent(btn.dataset.cmd)+'/toggle',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:btn.dataset.enabled!=='true'})});
    if(res.ok)loadCommands();else alert('Could not update command status.');
  }));
}
document.getElementById('commandSearch')?.addEventListener('input',renderCommands);
document.getElementById('commandCategory')?.addEventListener('change',renderCommands);

async function loadSettings(){
  const res=await fetch('/api/settings');if(!res.ok)return;currentSettings=await res.json();
  const automationBox=document.getElementById('autoFeaturesBox');
  if(automationBox)automationBox.textContent='Automation settings are managed per WhatsApp connection in All Settings.';
  renderMenuPicturePreview();
}
let currentSettings={};
function renderMenuPicturePreview(){
  const img=document.getElementById('menuPicPreview');if(!img)return;
  const url=currentSettings.botPictureUrl||'';
  if(url){img.src=url;img.style.display='block';}else{img.removeAttribute('src');img.style.display='none';}
}
function uploadMenuPictureFile(file,mime){
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    xhr.open('POST','/api/settings/menu-picture',true);
    xhr.withCredentials=true;
    xhr.timeout=60000;
    xhr.setRequestHeader('Content-Type',mime);
    xhr.upload.onprogress=(event)=>{
      if(event.lengthComputable){
        const percent=Math.round(event.loaded/event.total*100);
        const msg=document.getElementById('menuPicMsg');
        if(msg)msg.textContent='Uploading menu picture… '+percent+'%';
      }
    };
    xhr.onload=()=>{
      let data={};
      try{data=JSON.parse(xhr.responseText||'{}');}catch(_){}
      if(xhr.status>=200&&xhr.status<300)resolve(data);
      else reject(new Error(data.error||('Upload failed (HTTP '+xhr.status+').')));
    };
    xhr.onerror=()=>reject(new Error('Network connection interrupted before the image reached the server. Reopen the dashboard and try once more.'));
    xhr.ontimeout=()=>reject(new Error('Upload timed out. Check your connection and try again.'));
    xhr.onabort=()=>reject(new Error('Upload was cancelled.'));
    xhr.send(file);
  });
}
document.getElementById('menuPicUploadBtn')?.addEventListener('click',async(event)=>{
  event.preventDefault();
  const file=document.getElementById('menuPicFile').files[0];const msg=document.getElementById('menuPicMsg');
  const button=document.getElementById('menuPicUploadBtn');
  if(!file){msg.textContent='Choose an image first.';return;}
  if(file.size>8*1024*1024){msg.textContent='Image must be 8MB or smaller.';return;}
  const extension=(file.name.split('.').pop()||'').toLowerCase();
  const mime=/^image\/(png|jpeg|webp)$/i.test(file.type)?file.type.toLowerCase():({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'}[extension]||'');
  if(!mime){msg.textContent='Unsupported image. Please choose PNG, JPEG or WEBP.';return;}
  button.disabled=true;msg.textContent='Uploading menu picture…';
  try {
    // XHR sends the selected File as raw bytes, preserves the dashboard session
    // cookie, and reports upload progress on mobile browsers more reliably.
    const data=await uploadMenuPictureFile(file,mime);
    currentSettings.botPictureUrl=data.previewUrl||'';
    renderMenuPicturePreview();
    msg.textContent='Menu picture uploaded successfully ✓';
    document.getElementById('menuPicFile').value='';
  } catch(error) {
    msg.textContent=error.message||'Upload failed. Please try selecting the image again.';
  } finally { button.disabled=false; }
});
document.getElementById('menuPicRemoveBtn')?.addEventListener('click',async()=>{
  const res=await fetch('/api/settings/menu-picture',{method:'DELETE'});const msg=document.getElementById('menuPicMsg');
  msg.textContent=res.ok?'Menu picture removed.':'Could not remove menu picture.';
  if(res.ok){currentSettings.botPictureUrl='';renderMenuPicturePreview();}
});
async function loadLogs(){
  const res=await fetch('/api/logs?limit=300');if(!res.ok)return;const logs=await res.json();
  document.getElementById('logsBody').innerHTML=logs.map(l=>'<tr><td>'+escapeHtml(new Date(l.time).toLocaleString())+'</td><td>'+escapeHtml(l.type)+'</td><td>'+escapeHtml(l.message)+'</td></tr>').join('');
}
async function loadStorage(){
  const summary=document.getElementById('storageSummary');
  const body=document.getElementById('storageBreakdown');
  if(!summary||!body)return;
  const res=await fetch('/api/storage');
  if(!res.ok){summary.textContent='Could not load storage information.';return;}
  const data=await res.json();
  summary.innerHTML='<div class="stat-card"><div class="label">Persistent data size</div><div class="value">'+escapeHtml(data.totalMB)+' MB</div></div>'+
    '<div class="stat-card"><div class="label">Storage location</div><div class="value">'+escapeHtml(data.root)+'</div></div>'+
    '<div class="stat-card"><div class="label">Protected WhatsApp data</div><div class="value">'+escapeHtml(((data.categories.find(x=>x.protected&&x.name==='auth')||{}).bytes/1048576||0).toFixed(2))+' MB</div></div>';
  body.innerHTML=data.categories.map(item=>'<tr><td><strong>'+escapeHtml(item.label||item.name)+'</strong></td><td>'+escapeHtml((item.bytes/1048576).toFixed(2))+' MB</td><td>'+escapeHtml(item.files)+'</td><td>'+(item.protected?'<span class="status-pill status-connected">Protected</span>':'<span class="muted-cell">Not auto-deleted</span>')+'</td></tr>').join('')||'<tr><td colspan="4" class="muted-cell">No persistent files found.</td></tr>';
}
document.getElementById('refreshStorageBtn')?.addEventListener('click',loadStorage);
document.getElementById('cleanStorageBtn')?.addEventListener('click',async()=>{
  const targets=[...document.querySelectorAll('[data-storage-target]:checked')].map(el=>el.dataset.storageTarget);
  const msg=document.getElementById('storageMsg');
  if(!targets.length){msg.textContent='Select at least one cleanup item.';return;}
  if(!confirm('Clear only the selected disposable data? WhatsApp authentication and bot files are protected.'))return;
  const button=document.getElementById('cleanStorageBtn');button.disabled=true;msg.textContent='Cleaning selected items…';
  try{
    const res=await fetch('/api/storage/cleanup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({targets})});
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw new Error(data.error||'Storage cleanup failed.');
    msg.textContent='Cleanup complete: '+data.removedFiles+' files · '+data.removedMB+' MB freed.';
    await loadStorage();
    if(typeof loadLogs==='function')loadLogs();
  }catch(error){msg.textContent=error.message||'Storage cleanup failed.';}
  finally{button.disabled=false;}
});
document.getElementById('downloadBackupBtn').addEventListener('click',()=>{window.location.href='/api/backup';});
document.getElementById('restoreBtn').addEventListener('click',async()=>{
  const file=document.getElementById('restoreFile').files[0];if(!file)return;
  let parsed;try{parsed=JSON.parse(await file.text());}catch(_){document.getElementById('restoreMsg').textContent='That file is not valid JSON.';return;}
  const res=await fetch('/api/restore',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(parsed)});
  document.getElementById('restoreMsg').textContent=res.ok?'Restored successfully ✓':'Restore failed.';
  if(res.ok&&typeof window.loadSettings==='function')window.loadSettings();
});
checkSession();
