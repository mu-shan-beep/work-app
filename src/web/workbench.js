/* 工作台第一版：通栏导航、进度卡片、生活分类。数据仍由现有本地服务管理。 */
const WB = {lane:'', status:'', search:'', lifeSearch:'', lifeStatus:'', detailId:null, detailFocus:null, bodyOverflow:'', pages:new Map(), pageModel:null, pageObserver:null, quickId:null, quickFocus:null, quickAnchor:null, quickBusy:false};
function wi(name) { return `<svg viewBox="0 0 24 24" aria-hidden="true" class="wi" data-icon="${name}">${WB_LUCIDE_ICONS[name] || WB_LUCIDE_ICONS.layers}</svg>`; }
/* 色板只存槽位引用，色值统一由 tokens.css 的 --ds-* 提供。
   主题切换、分组色调整都不需要改 JS，也不会再出现四套互不知晓的配色。 */
const WB_LANE_SLOTS = Array.from({length:8}, (_,i) => `var(--ds-lane-${i+1})`);
const WB_RING_SLOTS = Array.from({length:8}, (_,i) => `var(--ds-ring-${i+1})`);
const WB_MORANDI = WB_LANE_SLOTS;       // 兼容旧引用名
const WB_RING_COLORS = WB_RING_SLOTS;   // 进度环：更鲜明的独立色槽
WB.sections=new Map();
function wbSection(key){return WB.sections.get(key)||'active';}
function wbSectionTasks(tasks,key){return tasks.filter(t=>(taskStat(t)==='done')===(wbSection(key)==='done'));}
function wbSections(tasks,key){
  const done=tasks.filter(t=>taskStat(t)==='done').length;
  return `<div class="wb-task-sections" role="group" aria-label="任务分区">${[['active','未完成',tasks.length-done],['done','已完成',done]].map(([section,label,count])=>`<button data-wb-section="${section}" data-section-key="${esc(key)}" aria-pressed="${wbSection(key)===section}">${label}<span>${count}</span></button>`).join('')}</div>`;
}
function wbSemanticIcon(text,fallback='layers') {
  const options=[[/牛|鹅|鸟/,'bird'],[/虎|猫/,'cat'],[/王戎|果|李/,'cherry'],[/长城|兵马|建筑/,'landmark'],[/园|树|植物/,'tree'],[/山|岳/,'mountain'],[/基因|遗传|孟德尔/,'dna'],[/函数|数学|方程/,'function'],[/运动的描述|自由落体|物理/,'physics'],[/音乐|音频/,'music'],[/代码|编程|Python/,'code'],[/读书|读完|课文/,'book'],[/漫画|分镜/,'comic'],[/故事|人物/,'person'],[/喝水/,'water'],[/运动|活动|动一动|走|散步/,'walk'],[/作息|手机|睡/,'moon'],[/眼|抬头|远处/,'eyes'],[/拍|照片/,'camera'],[/电话|联系/,'phone'],[/吃|饭/,'meal'],[/信用卡/,'credit'],[/存一笔/,'piggy'],[/账|房租/,'wallet'],[/课件|ppt/i,'presentation'],[/教案|教学设计/,'graduate']];
  return options.find(([r])=>r.test(text))?.[1]||fallback;
}
function wbTab() {
  if (S.route.view === 'today') return 'today';
  if (S.route.view === 'life' || (S.route.view==='lane' && laneOf(S.route.id).kind==='life')) return 'life';
  if (S.route.view === 'settings') return 'settings';
  return 'overview';
}
function workbenchHeader() {
  const active = wbTab();
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const config = active === 'settings';
  /* 侧栏分组快捷入口：只做导航，不改写数据；分组仍在「工作台配置」里管理 */
  const laneBtn = l => {
    const count = l.kind === 'life' ? S.life.filter(i => i.lane === l.id).length : tasksIn(l.id).length;
    return `<button class="at-lane" data-go="lane" data-id="${esc(l.id)}" style="--lane-dot:${wbLaneTheme(l).color}"><i></i>${esc(l.name)}<span>${count}</span></button>`;
  };
  const workLanes = S.lanes.filter(l => l.kind === 'work');
  const lifeLanes = S.lanes.filter(l => l.kind === 'life');
  const laneNav = `<nav class="at-lanes" aria-label="分组快捷入口">${workLanes.length ? `<span class="at-lanes-label">工作分组</span>${workLanes.map(laneBtn).join('')}` : ''}${lifeLanes.length ? `<span class="at-lanes-label">生活分组</span>${lifeLanes.map(laneBtn).join('')}` : ''}</nav>`;
  return `<header class="wb-hero"><div class="wb-hero-inner"><div class="wb-brandrow"><h1>个人工作台</h1><div class="wb-headright"><div class="wb-headtools"><button type="button" class="wb-iconbtn" data-head-sync title="按文件重新核对" aria-label="按文件重新核对">${wi('sync')}</button><button type="button" class="wb-iconbtn ${config?'is-active':''}" data-head-settings title="工作台配置" aria-label="工作台配置" aria-pressed="${config}">${wi('settings')}</button><button type="button" class="wb-iconbtn" data-head-theme title="${dark?'切换为浅色主题':'切换为深色主题'}" aria-label="${dark?'切换为浅色主题':'切换为深色主题'}">${wi(dark?'sun':'moon')}</button></div><span class="wb-date">${todayStr()}</span></div></div><p>有序推进事务，持续沉淀成果。</p><nav class="wb-tabs" aria-label="主导航">${[
    ['today','today','今日任务'],['overview','chart','全部任务'],['life','heart','生活清单']
  ].map(([v,i,n])=>`<button class="wb-tab ${active===v?'selected':''}" data-go="${v}" data-id="main" ${active===v?'aria-current="page"':''}>${wi(i)}${n}</button>`).join('')}</nav>${laneNav}</div></header>`;
}
/* 全站唯一的统计口径：任务按「件」、产出按「项」，完成度按已完成的产出项数计算。
   人工状态与文件份数互不覆盖；「文件待补」仅作提示，不改变百分比与状态。 */
