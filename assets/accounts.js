const fetchButton=$('#fetchGames')
function syncState(busy){
 fetchButton.disabled=busy
 fetchButton.querySelector('span').textContent=busy?'Syncing…':'Sync'
 $('#accounts').disabled=busy
}
async function fetchGames(){
 if(!Object.keys(await call('accounts')).length)return accountsForm()
 syncState(true)
 const error=await call('sync')
 if(error)toast(error)
 else fetchButton.dataset.pending='1'
}
async function accountsForm(){
 const profiles=await call('accounts'), saved=Object.values(profiles)
 const field=(site,id)=>{
  const p=profiles[site], date=p?.checked?new Date(p.checked).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):''
  return `<label for="${id}">${site}</label><input class="wide" id="${id}" autocomplete="off" spellcheck="false" maxlength="40" placeholder="Public username" value="${esc(p?.user)}">
    ${p?`<small>${esc(p.status)}${date?' · Last synced '+esc(date):''}</small>`:''}`
 }
 modal.innerHTML=`${row('<h2>Sync games</h2>',btn('close',icon('close'),'quiet'))}
 <p class="muted">Public usernames only. No password needed.</p>
 <form id="syncForm">
 ${field('Chess.com','ccName')}${field('Lichess','liName')}
 <label class="syncOption"><input id="autoPull" type="checkbox" ${!saved.length||saved.some(p=>p.auto)?'checked':''}> Sync on launch</label>
 ${saved.length?'<label class="syncOption"><input id="rescan" type="checkbox"> Rescan all games</label><small>Clear a name to disconnect. Games stay saved.</small>':''}
 <div id="syncError" class="red" role="alert"></div><button class="primary wide" id="syncSave" type="submit">Save and sync</button></form>`
 const names=()=>({'Chess.com':$('#ccName').value.trim(),Lichess:$('#liName').value.trim()})
 $('#syncForm').oninput=()=>{
  $('#syncSave').textContent=Object.values(names()).some(Boolean)?'Save and sync':'Disconnect'
 }
 $('#syncForm').onsubmit=async e=>{
  e.preventDefault()
  const users=names(), any=Object.values(users).some(Boolean)
  if(!any&&!saved.length){$('#syncError').textContent='Enter at least one username.';return}
  $('#syncSave').disabled=true
  const error=await call('sync',users,$('#autoPull').checked,!!$('#rescan')?.checked)
  if(error){$('#syncError').textContent=error;$('#syncSave').disabled=false;return}
  modal.close()
  if(any){syncState(true);fetchButton.dataset.pending='1'}
  else toast('Accounts disconnected. Your library is unchanged.')
 }
 if(!modal.open)modal.showModal()
}
fetchButton.onclick=fetchGames
$('#accounts').onclick=accountsForm
