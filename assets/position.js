/* k64 bindings for the Rook review UI. See rook.js and ROOK-LICENSE.txt. */
const metricCache=new WeakMap()
function metrics(game){
 if(metricCache.has(game))return metricCache.get(game)
 const chances=game.data.map(r=>r.mate===0?(r.cp>0?100:0):chance(r))
 const items=game.data.slice(1).map((r,i)=>{
   const lost=Math.max(0,(chances[i]-chances[i+1])*(r.white?1:-1))
   return {before:game.data[i].fen,accuracy:r.grade==='Best'?100:moveAccuracy(lost),grade:r.grade}
 })
 function summary(c){
  const mine=items.filter(m=>whiteMoved(m)===c)
  return {accuracy:accuracy(items,chances,c?'white':'black')?.toFixed(1)??'–',
   count:label=>mine.filter(m=>m.grade===label).length}
 }
 const data={chances,white:summary(true),black:summary(false)}
 metricCache.set(game,data)
 return data
}
function notation(last=g.data.length-1){
 let html='<div class="moves">'
 for(const m of g.data.slice(1,last+1)){
  if(m.white||m.ply===1)html+=`<span class="no">${m.number}.</span>`+(m.white?'':'<span></span>')
  const mark=m.drop>=5?badge(m.grade):m.ply===guide.book?badge('Book'):''
  html+=`<button class="${m.grade?.toLowerCase()||''}" data-act="ply:${m.ply}" ${drill?'disabled':''} ${ply===m.ply?'aria-current="true"':''}>${esc(m.san)}<em>${mark}</em></button>`
 }
 if(isGuide()&&!drill&&g.result&&g.result!=='*')html+='<span class="gameResult">'+esc(g.result)+'</span>'
 return html+'</div>'
}
function boardArrow(pair){
 const place=s=>{
   const x=s.charCodeAt(0)-97,y=8-Number(s[1])
   return flip?[7-x,7-y]:[x,y]
 }
 return `<svg class="arrow" viewBox="0 0 8 8">${arrow(place(pair[0]),place(pair[1]))}</svg>`
}
let context=null,analysisBusy=false
const coachingView=()=>screen==='Review'&&tab==='Coach'&&!pv&&!drill
function repaintFocus(){
 const board=$('.board')
 if(!board||!coachingView())return
 const f=context?.facts?.[context.focus]
 board.querySelector('.arrow')?.remove()
 board.querySelectorAll('[data-square]').forEach(el=>el.classList.toggle('focus',!!f?.squares.includes(el.dataset.square)))
 if(f?.arrow?.length)board.insertAdjacentHTML('beforeend',boardArrow(f.arrow))
}
function coachBody(){
 const c=context
 if(!c?.facts)return '<p class="muted">Reading the board…</p>'
 const f=c.facts[c.focus]
 const switches=c.facts.length>1?`<div class="row">${btn('fact:-1',icon('back',14),'tiny','Previous idea')}<small>${c.focus+1} / ${c.facts.length}</small>${btn('fact:1',icon('next',14),'tiny','Next idea')}</div>`:''
 const parts=[`<div class="fact">${row('<span class="kicker">Position</span>',switches)}<h2>${esc(f.title)}</h2><p>${esc(f.text)}</p></div>`]
 if(!c.terminal&&!c.result){
  if(!c.searching)parts.push('<p class="muted">Try a move on the board.</p>')
 }
 if(c.result){
  const {lines,verdict}=c.result
  const message=({'Consistent preference':'The same move led both searches by at least 0.35 pawns.',
   'Unsettled':'The scores or ranking changed. Treat this as a position to study.',
   'Close choices':'The two leading moves are within 0.35 pawns. Both deserve a look.',
   'Only legal move':'There is just one legal move here.',
   'Mate line found':'A search reported mate. Check both readings below.'})[verdict]
  const played=g.data[ply+1]?.uci
  const heading=verdict==='Consistent preference'?
   (lines[0].uci===played?'Both searches back '+lines[0].san:'Both searches prefer '+lines[0].san):verdict
  const order=lines.map((_,i)=>i)
  const priority=i=>i===0?0:lines[i].uci===c.candidate?1:lines[i].uci===g.data[ply+1]?.uci?2:3
  order.sort((i,j)=>priority(i)-priority(j))
  parts.push(`<div class="result">${row(`<b>${esc(heading)}</b>`, '<small>White’s score</small>')}`)
  for(const i of order){
   const l=lines[i]
   const tags=[l.uci===g.data[ply+1]?.uci?'Played':'',l.uci===c.candidate?'Your try':''].filter(Boolean)
   const scores=ev(l)
   parts.push(btn('line:'+i,icon('play',15)+'<b>'+esc(l.san)+'</b><small class="grow">'+tags.join(' · ')+'</small>'+esc(scores),'line optionLine',l.effect||'Play line'))
  }
  parts.push(`</div><details><summary>How Stockfish checked</summary><p>${esc(message)}</p><p>Two fresh searches per move. White’s score at 60k and 320k nodes.</p>${lines.map(l=>`<p>${esc(l.san)} · ${ev({cp:l.first,mate:l.firstMate})} → ${ev(l)} · ${l.depths[0]?'depth '+l.depths.join(' → '):'game over'}</p>`).join('')}</details>`)
 }
 if(c.error)parts.push(`<p class="red">${esc(c.error)}</p>`)
 parts.push(`<details class="matches"><summary>Same position in your games</summary><div id="matches"></div></details>`)
 return parts.join('')
}
function coachActions(){
 const c=context
 return `${btn('tab:Review','Back')}${c?.terminal?'':c?.result?btn('resetCoach','Try another move','primary'):c?.searching?'<button disabled>Checking…</button>':btn('compare','Compare moves','primary')}`
}
function mountCoach(){
 const view=$('#observations'),c=context
 if(!view||!coachingView())return
 view.innerHTML=coachBody()
 $('.panel .action').innerHTML=coachActions()
 repaintFocus()
 const target=$('#matches')
 if(target)call('match',g.data[ply].fen,g.id).then(list=>{if(!list.length)target.parentElement.hidden=true;target.innerHTML=list.map(x=>btn('open:'+x.game+':'+x.ply,sourceMark(x.source)+esc(x.white)+' – '+esc(x.black)+` <small>as ${x.side==='w'?'White':'Black'} · ${esc(x.result)}</small>`,'line')).join('')})
 if(!c.request){
  c.request=Promise.all([call('coach',g.id,ply),call('legal',g.data[ply].fen)])
  c.request.then(([data,legal])=>{
   Object.assign(c,data,{legal})
   if(c===context)mountCoach()
  }).catch(error=>{c.failure=String(error);if(c===context)view.textContent='Could not verify this board. Reopen the game to try again.'})
 }
}
async function compare(candidate=''){
 const c=context
 if(!c?.facts||c.terminal||c.searching||!coachingView())return
 if(analysisBusy)return toast('Finishing the previous comparison.')
 c.selected=null;c.searching=true;c.candidate=candidate;c.error='';c.result=null
 analysisBusy=true;render()
 try{c.result=await call('coach',g.id,ply,true,candidate)}
 catch(error){c.error='Couldn’t compare moves. Try again.';c.failure=String(error)}
 finally{
  c.searching=false;analysisBusy=false
  if(context===c&&coachingView())mountCoach()
 }
}
function playable(){
 if(drill&&!drill.played&&!drill.solved&&!pending)return drill
 if(coachingView()&&context?.legal&&!context.searching&&!context.terminal)return context
 return null
}