function wbSummary() {
  const tasks=S.tasks||[], outs=tasks.flatMap(t=>t.outputs||[]);
  return {
    tasks: tasks.length,
    completed: tasks.filter(t=>taskStat(t)==='done').length,
    pending: outs.filter(o=>o.status!=='done').length,
    filesMissing: outs.filter(o=>o.status==='done'&&o.source!=='online'&&(o.got||0)<(o.need||1)).length
  };
}
function wbStats() {
  const m=wbSummary();
  return `<section class="wb-stats" aria-label="工作统计" title="完成度按已完成的产出项数计算；文件份数单独核对，不改变人工状态">${[
    [m.tasks,'任务总数','件','check','purple'],[m.completed,'产出齐备','件','flag','green'],
    [m.pending,'待完成产出','项','layers','blue'],[m.filesMissing,'文件待补','项','file','amber']
  ].map(([v,n,u,i,c])=>`<div class="wb-stat ${c}"><span class="wb-stat-icon ${c}">${wi(i)}</span><div><b class="num">${v}</b><span>${n}<em>${u}</em></span></div></div>`).join('')}</section>`;
}
function wbEmpty(title, text, action='') { return `<div class="wb-empty"><span>${wi('folder')}</span><h2>${title}</h2><p>${text}</p>${action}</div>`; }
function wbLaneTheme(lane) {
  const index=Math.max(0,S.lanes.findIndex(l=>l.id===lane.id));
  let color=lane.accent||WB_LANE_SLOTS[index%8];
  /* 三条生活分组曾共用同一个 accent；重复时按槽位拆开，圆环与分类图标才可区分。
     只改渲染取值，不改写用户录入的数据。 */
  if(lane.accent && S.lanes.filter(l=>l.accent===lane.accent).length>1){
    color=WB_LANE_SLOTS[index%8];
  }
  return {color,index,icon:wbSemanticIcon(lane.name,lane.kind==='life'?'heart':'folder')};
}
function wbRingSegments(t) {
  const outputs=t.outputs||[],n=outputs.length;
  if(!n)return '';
  const slot=100/n, gap=Math.min(1.8,slot*.12),len=slot-gap;
  /* 段色由 design-system.css 按四档状态给定，不再按产出序号取分组色。 */
  return outputs.map((o,i)=>{
    let dash=`${len} ${100-len}`;
    // 尚未完成的彩色段用断线，不能看起来像已经完成的实线段。
    if(o.status==='doing'||o.status==='confirm'){
      const parts=[];let remaining=len;
      while(remaining>0){const line=Math.min(o.status==='doing'?2.1:4.2,remaining);parts.push(line);remaining-=line;const space=Math.min(1.5,remaining);remaining-=space;parts.push(space+(remaining<=0?100-len:0));}
      dash=parts.join(' ');
    }
    return `<circle class="wb-icon-value wb-output-arc arc-${o.status||'todo'}" cx="60" cy="60" r="51" pathLength="100" stroke-dasharray="${dash}" stroke-dashoffset="${-i*slot-gap/2}" data-output-state="${esc(o.status||'todo')}" data-output-key="${esc(o.key||'')}"/>`;
  }).join('');
}
function renderProjectCard(t) {
  const lane=laneOf(t.lane), st=taskStat(t), p=pct(t), outputs=t.outputs||[], theme=wbLaneTheme(lane);
  const pending=outputs.filter(o=>o.status!=='done');
  const current=pending.find(o=>o.status==='confirm')||pending.find(o=>o.status==='doing')||pending[0];
  const stage=current?(current.status==='confirm'?'待确认':current.status==='doing'?'进行中':'待完成')+' · '+current.name:outputs.length?'产出已齐备':'暂未设置产出';
  const fileGap=outputs.filter(o=>o.status==='done'&&o.source!=='online'&&(o.got||0)<(o.need||1)).length;
  const gapTag=fileGap?`<i class="wb-file-gap" title="已标记完成，但关联目录中仍有 ${fileGap} 项文件未齐">文件待补 ${fileGap}</i>`:'';
  return `<article class="wb-desktop-item tcard" data-task="${esc(t.id)}" draggable="true" aria-haspopup="dialog" aria-label="${esc(t.title)}，完成 ${p}%，${esc(stage)}，点击查看详情" title="${esc(t.title)} · ${esc(lane.name)} · ${esc(stage)}" style="--project-color:${theme.color}">
    <button type="button" class="wb-progress-icon wb-progress-trigger" data-quick-progress="${esc(t.id)}" aria-label="修改${esc(t.title)}的进度" aria-haspopup="dialog"><svg class="wb-icon-ring" viewBox="0 0 120 120" aria-hidden="true" data-percent="${p}"><circle class="wb-icon-track" cx="60" cy="60" r="51"/>${wbRingSegments(t)}</svg><span class="wb-progress-center"><strong class="num">${p}<small>%</small></strong><span>${doneN(t)} / ${outputs.length} 项</span></span><span class="wb-ring-category">${wi(wbSemanticIcon(t.title,theme.icon))}</span>${t.today?'<span class="wb-icon-pin">今天</span>':''}</button>
    <div class="sc-name-line"><button class="wb-desktop-name" data-task-detail="${esc(t.id)}">${esc(t.title)}</button>${isRecurring(t)?`<span class="wb-repeat-tag" title="重复／长期任务，常驻今日">${REPEAT_LABEL[t.repeat]||'长期'}</span>`:''}<span class="at-row-meta">${esc(lane.name)}<i>·</i>${doneN(t)}/${outputs.length} 项</span><span class="sc-edit-wrap"><button class="sc-mini" data-sc-edit="${esc(t.id)}" data-scope="task" data-field="title" aria-label="修改${esc(t.title)}名称">${wi('edit')}</button></span></div><button class="sc-today-pin ${t.today?'on':''}" data-sc-pin="${esc(t.id)}" aria-label="${t.today?'移出今日':'纳入今日'}" aria-pressed="${!!t.today}">${wi('today')}</button>
    <span data-quick-progress="${esc(t.id)}" data-task-status="${st}" class="wb-desktop-stage ${st==='done'?'complete':''}">${wi(st==='done'?'check':st==='confirm'?'flag':'clock')}${esc(t.next||stage)}${gapTag}</span>
    <div class="wb-task-tools"><button data-task-detail="${esc(t.id)}" aria-label="查看${esc(t.title)}详情">${wi('file')}详情</button><button data-sc-folder="${esc(t.id)}" aria-label="打开${esc(t.title)}文件夹">${wi('folder')}</button><button data-more="${esc(t.id)}" aria-label="${esc(t.title)}的更多操作">${wi('more')}</button></div>
  </article>`;
}

