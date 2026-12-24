/* 所有高频编辑共用就地录入、自动保存与可恢复删除。 */
const SC={drafts:new Map(),busy:new Set(),order:[],queue:Promise.resolve()};
function scError(el,msg){let p=el.parentElement.querySelector('.sc-error');if(!p){p=document.createElement('small');p.className='sc-error';p.setAttribute('role','alert');el.parentElement.appendChild(p);}p.textContent=msg;}
function scOptions(kind,value){return S.lanes.filter(l=>l.kind===kind).map(l=>`<option value="${esc(l.id)}" ${l.id===value?'selected':''}>${esc(l.name)}</option>`).join('');}
async function scTaskPatch(id,patch){const t=S.tasks.find(t=>t.id===id);const r=await api('/api/task',{taskId:id,...patch});Object.assign(t,r.task);return t;}
function scEdit(el,scope,id,field,value,extra={}){
  if(el.querySelector('input,textarea,select'))return;
  const input=document.createElement(extra.multiline?'textarea':extra.options?'select':'input');input.className='sc-inline';input.setAttribute('aria-label',extra.label||'修改内容');
  if(extra.options)input.innerHTML=extra.options;else input.value=value??'';
  if(extra.type)input.type=extra.type;if(extra.options)input.value=value;
  const original=el.innerHTML;el.replaceChildren(input);input.focus();if(input.select)input.select();let busy=false,cancel=false;
  const save=async()=>{if(busy||cancel)return;let val=input.value.trim();if(field==='title'||field==='name'){if(!val){scError(input,'名称不能为空');return;}}
    if(['hours','need','dueDay','amount'].includes(field)){val=Number(val);const max=field==='hours'?12:field==='dueDay'?31:field==='need'?100:Infinity;if(!Number.isFinite(val)||val<(field==='amount'?0:1)||val>max||field!=='amount'&&!Number.isInteger(val)){scError(input,'请输入有效数值');return;}}
    busy=true;input.setAttribute('aria-busy','true');
    try{if(scope==='task')await scTaskPatch(id,{[field]:val});else if(scope==='life'){const r=await api('/api/life/item',{id,[field]:val});Object.assign(S.life.find(x=>x.id===id),r.item);}else {const r=await api('/api/output',{taskId:id,key:extra.key,[field]:val});Object.assign(S.tasks.find(t=>t.id===id).outputs.find(o=>o.key===extra.key),r.output);}render();toast('已保存');}
    catch(e){busy=false;input.removeAttribute('aria-busy');scError(input,'保存未成功，已保留输入内容；按 Enter 重试。');}
  };
  input.onkeydown=e=>{if(e.key==='Escape'){e.stopPropagation();cancel=true;el.innerHTML=original;}if(e.key==='Enter'&&!e.isComposing&&(!extra.multiline||e.ctrlKey||e.metaKey)){e.preventDefault();save();}};
  input.onblur=()=>{if(!busy&&!cancel)save();};
}
/* 新建与编辑共用同一套表单：字段、栅格、产出清单、校验、保存反馈只有一处实现。
   editId 传入时为编辑态，隐藏模板相关项，保存走 /api/task 并整份提交产出定义。 */
