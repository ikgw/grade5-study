const byId = id => document.getElementById(id);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const storageKey = 'grade5-practice-v1';
let records = {};
try { records = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch {}
let subject = '语文', mode = '分类练习', category = '全部', selected = null, shown = false;
let sessionIds = [], elapsed = 0, started = null, finished = false;
let reviewIds = [], scored = false;
const modes = ['分类练习','错题重练','顽固错题','收藏','限时练习'];
const labels = {right:'正确', wrong:'答错', partial:'部分正确', blank:'漏答', pending:'待评分'};
const record = id => records[id] || {};
function save(id, update) {
  records[id] = {...record(id), ...update};
  try { localStorage.setItem(storageKey, JSON.stringify(records)); } catch {}
}
const queueKey = storageKey + '-attempts';
let queue = [];
try { queue = JSON.parse(localStorage.getItem(queueKey)) || []; } catch {}
let onlineStats = {}, syncing = false, syncStatus = '正在同步';
function persistQueue() {
  try { localStorage.setItem(queueKey, JSON.stringify(queue)); } catch {}
}
function paintStats() {
  byId('syncStatus').textContent = syncStatus;
  const count = bank.filter(q => q.subject === subject && mistakes(q.id) >= 3).length;
  byId('stubbornCount').textContent = '顽固错题 ' + count + ' 组';
  const detail = byId('attemptCount');
  if (detail && selected) detail.textContent = '累计答错 ' + mistakes(selected) + ' 次' +
    (mistakes(selected) >= 3 ? ' · 顽固错题' : '');
}
function mistakes(id) {
  return (onlineStats[id]?.mistakes || 0) + queue.filter(e =>
    e.question === id && ['wrong','partial'].includes(e.result)).length;
}
async function sync() {
  if (syncing) return;
  syncing = true;
  try {
    do {
      const batch = queue.slice(0,20);
      const response = await fetch('/api/attempts', batch.length ? {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(batch)
      } : {cache:'no-store'});
      if (!response.ok) throw new Error('Sync failed');
      const stats = await response.json();
      onlineStats = Object.fromEntries(stats.map(row => [row.question,row]));
      const sent = new Set(batch.map(entry => entry.id));
      queue = queue.filter(entry => !sent.has(entry.id));
      persistQueue();
    } while (queue.length);
    syncStatus = '答题记录已同步';
  } catch {
    syncStatus = queue.length ? '待同步 ' + queue.length + ' 次提交' : '暂无法连接同步';
  } finally {
    syncing = false;
    if (mode === '顽固错题' && !selected) render();
    paintStats();
  }
}
function submitAttempt(id, result, draft) {
  save(id,{result,draft});
  queue.push({id:crypto.randomUUID(),question:id,result});
  persistQueue();
  syncStatus = '正在同步';
  paintStats();
  void sync();
}
window.addEventListener('online', sync);
setInterval(sync, 12000);
function eligible(q) { return q.subject === subject && (category === '全部' || category === q.category); }
function wrong(q) {
  if (allMastered(q)) return false;
  const state = resultFor(q.id);
  return state !== 'right' && state !== 'pending';
}
function resultFor(id) {
  return queue.filter(e => e.question === id).at(-1)?.result || onlineStats[id]?.result || record(id).result;
}
function questions() {
  if (mode === '限时练习') return sessionIds.map(id => bank.find(q => q.id === id));
  return bank.filter(q => eligible(q) && (mode === '分类练习' || (mode === '错题重练' ? reviewIds.includes(q.id) : mode === '顽固错题' ? mistakes(q.id) >= 3 : record(q.id).favorite)));
}
function resetSelection() { selected = null; shown = false; }
function refreshReview() { reviewIds = bank.filter(wrong).map(q => q.id); }
function addButtons(container, values, current, handler) {
  byId(container).replaceChildren(...values.map(value => {
    const b = document.createElement('button');
    b.textContent = value;
    b.setAttribute('aria-pressed', value === current);
    b.onclick = () => handler(value);
    return b;
  }));
}
function setMode(value) {
  if (value === '错题重练') refreshReview();
  mode = value;
  resetSelection();
  render();
}
function tick() {
  const seconds = Math.floor((elapsed + (started ? Date.now() - started : 0)) / 1000);
  const timer = byId('clock');
  if (timer) timer.textContent = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2,'0')).join(':');
}
setInterval(tick, 500);
function timerControls() {
  if (mode !== '限时练习') { byId('timer').innerHTML = ''; return; }
  byId('timer').innerHTML = sessionIds.length && !finished
    ? '<span class="timer" id="clock"></span><button id="pause">'+(started ? '暂停' : '继续')+'</button><button id="finish">交卷</button>'
    : '<button id="start" class="primary">'+(finished ? '再练一组' : '开始限时练习')+'</button>';
  if (byId('start')) byId('start').onclick = () => {
    sessionIds = bank.filter(q => eligible(q) && q.category !== '听力' && !allMastered(q)).slice(0,10).map(q => q.id);
    if (!sessionIds.length) { byId('question').textContent='当前筛选没有可开始的限时题目。'; return; }
    for (const id of sessionIds) save(id,{timedDraft:'',timedResult:null});
    elapsed = 0; started = Date.now(); finished = false; resetSelection(); render();
  };
  if (byId('pause')) byId('pause').onclick = () => {
    if (started) { elapsed += Date.now() - started; started = null; } else started = Date.now();
    render();
  };
  if (byId('finish')) byId('finish').onclick = () => {
    if (started) elapsed += Date.now() - started;
    started = null; finished = true;
    for (const id of sessionIds) {
      const q = bank.find(item => item.id === id), draft = record(id).timedDraft;
      if (q.fields) submitFields(q,draft);
      else submitAttempt(id,grade(q,draft),draft);
    }
    render();
  };
  tick();
}
function draftParts(value) {
  if (!value) return [];
  try { const parts = JSON.parse(value); if (Array.isArray(parts)) return parts; } catch {}
  return value.split(/[、，,；;]+/);
}
function normalize(value) {
  return (value || '').normalize('NFKC').trim().replace(/[。]$/, '').replace(/\s+/g, ' ').toUpperCase();
}
function matchesKey(q, value, key) {
  const actual = normalize(value), expected = normalize(key);
  const decimal = /^-?\d+(?:\.\d+)?$/;
  if (expected === '3.(06)' && /^3[.](?:06){2,}(?:0)?(?:[…]+|[.]{3,})$/.test(actual)) return true;
  return actual === expected || (q.subject === '数学' && decimal.test(actual) &&
    decimal.test(expected) && Number(actual) === Number(expected));
}
function grade(q, value) {
  const parts = draftParts(value);
  if (!parts.some(part => part.trim())) return 'blank';
  if (!q.key) return 'pending';
  const matches = q.key.filter((key,i) => matchesKey(q,parts[i],key)).length;
  return matches === q.key.length && parts.length === q.key.length ? 'right' : matches ? 'partial' : 'wrong';
}
function mastered(q) {
  const saved = record(q.id).mastered || [];
  return q.key.map((key,i)=>matchesKey(q,saved[i],key) ? saved[i] : '');
}
function allMastered(q) {
  return Boolean(q.fields?.length && mastered(q).every(Boolean));
}
function withMastered(q, draft) {
  const values = draftParts(draft);
  return mastered(q).map((value,i)=>value || values[i] || '');
}
function submitFields(q, draft) {
  const previous = mastered(q);
  if (previous.every(Boolean)) return 'right';
  const parts = withMastered(q,draft);
  const learned = q.key.map((key,i)=>matchesKey(q,parts[i],key) ? parts[i] : '');
  const tried = previous.some((value,i)=>!value && parts[i].trim());
  if (!tried) return 'blank';
  const result = grade(q,JSON.stringify(parts));
  save(q.id,{mastered:learned});
  submitAttempt(q.id,result,JSON.stringify(parts));
  return result;
}
function fieldStatus(value, correct, reviewed) {
  if (correct) return '<small class="mastered">✓ 已答对</small>';
  if (!reviewed) return '';
  return '<small>'+(value?.trim()?'待订正':'未填')+'</small>';
}
function listeningFields(q, value, reviewed) {
  const selected = withMastered(q,value), correct = mastered(q);
  return '<div class="fill-grid">'+q.listening.map((item,i)=>
    '<div class="fill-row"><button type="button" class="listen-play" data-read="'+i+'">播放第 '+(i+1)+' 小问</button>'+
    '<label><span>'+escapeHtml(item.prompt)+'</span><select class="fill-input" '+(reviewed||correct[i]?'disabled':'')+'>'+
    '<option value="">请选择</option>'+item.choices.map((choice,j)=>{
      const code = String.fromCharCode(65+j);
      return '<option value="'+code+'" '+(selected[i]===code?'selected':'')+'>'+code+'. '+escapeHtml(choice)+'</option>';
    }).join('')+'</select></label>'+fieldStatus(selected[i],correct[i],reviewed)+'</div>'
  ).join('')+'</div><p class="meta" id="listenStatus" role="status"></p>';
}

