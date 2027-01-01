'use strict'
let filters={},study={},focusEco='B01',session=null,deck=[],searchTimer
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
function paintBatch(){
 const el=$('#batchStatus')
 if(!el)return
 const {waiting,active,paused}=state
 const remaining=stats.total-stats.done
 const progress=`<div class="meter"><i style="width:${100*stats.done/(stats.total||1)}%"></i></div>`
 const buttons=waiting?btn('pauseBatch',icon(paused?'play':'pause',15)+(paused?'Resume':'Pause'))+btn('clear','Clear queue','quiet'):
   !stats.total?btn('sync','Sync games','primary'):btn('full',icon('Tactics',17)+'Analyze games','primary')
 const message=waiting?`${paused?'Paused':'Analyzing'} · ${count(waiting)} waiting${active&&paused?' · Finishing current game':''}`:active?'Analyzing game…':remaining?`${count(remaining)} left`:'Up to date'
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
 Object.assign(state,{depth:s.depth,waiting:s.waiting,paused:s.paused,queued:s.queued,active:s.active})
 paintBatch()
}
async function batchDialog(kind,side){
 const filtered=kind==='all'&&screen==='Library'
 const filter=kind==='scope'?[focusEco,side]:kind==='selection'?[study.eco||'',study.side||'']:filtered?[query,sideFilter]:['','']
 const opts=filtered?{...filters}:{},origin=screen
 const search=depth=>call('library',filter[0],0,filter[1],{...opts,depth})
 const initial=await search(maxDepth)
 // A background review may refresh this page while the count is loading.
 if(screen!==origin||modal.open)return
 if(!initial.below)return toast('All matching games are at depth 30.')
 const summary=[filter[0],filter[1]&&colors[filter[1]],opts.site,opts.result].filter(Boolean).map(esc).join(' · ')
 const depths=Array.from({length:maxDepth-minDepth+1},(_,i)=>minDepth+i)
 const workers=Array.from({length:state.workerLimit||1},(_,i)=>[i+1,`${i+1} worker${i?'s':''}`])
 const choices=[...(initial.unreviewed?[[0,'Quick review']]:[]),...depths.map(d=>[d,'Depth '+d])]
 modal.innerHTML=row('<h2>Batch analysis</h2>',btn('close',icon('close'),'quiet','Close'))+
   `<p>${summary||'Entire library'}</p><div class="batchOptions">
    ${picker('batchTarget','Analysis depth',Object.fromEntries(choices),String(initial.unreviewed?0:maxDepth))}
    ${picker('batchWorkers','Parallel workers',Object.fromEntries(workers),String(workerCount()))}</div>
    <div id="batchSizes"></div>`
 modal.reviewFilter=filter;modal.batchFilters=opts
 const depthSelect=$('#batchTarget'),workerSelect=$('#batchWorkers'),sizes=$('#batchSizes')
 const update=async()=>{
  const depth=Number(depthSelect.value)
  workerSelect.hidden=!depth
  sizes.innerHTML=''
  const data=depth&&depth!==maxDepth?await search(depth):initial
  if(!sizes.isConnected||Number(depthSelect.value)!==depth)return
  const n=depth?data.below:data.unreviewed
  const note=depth?'Saves each position · Reuses shared moves':'Unreviewed games · Newest first'
  sizes.innerHTML=`<p class="muted">${n?note:'Already reviewed at this depth.'}</p>`+
   (n?[1,10,50,100,500].filter(k=>k<n).map(k=>btn('batch:'+k,k===1?'Latest game'+icon('next'):'Latest '+k+icon('next'),'line')).join('')+
   btn('batch:0',`Analyze all ${count(n)}${depth?' at depth '+depth:''}`+icon('arrow'),'primary wide'):'')
 }
 depthSelect.onchange=update
 modal.showModal()
 await update()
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
 const {total,games,below}=await call('library',query,offset,sideFilter,filters)
 if(token!==serial||screen!=='Library')return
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
 $('#results').innerHTML=total?`<div class="resultInfo">${row(`<div><b>${count(total)} games</b> ${filtered?btn('resetSearch','Reset','link'):''}</div>`,below?btn('all',`Analyze ${filtered?'matches':'in batches'}${icon('next',14)}`,'link'):'')}</div>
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
function positionRow(x,train){
 const label=train?x.due>stats.today?'Scheduled':!x.due?'New':x.box?'Due':'Retry':x.theme
 const number=x.fen.split(' ')[5]
 return btn(`${train?'drill':'open'}:${x.game}:${x.ply}`,`${mini(x)}
 <span class="positionMeta"><b>${positionTitle(x)}</b><small>${mainTitle(x)}</small><small>${esc(x.played)} · ${x.side==='w'?'White':'Black'} · Move ${number}</small></span>
 <span class="positionTag">${esc(label)}${train&&x.due>stats.today?`<small>${esc(x.due)}</small>`:''}</span>${icon('next',15)}`,'positionRow')
}
function scoreSplit(focus){
 if(!focus.codes.length)return ''
 const options=focus.codes.map(x=>`<option value="${esc(x.eco)}" ${x.eco===focus.eco?'selected':''}>${esc(x.eco)} · ${esc(x.name)} (${x.n})</option>`).join('')
 return `<section class="card openingCard"><h3>Opening results</h3><select id="eco" aria-label="Opening results" class="wide">${options}</select>`+
 ['w','b'].map(side=>{
  const x=focus.sides.find(i=>i.side===side)
  if(!x)return ''
  const loss=x.n-x.wins-x.draws-x.unfinished,tags=focus.themes.filter(t=>t.side===side)
  return `<div class="openingSide">${btn('opening:'+side,`<i class="stone ${side==='w'?'light':''}"></i><b class="grow">${colors[side]}</b><span>${x.wins} W &nbsp; ${x.draws} D &nbsp; ${loss} L</span>`+icon('next',15),'line')}
  <div class="split"><i style="flex:${x.wins}"></i><i style="flex:${x.draws}"></i><i style="flex:${loss}"></i><i style="flex:${x.unfinished}"></i></div>
  ${row(`<small>${x.reviewed} of ${x.n} reviewed</small>`,x.reviewed<x.n?btn('scope:'+side,'Analyze','link'):'')}
  ${tags.map(t=>btn(`examples:${side}:${t.theme}`,`<span class="grow">${esc(t.theme)}</span>${t.games} games`+icon('next',15),'line patternCue')).join('')}</div>`
 }).join('')+'</section>'
}
async function showExamples(side,tag){
 const token=serial,items=await call('examples',focusEco,side,tag)
 if(token!==serial||modal.open)return
 modal.innerHTML=row(`<h2>${esc(tag)}</h2>`,btn('close',icon('close'),'quiet','Close'))+
 `<small>${esc(focusEco)} · ${colors[side]} · First 12 moves</small>${gap}`+
 items.map(x=>btn(`open:${x.game}:${x.ply}`,positionTitle(x)+`<small>${esc(x.played)}</small>`+icon('next',15),'line')).join('')
 modal.showModal()
}
function themeList(info){
 const max=info.group[0]?.games||1
 return `<section class="card ranks">${row('<h3>Recurring mistakes</h3>','<small>Games</small>')}
 ${info.group.map(x=>btn('theme:'+(theme===x.theme?'':x.theme),`<span>${esc(x.theme)}</span><b>${count(x.games)}</b>
 <div class="meter"><i style="width:${100*x.games/max}%"></i></div><small>${x.white} W · ${x.games-x.white} B</small>`,theme===x.theme?'selected':'',`${x.n} positions · ${x.white} as White · ${x.games-x.white} as Black`)).join('')||'<p class="muted">No mistakes in this selection.</p>'}</section>`
}
function daily(info){
 const days=[]
 for(let i=6;i>=0;i--){
  const day=new Date(stats.today+'T12:00:00Z')
  day.setUTCDate(day.getUTCDate()-i)
  const iso=day.toISOString().slice(0,10)
  const n=info.week.find(x=>x.day===iso)?.solved||0
  days.push(`<div title="${iso} · ${n} solved"><i style="--fill:${Math.min(n,5)*20}%">${n||'·'}</i><small>${'SMTWTFS'[day.getUTCDay()]}</small></div>`)
 }
 return `<section class="card">${row('<h3>Daily goal</h3>',`<b class="apricot">${count(stats.daily)} / 5</b>`)}<div class="days">${days.join('')}</div></section>`
}
function practiceThemes(info){
 if(!info.group.length)return ''
 return `<section class="card themeQueue">${row('<h3>Practice by theme</h3>','<small>Due</small>')}
 ${info.group.map(x=>btn('practiceTheme:'+x.theme,`<span class="grow">${esc(x.theme)}</span><b>${count(x.due)}</b>${icon('next',14)}`,'line '+(x.theme===theme?'selected':''))).join('')}</section>`
}
function featured(x,train){
 const idea=train?(x.side==='w'?'White':'Black')+' to move':x.theme
 return `<div class="card featured">
  ${btn(`${train?'drill':'open'}:${x.game}:${x.ply}`,mini(x),'boardPreview','Open position')}
  <div><div class="kicker">${train?'Up next':'Study position'}</div><h2>${esc(idea)}</h2>
  <div class="opponent">${positionTitle(x)}</div><small>${mainTitle(x)} · ${esc(x.played)}</small>
  ${!train&&cues[x.theme]?`<p>${esc(cues[x.theme])}</p>`:''}
  <div class="studyTools">${train?btn(`drill:${x.game}:${x.ply}`,icon('play',16)+'Start practice','primary'):btn(`open:${x.game}:${x.ply}`,'Review'+icon('arrow',16),'primary')+btn('trainScope','Train set')}</div>
  </div></div>`
}
function emptySet(train){
 const filtered=theme||study.eco||study.side||study.mode
 const caught=study.mode==='due'&&!stats.due
 return `<section class="card empty">${icon(train?'Train':'Patterns',34)}<h2>${caught?'All caught up':filtered?'No matches':'No positions yet'}</h2>
 <p>${filtered?'Try the full set.':'Analyze your games to find practice positions.'}</p>
 ${filtered?btn('clearStudy','All positions'):stats.total>stats.done?btn('full','Analyze games','primary'):btn('nav:Library','Open library','primary')} ${btn('drill:0:16','Try sample','quiet')}</section>`
}
async function patterns(){
 const token=++serial,train=screen==='Train'
 if(study.mode===undefined)study.mode=train&&stats.due?'due':''
 const [info,focus]=await Promise.all([call('insights',theme,study),call('opening',focusEco)])
 if(token!==serial)return
 if(study.offset&&study.offset>=info.total){study.offset=Math.max(0,study.offset-12);return patterns()}
 focusEco=focus.eco
 deck=info.items
 const codes=Object.fromEntries(focus.codes.map(x=>[x.eco,x.eco+' · '+x.name]))
 const tags=Object.fromEntries(info.group.map(x=>[x.theme,`${x.theme} (${x.n})`]))
 const title=train?'Practice':'Patterns'
 const top=deck[0]
 const filters=`<div class="filters">${picker('studyEco','Opening',{'':'All openings',...codes},study.eco)}
 ${picker('studySide','Your color',colors,study.side)}
 ${train?picker('studyTag','Theme',{'':'All themes',...tags},theme):theme?btn('theme:',esc(theme)+icon('close',14)):' '}
 ${study.side||study.eco||theme?btn('clearStudy','Reset','link'):''}</div>`
 const modes=[['due','Due'],['new','New'],['missed','Retry'],['','All']]
 const tabs=`<div class="segment">${modes.map(([k,label])=>btn('mode:'+k,label,study.mode===k?'selected':'')).join('')}</div>`
 const list=top?`<section class="card positions">${row(`<h3>${count(info.total)} position${info.total===1?'':'s'}</h3>`,train?`<small>Set of ${deck.length}</small>`:`<small>${theme?esc(theme):'All themes'}</small>`)}
 ${deck.map(x=>positionRow(x,train)).join('')}${pagination(study.offset||0,deck.length,info.total,'studyPage',12)}</section>`:''
 content.innerHTML=`<section class="page study">${row(`<div><h1>${title}</h1><small>${train?count(stats.due)+' due today':count(stats.done)+' of '+count(stats.total)+' games reviewed'}</small></div>`,train?tabs:stats.total>stats.done?btn('selection',icon('Tactics',16)+(study.eco||study.side?'Analyze matches':'Analyze games')):btn('nav:Library','Library'+icon('next',15)))}
 ${filters}<div class="studyGrid ${train?'practice':''}">
 <aside>${train?daily(info)+practiceThemes(info):themeList(info)+scoreSplit(focus)}</aside>
 <div>${top?featured(top,train):emptySet(train)}${list}</div></div></section>`
 if($('#eco'))$('#eco').onchange=e=>{focusEco=e.target.value;patterns()}
 for(const [id,key] of [['studyEco','eco'],['studySide','side'],['studyTag','theme']]){
  const el=$('#'+id)
  if(el)el.onchange=e=>{
   if(key==='theme')theme=e.target.value
   else {study[key]=e.target.value;theme='';if(key==='eco'&&study.eco)focusEco=study.eco}
   study.offset=0;patterns()
  }
 }
}
function startPractice(id,at){
 const found=deck.findIndex(x=>x.game===id&&x.ply===at)
 const cards=found<0?[{game:id,ply:at}]:deck.slice(found).concat(deck.slice(0,found))
 session={cards,index:0}
 return playCard(0)
}
async function playCard(i){
 if(pending)return
 if(!session||i>=session.cards.length){
  if(session)toast(`${session.cards.filter(x=>x.solved).length} of ${session.cards.length} solved`)
  session=null
  stats=await call('stats')
  return page('Train')
 }
 session.index=i
 const card=session.cards[i]
 await openGame(card.game,card.ply,true)
 if(drill&&card.assisted)drill.reveal=true
}
