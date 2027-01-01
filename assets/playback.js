'use strict'
// A running main line and a running variation each own one timer. Manual
// navigation cancels it, including any pending fast-forward destination.
let transit=null
function stopPlayback(){
 clearInterval(autoplay)
 autoplay=null
 const trip=transit
 transit=null
 trip?.resolve()
}
function togglePlayback(){
 if(autoplay){stopPlayback();return render()}
 if(!isGuide()||drill||!g.level)return
 const end=(pv?pv.rows:g.data).length-1
 if(!end)return
 if(pv){
  if(pv.i===end)pv.i=0
 }else{
  guide.page='walk'
  guide.topic=null
  guide.inspected=null
  if(ply===end)ply=0
 }
 autoplay=setInterval(()=>{
  if(!isGuide()||drill)return stopPlayback()
  if(modal.open||$('.more[open]'))return
  const at=pv?++pv.i:++ply
  if(at>=end)stopPlayback()
  render(235)
 },pv?1100:1350)
 render()
}
function playTo(target){
 const distance=target-ply
 if(distance<=1||matchMedia('(prefers-reduced-motion: reduce)').matches){
  ply=target
  return render()
 }
 const interval=650
 return new Promise(resolve=>{
  transit={target,interval,resolve}
  const tick=()=>{
   if(!isGuide()||drill||pv)return stopPlayback()
   if(modal.open||$('.more[open]'))return
   const duration=240
   if(++ply===target)stopPlayback()
   render(duration)
  }
  autoplay=setInterval(tick,interval)
  tick()
 })
}

