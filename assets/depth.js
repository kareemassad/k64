'use strict'
const minDepth=16,maxDepth=30
const workerHint=n=>n===1?'Lowest memory use':`${n} processes · ${n*32} MiB hash`
function readDepthOptions(){
 try{
  const v=JSON.parse(localStorage.getItem('review-depth'))
  if(Number.isInteger(v?.target)&&v.target>=minDepth&&v.target<=maxDepth&&Number.isInteger(v.workers)&&v.workers>=1&&v.workers<=8)
   return {target:v.target,workers:v.workers,auto:v.auto===true}
 }catch{}
 return {target:20,workers:2,auto:true}
}
let depthOptions=readDepthOptions()
const workerCount=()=>Math.min(depthOptions.workers,state.workerLimit||1)
const realReview=()=>screen==='Review'&&g?.id&&g.level
function renderEngineStatus(s){
 const d=s.depth,bar=$('#engineProgress')
 const saved=realReview()&&g.level>=minDepth?' · Depth '+g.level:''
 const live=d?` · Depth ${d.target} · ${d.paused&&!d.active?'Paused':d.done+'/'+(d.total||'…')}${d.waiting?' · '+d.waiting+' queued':''}`:saved
 const label='Stockfish 19'+live
 if($('#engine').textContent!==label)$('#engine').textContent=label
 bar.hidden=!d
 if(d){bar.max=d.total||1;bar.value=d.done}
 $('#engineActivity').textContent=[s.queued?s.activity||`${s.queued} queued`:'',s.importing?s.message:''].filter(Boolean).join(' · ')
 if(modal.open&&$('#depthPanel'))updateDepthPanel(s)
}
function depthDialog(){
 if(autoplay){stopPlayback();render()}
 const n=state.workerLimit||1
 const preset=(d,label)=>`<button data-depth="${d}" title="Depth ${d}">${label}</button>`
 modal.innerHTML=`<section id="depthPanel" aria-label="Engine settings">
 <div class="depthHeader">${icon('settings',22)}<h2>Engine settings</h2><span class="grow"></span><span>Stockfish 19</span><button data-act="close" aria-label="Close settings">${icon('close',18)}</button></div>
 <div class="depthBody">
 <div class="depthLabel"><label for="depthTarget">Search depth</label><output for="depthTarget" id="depthNumber"></output></div>
 <input type="range" min="${minDepth}" max="${maxDepth}" step="1" value="${depthOptions.target}" id="depthTarget" aria-describedby="depthNote" autofocus>
 <div class="depthPresets">${preset(16,'Quick')}${preset(20,'Balanced')}${preset(24,'Deep')}${preset(30,'Max')}</div>
 <div id="depthNote"></div>
 <div class="depthRow"><div><b id="workerTitle">Parallel workers</b><small id="workerNote"></small></div>
 <div role="radiogroup" aria-labelledby="workerTitle" id="depthWorkers">${Array.from({length:n},(_,i)=>`<label><input type="radio" name="workers" value="${i+1}" ${workerCount()===i+1?'checked':''}><span>${i+1}</span></label>`).join('')}</div></div>
 <label class="depthRow"><span><b>Automatic review</b><small>Deepen new reviews in the background</small></span>
 <input type="checkbox" role="switch" id="deepenAuto" ${depthOptions.auto?'checked':''}></label>
 <div id="depthJob" hidden><div><b id="jobLabel"></b><small id="jobCount"></small></div>${btn('stopDepth','Stop','stopJob')}</div>
 </div>
 <div class="depthActions"><small id="depthSaved"></small><span class="grow"></span>${btn('saveDepth','Save','primary')}${btn('runDepth','Save & analyze','primary')}</div>
 </section>`
 $('#depthPanel').oninput=()=>updateDepthPanel(state)
 for(const button of modal.querySelectorAll('[data-depth]'))button.onclick=()=>{
  $('#depthTarget').value=button.dataset.depth
  updateDepthPanel(state)
 }
 updateDepthPanel(state)
 modal.showModal()
}
function updateDepthPanel(s){
 const slider=$('#depthTarget'),target=slider.valueAsNumber,d=s.depth
 $('#depthNumber').value=target
 slider.style.setProperty('--percent',`${100*(target-minDepth)/(maxDepth-minDepth)}%`)
 for(const p of modal.querySelectorAll('[data-depth]'))p.setAttribute('aria-pressed',Number(p.dataset.depth)===target)
 const note=$('#depthNote')
 note.textContent=target>=26?'Long search. Each completed position is saved.':
  target>=23?'A longer search for difficult positions.':
  target>=19?'A good balance for full-game reviews.':'A faster pass for short study sessions.'
 note.classList.toggle('caution',target>=26)
 const workers=Number($('#depthWorkers :checked').value)
 $('#workerNote').textContent=workerHint(workers)
 $('#depthJob').hidden=!d
 if(d){
  $('#jobLabel').textContent=`${d.game===g.id?'This game':'Another game'} · Depth ${d.target}`
  $('#jobCount').textContent=`${d.done} of ${d.total||'…'} positions${d.cached?' · '+d.cached+' reused':''}${d.waiting?` · ${d.waiting} queued`:''}`
  $('.stopJob').textContent=d.waiting?'Stop all':'Stop'
 }
 const current=realReview()
 const busy=d&&((d.game===g.id&&d.target>=target)||d.queuedTarget>=target)
 const canRun=current&&g.level<target&&!busy
 $('#depthSaved').textContent=!current?'':busy?(d.game===g.id&&d.target>=target?'Analyzing…':'Review queued'):g.level>=minDepth?`Saved at depth ${g.level}`:'Quick review saved'
 $('[data-act="runDepth"]').hidden=!canRun
 $('[data-act="saveDepth"]').className=canRun?'saveOnly':'primary'
}
async function queueDepth(id,manual=false){
 const added=await call('deepen',id,depthOptions.target,workerCount())
 if(manual)toast(added?`Depth ${depthOptions.target} queued`:'Already analyzed or queued.')
}
async function saveDepth(run){
 const previous=depthOptions.target
 depthOptions={target:$('#depthTarget').valueAsNumber,workers:Number($('#depthWorkers :checked').value),auto:$('#deepenAuto').checked}
 try{localStorage.setItem('review-depth',JSON.stringify(depthOptions))}catch{toast('Settings apply for this session only.')}
 modal.close()
 if(isGuide()&&previous!==depthOptions.target){
  guide.inspected=null
  render()
 }
 if(run)await queueDepth(g.id,true)
}
