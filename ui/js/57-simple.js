/* ---------- the simple edition: one calm Overview, and Needs you and Website as buttons that open the real apps ----------
   It is on only when edition.json says "simple". Every other page stays as it is, and the detailed Overview is one click away. */
const SIMPLE=BOOT.edition==='simple';
const SXP={attention:'Needs you',website:'Website'};
let sxFull=false,sxRv=null,sxAsked=0;
IC.out='<path d="M8 16L16 8M9.5 8H16v6.5"/>';
IC.mail='<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M4 8.5l8 5.5 8-5.5"/>';
IC.tasks='<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M8.5 12.5l2.5 2.5 4.5-5.5"/>';
IC.search='<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5M8.5 13v-2M11 13V8.5M13.5 13v-3"/>';
const sxL=()=>Object.assign({gmail:'https://mail.google.com/',linear:'https://linear.app/',console:'https://search.google.com/search-console',reviews:''},BOOT.links||{});
const sxOut=(href,label,cls)=>`<a class="btn ${cls||''}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}${ic('out')}</a>`;
const sxSite=u=>`<a class="btn" href="${esc(u)}" target="_blank" rel="noopener noreferrer" data-rvlive>Open the video site${ic('out')}</a>`;
const sxN=(n,one,many)=>`${fmt(n)} ${n===1?one:many}`;
/* Visitors across every connected website: the last seven days, and the seven before them. */
const sxVis=()=>D.ga.state==='ok'&&D.ga.sites.length?[sum(D.ga.sites.map(s=>sum((s.v||[]).slice(-7)))),sum(D.ga.sites.map(s=>sum((s.v||[]).slice(-14,-7))))]:null;
const sxTile=(w,ey,href,body,acts)=>`<section class="panel sx-t ${w}"><div class="sx-top"><div class="eyebrow"><b>${ey}</b></div>${href?more(href,'Open'):''}</div>${body}${acts?`<div class="sx-acts">${acts}</div>`:''}</section>`;
const sxBig=(v,unit,sub)=>`<div class="sx-v num">${v}${unit?`<small>${unit}</small>`:''}</div>${sub?`<p class="sx-s">${sub}</p>`:''}`;
const sxOff=(t,sub)=>`<div class="sx-off">${esc(t)}</div><p class="sx-s">${esc(sub)}</p>`;
const sxBack=()=>`<div class="sx-back"><a class="ghost" href="#overview"><span aria-hidden="true">←</span> Back to the simple Overview</a></div>`;
/* #overview is the simple screen. #overview/full, /sites and /clients show the detailed one. */
function sxWhich(sub){const f=!!sub;if(f!==sxFull){sxFull=f;mountOverview()}}

function sxNeeds(L){const N=D.needs,f=N.from||{};
  const split=[f.linear?`${f.linear} in Linear`:'',f.gmail?`${f.gmail} in Gmail`:''].filter(Boolean).join(' &nbsp;·&nbsp; ');
  return sxTile('w6','Needs you','',N.total?sxBig(fmt(N.total),N.total===1?'thing needs you':'things need you',split||(N.today?sxN(N.today,'is','are')+' for today':'')):sxBig('All clear','','Nothing is waiting for you right now.'),
    sxOut(L.gmail,'Open Gmail')+sxOut(L.linear,'Open Linear','line'))}
function sxMoney(){const M=D.money;if(M.state!=='ok')return sxTile('','Money','#money',sxOff('Not connected','Connect Stripe to see what came in.'));
  const s=M.sym||'$',bad=(M.failed||[]).length;
  return sxTile('','Money','#money',sxBig(s+fmt(M.total||0),'',`${esc(M.monthName||'This month')} so far${M.delta!=null?' &nbsp;'+`<span class="${M.delta>0?'up':M.delta<0?'down':'dim'}">${M.delta>0?'+':''}${M.delta}%</span>`:''}`)
    +`<p class="sx-s">${M.mrr?`${s}${fmt(M.mrr)} every month`:''}${bad?`${M.mrr?' &nbsp;·&nbsp; ':''}<span class="down">${sxN(bad,'payment','payments')} failed</span>`:''}</p>`)}
function sxWeb(L){const v=sxVis();
  return sxTile('','Website','',v?sxBig(fmt(v[0]),'',`visitors in 7 days &nbsp;${pct(v[0],v[1])}`):sxBig('Search','','Clicks, searches and pages for your websites.'),sxOut(L.console,'Open Search Console','sm'))}
function sxGoals(){const G=D.goals;if(!G.total)return sxTile('','Goals','#goals',sxOff('No goals yet','Add this week, this month and this quarter.'));
  const wk=(G.levels||[]).find(l=>l.id==='week')||(G.levels||[])[0];
  return sxTile('','Goals','#goals',sxBig(fmt(G.onTrack||0),'of '+fmt(G.total)+' on track',wk&&wk.head?'This '+String(wk.k||'week').toLowerCase()+': '+esc(wk.head):''))}
function sxMade(){const m=D.made;if(m.state!=='ok')return sxTile('','AI made','#made',sxOff(m.state==='empty'?'Nothing new':'No AI found yet',m.state==='empty'?'Your AIs saved nothing in the last 14 days.':'Scan for AI to list what they made.'));
  return sxTile('','AI made','#made',sxBig(fmt(m.total),'',`${m.total===1?'thing':'things'} your AIs made in 14 days`)+`<p class="sx-s">${(m.ais||[]).slice(0,3).map(a=>`${esc(a[0])} ${a[1]}`).join(' &nbsp;·&nbsp; ')}</p>`)}
