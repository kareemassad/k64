'use strict'
const $=s=>document.querySelector(s), content=$('#content'), modal=$('#modal')
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const pieces=Object.fromEntries(['w','b'].flatMap(c=>[...'KQRBNP'].map(p=>[c+p,c+p+'.svg'])))
const paths={
 settings:'M4 6h5m4 0h7M4 12h10m4 0h2M4 18h3m4 0h9M13 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M11 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 play:'M6 3l14 9-14 9Z',pause:'M6 4h3v16H6zM15 4h3v16h-3z',
 clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2',
 Openings:'M12 6C8 3 5 3 2 4v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-3-1-6-1-10 2v14',
 Tactics:'M14 2 4 14h7l-1 8 10-12h-7z',
 Strategy:'M4 20h16M6 17c0-4 6-5 6-9l-6 4-3-3 6-6 1-2 3 2c6 2 6 8 6 14zM10 6h.1',
 key:'M8 14l-5 5v2h3l1-2h2v-2l3-3a6 6 0 1 0-4-4z M16 7h.01',
 best:'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0M10 6v8M6 10h8',
 line:'M4 22V4l5-2 6 3 5-2v11l-5 2-6-3-5 2',
 retry:'M3 11a9 9 0 1 1 3 8M3 4v7h7',
 Review:'M3 3h18v18H3z M3 9h18M3 15h18M9 3v18m6-18v18',
 Library:'M4 4v16M8 4v16M12 4v16M15 4l5 16',
 Patterns:'M4 20v-7h3v7zM11 20V4h3v16zM18 20V9h3v11z',
 Train:'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 12l9-9',
 flip:'M5 6h14l-4-4M19 18H5l4 4M19 6l-4 4M5 18l4-4',
 back:'m15 5-7 7 7 7',next:'m9 5 7 7-7 7',first:'M5 5v14M18 5l-7 7 7 7',last:'M19 5v14M6 5l7 7-7 7',
 arrow:'M3 12h17m-6-6 6 6-6 6',close:'M6 6l12 12M6 18 18 6'
}
const icon=(i,s=18)=>`<svg width="${s}" height="${s}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[i]}"/></svg>`
const call=(op,...args)=>window.__TAURI__.core.invoke('dispatch',{op,args})
let timer
function toast(msg){ clearTimeout(timer);$('#toast').textContent=msg;$('#toast').hidden=false;timer=setTimeout(()=>$('#toast').hidden=true,4500) }
window.addEventListener('unhandledrejection',ev=>toast(ev.reason?.message||ev.reason))
const btn=(act,label,cls='',title='')=>`<button data-act="${act}" class="${cls}" title="${esc(title)}">${label}</button>`
const row=(a,b)=>`<div class="row between">${a}${b}</div>`
const gap='<div class="space"></div>'
let g,ply=0,screen='Review',tab='Review',flip=false,stats={},state={},drill=null,pv=null,query='',sideFilter='',offset=0,theme='',site='PGN',pending=false,serial=0
const grades={Book:['▤','#8275b8'],Best:['★','#288b78'],Good:['✓','#657eaf'],Inaccuracy:['?!','#b6912d'],Mistake:['?','#d17332'],Blunder:['??','#dc5260'],Idea:['!','#8170ce']}
const badge=(grade,cls='grade')=>grades[grade]?`<span class="${cls}" style="--color:${grades[grade][1]}" title="${grade}">${grades[grade][0]}</span>`:''
const move=r=>r.ply?`${r.number}${r.white?'.':'...'} ${r.san}`:'Start'
const ev=r=>r.cp==null?'':r.mate!=null?(r.mate===0?'Mate':(r.mate<0?'−':'')+'M'+Math.abs(r.mate)):(r.cp>0?'+':'')+(r.cp/100).toFixed(2)
const mainTitle=g=>esc(g.opening.split(':')[0])
function nav(){
 $('#nav').innerHTML=['Library','Review','Patterns','Train'].map(k=>btn('nav:'+k,icon(k)+k+(k==='Train'&&stats.due?` <small>${stats.due}</small>`:''),k===screen?'on':'')).join('')
 $('#total').textContent=`${stats.done} / ${stats.total} games reviewed`
 $('#goal').innerHTML=`<svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="9" fill="none" stroke="#3e405a" stroke-width="3"/><circle cx="12" cy="12" r="9" fill="none" stroke="#ffb57a" stroke-width="3" pathLength="5" stroke-dasharray="${Math.min(stats.daily,5)} 5" transform="rotate(-90 12 12)"/></svg> ${stats.daily} / 5 today`
}
function board(){
 const r=drill?.played||pv?.rows[pv.i]||g.data[ply],marks=[r.uci.slice(0,2),r.uci.slice(2,4)]
 const arrangement=layoutOf(r)
 let cells=''
 for(let i=0;i<64;i++){
   let j=flip?63-i:i,rank=8-(j>>3),file='abcdefgh'[j%8],name=file+rank,p=arrangement[j]
   let pic=p==='.'?'':`<img src="${pieceSrc(p)}" draggable="false">`
   let grade=!drill&&!g.id&&ply===15?'Idea':r.grade
   cells+=`<div data-square="${name}" class="sq ${(i%8+(i>>3))%2?'dark':''} ${marks.includes(name)?'last':''}">${i%8?'':`<span class="coord">${rank}</span>`}${i<56?'':`<span class="coord file">${file}</span>`}${pic}${!pv&&(!drill||drill.played)&&marks[1]===name?badge(grade,'badge'):''}</div>`
 }
 const regular=!drill&&!pv,showGrade=regular&&!coachingView()&&!isGuide()
 const best=g.data[ply-1]?.pv?.[0]
 if(showGrade&&r.drop>=5&&best)cells+=boardArrow([best.slice(0,2),best.slice(2,4)])
 else if(regular&&!coachingView()&&!g.id&&ply===15)cells+=boardArrow(['d2','a5'])
 const value=drill?.played?chance(r):regular&&g.level?metrics(g).chances[ply]:50
 const label=drill?.played||regular&&g.level?evalText(r):''
 const tools=regular||isGuide()?'':`<div class="tools">${btn('flip',icon('flip'),'','Flip board')}<div class="grow"></div>${drill?`<span>${drill.solved?'Solved':drill.white?'White to move':'Black to move'}</span>`:`${btn('first',icon('first'))}${btn('back',icon('back'))}<span>${pv.i+1} / ${pv.rows.length}</span>${btn('next',icon('next'))}${btn('last',icon('last'))}`}<div class="grow"></div>${btn('exit','Back')}</div>`
 return `<div class="left">${isGuide()||coachingView()?playerBar(flip):""}<div class="boardrow"><div class="evalbar ${pv?'lineEval':''} ${flip?'flip':''} ${value<50?'behind':''}"><i style="height:${value}%"></i><b>${label}</b></div><div class="board ${drill&&!drill.played&&!pending||coachingView()?'active':''}">${cells}</div></div>${isGuide()||coachingView()?playerBar(!flip):""}${tools}</div>`
}
function centerMove(){
 const active=$('.moves [aria-current]')
 if(active) $('.moves').scrollTop=active.offsetTop-($('.moves').clientHeight-active.offsetHeight)/2
}
window.addEventListener('resize',centerMove)
function render(duration=145){
 if(!g)return
 cancelDetachedSearch()
 if(isGuide()){
  const row=drill?.played||pv?.rows[pv.i]||g.data[ply]
  if(!syncWalk(row,duration)){
   nav()
   const side=!g.level?waiting():guide.page==='walk'?walk():summary()
   content.innerHTML=`<div class="workspace guided">${board()}<section class="panel guidedPanel${autoplay?' playing':''}">${side}</section></div>`
   rememberBoard($('.board'),row)
  }
  centerMove()
  if(g.level&&!transit&&guide.topic==null&&guide.page==='walk'&&!pv&&!drill&&momentsList().includes(ply))guide.seen.add(ply)
  mountHistory()
  if(!g.level)beginReview()
  return
 }
 nav()
 let body,actions='',r=g.data[ply]
 if(drill){
  const status=drill.solved?'Solved':drill.tried?'Try again':(drill.white?'White':'Black')+' to move'
  const x=g.data[drill.ply]
  body=`<div class="kicker">${session?`Practice · ${session.index+1} of ${session.cards.length}`:'Practice'}</div>${gap}
  <h2>${status}</h2><p class="explain">${esc(pending?'Checking…':drill.message||'Find the best move.')}</p>
  ${drill.hint||drill.solved?`<div class="coach">${esc(x.theme)} · ${esc(cues[x.theme]||'Look at forcing replies.')}</div>`:''}
  <div class="studyTools">${drill.tried&&!drill.solved?btn('missTry','Show miss'):''}
  ${drill.hint||drill.solved?'':btn('trainHint','Hint')}
  ${btn('solution',icon('line')+(drill.solved?'Best line':'Show solution'))}</div>
  ${session?`<div class="roundDots">${session.cards.map((c,i)=>btn('card:'+i,String(i+1),i===session.index?'active':c.solved?'solved':'')).join('')}</div>`:''}
  ${btn('nav:Train',icon('back')+'Practice list','quiet')}`
  actions=btn('exit','Review game')+btn('nextDrill',(!session||session.index+1===session.cards.length?'Finish':'Next puzzle')+icon('arrow'),'primary')
 }
 else{
  if(tab==='Coach'&&(!context||context.id!==g.id||context.ply!==ply))context={id:g.id,ply,focus:0}
  body='<div class="scroll" id="observations"></div>'
  actions=tab==='Coach'?coachActions():''
 }
 const normal=!pv&&!drill,open=normal&&tab==='Coach'
 const meta=[g.id?g.opening.split(':')[0]:'Guided example',g.played].filter(Boolean).map(esc).join(' · ')
 const title=open?(r.fen.split(' ')[1]==='w'?'White':'Black')+' to move':mainTitle(g)
 content.innerHTML=`<div class="workspace ${normal?'coaching':'variation'}">${board()}<section class="panel rv-side"><div class="page-head"><h2>${title}</h2><div class="muted">${meta}</div></div>${normal?body:'<div class="scroll">'+body+'</div>'}${actions?'<div class="action">'+actions+'</div>':''}</section></div>`
 const selected=$('.moves [aria-current]')
 if(selected) $('.moves').scrollTop=selected.offsetTop-$('.moves').clientHeight/2
 if(open)mountCoach()
}
async function page(to){
 serial++;leaveTrial();tab='Review';screen=to;cancelDetachedSearch();nav();content.scrollTop=0
 if(to==='Review')render()
 else if(to==='Library')await library()
 else await patterns()
}
function jump(i){
 if(drill)return
 if(isGuide()&&!pv&&g.level){guide.page='walk';guide.topic=null;guide.inspected=null}
 stopPlayback()
 if(pv)pv.i=Math.max(0,Math.min(pv.rows.length-1,i))
 else ply=Math.max(0,Math.min(g.data.length-1,i))
 render()
}
async function openGame(id,i,practice=false){
 const token=++serial,obj=await call('game',id)
 if(token!==serial)return
 g=obj;screen='Review';tab='Review';pv=drill=null;flip=g.side==='b'&&!!g.id
 newGuide(i??null)
 ply=i??(!g.id?15:0)
 if(practice){
  ply=i-1;flip=!g.data[i].white
  const legal=await call('legal',g.data[ply].fen)
  if(token!==serial)return
  drill={legal,ply:i,white:g.data[i].white}
 }
 render()
}
function importForm(){
 modal.innerHTML=`${row('<h2>Import games</h2>',btn('close',icon('close'),'quiet'))}<p class="muted">Duplicates are skipped.</p>
 <div class="tabs">${['PGN','File','Chess.com','Lichess'].map(s=>btn('site:'+s,s==='File'?'PGN files':s,s===site?'on':'')).join('')}</div>
 ${site==='PGN'?'<label>Paste one or more games</label><textarea class="wide" id="pgn" placeholder="[Event &quot;Rapid&quot;]&#10;…&#10;1. e4 d5 2. exd5 Qxd5"></textarea>':''}
 <label>${['PGN','File'].includes(site)?'Usernames (optional)':'Public username'}</label><input id="user" class="wide" autocomplete="off" placeholder="${['PGN','File'].includes(site)?'Separate names with commas':'Username'}">
 ${['PGN','File'].includes(site)?`<label>Default side</label><select class="wide" id="side"><option value="w">White</option><option value="b">Black</option></select><small>Only matching games are imported.</small>`:
 `<label>Standard games</label><select class="wide" id="limit"><option value="30">Last 30</option><option value="100">Last 100</option><option value="0">Full public history</option></select>${gap}<small>One-time import. Use Sync for automatic updates.</small>`}
 ${gap}<div id="warning" class="red"></div>${btn('submit',site==='File'?'Select PGN files':'Import games','primary wide')}`
 if(!modal.open)modal.showModal()
}
function assist(){
 drill.reveal=true
 if(session)session.cards[session.index].assisted=true
}
async function action(act){
 const [a,b,c]=act.split(':'),i=+(b||0)
 switch(a){
 case 'focus':return inspectPosition()
 case 'closeFocus':guide.inspected=null;return render()
 case 'deepLine':return demonstrate(false,true)
 case 'topic':return showTopic(i)
 case 'play':case 'pause':return togglePlayback()
 case 'nav':stopPlayback();if(b===screen&&b==='Review'){if(drill||pv||tab==='Coach')return action('exit');guide.page='summary';return render()}theme='';study={};if(b!=='Review')trail=[];importingHere=false;return page(b)
 case 'advance':if(!pending)return advance();return
 case 'previousKey':return advance(true)
 case 'restart':newGuide();return advance()
 case 'reviewTry':return reviewTry()
 case 'pieceHint':if(drill&&!pending){drill.reveal=true;select(g.data[drill.ply-1].pv[0].slice(0,2))}return
 case 'stopLine':{
  if(!pv)return
  const {resume,from,back}=pv
  leaveTrial()
  tab=from;ply=back;drill=resume
  if(drill&&!drill.guided&&!drill.solved)drill.played=null
  return render()
 }
 case 'branch':if(pv&&i!==pv.index)return showBranch(pv,i);return
 case 'follow':return demonstrate(true)
 case 'demonstrate':return demonstrate()
 case 'connections':return connections()
 case 'visit':{
  const target=guide.groups[i].games[+c]
  modal.close();leaveTrial()
  guide.related.clear()
  trail.push({id:g.id,ply,flip,guide})
  return openGame(target.game,target.ply)
 }
 case 'return':{
  const orig=trail.pop()
  if(!orig)return
  leaveTrial()
  const token=++serial,obj=await call('game',orig.id)
  if(token!==serial)return
  g=obj;guide=orig.guide;ply=orig.ply;flip=orig.flip;return render()
 }
 case 'why':return explainMove()
 case 'tab':{
  if(pv)await action('stopLine')
  if(b==='Coach'){leaveTrial();guide.topic=null;if(guide.page!=='walk')guide.page='walk'}
  tab=b;return render()
 }
 case 'decision':tab='Coach';return jump(ply-1)
 case 'fact':{
  const c=context;c.focus=(c.focus+i+c.facts.length)%c.facts.length
  mountCoach();return
 }
 case 'compare':return compare()
 case 'resetCoach':context.result=null;return render()
 case 'line':return comparedLine(i)
 case 'open':if(modal.open)modal.close();trail=[];importingHere=false;return openGame(i,c===undefined?null:+c)
 case 'drill':return startPractice(i,+c)
 case 'ply':return jump(i)
 case 'first':return jump(0)
 case 'back':return jump((pv?.i??ply)-1)
 case 'next':return jump((pv?.i??ply)+1)
 case 'last':return jump(99999)
 case 'flip':flip=!flip;return render()
 case 'exit':if(pv)return action('stopLine');if(pending)return;if(tab==='Coach'&&!pv)return action('tab:Review');stopPlayback();if(drill){ply=drill.ply;if(!drill.guided)flip=g.side==='b'&&!!g.id}pv=drill=null;return render()
 case 'trainHint':assist();drill.hint=true;select(g.data[drill.ply-1].pv[0].slice(0,2));return
 case 'solution':assist();drill.hint=true;return demonstrate()
 case 'missTry':drill.played=drill.lastTry;assist();return demonstrate(true)
 case 'card':return playCard(i)
 case 'nextDrill':return playCard((session?.index??0)+1)
 case 'studyPage':study.offset=Math.max(0,study.offset+i);content.scrollTop=0;return patterns()
 case 'trainScope':study.mode='';return page('Train')
 case 'clearStudy':theme='';study={mode:''};return patterns()
 case 'mode':study.mode=b;study.offset=0;return patterns()
 case 'pauseBatch':await call('pauseBatch',!state.paused);return refreshBatch()
 case 'practiceTheme':theme=b;study.mode='';study.offset=0;return patterns()
 case 'selection':case 'full':case 'scope':case 'all':return batchDialog(a,b)
 case 'batch':{
  const depth=Number($('#batchTarget').value),workers=Number($('#batchWorkers').value)
  modal.close()
  const args=[i,...modal.reviewFilter,modal.batchFilters]
  const added=depth?await call('batchDepth',...args,depth,workers):await call('all',...args)
  await refreshBatch()
  return toast(added===1?'1 review queued.':added.toLocaleString()+' reviews queued.')
 }
 case 'analyze':return beginReview()
 case 'depth':
  document.querySelector('.more')?.removeAttribute('open')
  return depthDialog()
 case 'saveDepth':case 'runDepth':return saveDepth(a==='runDepth')
 case 'pauseDepth':await call('pauseDepth',!state.depth?.paused);return refreshBatch()
 case 'stopDepth':
  modal.close()
  await call('stopDepth')
  await refreshBatch()
  return toast('Deep reviews stopped. Saved reviews kept.')
 case 'sync':return fetchGames()
 case 'lineStep':if(pv){stopPlayback();pv.i=i;render()}return
 case 'clear':await call('clear');await refreshBatch();return toast('Waiting reviews cleared. The current game will finish.')
 case 'similar':theme=b;return page('Patterns')
 case 'theme':theme=b;study.offset=0;return patterns()
 case 'examples':return showExamples(b,c)
 case 'opening':filters={};query=focusEco;sideFilter=b;offset=0;return page('Library')
 case 'resetSearch':resetLibrary();return library()
 case 'page':offset+=i;content.scrollTop=0;return library()
 case 'import':return importForm()
 case 'close':return modal.close()
 case 'site':site=b;return importForm()
 case 'submit':{
  const user=$('#user').value.trim(),text=$('#pgn')?.value||''
  if((site==='PGN'&&!text.trim())||(!['PGN','File'].includes(site)&&!user)){ $('#warning').textContent='Enter a game or username first.';return }
  const ok=await call('import',site,user,$('#side')?.value||'w',text,Number($('#limit')?.value||0))
  if(ok){modal.close();importingHere=site==='PGN'||site==='File';trail=[];resetLibrary();await page('Library')}
  else if(state.importing)$('#warning').textContent='An import is already running.'
  break
 }
 }
}
let start=null
function select(s){
 const d=playable();if(!d)return
 const legal=d.legal.filter(u=>u.startsWith(s))
 if(!legal.length)return
 d.selected=s
 document.querySelectorAll('.sq').forEach(el=>{
  el.classList.toggle('sel',el.dataset.square===s)
  el.classList.toggle('target',legal.some(u=>u.slice(2,4)===el.dataset.square))
 })
}
async function play(s){
 const target=playable();if(!target?.selected)return
 const options=target.legal.filter(u=>u.startsWith(target.selected+s))
 if(!options.length)return select(s)
 let u=options[0]
 if(options.length>1){
  u=await new Promise(resolve=>{
   modal.innerHTML='<h3>Promote to</h3>'+gap+options.map(o=>`<button value="${o}">${({q:'Queen',r:'Rook',n:'Knight',b:'Bishop'})[o[4]]}</button>`).join(' ')
   modal.onclick=e=>{if(e.target.value){modal.returnValue=e.target.value;modal.close()}}
   modal.returnValue='';modal.onclose=()=>{resolve(modal.returnValue);modal.onclick=modal.onclose=null};modal.showModal()
  })
  if(!u)return
 }
 if(target!==playable())return
 if(target===context)return compare(u)
 const d=drill
 pending=true;d.message='Checking with Stockfish…';render()
 try{
  const result=await call('answer',g.id,d.ply,u,!!d.reveal)
  if(drill!==d)return
  d.selected=null;d.tried=true;d.solved=result.correct
  d.lastTry=result.position
  if(!d.guided&&session&&d.solved)session.cards[session.index].solved=true
  d.message=result.correct?result.san+' works.':result.san+' falls short.'
  if(d.guided){
   d.message=result.correct?'':result.san+' falls short. Try a different move.'
   d.played=result.position
   if(d.solved&&!d.reveal)guide.fixed.add(d.ply)
  }
  if(d.solved){d.hint=true;d.played=result.position;d.best=u===g.data[d.ply-1].pv[0]}
 }catch{d.message="Couldn’t check that move. Try again."}finally{pending=false;if(drill===d)render()}
}
function clearSelection(){
 const d=playable()
 if(d)d.selected=null
 document.querySelectorAll('.sq.sel,.sq.target').forEach(el=>el.classList.remove('sel','target'))
}
function endDrag(){
 start?.ghost?.remove()
 start?.cell.classList.remove('dragSource')
 start=null
}
document.addEventListener('pointerdown',e=>{
 const cell=e.target.closest('[data-square]'),d=playable()
 if(!cell||!d||!e.isPrimary||e.button!==0)return
 endDrag()
 const s=cell.dataset.square
 const dest=d.selected&&d.legal.some(m=>m.startsWith(d.selected+s))
 const same=s===d.selected
 if(!dest&&!same){
   if(!d.legal.some(m=>m.startsWith(s))){clearSelection();return}
   select(s)
 }
 start={cell,s,same,dest,d,x:e.clientX,y:e.clientY,pointer:e.pointerId}
 if(e.isTrusted)cell.setPointerCapture(e.pointerId)
})
document.addEventListener('pointermove',e=>{
 if(!start||start.dest||e.pointerId!==start.pointer||start.d!==playable())return
 if(!start.ghost){
  if(Math.hypot(e.clientX-start.x,e.clientY-start.y)<5)return
  const piece=start.cell.querySelector('img')
  if(!piece)return
  start.ghost=piece.cloneNode()
  start.ghost.className='dragPiece'
  start.ghost.style.width=piece.getBoundingClientRect().width+'px'
  start.cell.classList.add('dragSource')
  document.body.append(start.ghost)
 }
 start.ghost.style.transform=`translate(${e.clientX}px,${e.clientY}px) translate(-50%,-50%)`
})
document.addEventListener('pointerup',e=>{
 if(!start||start.pointer!==e.pointerId)return
 const {d,s,same,ghost}=start
 endDrag()
 if(d!==playable())return
 const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-square]')?.dataset.square
 if(target&&target!==d.selected)play(target)
 else if(same&&!ghost&&target===s)clearSelection()
})
window.addEventListener('blur',endDrag)
document.addEventListener('pointercancel',endDrag)
document.addEventListener('contextmenu',e=>{
 if(e.target.closest('.board')){e.preventDefault();endDrag();clearSelection()}
})
document.addEventListener('click',e=>{
 if(!e.target.closest('.more')&&$('.more[open]'))$('.more').open=false
 const a=e.target.closest('[data-act]')?.dataset.act
 if(a)return action(a)
 const chart=e.target.closest('.chance')
 if(chart)jump(Math.round((e.clientX-chart.getBoundingClientRect().left)/chart.clientWidth*(g.data.length-1)))
})
document.addEventListener('keydown',e=>{
 if(modal.open||screen!=='Review'||e.ctrlKey||e.altKey)return
 if(e.key===' '&&isGuide()&&!e.target.closest('summary,button')){e.preventDefault();if(!e.repeat)primaryStep();return}
 if(e.key==='Escape'&&playable()?.selected){endDrag();clearSelection();return}
 if(e.key==='Escape'&&$('.more[open]')){$('.more').open=false;return}
 if(e.key==='Escape'&&isGuide()&&pv){return action('stopLine')}
 if(e.key==='Escape'&&isGuide()&&!pv&&!drill&&guide.inspected===ply)return action('closeFocus')
 if(e.key==='Escape'&&isGuide()&&!pv&&!drill){stopPlayback();if(trail.length)action('return');else{guide.page='summary';render()}return}
 const a=({ArrowLeft:'back',ArrowRight:'next',Home:'first',End:'last',f:'flip',Escape:'exit'})[e.key]
 if(a){e.preventDefault();action(a)}
})
$('#import').onclick=importForm
$('#clear').onclick=()=>action('clear')
async function poll(){
 try{
  const s=await call('state',g.id)
  const progress=$('#activity')
  if(progress&&guide?.requesting)progress.textContent=s.active===g.id?s.activity:'Waiting for Stockfish…'
  syncState(s.importing)
  renderEngineStatus(s)
  updateFocus(s.focus)
  $('#clear').hidden=!s.waiting
  if(!s.importing&&s.message&&(s.message!==state.message||state.importing||importingHere||fetchButton.dataset.pending)&&!(importingHere&&s.single))toast(s.message)
  if(!s.importing)delete fetchButton.dataset.pending
  if(importingHere&&!s.importing){
   importingHere=false
   if(s.single&&screen==='Library')await openGame(s.single)
  }
  if(s.version!==state.version){
    stats=await call('stats');nav();guide.related.clear()
    if(isGuide())mountHistory()
    if(screen==='Library')await library()
    else if(screen!=='Review')await patterns()
  }
  // Defer swapping an upgraded review until playback, coaching or a retry
  // finishes. The completion may have occurred on another screen.
  if(guide.version!==s.version&&isGuide()&&!pv&&!drill&&!autoplay&&guide.inspected==null&&g.id&&g.level&&g.level<maxDepth){
   const current=g,session=guide,updated=await call('game',g.id)
   if(session===guide&&g===current&&isGuide()&&!pv&&!drill&&!autoplay&&guide.inspected==null){
    guide.version=s.version
    if(updated.level>g.level){
     g=updated;guide.book=g.book||0;guide.related.clear();guide.fixed.clear()
     guide.inspected=null;context=null;render()
    }
   }
  }
  state=s;paintBatch()
 }finally{setTimeout(poll,650)}
}
window.addEventListener('DOMContentLoaded',async()=>{
 ;[g,stats]=await Promise.all([call('recent'),call('stats')])
 flip=!!g.id&&g.side==='b';ply=g.id?0:15;newGuide()
 render();document.activeElement.blur();window.ready=true;poll()
})
