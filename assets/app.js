'use strict'
const $=s=>document.querySelector(s), content=$('#content'), modal=$('#modal')
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const paths={
 Review:'M3 3h18v18H3z M3 9h18M3 15h18M9 3v18m6-18v18',
 Library:'M4 4v16M8 4v16M12 4v16M15 4l5 16',
 Patterns:'M4 20v-7h3v7zM11 20V4h3v16zM18 20V9h3v11z',
 Train:'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 12l9-9',
 flip:'M5 6h14l-4-4M19 18H5l4 4M19 6l-4 4M5 18l4-4',
 back:'m15 5-7 7 7 7',next:'m9 5 7 7-7 7',first:'M5 5v14M18 5l-7 7 7 7',last:'M19 5v14M6 5l7 7-7 7',
 arrow:'M3 12h17m-6-6 6 6-6 6',close:'M6 6l12 12M6 18 18 6'
}
const icon=(i,s=18)=>`<svg width="${s}" height="${s}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[i]}"/></svg>`
const call=(op,...args)=>window.pywebview.api.call(op,args)
let timer
function toast(msg){ clearTimeout(timer);$('#toast').textContent=msg;$('#toast').hidden=false;timer=setTimeout(()=>$('#toast').hidden=true,4500) }
window.addEventListener('unhandledrejection',ev=>toast(ev.reason?.message||ev.reason))
const btn=(act,label,cls='',title='')=>`<button data-act="${act}" class="${cls}" title="${esc(title)}">${label}</button>`
const row=(a,b)=>`<div class="row between">${a}${b}</div>`
const gap='<div class="space"></div>'
let g,ply=0,screen='Review',tab='Review',flip=false,stats={},state={},drill=null,pv=null,query='',offset=0,theme='',site='PGN',pending=false,serial=0
const grades={Best:['★','#80ac48'],Good:['✓','#67948a'],Inaccuracy:['?!','#daa522'],Mistake:['?','#ec883c'],Blunder:['??','#e75547'],Idea:['!','#41a1ad']}
const badge=(grade,cls='grade')=>grades[grade]?`<span class="${cls}" style="--color:${grades[grade][1]}" title="${grade}">${grades[grade][0]}</span>`:''
const move=r=>r.ply?`${r.number}${r.white?'.':'...'} ${r.san}`:'Start'
const ev=r=>r.cp==null?'':r.mate!=null?(r.mate===0?'Mate':(r.mate<0?'−':'')+'M'+Math.abs(r.mate)):(r.cp>0?'+':'')+(r.cp/100).toFixed(2)
const mainTitle=g=>esc(g.opening.split(':')[0])
function nav(){
 $('#nav').innerHTML=['Library','Review','Patterns','Train'].map(k=>btn('nav:'+k,icon(k)+k+(k==='Train'&&stats.due?` <small>${stats.due}</small>`:''),k===screen?'on':'')).join('')
 $('#total').textContent=`${stats.done} / ${stats.total} games reviewed`
 $('#goal').innerHTML=`<svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="9" fill="none" stroke="#38443e" stroke-width="3"/><circle cx="12" cy="12" r="9" fill="none" stroke="#7ce4b2" stroke-width="3" pathLength="5" stroke-dasharray="${Math.min(stats.daily,5)} 5" transform="rotate(-90 12 12)"/></svg> ${stats.daily} / 5 today`
}
function board(){
 const r=drill?.played||pv?.rows[pv.i]||g.data[ply],marks=[r.uci.slice(0,2),r.uci.slice(2,4)]
 const arrangement=r.fen.split(' ')[0].replaceAll('/','').replace(/\d/g,d=>'.'.repeat(+d))
 let cells=''
 for(let i=0;i<64;i++){
   let j=flip?63-i:i,rank=8-(j>>3),file='abcdefgh'[j%8],name=file+rank,p=arrangement[j]
   let pic=p==='.'?'':`<img src="${pieces[(p===p.toUpperCase()?'w':'b')+p.toUpperCase()]}" draggable="false">`
   let grade=!g.id&&ply===15?'Idea':r.grade
   cells+=`<div data-square="${name}" class="sq ${(i%8+(i>>3))%2?'dark':''} ${marks.includes(name)?'last':''}">${i%8?'':`<span class="coord">${rank}</span>`}${i<56?'':`<span class="coord file">${file}</span>`}${pic}${!pv&&!drill&&marks[1]===name?badge(grade,'badge'):''}</div>`
 }
 const regular=!drill&&!pv,showGrade=regular&&!coachingView()&&!isGuide()
 const best=g.data[ply-1]?.pv?.[0]
 if(showGrade&&r.drop>=5&&best)cells+=boardArrow([best.slice(0,2),best.slice(2,4)])
 else if(regular&&!coachingView()&&!g.id&&ply===15)cells+=boardArrow(['d2','a5'])
 const value=regular&&g.level?metrics(g).chances[ply]:50
 const label=regular&&g.level?evalText(r):''
 const tools=regular||isGuide()?'':`<div class="tools">${btn('flip',icon('flip'),'','Flip board')}<div class="grow"></div>${drill?`<span>${drill.solved?'Solved':drill.white?'White to move':'Black to move'}</span>`:`${btn('first',icon('first'))}${btn('back',icon('back'))}<span>${pv.i+1} / ${pv.rows.length}</span>${btn('next',icon('next'))}${btn('last',icon('last'))}`}<div class="grow"></div>${btn('exit','Back')}</div>`
 return `<div class="left">${isGuide()?playerBar(flip):""}<div class="boardrow"><div class="evalbar ${flip?'flip':''} ${value<50?'behind':''}"><i style="height:${value}%"></i><b>${label}</b></div><div class="board ${drill&&!drill.solved||coachingView()?'active':''}">${cells}</div></div>${isGuide()?playerBar(!flip):""}${tools}</div>`
}
function centerMove(){
 const active=$('.moves [aria-current]')
 if(active) $('.moves').scrollTop=active.offsetTop-($('.moves').clientHeight-active.offsetHeight)/2
}
window.addEventListener('resize',centerMove)
function render(){
 if(!g)return
 nav()
 if(isGuide()){
  const side=!g.level?waiting():guide.page==='walk'?walk():summary()
  const prior=$('.board')
  const oldMove=prior?.dataset.uci
  const current=(drill?.played||pv?.rows[pv.i]||g.data[ply]).uci
  content.innerHTML=`<div class="workspace guided">${board()}<section class="panel guidedPanel">${side}</section></div>`
  const boardEl=$('.board')
  boardEl.dataset.uci=current
  if(pv?.guided&&current&&current!==oldMove&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
   const src=$('[data-square="'+current.slice(0,2)+'"]'),dst=$('[data-square="'+current.slice(2,4)+'"]')
   dst.querySelector('img')?.animate([{transform:`translate(${src.offsetLeft-dst.offsetLeft}px,${src.offsetTop-dst.offsetTop}px)`},{transform:'none'}],{duration:190,easing:'ease-out'})
  }
  centerMove()
  if(g.level&&guide.page==='walk'&&!pv&&!drill&&momentsList().includes(ply))guide.seen.add(ply)
  mountHistory()
  if(!g.level)beginReview()
  return
 }
 let body,actions='',r=g.data[ply]
 if(drill){
  body=`<div class="kicker">${drill.solved?'Solved':(drill.white?'White':'Black')+' to play'}</div>${gap}<h2>${drill.solved?'Well played':drill.tried?'Try again':'Find the best move'}</h2>
  <p class="explain">${drill.message||'Choose a piece and its destination. Stockfish will check your move.'}</p>${gap}
  ${drill.hint?`<div class="coach"><h3>${g.data[drill.ply].theme}</h3><p>${g.data[drill.ply].note}</p></div>`:''}
  ${drill.solved||drill.reveal?`<div class="section">Engine line</div>${btn('pv:'+ply,r.line,'seq wide')}`:btn('hint','Hint')+' '+btn('reveal','Show line')}`
  actions=btn('exit','Review game')+btn('nextDrill','Next puzzle '+icon('arrow'),'primary')
 }else if(pv){
  body=`<div class="kicker">Stockfish variation</div>${gap}<h2>${pv.rows[pv.i].san}</h2><p class="explain">${pv.line}</p>${gap}<p class="muted">Use the arrows to explore this line. Your saved game stays unchanged.</p>`
  actions=btn('exit','Back to game','primary')
 }else{
  if(tab==='Coach'&&(!context||context.id!==g.id||context.ply!==ply))context={id:g.id,ply,focus:0}
  body='<div class="scroll" id="observations"></div>'
  actions=tab==='Coach'?coachActions():''
 }
 const normal=!pv&&!drill,open=normal&&tab==='Coach'
 const meta=[g.id?g.opening:'Guided example',g.eco,g.played].filter(Boolean).map(esc).join(' · ')
 const title=open?(r.fen.split(' ')[1]==='w'?'White':'Black')+' to move':mainTitle(g)
 const back=normal?btn(open?'tab:Review':'nav:Library',icon('close'),'op','Close'):''
 content.innerHTML=`<div class="workspace ${normal?'':'variation'}">${board()}<section class="panel rv-side"><div class="page-head">${row('<h2>'+title+'</h2>',back)}<div class="muted">${meta}</div></div>${normal?body:'<div class="scroll">'+body+'</div>'}${actions?'<div class="action">'+actions+'</div>':''}</section></div>`
 const selected=$('.moves [aria-current]')
 if(selected) $('.moves').scrollTop=selected.offsetTop-$('.moves').clientHeight/2
 if(open)mountCoach()
}
async function library(){
 let token=++serial,{total,games}=await call('library',query,offset)
 if(token!==serial||screen!=='Library')return
 if(!$('#library')){
  content.innerHTML=`<section class="page" id="library">${row('<h1>Game library</h1>',btn('open:0:15','Scandinavian example'))}<div class="bar"><input class="grow" id="search" placeholder="Search players, openings, dates or site" value="${esc(query)}">${btn('all','Analyze unreviewed','primary')}</div><div id="results"></div></section>`
  let t
  $('#search').oninput=e=>{query=e.target.value;offset=0;clearTimeout(t);t=setTimeout(library,140)}
 }
 $('#results').innerHTML=total?`<div class="card list"><div class="game thead"><span>PLAYERS</span><span>OPENING</span><span>RESULT</span><span>DATE</span><span>REVIEW</span></div>${games.map(x=>btn('open:'+x.id,
   `<span>${esc(x.white)}<small>${esc(x.black)}</small></span><span>${mainTitle(x)}<small>${esc(x.eco)} · ${esc(x.source)} · You as ${x.side==='w'?'White':'Black'}</small></span><span>${esc(x.result)}</span><span>${esc(x.played||'—')}</span><span class="${x.level?'green':'muted'}">${x.level?x.errors+' to drill':'Open'}</span>`,'game')).join('')}</div>${gap}${row(`<small>${offset+1}–${offset+games.length} of ${total}</small>`,`<div class="row">${offset?btn('page:-50','Previous'):''}${offset+50<total?btn('page:50','Next'):''}</div>`)}`:
 `<div class="card empty"><h2>${query?'No games found':'Bring your games together'}</h2><p>${query?'Try a different player name or opening.':'Import a PGN archive, paste a game or use your public username. Each completed review is saved on this PC.'}</p>${btn('import','Import games','primary')}</div>`
}
function drills(items,practice){
 return items.map(x=>btn(`${practice?'drill':'open'}:${x.game}:${x.ply}`,`<span class="grow">${esc(x.white)} – ${esc(x.black)}<small style="display:block">${esc(x.opening.split(':')[0])} · ${esc(x.played)}</small></span><span>${practice?(x.due<=stats.today?'Due':'Revisit'):esc(x.theme)}</span>`+icon('next'),'line')).join('')
}
async function patterns(){
 const token=++serial,info=await call('insights',theme)
 if(token!==serial)return
 let train=screen==='Train'
 const scandi=['w','b'].map(side=>{
  let x=info.scandi.find(x=>x.side===side)
  return `<div class="line"><span class="grow">As ${side==='w'?'White':'Black'}</span><b>${x?`${x.wins} W &nbsp; ${x.draws} D &nbsp; ${x.n-x.wins-x.draws-x.unfinished} L`:'—'}</b></div>`
 }).join('')
 const choices=[['','All themes',info.group.reduce((n,x)=>n+x.n,0)],...info.group.map(x=>[x.theme,x.theme+' · '+x.games+' game'+(x.games===1?'':'s'),x.n])]
 content.innerHTML=`<section class="page"><div class="kicker">${train?'Daily practice':'Across your games'}</div>${gap}${row(`<h1>${train?'Train your mistakes':'Recurring mistakes'}</h1>`,train?`<b class="green">${stats.daily} / 5 solved today</b>`:btn('all','Analyze unreviewed'))}<div class="grid"><div>
 <section class="card"><div class="section">Filter by theme</div>${gap}${choices.map(([k,name,n])=>btn('theme:'+k,`<span class="grow">${name}</span><b>${n}</b>`,'line '+(theme===k?'on':''))).join('')}</section>${gap}
 <section class="card">${train?`<h3>${stats.due} positions due</h3><p class="explain">A correct answer schedules a longer interval. Missed positions stay available today.</p>`:`<div class="kicker">B01 · Opening focus</div><h3>Scandinavian Defense</h3>${gap}${scandi}${gap}${btn('scandi','Compare games '+icon('arrow'),'wide')}`}</section></div>
 <section class="card">${row(`<h3>${theme||'Your positions'}</h3>`,info.items.length?btn('drill:'+info.items[0].game+':'+info.items[0].ply,train?'Start practice':'Train theme','primary'):'')}
 <p class="muted" style="margin:10px 0 16px">${train?'Due positions appear first. Up to 100 shown.':'Select a game to open the exact move. Tags describe the position or immediate reply, not your thought process.'}</p>
 ${drills(info.items,train)||`<div class="empty"><h3>No drills here yet</h3><p>Review imported games to find positions for practice. The guided example stays separate from your results.</p>${btn('drill:0:16','Try the example','primary')}</div>`}</section></div></section>`
}
async function page(to){
 serial++;leaveTrial();tab='Review';screen=to;nav();content.scrollTop=0
 if(to==='Review')render()
 else if(to==='Library')await library()
 else await patterns()
}
function jump(i){
 if(drill)return
 if(isGuide()&&!pv&&g.level)guide.page='walk'
 if(pv)stopPlayback()
 if(pv)pv.i=Math.max(0,Math.min(pv.rows.length-1,i))
 else ply=Math.max(0,Math.min(g.data.length-1,i))
 render()
}
async function openGame(id,i,practice=false){
 const token=++serial,obj=await call('game',id)
 if(token!==serial)return
 g=obj;screen='Review';tab='Review';pv=drill=null;flip=g.side==='b'&&!!g.id
 newGuide(i??null)
 ply=i??(!g.id?15:g.data.length-1)
 if(practice){
  ply=i-1;flip=!g.data[i].white
  const legal=await call('legal',g.data[ply].fen)
  if(token!==serial)return
  drill={legal,ply:i,white:g.data[i].white}
 }
 render()
}
function importForm(){
 modal.innerHTML=`${row('<h2>Import games</h2>',btn('close',icon('close'),'quiet'))}<p class="muted">Saved in your local library. Existing games are skipped.</p>
 <div class="tabs">${['PGN','File','Chess.com','Lichess'].map(s=>btn('site:'+s,s==='File'?'PGN files':s,s===site?'on':'')).join('')}</div>
 ${site==='PGN'?'<label>Paste one or more games</label><textarea class="wide" id="pgn" placeholder="[Event &quot;Rapid&quot;]&#10;…&#10;1. e4 d5 2. exd5 Qxd5"></textarea>':''}
 <label>${['PGN','File'].includes(site)?'Your usernames, comma-separated (optional)':'Public username'}</label><input id="user" class="wide" autocomplete="off" placeholder="${['PGN','File'].includes(site)?'Match your side across games':'Username'}">
 ${['PGN','File'].includes(site)?`<label>When username is blank, play as</label><select class="wide" id="side"><option value="w">White</option><option value="b">Black</option></select><small>With a username, games without a match are skipped.</small>`:
 `<label>Standard games</label><select class="wide" id="limit"><option value="30">Last 30</option><option value="100">Last 100</option><option value="0">Full public history</option></select>${gap}<small>Contacts ${site} to fetch public games. Full histories can take a while. Run again to pick up new games.</small>`}
 ${gap}<div id="warning" class="red"></div>${btn('submit',site==='File'?'Select PGN files':'Import games','primary wide')}`
 if(!modal.open)modal.showModal()
}
async function action(act){
 const [a,b,c]=act.split(':'),i=+(b||0)
 switch(a){
 case 'nav':theme='';if(b!=='Review')trail=[];importingHere=false;return page(b)
 case 'advance':return advance()
 case 'previousKey':return advance(true)
 case 'restart':newGuide();return advance()
 case 'reviewTry':return reviewTry()
 case 'stopLine':leaveTrial();return render()
 case 'demonstrate':return demonstrate()
 case 'connections':return connections()
 case 'visit':{
  const target=guide.groups[i].games[+c]
  modal.close();leaveTrial()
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
 case 'why':guide.origin=ply;tab='Coach';return jump(g.data[ply].drop>=5?ply-1:ply)
 case 'tab':{
  if(b==='Review'&&guide.origin!=null){ply=guide.origin;guide.origin=null}
  if(b==='Coach'){leaveTrial();if(guide.page!=='walk')guide.page='walk'}
  tab=b;return render()
 }
 case 'decision':tab='Coach';return jump(ply-1)
 case 'fact':{
  const c=context;c.focus=(c.focus+i+c.facts.length)%c.facts.length
  mountCoach();return
 }
 case 'compare':return compare()
 case 'resetCoach':context.result=null;return render()
 case 'line':{
  const c=context,l=c.result.lines[i],rows=await call('preview',g.data[ply].fen,l.pv)
  if(c!==context||!coachingView())return
  pv={rows,i:0,line:l.line};return render()
 }
 case 'open':trail=[];importingHere=false;return openGame(i,c===undefined?null:+c)
 case 'drill':return openGame(i,+c,true)
 case 'ply':return jump(i)
 case 'first':return jump(0)
 case 'back':return jump((pv?.i??ply)-1)
 case 'next':return jump((pv?.i??ply)+1)
 case 'last':return jump(99999)
 case 'flip':flip=!flip;return render()
 case 'pv':{
  const r=g.data[i],origin=ply,token=++serial,rows=await call('preview',r.fen,r.pv)
  if(token!==serial||origin!==ply||!rows.length)return
  pv={rows,i:0,line:r.line};drill=null;return render()
 }
 case 'exit':if(tab==='Coach'&&!pv)return action('tab:Review');stopPlayback();if(drill){ply=drill.ply;flip=g.side==='b'&&!!g.id}pv=drill=null;return render()
 case 'reveal':drill.reveal=true;drill.hint=true;return render()
 case 'hint':drill.hint=true;return render()
 case 'nextDrill':{
  const v=await call('insights',theme),x=v.items.find(x=>x.due<=stats.today&&(x.game!==g.id||x.ply!==drill?.ply))
  return x?openGame(x.game,x.ply,true):page('Train')
 }
 case 'analyze':
  if(!i)return beginReview()
  document.querySelector('.more')?.removeAttribute('open')
  await call('analyze',g.id,true);return toast('Deep review queued')
 case 'all':await call('all');return toast(stats.done===stats.total?'No unreviewed games.':'Unreviewed games queued')
 case 'clear':await call('clear');return toast('Waiting reviews cleared. The current game will finish.')
 case 'similar':theme=b;return page('Patterns')
 case 'theme':theme=b;return patterns()
 case 'scandi':query='B01';offset=0;return page('Library')
 case 'page':offset+=i;return library()
 case 'import':return importForm()
 case 'close':return modal.close()
 case 'site':site=b;return importForm()
 case 'submit':{
  const user=$('#user').value.trim(),text=$('#pgn')?.value||''
  if((site==='PGN'&&!text.trim())||(!['PGN','File'].includes(site)&&!user)){ $('#warning').textContent='Enter a game or username first.';return }
  const ok=await call('import',site,user,$('#side')?.value||'w',text,Number($('#limit')?.value||0))
  if(ok){modal.close();importingHere=site==='PGN'||site==='File';trail=[];query='';offset=0;content.innerHTML='';await page('Library')}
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
  d.message=result.correct?`${result.san} works. ${g.id?'':'This example does not affect your score.'}`:`${result.san} falls short. ${result.reply?'Compare the reply '+result.reply+'.':''}`
  if(d.guided){
   d.message=result.correct?'':result.san+' falls short. Try a different move.'
   if(d.solved)guide.fixed.add(d.ply)
  }
  if(d.solved){d.hint=true;d.played=result.position}
 }finally{pending=false;if(drill===d)render()}
}
document.addEventListener('pointerdown',e=>{
 const s=e.target.closest('[data-square]')?.dataset.square
 const d=playable();if(!s||!d)return
 start=s
 if(!d.selected||!d.legal.some(u=>u.startsWith(d.selected+s)))select(s)
})
document.addEventListener('pointerup',e=>{
 let s=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-square]')?.dataset.square
 if(start&&s&&s!==playable()?.selected)play(s)
 start=null
})
document.addEventListener('click',e=>{
 const a=e.target.closest('[data-act]')?.dataset.act
 if(a)return action(a)
 const chart=e.target.closest('.chance')
 if(chart)jump(Math.round((e.clientX-chart.getBoundingClientRect().left)/chart.clientWidth*(g.data.length-1)))
})
document.addEventListener('keydown',e=>{
 if(modal.open||screen!=='Review'||e.ctrlKey||e.altKey)return
 if(e.key===' '&&isGuide()&&!e.target.closest('summary,button')){e.preventDefault();if(!e.repeat)advance();return}
 if(e.key==='Escape'&&isGuide()&&!pv&&!drill){if(trail.length)action('return');else{guide.page='summary';render()}return}
 const a=({ArrowLeft:'back',ArrowRight:'next',Home:'first',End:'last',f:'flip',Escape:'exit'})[e.key]
 if(a){e.preventDefault();action(a)}
})
$('#import').onclick=importForm
$('#clear').onclick=()=>action('clear')
async function poll(){
 try{
  const s=await call('state')
  syncState(s.importing)
  $('#engine').textContent='Stockfish 19'+(s.queued?` · ${s.activity||'Queued'} · ${s.queued} games`:' · Local')+(s.importing?' · '+s.message:'')
  $('#clear').hidden=s.queued<2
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
    else if(!pv&&!drill&&g.id&&g.level===1){
     const current=g,updated=await call('game',g.id)
     if(g===current&&updated.level!==g.level&&screen==='Review'&&!drill&&!pv){g=updated;render()}
    }
  }
  state=s
 }finally{setTimeout(poll,650)}
}
window.addEventListener('pywebviewready',async()=>{
 ;[g,stats]=await Promise.all([call('recent'),call('stats')])
 flip=!!g.id&&g.side==='b';ply=g.id?g.data.length-1:15;newGuide()
 render();document.activeElement.blur();window.ready=true;poll()
})
