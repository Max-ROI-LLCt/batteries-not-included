(function(){'use strict';
  /* Christmas Eve Board. Original design and structure: Shelled AI (see ../original). Integration corrections: Claude Code (see ../INTEGRATION.md). */
  var SOURCE={user:'you told me',manufacturer:"maker's site",photo_text:'read from the box',listing:'retailer listing',estimate:'estimate',unknown:'unknown'};
  var STATE_TEXT={ready:'Ready',needs_action:'Needs action',unresolved:'To check'};
  var TABS=['gifts','shopping','tonight'];
  var MAX_OWNED=10000;
  var state={view:null,expiresAt:null,activeTab:'gifts',gen:0,queue:Promise.resolve(),inflight:0,failed:{},drafts:{},ended:null,controller:new AbortController(),timer:null};
  var els={gifts:document.getElementById('panel-gifts'),shopping:document.getElementById('panel-shopping'),tonight:document.getElementById('panel-tonight'),status:document.getElementById('status'),readiness:document.getElementById('readiness'),signout:document.getElementById('signout')};

  function text(tag,value,cls){var node=document.createElement(tag);if(cls)node.className=cls;node.textContent=value==null?'':String(value);return node}
  function clear(node){while(node.firstChild)node.removeChild(node.firstChild)}
  function setStatus(message,kind){clear(els.status);if(message)els.status.appendChild(text('p',message,kind||''))}
  function plural(n,one,many){return n+' '+(n===1?one:many)}

  /* ---- network: the only three endpoints the board may call ---- */
  function read(response){return response.json().catch(function(){return {};}).then(function(body){if(!response.ok){var error=new Error('Request failed ('+response.status+')');error.status=response.status;throw error}return body})}
  function getBoard(signal){return fetch('/api/board',{credentials:'same-origin',cache:'no-store',headers:{'Accept':'application/json'},signal:signal}).then(read)}
  function postAction(action,signal){return fetch('/api/board/action',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify(action),signal:signal}).then(read)}
  function signOut(){return fetch('/api/board/signout',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Accept':'application/json'}}).then(read)}

  /* ---- session end: remove every private thing from the page and make late responses harmless ---- */
  function endSession(kind){
    clear(document.getElementById("printout"));
    state.gen++;state.ended=kind;state.view=null;state.expiresAt=null;state.failed={};state.drafts={};state.inflight=0;state.queue=Promise.resolve();
    try{state.controller.abort()}catch(ignore){}
    state.controller=new AbortController();
    if(state.timer){clearTimeout(state.timer);state.timer=null}
    clear(els.readiness);clear(els.shopping);clear(els.tonight);clear(els.status);
    var message=kind==='signedout'?'You have signed out of this private board.':kind==='unavailable'?'This board is no longer available. Text BOARD to your chat for a new link.':'This private board link has expired. Text BOARD to your chat for a new link.';
    clear(els.gifts);els.gifts.appendChild(text('p',message,'quiet'));
    state.activeTab='gifts';showTab('gifts');
    setStatus(kind==='signedout'?'Signed out':'Session ended');
  }
  function scheduleExpiry(){
    if(state.timer){clearTimeout(state.timer);state.timer=null}
    var left=state.expiresAt?new Date(state.expiresAt).getTime()-Date.now():Infinity;
    if(left===Infinity)return;
    if(left<=0){endSession('expired');return}
    var gen=state.gen;state.timer=setTimeout(function(){if(gen===state.gen)endSession('expired')},Math.min(left,2147483647));
  }

  /* ---- what the backend actually returns (see src/core/board.ts) ---- */
  function giftState(gift){
    var reqs=gift.requirements||[];
    if(!reqs.length)return 'nothing';
    if(reqs.some(function(r){return r.state==='needs_action'}))return 'attention';
    if(gift.question||reqs.some(function(r){return r.state==='unresolved'}))return 'check';
    return 'ready';
  }
  function giftBadge(s){return s==='ready'?['Ready','ready']:s==='attention'?['Needs action','attention']:s==='check'?['Still to check','check']:['Nothing found yet','check']}
  function sourceNote(req){
    var s=SOURCE[req.source]||'unknown';
    if(req.source==='estimate')return 'estimate';
    return s+(req.resolution==='confirmed'?', confirmed':req.resolution==='estimated'?', estimated':', not confirmed');
  }

  /* ---- rendering ---- */
  function renderMessage(node,message,retry){clear(node);node.appendChild(text('p',message,'quiet'));if(retry){var b=text('button','Try again','retry');b.type='button';b.addEventListener('click',retry);node.appendChild(b)}}
  function render(){
    if(!state.view){renderMessage(els.gifts,'Loading your board…');return}
    var snapshot=captureUi();
    renderReadiness();renderGifts();renderShopping();renderTonight();showTab(state.activeTab);
    restoreUi(snapshot);
  }
  function renderReadiness(){
    clear(els.readiness);
    var gifts=state.view.gifts||[];
    if(!gifts.length)return;
    var ready=gifts.filter(function(g){return giftState(g)==='ready'}).length;
    var line=document.createElement('div');line.className='readiness-line';
    line.appendChild(text('span','Gift readiness'));line.appendChild(text('strong',ready+' of '+gifts.length+' ready'));
    els.readiness.appendChild(line);
    var track=document.createElement('div');track.className='readiness-track';track.setAttribute('aria-hidden','true');
    var fill=document.createElement('span');fill.style.width=(gifts.length?ready/gifts.length*100:0)+'%';
    track.appendChild(fill);els.readiness.appendChild(track);
  }
  function renderGifts(){
    clear(els.gifts);
    var gifts=state.view.gifts||[];
    if(!gifts.length){renderMessage(els.gifts,"No gifts yet. Text a photo of a gift's box and it will appear here.");return}
    var head=document.createElement('div');head.className='section-heading';
    head.appendChild(text('h2','Gifts'));head.appendChild(text('span',plural(gifts.length,'gift','gifts'),'quiet'));
    els.gifts.appendChild(head);
    var list=document.createElement('div');list.className='gift-list';
    gifts.forEach(function(gift){
      var card=document.createElement('article');card.className='gift-card';
      var top=document.createElement('div');top.className='gift-meta';
      var badge=giftBadge(giftState(gift));
      top.appendChild(text('span',badge[0],'badge '+badge[1]));
      top.appendChild(text('span','Gift '+gift.number+(gift.identifier?' · '+gift.identifier:'')));
      card.appendChild(top);
      card.appendChild(text('h3',gift.name||'Gift'));
      if(gift.question){var q=document.createElement('p');q.className='question';q.appendChild(text('strong','Question: '));q.appendChild(document.createTextNode(String(gift.question)));q.appendChild(text('span',' Reply by text to answer.','quiet'));card.appendChild(q)}
      var reqList=document.createElement('ul');reqList.className='requirement-list';
      (gift.requirements||[]).forEach(function(req){
        var li=document.createElement('li');li.className='req req-'+req.state;
        li.appendChild(text('span',STATE_TEXT[req.state]||'To check','req-state'));
        var body=document.createElement('span');body.className='req-text';
        var quantity=(req.kind==='battery'||req.kind==='supply')&&req.count!=null?req.count+' × ':'';
        body.appendChild(text('span',quantity+(req.label||'')+(req.detail?' — '+req.detail:'')));
        body.appendChild(text('small',sourceNote(req),'req-source'));
        li.appendChild(body);reqList.appendChild(li);
      });
      if(!reqList.firstChild)reqList.appendChild(text('li','Nothing found yet about what this needs.','quiet'));
      card.appendChild(reqList);
      if(gift.sourcePage&&gift.sourcePage.url){
        try{var url=new URL(gift.sourcePage.url);
          if(url.protocol==='https:'){var link=text('a','View source page ('+(gift.sourcePage.host||url.hostname)+')','source-link');link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';card.appendChild(link)}
        }catch(ignore){}
      }
      if(gift.batteryInstallation){
        var choices=gift.batteryInstallation==='installed'?[['undo','Undo battery installation']]:[['drawer','Installed from drawer'],['separate','Installed with separate batteries']];
        choices.forEach(function(choice){
          var button=text('button',choice[1]);button.type='button';
          button.dataset.key='installation-'+gift.number+'-'+choice[0];
          button.addEventListener('click',function(){mutate({type:'installation',giftNumber:gift.number,revision:gift.revision,source:choice[0]},button.dataset.key)});
          card.appendChild(button);
        });
      }
      list.appendChild(card);
    });
    els.gifts.appendChild(list);
  }
  function numberInput(key,label,value,item){
    var input=document.createElement('input');input.type='number';input.min='0';input.max=String(MAX_OWNED);input.step='1';input.inputMode='numeric';input.value=String(value);
    input.setAttribute('aria-label',label);input.dataset.key=key;input.dataset.item=item;input.dataset.server=String(value);
    input.addEventListener('input',function(){state.drafts[key]=input.value});
    input.addEventListener('change',saveOwned);
    return input;
  }
  function renderShopping(){
    clear(els.shopping);
    var head=document.createElement('div');head.className='section-heading';head.appendChild(text('h2','Shopping list'));els.shopping.appendChild(head);
    var view=state.view,rows=view.shopping||[],inv=view.inventory||{},counts=view.counts||{};
    var listed={};rows.forEach(function(r){listed[r.item]=true});
    var other=Object.keys(inv).filter(function(k){return !listed[k]});
    if(!rows.length){
      var shoppingMessage='Nothing to shop for yet. Text a photo of a gift’s box.';
      if(view.gifts.length){
        if(counts.unresolved||view.gifts.some(function(g){return g.question||!g.requirements.length}))shoppingMessage='Nothing confirmed to buy yet. Check the open details in Gifts.';
        else if(view.tools.some(function(t){return !t.owned}))shoppingMessage='No supplies to buy. Check the tools below before wrapping.';
        else shoppingMessage='You can skip the store run. All known supplies are covered.';
      }
      renderMessageAppend(els.shopping,shoppingMessage);
    }else{
      var table=document.createElement('table');table.className='shopping-table';
      var thead=document.createElement('thead'),tr=document.createElement('tr');
      ['Item','Needed','You have','To buy'].forEach(function(v){var th=text('th',v);th.scope='col';tr.appendChild(th)});
      thead.appendChild(tr);table.appendChild(thead);
      var tbody=document.createElement('tbody');
      rows.forEach(function(item){
        var unresolved=(item.unresolvedGifts||[]).length>0;
        var row=document.createElement('tr');if(unresolved)row.className='unresolved-row';
        var label=document.createElement('td');label.appendChild(text('span',item.label||item.item));
        label.appendChild(text('small',(item.needed>0?'needs '+item.needed+(item.estimated?' (estimate)':''):'how many is not known yet'),'needs'));
        if(unresolved)label.appendChild(text('small','Gift '+item.unresolvedGifts.join(', ')+' still unknown','unknown-note'));
        row.appendChild(label);
        row.appendChild(text('td',item.needed>0?item.needed+(item.estimated?' (est.)':''):'—','needed-col'));
        var own=document.createElement('td'),control=document.createElement('div');control.className='quantity-control';
        control.appendChild(numberInput('owned:'+item.item,'You have, '+(item.label||item.item),item.owned,item.item));own.appendChild(control);row.appendChild(own);
        var buy=item.needed>0?(unresolved?(item.toBuy>0?'at least '+item.toBuy:'none so far'):String(item.toBuy)):(unresolved?'unknown':'—');
        row.appendChild(text('td',buy,'remaining'));
        tbody.appendChild(row);
      });
      table.appendChild(tbody);els.shopping.appendChild(table);
    }
    if(other.length){
      els.shopping.appendChild(text('h3','Other supplies you have'));
      var ol=document.createElement('div');ol.className='tool-list';
      other.forEach(function(k){var row=document.createElement('div');row.className='tool-row';row.appendChild(text('span',k));var c=document.createElement('div');c.className='quantity-control';c.appendChild(numberInput('owned:'+k,'You have, '+k,inv[k],k));row.appendChild(c);ol.appendChild(row)});
      els.shopping.appendChild(ol);
    }
    var tools=view.tools||[];
    if(tools.length){
      els.shopping.appendChild(text('h3','Tools'));
      var toolList=document.createElement('div');
      tools.forEach(function(tool){
        var row=document.createElement('div');row.className='tool-row';
        var name=document.createElement('span');name.appendChild(document.createTextNode(tool.name));
        if((tool.giftNumbers||[]).length)name.appendChild(text('small','for gift '+tool.giftNumbers.join(', '),'needs-line'));
        row.appendChild(name);
        var btn=text('button',(tool.owned?'✓ ':'')+'I have this','tool-control');btn.type='button';btn.setAttribute('aria-pressed',tool.owned?'true':'false');btn.setAttribute('aria-label','I have '+tool.name);
        btn.dataset.key='tool:'+tool.name;btn.dataset.name=tool.name;btn.dataset.server=tool.owned?'1':'0';btn.addEventListener('click',saveTool);
        row.appendChild(btn);toolList.appendChild(row);
      });
      els.shopping.appendChild(toolList);
    }
  }
  function renderMessageAppend(node,message){node.appendChild(text('p',message,'quiet'))}
  function renderTonight(){
    clear(els.tonight);
    var t=state.view.tonight||{jobs:[],openCount:0,estimatedMinutes:0},jobs=t.jobs||[];
    var head=document.createElement('div');head.className='section-heading';
    head.appendChild(text('h2','Tonight'));head.appendChild(text('span',jobs.length?plural(t.openCount,'job','jobs')+' to do':'','quiet'));
    els.tonight.appendChild(head);
    if(!jobs.length){
      var gifts=state.view.gifts||[];
      var message=gifts.length?'No preparation jobs on the list for tonight.':'Nothing to prepare yet. Text a photo of a gift’s box.';
      if(gifts.length&&gifts.every(function(g){return giftState(g)==='ready'}))message+=' Every listed gift is ready to wrap.';
      renderMessageAppend(els.tonight,message);return
    }
    var groups=[],byGift={};
    jobs.forEach(function(job){var g=byGift[job.giftNumber];if(!g){g=byGift[job.giftNumber]={number:job.giftNumber,name:job.giftName,jobs:[]};groups.push(g)}g.jobs.push(job)});
    var list=document.createElement('div');list.className='task-list';
    groups.forEach(function(g){
      var group=document.createElement('section');group.className='task-group';
      group.appendChild(text('h3','Gift '+g.number+': '+g.name));
      g.jobs.forEach(function(job){
        var key='prep:'+job.giftNumber+':'+job.job;
        var row=document.createElement('label');row.className='task-row';
        var check=document.createElement('input');check.type='checkbox';check.checked=!!job.done;check.dataset.key=key;check.dataset.gift=String(job.giftNumber);check.dataset.job=job.job;check.dataset.server=job.done?'1':'0';
        check.addEventListener('change',saveTask);
        row.appendChild(check);row.appendChild(text('span',job.label||job.job,job.done?'task-done':''));
        group.appendChild(row);
      });
      list.appendChild(group);
    });
    els.tonight.appendChild(list);
    if(t.estimatedMinutes>0)els.tonight.appendChild(text('p','Estimated preparation time: about '+t.estimatedMinutes+' minutes (an estimate).','quiet'));
    if(t.openCount===0){
      var unresolved=(state.view.counts||{}).unresolved>0;
      els.tonight.appendChild(text('div',unresolved?'All the preparation jobs are done. Some gifts still need a check, so see the Gifts tab.':'All the preparation jobs are done. Merry Christmas.','celebration'));
    }
  }

  /* ---- keep the user's place across a re-render ---- */
  function controlByKey(key){var all=document.querySelectorAll('[data-key]');for(var i=0;i<all.length;i++)if(all[i].dataset.key===key)return all[i];return null}
  function captureUi(){
    var a=document.activeElement,snap={key:null,start:null,end:null};
    if(a&&a.dataset&&a.dataset.key){snap.key=a.dataset.key;try{snap.start=a.selectionStart;snap.end=a.selectionEnd}catch(ignore){}}
    return snap;
  }
  function restoreUi(snap){
    Object.keys(state.drafts).forEach(function(key){var c=controlByKey(key);if(c&&c.type==='number')c.value=state.drafts[key]});
    Object.keys(state.failed).forEach(function(key){
      var f=state.failed[key],c=controlByKey(key);if(!c)return;
      if(f.action.type==='owned'){c.value=String(f.action.qty)}
      else if(f.action.type==='prep'){c.checked=f.action.done}
      else if(f.action.type==='tool'){c.setAttribute('aria-pressed',f.action.owned?'true':'false');c.textContent=(f.action.owned?'✓ ':'')+'I have this'}
      c.setAttribute('aria-invalid','true');c.classList.add('not-saved');
    });
    if(snap.key){var c2=controlByKey(snap.key);if(c2){c2.focus();try{if(snap.start!=null&&c2.setSelectionRange)c2.setSelectionRange(snap.start,snap.end)}catch(ignore){}}}
  }

  /* ---- writes: one at a time, in order; every action is a "set", so a retry never double-counts ---- */
  function saveOwned(event){
    var input=event.target,raw=String(input.value).trim(),key=input.dataset.key;
    if(!/^\d+$/.test(raw)||Number(raw)>MAX_OWNED){setStatus('Enter a whole number from 0 to '+MAX_OWNED+'. Your entry is still here.','error');input.setAttribute('aria-invalid','true');return}
    input.removeAttribute('aria-invalid');
    mutate({type:'owned',item:input.dataset.item,qty:Number(raw)},key);
  }
  function saveTool(event){var button=event.currentTarget;mutate({type:'tool',name:button.dataset.name,owned:button.dataset.server!=='1'},button.dataset.key)}
  function saveTask(event){var check=event.target;mutate({type:'prep',giftNumber:Number(check.dataset.gift),job:check.dataset.job,done:check.checked},check.dataset.key)}
  function mutate(action,key){
    var gen=state.gen;
    delete state.drafts[key];
    state.failed[key]=undefined;delete state.failed[key];
    state.inflight++;setStatus('Saving…');
    state.queue=state.queue.then(function(){
      if(gen!==state.gen)return;
      return postAction(action,state.controller.signal).then(function(result){
        if(gen!==state.gen)return;
        if(!result||!result.view)throw new Error('no view');
        state.view=result.view;
      }).catch(function(error){
        if(gen!==state.gen)return;
        if(error&&error.status===401){endSession('expired');return}
        if(error&&error.status===409){endSession('unavailable');return}
        if(error&&error.status===422&&action.type==='installation'){state.stale='Check the battery requirement and your drawer count. Choose separate batteries if you used another supply.';return}
        if(error&&error.status===404){state.stale='That item changed in your chat, so the board was refreshed.';return}
        if(error&&error.status===412){state.stale='That item changed, so the board was refreshed.';return}
        state.failed[key]={action:action};
      });
    }).then(function(){
      if(gen!==state.gen)return;
      state.inflight--;
      if(state.inflight>0)return;
      if(state.stale){var explanation=state.stale;state.stale=false;refresh(explanation);return}
      finishBatch();
    });
  }
  function finishBatch(){
    render();
    var keys=Object.keys(state.failed);
    if(!keys.length){setStatus('Saved','ok');return}
    clear(els.status);
    els.status.appendChild(text('p','Could not save '+plural(keys.length,'change','changes')+'. Your entries are still here.','error'));
    var retry=text('button','Retry','retry');retry.type='button';retry.addEventListener('click',retryFailed);els.status.appendChild(retry);
  }
  function retryFailed(){
    var pending=Object.keys(state.failed).map(function(k){return [k,state.failed[k].action]});
    pending.forEach(function(p){mutate(p[1],p[0])});
  }

  /* ---- reading ---- */
  function load(message){
    var gen=state.gen;
    return getBoard(state.controller.signal).then(function(result){
      if(gen!==state.gen)return;
      if(!result||!result.view)throw new Error('no view');
      state.view=result.view;state.expiresAt=result.expiresAt;state.ended=null;
      scheduleExpiry();if(state.view){render();setStatus(message||'')}
    }).catch(function(error){
      if(gen!==state.gen)return;
      if(error&&error.status===401){endSession('expired');return}
      if(!state.view){renderMessage(els.gifts,'We could not load this board.',function(){renderMessage(els.gifts,'Loading your board…');load()});setStatus('Board unavailable','error')}
      else setStatus('Could not refresh the board just now.','error');
    });
  }
  function refresh(message){return load(message)}

  /* ---- tabs: arrow keys, Home and End move between them ---- */
  function showTab(name){
    state.activeTab=name;
    TABS.forEach(function(key){
      var active=key===name;
      document.getElementById('panel-'+key).hidden=!active;
      var tab=document.getElementById('tab-'+key);
      tab.classList.toggle('is-active',active);tab.setAttribute('aria-selected',active?'true':'false');tab.tabIndex=active?0:-1;
    });
  }
  document.querySelectorAll('.tab').forEach(function(tab){tab.addEventListener('click',function(){showTab(tab.dataset.view)})});
  document.querySelector('.tabs').addEventListener('keydown',function(event){
    var i=TABS.indexOf(state.activeTab),n=null;
    if(event.key==='ArrowRight')n=(i+1)%TABS.length;else if(event.key==='ArrowLeft')n=(i+TABS.length-1)%TABS.length;else if(event.key==='Home')n=0;else if(event.key==='End')n=TABS.length-1;
    if(n===null)return;
    event.preventDefault();showTab(TABS[n]);document.getElementById('tab-'+TABS[n]).focus();
  });

  function printPlan(suppliesOnly){
    var view=state.view, output=document.getElementById('printout');clear(output);
    if(!view || state.ended || state.inflight || location.hash || !state.expiresAt || Date.now()>=new Date(state.expiresAt).getTime())return;
    output.appendChild(text('h1',suppliesOnly?'Supplies to find':'Your preparation guide'));
    function line(value){output.appendChild(text('p',value))}
    var listed=0;
    (view.shopping||[]).forEach(function(s){
      // Free-form labels can reveal a product. Only known battery sizes go on the helper sheet.
      if(suppliesOnly && (s.kind!=='battery'||!/^(AA|AAA|AAAA|C|D|9V|CR2032)$/.test(s.item)))return;
      if(s.estimated||s.unresolvedGifts.length){line(s.label+': verify before buying.');listed++;return}
      if(s.toBuy>0){line('Buy '+s.toBuy+' '+s.label+'.');listed++}
    });
    if(!listed)line('No confirmed purchases on this sheet.');
    if(!suppliesOnly){
      output.appendChild(text('h2','Setup and evidence'));
      (view.gifts||[]).forEach(function(g){
        output.appendChild(text('h3',g.name));
        g.requirements.forEach(function(r){line(r.label+': '+r.detail)});
        if(g.sourcePage){line('Source: '+g.sourcePage.url)}
        if(g.question)line('Still to check: '+g.question);
      });
    }
    window.print();
  }
  document.getElementById('print-guide').addEventListener('click',function(){printPlan(false)});
  document.getElementById('print-supplies').addEventListener('click',function(){printPlan(true)});
  window.addEventListener('afterprint',function(){clear(document.getElementById('printout'))});
  els.signout.addEventListener('click',function(){
    var wasView=state.view!==null;
    endSession('signedout');
    signOut().catch(function(){
      setStatus('Signed out on this screen, but the server could not confirm it. Close this tab; the link expires on its own.','error');
    });
    void wasView;
  });
  document.addEventListener('visibilitychange',function(){
    if(document.visibilityState==='visible'&&state.view&&state.inflight===0&&Object.keys(state.failed).length===0)refresh();
  });

  var today=new Date();
  if(!(today.getFullYear()===2026 && today.getMonth()===11 && today.getDate()<=25)){
    document.title='Preparation Board';
    document.getElementById('page-title').textContent='Your preparation board';
  }
  showTab('gifts');renderMessage(els.gifts,'Loading your board…');
  load();
}());
