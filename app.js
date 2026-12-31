'use strict';
{
const $=i=>document.getElementById(i),set=(i,t)=>{$(i).textContent=t||''};
const usd=n=>(n<0?'-':'')+'$'+Math.abs(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const el=(t,c,s)=>{const e=document.createElement(t);if(c)e.className=c;if(s!=null)e.textContent=s;return e};
const day=s=>{const[y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const today=()=>{const n=new Date;return new Date(n.getFullYear(),n.getMonth(),n.getDate())};
const short=d=>d.toLocaleDateString('en-US',{month:'short',day:'numeric'});
const daysLeft=end=>Math.round((day(end)-today())/864e5)+1;
const art=share=>{const top=Math.round(14+(1-share)*92);return `<svg viewBox="0 0 200 250" aria-hidden="true">${share>0?`<g><rect x="24" y="${top}" width="152" height="${236-top}" rx="5" fill="#2f8f5b"/><rect x="31" y="${top+7}" width="138" height="${226-top}" rx="3" fill="none" stroke="#a9dcbf" stroke-width="2"/><circle cx="100" cy="${top+46}" r="22" fill="#a9dcbf"/><text x="100" y="${top+56}" text-anchor="middle" font-size="29" font-weight="800" fill="#1d6a41" font-family="Figtree,sans-serif">$</text></g>`:''}<path d="M10 112Q10 106 16 106L86 124Q100 128 114 124L184 106Q190 106 190 112V238Q190 248 180 248H20Q10 248 10 238Z" fill="#fff6dc"/><path d="M12 107L86 126Q100 130 114 126L188 107" fill="none" stroke="#d9b56c" stroke-width="3" stroke-linecap="round"/></svg>`};
const theme=()=>{document.querySelector('meta[name=theme-color]').content=getComputedStyle(document.body).getPropertyValue('--band').trim()};
// Decisions: one at a time. Redrawn only when something changed, so a half-made choice isn't lost.
let drawn='',editing=null,picked=null;
const TALK={key:'talk',label:'Let’s talk about it',detail:'Goes on the list for your next money review.'};
// Ids that start with tx- ask how one charge is filed. They come after decisions.
const UNSURE={key:'talk',label:'Not sure',detail:'Claude will look into it.'},quick=a=>a.id.startsWith('tx-'),choices=a=>a.options.some(o=>o.key==='talk')?a.options:[...a.options,quick(a)?UNSURE:TALK];
const asks=(list=[],force)=>{
  list=[...list.filter(a=>!quick(a)),...list.filter(quick)];
  const sig=JSON.stringify(list)+editing;if(sig===drawn&&!force)return;drawn=sig;
  if(!list.some(a=>a.id===editing))editing=null;
  const open=list.filter(a=>a.state==='open'),a=list.find(a=>a.id===editing)||open[0],done=list.filter(x=>x.state!=='open'&&x!==a);
  $('ask').hidden=!a;$('done').hidden=!done.length;set('askmsg','');
  if(a){picked=a;set('asklabel',(quick(a)?'Quick check on a charge':a.both?'For you both to decide':'For you to decide')+(a.by?', by '+short(day(a.by)):'')+(open.length>1&&!editing?' (1 of '+open.length+')':''));
    set('askq',a.q);set('askwhy',a.why);$('asknote').value=a.note||'';
    set('askfoot',quick(a)?'This files the charge in Copilot at the next update. It doesn’t move any money.':'Your answer is saved to the budget app. It doesn’t move any money.');
    $('askopts').replaceChildren(...choices(a).map(o=>{const l=el('label','opt'),i=el('input'),s=el('span');i.type='radio';i.name='choice';i.value=o.key;i.checked=a.mine===o.key;
      s.append(el('b','',o.label));if(o.key===a.rec)s.append(el('em','',quick(a)?'Likely':'Recommended'));if(o.detail)s.append(el('small','',o.detail));l.append(i,s);return l}))}
  else{picked=null;$('asknote').value='';$('askopts').replaceChildren();set('askq');set('askwhy');set('asklabel')}
  $('donelist').replaceChildren(...done.map(x=>{const li=el('li'),o=choices(x).find(o=>o.key===x.mine),b=el('button','plain','Change');b.type='button';
    b.setAttribute('aria-label','Change your answer: '+x.q);b.onclick=()=>{editing=x.id;asks(list);$('ask').scrollIntoView({block:'start'})};
    li.append(el('span','',x.q),el('small','',quick(x)&&x.mine==='talk'&&x.note?'In your own words:':'You chose: '+(o?o.label:'')),...(x.note?[el('small','said',x.note)]:[]),el('small','',x.state==='waiting'?'Waiting for the other answer.':x.state==='talk'?quick(x)?o.detail:'On the list for your next money review.':x.both?'You both chose this.':'Saved.'),b);return li}))};
const show=d=>{
  document.body.dataset.level=d.level;theme();
  const at=new Date(d.asOf),hrs=(Date.now()-at)/36e5;
  set('asof','As of '+at.toLocaleString('en-US',{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}));
  $('old').hidden=hrs<30;set('old','These numbers are from '+short(at)+'. Check before you rely on them.');
  set('head',d.head);set('line',d.line);
  const n=daysLeft(d.period.end),open=n>0;
  $('envs').replaceChildren(...d.main.map(c=>{const box=el('div'),f=el('figure','env'),cap=el('figcaption');
    f.innerHTML=art(Math.max(0,Math.min(1,c.left/c.cap))||0);
    cap.append(el('span','',c.name),el('strong','',usd(Math.abs(c.left))),el('span','',c.left<0?'over the $'+c.cap+' limit':'left of $'+c.cap));f.append(cap);
    box.append(f,el('p','week',!open?'Ended '+short(day(d.period.end)):c.left<=0?'Nothing left until '+short(new Date(day(d.period.end).getTime()+36e5*30)):n<7?'Lasts '+n+(n>1?' days':' day'):'Keep to $'+Math.floor(c.left/n*7)+' a week'));return box}));
  const t=d.todo;set('dolabel',t.by?'One thing today, needed by '+short(day(t.by)):'One thing today');
  set('do',(t.who?t.who+': ':'')+t.what);set('why',t.why);
  $('tel').hidden=!t.phone;if(t.phone){$('tel').href='tel:'+t.phone.replace(/[^\d+]/g,'');set('tel','Call '+t.phone)}
  const m=d.mine;$('mine').hidden=!m;const n2=m&&m.notice;$('mnotice').hidden=!n2;set('mntitle',n2&&n2.title);set('mntext',n2&&n2.text);set('mhead',m&&m.head);set('mtip',m&&m.tip);set('mnote',m&&m.note);
  $('mlist').replaceChildren(...(m&&m.list||[]).map(c=>{const li=el('li');li.append(el('span','',c.name),el('b','',c.now));if(c.note)li.append(el('small','',c.note));return li}));
  asks(d.ask);set('askhint',d.askHint||'Whoever runs the budget app can read this.');
  set('win',d.win);alerts(d.alerts);notes(d.notes);
  set('limitsum','Other limits to '+short(day(d.period.end)));
  $('limits').replaceChildren(...d.other.map(c=>{const li=el('li');li.append(el('span','',c.name),el('b','',c.cap===0?(c.left<0?usd(-c.left)+' over':'None planned'):c.left<0?usd(-c.left)+' over':usd(c.left)+' left'));if(c.note)li.append(el('small','',c.note));return li}));
  $('five').replaceChildren(...d.five.map(c=>{const li=el('li');li.append(el('span','',c.name),el('b','',c.now),el('small','',c.note),el('small','','Target: '+c.target));return li}));
  $('foot').replaceChildren(...d.foot.map(s=>el('p','',s)));
  $('rest').hidden=false};

// What this phone keeps: its key, the last numbers (for offline) and a code request in progress.
const KEY='money-check',mem={get(){try{return JSON.parse(localStorage.getItem(KEY))||{}}catch{return{}}},put(v){try{localStorage.setItem(KEY,JSON.stringify(v))}catch{}}};
const service=window.MONEY_CHECK.service;
// Plain text on purpose: Apps Script can't answer the preflight check that a JSON type would trigger.
const call=async body=>{const c=new AbortController,t=setTimeout(()=>c.abort(),25000);
  try{const r=await fetch(service,{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'text/plain;charset=utf-8'},credentials:'omit',signal:c.signal});if(!r.ok)throw Error(r.status);return await r.json()}finally{clearTimeout(t)}};
const NET='Couldn’t connect. Check your connection and try again.';
const standalone=navigator.standalone===true||matchMedia('(display-mode: standalone)').matches;
const signin=(msg='')=>{
  const p=mem.get().pending,code=!!p&&Date.now()-p.at<6e5;
  document.body.dataset.level='tight';theme();
  $('app').hidden=true;$('signin').hidden=false;$('femail').hidden=code;$('fcode').hidden=!code;
  set('shead',code?'Check your email':'Sign in');
  set('sline',!service?'Setup isn’t finished yet.':code?'If '+p.email+' is on the list, a code is on its way. It works for 10 minutes.':'We’ll email you a code. There’s no password.');
  set('smsg',msg);$('install').hidden=standalone;
  if(code)$('code').focus()};
const busy=(f,on)=>{for(const b of f.querySelectorAll('button'))b.disabled=on};
$('femail').onsubmit=async e=>{e.preventDefault();const f=e.target,email=$('email').value.trim();
  if(!/^\S+@\S+\.\S+$/.test(email))return set('smsg','Enter your full email address.');
  busy(f,true);set('smsg','Sending…');
  try{const r=await call({action:'start',email});if(!r.ok)throw 0;mem.put({pending:{email,challenge:r.challenge,at:Date.now()}});$('code').value='';signin()}
  catch{set('smsg',NET)}finally{busy(f,false)}};
$('fcode').onsubmit=async e=>{e.preventDefault();const f=e.target,p=mem.get().pending,code=$('code').value.replace(/\D/g,'');
  if(!p)return signin();
  if(code.length!==6)return set('smsg','Enter all 6 digits.');
  busy(f,true);set('smsg','Checking…');
  try{const r=await call({action:'verify',challenge:p.challenge,code});
    if(r.ok){mem.put({token:r.token,name:r.name});$('code').value='';await open()}
    else if(r.error==='code'){$('code').select();set('smsg','That code didn’t work. Check it, or get a new one.')}
    else throw 0}
  catch{set('smsg',NET)}finally{busy(f,false)}};
const forget=()=>{mem.put({});asks([]);notes(null);$('tellnote').value='';set('tellmsg','');for(const i of['envs','limits','five','foot','mlist'])$(i).replaceChildren();for(const i of['head','line','do','why','win','asof','who','mhead','mtip','mnote','mntitle','mntext'])set(i,'');$('rest').hidden=true;signin('This phone was signed out. Sign in again to see the numbers.')};
$('askform').onsubmit=async e=>{e.preventDefault();const f=e.target,a=picked,c=f.querySelector('input:checked');
  const note=$('asknote').value.trim(),pick=c?c.value:note?'talk':'';   // words alone are an answer too
  if(!a||!pick)return set('askmsg','Pick one, or write your answer.');
  if(a.options.some(o=>o.key===pick&&o.open)&&!note)return set('askmsg','Add a few words in the box first.');
  busy(f,true);set('askmsg','Saving…');
  try{const m=mem.get(),r=await call({action:'answer',token:m.token,id:a.id,version:a.version,choice:pick,note});
    if(r.ask){const now=mem.get();if(now.data){now.data.ask=r.ask;mem.put(now)}editing=null;asks(r.ask,true);if(!r.ok&&picked)$('asknote').value=note;
      $('askmsg').textContent=r.ok?'':'This one changed since you opened it. Here’s the latest.';if(r.ok){$('done').hidden||($('done').open=true)}}
    else if(r.error==='signed_out')forget();
    else throw 0}
  catch{set('askmsg','Not saved. '+NET)}finally{busy(f,false)}};
$('again').onclick=()=>{mem.put({});signin()};
$('out').onclick=async()=>{const {token}=mem.get();$('out').disabled=true;
  try{const r=await call({action:'signout',token});if(!r.ok)throw 0;mem.put({});location.reload()}
  catch{set('who','Couldn’t sign out. Check your connection and try again.')}finally{$('out').disabled=false}};
// Notes: news someone wants to pass on. Shown only when the service can take them.
const notes=n=>{$('tell').hidden=!n;if(!n)return $('telllist').replaceChildren();
  set('tellhint',n.hint||'Whoever runs the budget app can read this.');
  $('telllist').replaceChildren(...n.last.map(x=>{const li=el('li');li.append(el('small','said',x.text),el('small','',(x.read?'Read. Sent ':'Received ')+new Date(x.when).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+(x.read?'.':'. Waiting for the next morning update.')));return li}))};
$('tellform').onsubmit=async e=>{e.preventDefault();const f=e.target,note=$('tellnote').value.trim();
  if(!note)return set('tellmsg','Write a few words first.');
  busy(f,true);set('tellmsg','Sending…');
  try{const r=await call({action:'tell',token:mem.get().token,note});
    if(r.ok){const m=mem.get();if(m.data){m.data.notes=r.notes;mem.put(m)}$('tellnote').value='';notes(r.notes);set('tellmsg','Got it. Your note was received.')}
    else if(r.error==='signed_out')forget();
    else if(r.error==='too_many')set('tellmsg','That’s a lot of notes for one day. Try again tomorrow.');
    else throw 0}
  catch{set('tellmsg','Not sent. '+NET)}finally{busy(f,false)}};
// Alerts. The card shows only when the service offers them and this phone can get them.
let offer=null;
const canPush='serviceWorker'in navigator&&'PushManager'in window&&'Notification'in window;
const subscription=async()=>(await navigator.serviceWorker.ready).pushManager.getSubscription();
const alerts=async o=>{offer=o||null;
  let on=false;if(offer&&canPush)try{const s=await subscription();on=!!s&&Notification.permission==='granted'&&s.endpoint.slice(-16)===offer.on}catch{}
  const blocked=canPush&&Notification.permission==='denied';
  $('alertoff').hidden=!on;$('alerts').hidden=!offer||!canPush||on;$('alerton').hidden=$('alerthow').hidden=$('alertsum').hidden=blocked;
  set('alertline',blocked?'Alerts are blocked for this app. On an iPhone, turn them on in Settings, Notifications, Money check.':'Want a nudge when something needs you?')};
$('alerton').onclick=async()=>{const b=$('alerton');
  const asked=Notification.requestPermission();   // first, while the tap still counts
  b.disabled=true;set('alertmsg','Turning on…');
  try{if(await asked!=='granted'){set('alertmsg','');return await alerts(offer)}
    const reg=await navigator.serviceWorker.ready,old=await reg.pushManager.getSubscription();if(old)await old.unsubscribe();
    const s=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:offer.key}),k=s.toJSON().keys;
    const r=await call({action:'alerts',token:mem.get().token,push:{endpoint:s.endpoint,p256dh:k.p256dh,auth:k.auth}});
    if(r.error==='signed_out')return forget();if(!r.ok)throw 0;
    const m=mem.get();if(m.data){m.data.alerts={...offer,on:s.endpoint.slice(-16)};mem.put(m)}
    set('alertmsg','');await alerts({...offer,on:s.endpoint.slice(-16)});
    set('who',r.sent?'Alerts are on. A test alert is on its way.':'Alerts are on, but the test alert couldn’t be sent.');$('who').scrollIntoView({block:'center'});
    const said=$('who').textContent;setTimeout(()=>{if($('who').textContent===said)set('who','Signed in as '+mem.get().name+'.')},r.sent?8000:20000)}
  catch{set('alertmsg','Couldn’t turn on alerts. Check your connection and try again.')}finally{b.disabled=false}};
$('alertstop').onclick=async()=>{const b=$('alertstop');b.disabled=true;
  try{const r=await call({action:'alerts',token:mem.get().token});if(r.error==='signed_out')return forget();if(!r.ok)throw 0;
    try{const s=await subscription();if(s)await s.unsubscribe()}catch{}
    const m=mem.get();if(m.data&&m.data.alerts){m.data.alerts.on='';mem.put(m)}await alerts({...offer,on:''})}
  catch{set('who','Couldn’t turn off alerts. Check your connection and try again.')}finally{b.disabled=false}};
const note=t=>{if($('old').hidden){$('old').hidden=false;set('old',t)}};
let checked=0,running=false;
const open=async()=>{
  const m=mem.get();if(!m.token)return signin();
  if(running)return;running=true;
  $('signin').hidden=true;$('app').hidden=false;set('who',m.name?'Signed in as '+m.name+'.':'');
  if(m.data)show(m.data);else set('head','Loading today’s numbers');
  try{const r=await call({action:'data',token:m.token});
    if(r.ok){checked=Date.now();mem.put({token:m.token,name:r.name,data:r.data});show(r.data);set('who','Signed in as '+r.name+'.')}
    else if(r.error==='signed_out')forget();
    else if(r.error==='empty')m.data?note('Couldn’t update just now. These are the last numbers.'):set('head','No numbers yet');
    else throw 0}
  catch{if(m.data)note('Couldn’t update just now. These are the last numbers.');else{set('head','Can’t load the numbers');set('line',NET)}}
  finally{running=false}};
addEventListener('visibilitychange',()=>{if(document.hidden||$('app').hidden)return;const m=mem.get();if(Date.now()-checked>3e5)open();else if(m.data)show(m.data)});
if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
service?open():signin();
}
