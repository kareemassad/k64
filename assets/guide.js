// Review stays on the same board throughout the guided sequence.
let guide, trail=[], importingHere=false, autoplay=null
const isGuide=()=>screen==='Review'&&tab==='Review'&&(!drill||drill.guided)&&(!pv||pv.guided)
const myMove=r=>r.white===(g.side==='w')
const coachFace=`<svg viewBox="0 0 72 76" class="face" aria-hidden="true">
<circle cx="36" cy="39" r="34" fill="#638f5a"/><path fill="#31404f" d="M9 65q5-14 27-14t27 14Q36 82 9 65"/><path fill="#eee8d4" d="m24 54 12 19 12-19"/><path fill="#cf6140" d="m30 57 6 6 6-6-6-4m0 8-3 7 3 5 3-5"/>
<path fill="#513326" d="M13 35Q5 17 20 10Q23 3 40 5Q54 7 60 2Q63 11 58 15Q67 19 58 38Z"/>
<path fill="#e19c69" d="M14 30Q5 27 9 38Q12 44 18 43H54Q61 44 63 36Q64 28 57 30Z"/>
<path fill="#ffbf86" d="M17 22Q20 15 25 15Q41 21 52 16Q56 17 56 29L55 41Q53 55 38 58Q19 56 17 39Z"/>
<path fill="#70402c" d="M16 33Q23 42 29 41Q36 35 43 41Q52 42 56 33V45Q52 59 37 61Q21 59 16 46Z"/>
<path fill="#fff9eb" d="M28 44Q37 46 45 44Q36 54 28 44"/>
<g stroke="#283637" stroke-width="2.6" fill="none"><rect x="14" y="26" width="19" height="12" rx="5"/><rect x="40" y="26" width="19" height="12" rx="5"/><path d="M33 30Q36 28 40 30M18 23l9-2M44 21l10 2"/></g>
<g fill="#302527"><ellipse cx="25" cy="32" rx="1.9" ry="2.6"/><ellipse cx="48" cy="32" rx="1.9" ry="2.6"/></g>
</svg>`
function bubble(title,text,grade='',extra=''){
 return `<div class="speaker">${coachFace}<div class="bubble">${title?`<div class="topic">${badge(grade)}${esc(title)}</div>`:''}${esc(text)}${extra}</div></div>`
}
function barGraph(){
 const chances=metrics(g).chances,n=chances.length-1
 const dots=g.data.filter(r=>r.drop>=10).map(r=>`<u class="${r.grade.toLowerCase()}" style="left:${100*r.ply/n}%;top:${100-chances[r.ply]}%"></u>`).join('')
 return `<div class="chance" title="White above • Black below"><svg viewBox="0 0 ${n} 100" preserveAspectRatio="none"><path d="M0 100${chances.map((v,i)=>`L${i} ${(100-v).toFixed(1)}`).join('')}L${n} 100z"/><line y1="50" y2="50" x1="0" x2="${n}"/></svg>${dots}<i class="now" style="left:${ply*100/n}%"></i></div>`
}
function playerBar(white){
 const n=white?g.white:g.black,own=g.id&&white===(g.side==='w')
 const result=({'1-0':white?'1':'0','0-1':white?'0':'1','1/2-1/2':'½'})[g.result]
 return `<div class="identity"><span class="stone ${white?'light':''}"></span><b>${esc(n)}</b>${own?'<small>You</small>':''}<span class="grow"></span>${result?`<b class="score">${result}</b>`:''}</div>`
}
function chartSummary(){
 const d=metrics(g)
 const labels=['Best','Good','Inaccuracy','Mistake','Blunder']
 const heads=name=>`<span title="${esc(name)}">${esc(name)}</span>`
 return `${barGraph()}<div class="counts"><div class="who">${heads(g.white)}<span></span>${heads(g.black)}</div>
 <div class="accuracies"><span>${d.white.accuracy}</span><span>Accuracy</span><span>${d.black.accuracy}</span></div>
 ${labels.map(k=>`<div><span>${d.white.count(k)}</span><span>${badge(k)} ${k}</span><span>${d.black.count(k)}</span></div>`).join('')}</div>`
}
function reviewTitle(){
 return `<div class="guideHeader">${trail.length?btn('return',icon('back',16)+' Return','smallAction'):''}<b>Game Review</b>
 <details class="more"><summary title="Review options" aria-label="Review options">•••</summary><div>
 ${btn('flip','Flip board')}${btn('tab:Coach','Analyze position')}${g.id&&g.level===1?btn('analyze:1','Deep review'):''}${btn('nav:Library','Game library')}</div></details></div>`
}
function story(){
 const main=g.data.filter(r=>r.ply&&myMove(r)).sort((a,b)=>b.drop-a.drop)[0]
 if(!g.id)return 'White uncovered an attack on the queen. Can you find a safe retreat for Black?'
 if(main?.drop>=10)return `Your biggest swing came on ${move(main)}. Let’s see what changed.`
 if(main?.drop>=5)return `You avoided major mistakes. Take another look at ${move(main)}.`
 return 'No major slips on your side. Let’s look at the opening and how the game ended.'
}
function momentsList(){
 if(!g.id)return [8,13,15,16,17]
 const last=g.data.length-1,book=guide.book
 const keys=g.data.filter(r=>r.drop>=10||r.drop>=5&&myMove(r)).map(r=>r.ply)
 if(book)keys.push(book)
 if(!keys.length)keys.push(Math.min(12,last))
 keys.push(last)
 return [...new Set(keys)].sort((a,b)=>a-b)
}
function summary(){
 const ended=guide.page==='done'
 const line=ended?`You reviewed ${guide.seen.size} key ${guide.seen.size===1?'move':'moves'}${guide.fixed.size?` and solved ${guide.fixed.size} on retry`:''}.`:story()
 return `${reviewTitle()}<div class="guideScroll highlights">
 ${bubble(ended?'Review complete':!g.id?'Guided example':panelTitlePlain(),line)}
 ${chartSummary()}<div class="openingLabel">${esc(g.opening)}</div>${archiveLink()}</div>
 <div class="footActions">${ended?btn('restart','Review again','secondary'):''}${btn(ended?'nav:Library':'advance',ended?'Game library':'Start Review '+icon('arrow'),'primary wide')}</div>`
}
function panelTitlePlain(){
 const opp=g.side==='w'?g.black:g.white
 return (g.result==='*'?'Game against ':g.result==='1/2-1/2'?'Drew against ':(g.side==='w'?'1-0':'0-1')===g.result?'Won against ':'Lost against ')+opp
}
function archiveLink(){
 return '<div class="related" id="related"></div>'
}
function historyNote(group){
 const suffix=`${group.n} other game${group.n===1?'':'s'}`
 if(group.kind==='position')return `Same position in ${suffix}`
 if(group.kind==='theme')return `“${group.label}” in ${suffix}`
 return `${group.label} in ${suffix}`
}
function mountHistory(){
 const el=$('#related'),session=guide
 if(!el||!session)return
 const at=guide.page==='walk'?decision():0
 if(!session.related.has(at))session.related.set(at,call('related',g.id,at))
 session.related.get(at).then(result=>{
  if(guide!==session)return
  session.book=result.book
  if(!el.isConnected)return
  session.groups=result.groups
  if(result.tip&&g.id&&!pv&&!drill&&at!==g.data.length-1&&$('#advice'))$('#advice').textContent=at===result.book?stepText(g.data[at]):result.tip
  if(result.groups.length)el.innerHTML=btn('connections',icon('Library',16)+`<span>${esc(historyNote(result.groups[0]))}</span>`+icon('next',15),'archiveBtn')
  centerMove()
 }).catch(()=>session.related.delete(at))
}
function connections(){
 if(!guide.groups?.length)return
 modal.innerHTML=row('<h2>From your games</h2>',btn('close',icon('close'),'op'))+
 guide.groups.map((set,index)=>{
  const caption=set.kind==='position'?'Same board and turn, including other move orders.':set.kind==='theme'?'Same review tag. The underlying cause can differ.':'Same opening family.'
  return `<section class="relatedList"><h3>${esc(set.label)} · ${set.n}</h3><small>${caption} ${set.white} as White, ${set.n-set.white} as Black.</small>`+
  set.games.map((x,k)=>{
    const vs=x.side==='w'?x.black:x.white
    return btn(`visit:${index}:${k}`,`<span class="stone ${x.side==='w'?'light':''}"></span><span class="grow">${esc(vs)}<small>${esc(x.played)} · ${esc(x.result)}</small></span><small>${x.reply?'Then '+esc(x.reply):x.ply?'Move '+Math.ceil(x.ply/2):''}</small>${icon('next',15)}`,'line')
  }).join('')+(set.n>20?'<small>Showing the 20 most recent games.</small>':'')+'</section>'
 }).join('')
 modal.showModal()
}
function decision(){return drill?.guided?drill.ply:ply}
function stepText(r){
 if(!g.id){
  const lesson={8:'White controls the center. Black still needs a retreat for the queen.',13:'The bishop lines up with the queen on a5. Only the c3 knight blocks it.',15:'The knight uncovers the bishop’s attack on a5. How should Black respond?',16:'Taking the knight leaves the queen on a5 open to capture.',17:'White wins the queen by using the diagonal opened two moves ago.'}
  if(lesson[ply])return lesson[ply]
 }
 if(!ply)return 'Play through the game with the arrow keys.'
 if(r.san.endsWith('#'))return `${r.white?'White':'Black'} delivers checkmate.`
 if(r.note){
  const sentence=r.note.split('. ')[0].replace(/\.?$/,'.')
  if(myMove(r))return sentence
  if(r.theme==='Missed mate')return 'Your opponent missed a forced mate.'
  if(r.theme==='Fork')return 'You can fork two pieces with '+r.line.split(' ')[1]+'.'
  if(r.theme==='Forcing check')return 'Your next check forces a reply.'
  return sentence.replace(/your opponent/ig,'you').replace(/your /ig,'their ')
 }
 if(ply===guide.book)return `You reached the ${g.opening.split(':')[0]}.`
 if(ply===g.data.length-1)return 'This was the final move of the game.'
 return r.grade==='Best'?'This matches Stockfish’s first choice.':'This move kept the evaluation close to the engine’s choice.'
}
function stepBubble(r){
 if(pv)return bubble('Stockfish line',pv.rows.map((x,i)=>x.san).slice(0,pv.i+1).join('  '),'Best',`<div class="inline">${btn('stopLine','Back to game','link')}</div>`)
 if(drill){
  const text=drill.solved?`${drill.played.san} works here.`:drill.message||`${drill.white?'White':'Black'} to move. Find a better move.`
  return bubble(drill.solved?'Well played':drill.tried?'Try again':'Your turn',text,drill.solved?'Best':'',
    `<div class="inline">${!drill.solved?btn('demonstrate','Show best','link'):''}${btn('exit','Back to game','link')}</div>`)
 }
 const title=!g.id&&ply===15?'8. Nd5 · Discovered attack':ply?`${move(r)} · ${r.grade}`:'Starting position'
 const grade=!g.id&&ply===15?'Idea':r.grade
 const canTry=r.drop>=5&&myMove(r)&&g.data[ply-1]?.pv?.length
 const show=r.drop>=5?g.data[ply-1]?.pv?.length:r.pv?.length
 const more=`<div class="inline">${canTry?btn('reviewTry','Retry','link'):''}${show?btn('demonstrate',r.drop>=5?'Show best':'Show moves','link'):''}${btn('why','Why?','link')}</div>`
 return bubble(title,'',grade,'<span id="advice">'+esc(stepText(r))+'</span>'+more)
}
function walk(){
 const r=g.data[decision()],keys=momentsList(),at=decision()
 const n=keys.filter(k=>k<=at).length,complete=n===keys.length
 const steps=`<div class="track">${keys.map(k=>`<i class="${k===at?'here':k<at?'past':''}"></i>`).join('')}</div>`
 const retry=drill&&!drill.solved
 return `${reviewTitle()}<div class="row stepProgress"><small>${n?`Key move ${n} of ${keys.length}`:'Opening'}</small>${steps}</div>
 ${stepBubble(r)}${archiveLink()}
 ${retry?'<div class="retryBoard">Play your move on the board</div>':barGraph()+notation()}
 <div class="footActions">${btn('previousKey',icon('back',20),'secondary','Previous key move')}${btn('advance',(complete?'Finish':'Next')+' '+icon('next',19),'primary wide','Space')}</div>`
}
function waiting(){
 return `${reviewTitle()}<div class="pendingReview">${bubble('Preparing your review',g.opening)}
 <p id="activity">Analyzing on this PC…</p><progress></progress>
 ${btn('analyze:0','Try again','secondary retryAnalysis')}</div>`
}
function newGuide(at=null){
 stopPlayback()
 guide={page:at===null?'summary':'walk',related:new Map(),book:0,groups:[],seen:new Set(),fixed:new Set(),requesting:false}
 if(at!==null)guide.seen.add(at)
}
function stopPlayback(){clearInterval(autoplay);autoplay=null}
async function beginReview(){
 if(!g.id||g.level||guide.requesting)return
 const current=g,s=guide
 s.requesting=true
 try{
  await call('analyze',current.id,false)
  for(;;){
   await new Promise(resolve=>setTimeout(resolve,300))
   if(s!==guide||g!==current||g.level)return
   const status=await call('state')
   const el=$('#activity')
   if(el)el.textContent=status.active===g.id?status.activity:'Waiting for Stockfish…'
   if(!status.queued||status.version!==state.version){
    const update=await call('game',current.id)
    if(s!==guide||g!==current)return
    if(update.level){
     g=update
     if(screen==='Review')render()
     return
    }
    if(!status.queued)throw Error('Review stopped')
   }
  }
 }catch{
  if(s===guide&&$('#activity')){
   $('#activity').textContent='Review interrupted.'
   $('.pendingReview').classList.add('failed')
  }
 }finally{s.requesting=false}
}
function leaveTrial(){
 stopPlayback()
 if(drill?.guided)ply=drill.ply
 drill=pv=null
}
function advance(back=false){
 if(!g.level)return beginReview()
 leaveTrial();tab='Review'
 if(guide.page==='done'){guide.page='summary';return render()}
 const keys=momentsList()
 const target=guide.page==='summary'?keys[0]:back?keys.filter(k=>k<ply).at(-1):keys.find(k=>k>ply)
 if(target===undefined){guide.page=back?'summary':'done';return render()}
 guide.page='walk';guide.seen.add(target);ply=target;render()
}
async function reviewTry(){
 const pos=ply-1,s=guide,game=g
 const legal=await call('legal',g.data[pos].fen)
 if(s!==guide||game!==g||!isGuide()||ply!==pos+1||pv||drill)return
 drill={guided:true,legal,ply,white:g.data[ply].white}
 ply=pos;render()
}
async function demonstrate(){
 const s=guide,at=decision(),r=g.data[at]
 const from=r.drop>=5?at-1:at,root=g.data[from]
 if(!root.pv?.length)return
 const rows=await call('preview',root.fen,root.pv)
 if(s!==guide||!isGuide()||at!==decision()||pv)return
 if(drill)drill.reveal=true
 leaveTrial()
 pv={guided:true,rows,i:0,line:root.line}
 render()
 if(rows.length>1)autoplay=setInterval(()=>{
  if(!pv?.guided||!isGuide()||pv.i>=pv.rows.length-1)return stopPlayback()
  pv.i++;render()
 },900)
}