const layoutOf=r=>r.fen.split(' ')[0].replaceAll('/','').replace(/\d/g,d=>'.'.repeat(+d))
const pieceSrc=p=>pieces[(p===p.toUpperCase()?'w':'b')+p.toUpperCase()]
function walkMode(){
 return guide.page==='walk'&&g.level&&!drill?(pv||g):null
}
function rememberBoard(el,row){
 el.dataset.uci=row.uci
 el.dataset.ply=ply
 el.dataset.game=g.id
 el.view=walkMode()
 el.flipped=flip
 el.index=pv?.i??ply
 el.layout=layoutOf(row)
}
function slidePiece(src,dst,duration){
 const img=dst.querySelector('img')
 if(!img||matchMedia('(prefers-reduced-motion: reduce)').matches)return
 img.getAnimations().forEach(a=>a.cancel())
 img.animate([{transform:`translate(${src.offsetLeft-dst.offsetLeft}px,${src.offsetTop-dst.offsetTop}px)`,zIndex:4},{transform:'none',zIndex:4}],{duration,easing:'ease-out'})
}
// Reuse the actual piece node. Reconcile against FEN for captures, en passant,
// promotions, arbitrary seeks and reverse steps, without rebuilding 64 cells.
function paintPosition(el,row,duration){
 const layout=layoutOf(row),delta=(pv?.i??ply)-el.index
 const uci=delta===-1?el.dataset.uci:row.uci
 const square=name=>el.querySelector(`[data-square="${name}"]`)
 const moving=[]
 if(Math.abs(delta)===1&&uci){
  const relocate=(from,to)=>{
   const src=square(delta===1?from:to),dst=square(delta===1?to:from)
   const img=src?.querySelector('img')
   if(!img||!dst)return
   dst.querySelector('img')?.remove()
   dst.append(img)
   moving.push([src,dst])
  }
  const from=uci.slice(0,2),to=uci.slice(2,4)
  const castle=/^e[18][cg]/.test(uci)&&square(delta===1?from:to)?.querySelector('img')?.getAttribute('src')===pieces[from[1]==='1'?'wK':'bK']
  relocate(from,to)
  if(castle)relocate((to[0]==='g'?'h':'a')+from[1],(to[0]==='g'?'f':'d')+from[1])
 }
 for(let j=0;j<64;j++){
  if(el.layout[j]===layout[j])continue
  const cell=el.children[flip?63-j:j],piece=layout[j]
  let img=cell.querySelector('img')
  if(piece==='.'){img?.remove();continue}
  if(!img){img=new Image();img.draggable=false;cell.append(img)}
  if(img.getAttribute('src')!==pieceSrc(piece))img.src=pieceSrc(piece)
 }
 el.querySelectorAll('.last').forEach(s=>s.classList.remove('last'))
 el.querySelector('.badge')?.remove()
 el.querySelectorAll('.arrow,.lineCue').forEach(node=>node.remove())
 if(row.uci){
  const dst=square(row.uci.slice(2,4))
  square(row.uci.slice(0,2)).classList.add('last')
  dst.classList.add('last')
  if(!pv)dst.insertAdjacentHTML('beforeend',badge(!g.id&&ply===15?'Idea':row.grade,'badge'))
 }
 if(pv)el.insertAdjacentHTML('beforeend',lineCue())
 if(!pv&&!g.id&&ply===15)el.insertAdjacentHTML('beforeend',boardArrow(['d2','a5']))
 rememberBoard(el,row)
 paintMarks(el)
 for(const [from,to] of moving)slidePiece(from,to,duration)
}
function syncWalk(row,duration){
 const el=$('.guided .board')
 if(!el||!walkMode()||el.view!==walkMode()||el.flipped!==flip)return false
 paintPosition(el,row,duration)
 if(!pv){
  const value=metrics(g).chances[ply]
  $('.evalbar').classList.toggle('behind',value<50)
  $('.evalbar i').style.height=value+'%'
  $('.evalbar b').textContent=evalText(row)
  document.querySelectorAll('.playerTime').forEach((time,i)=>{
   const html=playerTime(i===0?flip:!flip)
   if(time.innerHTML!==html)time.innerHTML=html
  })
  $('.moves [aria-current]')?.removeAttribute('aria-current')
  $(`.moves [data-act="ply:${ply}"]`)?.setAttribute('aria-current','true')
  $('.chance .now').style.left=ply*100/(g.data.length-1)+'%'
  document.querySelectorAll('.takeaways button').forEach((button,i)=>button.setAttribute('aria-pressed',guide.topic===i))
  const related=$('#related')
  if(related.dataset.ply!==String(ply)||guide.topic!=null||autoplay)related.replaceChildren()
  related.dataset.ply=ply
 }else{
  $('.lineSteps .current')?.classList.remove('current')
  const current=$(`[data-act="lineStep:${pv.i}"]`)
  current?.classList.add('current')
  current?.scrollIntoView({block:'nearest',inline:'nearest'})
 }
 const panel=$('.guidedPanel')
 panel.classList.toggle('playing',!!autoplay)
 if(!transit||el.trip!==transit){
  const {speech,actions}=walkPrompt()
  const part=document.createElement('template')
  part.innerHTML=speech
  const bubble=part.content.querySelector('.bubble')
  const current=$('.guidedPanel .bubble')
  current.className=bubble.className
  if(current.innerHTML!==bubble.innerHTML)current.replaceChildren(...bubble.childNodes)
  const buttons=$('.walkActions')
  if(buttons.markup!==actions){buttons.innerHTML=actions;buttons.markup=actions}
 }
 el.trip=transit
 const controls=$('.moveControls')
 const at=pv?.i??ply,end=(pv?pv.rows:g.data).length-1
 for(const i of [0,1])controls.children[i].disabled=!at
 for(const i of [3,4])controls.children[i].disabled=at===end
 const middle=controls.children[2],act=autoplay?'pause':'play'
 if(middle.dataset.act!==act){
  middle.dataset.act=act
  middle.title=autoplay?'Pause':'Play'
  middle.setAttribute('aria-label',middle.title)
  middle.innerHTML=icon(act,21)
 }
 return true
}
