/* ---------- Reviews: the owner's review site. Watch a cut, say what to change, check the changed version, approve, publish. ---------- */
let RV=null,rvChange=false,rvCut='',rvNow={scene:'',time:null},rvSide='changed',rvAsk=false,rvBusy='',rvAgain=false,rvMore=false,rvSig='',rvSrc='',rvTimer=0,rvAi='';
const rvClock=s=>{s=Math.max(0,Math.floor(s||0));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')};
const rvWhere=()=>rvNow.time==null?'':(rvNow.scene?'Scene '+rvNow.scene+' at ':'At ')+rvClock(rvNow.time);
const rvCutOf=id=>RV&&RV.cuts?RV.cuts.find(c=>c.id===id):null;
const rvReq=c=>c&&c.req?RV.requests.find(r=>r.id===c.req):null;
function rvLoad(quiet){return getJSON('reviews').then(rvTake).catch(e=>{if(!quiet)toast(e.message)})}
function rvTake(v){RV=v;if(!rvAi||!(v.ais||[]).includes(rvAi))rvAi=v.ai||'';rvDraw();clearTimeout(rvTimer);
  /* while an AI works, look again every few seconds; the page never needs a refresh */
  const fetching=v.state==='loading'||(v.site&&v.site.refreshing);if(v.working||fetching)rvTimer=setTimeout(()=>{if(!$('#p-reviews').hidden)rvLoad(true)},fetching?2000:5000)}
function rvDo(path,body,done){if(rvBusy)return;rvBusy=path;rvSig='';rvDraw();post('reviews/'+path,body).then(r=>{rvBusy='';rvAsk=false;rvAgain=false;rvMore=false;if(done)done(r);rvTake(r.view)}).catch(e=>{rvBusy='';rvSig='';rvDraw();toast(e.message)})}

const rvPub=()=>{const p=RV.publish;if(!p||!p.waiting)return '';const n=p.waiting;
  if(RV.site.mirror)return `<div class="panel rv-pub"><div class="grow"><b>${n===1?esc(p.names[0])+' is approved':n+' versions are approved'}. To put ${n===1?'it':'them'} online, connect the site\'s folder</b><p>This site was connected by its link, so the dashboard holds a copy that may not have every file. Publishing needs the folder the site is published from.</p></div><button class="btn" type="button" data-rvchange>Connect the folder</button></div>`;
  const what=n===1?'the approved '+esc(p.names[0])+' cut':n+' approved versions';
  return `<div class="panel rv-pub${rvAsk?' ask':''}">${rvBusy==='publish'?`<div class="grow"><b>Publishing…</b><p>Sending the site to ${esc(p.url||'your review site')}. This can take a minute.</p></div>`
    :rvAsk?`<div class="grow"><b>Publish ${what} to your review site?</b><p>It replaces what is online${p.url?' at '+esc(p.url.replace(/^https?:\/\//,'')):''}. Only approved versions are sent.</p></div><button class="btn line" type="button" data-rvno>Not now</button><button class="btn" type="button" data-rvyes>Yes, publish</button>`
    :`<div class="grow"><b>${n===1?esc(p.names[0])+' is approved and not online yet':n+' approved versions are not online yet'}</b><p>One step puts ${n===1?'it':'them'} on your review site. You can also ask your AI to publish it.</p></div><button class="btn" type="button" data-rvpub>Publish to the review site</button>`}</div>`};
const rvCard=(c,i)=>`<${c.playable?`a href="#reviews/${esc(c.id)}"`:'div'} class="rv-card${c.playable?'':' off'}"><div class="rv-shot g${i%6+1}"><b aria-hidden="true">${esc(c.initials)}</b>${c.playable?'<i></i>':''}<span class="k-${c.kind}">${esc(c.tag)}</span></div><div class="rv-b"><b>${esc(c.title)}</b><small>${esc(c.note)}</small></div></${c.playable?'a':'div'}>`;
const rvRow=r=>`<div class="cm-row log"><span class="grow"><b>${esc((r.where?r.where+' · ':'')+r.text)}</b><small>${esc(r.ai)}${r.took?' · '+esc(r.took):''}${r.status==='failed'&&r.error?' · '+esc(r.error):''}</small></span><span class="rv-st k-${r.status}">${esc(r.tag)}</span><span class="cm-size">${esc(r.when)}</span></div>`;
const rvList=L=>L.length?`<div class="panel cm-list"><div class="cm-lh"><div class="grow"><div class="eyebrow"><b>Your change requests</b></div></div></div>${L.map(rvRow).join('')}</div>`:'';

/* connecting: one box takes the site's link or its folder */
function rvDrawNone(change){const f=RV.found||[],how=RV.state==='ok';
  return `<div class="head"><div class="grow"><div class="eyebrow">${how?'Change the review site':'Not connected yet'}</div><h1 class="title">Reviews.</h1><p class="lede">Your review site, inside the dashboard. Watch a cut, say what to change, and your AI makes it.</p></div>${how?'<button class="ghost" type="button" data-rvkeep>Back</button>':''}${SIMPLE&&sxL().reviews?sxSite(sxL().reviews):''}</div>
  <div class="panel rv-side" style="margin-top:38px;max-width:720px"><div class="eyebrow"><b>Connect your review site</b></div><h4>Paste its link</h4><p>The address you open to watch your cuts. The folder it is published from works too.</p>
  ${RV.problem?`<div class="rv-said bad"><b>That did not work</b>${esc(RV.problem)}</div>`:''}
  <div class="rv-path"><input id="rvDir" type="text"${SIMPLE&&sxL().reviews&&!how?` value="${esc(sxL().reviews)}"`:''} placeholder="https://your-site.vercel.app" aria-label="The review site's link or folder" autocomplete="off" spellcheck="false"><button class="btn" type="button" data-rvdir${rvBusy?' disabled':''}>${rvBusy==='site'?'Connecting…':'Connect'}</button></div>
  ${f.length?`<div class="eyebrow" style="margin-top:24px">Found on this computer</div><div class="rv-found">${f.map(x=>`<button class="btn line" type="button" data-rvsite="${esc(x.dir)}">Use ${esc(x.name)} · ${x.cuts} ${x.cuts===1?'cut':'cuts'}</button>`).join('')}</div>`:''}</div>`}
const rvDrawLoading=()=>`<div class="head"><div class="grow"><div class="eyebrow">Connecting</div><h1 class="title">Reviews.</h1><p class="lede">Getting your review site from ${esc(RV.url.replace(/^https?:\/\//,''))}.</p></div></div>
  <div class="panel rv-side" style="margin-top:38px;max-width:720px"><div class="eyebrow"><b>Fetching the cuts</b></div><h4>${RV.files?RV.files+(RV.files===1?' file':' files')+' so far, '+esc(RV.size):'Starting'}</h4><div class="rv-wait"><i></i><i></i><i></i></div><p>This takes a minute or two the first time. You can leave this page.</p></div>`;

function rvDrawLib(){const C=RV.cuts,rank={ready:0,working:1,failed:2,approved:3},order=C.map((c,i)=>[c,i]).sort((a,b)=>(rank[a[0].kind]??9)-(rank[b[0].kind]??9)||a[1]-b[1]);
  const bits=[C.length+(C.length===1?' cut':' cuts'),RV.toReview?RV.toReview+' to review':'',RV.working?RV.working+' being changed':''].filter(Boolean);
  return `<div class="head"><div class="grow"><div class="eyebrow"><b>${bits[0]}</b>${bits.slice(1).map(b=>' &nbsp;·&nbsp; '+b).join('')}</div><h1 class="title">Reviews.</h1><p class="lede">Open a cut to watch it. Pause where something should change and say so.</p></div>${RV.site.mirror?`<button class="ghost" type="button" data-rvrefresh${RV.site.refreshing?' disabled':''}>${RV.site.refreshing?'Checking…':'Check for new cuts'}</button>`:''}${SIMPLE&&(sxL().reviews||RV.site.live)?sxSite(sxL().reviews||RV.site.live):RV.site.live?(SIMPLE?'':`<a class="ghost" href="${esc(RV.site.live)}" target="_blank" rel="noopener noreferrer">Open the site</a>`):''}</div>
  ${rvPub()}<div class="rv-grid">${order.map(([c],i)=>rvCard(c,i)).join('')}</div>${rvList(RV.requests.slice(0,8))}<p class="rv-foot">Connected to ${esc(RV.site.name)}${RV.site.mirror?' by its link'+(RV.site.fetched?', fetched '+esc(RV.site.fetched.toLowerCase()):''):''}. <button type="button" data-rvchange>Change</button></p>`}

const rvAis=()=>RV.ais.length?`<div class="eyebrow" style="margin-top:18px">Send to</div><div class="rv-ai">${RV.ais.map(a=>`<button class="chip${a===rvAi?' on':''}" type="button" data-rvai="${esc(a)}">${esc(a)}</button>`).join('')}</div>`:'';
const rvForm=(label,ph)=>RV.ais.length?`<textarea id="rvText" class="rv-note" rows="4" placeholder="${ph}" aria-label="${label}"></textarea>${rvAis()}<button class="btn" type="button" data-rvsend${rvBusy?' disabled':''}>${rvBusy==='suggest'?'Sending…':'Send to '+esc(rvAi)}</button>`
  :`<p style="margin-top:14px">No AI is connected yet, so there is nobody to send a change to.</p><a class="btn" href="#connections" style="margin-top:16px">Connect an AI</a>`;
function rvPanel(c,r){const st=r?r.status:'';
  if(st==='working')return `<div class="eyebrow"><b>${esc(r.ai)} is working on it</b></div><h4>${esc(r.where||'Your change')}</h4><p>"${esc(r.text)}"</p><div class="rv-wait"><i></i><i></i><i></i></div><p>This takes a few minutes. You can leave this page. It will say To review when the changed version is ready.</p>`;
  if(st==='ready')return `<div class="eyebrow"><b>Ready to review</b> &nbsp;·&nbsp; ${esc(r.ai)}</div><h4>${esc(r.where||'Your change')}</h4><p>"${esc(r.text)}"</p>${r.said?`<div class="rv-said"><b>What ${esc(r.ai)} did</b>${esc(r.said)}</div>`:''}
    ${rvAgain?`<div class="eyebrow" style="margin-top:20px"><b>Ask again</b></div>${rvForm('What is still not right','What is still not right?')}<button class="rv-link" type="button" data-rvback>Back</button>`
    :`<p class="rv-hint">You are watching the changed version. It is on this computer only.</p><div class="rv-acts"><button class="btn" type="button" data-rvapprove="${esc(r.id)}"${rvBusy?' disabled':''}>${rvBusy==='approve'?'Approving…':'Approve'}</button><button class="btn line" type="button" data-rvagain>Ask again</button></div><button class="rv-link" type="button" data-rvdrop="${esc(r.id)}">Put this version aside</button>`}`;
  if(st==='approved'&&!rvMore)return `<div class="eyebrow"><b>Approved</b></div><h4>Not online yet</h4><p>The new version is the one shown here. The old one is on Computer maintenance, and the new one is in AI made.</p><div class="rv-acts">${RV.site.mirror?'<button class="btn" type="button" data-rvchange>Connect the folder to publish</button>':'<button class="btn" type="button" data-rvpub>Publish to the review site</button>'}</div><button class="rv-link" type="button" data-rvmore>Suggest another change</button>`;
  return `<div class="eyebrow"><b>Suggest a change</b></div><h4 id="rvWhere">${esc(rvWhere()||'Play the cut')}</h4><p id="rvHow">${rvWhere()?'Say it in your own words.':'Pause where something should change. The scene and time are picked up for you.'}</p>${st==='failed'?`<div class="rv-said bad"><b>The last change could not be made</b>${esc(r.error||'')}</div>`:''}${rvForm('What should change','For example: hold the last frame two seconds longer.')}`}

function rvDrawCut(c){const r=rvReq(c),ready=r&&r.status==='ready'&&r.draft,src=ready&&rvSide==='changed'?r.draft+c.film.split('/').map(encodeURIComponent).join('/'):c.src;
  const hist=RV.requests.filter(x=>x.cut===c.id&&(!r||x.id!==r.id||x.status==='approved'));
  /* the player is only made again when what it plays changes, so it keeps playing while the panel updates */
  const box=$('#rvBody'),sig=c.id+'|'+(r?r.id+r.status:'')+'|'+rvAgain+rvMore+rvBusy+rvAsk+'|'+rvAi+'|'+RV.requests.length+'|'+RV.publish.waiting;
  if(!$('#rvFrame')||box.dataset.cut!==c.id){box.dataset.cut=c.id;rvSrc='';rvSig='';
    box.innerHTML=`<div class="head rv-head"><div class="grow"><a class="rv-backto" href="#reviews">← All cuts</a><div class="eyebrow" id="rvEy"></div><h1 class="title rv-title">${esc(c.title)}</h1></div></div><div id="rvBar"></div>
    <div class="rv-two"><div><div class="rv-play"><div id="rvSeg"></div><iframe id="rvFrame" title="${esc(c.title)}" allow="autoplay; fullscreen" allowfullscreen></iframe></div></div><div class="panel rv-side" id="rvPanel"></div></div><div id="rvHist"></div>`}
  if(src!==rvSrc){rvSrc=src;rvNow={scene:'',time:null};$('#rvFrame').src=src}
  $('#rvSeg').innerHTML=ready?`<div class="rv-seg" role="group" aria-label="Which version plays"><button type="button" data-rvside="current" class="${rvSide==='current'?'on':''}">Current</button><button type="button" data-rvside="changed" class="${rvSide==='changed'?'on':''}">Changed</button></div>`:'';
  $('#rvEy').innerHTML=`<b>${esc(c.tag)}</b>${ready?' &nbsp;·&nbsp; '+(rvSide==='changed'?'changed version':'current version'):''}`;
  if(sig===rvSig)return;rvSig=sig;
  const keep=$('#rvText')?$('#rvText').value:'';
  $('#rvBar').innerHTML=r&&r.status==='approved'&&(rvAsk||rvBusy==='publish')?rvPub():'';
  $('#rvPanel').innerHTML=rvPanel(c,r);if(keep&&$('#rvText'))$('#rvText').value=keep;
  $('#rvHist').innerHTML=rvList(hist)}

function rvDraw(){const box=$('#rvBody');if(!RV||!box)return;
  if(RV.state==='loading'){box.dataset.cut='';box.innerHTML=rvDrawLoading();return}
  if(RV.state!=='ok'||rvChange){const keep=$('#rvDir')?$('#rvDir').value:'';box.dataset.cut='';rvSrc='';box.innerHTML=rvDrawNone();if(keep)$('#rvDir').value=keep;return}
  const c=rvCutOf(rvCut);
  if(c&&c.playable)return rvDrawCut(c);
  box.dataset.cut='';rvSrc='';box.innerHTML=rvDrawLib()}

addEventListener('message',e=>{const d=e.data,f=$('#rvFrame');if(!d||!d.aidReview||!f||e.source!==f.contentWindow)return;
  rvNow={scene:String(d.scene||''),time:Number(d.time)||0};const w=$('#rvWhere');if(w){w.textContent=rvWhere();const h=$('#rvHow');if(h)h.textContent='Say it in your own words.'}});
document.addEventListener('click',e=>{const t=e.target;if($('#p-reviews').hidden)return;
  const site=t.closest('[data-rvsite]');if(site)return rvDo('site',{dir:site.dataset.rvsite},()=>{rvChange=false;toast('Review site connected')});
  if(t.closest('[data-rvdir]')){const v=$('#rvDir').value.trim();return v?rvDo('site',{dir:v},r=>{rvChange=false;$('#rvDir').value='';toast(r.how==='link'?'Getting your review site':r.how==='matched'?'Found its folder on this computer':'Review site connected')}):toast('Paste the link first')}
  if(t.closest('[data-rvchange]')){rvChange=true;if(rvCut)location.hash='#reviews';return rvDraw()}
  if(t.closest('[data-rvkeep]')){rvChange=false;return rvDraw()}
  if(t.closest('[data-rvrefresh]'))return rvDo('refresh',{},()=>toast('Checking for new cuts'));
  const ai=t.closest('[data-rvai]');if(ai){rvAi=ai.dataset.rvai;rvSig='';return rvDraw()}
  const side=t.closest('[data-rvside]');if(side){rvSide=side.dataset.rvside;return rvDraw()}
  if(t.closest('[data-rvsend]')){const c=rvCutOf(rvCut),text=$('#rvText').value.trim();if(!c)return;if(text.length<3)return toast('Say what should change first');
    return rvDo('suggest',{cut:c.id,text,ai:rvAi,scene:rvNow.scene,time:rvNow.time==null?'':rvNow.time},()=>{$('#rvText').value='';rvSide='changed';toast('Sent to '+rvAi)})}
  const ok=t.closest('[data-rvapprove]');if(ok)return rvDo('approve',{id:ok.dataset.rvapprove},()=>{rvSide='changed';toast('Approved')});
  const drop=t.closest('[data-rvdrop]');if(drop)return rvDo('drop',{id:drop.dataset.rvdrop},()=>toast('Put aside. The current cut is unchanged.'));
  if(t.closest('[data-rvagain]')){rvAgain=true;rvSig='';return rvDraw()}
  if(t.closest('[data-rvback]')){rvAgain=false;rvSig='';return rvDraw()}
  if(t.closest('[data-rvmore]')){rvMore=true;rvSig='';return rvDraw()}
  if(t.closest('[data-rvpub]')){rvAsk=true;rvSig='';return rvDraw()}
  if(t.closest('[data-rvno]')){rvAsk=false;rvSig='';return rvDraw()}
  if(t.closest('[data-rvyes]'))return rvDo('publish',{},r=>toast(r.url?'Published to '+r.url.replace(/^https?:\/\//,''):'Published'))});
/* leaving the page stops the film */
function reviewsLeave(){const b=$('#rvBody');clearTimeout(rvTimer);if(b&&b.dataset.cut){b.dataset.cut='';b.innerHTML='';rvSrc='';rvSig=''}}
function reviewsInit(cut){const was=rvCut;rvCut=cut||'';if(was!==rvCut){rvAgain=false;rvMore=false;rvAsk=false;rvSide='changed';rvSig=''}if(RV)rvDraw();rvLoad(!!RV)}