const isHanBlank = (q,i) => q.subject === '语文' && /^[\u3400-\u9fff]+$/.test(q.key[i]);
let hanziLibrary;
function loadHanzi() {
  return hanziLibrary ||= new Promise((resolve,reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/hanzi-writer@3.5.0/dist/hanzi-writer.min.js';
    script.onload = () => window.HanziWriter ? resolve(window.HanziWriter) : reject();
    script.onerror = reject;
    document.head.append(script);
  }).catch(error => { hanziLibrary = null; throw error; });
}
function sampleGlyph(paths) {
  const points = paths.flat();
  if (!points.length) return [];
  const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
  const span = Math.max(width,height,1);
  return paths.map(path => {
    const normalized = path.map(([x,y])=>[(x-left-width/2)/span,(y-top-height/2)/span]);
    const samples = [normalized[0]];
    for (let i=1; i<normalized.length; i++) {
      const [x,y] = normalized[i-1], [nextX,nextY] = normalized[i];
      const steps = Math.ceil(Math.hypot(nextX-x,nextY-y)/0.035);
      for (let step=1; step<=steps; step++) {
        samples.push([x+(nextX-x)*step/steps,y+(nextY-y)*step/steps]);
      }
    }
    return samples;
  });
}

function matchesGlyph(paths, reference) {
  if (!paths.length) return false;
  const typed = sampleGlyph(paths).flat();
  const target = reference.flat();
  const near = ([x,y], points)=>points.some(([otherX,otherY])=>
    (x-otherX)**2+(y-otherY)**2 < 0.085**2);
  const coverage = (points, comparison)=>points.filter(point=>near(point,comparison)).length / points.length;
  return coverage(typed,target) >= 0.9 && coverage(target,typed) >= 0.91 &&
    reference.every(stroke=>coverage(stroke,typed) >= 0.72);
}