function scCreateTask(laneId,presetId,editId){
  const works=S.lanes.filter(l=>l.kind==='work');if(!works.length&&!editId)return openLaneForm(null,'work');
  if(!works.length){toast('请先创建工作分组');return openLaneForm(null,'work');}
  const edit=editId?S.tasks.find(x=>x.id===editId):null;
  if(editId&&!edit){toast('任务不存在，请刷新后重试');return;}
  let recent='';try{recent=localStorage.getItem('wb_recent_lane')||'';}catch(e){}
  const lane=works.find(l=>l.id===(edit?edit.lane:(laneId||WB.lane||recent)))?.id||works[0].id;
  const presets=(S.presets||[]).filter(p=>works.some(l=>l.id===p.lane));
  let recentPreset=presetId||'';try{if(!recentPreset)recentPreset=localStorage.getItem('wb_recent_preset')||'';}catch(e){}
  let dir='';try{dir=localStorage.getItem('wb_recent_dir')||'';}catch(e){}
  let keepTouched=false;
  const presetOf=id=>(S.presets||[]).find(p=>p.id===id);
  const laneOf=id=>S.lanes.find(l=>l.id===id);
  openModal(edit?'编辑任务':'新建任务',`<form id="sc-create">
    <div class="sc-field" ${edit?'style="display:none"':''}><label for="sc-preset">套用模板</label>
      <div class="sc-pickrow">
        <select class="inp" id="sc-preset"><option value="">不使用模板</option>${presets.map(p=>`<option value="${p.id}" ${p.id===recentPreset?'selected':''}>${esc(p.name)} · ${esc((laneOf(p.lane)||{}).name||'')}${p.hours>1?' · '+p.hours+' 课时':''}</option>`).join('')}</select>
        <button type="button" class="btn tint" id="sc-preset-new">${wi('plus')}新建任务模板</button>
      </div></div>
    <div class="sc-field"><label for="sc-title">任务名称</label>
      <input id="sc-title" class="inp" value="${esc(edit?edit.title:'')}" placeholder="填写名称，按 Enter ${edit?'保存':'创建'}" maxlength="40"></div>
    <div class="sc-pair three">
      <div class="sc-field"><label for="sc-lane">分组</label><select class="inp" id="sc-lane">${scOptions('work',lane)}</select></div>
      <div class="sc-field"><label for="sc-hours">课时</label><input id="sc-hours" class="inp" type="number" min="1" max="12" value="${edit?(edit.hours||1):1}"></div>
      <div class="sc-field"><label for="sc-repeat">重复方式</label>
        <select class="inp" id="sc-repeat" title="周期与长期任务会常驻今日">
          ${Object.entries({once:'单次',weekly:'每周',monthly:'每月',ongoing:'长期'}).map(([k,v])=>`<option value="${k}" ${(edit&&edit.repeat||'once')===k?'selected':''}>${v}</option>`).join('')}
        </select></div>
    </div>
    <div class="sc-field"><label for="sc-dir">文件夹<span class="sc-sub">直接选择该任务文件所在目录</span></label>
      <div class="sc-path-row">
        <input class="inp" id="sc-dir" readonly placeholder="可暂不选择，稍后补充">
        <button type="button" class="btn" id="sc-dir-pick">选择</button>
      </div></div>
    <div class="sc-field"><label for="sc-next">卡片备注<span class="sc-sub">留空则展示自动进度</span></label>
      <input id="sc-next" class="inp" value="${esc(edit?(edit.next||''):'')}" maxlength="200" placeholder="例：待客户确认课件风格"></div>
    <div class="sc-field"><div class="sc-out-head"><label>${edit?'产出清单':'本次产出清单'}</label><span class="sc-out-count" id="sc-out-count"></span></div>
      <div class="sc-out-tip">「文件」按关联目录中的文件名识别；「线上」用于公众号文章、网盘拉新等不落盘的成果，由你手动登记份数。${edit?'已打过的状态与份数会保留。':''}</div>
      <div class="outs" id="lOuts" data-slim="1"></div>
      <div class="sc-out-actions"><button class="btn tint sm" type="button" id="sc-out-add">${wi('plus')}文件产出</button><button class="btn tint sm" type="button" id="sc-out-online">${wi('send')}线上成果</button></div></div>
    <div class="sc-keep" ${edit?'style="display:none"':''}><label class="sc-keep-label"><input type="checkbox" id="sc-keep"><span class="sc-keep-track"></span>保存为模板</label><span class="sc-keep-hint">下次新建时可直接套用</span></div>
    <div class="sc-field" id="sc-keep-box" ${edit?'style="display:none"':'hidden'}><label for="sc-keep-name">模板名称</label><input class="inp" id="sc-keep-name" maxlength="24" placeholder="例：四年级教学设计包"></div>
    <p class="sc-error" id="sc-create-error" role="alert"></p>
    <button type="submit" hidden>创建</button></form>`,
    `${edit?'<button class="btn danger" id="sc-task-del">删除任务</button>':'<button class="btn" id="sc-from-folder">从目录创建</button>'}<span class="sp"></span><button class="btn" id="sc-cancel">取消</button><button class="btn primary" id="sc-submit">${edit?'保存':'创建'}</button>`);
  const form=$('#sc-create'),name=$('#sc-title'),select=$('#sc-lane'),hours=$('#sc-hours'),dirInput=$('#sc-dir'),nextInput=$('#sc-next'),repeatSel=$('#sc-repeat'),presetSel=$('#sc-preset');
  const keep=$('#sc-keep'),keepBox=$('#sc-keep-box'),keepName=$('#sc-keep-name');
  dirInput.value=edit?(edit.path||''):dir;
  /* 产出只来自两处：用户这次手填、或她主动套用的模板。分组不再往新任务里塞任何东西。 */
  const outsOf=pid=>{
    const p=presetOf(pid);
    if(!p||!p.outputs)return [];
    return p.outputs.map(o=>({key:o.key,name:o.name,per:o.per==='hours'?'hours':1,
      source:o.source==='online'?'online':'file',detect:detectOf(o)}));
  };
  const blankRow=(src)=>({key:'n'+Date.now().toString(36)+Math.random().toString(36).slice(2,7),name:'',per:1,source:src||'file',detect:''});
  /* 编辑态的清单来自这一单自己已录入的产出，不回落分组或模板 */
  const outsOfEdit=()=>(edit.outputs||[]).map(o=>({key:o.key,name:o.name,
    per:o.per==='hours'?'hours':1,source:o.source==='online'?'online':'file',detect:detectOf(o)}));
  const resetOuts=pid=>{orows=edit?outsOfEdit():outsOf(pid);if(!orows.length)orows=[blankRow()];};
  const redraw=()=>{drawOuts();syncKeep();};
  if(!edit&&recentPreset&&presets.some(p=>p.id===recentPreset)){const p=presetOf(recentPreset);if(p){select.value=presets.some(x=>x.lane===p.lane)?p.lane:select.value;hours.value=p.hours||1;nextInput.value=p.next||'';if(p.repeat)repeatSel.value=p.repeat;}}
  resetOuts(presetSel.value);
  drawOuts();
  /* 开关打开时，模板名跟着任务名走；用户改过就不再覆盖 */
  const suggestKeep=()=>name.value.trim()||'新任务模板';
  const syncKeep=()=>{if(!keepTouched)keepName.value=suggestKeep();};
  keep.onchange=()=>{keepBox.hidden=!keep.checked;if(keep.checked){syncKeep();keepName.focus();keepName.select();}};
  keepName.oninput=()=>{keepTouched=true;};
  name.oninput=syncKeep;
  presetSel.onchange=()=>{const p=presetOf(presetSel.value);if(p){if(works.some(l=>l.id===p.lane))select.value=p.lane;hours.value=p.hours||1;nextInput.value=p.next||'';if(p.repeat)repeatSel.value=p.repeat;}resetOuts(presetSel.value);redraw();};
  /* 换分组不改产出 */
  select.onchange=()=>{redraw();};
  hours.oninput=()=>{drawOuts();syncKeep();};
  const addRow=src=>{orows.push(blankRow(src));drawOuts();const box=$('#lOuts');const last=box&&box.querySelector('.orow:last-child input[data-f="name"]');if(last)last.focus();};
  $('#sc-out-add').onclick=()=>addRow('file');
  $('#sc-out-online').onclick=()=>addRow('online');
  $('#sc-dir-pick').onclick=async()=>{try{await openPicker(dir,p=>{if(!form.isConnected)return;dir=p;dirInput.value=p;});}catch(e){$('#sc-create-error').textContent=e.message;}};
  $('#sc-preset-new').onclick=()=>openPresetForm(null,p=>scCreateTask(select.value,p.id));
  $('#sc-cancel').onclick=closeModal;
  if(edit)$('#sc-task-del').onclick=()=>{closeModal();scRemove('task',edit.id);};
  if(!edit)$('#sc-from-folder').onclick=async()=>{const b=$('#sc-from-folder');b.disabled=true;try{await openPicker(dir,p=>{if(!form.isConnected)return;dir=p;dirInput.value=p;if(!name.value.trim())name.value=p.split('/').filter(Boolean).pop();name.focus();syncKeep();});}catch(e){$('#sc-create-error').textContent=e.message;}finally{b.disabled=false;}};
  /* 把这次的分组/课时/下一步/产出存成模板；文件夹归每一单自己选，模板不记；同名同分组则更新 */
  const cleanOuts=()=>orows.filter(o=>(o.name||'').trim()).map(o=>({
    key:o.key,name:o.name.trim(),per:o.per==='hours'?'hours':1,
    source:o.source==='online'?'online':'file',detect:o.detect||''}));
  const saveAsPreset=async()=>{
    const eff=cleanOuts();
    const body={name:(keepName.value.trim()||suggestKeep()).slice(0,24),lane:select.value,
      hours:Number(hours.value)||1,next:nextInput.value.trim(),repeat:repeatSel.value};
    /* 模板自带清单，套用时不再回落到分组 */
    if(eff.length)body.outputs=eff;
    const exist=(S.presets||[]).find(x=>x.name===body.name&&x.lane===body.lane);
    if(exist){const r=await api('/api/preset/item',Object.assign({id:exist.id},body));Object.assign(exist,r.preset);return {preset:r.preset,updated:true};}
    const r=await api('/api/preset/add',body);S.presets=S.presets||[];S.presets.push(r.preset);return {preset:r.preset,updated:false};
  };
  const submit=async e=>{e?.preventDefault();if(form.dataset.busy)return;
    const title=name.value.trim();
    if(!title){$('#sc-create-error').textContent='请填写任务名称';name.focus();return;}
    const outs=cleanOuts();
    /* 产出可以一项都不填：先建任务，回头在编辑里补 */
    const base={lane:select.value,hours:Number(hours.value)||1,next:nextInput.value.trim(),repeat:repeatSel.value,path:dirInput.value.trim()};
    form.dataset.busy='1';$('#sc-submit').disabled=true;
    try{
      if(edit){
        const r=await api('/api/task',Object.assign({taskId:edit.id,title,outputDefs:outs},base));
        Object.assign(edit,r.task);
        closeModal();render();toast('已保存，已打过的状态与份数保持不变');return;
      }
      const p=presetOf(presetSel.value);
      let msg=outs.length?'已创建，可继续添加任务':'已创建，暂未设置产出，可稍后在任务中补充';
      const r=await api('/api/task/add',Object.assign({title,presetId:p?p.id:'',outputs:outs},base));
      S.tasks.unshift(r.task);
      if(typeof SC!=='undefined'&&SC.order)SC.order.unshift(r.task.id);
      if(keep.checked){
        try{const k=await saveAsPreset();if(k){try{localStorage.setItem('wb_recent_preset',k.preset.id);}catch(e){}msg+=`，已${k.updated?'更新':'存为'}模板「${k.preset.name}」`;}}
        catch(err){msg+='，但模板保存未成功：'+(err.message||'请稍后于模板中新建');}
      }
      try{localStorage.setItem('wb_recent_lane',select.value);if(dir)localStorage.setItem('wb_recent_dir',dir);
        if(!keep.checked&&p)localStorage.setItem('wb_recent_preset',p.id);}catch(e){}
      WB.search='';WB.status='';WB.lane=select.value;WB.sections.set('work','active');WB.pages.set('work:'+wbSection('work'),0);S.route={view:'overview',id:null};closeModal();render();toast(msg);
    }catch(e){form.dataset.busy='';$('#sc-submit').disabled=false;$('#sc-create-error').textContent=e.message||'保存未成功，已保留填写内容';}};
  form.onsubmit=submit;$('#sc-submit').onclick=submit;
  if(edit){name.focus();name.select();}else name.focus();
}

