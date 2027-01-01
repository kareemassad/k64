// Review stays on the same board throughout the guided sequence.
let guide, trail=[], importingHere=false, autoplay=null
const isGuide=()=>screen==='Review'&&tab==='Review'&&(!drill||drill.guided)&&(!pv||pv.guided)
const myMove=r=>r.white===(g.side==='w')
function bubble(title,text,grade='',extra=''){
 return `<div class="speaker"><img src="brand.svg" class="coachMark" alt=""><div class="bubble ${grade.toLowerCase()}" aria-live="polite">${title?`<div class="topic">${badge(grade)}${esc(title)}</div>`:''}${esc(text)}${extra}</div></div>`
}
function canRetry(){
 return !pv&&!drill&&guide.topic==null&&guide.page==='walk'&&ply>0&&myMove(g.data[ply])&&g.data[ply].drop>=5&&g.data[ply-1].pv?.length&&!guide.fixed.has(ply)
}
function primaryStep(){
 if(pending)return
 if(autoplay)return togglePlayback()
 if(pv)return togglePlayback()
 if(drill&&!drill.solved)return drill.tried?reviewTry():undefined
 return canRetry()?reviewTry():advance()
}
function barGraph(){
 const chances=metrics(g).chances,n=chances.length-1
 const dots=g.data.filter(r=>r.drop>=10).map(r=>`<u class="${r.grade.toLowerCase()}" style="left:${100*r.ply/n}%;top:${100-chances[r.ply]}%"></u>`).join('')
 return `<div class="chance" title="White above • Black below"><svg viewBox="0 0 ${n} 100" preserveAspectRatio="none"><path d="M0 100${chances.map((v,i)=>`L${i} ${(100-v).toFixed(1)}`).join('')}L${n} 100z"/><line y1="50" y2="50" x1="0" x2="${n}"/></svg>${dots}<i class="now" style="left:${ply*100/n}%"></i></div>`
}
// The opening summary uses only this player's recorded moves. A suggested
// tactic must be a legal alternative from a rechecked position.
const topics=['Openings','Tactics','Strategy']
function takeaways(){
 const mine=g.data.slice(1).filter(myMove)
 const early=mine.slice(0,6)
 const slip=early.find(m=>m.checked&&m.drop>=5)
 const opening=g.opening.split(':')[0]
 const first=g.opening==='Unclassified opening'?g.opening:slip?`${opening} · Revisit ${move(slip)}.`:
  early.length>=3&&early.every(m=>m.drop<5)?`${opening} · No major slips in your first ${early.length} moves.`:g.opening
 const miss=mine.filter(m=>m.checked&&m.drop>=5&&m.alternative&&/[x+#]/.test(m.alternative)&&m.alternative!==m.san)
  .sort((a,b)=>b.drop-a.drop)[0]
 const check=mine.find(m=>m.san.endsWith('#'))||mine.find(m=>m.drop<5&&m.san.endsWith('+'))
 const loss=mine.find(m=>m.checked&&m.drop>=5&&m.note&&['Loose piece','Fork','Mate allowed'].includes(m.theme))
 const tactic=miss?{at:miss.ply-1,text:miss.alternativeEffect?`${miss.alternative} instead of ${miss.san} · ${miss.alternativeEffect}`:`Before ${move(miss)}, Stockfish preferred ${miss.alternative}.`}:
  loss?{at:loss.ply,text:`${move(loss)} · ${loss.note.split('. ')[0].replace(/\.?$/,'.')}`}:
  check?{at:check.ply,text:`${move(check)} ${check.san.endsWith('#')?'delivered mate.':'forced a reply to check.'}`}:
  {at:0,text:'No clear tactical example stood out in this review.'}
 const quiet=mine.filter(m=>m.effect&&m.drop<5&&!/[x+#]/.test(m.san))
 const plan=quiet.find(m=>m.number>3&&/^[NBR]/.test(m.san))||quiet.find(m=>m.san.startsWith('O-O'))||quiet[0]
 const strategy=plan?{at:plan.ply,text:`${move(plan)} · ${plan.effect}`}:
  {at:0,text:'No clear positional example in your moves.'}
 return [{at:0,text:first},tactic,strategy]
}
function showTopic(index){
 if(!g.level||drill||pv||!topics[index])return
 stopPlayback()
 guide.page='walk'
 guide.inspected=null
 guide.topic=index
 ply=takeaways()[index].at
 render()
}
function topicStrip(){
 return `<div class="takeaways">${topics.map((name,i)=>`<button data-act="topic:${i}" aria-pressed="${guide.topic===i}">${icon(name,19)}${name}</button>`).join('')}</div>`
}
function clockTime(white){
 const last=g.data[ply]?.white===white?ply:ply-1
 const time=last>0?g.data[last].clock:g.baseTime
 if(!Number.isFinite(time)||time<0||!g.data[1])return ''
 const seconds=Math.floor(time)
 const label=`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`
 const active=g.data[ply].fen.split(' ')[1]===(white?'w':'b')&&ply<g.data.length-1
 return `<span class="gameClock ${white?'light':''} ${active?'active':''}">${active?icon('clock',15):''}${label}</span>`
}
function playerTime(white){
 const result=({'1-0':white?'1':'0','0-1':white?'0':'1','1/2-1/2':'½'})[g.result]
 if(!pv&&!drill&&guide.page==='walk')return clockTime(white)
 return result?`<b class="score">${result}</b>`:''
}
function playerBar(white){
 const elo=white?g.whiteElo:g.blackElo
 const n=white?g.white:g.black,own=g.id&&white===(g.side==='w')
 return `<div class="identity">${own?sourceMark(g.source):""}<span class="stone ${white?'light':''}"></span><b>${esc(n)}</b>${elo?`<small>(${elo})</small>`:''}${own?'<small>You</small>':''}<span class="grow"></span><span class="playerTime">${playerTime(white)}</span></div>`
}
function chartSummary(){
 const d=metrics(g),labels=['Book','Best','Good','Inaccuracy','Mistake','Blunder']
 const tags=g.data.slice(1).map(r=>({white:r.white,label:r.bookName&&r.drop<5?'Book':r.grade}))
 const count=(grade,white)=>tags.filter(m=>m.white===white&&m.label===grade).length
 const head=(name,white)=>`<span title="${esc(name)}"><span class="stone ${white?'light':''}"></span>${esc(name)}</span>`
 return `${barGraph()}<div class="counts">
 <div class="who"><span>Players</span>${head(g.white,true)}${head(g.black,false)}</div>
 <div class="accuracies"><span>Accuracy</span><span>${d.white.accuracy}</span><span>${d.black.accuracy}</span></div>
 ${labels.map(k=>`<div><span>${badge(k)} ${k}</span><span>${count(k,true)}</span><span>${count(k,false)}</span></div>`).join('')}</div>`
}
function reviewTitle(){
 return `<div class="guideHeader">${trail.length?btn('return',icon('back',16)+' Return','smallAction'):guide.page==='walk'&&!pv&&!drill?btn('nav:Review',icon('back',17)+' Highlights','smallAction'):''}<b>${pv?'Side line':guide.page==='done'?'Complete':'Game Review'}</b>
 <button class="engineGear" data-act="depth" aria-label="Engine settings" title="Engine settings">${icon('settings',18)}</button>
 <details class="more"><summary title="Review options" aria-label="Review options">•••</summary><div>
 ${btn('flip','Flip board')}${btn('tab:Coach','Analyze position')}${btn('nav:Library','Game library')}</div></details></div>`
}
function story(){
 const main=g.data.filter(r=>r.ply&&myMove(r)).sort((a,b)=>b.drop-a.drop)[0]
 if(!g.id)return 'Can you save Black’s queen?'
 if(main?.drop>=10)return `Biggest miss · ${move(main)}`
 if(main?.drop>=5)return `Worth a look · ${move(main)}`
 return 'No major mistakes.'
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
 const line=ended?`${guide.seen.size} reviewed${guide.fixed.size?` · ${guide.fixed.size} solved`:''}`:story()
 return `${reviewTitle()}<div class="guideScroll highlights">
 ${bubble(ended?'Review complete':!g.id?'Guided example':panelTitlePlain(),line)}
 ${chartSummary()}<div class="openingLabel">${esc(g.opening)}</div>${archiveLink()}</div>
 <div class="footActions">${ended?btn('restart','Review again','secondary'):''}${btn(ended?'nav:Library':'advance',ended?'Game library':'Start Review','primary wide')}</div>`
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
 if(group.kind==='choice')return group.total===1?`You also played ${group.label} here once`:`${group.label} here · ${group.n} of ${group.total} other games`
 if(group.kind==='position')return `Same position · ${suffix}`
 if(group.kind==='theme')return `${group.label} · ${suffix}`
 return `${group.label} · ${suffix}`
}
function mountHistory(){
 const el=$('#related'),session=guide
 if(!el||!session||!g.id||autoplay||guide.page==='walk'&&guide.topic!=null)return
 const at=guide.page==='walk'?decision():0
 if(!session.related.has(at)){
  if(session.related.size>=24)session.related.delete(session.related.keys().next().value)
  session.related.set(at,call('related',g.id,at))
 }
 const request=session.related.get(at)
 request.then(result=>{
  if(guide!==session||autoplay||guide.page==='walk'&&(guide.topic!=null||decision()!==at)||!el.isConnected||session.related.get(at)!==request)return
  session.groups=result.groups
  const choice=result.groups.find(x=>x.kind==='choice')
  const featured=choice||result.groups[0]
  if(featured){
   el.innerHTML=btn('connections',icon('Library',16)+`<span>${esc(historyNote(featured))}</span>`+icon('next',15),'archiveBtn')
  }else el.innerHTML=''
  centerMove()
 }).catch(()=>session.related.delete(at))
}
function connections(){
 if(!guide.groups?.length)return
 modal.innerHTML=row('<h2>From your games</h2>',btn('close',icon('close'),'op'))+
 guide.groups.map((set,index)=>({set,index})).sort((a,b)=>Number(b.set.kind==='choice')-Number(a.set.kind==='choice')).map(({set,index})=>{
  const caption=set.kind==='choice'?`First visit · ${set.n} of ${set.total} other game${set.total===1?'':'s'}. ${set.flagged?set.flagged+' flagged in review.':''}`:set.kind==='position'?'Same board and turn, including other move orders.':set.kind==='theme'?'Same review tag. The underlying cause can differ.':'Same opening family.'
  return `<section class="relatedList"><h3>${esc(set.label)} · ${set.n}</h3><small>${caption} ${set.white} as White, ${set.n-set.white} as Black.</small>`+
  set.games.map((x,k)=>{
    const vs=x.side==='w'?x.black:x.white
    return btn(`visit:${index}:${k}`,`${sourceMark(x.source)}<span class="stone ${x.side==='w'?'light':''}"></span><span class="grow">${esc(vs)}<small>${esc(x.played)} · ${esc(x.result)}</small></span><small>${x.theme?esc(x.theme):x.reply?'Then '+esc(x.reply):x.ply?'Move '+Math.ceil(x.ply/2):''}</small>${icon('next',15)}`,'line')
  }).join('')+(set.n>20?'<small>Showing the 20 most recent games.</small>':'')+'</section>'
 }).join('')
 modal.showModal()
}
function decision(){return drill?.guided?drill.ply:ply}
function stepText(r){
 if(!g.id){
  const lesson={8:'Where can Black’s queen retreat?',13:'The c3 knight blocks the bishop’s path to a5.',15:'The bishop now attacks a5.',16:'The queen on a5 is undefended.',17:'White takes the queen.'}
  if(lesson[ply])return lesson[ply]
 }
 if(!ply)return 'Play through the game with the arrow keys.'
 if(r.san.endsWith('#'))return `${r.white?'White':'Black'} delivers checkmate.`
 if(r.checked&&r.drop>=5){
  if(myMove(r)&&r.alternative){
   if(r.alternative.endsWith('#'))return 'You had mate in one. Can you find it?'
   if(r.alternative.endsWith('+')&&!r.san.endsWith('+'))return r.san.startsWith('O-O')?'Which check could you play before castling?':'Look for a check before committing.'
   if(r.theme?.endsWith(' decision')&&r.alternative.includes('x'))return 'Which capture did Stockfish prefer?'
  }
  if(r.note&&myMove(r)&&!r.theme?.endsWith(' decision'))return r.note.split('. ')[0].replace(/\.?$/,'.')
  if(r.replySan)return `Stockfish’s reply is ${r.replySan}.`
 }
 if(r.drop>=5)return 'Compare this move with the engine line.'
 if(r.effect)return r.effect
 if(r.bookName)return r.bookName
 if(ply===g.data.length-1)return 'Final position.'
 if(r.grade==='Best')return 'Stockfish’s first choice.'
 return 'Little change in the evaluation.'
}
let deepSearch=null,searchToken=Date.now()
function cancelDetachedSearch(){
 if(!deepSearch)return
 const {session,at,token}=deepSearch
 if(session===guide&&at===ply&&isGuide()&&!drill&&!pv&&guide.page==='walk'&&guide.inspected===at)return
 deepSearch=null
 session.inspected=null
 call('stopFocus',token).catch(err=>toast(String(err)))
}
async function inspectPosition(){
 if(drill||pv||!isGuide()||guide.topic!=null)return
 stopPlayback()
 const session=guide,at=ply,target=depthOptions.target
 session.inspected=at
 const cached=session.searches.get(at),saved=g.data[at]
 if(cached?.depth>=target||saved.depth>=target){
  if(!cached||saved.depth>cached.depth)session.searches.set(at,{...saved})
  return render()
 }
 if(deepSearch)return
 const job={session,at,token:++searchToken,target}
 deepSearch=job
 render()
 try{
  const score=await call('focus',g.id,at,target,job.token)
  if(deepSearch!==job)return
  if(session.searches.size>=32)session.searches.delete(session.searches.keys().next().value)
  session.searches.set(at,score)
 }catch(err){
  if(deepSearch===job){session.inspected=null;toast(err.message||String(err))}
 }finally{
  if(deepSearch===job){
   deepSearch=null
   if(session===guide&&at===ply&&isGuide()&&!drill&&!pv)render()
  }
 }
}
function updateFocus(progress){
 if(!deepSearch||progress?.[0]!==deepSearch.token)return
 const score=progress[1]
 if(deepSearch.score?.depth===score.depth)return
 deepSearch.score=score
 const label=$('#liveDepth')
 if(!label)return
 label.textContent=`Depth ${score.depth} / ${deepSearch.target}`
 $('#liveLine').textContent=score.line
 $('#liveScore').textContent=ev(score)
}
function focusedBubble(){
 if(deepSearch){
  const {score,target}=deepSearch
  return bubble('','','',`<div class="topic" id="liveDepth">Depth ${score?.depth||0} / ${target}</div><span class="evalChip" id="liveScore">${esc(ev(score||g.data[ply]))}</span><span id="liveLine">${esc(score?.line||'Searching…')}</span><div class="inline">${btn('closeFocus','Stop','link')}</div>`)
 }
 const reading=guide.searches.get(ply)
 if(!reading)return bubble('Stockfish','No saved line.')
 const play=reading.pv?.length?btn('deepLine',icon('play',14)+'Play line','example'):''
 return bubble(`Stockfish · Depth ${reading.depth}`,'','',`${evalChip(reading)}${esc(reading.line||'Game over')}<div class="inline">${play}${btn('closeFocus','Back','link')}</div>`)
}
function evalChip(r){
 if(!drill&&r===g.data[ply]&&r.depth&&r.pv?.length){
  return btn('focus',esc(ev(r))+' <small>d'+r.depth+'</small>','evalChip',r.depth>=depthOptions.target?'Show saved engine line':`Analyze this position to depth ${depthOptions.target}`)
 }
 return `<span class="evalChip" title="White’s evaluation">${esc(ev(r))}</span>`
}
function stepBubble(r){
 if(pv)return lineBubble()
 if(drill){
  if(pending)return bubble(drill.preview?.san||'Your move','Checking…')
  const tried=drill.played
  if(tried){
   const text=drill.solved?(drill.reveal?'Solved with a hint.':'You found a good continuation.'):'Try a different move.'
   const follow=tried.pv?.length?btn('follow',icon('line',15)+(drill.solved?'Show follow-up':'Show miss'),'example'):''
   return bubble(`${tried.san} · ${tried.grade}`,text,tried.grade,evalChip(tried)+`<div class="inline">${follow}</div>`)
  }
  return bubble(`${drill.white?'White':'Black'} to move`,pending?'Checking…':drill.message||`Improve on ${g.data[drill.ply].san}.`,'',pending?'':'<div class="inline">'+btn('pieceHint','Hint','example')+btn('exit','Cancel','link')+'</div>')
 }
 if(guide.inspected===ply)return focusedBubble()
 const book=g.id&&r.bookName&&r.drop<5
 const grade=book?'Book':!g.id&&ply===15?'Idea':r.grade
 const label=book?(ply===guide.book?'Last book move':'Book move'):grade
 const title=!g.id&&ply===15?'8. Nd5 · Discovered attack':ply?`${move(r)} · ${label}`:'Starting position'
 const name=r.theme==='Fork'?'Show fork':r.theme==='Mate allowed'?'Show mate':r.drop>=5?'Show miss':'Show idea'
 const show=r.pv?.length?btn('follow',icon('line',15)+name,'example'):''
 const extra=`<div class="inline">${show}${btn('why','Why?','link')}</div>`
 return bubble(title,'',grade,evalChip(r)+'<span id="advice">'+esc(stepText(r))+'</span>'+extra)
}
function moveControls(){
 const at=pv?pv.i:ply,last=(pv?pv.rows:g.data).length-1
 const control=(act,label,disabled)=>`<button data-act="${act}" title="${label}" aria-label="${label}" ${disabled?'disabled':''}>${icon(act,21)}</button>`
 return `<div class="moveControls">${control('first',pv?'First move':'Starting position',!at)}${control('back','Previous move',!at)}${control(autoplay?'pause':'play',autoplay?'Pause':'Play',!last)}${control('next','Next move',at===last)}${control('last','Last move',at===last)}</div>`
}
function walkPrompt(){
 if(transit)return {speech:bubble("Next key moment",move(g.data[transit.target])),actions:btn("pause",icon("pause",16)+"Pause","primary")}
 const at=decision(),r=g.data[at],keys=momentsList()
 const intro=guide.topic!=null&&!pv&&!drill
 const next=at>=keys.at(-1)?'Finish':'Next'
 const retry=at&&myMove(r)&&r.drop>=5&&g.data[at-1].pv?.length
 const actions=pending&&drill?'':intro?btn('advance','Next'+icon('next',17),'primary'):pv?btn('stopLine',pv.resume?pv.resume.guided?'Back to retry':'Back to puzzle':pv.from==='Coach'?'Back to analysis':'Back to game','primary wide'):
  (retry?btn('demonstrate',icon('best',17)+'Best','secondary'):'')+
  (retry&&(!drill||drill.tried)?btn('reviewTry',icon('retry',17)+'Retry','secondary'):'')+
  btn('advance',icon('key',17)+next,'primary','Next key moment')
 return {speech:intro?bubble(topics[guide.topic],takeaways()[guide.topic].text):stepBubble(r),actions}
}
function walk(){
 const {speech,actions}=walkPrompt()
 const middle=drill?`<div class="retryCaption">Moves so far</div>${notation(ply)}`:
    pv?lineSteps():`${archiveLink()}${topicStrip()}${notation()}${barGraph()}`
 return `${reviewTitle()}${speech}<div class="footActions walkActions">${actions}</div>${middle}${drill?'':moveControls()}`
}
function waiting(){
 return `${reviewTitle()}<div class="pendingReview">${bubble('Preparing your review',g.opening)}
 <p id="activity">Analyzing on this PC…</p><progress></progress>
 ${btn('analyze:0','Try again','secondary retryAnalysis')}</div>`
}
function newGuide(at=null){
 stopPlayback()
 guide={page:at===null?'summary':'walk',searches:new Map(),previews:new Map(),related:new Map(),book:g.book||0,groups:[],seen:new Set(),fixed:new Set(),requesting:false}
 if(at!==null)guide.seen.add(at)
}
async function beginReview(){
 if(!g.id||g.level||guide.requesting)return
 const current=g,s=guide
 s.requesting=true
 try{
  const update=await call('review',current.id)
  if(s!==guide||g!==current)return
  if(!update?.level)throw Error('Review stopped')
  g=update
  s.book=g.book||0
  s.related.clear()
  if(screen==='Review')render()
  if(depthOptions.auto&&g.level<depthOptions.target)queueDepth(g.id).catch(err=>toast(String(err)))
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
 guide.inspected=null
 if(!g.level)return beginReview()
 leaveTrial();tab='Review'
 if(guide.page==='summary')return showTopic(0)
 if(guide.page==='done'){guide.page='summary';return render()}
 guide.topic=null
 const keys=momentsList()
 const target=back?keys.filter(k=>k<ply).at(-1):keys.find(k=>k>ply)
 if(target===undefined){guide.page=back?'summary':'done';return render()}
 guide.page='walk';return playTo(target)
}
async function reviewTry(){
 if(pending)return
 stopPlayback()
 if(drill?.guided){
  const {legal,ply:at,white,reveal}=drill
  drill={guided:true,legal,ply:at,white,reveal}
  ply=at-1
  return render()
 }
 const pos=ply-1,s=guide,game=g
 const legal=await call('legal',g.data[pos].fen)
 if(s!==guide||game!==g||!isGuide()||ply!==pos+1||pv||drill)return
 drill={guided:true,legal,ply,white:g.data[ply].white}
 ply=pos;render()
}
let lineRequest=0
async function showBranch(session,index,autostart=false){
 stopPlayback()
 const request=++lineRequest,branch=session.branches[index]
 const {base,owner,origin,resume,from}=session
 const previous=pv
 const fen=g.data[base].fen,key=fen+' '+branch.seed.join(' ')
 if(!branch.steps){
  const steps=owner.previews.get(key)||await call('preview',fen,branch.seed)
  if(!steps.length)return toast('This position ends the game.')
  owner.previews.set(key,steps)
  branch.steps=[{fen,san:'Start',uci:''},...steps]
 }
 if(request!==lineRequest||guide!==owner||autoplay||guide.page!=='walk'||screen!=='Review'||pv!==previous||(!pv&&(ply!==origin||drill!==resume||tab!==from)))return
 if(previous)previous.branches[previous.index].cursor=previous.i
 drill=null;tab='Review';guide.page='walk'
 const rows=branch.steps
 pv={...session,guided:true,index,rows,i:branch.cursor??0}
 if(autostart&&!matchMedia('(prefers-reduced-motion: reduce)').matches)togglePlayback()
 else render()
}
async function extendLine(){
 const line=pv,branch=line?.branches[line.index]
 if(!line||line.extending)return
 stopPlayback()
 line.extending=true
 const button=$('[data-act="extendLine"]')
 if(button){button.disabled=true;button.textContent='Extending…'}
 try{
  const steps=await call('continuation',g.id,line.base,branch.seed)
  if(pv!==line)return
  const fen=g.data[line.base].fen
  guide.previews.set(fen+' '+branch.seed.join(' '),steps)
  branch.steps=[line.rows[0],...steps]
  branch.complete=true
  pv={...line,rows:branch.steps,extending:false}
  render()
 }finally{
  line.extending=false
  if(button?.isConnected){button.disabled=false;button.textContent='Extend line'}
 }
}
function startLine(base,branches,index,auto=false,back=ply){
 return showBranch({base,branches,owner:guide,origin:ply,resume:drill,from:tab,back},index,auto)
}
function explainMove(){
 return demonstrate(true,false,true)
}
function comparedLine(index,result=context.result,base=ply){
 const branches=result.lines.map((l,k)=>({
  title:l.uci===g.data[base+1]?.uci?'Played':tab==='Coach'&&l.uci===context.candidate?'Your try':k===0?'Top line':'Option',
  san:l.san,seed:l.pv,score:ev(l),hint:l.effect||result.verdict
 }))
 return startLine(base,branches,index,true)
}
function demonstrate(follow=false,deep=false,explain=false){
 if(pending)return
 const at=drill?.ply??ply,r=g.data[at]
 if(deep){
  const d=guide.searches.get(at)
  return startLine(at,[{title:'Depth '+d.depth,seed:d.pv,score:ev(d)}],0,true)
 }
 const compare=at>0,base=compare?at-1:at
 const before=g.data[base],attempt=drill?.played
 const played=compare?(attempt&&(!drill.solved||attempt.uci!==before.pv?.[0])?attempt:r):null
 const branches=[]
 if(played&&played.uci!==before.pv?.[0]){
  branches.push({title:played===attempt?'Your try':'Played',san:played.san,seed:[played.uci,...(played.pv||[])],score:ev(played),
   hint:played.note?.split('. ')[0]||played.effect,grade:played.grade,explain})
 }
 const hideSolution=follow&&drill&&!drill.guided&&!drill.solved&&!drill.reveal
 if(before.pv?.length&&!hideSolution)branches.push({title:'Best',san:before.line?.replace(/^\d+\.+\s*/,'').split(' ')[0],seed:before.pv,score:ev(before),hint:compare?r.alternativeEffect:'',instead:branches[0]?.san,grade:'Best'})
 if(!branches.length)return toast('This position ends the game.')
 return startLine(base,branches,follow&&compare&&!drill?.solved?0:branches.length-1,true)
}
function lineSteps(){
 const options=pv.branches.map((branch,i)=>{
  const name=branch.steps?.[1].san||branch.seed[0]
  return btn('branch:'+i,`<small>${esc(branch.title)}</small><b>${esc(branch.san||name)}</b><span>${esc(branch.score)}</span>`,i===pv.index?'selected':'')
 }).join('')
 const steps=pv.rows.map((x,i)=>{
  const fields=i?pv.rows[i-1].fen.split(' '):[]
  const prefix=i?fields[5]+(fields[1]==='w'?'.':'…'):''
  return btn('lineStep:'+i,`<small>${prefix}</small>${esc(x.san)}`,i===pv.i?'current':'')
 }).join('')
 const more=pv.rows.length<13&&!pv.branches[pv.index].complete&&!pv.rows.at(-1).san.endsWith('#')
 return `<div class="branches">${options}</div><div class="lineSteps">${steps}${more?btn('extendLine','Extend line','link','Ask Stockfish for more moves'):''}</div>`
}
function lineBubble(){
 const branch=pv.branches[pv.index],r=pv.rows[pv.i]
 const special=r.san.endsWith('#')?'Checkmate':r.san.endsWith('+')?'Check':r.san.includes('x')?'Capture':''
 const next=pv.rows[pv.i+1]
 const first=pv.rows[1].san
 const heading=branch.instead?`Best · ${first} instead of ${branch.instead}`:`${branch.title} · ${first}`
 const hint=!pv.i?(branch.instead?'Red shows the original move. Green shows the alternative.':branch.explain&&branch.hint||'Before the move'):
  pv.i===1&&branch.hint||r.effect||special||(next?'Next · '+next.san:'End of line')
 return bubble(pv.i<=1?heading:`${branch.title} · ${r.san}`,hint,pv.i===1?branch.grade||'':'',`<span class="evalChip">${pv.i} / ${pv.rows.length-1}</span>`)
}