function sxReviews(L){const r=sxRv,site=L.reviews||(r&&r.site&&r.site.live);
  if(!r)return sxTile('w6','Reviews','#reviews',sxBig('Videos','','Watch the cuts made for you and ask for changes.'),(site?sxOut(site,'Open the video site'):'')+`<a class="btn line" href="#reviews">Review the cuts</a>`);
  if(r.state!=='ok')return sxTile('w6','Reviews','#reviews',sxOff(r.state==='loading'?'Getting your videos':'Not connected',r.state==='loading'?'The cuts are being brought in.':'Paste the link of your video site once.'),(site?sxOut(site,'Open the video site'):'')+`<a class="btn line" href="#reviews">Open Reviews</a>`);
  const n=r.cuts.length,w=(r.publish&&r.publish.waiting)||0,open=(r.requests||[]).filter(q=>q.status==='ready').length;
  return sxTile('w6','Reviews','#reviews',sxBig(fmt(n),n===1?'cut to watch':'cuts to watch',[open?sxN(open,'change is','changes are')+' ready to look at':'',w?sxN(w,'approved cut is','approved cuts are')+' not online yet':''].filter(Boolean).join(' &nbsp;·&nbsp; ')||'Pause where something should change and say so.'),
    (site?sxOut(site,'Open the video site'):'')+`<a class="btn line" href="#reviews">Review the cuts</a>`)}
function sxNews(){const n=D.news,list=(n.stories||[]).slice(0,3);
  return sxTile('w8','AI news','#news',list.length?`<div class="sx-news">${list.map(s=>`<a href="${esc(s.url||'#news')}"${s.url?' target="_blank" rel="noopener noreferrer"':''}><b>${esc(s.head)}</b><small>${esc(s.name||'')}${s.t?' &nbsp;·&nbsp; '+esc(s.t):''}</small></a>`).join('')}</div>`:sxOff('No stories yet','Pick your topics on the AI news page.'))}
function sxJump(mods){const on=k=>mods[k]!==false;
  const J=[['social','Social and reels','social',on('social')],['brain','Second Brain','brain',on('second-brain')],['room','Decision Room','room',on('decisions')],['team','Your team','team',on('team')],['overview/clients','Clients','web',true],['maintain','Computer maintenance','care',true],['connections','Connections','plug',true],['overview/full','Detailed Overview','overview',true]];
  return sxTile('w4','Everything else','',`<div class="sx-jump">${J.filter(j=>j[3]).map(j=>`<a href="#${j[0]}">${IC[j[2]]?ic(j[2]):ic('arrow')}<span>${j[1]}</span></a>`).join('')}</div>`)}

function sxOverview(){const L=sxL(),mods=(BOOT.workspace&&BOOT.workspace.modules)||{},on=k=>mods[k]!==false;
  $('#ovWrap').removeAttribute('data-mode');
  $('#ov').innerHTML=`<div class="sx-hero"><div class="eyebrow">${dayHead()}</div><h1 class="title">${HELLO}</h1><p class="lede">${esc(LEDE||'Everything in one place.')}</p></div>
<div class="sx-grid">${sxNeeds(L)}${on('money')?sxMoney():''}${sxWeb(L)}${on('goals')?sxGoals():''}${on('outputs')?sxMade():''}${sxReviews(L)}${on('news')?sxNews():''}${sxJump(mods)}</div>`;
  tick();
  /* The video library is read once, then again after two minutes at the earliest. */
  if(Date.now()-sxAsked>120000){sxAsked=Date.now();getJSON('reviews').then(r=>{sxRv=r;if(SIMPLE&&!sxFull)sxOverview()}).catch(()=>{})}}

/* Needs you and Website: nothing to read here, only where to go. */
function sxPage(which){const L=sxL(),f=D.needs.from||{},v=sxVis();
  const app=(icn,glow,name,sub,href,label)=>`<a class="panel sx-app" href="${esc(href)}" target="_blank" rel="noopener noreferrer"><span class="sphere" style="--glow:${GLOW[glow]}">${ic(icn)}</span><b>${name}</b><p>${sub}</p><span class="btn">${label}${ic('out')}</span></a>`;
  const wait=(n,one,many,none)=>n?`${sxN(n,one,many)} waiting for you`:none;
  $('#sx').innerHTML=which==='website'
   ?`<div class="sx-head"><div class="eyebrow"><b>Website</b></div><h1 class="title">Your websites, <em>in Search Console.</em></h1><p class="lede">Searches, clicks and pages open in Google's own tool.</p></div>
<div class="sx-apps one">${app('search','--ice','Google Search Console',v?`${fmt(v[0])} visitors across your websites in the last 7 days.`:'How people find your websites on Google.',L.console,'Open Search Console')}</div>`
   :`<div class="sx-head"><div class="eyebrow"><b>Needs you</b></div><h1 class="title">Two places <em>to look.</em></h1><p class="lede">Your mail and your tasks open in their own apps.</p></div>
<div class="sx-apps">${app('mail','--ember','Gmail',wait(f.gmail,'message','messages','Your inbox.'),L.gmail,'Open Gmail')}${app('tasks','--violet','Linear',wait(f.linear,'task','tasks','Your tasks.'),L.linear,'Open Linear')}</div>`}