function createInkGrid(grid,onChange) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 144;
  canvas.style.cssText = 'touch-action:none;user-select:none;width:112px;height:112px;border:1px solid #287961;border-radius:6px;background:linear-gradient(90deg,transparent 49%,#e1eee8 50%,transparent 51%),linear-gradient(transparent 49%,#e1eee8 50%,transparent 51%),white';
  grid.append(canvas);
  const context = canvas.getContext('2d');
  context.strokeStyle = context.fillStyle = '#163d32';
  context.lineWidth = 4;
  context.lineCap = 'round';
  const paths = [];
  let activePointer = null;
  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return [(event.clientX-rect.left)*canvas.width/rect.width,(event.clientY-rect.top)*canvas.height/rect.height];
  }
  canvas.onpointerdown = event => {
    if (activePointer !== null || paths.length >= 80 || event.button !== 0) return;
    activePointer = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
    const first = point(event);
    paths.push([first]);
    context.beginPath();
    context.arc(...first,2,0,2*Math.PI);
    context.fill();
    onChange();
  };
  canvas.onpointermove = event => {
    if (event.pointerId !== activePointer) return;
    const path = paths.at(-1);
    if (path.length >= 300) return;
    const next = point(event);
    context.beginPath();
    context.moveTo(...path.at(-1));
    context.lineTo(...next);
    context.stroke();
    path.push(next);
  };
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = event => {
    if (event.pointerId === activePointer) activePointer = null;
  };
  return paths;
}

function bindHanzi(q,fields) {
  document.querySelectorAll('[data-han-blank]').forEach(row => {
    const index = Number(row.dataset.hanBlank);
    const button = row.querySelector('button');
    const grid = row.querySelector('.han-grid');
    const status = row.querySelector('[role=status]');
    const input = fields[index];
    const check = document.createElement('button');
    check.type = 'button';
    check.dataset.checkGlyph = '';
    check.textContent = '检查字形';
    check.hidden = true;
    grid.after(check);
    function update(value) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    button.onclick = async () => {
      button.disabled = true;
      status.textContent = '正在加载字形…';
      try {
        const HanziWriter = await loadHanzi();
        const chars = Array.from(q.key[index]);
        const reference = await Promise.all(chars.map(async character=>{
          const data = await HanziWriter.loadCharacterData(character);
          return sampleGlyph(data.medians.map(stroke=>stroke.map(([x,y])=>[x,-y])));
        }));
        if (!row.isConnected) return;
        grid.replaceChildren();
        update('');
        const paths = chars.map((_,position)=>{
          const slot = document.createElement('div');
          grid.append(slot);
          const create = ()=>createInkGrid(slot,()=>{
            update('未检查');
            check.disabled = false;
            status.textContent = '写完后点“检查字形”。';
          });
          const item = { ink:create() };
          slot.firstChild.setAttribute('aria-label','手写第 '+(position+1)+' 个字');
          const erase = document.createElement('button');
          erase.type = 'button';
          erase.textContent = '重写第 '+(position+1)+' 字';
          slot.append(erase);
          erase.onclick = ()=>{
            slot.firstChild.remove();
            item.ink = create();
            slot.insertBefore(slot.lastChild,erase);
            slot.firstChild.setAttribute('aria-label','手写第 '+(position+1)+' 个字');
            update(paths.some(box=>box.ink.length)?'未检查':'');
            status.textContent = '写完后点“检查字形”。';
          };
          return item;
        });
        check.hidden = false;
        check.disabled = false;
        check.onclick = ()=>{
          const missed = paths.flatMap((box,i)=>matchesGlyph(box.ink,reference[i])?[]:[i+1]);
          const done = missed.length === 0;
          update(done ? q.key[index] : paths.some(box=>box.ink.length)?'字形未通过':'');
          status.textContent = done ? '✓ 字形通过，可以提交。' : '请检查第 '+missed.join('、')+' 个字。';
        };
        button.textContent = '全部重写';
        status.textContent = '每格写一个字，写完后检查字形。';
      } catch {
        status.textContent = '字形数据加载失败，请重试。';
      } finally {
        button.disabled = false;
      }
    };
  });
}

function fillFields(q, value, reviewed) {
  const parts = withMastered(q,value), correct = mastered(q);
  function field(i) {
    const comparisons = [['>','大于'],['<','小于'],['=','等于']];
    const choices = q.fieldOptions?.[i] || (q.subject === '数学' && ['<','=','>'].includes(q.key[i]) ? comparisons : null);
    if (choices) {
      const selected = normalize(parts[i]);
      const options = choices.map(([symbol,label])=>
        '<option value="'+escapeHtml(symbol)+'"'+(selected===symbol?' selected':'')+'>'+
        escapeHtml(label)+'（'+escapeHtml(symbol)+'）</option>').join('');
      return '<label class="fill-row"><span>'+escapeHtml(q.fields[i])+'</span>'+
        '<select class="fill-input"'+(reviewed||correct[i]?' disabled':'')+'>'+
        '<option value="">请选择答案</option>'+options+'</select>'+
        fieldStatus(parts[i],correct[i],reviewed)+'</label>';
    }
    if (isHanBlank(q,i)) {
      const active = !reviewed && !correct[i];
      const value = active && !matchesKey(q,parts[i],q.key[i]) ? '' : parts[i];
      return '<div class="fill-row"><strong>'+escapeHtml(q.fields[i])+'</strong>'+
        '<input class="fill-input" type="hidden" value="'+escapeHtml(value)+'">'+
        (active ? '<div data-han-blank="'+i+'"><button type="button">开始手写</button>'+
          '<div class="han-grid" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px"></div>'+
          '<small role="status">'+(value?'已写完，可以提交或重写。':'')+'</small></div>' :
          (value ? '<small>'+escapeHtml(value)+'</small>' : ''))+
        fieldStatus(value,correct[i],reviewed)+'</div>';
    }
    return '<label class="fill-row"><span>'+escapeHtml(q.fields[i])+'</span><input class="fill-input" '+
      'type="text" autocomplete="off" spellcheck="false" autocapitalize="off" value="'+
      escapeHtml(parts[i])+'"'+(reviewed||correct[i]?' readonly':'')+'>'+fieldStatus(parts[i],correct[i],reviewed)+'</label>';
  }
  const content = q.steps ? q.steps.map((step,i)=>
    '<fieldset class="question-step"><legend>第 '+(i+1)+' 小题</legend><p>'+escapeHtml(step.prompt)+'</p>'+
    (step.hint?'<p class="meta">'+escapeHtml(step.hint)+'</p>':'')+
    step.fields.map(field).join('')+'</fieldset>').join('') : q.fields.map((_,i)=>field(i)).join('');
  return '<p class="meta">每空单独作答。汉字空格点“开始手写”，用手指或 Apple Pencil 直接写。</p>'+
    '<div class="fill-grid">'+content+'</div>';
}

