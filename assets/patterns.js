'use strict'

const patternAdvice={
 'Loose piece':'Before moving, check which piece will lose its last defender.',
 'Exchange':'Count the recaptures in order. Who gets the last one?',
 'Capture allowed':'After your candidate move, find their strongest capture.',
 'Fork':'Check whether their next move can hit two valuable targets.',
 'Mate allowed':'Check their forcing replies and count your king’s escape squares.',
 'Missed mate':'List your checks and test the strongest escape against each one.',
 'Forcing check':'Before committing, calculate your reply to their strongest check.',
 'Opening decision':'Compare two developing moves. What can your opponent attack after each?',
 'Middlegame decision':'Compare two candidate moves against their strongest reply.',
 'Endgame decision':'Look for a pawn race or a king entry before trading down.'
}
function themeRanks(p){
 const max=p.themes[0].games
 return `<section class="card ranks">${row('<h3>Mistake themes</h3>','<small>Games</small>')}
 ${p.themes.map(t=>btn('theme:'+t.theme,`<span>${esc(t.theme)}</span><b>${count(t.games)}</b>
 <span class="meter"><i style="width:${100*t.games/max}%"></i></span>`,t.theme===p.focus.theme?'selected':'',
 `${count(t.games)} of ${count(p.summary.reviewed)} reviewed games`)).join('')}</section>`
}
function frequency(p){
 const t=p.focus,n=p.window
 if(n<10)return `<div class="sampleNote">Trend available after ${20-p.summary.dated} more dated ${p.summary.dated===19?'review':'reviews'}.</div>`
 const delta=t.recent-t.previous
 const scale=Math.max(1,t.previous,t.recent)
 const bar=(name,v)=>`<div class="period"><small>${name} ${n}</small><span class="meter"><i style="width:${100*v/scale}%"></i></span><b>${v}</b></div>`
 return `<div class="historyBars">${row('<b>Games with this theme</b>',`<strong class="${delta<0?'improved':delta>0?'worse':''}">${delta===0?'No change':Math.abs(delta)+(delta<0?' fewer':' more')}</strong>`)}
 ${bar('Previous',t.previous)}${bar('Latest',t.recent)}</div>`
}
function focusCard(p){
 const t=p.focus,x=p.example
 const bins=[t.early,t.middle,t.late,t.long]
 const max=Math.max(...bins),label=['1–10','11–20','21–30','31+'][bins.indexOf(max)]
 const peak=max>=2&&bins.filter(v=>v===max).length===1
 const played=x?esc((x.number||Math.ceil(x.ply/2))+(x.side==='w'?'. ':'...')+(x.san||'')):''
 const reply=x?.line?.match(/^\d+\.(?:\.\.)?\s*\S+/)?.[0]
 const example=x?btn(`open:${x.game}:${x.ply}`,icon('Review',16)+'Review '+played+(reply?' → '+esc(reply):''),'exampleLink',`${x.opening} vs ${x.side==='w'?x.black:x.white} · Engine reply`):''
 const action=t.fresh?'Train this weakness':t.missed?'Retry misses':'Revisit solved'
 return `<section class="card focusCard"><div class="kicker">${t.games>1?'Practice focus':'One example'}</div>
 <h2>${esc(t.theme)}</h2>
 <div class="incidence"><b>${count(t.games)} of ${count(p.summary.reviewed)}</b> reviewed games</div>
 <p>${esc(patternAdvice[t.theme]||'Test your move against the strongest reply.')}</p>
 ${peak?`<div class="timing">First seen on moves <b>${label}</b> in ${count(max)} games</div>`:''}
 ${x?.repeats>1?`<div class="timing">${mainTitle(x)} · Same position and move in <b>${count(x.repeats)} games</b></div>`:''}
 <div class="studyTools">${btn('trainFocus',icon('Train',17)+(t.games===1&&t.fresh?'Practice position':action),'primary')}${example}</div>
 ${frequency(p)}</section>`
}
// Scores are points per finished game. Compare like colors and exclude
// the opening being measured from its baseline.
function openingRows(p){
 const known=new Map(p.codes.map(c=>[c.eco,{...c,gap:0}]))
 const totals={w:{n:0,points:0},b:{n:0,points:0}}
 for(const s of p.scores){
  if(!known.has(s.eco))continue
  const total=totals[s.side]
  total.n+=s.finished
  total.points+=s.wins+s.draws/2
 }
 for(const s of p.scores){
  const r=known.get(s.eco)
  if(!r)continue
  const other=totals[s.side],rest=other.n-s.finished,points=s.wins+s.draws/2
  const score=s.finished?points/s.finished:null
  const diff=s.finished>=10&&rest>=10?Math.round(100*(score-(other.points-points)/rest)):null
  r[s.side]={...s,score,diff}
  if(!study.side||study.side===s.side)r.gap=Math.min(r.gap,diff??0)
 }
 return [...known.values()].filter(r=>(!study.eco||r.eco===study.eco)&&(!study.side||r[study.side]))
 .sort((a,b)=>a.gap-b.gap||b.n-a.n)
}
function scoreCell(r,side){
 const s=r[side]
 if(!s)return '<span class="noScore">—</span>'
 const pct=s.finished?Math.round(s.score*100)+'%':'—'
 const delta=s.diff==null?'':`<strong class="${s.diff<0?'worse':s.diff>0?'improved':''}">${s.diff>0?'+':''}${s.diff} pp</strong>`
 const title=`${colors[side]} · ${s.wins} wins, ${s.draws} draws, ${s.finished-s.wins-s.draws} losses · ${s.reviewed} of ${s.n} reviewed`
 return btn(`patternScope:${r.eco}:${side}`,`<b>${pct}</b><small>${count(s.finished)} ${s.finished===1?'game':'games'}</small>${delta}`,'scoreCell'+(study.eco===r.eco&&study.side===side?' active':''),title)
}
function openings(p){
 const rows=openingRows(p)
 if(!rows.length)return ''
 const visible=rows.slice(0,study.expanded?rows.length:5)
 return `<section class="card scoreTable">${row('<h3>Opening scores</h3>','<small>Win = 1 · Draw = ½</small>')}
 <div class="scoreGrid scoreHead"><small>Opening</small><small>As White</small><small>As Black</small></div>
 ${visible.map(r=>`<div class="scoreGrid">${btn('patternScope:'+r.eco+':',`<small>${r.eco}</small><span class="truncate">${esc(r.name)}</span>`,'openingName',r.name)}${scoreCell(r,'w')}${scoreCell(r,'b')}</div>`).join('')}
 <div class="scoreFoot"><small>pp = percentage points vs your other openings as that color. Minimum 10 games each.</small>
 ${rows.length>5?btn('moreOpenings',study.expanded?'Show fewer':'All '+count(rows.length),'link'):''}</div></section>`
}
function patternScope(eco,side){
 study={eco,side};theme='';content.scrollTop=0
 return patterns()
}
async function dashboard(){
 const token=++serial
 const p=await call('patterns',study.eco||'',study.side||'',theme)
 if(token!==serial)return
 const {reviewed,total}=p.summary
 const codes=Object.fromEntries(p.codes.map(c=>[c.eco,c.eco+' · '+c.name]))
 const filtered=study.eco||study.side
 const analyze=total>reviewed?btn('selection',icon('Tactics',16)+(filtered?'Analyze matches':'Analyze games')):''
 const title=total===0?(filtered?'No matching games':'Import games to get started'):reviewed?'No mistakes flagged':'Analyze games to find your patterns'
 const empty=`<section class="card empty"><h2>${title}</h2>${!total&&!filtered?btn('sync','Sync games','primary'):''}</section>`
 content.innerHTML=`<section class="page study dashboard">
 ${row(`<div><h1>Patterns</h1><small>${count(reviewed)} of ${count(total)} games reviewed</small></div>`,`<div class="row">${total?btn('opening',icon('Library',16)+'View games','quiet'):''}${analyze}</div>`)}
 <div class="filters">${picker('studyEco','Opening',{'':'All openings',...codes},study.eco)}
 ${picker('studySide','Your color',colors,study.side)}${filtered?btn('clearStudy','Reset','link'):''}</div>
 ${p.focus?`<div class="diagnostics">${focusCard(p)}${themeRanks(p)}</div>`:empty}
 ${openings(p)}</section>`
 $('#studyEco').onchange=e=>patternScope(e.target.value,study.side)
 $('#studySide').onchange=e=>patternScope(study.eco,e.target.value)
 study.focus=p.focus&&{...p.focus,game:p.example?.game,ply:p.example?.ply}
}
async function trainFocus(t){
 const token=++serial
 const scope={eco:study.eco||'',side:study.side||'',mode:t.fresh?'new':t.missed?'missed':'solved'}
 const info=await call('insights',t.theme,{...scope,game:t.game,ply:t.ply})
 if(token!==serial)return
 if(!info.items.length)return dashboard()
 study=scope;theme=t.theme;deck=info.items
 return startPractice(deck[0].game,deck[0].ply)
}