async function scFolder(id,replace=false){const t=S.tasks.find(t=>t.id===id);if(!t)return;
  if(t.path&&!replace){try{await api('/api/open',{path:t.path});return;}catch(e){toast('目录已移动，请重新选择');}}
  try{await openPicker(t.path,p=>{SC.queue=SC.queue.then(async()=>{await scTaskPatch(id,{path:p});render();toast('文件夹已关联');}).catch(()=>toast('关联未成功，请重试'));});}catch(e){toast(e.message);}
}
async function scRemove(kind,id,taskId){
  try{const r=await api('/api/record/remove',{kind,id,taskId});if(kind==='task')S.tasks=S.tasks.filter(t=>t.id!==id);else if(kind==='life')S.life=S.life.filter(x=>x.id!==id);else S.tasks.find(t=>t.id===taskId).outputs=S.tasks.find(t=>t.id===taskId).outputs.filter(o=>o.key!==id);render();
    toast('已移除，磁盘文件不受影响',{label:'撤销',run:async()=>{try{await api('/api/record/restore',{kind,trashId:r.trashId,taskId});await load();toast('已恢复');}catch(e){toast('恢复未成功，请重试');}}});}
  catch(e){toast(e.message);}
}
async function scPin(id){try{const t=S.tasks.find(t=>t.id===id);await scTaskPatch(id,{today:!t.today});render();}catch(e){toast('保存未成功，请重试');}}
function scLifeEdit(id,field,el){const it=S.life.find(i=>i.id===id);scEdit(el,'life',id,field,it[field],{label:'修改'+({title:'名称',amount:'金额',dueDay:'每月到期日',note:'备注'}[field]||field),type:['amount','dueDay'].includes(field)?'number':undefined});}
function scNewLife(lid){const l=laneOf(lid),bill=l.model==='bill';openModal('新建'+(bill?'账单':l.model==='habit'?'习惯':'愿望'),`<form id="sc-life-form"><div class="sc-field"><label for="sc-life-title">名称</label><input class="inp" id="sc-life-title" required placeholder="${l.model==='habit'?'例：23:30 前停止使用手机':bill?'例：房租':'例：完成一本书的阅读'}"></div>${bill?'<div class="sc-pair"><div class="sc-field"><label for="sc-life-amount">金额</label><input class="inp" id="sc-life-amount" type="number" min="0" step="0.01" value="0"></div><div class="sc-field"><label for="sc-life-day">每月到期日</label><input class="inp" id="sc-life-day" type="number" min="1" max="31" value="1"></div></div>':''}<p id="sc-life-error" class="sc-error" role="alert"></p><button hidden type="submit">创建</button></form>`,`<span class="sp"></span><button class="btn primary" id="sc-life-save">创建</button>`);const f=$('#sc-life-form');$('#sc-life-title').focus();const save=async e=>{e?.preventDefault();if(!f.reportValidity()||f.dataset.busy)return;f.dataset.busy='1';try{const r=await api('/api/life/add',{lane:lid,kind:l.model,title:$('#sc-life-title').value.trim(),amount:bill?Number($('#sc-life-amount').value):0,dueDay:bill?Number($('#sc-life-day').value):1});S.life.push(r.item);closeModal();render();toast('已创建');}catch(e){f.dataset.busy='';$('#sc-life-error').textContent='保存未成功，内容已保留';}};f.onsubmit=save;$('#sc-life-save').onclick=save;}
const scTimers=new Map();
async function scSaveDraft(input){const id=input.dataset.scDraft,field=input.dataset.scField,key=input.dataset.scKey||'',token=id+':'+key+':'+field,value=input.value;
  clearTimeout(scTimers.get(token));SC.drafts.set(token,value);
  SC.queue=SC.queue.catch(()=>{}).then(async()=>{try{if(field==='next')await scTaskPatch(id,{next:value});else {const r=await api('/api/output',{taskId:id,key,note:value});Object.assign(S.tasks.find(t=>t.id===id).outputs.find(o=>o.key===key),r.output);}if(SC.drafts.get(token)===value)SC.drafts.delete(token);const s=$('#sc-save-status');if(s)s.textContent='已保存';}catch(e){const s=$('#sc-save-status');if(s)s.textContent='保存未成功，草稿已保留；离开输入框可重试';toast('保存未成功，草稿已保留');}});return SC.queue;
}
const scOriginalQuick=wbRefreshQuick;
wbRefreshQuick=function(){const box=$('#wb-quick-progress'),active=document.activeElement;const token=active?.dataset?.scDraft?[active.dataset.scDraft,active.dataset.scField,active.dataset.scKey||'']:null;const range=token?[active.selectionStart,active.selectionEnd]:null;const scroll=box?.querySelector('.sc-quick-body')?.scrollTop||0;const notes=box?[...box.querySelectorAll('.sc-output details')].map(d=>d.open):[];scOriginalQuick();const now=$('#wb-quick-progress');if(!now)return;const body=now.querySelector('.sc-quick-body');if(body)body.scrollTop=scroll;now.querySelectorAll('.sc-output details').forEach((d,i)=>d.open=notes[i]||false);if(token){const next=[...now.querySelectorAll('[data-sc-draft]')].find(el=>el.dataset.scDraft===token[0]&&el.dataset.scField===token[1]&&(el.dataset.scKey||'')===token[2]);if(next){next.focus({preventScroll:true});try{next.setSelectionRange(...range);}catch(e){}}}};
document.addEventListener('input',e=>{const el=e.target;if(!el.matches('[data-sc-draft]'))return;const token=el.dataset.scDraft+':'+(el.dataset.scKey||'')+':'+el.dataset.scField;SC.drafts.set(token,el.value);clearTimeout(scTimers.get(token));scTimers.set(token,setTimeout(()=>scSaveDraft(el),650));});
document.addEventListener('focusout',e=>{if(e.target.matches('[data-sc-draft]'))scSaveDraft(e.target);});
document.addEventListener('submit',async e=>{if(e.target.id!=='sc-add-output')return;e.preventDefault();e.stopImmediatePropagation();const f=e.target;if(f.dataset.busy)return;const name=f.elements.name.value.trim();if(!name)return;f.dataset.busy='1';try{const r=await api('/api/output/add',{taskId:WB.quickId,name});Object.assign(S.tasks.find(t=>t.id===WB.quickId),r.task);render();$('#sc-add-output input')?.focus();}catch(err){f.dataset.busy='';scError(f.elements.name,'保存未成功，按 Enter 重试');}},true);
document.addEventListener('change',async e=>{const el=e.target;
  if(el.matches('[data-sc-lane]')){try{await scTaskPatch(el.dataset.scLane,{lane:el.value});render();}catch(err){toast('归类未成功');}}
  if(el.matches('[data-sc-hours]')){const v=Number(el.value);if(!Number.isInteger(v)||v<1||v>12){scError(el,'课时需为 1–12 的整数');return;}try{await scTaskPatch(el.dataset.scHours,{hours:v});render();}catch(err){scError(el,'保存未成功，请重试');}}
});
document.addEventListener('click',async e=>{
  if(e.target.closest('input,select,textarea'))return;
  const b=e.target.closest('[data-sc-edit],[data-sc-status],[data-sc-folder],[data-sc-pin],[data-sc-pay],[data-sc-day],[data-sc-life-remove],[data-sc-remove-output]');if(!b)return;e.preventDefault();e.stopImmediatePropagation();
  if(b.dataset.scEdit){const {scope,field}=b.dataset,id=b.dataset.scEdit;if(scope==='life')return scLifeEdit(id,field,b);const task=S.tasks.find(t=>t.id===id),obj=scope==='output'?task.outputs.find(o=>o.key===b.dataset.key):task;return scEdit(scope==='task'&&field==='title'?(b.closest('.sc-name-line')||b):b,scope,id,field,obj[field],{key:b.dataset.key,type:field==='need'?'number':undefined,label:'修改'+field});}
  if(b.hasAttribute('data-sc-status'))return wbSaveQuick(b.dataset.output,b.dataset.scStatus);
  if(b.dataset.scFolder)return scFolder(b.dataset.scFolder,b.dataset.replace==='true');
  if(b.dataset.scPin)return scPin(b.dataset.scPin);
  if(b.dataset.scLifeRemove)return scRemove('life',b.dataset.scLifeRemove);
  if(b.dataset.scRemoveOutput)return scRemove('output',b.dataset.scRemoveOutput,b.dataset.parent);
  if(b.dataset.scPay){const it=S.life.find(i=>i.id===b.dataset.scPay),previous=it.paidMonth;const d=new Date(),month=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');try{const r=await api('/api/life/item',{id:it.id,paidMonth:isPaid(it)?'':month});Object.assign(it,r.item);render();toast(it.paidMonth?'已标记付清':'已恢复待付');}catch(err){it.paidMonth=previous;toast('保存未成功');}return;}
  if(b.dataset.scDay){const it=S.life.find(i=>i.id===b.dataset.lifeId);try{const r=await api('/api/life/check',{id:it.id,day:b.dataset.scDay});Object.assign(it,r.item);render();}catch(err){toast('补记未成功');}}
},true);
document.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('[data-sc-edit]')){e.preventDefault();e.target.click();}});