// 任务的完整操作收进详情弹窗，桌面只保留图标和名称。
function wbOpenTask(id) {
  if (!S.tasks.some(t=>t.id===id)) return;
  wbCloseQuick(false);
  closeCtx();
  let overlay=document.getElementById('wb-task-overlay');
  if (!overlay) {
    overlay=document.createElement('div');
    overlay.id='wb-task-overlay';
    overlay.className='wb-task-overlay';
    overlay.innerHTML=`<section class="wb-task-window" role="dialog" aria-modal="true" aria-labelledby="wb-detail-title"><header class="wb-task-windowbar"><span id="wb-detail-title">任务详情</span><button type="button" data-close-task aria-label="关闭任务详情">✕</button></header><div id="wb-task-content"></div></section>`;
    overlay.addEventListener('click',e=>{if(e.target===overlay)wbCloseTask();});
    document.body.appendChild(overlay);
  }
  WB.detailFocus=document.activeElement;
  WB.bodyOverflow=document.body.style.overflow;
  WB.detailId=id;
  /* 记住从哪一页打开的，关闭后原路返回，背景也保持原页 */
  if(S.route.view!=='task')WB.detailBack={view:S.route.view,id:S.route.id};
  /* 详情只有一个容器：遮罩弹窗。写 hash 仅为刷新后能回到同一任务，不再渲染整页详情 */
  if(S.route.view!=='task'||S.route.id!==id){
    S.route={view:'task',id};
    try{history.replaceState(null,'',`#/task/${encodeURIComponent(id)}`);}catch(e){}
  }
  overlay.hidden=false;
  document.getElementById('app').inert=true;
  document.body.style.overflow='hidden';
  wbRefreshTask();
  overlay.querySelector('[data-close-task]').focus();
}
function wbRefreshTask() {
  if(!WB.detailId)return;
  const task=S.tasks.find(t=>t.id===WB.detailId);
  if(!task)return wbCloseTask();
  const content=document.getElementById('wb-task-content');
  const scroll=content.scrollTop;
  const focus=document.activeElement;
  const key=focus?.dataset?.key;
  const cycle=focus?.hasAttribute('data-cyc');
  document.getElementById('wb-detail-title').textContent=laneOf(task.lane).name+' / 任务详情';
  renderTask(task.id,content);
  content.scrollTop=scroll;
  if(cycle&&key) [...content.querySelectorAll('[data-cyc]')].find(b=>b.dataset.key===key)?.focus({preventScroll:true});
}
function wbCloseTask() {
  if(!WB.detailId)return;
  const id=WB.detailId;
  // 先触发下一步输入框失焦，沿用已有自动保存行为。
  if(document.activeElement?.closest('#wb-task-content'))document.activeElement.blur();
  WB.detailId=null;
  /* 关闭后退回打开前的页面，避免下一次渲染又把详情弹回来 */
  if(S.route.view==='task'){
    S.route=WB.detailBack||{view:'overview',id:null};
    syncHash();
  }
  document.getElementById('wb-task-overlay').hidden=true;
  document.getElementById('app').inert=false;
  document.body.style.overflow=WB.bodyOverflow;
  document.getElementById('wb-task-content').innerHTML='';
  const target=WB.detailFocus?.isConnected?WB.detailFocus:[...document.querySelectorAll('[data-task-detail]')].find(el=>el.dataset.taskDetail===id);
  target?.focus({preventScroll:true});
  $('#pop').classList.remove('on');
  closeCtx();
}
// 图标单击、Enter、空格都打开详情；右键继续使用原任务菜单。
document.addEventListener('click',e=>{
  const close=e.target.closest('[data-close-task]');
  const icon=e.target.closest('[data-task-detail]');
  if(!close&&!icon)return;
  e.preventDefault();e.stopImmediatePropagation();
  if(close)wbCloseTask();else wbOpenTask(icon.dataset.taskDetail);
});
document.addEventListener('keydown',e=>{
  if(!WB.detailId||$('#modal').classList.contains('on')||$('#pop').classList.contains('on'))return;
  if(e.key==='Escape'){e.preventDefault();wbCloseTask();return;}
  if(e.key!=='Tab')return;
  const nodes=[...document.querySelectorAll('#wb-task-overlay button:not(:disabled),#wb-task-overlay select,#wb-task-overlay textarea')].filter(el=>el.getClientRects().length);
  const first=nodes[0],last=nodes[nodes.length-1];
  if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
});

function wbFilters() {
  return `<div class="wb-toolbar"><div><h2>${wi('clipboard')}全部任务</h2><span class="wb-toolbar-sub">点击进度环即可调整产出状态。</span></div><div class="wb-tools"><label class="wb-search">${wi('search')}<input id="wb-search" aria-label="搜索在办任务" placeholder="检索任务…" value="${esc(WB.search)}"></label><select id="wb-lane" aria-label="按工作分组筛选"><option value="">全部分组</option>${S.lanes.filter(l=>l.kind==='work').map(l=>`<option value="${esc(l.id)}" ${WB.lane===l.id?'selected':''}>${esc(l.name)}</option>`).join('')}</select><select id="wb-status" aria-label="按任务状态筛选"><option value="">全部状态</option>${Object.entries(ST).filter(([k])=>k!=='done').map(([k,v])=>`<option value="${k}" ${WB.status===k?'selected':''}>${v.t}</option>`).join('')}</select><button class="btn primary" data-newtask="${esc(WB.lane)}">${wi('plus')}新建任务</button></div></div>`;
}
function renderWorkResults() {
  const grid=$('#wb-projects'); if(!grid)return;
  const q=WB.search.trim().toLowerCase();
  const base=S.tasks.filter(t=>(!WB.lane||t.lane===WB.lane)&&(!q||[t.title,t.next,t.meta,laneOf(t.lane).name].join(' ').toLowerCase().includes(q)));
  const completed=wbSection('work')==='done';
  const tasks=wbSectionTasks(base,'work').filter(t=>completed||!WB.status||taskStat(t)===WB.status);
  $('#wb-work-sections').innerHTML=wbSections(base,'work');
  const status=$('#wb-status');status.disabled=completed;status.value=completed?'':WB.status;
  // 分区内保持原有顺序，完成的任务只进入已完成区。
  if(!SC.order.length)SC.order=S.tasks.map(t=>t.id);
  const sorted=tasks.slice().sort((a,b)=>SC.order.indexOf(a.id)-SC.order.indexOf(b.id));
  WB.pageModel={grid,tasks:sorted,key:'work:'+wbSection('work'),sectionKey:'work'};
  wbDrawPage();
  $('#wb-result-count').textContent=`共 ${tasks.length} 件`;
}
function renderWorkPage() {
  if (WB.lane && !S.lanes.some(l=>l.id===WB.lane && l.kind==='work')) WB.lane='';
  $('#main').innerHTML=`<div class="wb-content wb-desktop-page">${wbStats()}${wbFilters()}<div class="wb-result"><div id="wb-work-sections">${wbSections(S.tasks,'work')}</div><span id="wb-result-count" class="wb-section-count" aria-live="polite"></span><button class="wb-text-btn" data-newlane="work">${wi('plus')}新建工作分组</button></div><div class="wb-project-grid" id="wb-projects"></div>${wbPager()}${wbFooter()}</div>`;
  renderWorkResults();
}
function wbFooter() { return `<footer class="wb-footer">${wi('folder')}数据仅存储于本机 <span>·</span><button data-go="settings" data-id="main">工作台配置</button></footer>`; }
function renderTodayPage() {
  const habits=S.life.filter(i=>i.kind==='habit');
  const habitRow=(habits.length?habits.map(x=>`<button data-check="${esc(x.id)}" aria-pressed="${!!x.doneToday}">${wi(x.doneToday?'check':'heart')}${esc(x.title)}</button>`).join(''):'<span class="wb-today-habits-empty">尚未添加习惯打卡</span>')+`<button class="wb-text-btn" data-go="life" data-id="main">生活清单 ${wi('arrow')}</button>`;
  $('#main').innerHTML=`<div class="wb-content wb-desktop-page">${wbStats()}<div class="wb-toolbar"><div><h2>${wi('sun')}今日待办</h2><span class="wb-toolbar-sub">纳入今日的任务与常驻任务集中在此。</span></div><button class="btn primary wb-today-add" data-picktoday>${wi('plus')}安排今日</button></div><section class="wb-project-grid wb-today" id="wb-today-projects" data-drop-today="1"></section>${wbPager()}<section class="wb-today-habits" aria-label="今日习惯"><span>今日打卡</span>${habitRow}</section>${wbFooter()}</div>`;
}

