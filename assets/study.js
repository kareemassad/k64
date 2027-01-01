'use strict'
let filters={},study={},session=null,deck=[],searchTimer
const cues={
 'Loose piece':'Which piece is undefended?',
 'Exchange':'Who gets the last capture?',
 'Fork':'Can one move attack two targets?',
 'Mate allowed':'Check your king’s escape squares.',
 'Missed mate':'Which check leaves the fewest replies?',
 'Forcing check':'Look for their strongest check.'
}
const count=n=>Number(n||0).toLocaleString()
function sourceMark(site){
 const name=site==='Chess.com'?'chesscom':site==='Lichess'?'lichess':''
 return name?`<img class="source ${name}" src="${name}.svg" alt="${esc(site)}" title="${esc(site)}">`:`<small class="source local" title="${esc(site||'Imported PGN')}">PGN</small>`
}
function picker(id,label,values,current){
 return `<select id="${id}" aria-label="${label}">${Object.entries(values).map(([key,name])=>`<option value="${esc(key)}" ${key===(current||'')?'selected':''}>${esc(name)}</option>`).join('')}</select>`
}
const colors={'':'Both colors',w:'As White',b:'As Black'}
function resetLibrary(){
 filters={};query=sideFilter='';offset=0;content.replaceChildren()
}
function pagination(start,n,total,action,size){
 return `<div class="pagination">${row(`<small>${count(start+1)}–${count(start+n)} of ${count(total)}</small>`,`<div class="row">${start?btn(action+':-'+size,icon('back',15)+'Previous'):''}${start+n<total?btn(action+':'+size,'Next'+icon('next',15)):''}</div>`)}</div>`
}
function batchTime(seconds){
 if(!seconds)return ''
 const n=Math.ceil(seconds/60)
 return n<60?` · ~${n} min left`:` · ~${Math.floor(n/60)}h ${n%60}m left`
}
function paintBatch(){
 const el=$('#batchStatus')
 if(!el)return
 const {waiting,active,paused,batchActive=0,batchEta}=state
 const remaining=stats.total-stats.done
 const progress=`<div class="meter"><i style="width:${100*stats.done/(stats.total||1)}%"></i></div>`
 const buttons=waiting?btn('pauseBatch',icon(paused?'play':'pause',15)+(paused?'Resume':'Pause'))+btn('clear','Clear queue','quiet'):
   !stats.total?btn('sync','Sync games','primary'):btn('all',icon('Tactics',17)+(batchSummary(batchScope('all'))==='Entire library'?'Analyze games':'Analyze matches'),'primary')
 const running=batchActive?`${batchActive} running`:'Starting'
 const message=paused?`Paused · ${count(waiting)} waiting${batchActive?' · '+batchActive+' finishing':''}`:
  waiting||batchActive?`${running} · ${count(waiting)} waiting${batchTime(batchEta)}`:active?'Analyzing game…':remaining?`${count(remaining)} left`:'Up to date'
 const d=state.depth
 const deep=d?`<div class="deepBatch">${icon('clock',18)}
  <b>Depth ${d.target}</b><small class="grow">${d.paused?d.active?'Pausing after this game':'Paused':`${d.done} / ${d.total||'…'} positions`}${d.cached?' · '+count(d.cached)+' reused':''}${d.waiting?' · '+count(d.waiting)+' queued':''}</small>
  ${d.waiting||d.paused?btn('pauseDepth',d.paused?'Resume':'Pause','quiet'):''}
  ${btn('stopDepth',d.waiting?'Stop all':'Stop','quiet')}</div>`:''
 const html=`<div class="batchIcon">${icon('Patterns',24)}</div><div class="grow">${row(`<b>${count(stats.done)} / ${count(stats.total)} reviewed</b>`,`<small>${message}</small>`)}${progress}</div>${buttons}${deep}`
 if(el.markup!==html){el.innerHTML=html;el.markup=html}
}
async function refreshBatch(){
 const s=await call('state',g.id)
 Object.assign(state,{depth:s.depth,batchActive:s.batchActive,batchEta:s.batchEta,waiting:s.waiting,paused:s.paused,queued:s.queued,active:s.active})
 paintBatch()
}
function batchScope(kind,side){
 if(kind==='selection')return [study.eco||'',study.side||'',{}]
 return screen==='Library'?[query.trim(),sideFilter,{...filters}]:['','',{}]
}
function batchSummary([search,side,opts]){
 const result={win:'Wins',loss:'Losses',draw:'Draws'}[opts.result]
 const status={new:'Unreviewed',done:'Reviewed',drills:'With drills',clean:'No drills'}[opts.status]
 return [search,side&&colors[side],opts.site==='local'?'PGN':opts.site,result,status].filter(Boolean).join(' · ')||'Entire library'
}
function batchChoices(name,options){
 return options.map(([value,label])=>`<label><input type="radio" name="${name}" value="${value}"><span>${label}</span></label>`).join('')
}
async function batchDialog(kind,side){
 if(modal.open)return
 const scope=batchScope(kind,side),summary=batchSummary(scope)
 modal.innerHTML=`<section id="batchPanel" aria-labelledby="batchTitle">
  <div class="depthHeader">${icon('Tactics',21)}<div class="grow"><h2 id="batchTitle">Analyze games</h2><small title="${esc(summary)}">${esc(summary)}</small></div>
   ${btn('close',icon('close'),'quiet','Close')}</div>
  <div class="batchBody" aria-live="polite">Counting games…</div></section>`
 modal.showModal()
 const panel=$('#batchPanel'),body=panel.querySelector('.batchBody')
 let levels
 try{levels=await call('batchCounts',...scope)}
 catch{body.textContent='Couldn’t load the game counts. Close and try again.';return}
 if(!panel.isConnected||!modal.open)return
 const available=target=>levels.reduce((n,x)=>n+(x.level<target?x.n:0),0)
 const unreviewed=available(1)
 if(!available(maxDepth)){
  body.textContent=levels.length?'All matching games are at depth 30.':'No games match these filters.'
  return
 }
 // The first stop on the scale is the node-limited quick review.
 const quick=minDepth-1
 const initial=unreviewed?quick:available(depthOptions.target)?depthOptions.target:maxDepth
 const presets=[[quick,'Quick'],[16,'16'],[20,'20'],[24,'24'],[30,'30']]
 const workers=Array.from({length:state.workerLimit||1},(_,i)=>[i+1,i+1])
 body.removeAttribute('aria-live')
 body.innerHTML=`
  <div class="depthLabel"><label for="batchTarget">Analysis depth</label><output id="batchValue" for="batchTarget"></output></div>
  <input id="batchTarget" type="range" min="${unreviewed?quick:minDepth}" max="${maxDepth}" value="${initial}" step="1">
  <div class="depthPresets">${presets.map(([v,name])=>`<button data-preset="${v}" ${!unreviewed&&v===quick?'disabled':''}>${name}</button>`).join('')}</div>
  <div class="depthRow"><div><b id="batchWorkerLabel">Parallel workers</b><small id="batchWorkerHint"></small></div>
   <div class="batchChoices" id="batchWorkers" role="radiogroup" aria-labelledby="batchWorkerLabel">${batchChoices('batchWorker',workers)}</div>
  </div>
  <div class="depthLabel"><b id="batchSizeLabel">Newest games</b><small id="batchCount"></small></div>
  <div class="batchChoices" id="batchSizes" role="radiogroup" aria-labelledby="batchSizeLabel">${batchChoices('batchSize',[[1,'1'],[10,'10'],[50,'50'],[100,'100'],[500,'500'],[0,'All']])}</div>
  <small id="batchHint"></small>`
 panel.insertAdjacentHTML('beforeend',`<div class="depthActions">${btn('close','Cancel','saveOnly')}${btn('batch','Start analysis','primary')}</div>`)
 const slider=$('#batchTarget'),start=panel.querySelector('[data-act="batch"]')
 const workerInputs=Array.from(panel.querySelectorAll('[name="batchWorker"]'))
 const sizes=Array.from(panel.querySelectorAll('[name="batchSize"]'))
 workerInputs[workerCount()-1].checked=true
 let size=10
 function update(){
  const value=slider.valueAsNumber,fast=value===quick
  const depth=fast?0:value,n=fast?unreviewed:available(depth)
  const title=fast?'Quick':`Depth ${depth}`
  slider.setAttribute('aria-valuetext',title)
  slider.style.setProperty('--percent',`${100*(value-slider.min)/(maxDepth-slider.min)}%`)
  $('#batchValue').textContent=title
  for(const button of panel.querySelectorAll('[data-preset]'))button.setAttribute('aria-pressed',Number(button.dataset.preset)===value)
  $('#batchWorkerLabel').textContent=fast?'Parallel games':'Parallel positions'
  $('#batchWorkerHint').textContent=workerHint(Number($('#batchWorkers :checked').value))
  $('#batchCount').textContent=`${count(n)} ${fast?'unreviewed':'below depth '+depth}`
  if(n&&size>n)size=1
  for(const input of sizes){
   const k=Number(input.value)
   input.disabled=!n||k>n
   input.checked=!!n&&k===size
  }
  const quantity=size||n
  $('#batchHint').textContent=!n?'Choose a higher depth.':fast?'Checks every move and rechecks swings. Skips reviewed games.':
   depth>=22?'Deep search on every position. Use Quick for large libraries.':'Shared positions are reused across games.'
  start.disabled=!n
  start.textContent=n?`Analyze ${size?'':'all '}${count(quantity)} game${quantity===1?'':'s'}`:'No games to analyze'
  panel.job={scope,depth,size,workers:Number($('#batchWorkers :checked').value)}
 }
 for(const button of panel.querySelectorAll('[data-preset]'))button.onclick=()=>{
  slider.value=button.dataset.preset
  update()
 }
 slider.focus({preventScroll:true})
 panel.oninput=e=>{
  if(e.target.name==='batchSize')size=Number(e.target.value)
  update()
 }
 update()
}
async function submitBatch(){
 const panel=$('#batchPanel'),button=panel?.querySelector('[data-act="batch"]')
 if(!modal.open||!button||button.disabled)return
 const {scope,depth,size,workers}=panel.job
 button.disabled=true
 const args=[size,...scope]
 const added=await (depth?call('batchDepth',...args,depth,workers):call('all',...args,workers)).catch(err=>{
  button.disabled=false
  panel.querySelector('#batchHint')?.replaceChildren('Couldn’t queue games. Try again.')
  throw err
 })
 if(panel.isConnected)modal.close()
 await refreshBatch()
 toast(!added?'No new games to queue.':added===1?'1 review queued.':count(added)+' reviews queued.')
}
function gameRow(x){
 const won=x.result===(x.side==='w'?'1-0':'0-1')
 const outcome=won?'Win':x.result==='1/2-1/2'?'Draw':/^1-0|^0-1/.test(x.result)?'Loss':'Open'
 const review=!x.level?'Analyze':x.errors?`${x.errors} ${x.errors===1?'drill':'drills'}`:'Reviewed'
 return btn('open:'+x.id,`${sourceMark(x.source)}
  <span><b>${esc(x.side==='w'?x.black:x.white)}</b><small><i class="stone ${x.side==='w'?'light':''}"></i>${colors[x.side]}</small></span>
  <span>${mainTitle(x)}<small>${esc([x.eco,x.opening.split(':').slice(1).join(':').trim()].filter(Boolean).join(' · '))}</small></span>
  <span><b class="outcome ${outcome}">${outcome}</b></span>
  <span>${esc(x.played||'—')}</span>
  <span class="${!x.level?'muted':x.errors?'apricot':'green'}">${review}${x.level>=16?`<small>Depth ${x.level}</small>`:''}</span>${icon('next',16)}`,'game',x.white+' – '+x.black+' · '+x.result)
}
async function library(){
 const token=++serial
 const {total,games}=await call('library',query,offset,sideFilter,filters)
 if(token!==serial||screen!=='Library')return
 // The first import can finish before the next status poll. Keep the
 // Analyze action available immediately when the game rows appear.
 if(total>stats.total){
  const updated=await call('stats')
  if(token!==serial||screen!=='Library')return
  stats=updated
  nav()
 }
 if(offset&&offset>=total){offset=Math.max(0,offset-50);return library()}
 if(!$('#library')){
  content.innerHTML=`<section class="page study" id="library">
   ${row('<h1>Library</h1>',btn('open:0:15','Sample game'+icon('next',15),'quiet'))}
   <div id="batchStatus" class="card"></div>
   <div class="filters"><input type="search" aria-label="Search games" class="grow" id="search" placeholder="Opponent, opening, date…" value="${esc(query)}">
   ${picker('siteFilter','Source',{'':'All sites','Chess.com':'Chess.com',Lichess:'Lichess',local:'PGN'},filters.site)}
   ${picker('side','Your color',colors,sideFilter)}
   ${picker('resultFilter','Result',{'':'All results',win:'Wins',draw:'Draws',loss:'Losses'},filters.result)}
   ${picker('statusFilter','Analysis',{'':'Any review',new:'Unreviewed',done:'Reviewed',drills:'With drills',clean:'No drills'},filters.status)}</div><div id="results"></div></section>`
  for(const key of ['side','site','result','status']){
   $(key==='side'?'#side':'#'+key+'Filter').onchange=e=>{
    if(key==='side')sideFilter=e.target.value
    else filters[key]=e.target.value
    offset=0;library()
   }
  }
  $('#search').oninput=e=>{
   query=e.target.value;offset=0;serial++;clearTimeout(searchTimer)
   searchTimer=setTimeout(()=>{if(screen==='Library')library()},160)
  }
 }
 paintBatch()
 const filtered=query||sideFilter||Object.values(filters).some(Boolean)
 $('#results').innerHTML=total?`<div class="resultInfo">${row(`<div><b>${count(total)} games</b> ${filtered?btn('resetSearch','Reset','link'):''}</div>`,state.waiting?btn('all','Analyze games','link'):'')}</div>
 <div class="card list"><div class="game thead"><span>Site</span><span>Opponent</span><span>Opening</span><span>Result</span><span>Date</span><span>Review</span><span></span></div>
 ${games.map(gameRow).join('')}</div>${pagination(offset,games.length,total,'page',50)}`:
 `<div class="card empty"><h2>${filtered?'No matching games':'Your games in one place'}</h2><p>${filtered?'Try another opening or player.':'Sync either account or import PGNs.'}</p>${filtered?btn('resetSearch','Clear filters'):btn('sync','Sync games','primary')}</div>`
}
function mini(x){
 const layout=layoutOf(x)
 return `<div class="mini" aria-hidden="true">${Array.from({length:64},(_,i)=>{
  const p=layout[x.side==='b'?63-i:i]
  return `<i>${p==='.'?'':`<img src="${pieceSrc(p)}" draggable="false">`}</i>`
 }).join('')}</div>`
}
function positionTitle(x){
 return `${sourceMark(x.source)}<span class="truncate">${esc(x.side==='w'?x.black:x.white)}</span>`
}
function positionRow(x){
 const label=!x.due?'New':x.box?'Solved':'Retry'
 const number=x.fen.split(' ')[5]
 return btn(`drill:${x.game}:${x.ply}`,`${mini(x)}
 <span class="positionMeta"><b>${positionTitle(x)}</b><small>${mainTitle(x)}</small><small>${esc(x.played)} · ${x.side==='w'?'White':'Black'} · Move ${number}</small></span>
 <span class="positionTag">${esc(label)}</span>${icon('next',15)}`,'positionRow')
}
function practiceThemes(info){
 if(!info.group.length)return ''
 return `<section class="card themeQueue"><h3>Practice by theme</h3>
 ${info.group.map(x=>btn('practiceTheme:'+x.theme,`<span class="grow">${esc(x.theme)}</span><b>${count(x.n)}</b>${icon('next',14)}`,'line '+(x.theme===theme?'selected':''))).join('')}</section>`
}
function featured(x){
 const idea=(x.side==='w'?'White':'Black')+' to move'
 return `<div class="card featured">
  ${btn(`drill:${x.game}:${x.ply}`,mini(x),'boardPreview','Open position')}
  <div><div class="kicker">${esc(theme||'Up next')}</div><h2>${esc(idea)}</h2>
  <div class="opponent">${positionTitle(x)}</div><small>${mainTitle(x)} · ${esc(x.played)}</small>
  <div class="studyTools">${btn(`drill:${x.game}:${x.ply}`,icon('play',16)+'Start practice','primary')}</div>
  </div></div>`
}
function emptySet(){
 const filtered=theme||study.eco||study.side
 const message=stats.done>0&&({new:'No new positions',missed:'Nothing to retry',solved:'No solved positions yet'})[study.mode]
 const analyze=stats.total>stats.done?btn('full','Analyze games','primary'):''
 const button=filtered?btn('clearStudy','Reset filters'):message?btn('mode:','All positions'):analyze||btn('nav:Library','Open library','primary')
 return `<section class="card empty">${icon('Train',34)}<h2>${filtered?'No matches':message||'No positions yet'}</h2>
 ${!filtered&&!message?'<p>Analyze your games to find practice positions.</p>':''}
 ${button} ${filtered?'':!message?btn('drill:0:16','Try sample','quiet'):study.mode==='new'?analyze:''}</section>`
}
async function patterns(){
 if(screen==='Patterns')return dashboard()
 const token=++serial
 study.mode??='new'
 const [info,openings]=await Promise.all([call('insights',theme,study),call('codes')])
 if(token!==serial)return
 if(study.offset&&study.offset>=info.total){study.offset=Math.max(0,study.offset-12);return patterns()}
 deck=info.items
 const codes=Object.fromEntries(openings.map(x=>[x.eco,x.eco+' · '+x.name]))
 const tags=Object.fromEntries(info.group.map(x=>[x.theme,`${x.theme} (${x.n})`]))
 if(theme&&!tags[theme])tags[theme]=theme+' (0)'
 const top=deck[0]
 const filters=`<div class="filters">${picker('studyEco','Opening',{'':'All openings',...codes},study.eco)}
 ${picker('studySide','Your color',colors,study.side)}
 ${picker('studyTag','Theme',{'':'All themes',...tags},theme)}
 ${study.side||study.eco||theme?btn('clearStudy','Reset','link'):''}</div>`
 const modes=[['new','New'],['missed','Retry'],['solved','Solved'],['','All']]
 const tabs=`<div class="segment">${modes.map(([k,label])=>btn('mode:'+k,label,study.mode===k?'selected':'')).join('')}</div>`
 const list=top?`<section class="card positions">${row(`<h3>${count(info.total)} position${info.total===1?'':'s'}</h3>`,`<small>Set of ${deck.length}</small>`)}
 ${deck.map(positionRow).join('')}${pagination(study.offset||0,deck.length,info.total,'studyPage',12)}</section>`:''
 const sidebar=practiceThemes(info)
 content.innerHTML=`<section class="page study">${row('<h1>Practice</h1>',tabs)}
 ${filters}<div class="studyGrid practice">
 ${sidebar?'<aside>'+sidebar+'</aside>':''}
 <div class="studyResults">${top?featured(top):emptySet()}${list}</div></div></section>`
 for(const [id,key] of [['studyEco','eco'],['studySide','side'],['studyTag','theme']]){
  const el=$('#'+id)
  if(el)el.onchange=e=>{
   if(key==='theme')theme=e.target.value
   else {study[key]=e.target.value;theme=''}
   study.offset=0;content.scrollTop=0;patterns()
  }
 }
}
function startPractice(id,at){
 const found=deck.findIndex(x=>x.game===id&&x.ply===at)
 const cards=found<0?[{game:id,ply:at}]:deck.slice(found).concat(deck.slice(0,found))
 session={cards:cards.map(x=>({...x})),index:0,streak:0,bestStreak:0}
 return playCard(0)
}
async function playCard(i){
 if(pending)return
 if(!session||i>=session.cards.length){
  if(session)toast(`${session.cards.filter(x=>x.solved).length} of ${session.cards.length} solved`+(session.bestStreak>1?` · Best streak ${session.bestStreak}`:''))
  session=null
  stats=await call('stats')
  return page('Train')
 }
 session.index=i
 const card=session.cards[i]
 await openGame(card.game,card.ply,true)
 if(drill&&card.assisted)drill.reveal=true
}
