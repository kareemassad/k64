const fetchButton=$('#fetchGames')
function syncState(busy){
 fetchButton.disabled=busy
 fetchButton.querySelector('span').textContent=busy?'Syncing…':'Fetch'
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
 <p class="muted">Fetch your public games from either site. Your library stays on this PC.</p>
 <form id="syncForm">
 ${field('Chess.com','ccName')}${field('Lichess','liName')}
 <label class="syncOption"><input id="autoPull" type="checkbox" ${!saved.length||saved.some(p=>p.auto)?'checked':''}> Fetch new games on launch</label>
 ${saved.length?'<label class="syncOption"><input id="rescan" type="checkbox"> Recheck full history this time</label><small>Clear a username to disconnect it. Saved games stay in your library.</small>':''}
 <div id="syncError" class="red" role="alert"></div><button class="primary wide" id="syncSave" type="submit">Save and fetch</button></form>`
 const names=()=>({'Chess.com':$('#ccName').value.trim(),Lichess:$('#liName').value.trim()})
 $('#syncForm').oninput=()=>{
  $('#syncSave').textContent=Object.values(names()).some(Boolean)?'Save and fetch':'Disconnect'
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