function wbLifeCard(it,index=0) {
  const bill=it.kind==='bill',habit=it.kind==='habit';
  const on=bill?isPaid(it):habit?it.doneToday:!!it.doneAt;
  const status=bill?(on?'本月已结清':'待核对'):habit?(on?'今天已打卡':'今天还未打卡'):(on?'已经完成':'想去做');
  const attr=bill?'data-sc-pay':habit?'data-check':'data-wish';
  let extra=habit?`<div class="wb-habit-history" aria-label="最近七天打卡">${Array.from({length:7},(_,i)=>{const d=new Date();d.setDate(d.getDate()-6+i);return `<button data-sc-day="${iso(d)}" data-life-id="${esc(it.id)}" class="${(it.logs||[]).includes(iso(d))?'on':''}" aria-label="${iso(d)}补记">${WD[d.getDay()].slice(1)}</button>`;}).join('')}</div><span class="wb-life-meta">连续 ${it.streak||0} 天 · 最长 ${it.best||0} 天</span>`:bill?`<span class="wb-bill-amount" data-sc-edit="${esc(it.id)}" data-scope="life" data-field="amount" role="button" tabindex="0">${it.amount?'¥ '+Number(it.amount).toLocaleString():'点击填写金额'}</span><span class="wb-life-meta" data-sc-edit="${esc(it.id)}" data-scope="life" data-field="dueDay" role="button" tabindex="0">每月 ${it.dueDay||1} 日</span>`:`<span class="wb-life-meta">${it.doneAt?esc(it.doneAt):esc(it.note||'想做的时候，就记下来。')}</span>`;
  return `<article class="wb-life-card ${on?'is-done':''}"><div class="wb-life-cardtop"><span class="wb-life-number">${String(index+1).padStart(3,'0')}</span>${wi(wbSemanticIcon(it.title,bill?'wallet':habit?'heart':'book'))}</div><h3><span data-sc-edit="${esc(it.id)}" data-scope="life" data-field="title" role="button" tabindex="0">${esc(it.title)}</span><button class="sc-mini" data-sc-life-remove="${esc(it.id)}" aria-label="移除${esc(it.title)}">${wi('trash')}</button></h3><div class="wb-life-extra">${extra}</div><div class="wb-life-cardfoot"><span class="wb-life-label ${on?'done':''}">${status}</span>${`<button class="wb-life-action ${on?'done':''}" ${attr}="${esc(it.id)}" aria-label="${on?'取消':'记录'}${esc(it.title)}">${wi(on?'check':'plus')}</button>`}</div></article>`;
}
function renderLifePage() {
  const wish=S.life.filter(i=>i.kind==='wish');
  const done=wish.filter(i=>i.doneAt).length;
  let h=`<div class="wb-content"><section class="wb-life-progress"><div><b>${done}</b><span> / ${wish.length} 项愿望已完成</span></div><div class="wb-life-meter"><i style="width:${wish.length?done/wish.length*100:0}%"></i></div><span>生活事项独立记录，不计入工作完成度。</span></section><div class="wb-toolbar"><div><h2>${wi('flower')}生活清单</h2></div><div class="wb-tools"><label class="wb-search">${wi('search')}<input id="wb-life-search" aria-label="搜索生活记录" placeholder="搜索一件小事…" value="${esc(WB.lifeSearch)}"></label><select id="wb-life-status" aria-label="筛选生活记录"><option value="">全部记录</option><option value="pending" ${WB.lifeStatus==='pending'?'selected':''}>尚未完成</option><option value="done" ${WB.lifeStatus==='done'?'selected':''}>已经完成</option></select><button class="btn primary" data-newlane="life">${wi('plus')}新建生活分组</button></div></div><div id="wb-life-results"></div>${wbFooter()}</div>`;
  $('#main').innerHTML=h;renderLifeResults();
}
function renderLifeResults() {
  const q=WB.lifeSearch.trim().toLowerCase();
  const lanes=S.lanes.filter(l=>l.kind==='life');
  if(!lanes.length){
    $('#wb-life-results').innerHTML=wbEmpty('尚未建立生活分组','先建一个分组，再记录习惯、账单或愿望。',`<button class="btn primary" data-newlane="life">${wi('plus')}新建生活分组</button>`);
    return;
  }
  $('#wb-life-results').innerHTML=lanes.map(l=>{
    const all=S.life.filter(i=>i.lane===l.id);const items=all.filter(i=>{const on=i.kind==='habit'?i.doneToday:i.kind==='bill'?isPaid(i):!!i.doneAt;return (!q||[i.title,i.note].join(' ').toLowerCase().includes(q))&&(!WB.lifeStatus||(WB.lifeStatus==='done'?on:!on));});
    const empty=`<div class="wb-life-empty"><span>${all.length?'当前筛选下没有记录，可调整上方条件。':'该分组下暂无记录。'}</span><button class="btn primary sm" data-newlife="${esc(l.id)}">${wi('plus')}新建条目</button></div>`;
    const headAdd=items.length?`<button class="wb-text-btn" data-newlife="${esc(l.id)}">${wi('plus')}新建条目</button>`:'';
    return `<section class="wb-life-section"><div class="wb-sectionhead"><h2>${wi(wbLaneTheme(l).icon)}${esc(l.name)}<span>${all.length}</span></h2><div><button class="wb-text-btn" data-laneset="${esc(l.id)}">${wi('settings')}分组设置</button>${headAdd}</div></div><div class="wb-life-grid">${items.map(wbLifeCard).join('')||empty}</div></section>`;
  }).join('');
}
function renderSettingsPage() {
  const groups=kind=>S.lanes.filter(l=>l.kind===kind).map(l=>`<div><button data-go="lane" data-id="${esc(l.id)}"><span class="wb-group-icon" style="--project-color:${wbLaneTheme(l).color}">${wi(wbLaneTheme(l).icon)}</span><strong>${esc(l.name)}</strong><span>${kind==='work'?`${tasksIn(l.id).length} 件任务`:`${S.life.filter(i=>i.lane===l.id).length} 条记录`}</span></button><button class="btn sm" data-laneset="${esc(l.id)}" aria-label="设置${esc(l.name)}">${wi('settings')}设置</button></div>`).join('');
  const presets=(S.presets||[]).map(p=>{
    const l=laneOf(p.lane),th=l?wbLaneTheme(l):{color:'var(--ds-brand)',icon:'layers'};
    const n=(p.outputs&&p.outputs.length)?p.outputs.length:0;
    return `<div><button data-preset-apply="${esc(p.id)}" title="用这个模板新建任务"><span class="wb-group-icon" style="--project-color:${th.color}">${wi('layers')}</span><strong>${esc(p.name)}</strong><span>${esc(l?l.name:'分组已删')} · ${p.hours>1?p.hours+' 课时':'1 课时'} · ${n} 项产出</span></button><button class="btn sm" data-presetset="${esc(p.id)}" aria-label="设置${esc(p.name)}">${wi('settings')}设置</button></div>`;
  }).join('');
  const blank=(text,action)=>`<div class="wb-settings-empty"><p>${text}</p>${action}</div>`;
  const native=window.webkit?.messageHandlers?.workbench?`<button class="btn sm" data-app-settings>${wi('settings')}应用设置</button>`:'';
  $('#main').innerHTML=`<div class="wb-content wb-settings-page"><div class="wb-toolbar"><div><h2>${wi('settings')}工作台配置</h2><span class="wb-toolbar-sub">分组、模板与界面信息集中在此管理。</span></div><div class="wb-tools">${native}<button class="btn" data-go="today" data-id="main">返回今日</button></div></div><div class="wb-settings-grid">
    <section class="wb-settings-block"><div class="wb-sectionhead"><h2>${wi('graduate')}工作分组</h2><button class="btn sm" data-newlane="work">${wi('plus')}新建分组</button></div><div class="wb-group-list">${groups('work')||blank('创建分组以归类工作事务。',`<button class="btn primary sm" data-newlane="work">${wi('plus')}新建工作分组</button>`)}</div></section>
    <section class="wb-settings-block"><div class="wb-sectionhead"><h2>${wi('layers')}任务模板</h2><button class="btn sm" data-newpreset>${wi('plus')}新建任务模板</button></div><div class="wb-group-list">${presets||blank('将常用任务配置存为模板，新建时自动带入分组、课时与产出清单。',`<button class="btn primary sm" data-newpreset>${wi('plus')}新建任务模板</button>`)}</div><span class="wb-settings-note">模板只在新任务时预填，不改动已有任务。</span></section>
    <section class="wb-settings-block"><div class="wb-sectionhead"><h2>${wi('heart')}生活分组</h2><button class="btn sm" data-newlane="life">${wi('plus')}新建分组</button></div><div class="wb-group-list">${groups('life')||blank('创建分组以记录生活事项。',`<button class="btn primary sm" data-newlane="life">${wi('plus')}新建生活分组</button>`)}</div></section>
    <section class="wb-settings-block wb-backup-block"><div class="wb-sectionhead"><h2>${wi('save')}数据备份</h2><span class="wb-settings-note">文件仅保存在本机</span></div>
      <p class="wb-backup-desc">备份包含全部任务、产出、分组模板、生活记录及回收站中的可恢复记录。导入将以备份内容整体替换当前数据，建议先导出一份留存。</p>
      <div class="wb-backup-actions"><button class="btn primary sm" data-backup-export>${wi('save')}导出备份</button><button class="btn sm" data-backup-import>${wi('folder')}导入备份</button><input type="file" id="wb-backup-file" accept="application/json,.json" style="display:none"></div>
      <span class="wb-settings-note" id="wb-backup-status" aria-live="polite"></span></section>
    <section class="wb-settings-block wb-trash-block"><div class="wb-sectionhead"><h2>${wi('trash')}回收站</h2><span class="wb-settings-note">${(S.trash||[]).length} 条可恢复记录</span></div>
      <div class="wb-trash-list">${(S.trash||[]).length?(S.trash||[]).map(x=>`<div class="wb-trash-row"><span class="wb-trash-kind">${esc(x.scope)}</span><span class="wb-trash-title" title="${esc(x.title)}">${esc(x.title)}</span><time>${esc(x.deletedAt||'')}</time><button class="btn sm" data-trash-restore="${esc(x.id)}" data-kind="${esc(x.kind)}" data-task="${esc(x.taskId||'')}">${wi('sync')}恢复</button></div>`).join(''):blank('尚未移除任何任务、产出或生活记录。','')}</div>
      <span class="wb-settings-note">移除的记录保留在此，可随时恢复；工作台不提供彻底删除。</span></section>
  </div>${wbFooter()}</div>`;
}
function wbPickToday() {
  openModal('安排今日任务',`<p class="subtle">从现有任务中选取并纳入今日安排，亦可移除已排入的事项。</p><div class="wb-pick-list">${S.tasks.map(t=>`<div><span><b>${esc(t.title)}</b><small>${esc(laneOf(t.lane).name)} · ${doneN(t)}/${totalN(t)} 项完成</small></span><button class="btn ${t.today?'':'primary'}" data-picker-pin="${esc(t.id)}">${t.today?'移出今日':'纳入今日'}</button></div>`).join('')}</div>`,'<button class="btn primary" id="wb-pick-close">完成</button>');
  $('#wb-pick-close').onclick=closeModal;
}
// 只处理新界面的交互，复用旧有录入与保存接口。
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-more],[data-picktoday],[data-picker-pin],[data-clearfilters],[data-newpreset],[data-presetset],[data-preset-apply],[data-head-settings],[data-head-sync],[data-head-theme],[data-app-settings],[data-trash-restore],[data-backup-export],[data-backup-import]');if(!b)return;
  e.preventDefault();e.stopImmediatePropagation();
  if(b.hasAttribute('data-head-theme')){
    const root=document.documentElement, dark=root.getAttribute('data-theme')!=='dark';
    root.setAttribute('data-theme',dark?'dark':'light');
    try{localStorage.setItem('wb_theme',dark?'dark':'light');}catch(err){}
    /* 预览用的 ?theme= 参数在手动切换后移除，避免刷新时被它覆盖 */
    try{
      const u=new URL(location.href);
      if(u.searchParams.has('theme')){u.searchParams.delete('theme');history.replaceState(null,'',u.toString());}
    }catch(err){}
    b.innerHTML=wi(dark?'sun':'moon');
    const label=dark?'切换为浅色主题':'切换为深色主题';
    b.title=label;b.setAttribute('aria-label',label);
    toast(dark?'已切换到深色主题':'已切换到浅色主题');
    return;
  }
  if(b.hasAttribute('data-head-settings')){S.route={view:'settings',id:null};render();return;}
  if(b.hasAttribute('data-app-settings')){window.webkit?.messageHandlers?.workbench?.postMessage({action:'settings'});return;}
  if(b.hasAttribute('data-head-sync')){const target=$('#btnSync');if(target)target.click();return;}
  if(b.hasAttribute('data-newpreset'))return openPresetForm(null);
  if(b.hasAttribute('data-presetset'))return openPresetForm(b.dataset.presetset);
  if(b.hasAttribute('data-preset-apply')){const p=(S.presets||[]).find(x=>x.id===b.dataset.presetApply);return scCreateTask(p?p.lane:'',b.dataset.presetApply);}
  if(b.hasAttribute('data-more')){const r=b.getBoundingClientRect();return openCtx({clientX:r.left,clientY:r.bottom+5},b.dataset.more);}
  if(b.hasAttribute('data-picktoday'))return wbPickToday();
  if(b.hasAttribute('data-clearfilters')){WB.lane=WB.status=WB.search='';WB.pages.set('work:'+wbSection('work'),0);return render();}
  if(b.hasAttribute('data-trash-restore')){
    b.disabled=true;
    try{
      await api('/api/record/restore',{kind:b.dataset.kind,trashId:b.dataset.trashRestore,taskId:b.dataset.task||undefined});
      await load();toast('已恢复，可到对应分组查看');
    }catch(err){toast(err.message||'恢复未成功');b.disabled=false;}
    return;
  }
  if(b.hasAttribute('data-backup-export')){
    b.disabled=true;
    try{
      const doc=await api('/api/backup/export');
      const d=new Date(),p=n=>String(n).padStart(2,'0');
      const name=`工作台备份-${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
      const url=URL.createObjectURL(new Blob([JSON.stringify(doc,null,2)],{type:'application/json'}));
      const a=document.createElement('a');a.href=url;a.download=name;
      document.body.appendChild(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1500);
      const st=$('#wb-backup-status');if(st)st.textContent=`最近导出：${name}`;
      toast('备份已导出，请查看浏览器下载目录');
    }catch(err){toast(err.message||'导出未成功');}
    b.disabled=false;return;
  }
  if(b.hasAttribute('data-backup-import')){
    const inp=$('#wb-backup-file');if(!inp)return;
    inp.value='';
    inp.onchange=async()=>{
      const file=inp.files&&inp.files[0];if(!file)return;
      let doc;
      try{doc=JSON.parse(await file.text());}catch(err){toast('所选文件不是有效的 JSON');return;}
      let info;
      try{info=await api('/api/backup/inspect',{doc});}catch(err){toast(err.message||'备份校验未通过');return;}
      const line=o=>`${o.tasks} 件任务 · ${o.outputs} 项产出 · ${o.life} 条生活记录 · ${o.lanes} 个分组 · ${o.trash} 条回收站记录`;
      openModal('确认导入备份',`<p class="subtle">导入会以备份内容整体替换当前数据，工作台内无法撤销。请确认已留存当前数据的备份。</p>
        <div class="wb-backup-compare"><div><b>当前数据</b><span>${line(info.current)}</span></div>
        <div><b>备份内容</b><span>${esc(info.exportedAt||'导出时间未记录')}</span><span>${line(info.incoming)}</span></div></div>`,
        `<button class="btn" id="wb-import-cancel">取消</button><button class="btn danger" id="wb-import-confirm">确认导入</button>`);
      $('#wb-import-cancel').onclick=closeModal;
      $('#wb-import-confirm').onclick=async()=>{
        const ok=$('#wb-import-confirm');ok.disabled=true;
        try{
          const r=await api('/api/backup/import',{doc,confirm:true});
          closeModal();await load();render();
          toast(`已导入 ${r.after.tasks} 件任务、${r.after.life} 条生活记录`);
        }catch(err){ok.disabled=false;toast(err.message||'导入未成功，数据未改变');}
      };
    };
    inp.click();return;
  }
  const t=S.tasks.find(t=>t.id===b.dataset.pickerPin);if(!t)return;
  b.disabled=true;
  try{const today=!t.today;await api('/api/task',{taskId:t.id,today});t.today=today;render();wbPickToday();}catch(err){toast('保存未成功，请重试');b.disabled=false;}
});
document.addEventListener('input',e=>{
  if(e.target.id==='wb-search'){WB.search=e.target.value;WB.pages.set('work:'+wbSection('work'),0);renderWorkResults();}
  if(e.target.id==='wb-life-search'){WB.lifeSearch=e.target.value;renderLifeResults();}
});
document.addEventListener('change',e=>{
  if(e.target.id==='wb-lane'){WB.lane=e.target.value;WB.pages.set('work:'+wbSection('work'),0);renderWorkResults();}
  if(e.target.id==='wb-status'){WB.status=e.target.value;WB.pages.set('work:'+wbSection('work'),0);renderWorkResults();}
  if(e.target.id==='wb-life-status'){WB.lifeStatus=e.target.value;renderLifeResults();}
});

/* 以实际窗口高度分页，任务桌面本身不滚动。 */
function wbPager() {
  return '<nav class="wb-pagination" aria-label="任务分页"><span class="wb-page-caption" aria-live="polite"></span><div class="wb-page-buttons"></div></nav>';
}
function wbSetupPagination() {
  WB.pageObserver?.disconnect();
  let grid=document.getElementById('wb-projects');
  if(!grid) {
    grid=document.getElementById('wb-lane-projects');
    if(grid){const key='lane:'+S.route.id;grid.insertAdjacentHTML('beforebegin',`<div class="wb-result">${wbSections(tasksIn(S.route.id),key)}</div>`);WB.pageModel={grid,tasks:wbSectionTasks(tasksIn(S.route.id),key),key:key+':'+wbSection(key),sectionKey:key};}
  }
  if(!grid) {
    grid=document.getElementById('wb-today-projects');
    if(grid){const tasks=S.tasks.filter(t=>t.today||isRecurring(t));grid.insertAdjacentHTML('beforebegin',`<div class="wb-result">${wbSections(tasks,'today')}</div>`);WB.pageModel={grid,tasks:wbSectionTasks(tasks,'today'),key:'today:'+wbSection('today'),sectionKey:'today'};}
  }
  document.body.classList.toggle('wb-paged',!!grid);
  if(!grid){WB.pageModel=null;return;}
  grid.parentElement.classList.add('wb-desktop-page');
  WB.pageObserver=new ResizeObserver(()=>requestAnimationFrame(()=>wbDrawPage()));
  WB.pageObserver.observe(grid);
  requestAnimationFrame(()=>wbDrawPage());
}
function wbDrawPage() {
  const model=WB.pageModel;
  if(!model||!model.grid.isConnected)return;
  const {grid,tasks,key}=model;
  const style=getComputedStyle(grid);
  const cols=Math.max(1,style.gridTemplateColumns.split(/\s+/).filter(Boolean).length);
  const height=parseFloat(style.getPropertyValue('--wb-icon-height'))||150;
  const gap=parseFloat(style.rowGap)||0;
  const rows=Math.max(1,Math.floor((grid.clientHeight+gap)/(height+gap)));
  const size=cols*rows;
  const pages=Math.max(1,Math.ceil(tasks.length/size));
  const page=Math.max(0,Math.min(WB.pages.get(key)||0,pages-1));
  WB.pages.set(key,page);
  // 不在尺寸未变化时替换 DOM，保留图标焦点与拖动状态。
  const signature=[key,page,size,tasks.map(t=>[t.id,t.title,t.lane,t.today,pct(t),taskStat(t),(t.outputs||[]).map(o=>o.name+':'+o.status).join(',')].join(':')).join('|')].join('/');
  if(grid.dataset.pageSignature!==signature) {
    grid.dataset.pageSignature=signature;
    const completed=wbSection(model.sectionKey)==='done',today=model.sectionKey==='today';
    grid.innerHTML=tasks.length?tasks.slice(page*size,(page+1)*size).map(renderProjectCard).join(''):wbEmpty(completed?'暂无已完成任务':today?'今日暂无未完成任务':'暂无待处理任务',completed?'已完成的任务将自动归入此分区，可随时查看与调整。':'已完成的任务归入「已完成」分区。',completed?'':today?'<button class="btn primary" data-picktoday>挑选今日任务</button>':'<button class="btn" data-clearfilters>清除筛选</button>');
  }
  const pager=grid.parentElement.querySelector('.wb-pagination');
  if(!pager)return;
  pager.querySelector('.wb-page-caption').textContent=tasks.length?`第 ${page+1} / ${pages} 页 · ${page*size+1}–${Math.min((page+1)*size,tasks.length)} / ${tasks.length} 件`:'共 0 件';
  const from=Math.max(0,Math.min(page-2,pages-5)),to=Math.min(pages,from+5);
  pager.querySelector('.wb-page-buttons').innerHTML=`<button data-wb-page="${page-1}" ${page===0?'disabled':''} aria-label="上一页">‹</button>${Array.from({length:to-from},(_,i)=>{const n=from+i;return `<button data-wb-page="${n}" ${n===page?'aria-current="page"':''} aria-label="第 ${n+1} 页">${n+1}</button>`;}).join('')}<button data-wb-page="${page+1}" ${page>=pages-1?'disabled':''} aria-label="下一页">›</button>`;
}
document.addEventListener('click',e=>{
  const section=e.target.closest('[data-wb-section]');
  if(section){e.preventDefault();wbCloseQuick(false);WB.sections.set(section.dataset.sectionKey,section.dataset.wbSection);render();document.querySelector(`[data-section-key="${CSS.escape(section.dataset.sectionKey)}"][aria-pressed="true"]`)?.focus({preventScroll:true});return;}
  const button=e.target.closest('[data-wb-page]');
  if(!button||button.disabled||!WB.pageModel)return;
  e.preventDefault();
  WB.pages.set(WB.pageModel.key,Number(button.dataset.wbPage));
  wbDrawPage();
  // 替换分页按钮后让焦点留在当前页，键盘可继续翻页。
  document.querySelector('.wb-pagination [aria-current="page"]')?.focus({preventScroll:true});
});

/* 圆环上直接改产出，无需进入任务详情。 */
function wbOpenQuick(id,trigger) {
  if(!S.tasks.some(t=>t.id===id))return;
  closeCtx();WB.quickId=id;WB.quickFocus=trigger;WB.quickAnchor=trigger.getBoundingClientRect();
  wbRefreshQuick();document.querySelector('#wb-quick-progress select, #wb-quick-progress button')?.focus({preventScroll:true});
}
function wbCloseQuick(restore=true) {
  const id=WB.quickId;WB.quickId=null;
  document.getElementById('wb-quick-progress')?.remove();
  if(restore){const target=WB.quickFocus?.isConnected?WB.quickFocus:[...document.querySelectorAll('[data-quick-progress]')].find(e=>e.dataset.quickProgress===id);target?.focus({preventScroll:true});}
}
function wbRefreshQuick() {
  if(!WB.quickId)return;
  const task=S.tasks.find(t=>t.id===WB.quickId);if(!task)return wbCloseQuick(false);
  let box=document.getElementById('wb-quick-progress');
  if(!box){box=document.createElement('section');box.id='wb-quick-progress';box.className='wb-quick-progress';box.setAttribute('role','dialog');box.setAttribute('aria-label','直接修改进度');document.body.appendChild(box);}
  const active=document.activeElement?.dataset?.quickOutput;
  box.innerHTML=`<header><div><strong>${esc(task.title)}</strong><span>${doneN(task)} / ${totalN(task)} 项完成 · ${pct(task)}%</span></div><button data-close-quick aria-label="关闭进度面板">${wi('close')}</button></header><div class="sc-quick-body"><div class="sc-task-meta"><label>归类<select data-sc-lane="${esc(task.id)}">${scOptions('work',task.lane)}</select></label><label>课时<input data-sc-hours="${esc(task.id)}" type="number" min="1" max="12" value="${task.hours||1}"></label><label class="sc-meta-dir">文件夹<button class="btn" data-sc-folder="${esc(task.id)}" data-replace="true">${wi('folder')}${task.path?'更换':'选择'}</button></label></div><div class="wb-quick-rows">${(task.outputs||[]).map(o=>`<div class="sc-output"><div class="sc-output-title"><span data-sc-edit="${esc(task.id)}" data-scope="output" data-key="${esc(o.key)}" data-field="name">${esc(o.name)}</span><span data-sc-edit="${esc(task.id)}" data-scope="output" data-key="${esc(o.key)}" data-field="need" class="sc-need">${o.need} 份</span><button class="sc-mini" data-sc-remove-output="${esc(o.key)}" data-parent="${esc(task.id)}" aria-label="移除${esc(o.name)}">${wi('trash')}</button></div><div class="sc-statuses" role="group" aria-label="${esc(o.name)}状态">${Object.entries(ST).map(([k,v])=>`<button data-sc-status="${k}" data-output="${esc(o.key)}" aria-pressed="${o.status===k}" ${WB.quickBusy?'disabled':''}>${v.t}</button>`).join('')}</div><details><summary>${o.note?'查看 / 修改备注':'＋ 备注'}</summary><textarea data-sc-draft="${esc(task.id)}" data-sc-field="note" data-sc-key="${esc(o.key)}" aria-label="${esc(o.name)}备注">${esc(SC.drafts.get(task.id+':'+o.key+':note')??o.note??'')}</textarea></details></div>`).join('')}</div><form id="sc-add-output"><input class="inp" name="name" placeholder="＋输入产出名称，Enter 添加" aria-label="新增产出" required><button class="sc-mini" type="submit" aria-label="添加产出">${wi('plus')}</button></form><label class="sc-next">下一步<textarea data-sc-draft="${esc(task.id)}" data-sc-field="next" aria-label="下一步">${esc(SC.drafts.get(task.id+'::next')??task.next??'')}</textarea></label><span id="sc-save-status" role="status"></span></div><footer><button class="btn primary" data-quick-all="done" ${WB.quickBusy||!totalN(task)?'disabled':''}>${wi('check')}全部完成</button><button class="btn" data-quick-edit="${esc(task.id)}">${wi('edit')}完整编辑</button><span>改完即保存</span></footer><p class="wb-quick-error" role="alert"></p>`;

  const trigger=[...document.querySelectorAll('[data-quick-progress]')].find(e=>e.dataset.quickProgress===task.id);
  const rect=trigger?.getBoundingClientRect()||WB.quickAnchor;
  const w=Math.min(370,innerWidth-24);box.style.width=w+'px';
  box.style.maxHeight=Math.max(180,innerHeight-24)+'px';
  const h=box.getBoundingClientRect().height;
  const left=Math.max(12,Math.min(rect.left,innerWidth-w-12));
  const top=rect.bottom+10+h<=innerHeight-12?rect.bottom+10:Math.max(12,Math.min(rect.top-h-10,innerHeight-h-12));
  box.style.left=left+'px';box.style.top=top+'px';
  if(active)[...box.querySelectorAll('[data-quick-output]')].find(el=>el.dataset.quickOutput===active)?.focus({preventScroll:true});
}
async function wbSaveQuick(key,status) {
  if(WB.quickBusy)return;
  const task=S.tasks.find(t=>t.id===WB.quickId);if(!task)return;
  WB.quickBusy=true;wbRefreshQuick();
  const previous=JSON.parse(JSON.stringify(task.outputs));
  try {
    if(key){const r=await api('/api/output',{taskId:task.id,key,status});const o=task.outputs.find(o=>o.key===key);Object.assign(o,r.output);}
    else{const r=await api('/api/task',{taskId:task.id,allStatus:status});Object.assign(task,r.task);}
    WB.quickBusy=false;render();
    if(!key)toast('已全部完成',{label:'撤销',run:async()=>{try{const r=await api('/api/task',{taskId:task.id,outputs:previous});Object.assign(task,r.task);render();toast('已撤销');}catch(e){toast('撤销未成功，请重试');}}});
    else toast(taskStat(task)==='done'?'已保存，任务已归入「已完成」':previous.every(o=>o.status==='done')?'已保存，任务已移回「未完成」':'已保存');
  } catch(e) {WB.quickBusy=false;wbRefreshQuick();const error=document.querySelector('.wb-quick-error');if(error)error.textContent='保存未成功，请重试。';}
}
document.addEventListener('click',e=>{
  const trigger=e.target.closest('[data-quick-progress]');
  if(trigger){e.preventDefault();e.stopImmediatePropagation();wbOpenQuick(trigger.dataset.quickProgress,trigger);return;}
  const close=e.target.closest('[data-close-quick]'),all=e.target.closest('[data-quick-all]'),edit=e.target.closest('[data-quick-edit]');
  if(close||all||edit){e.preventDefault();e.stopImmediatePropagation();if(close)wbCloseQuick();else if(all)wbSaveQuick(null,all.dataset.quickAll);else {const id=edit.dataset.quickEdit;wbCloseQuick(false);openTaskForm(id);}return;}
  if(WB.quickId&&!e.target.closest('#wb-quick-progress'))wbCloseQuick(false);
},true);
document.addEventListener('change',e=>{if(e.target.matches('[data-quick-output]'))wbSaveQuick(e.target.dataset.quickOutput,e.target.value);});
document.addEventListener('keydown',e=>{if(WB.quickId&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();wbCloseQuick();}},true);
window.addEventListener('resize',()=>{if(WB.quickId)requestAnimationFrame(wbRefreshQuick);});