const rewardQuotes = [
  {
    name:'托马斯·爱迪生', mark:'爱',
    words:'工作，就是揭开大自然的奥秘，并用它们造福人类。',
    source:'https://www.presidency.ucsb.edu/documents/address-presentation-medal-thomas-edison',
    portrait:'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD//gAVTGlicmFyeSBvZiBDb25ncmVzc//bAEMABAMDBAMDBAQDBAUEBAUGCgcGBgYGDQkKCAoPDRAQDw0PDhETGBQREhcSDg8VHBUXGRkbGxsQFB0fHRofGBobGv/AAAsIAJAAkAEBEQD/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/2gAIAQEAAD8A+Pm4GaN2QKid+cFR1H5im7ucijzDnNLuzyacJMnGKUOo+9xnpTgeOKRnIXJGKj3560obnApxfjrVWRwTTVbn1J6mpKEIZueOCf0pc1YY0vpUDnk57Goy+BQrbqWpQAFJyAeuT6V0vg3wJ4h8b3jQ+GtJub/YMyOoAVPqe3Wva9P/AGO/HNxFDLetpto7plo5rv7pI9FHb61Nd/saeMRaloNT0mS5U8xmR9pHswXr9a4bWf2b/G2ipObnTJp/Kzt+zbX3cHrzx+ANcHqPgXXtGtjNqemXNm2RhZVAJHc4BzWHPatbxI0o+d+cYxgVnuBmmjgjFS7jQnPWn1M3LDFK3Soh1qGXrRGcAn05rU0PSLjW9WstPtIWmmupkiQKMkFiBn9TX2Z8P/2QNGSOzuvHUj3gjBzawMUDc5GSOcV9PaBoekeE9Ni03w9pdtp1jGvywwoFA+vcn3PJrQbaytmPAx2rB1C7WD/VTMpA+XPQCuO1bxM9sSsnzEjgjmuZv9Z0jVbcx+ILGDUrcHDGWMO6A+ncfhXkPjb4F+DddE914bvrmzuZDvyJfMXnpkNyB7V80eMPAuoeErvyr1d8J/1cychz/T6Vyy4wSeD6UDDKwY44z9fanxnHWphz0qUN89Pc5qGo5FyM5xWt4S8K6t4y1mDS/D1rLd3U5A2p0UZ6t6V9+/A79n6w+G9pHfaxBHd6253eawz5Q5GAPxNe7qCVwW6DgVFO54KsVwOcVl6hfso2o5HPOa57UnM0Mg3fMRnj1ryzxPqCoJkmYxMgOxkbBJ9DXm9/4j+y7pHlwvQcfzrn9T1p42S6sp5IQ3zB1bKg9sj3rjtY8QtqCT2WqMuJ16H5lWTswPYH0rx3VLd7O+lidcYORjkc1Vp4+9UqHB+tSZw9TOOKh/P8Bk1reHPDl94m1i20zTofNmldQxPCxrnBdz0AHpX6T/Bn4M6L8L/DwaygM+pXg3TXU6Df/u/QV6MoHmHaMN3Peppk2gGqjgeW5bpjBrHuYlNu0qDeVbpXGanNMIpGzjg8DtXj3i24IMhf58nNeNeI7yQq8asVjPA9iOayNN1HMqRFiDIPmjPII9frWX4n0uSCWSJF/wBHzuVl7e2K4C+RzncWIXgbuwqhTlOWFSjqKmXk+tPJ9TTB949Me/Svcf2fLCO68b6PZy3Kb1mS5NvFERkA/LuPfDEDHJ61+kE2IYFVBgAY46f4/nWaJwszKcA9qm80Scbs8461UuI2VCDkDbyKyZd6QuIyoGMHPU1y9+iiKYsokHIIzjI+tePeM4vPldLYItuo3HGCfpn8K8T8XWZt4n2upkXBQE/e65+ted2+pbbxWLYxIOM/rXeeKEDwafcW+c3EAkX6HrmvNdejijg+YMHPTNcoOgqWMDeN3SnRZyM4x2qeL7w+tOI4NJF/rFyOhyfpXrH7OGpJa/FrRGkIWN7kAqzcMTkDn9cetfprLk2hz1UA1lOVf97ypXqT25NG9Ygrs6ruBB+bv61QudYizIrMkhXcpAcfL6VzS6ur6uIJWEaXEZWJM8ll549e9ch408SaT4dtZW8U3qWZkBIhVxuYA/dxng5NfMuq/G20uLqe00axPkNkIeWKkMuG9+AQQfWuCk8VX73Uo1WKWSCUnMecZ64Pt17Vytw+bnzcYDPkjNeh2dyNV0vT1TAaKJ4xk88civNvEVxLLOwwQivjJ7VhinIwxUiMNwqzCoIz6U9l9O9PtYSxnfIAjiJOfyH860fB9zLY+JNKubSWO3kgu4pFMj7QxDDvX64aZdpe6fGwYMZI1JIORnHasbXWaLTLiONTmUMvHYmvm3xN4W+IllcTto17fXdq+7EoA/dgjGOSAevt1rx1PGHiTwlqsyX+oI21yZIvtOXY+4ycd6+hvhyl94n8KLrrXolvFu2uYdvAjQLt25PXqT9TXyt8aPEcmo+Kr2C9SSa9R2jdmHCgHjb7njP0Nc7YeF9attKW7S0CNN0SWDDKuRzg5znkcU0QXodk1K3CwkHy541x9Mjt6VRvtGn+yrN5bKoXn/GmaPqMtpHKA+0hcpn1rn9RvHup7gt8oxkqOmazR055p6rhacn3q0VwMhRgU9QO9QS5w4Xvxj1ogvZLZ0aNEWaMgo5TdtIINfpj+z/4ql174f6Dd6tdQfb7yHPl7ssyKSu7HuVr0m7cJG7TISqyHjGTwa8J134f+K/iFqup6j4ovrrTfDbh4LHTbO58psD/AJayHuSR0PGK8Wl+AVg3iK30nR7OeaAS7nmL+YRz0ynAz7+lfXHhLwtB4f8ADlxptrGiKsQwqjAz7D3r4X+LOn29v8RLlpwCTNuKL0HNe0eDdN0/X9Kg8pXd1T/VF8KM9TUnin4dWAVjKg8xkGVTkA9vyzXhnxD0mawDBB5aOMIB6V5Jds0aHy+WHB+tZU5k2lpOGYDNQr90VKnSnoBuFaSgAcUoUE59Khl6mqz5zkHFfQXwRmbxPY6Mlpez2ut+Hb1UGJSPNtJX6YHZST+dffenXCtI8cjlimFcnOScU7UbMX0Wwfd6EA4qppmgWWkQySqiKcnJ6H3qxYFJ4pHjYMrRttI9K+Ev2hdPttJ8QvcwoweV2LNu61sfs/eIlvTNasxjuYsFEJ5KHrXtXiuWWK1adjkDGQT2zXgHj69+3WkqIqcnA3c+x+leE6haiPeO2SR9KwdTXYImX7pFVY8soqVQQOakQZYVqbMFhnoaEBwfeo5F7YqtKOMCui+GvjSf4e+NdK1+AF4raYC5iHPmwk4dcd+Mn6gV+o2kXtlqMNnqWmSrNZ38SzpKpyrqcEHNdFF5Kjfnr2rzf4q+N10fS3s7EgXc4CR4OTk+1J/wls/hzTrOxksbs3Asl+5bO6nA+Y7wMdfXFfGnxv8AFUmv6jIXgZVjJZQ6Yye9ebeD9evdL17T72zwjwNtPJG5c/MDX1pqOtrq2gxzWpXY0YLAN0NeGeIL+RmmiAALDBGPb1rz29hEuV7jv7Y6Vx+rzRzTIkJyqDBPvVaLripSuBT4hlq1X4Y4706MfL+NRy9CfeqjLvJG7ZgE59wOB+PT8aqMOeuSP4hxX3Z+x74rXV/h5daJNdebfaVeNtiZs4gkAK49ADkfhX0LeXT21ruV9vbJGefpXj+kaXdePPiOLq9Uf2fpLbsFSAz9VFe+SMkdo6MyBApJ3/drwT4meAvCkWg3Umq3UEV1K7SKN65y2Sce3+FfLet6JoFpc50+4TggZ3jnH0rsfCs8sZSwEvmQzD5MdBmszxrpJ015CuH3EHf6HvXl2oIkZlbH3ULda838wFsjuSf1qxEe4qdulSwr8wxWlP8Aez70qEAH3FRv3qpN0/Gqh6Gtvwj4u1fwTq8Wq+HryaxuY2XeY5P9aoIJVh3HHSv1G8P6vaeLvDGmaxY4a3vrRJ02nOCy5I/A8VjabZa1otle23h+ytbm6lnacGefylOem44J7dgaqaj4O8T6zcpceIfFiWcKMGFtZ2hCofQMScj8PwrzD4gfD/QLgvc3/iHWrlFiwsMbhBtHqPzr511LwRpstww0uK8dAxJluJtw/AevI/KvRfhH4XtbPVwkk8k32dHcA9A2OB/Ok+JsgJ8tSMeYeleI+J/MttGvZY0LJkKzY6EmvLtgIU56cD8qkS4aIrgdKvR3SP1XYe5PerkDZYFeRWoy7iaeqg4FNePIOBVCdSBg1SI/Wl2nGelfZv7G3xQhlsrnwPq8wFxblrnTAx+9GTmSMe4J3Ae5r6qSZW1IiP5R5fP506/tWushAckcD1NcLq3gV71pGmXOBtUdsEelee638ObKxtZdxKuVJJHb1rz2DUrTwdECriS9nkMjsf7o4AH51xvi/VBrF1JLaqXiZzsHqfSvOfivqcem6fY+FrMqZo8XOpMeplYfKufYV5QV5GOAKCMjGKkjUtxVyEOhGDwK3kO7JNSwKXkAPTNXnt9sJYMMrjI9c1hXgO85qkAe3anqr4G0bjnAUda7fwRousW2q2Wq6fPJp1xayrNDMDhgwPX+n0r9DNO1y9i8KaR4h1GykSK6hWSQRrkrnvjsO9dZb+ILO8tEltJ0kDcgg4OK5zXvGkNiPK8wMegIPNeReMvGkV0s2HaONMk7iASK+dvEeqyaxqMj27MEHHTGB6VnWviO30OC4vbtvPWywIQeQZjnA/DrXjmpahPquoXF5du0kkzlyW9Saq1IqkgVZt4Sx461pwWbNjiraqSDtz+FaVjD3K/pVySLCZI4rnb0AyNjnmorDTLnU5xFZQvIx7qDgV6joHw4isYkn1f97NwQg7fjXoGj6P8AbLu1tlUIjyrEgAwOTjP6195afZxW1lFYlFMMMKweWBwVAxjH4V594m8Ew6PMLjTIpEtJDlljYjyj64HavLfGHgJbiYyw3t1jaXGJWx6nv0rw3xXBFp26OSZpeOctk57V59e6pJOy2OlwtPfXDiNNvJyTgYA+tZ3xn0A+Cb7SfCbOGu7a0S51FgetxL820/QY6+teabdox1NPEeRkjFWYYCVGBmtPSrPzm54wa6q104BBlRn6daw4OF/Sty0VVUcHmmXs3lxkHNWNA8D3niGdZriNobYHJbpkV63pWg2Ph6zUwRoh7Ow5NaFhayX8pnkDGIHgAda0bTVIfDmoW2sXEZe30+RZ2jHG4KQcV9SeDvjH4T8YvGtlqC2d/OiyC0vJFjlwenBOPyJrvrkQ3FswbbIGHTGcj6V5d8VLQaV4Svry2jzNEhZEU8n2r89/Emt6jq1xNiKVHzyApJB/Ct3wDrumfD+xm8W6hDDq3iHmLRLKU/u4pMfNcSD0XsO9ebXrap4q8Tanqev3T3+pzM1xc3D/AMbH27D0Fc4RuuGC+vFaQtcxcDoea1LHTmkhyAOlbOi6aVujHgMWXPHauzj00KORyBxXn+mxGUkYzk8V12kaLLqMiog8tem7t74r0LSfh1ZYWe6QTFeQG711os47eBY4VWIJnfgYGO1YTQPrt2YkDC3i59uK6KK08qJYoht2deazdZs11B7Wz+6txMFcDrtUEt/IfnXkegW114m+Juq3FzLFaw2khVvNfaBGpwMZ9hX0LofjzWfDag6R4tintFwTaTN5qEegz06etdVf/tD/ANv21xBo1hYqtsALl5mEyKccjOK8G8U/EnxN4mv5tP8AD2j6fp7yREs6xRple7Bj3xXnPhnwjaam+oTalqccs9qjPNGqblTHXJ7n/GpfDWlQzaB4j1qJG8h90Vuzf3UGM15Rar5t6B2JrurbSspsA+UjJY9qki1C3tz9ksY2vLnOMIPlH1rs/Dfh+aBzdX4VrhxwB0UV1J00hAxXAAx9a//Z',
    portraitSource:'https://www.loc.gov/item/92522138/'
  },
  {
    name:'弗雷德里克·道格拉斯', mark:'道',
    words:'没有奋斗，就没有进步。',
    source:'https://home.nps.gov/frdo/learn/historyculture/thoughts-for-all-time.htm',
    portrait:'data:image/jpeg;base64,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',
    portraitSource:'https://www.loc.gov/pictures/item/2017895330/'
  }
];
function celebrate(complete, afterReward) {
  document.getElementById('celebration')?.remove();
  const choices = [['🎆','送你一束烟花'],['⭐','送你一颗星'],['🎉','为你撒点彩纸']];
  const [icon, message] = choices[Math.floor(Math.random()*choices.length)];
  const reward = document.createElement('div');
  reward.id = 'celebration';
  reward.setAttribute('role','status');
  const card = document.createElement('div');
  const symbol = document.createElement('span');
  symbol.className = 'reward-icon';
  symbol.setAttribute('aria-hidden','true');
  symbol.textContent = icon;
  const heading = document.createElement('strong');
  heading.textContent = (document.body.dataset.student ? document.body.dataset.student+'，' : '')+'你真棒！';
  const caption = document.createElement('p');
  caption.textContent = '又向 100 分近了一步！';
  symbol.title = message;
  const quote = rewardQuotes[Math.floor(Math.random()*rewardQuotes.length)];
  const quoteCard = document.createElement('figure');
  quoteCard.className = 'reward-quote';
  const portraitLink = document.createElement('a');
  portraitLink.href = quote.portraitSource;
  portraitLink.target = '_blank';
  portraitLink.rel = 'noopener noreferrer';
  portraitLink.className = 'reward-portrait';
  portraitLink.textContent = quote.mark;
  portraitLink.setAttribute('aria-label',quote.name+'的馆藏肖像');
  const portrait = document.createElement('img');
  portrait.alt = '';
  portrait.referrerPolicy = 'no-referrer';
  portrait.onerror = ()=>portrait.remove();
  portrait.src = quote.portrait;
  portraitLink.append(portrait);
  const quoteText = document.createElement('figcaption');
  const words = document.createElement('blockquote');
  words.textContent = '“'+quote.words+'”';
  const source = document.createElement('a');
  source.href = quote.source;
  source.target = '_blank';
  source.rel = 'noopener noreferrer';
  source.textContent = '— '+quote.name+' · 原文出处';
  quoteText.append(words,source);
  quoteCard.append(portraitLink,quoteText);
  const next = document.createElement('button');
  next.textContent = complete && afterReward ? '继续练习' : '返回本题';
  next.className = 'reward-next';
  card.append(symbol,heading,caption,quoteCard,next);
  reward.append(card);
  document.body.append(reward);
  const finish = ()=>{
    if (!reward.isConnected) return;
    clearTimeout(timer);
    reward.remove();
    afterReward?.();
  };
  const timer = setTimeout(finish,4200);
  next.onclick = finish;
}
function attachEssay(q) {
  const panel = byId('essayReview');
  if (!panel) return;
  const fileInput = byId('essayPhoto');
  const submit = byId('essaySubmit');
  const preview = byId('essayPreview');
  const status = byId('essayStatus');
  const feedback = byId('essayFeedback');
  fetch('/api/essay/'+encodeURIComponent(q.id)).then(r=>r.ok?r.json():null).then(data=>{
    if (data?.feedback && !feedback.textContent) feedback.textContent = data.feedback;
  }).catch(()=>{});
  let image;
  fileInput.onchange = async ()=>{
    image = undefined;
    submit.disabled = true;
    preview.hidden = true;
    const file = fileInput.files[0];
    if (!file) return;
    status.textContent = '正在准备照片…';
    const url = URL.createObjectURL(file);
    try {
      const picture = new Image();
      picture.src = url;
      await picture.decode();
      if (fileInput.files[0] !== file) return;
      const scale = Math.min(1,2200/Math.max(picture.naturalWidth,picture.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1,Math.round(picture.naturalWidth*scale));
      canvas.height = Math.max(1,Math.round(picture.naturalHeight*scale));
      const context = canvas.getContext('2d');
      context.fillStyle = 'white';
      context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(picture,0,0,canvas.width,canvas.height);
      image = canvas.toDataURL('image/jpeg',0.88);
      preview.src = image;
      preview.hidden = false;
      submit.disabled = false;
      status.textContent = '请确认题目和字迹都能看清。';
    } catch {
      status.textContent = '无法读取照片，请重新拍照或选用 JPG 照片。';
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  submit.onclick = async ()=>{
    if (!image) return;
    submit.disabled = fileInput.disabled = true;
    status.textContent = '正在批改，可能需要几十秒…';
    try {
      const response = await fetch('/api/essay',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({question:q.id,image})
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '暂时无法评分');
      feedback.textContent = data.feedback;
      status.textContent = '练习评语已保存';
      image = undefined;
    } catch (error) {
      status.textContent = error.message || '提交失败，请重试。';
    } finally {
      fileInput.disabled = false;
      submit.disabled = !image;
    }
  };
}
function render() {
  const locked = mode === '限时练习' && sessionIds.length && !finished;
  addButtons('subjects',['语文','数学','英语'],subject,value=>{
    if (locked) return;
    if(value!==subject) sessionIds=[];
    subject=value;category='全部';resetSelection();render();
  });
  addButtons('modes',modes,mode,setMode);
  const select = byId('category');
  select.replaceChildren(...['全部',...new Set(bank.filter(q=>q.subject===subject).map(q=>q.category))].map(value=>new Option(value,value)));
  select.value=category; select.disabled=Boolean(locked);
  select.onchange=()=>{category=select.value;sessionIds=[];resetSelection();render();};
  byId('count').textContent = bank.length+' 组试卷错题';
  timerControls();
  paintStats();
  const list=questions();
  if (!list.some(q=>q.id===selected)) { selected=list[0]?.id;shown=false; }
  const q=list.find(item=>item.id===selected), index=list.indexOf(q);
  const stateFor = item => locked ? (draftParts(record(item.id).timedDraft).some(part=>part.trim()) ? 'pending' : '') : resultFor(item.id);
  const right=list.filter(item=>stateFor(item)==='right').length;
  const done=list.filter(item=>Boolean(stateFor(item))).length;
  byId('summary').textContent=finished && mode==='限时练习' ? '已交卷 · 正确 '+right+' / '+list.length+' · 用时 '+Math.floor(elapsed/1000)+' 秒' : '已记录 '+done+' / '+list.length+' · 正确 '+right;
  byId('bar').style.width=(list.length?done/list.length*100:0)+'%';
  byId('numbers').replaceChildren(...list.map((item,i)=>{
    const b=document.createElement('button');
    const state=stateFor(item);
    b.className=(state==='right'?'right':state==='pending'?'pending':state?'wrong':'')+(item.id===selected?' current':'');
    b.textContent=i+1;b.title=item.id+' '+(labels[state]||'未重练');b.onclick=()=>{selected=item.id;shown=false;render();};
    return b;
  }));
  if (!q) {
    byId('question').innerHTML='<h2>'+({收藏:'还没有收藏的题目',顽固错题:'当前筛选没有累计错满 3 次的题目',错题重练:'当前筛选下的错题已完成',限时练习:'选定学科与题型，开始限时练习'}[mode]||'当前筛选没有题目')+'</h2>';
    return;
  }
  const r=record(q.id), paused=locked&&!started;
  const draftKey=locked?'timedDraft':'draft';
  byId('question').innerHTML='<div class="topline"><span class="meta"><span class="tag">'+escapeHtml(q.category)+'</span>'+q.id+' · '+(index+1)+' / '+list.length+'</span><button id="favorite" aria-pressed="'+Boolean(r.favorite)+'">'+(r.favorite?'已收藏':'收藏')+'</button></div>'
    +(paused?'<h2>练习已暂停</h2>':'<h2>'+escapeHtml(q.question)+'</h2>'
    +(q.image?'<img class="diagram'+(q.imageAlt?' vector-diagram':'')+'" alt="'+escapeHtml(q.imageAlt||'试卷题图')+'" src="'+escapeHtml(q.image)+'">':'')
    +'<p class="meta">原卷 '+escapeHtml(q.source)+' · '+escapeHtml(q.status)+'</p>'
    +(!locked && ['英10','英20','语24','语25'].includes(q.id) ?
      '<section class="essay-review" id="essayReview"><h3>纸上写完，拍照批改</h3><label>拍照或选择作文照片 <input id="essayPhoto" type="file" accept="image/*"></label><img id="essayPreview" alt="作文照片预览" hidden><button type="button" class="primary" id="essaySubmit" disabled>提交 AI 批改</button><p class="meta">提交时会把照片发送给 OpenAI 进行批改。请只拍答题内容。</p><p id="essayStatus" role="status"></p><div id="essayFeedback" aria-live="polite"></div></section>' : '')
    +(q.listening?'<p class="notice">新编听力 · 可以重复播放</p>':'')
    +(q.listening ? listeningFields(q,r[draftKey],shown&&!locked) : q.fields ? fillFields(q,r[draftKey],shown&&!locked) :
      '<label for="draft" class="meta">可以先自己作答，再对照解析评分</label><textarea class="answerBox" id="draft">'+escapeHtml(r[draftKey])+'</textarea>'))
    +'<div class="actions">'+(!locked?'<button id="submit" class="primary" '+(allMastered(q)?'disabled':'')+'>'+(allMastered(q)?'本组已完成':shown&&q.fields?'只重做错漏':shown?'再练一次':'提交 / 查看答案')+'</button>':'')
    +'<button id="prev" '+(index===0?'disabled':'')+'>上一题</button><button id="next" '+(index===list.length-1?'disabled':'')+'>下一题</button></div>'
    +(!locked?'<p class="meta">'+(resultFor(q.id)?'最近状态 · '+labels[resultFor(q.id)]+' · ':'')+'<span id="attemptCount"></span></p>':'')
    +(shown&&!locked?'<div class="answer"><strong>参考答案与解析</strong><p>'+escapeHtml(q.answer)+'</p></div><div class="actions" id="self"></div>':'');
  attachEssay(q);
  byId('favorite').onclick=()=>{save(q.id,{favorite:!r.favorite});render();};
  byId('question').querySelectorAll('.listen-play').forEach(button=>button.onclick=()=>{
    const status = byId('listenStatus');
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      status.textContent = '此浏览器暂不支持朗读';
      return;
    }
    window.speechSynthesis.cancel();
    const line = new SpeechSynthesisUtterance(q.listening[Number(button.dataset.read)].audio);
    line.lang = 'en-US';
    line.rate = 0.85;
    const voice = window.speechSynthesis.getVoices().find(item=>item.lang.toLowerCase()==='en-us');
    if (voice) line.voice = voice;
    line.onstart = ()=>{status.textContent = '正在播放';};
    line.onend = ()=>{status.textContent = '播放完成，可以重听';};
    line.onerror = event=>{if (!['canceled','interrupted'].includes(event.error)) status.textContent = '朗读失败，请检查平板的英文语音设置';};
    window.speechSynthesis.speak(line);
  });
  const fields = [...byId('question').querySelectorAll('.fill-input')];
  fields.forEach(field=>field.oninput=()=>{
    const saved = mastered(q);
    const values = fields.map((input,i)=>saved[i] || input.value);
    save(q.id,{[draftKey]:JSON.stringify(values)});
    if(locked) byId('numbers').children[index].classList.toggle('pending',values.some(value=>value.trim()));
  });
  bindHanzi(q,fields);
  if(byId('draft')) byId('draft').oninput=e=>{save(q.id,{[draftKey]:e.target.value}); if(locked) byId('numbers').children[index].classList.toggle('pending',Boolean(e.target.value.trim()));};
  byId('prev').onclick=()=>move(-1); byId('next').onclick=()=>move(1);
  function move(delta) { if(list[index+delta]){selected=list[index+delta].id;shown=false;render();} }
  function completeWithReward() {
    const finishedMode = mode;
    const finishedCategory = category;
    celebrate(true,()=>{
      if (selected !== q.id || mode !== finishedMode || category !== finishedCategory) return;
      const next = list.slice(index+1).find(item=>!allMastered(item));
      if (finishedMode === '错题重练') reviewIds = reviewIds.filter(id=>id!==q.id);
      if (!next && finishedMode !== '错题重练') return;
      selected = next?.id || list.slice(0,index).reverse().find(item=>!allMastered(item))?.id;
      shown = false;
      render();
      byId('question').scrollIntoView({block:'start'});
    });
  }
  if(byId('submit')) byId('submit').onclick=()=>{
    if (!shown) document.querySelectorAll('[data-check-glyph]:not([hidden])').forEach(button=>button.click());
    if (shown) {
      shown = false;
      save(q.id,{draft:q.fields ? JSON.stringify(mastered(q)) : ''});
    } else {
      shown = true;
      scored = false;
      if (q.key) {
        const draft = record(q.id).draft;
        const before = mastered(q).filter(Boolean).length;
        const result = submitFields(q,draft);
        const after = mastered(q).filter(Boolean).length;
        if (result === 'right') completeWithReward();
        else if (after > before) celebrate(false);
      }
    }
    render();
  };
  paintStats();
  if(byId('self') && !q.key) {
    Object.entries(labels).filter(([k])=>k!=='pending').forEach(([result,label])=>{
      const btn=document.createElement('button');btn.textContent=label;btn.setAttribute('aria-pressed',String(r.result===result));
      btn.disabled = scored;
      btn.onclick=()=>{scored=true;submitAttempt(q.id,result,record(q.id).draft); if (result==='right') completeWithReward(); render();};
      byId('self').append(btn);
    });
  }
}
render();

void sync();
