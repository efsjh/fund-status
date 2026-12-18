/*!
 * 한비로 지결서 매칭 — fund-status 사이트용 사이드바
 *
 * 붙이는 법: 사이트 index.html 맨 아래에
 *   <script src="hanbiro-match.js"></script>
 * 버튼: 페이지에 id="hanbiroMatchBtn" 버튼이 있으면 그걸 쓰고, 없으면 오른쪽 아래에 버튼을 만들어 줌.
 * 현재 보고 있는 발전소를 넘기려면 사이트 코드에서 window.HSEF_currentSite = '발전소명' 으로 두면 됨.
 *
 * 필요한 것: 크롬 확장 "지출확인"(한비로 읽기), Apps Script 웹앱 URL과 키(시트 읽기·쓰기)
 */
(function () {
  'use strict';

  /* ===================== 설정 ===================== */
  const LS_URL = 'hm.gsUrl', LS_KEY = 'hm.gsKey', LS_W = 'hm.width';
  const mem = {};
  const store = {
    get(k) { try { return localStorage.getItem(k) || mem[k] || ''; } catch (e) { return mem[k] || ''; } },
    set(k, v) { mem[k] = v; try { localStorage.setItem(k, v); } catch (e) {} },
  };
  // 손익정산 완료 표시 (이 PC 브라우저에 저장) — 현장별 자금현황의 발전소 선택 목록에도 같이 표시됨
  const LS_SET = 'hm.settled';
  const SETTLED = {
    all() { try { return JSON.parse(store.get(LS_SET) || '{}') || {}; } catch (e) { return {}; } },
    has(n) { return !!this.all()[n]; },
    set(n, on) {
      const a = this.all(); if (on) a[n] = new Date().toISOString().slice(0, 10); else delete a[n];
      store.set(LS_SET, JSON.stringify(a));
      try { window.dispatchEvent(new CustomEvent('hm-settled')); } catch (e) {}
    },
  };
  window.HMSettled = SETTLED;
  const HANBIRO_DOC = id => 'https://hsefarm.hanbiro.net/ngw/app/#/approval/view/refer/rdocu/?doc_id=' + id;
  const MAX_READ = 80;           // 한 번에 읽을 결의서 최대 개수
  const DATE_WINDOW = 45;        // X·빈칸 G열 줄 / 적요 이름 / 묶음 줄을 같은 건으로 볼 날짜 차이(일)
  const OK_WINDOW = 180;         // 금액·현장이 모두 같을 때 '일치'로 볼 날짜 차이(일). 이보다 멀면 다른 건으로 봄

  /* ===================== 유틸 ===================== */
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = n => (Math.round(Number(n) || 0)).toLocaleString('ko-KR');
  const money = s => Number(String(s || '').replace(/[^0-9.-]/g, '')) || 0;
  const days = (a, b) => Math.abs((new Date(a) - new Date(b)) / 864e5);
  const yymmdd = s => { const m = /(\d\d)\/(\d\d)\/(\d\d)/.exec(s || ''); return m ? '20' + m[1] + '-' + m[2] + '-' + m[3] : ''; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ===================== 확장 프로그램 호출 ===================== */
  let RUN = null;                // 실행 중인 매칭 { stop } — null이면 대기 중
  let extReady = !!document.documentElement.getAttribute('data-hsef-ext');
  window.addEventListener('message', e => { if (e.data && e.data.type === 'HSEF_EXT_READY') extReady = true; });
  function ext(payload, timeout) {
    return new Promise((resolve, reject) => {
      if (!extReady && !document.documentElement.getAttribute('data-hsef-ext')) {
        return reject(new Error('크롬 확장 "지출확인"이 설치·실행되어 있지 않습니다'));
      }
      const id = 'r' + Math.random().toString(36).slice(2);
      const t = setTimeout(() => { window.removeEventListener('message', on); reject(new Error('한비로 응답 시간 초과')); }, timeout || 180000);
      function on(e) {
        if (!e.data || e.data.type !== 'HSEF_EXT_RES' || e.data.id !== id) return;
        clearTimeout(t); window.removeEventListener('message', on);
        const r = e.data.resp || {};
        r.ok ? resolve(r.data) : reject(new Error(r.error || '한비로 오류'));
      }
      window.addEventListener('message', on);
      window.postMessage({ type: 'HSEF_EXT_REQ', id, payload }, '*');
    });
  }

  /* ===================== Apps Script 호출 ===================== */
  async function gs(action, params) {
    const url = store.get(LS_URL), key = store.get(LS_KEY);
    if (!url || !key) throw new Error('설정(⚙)에서 Apps Script URL과 키를 먼저 넣어 주세요');
    const res = await fetch(url, { method: 'POST', body: JSON.stringify(Object.assign({ action, key }, params || {})) });
    const j = await res.json();
    if (!j.ok) throw new Error(j.error || '시트 오류');
    return j.data;
  }

  /* ===================== 화면 ===================== */
  const CSS = `
  #hm-btn{position:fixed;right:18px;bottom:18px;z-index:9998;background:#2563eb;color:#fff;border:none;border-radius:22px;padding:10px 16px;font:600 14px/1 sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.2);cursor:pointer}
  #hm-panel{position:fixed;top:0;right:0;height:100vh;width:min(var(--hm-w,480px),100vw);z-index:9999;background:var(--hm-bg);color:var(--hm-fg);box-shadow:-6px 0 24px rgba(0,0,0,.18);display:none;flex-direction:column;font:14px/1.5 -apple-system,"Malgun Gothic",sans-serif;
    --hm-bg:#fff;--hm-fg:#1f2328;--hm-mut:#6b7280;--hm-line:#e3e6ea;--hm-soft:#f5f6f8;--hm-acc:#2563eb;--hm-ok:#15803d;--hm-okbg:#e7f6ec;--hm-bad:#b91c1c;--hm-badbg:#fdecec;--hm-warn:#a16207;--hm-warnbg:#fdf6e3}
  @media (prefers-color-scheme:dark){#hm-panel{--hm-bg:#1e2125;--hm-fg:#e6e8eb;--hm-mut:#9aa1ab;--hm-line:#30353b;--hm-soft:#15171a;--hm-acc:#6b9bff;--hm-ok:#4ade80;--hm-okbg:#163222;--hm-bad:#f87171;--hm-badbg:#3a1c1c;--hm-warn:#facc15;--hm-warnbg:#3a3214}}
  #hm-panel.on{display:flex}
  html.hm-open body{padding-right:var(--hm-w,480px);box-sizing:border-box;transition:padding-right .15s}
  html.hm-open #hm-btn{display:none}
  @media (max-width:900px){html.hm-open body{padding-right:0}}
  #hm-grip{position:absolute;left:-4px;top:0;width:8px;height:100%;cursor:ew-resize;z-index:1}
  #hm-grip:hover,#hm-grip.drag{background:rgba(37,99,235,.25)}
  #hm-panel header{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid var(--hm-line)}
  #hm-panel header b{font-size:16px;flex:1}
  #hm-panel button{font:inherit;cursor:pointer;border:1px solid var(--hm-line);background:var(--hm-bg);color:var(--hm-fg);border-radius:6px;padding:6px 10px}
  #hm-panel button.pri{background:var(--hm-acc);border-color:var(--hm-acc);color:#fff}
  #hm-panel button:disabled{opacity:.45;cursor:not-allowed}
  #hm-panel input{font:inherit;padding:6px 8px;border:1px solid var(--hm-line);border-radius:6px;background:var(--hm-soft);color:var(--hm-fg)}
  #hm-top{display:flex;gap:6px;padding:10px 14px;border-bottom:1px solid var(--hm-line)}
  #hm-top input{flex:1}
  #hm-body{flex:1;overflow:auto;padding:12px 14px}
  #hm-foot{border-top:1px solid var(--hm-line);padding:10px 14px;display:flex;gap:8px;align-items:center}
  #hm-foot span{flex:1;color:var(--hm-mut);font-size:13px}
  .hm-log{font-size:12px;color:var(--hm-mut);white-space:pre-wrap;background:var(--hm-soft);border-radius:6px;padding:8px;max-height:140px;overflow:auto;margin-bottom:10px}
  .hm-sec{margin:14px 0 6px;font-weight:700;display:flex;gap:6px;align-items:center}
  .hm-sec small{font-weight:400;color:var(--hm-mut)}
  .hm-item{border:1px solid var(--hm-line);border-radius:8px;padding:8px 10px;margin:6px 0;font-size:13px}
  .hm-item label{display:flex;gap:8px;align-items:flex-start;cursor:pointer}
  .hm-item .t{font-weight:600}
  .hm-item .m{color:var(--hm-mut);font-size:12px}
  .hm-item a{color:var(--hm-acc)}
  .hm-tag{font-size:11px;padding:1px 6px;border-radius:99px;margin-left:4px;white-space:nowrap}
  .hm-r{background:var(--hm-badbg);color:var(--hm-bad)} .hm-o{background:var(--hm-warnbg);color:var(--hm-warn)} .hm-g{background:var(--hm-okbg);color:var(--hm-ok)} .hm-n{background:var(--hm-soft);color:var(--hm-mut)}
  .hm-split{width:100%;border-collapse:collapse;margin-top:6px}
  .hm-split td{padding:3px 2px}
  .hm-split input{width:100%}
  .hm-split input.num{text-align:right}
  .hm-sum{font-size:12px;font-weight:600;margin-top:4px}
  .hm-sum.ok{color:var(--hm-ok)} .hm-sum.bad{color:var(--hm-bad)}
  .hm-box{background:var(--hm-soft);border-radius:8px;padding:10px;font-size:13px}
  .hm-box table{width:100%} .hm-box td:last-child{text-align:right}
  .hm-tiles{display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin-bottom:8px}
  .hm-tile{border-radius:8px;padding:7px 4px;text-align:center;background:var(--hm-soft)}
  .hm-tile b{display:block;font-size:19px;line-height:1.25} .hm-tile span{font-size:11.5px;color:var(--hm-mut)}
  .hm-tile.ok{background:var(--hm-okbg)} .hm-tile.ok b{color:var(--hm-ok)} .hm-tile.bad{background:var(--hm-badbg)} .hm-tile.bad b{color:var(--hm-bad)}
  .hm-tile.warn{background:var(--hm-warnbg)} .hm-tile.warn b{color:var(--hm-warn)}
  .hm-money{display:flex;border:1px solid var(--hm-line);border-radius:8px;padding:9px 6px;font-size:12.5px;color:var(--hm-mut)}
  .hm-money div{flex:1;text-align:center} .hm-money b{display:block;font-size:15px;color:var(--hm-fg);font-variant-numeric:tabular-nums} .hm-money b.plus{color:var(--hm-bad)}
  #hm-panel .hm-sec{display:flex;align-items:baseline;gap:6px;margin:16px 0 6px;font-weight:700;font-size:14.5px}
  #hm-panel .hm-sec small{font-weight:400;color:var(--hm-mut);font-size:12px} #hm-panel .hm-sec .tot{margin-left:auto;font-size:13px;font-variant-numeric:tabular-nums;white-space:nowrap}
  .hm-card{border:1px solid var(--hm-line);border-left:4px solid var(--hm-warn);border-radius:8px;padding:10px 12px;margin:0 0 8px}
  .hm-card.bad{border-left-color:var(--hm-bad)}
  .hm-card .r1{display:flex;gap:8px;align-items:flex-start;cursor:pointer}
  .hm-card .r1 input{margin-top:3px;width:16px;height:16px;flex:none}
  .hm-card .ttl{flex:1;font-weight:600} .hm-card .ttl a{color:var(--hm-fg);text-decoration:none} .hm-card .ttl a:hover{text-decoration:underline}
  .hm-card .amt{font-weight:700;font-size:16px;font-variant-numeric:tabular-nums;white-space:nowrap}
  .hm-kv{display:grid;grid-template-columns:62px 1fr;gap:2px 8px;margin-top:6px;font-size:13px} .hm-kv>span:nth-child(odd){color:var(--hm-mut)}
  .hm-add{margin-top:8px;background:var(--hm-soft);border-radius:6px;padding:8px 10px;font-size:13px}
  .hm-addr{display:grid;grid-template-columns:118px 84px 1fr 92px;gap:6px} .hm-addr.h{color:var(--hm-mut);font-size:11.5px;margin-bottom:2px}
  #hm-panel .hm-add input{width:100%;padding:4px 6px;font-size:12.5px;background:var(--hm-bg)}
  #hm-panel .n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
  .hm-note{margin-top:6px;font-size:12.5px;color:var(--hm-warn)} .hm-note.ok{color:var(--hm-ok)} .hm-note.mut{color:var(--hm-mut)} .hm-note.bad{color:#c62828;font-weight:600} .hm-note.ai{border-left:3px solid currentColor;padding-left:8px}
  .hm-aibar{margin:8px 0;padding:8px 10px;border:1px dashed var(--hm-line);border-radius:8px;font-size:12.5px} .hm-aibar .hm-aimsg{color:var(--hm-mut);margin-left:6px}
  .hm-aibar textarea{width:100%;box-sizing:border-box;font:12px/1.4 monospace;padding:6px;border:1px solid var(--hm-line);border-radius:6px;background:var(--hm-soft);color:var(--hm-fg)} .hm-aipair{margin-top:6px;padding-top:6px;border-top:1px solid var(--hm-line)}
  .hm-tb{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:4px}
  .hm-tb th{font-weight:400;color:var(--hm-mut);text-align:left;font-size:12px;border-bottom:1px solid var(--hm-line);padding:4px}
  .hm-tb td{padding:6px 4px;border-bottom:1px solid var(--hm-line);vertical-align:top} .hm-tb .s{color:var(--hm-mut);font-size:12px}
  .hm-tb a{color:var(--hm-fg);text-decoration:none} .hm-tb a:hover{text-decoration:underline}
  .hm-tb.pl tr.b td{font-weight:700}
  .hm-logd{margin-top:14px;font-size:12px;color:var(--hm-mut)} .hm-logd summary{cursor:pointer}
  #hm-foot b{color:var(--hm-fg)}
  .hm-warnbar{background:var(--hm-warnbg);color:var(--hm-warn);border-radius:6px;padding:8px 10px;font-size:13px;margin-bottom:8px}
  #hm-opt{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:8px 14px;border-bottom:1px solid var(--hm-line);font-size:12.5px}
  #hm-opt input{flex:1;min-width:150px}
  .hm-seg{display:inline-flex;border:1px solid var(--hm-line);border-radius:6px;overflow:hidden}
  #hm-panel .hm-seg button{border:0;border-radius:0;padding:5px 8px;font-size:12.5px;border-right:1px solid var(--hm-line)}
  #hm-panel .hm-seg button:last-child{border-right:0}
  #hm-panel .hm-seg button.on{background:var(--hm-acc);color:#fff}
  .hm-hint{width:100%;font-size:11.5px;color:var(--hm-mut)}
  .hm-pickbar{position:sticky;top:-12px;z-index:2;background:var(--hm-bg);padding:8px 0;margin:-12px 0 6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;border-bottom:1px solid var(--hm-line)}
  .hm-pickbar .cnt{flex:1;font-size:13px;color:var(--hm-mut)}
  .hm-pick{border:1px solid var(--hm-line);border-radius:8px;padding:7px 10px;margin:5px 0;font-size:13px}
  .hm-pick label{display:flex;gap:8px;align-items:flex-start;cursor:pointer}
  .hm-pick.off{opacity:.55}
  .hm-pick .t{font-weight:600;word-break:break-all}
  .hm-pick .m{color:var(--hm-mut);font-size:12px}
  .hm-set{display:grid;gap:6px;padding:10px 14px;border-bottom:1px solid var(--hm-line);background:var(--hm-soft)}
  `;

  function mount() {
    if ($('#hm-panel')) return;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    let btn = document.getElementById('hanbiroMatchBtn');
    if (!btn) {
      btn = document.createElement('button'); btn.id = 'hm-btn'; btn.textContent = '한비로 지결서 매칭';
      document.body.appendChild(btn);
    }
    btn.addEventListener('click', open);
    const p = document.createElement('div'); p.id = 'hm-panel';
    p.innerHTML = `
      <header><b>한비로 지결서 매칭</b><button id="hm-gear" title="설정">⚙</button><button id="hm-x" title="닫기">✕</button></header>
      <div class="hm-set" id="hm-set" style="display:none">
        <div style="font-size:12px;color:var(--hm-mut)">Apps Script 웹앱 URL과 키 (setupKey 실행 로그에 나온 값)</div>
        <input id="hm-url" placeholder="https://script.google.com/macros/s/.../exec">
        <input id="hm-key" placeholder="키">
        <div><button class="pri" id="hm-save">저장</button> <button id="hm-test">연결 확인</button> <span id="hm-test-r" style="font-size:12px"></span></div>
      </div>
      <div id="hm-top"><input id="hm-site" list="hm-sites" placeholder="발전소명 (일자별 기록 G열 이름)"><datalist id="hm-sites"></datalist><button id="hm-pagesite" title="왼쪽 화면에서 선택한 발전소 가져오기">← 화면</button><button class="pri" id="hm-run">${LBL_RUN}</button><button id="hm-settle" title="이 발전소 손익정산 완료 표시">정산완료</button></div>
      <div id="hm-opt"><input id="hm-kw" placeholder="검색어 (비우면 발전소명 · 쉼표로 여러 개)" title="발전소명과 다른 이름으로 찾고 싶을 때 입력. 매칭 기준은 위 발전소명 그대로입니다."><span class="hm-seg" id="hm-scope"></span><div class="hm-hint" id="hm-scope-hint"></div></div>
      <div id="hm-body"><div class="m" style="color:var(--hm-mut)">발전소를 고르고 [① 검색]을 누르세요. 찾은 결의서 중 검토할 것을 고른 뒤 [② 선택한 것만 검토]를 누릅니다. 한비로가 로그인된 크롬 탭이 있어야 합니다.</div></div>
      <div id="hm-foot"><span id="hm-cnt">선택 0건</span><button class="pri" id="hm-apply" disabled>선택한 것 반영</button></div>`;
    document.body.appendChild(p);
    $('#hm-x').onclick = close;
    // 왼쪽 가장자리 끌어서 폭 조절 (화면 본문은 그만큼 왼쪽으로 밀림)
    const grip = document.createElement('div'); grip.id = 'hm-grip'; grip.title = '끌어서 폭 조절'; p.appendChild(grip);
    grip.addEventListener('mousedown', e => {
      e.preventDefault(); grip.classList.add('drag');
      const mv = ev => setW(window.innerWidth - ev.clientX);
      const up = () => { grip.classList.remove('drag'); document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); store.set(LS_W, String(curW)); };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    });
    setW(Number(store.get(LS_W)) || 480);
    $('#hm-pagesite').onclick = () => { const v = pageSite(); if (v) $('#hm-site').value = v; };
    $('#hm-gear').onclick = () => { const s = $('#hm-set'); s.style.display = s.style.display === 'none' ? 'grid' : 'none'; };
    $('#hm-url').value = store.get(LS_URL); $('#hm-key').value = store.get(LS_KEY);
    $('#hm-save').onclick = () => {
      store.set(LS_URL, $('#hm-url').value.trim()); store.set(LS_KEY, $('#hm-key').value.trim());
      $('#hm-test-r').textContent = '저장됨'; loadSites();
    };
    $('#hm-test').onclick = async () => {
      const r = $('#hm-test-r'); r.textContent = '확인 중…';
      try { await gs('ping'); r.textContent = '시트 ✔'; } catch (e) { r.textContent = '시트 ✖ ' + e.message; return; }
      try { await ext({ action: 'ping' }, 10000); r.textContent += ' / 확장 ✔'; } catch (e) { r.textContent += ' / 확장 ✖ ' + e.message; }
    };
    $('#hm-run').onclick = () => { if (RUN) stopMatch(); else runMatch($('#hm-site').value.trim()); };
    {
      const paintScope = () => {
        const cur = getScope();
        $('#hm-scope').innerHTML = Object.keys(SCOPES).map(k => `<button type="button" data-sc="${k}" class="${k === cur ? 'on' : ''}">${SCOPES[k]}</button>`).join('');
        $('#hm-scope-hint').textContent = SCOPE_HINT[cur];
        $('#hm-scope').querySelectorAll('button').forEach(b => b.onclick = () => { store.set(LS_SCOPE, b.dataset.sc); paintScope(); });
      };
      paintScope();
      const kw = $('#hm-kw');
      kw.addEventListener('input', () => { kw.dataset.site = $('#hm-site').value.trim(); });
      kw.addEventListener('keydown', e => { if (e.key === 'Enter' && !RUN) runMatch($('#hm-site').value.trim()); });
    }
    const syncSettle = () => {
      const b = $('#hm-settle'); if (!b) return;
      const n = $('#hm-site').value.trim(), on = !!n && SETTLED.has(n);
      b.textContent = on ? '✓ 정산완료' : '정산완료'; b.classList.toggle('hm-settled', on);
      b.title = on ? SETTLED.all()[n] + ' 완료 — 누르면 취소' : '이 발전소 손익정산 완료 표시';
    };
    $('#hm-settle').onclick = () => {
      const n = $('#hm-site').value.trim(); if (!n) return;
      if (SETTLED.has(n)) { if (!confirm(n + ' 정산완료를 취소할까요?')) return; SETTLED.set(n, false); }
      else SETTLED.set(n, true);
      syncSettle();
    };
    $('#hm-site').addEventListener('input', syncSettle); $('#hm-site').addEventListener('change', syncSettle);
    setInterval(syncSettle, 1000); syncSettle();
    $('#hm-site').addEventListener('keydown', e => { if (e.key === 'Enter' && !RUN) runMatch($('#hm-site').value.trim()); });
    $('#hm-apply').onclick = applySelected;
    if (!store.get(LS_URL) || !store.get(LS_KEY)) $('#hm-set').style.display = 'grid';
  }

  let curW = 480, lastPageSite = '', watch = null;
  function setW(w) {
    curW = Math.max(340, Math.min(Math.round(w), Math.floor(window.innerWidth * 0.7)));
    document.documentElement.style.setProperty('--hm-w', curW + 'px');
  }
  // 왼쪽 화면(현장별 자금현황)의 '발전소 선택' 값
  function pageSite() {
    const el = document.getElementById('siteInput');
    // 표시 이름을 바꾼 발전소(예: 명성이앤지(개인))는 원래 이름(data-real)으로 찾음
    return (el && ((el.dataset && el.dataset.real) || el.value).trim()) || window.HSEF_currentSite || '';
  }
  function open() {
    mount();
    $('#hm-panel').classList.add('on');
    document.documentElement.classList.add('hm-open');
    lastPageSite = pageSite();
    if (lastPageSite && !$('#hm-site').value) $('#hm-site').value = lastPageSite;
    // 사이드바를 연 채로 왼쪽에서 발전소를 바꾸면 따라 바뀜
    clearInterval(watch);
    watch = setInterval(() => {
      const v = pageSite();
      if (v && v !== lastPageSite) { lastPageSite = v; if (!RUN) $('#hm-site').value = v; }
    }, 800);
    loadSites();
  }
  function close() {
    $('#hm-panel').classList.remove('on');
    document.documentElement.classList.remove('hm-open');
    clearInterval(watch);
  }

  let SITES = [], ALIASES = [];
  async function loadSites() {
    if (SITES.length) return;
    try {
      const d = await gs('sites');
      SITES = d.sites || []; ALIASES = d.aliases || [];
      $('#hm-sites').innerHTML = SITES.map(s => `<option value="${esc(s)}">`).join('');
    } catch (e) { /* 설정 전이면 조용히 */ }
  }

  /* ===================== 결의서 해석 ===================== */
  // G열 이름 → 그 현장을 가리키는 이름 목록
  function namesOf(site) {
    const out = new Set([site]);
    ALIASES.forEach(a => { if (a.site === site) out.add(a.alias); });
    const m = /^(.+?)(\d+)~(\d+)호$/.exec(site);            // 김씨1~6호 → 김씨1-6호, 김씨 1~6호
    if (m) { out.add(m[1] + m[2] + '-' + m[3] + '호'); out.add(m[1] + ' ' + m[2] + '~' + m[3] + '호'); }
    return [...out].filter(n => n.length >= 2 || n === site);
  }
  // 글자 안에서 이름 찾기 (한 글자 이름은 앞뒤가 한글이 아닐 때만)
  // strict: 다른 현장 찾을 때 — 앞이 한글이면 안 됨(김지현→지현 X), 뒤가 한글이면 태양광·발전소·호만 허용(태양광→태양 X)
  function findName(text, name, strict) {
    if (strict) {
      const re = new RegExp('(^|[^가-힣])' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=[^가-힣]|태양광|발전소|호|$)');
      const m = re.exec(text); return m ? m.index + m[1].length : -1;
    }
    if (name.length >= 2) return text.indexOf(name);
    const re = new RegExp('(^|[^가-힣])' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=[^가-힣]|태양광|$)');
    const m = re.exec(text); return m ? m.index + m[1].length : -1;
  }
  function sitesIn(text, target) {
    const hits = [];
    const all = new Set(SITES);
    ALIASES.forEach(a => all.add(a.site));
    all.forEach(site => {
      let best = -1;
      namesOf(site).forEach(n => { const i = findName(text, n, site !== target); if (i >= 0 && (best < 0 || i < best)) best = i; });
      if (best >= 0) hits.push({ site, idx: best });
    });
    // 긴 이름에 포함되는 짧은 이름 제거 (예: '경도'가 '경도외'에, '한빛'이 '한빛1~3호'에)
    return hits.filter(h => !hits.some(o => o !== h && o.site.length > h.site.length && o.site.indexOf(h.site) >= 0 && Math.abs(o.idx - h.idx) < 3))
      .sort((a, b) => a.idx - b.idx);
  }
  function amountsIn(seg) {
    return (seg.match(/\d{1,3}(?:,\d{3})+/g) || []).map(money).filter(n => n >= 1000);
  }
  function shortTitle(title, names) {
    let t = title.replace(/지급의 ?건|납부의 ?건|결제의 ?건|지출결의서|의 ?건|지급|\(VAT ?포함\)/g, ' ');
    t = t.replace(/태양광발전소|태양광/g, ' ');
    names.forEach(n => { if (n.length >= 2) t = t.split(n).join(' '); });
    return t.replace(/[,_()·]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function parseDoc(info, doc, target) {
    const body = doc.body || '';
    const all = (doc.title || info.title) + '\n' + body;
    const d = {
      id: info.id, title: info.title || doc.title, docNo: info.docNo,
      drafted: yymmdd(info.drafted), completed: '',
      line: info.line, current: info.current,
      approved: !info.current,                                  // 현재 결재자가 없으면 결재 완료
      card: /카드결제|법인카드/.test(all),
      usd: /US\$\s*[\d,.]+/.test(body) ? (body.match(/US\$\s*([\d,.]+)/) || [])[1] : '',
      total: money((body.match(/지급요청금액\s*₩?\s*([\d,]+)/) || body.match(/지출결의액\s*₩?\s*([\d,]+)/) || body.match(/합계금액\s*([\d,]+)/) || [])[1]),
      vendor: ((body.match(/거\s*래\s*처[ \t]*(\S.*?)\s*지급\s*방법/) || [])[1] ||
        // '연번 내역 지출일 금액 거래처 지급방법' 표 형식
        (body.match(/\n\s*\d+\s+.+?\s+\d{4}[-.]\s?\d{1,2}[-.]\s?\d{1,2}\.?\s+[\d,]+\s+(.+?)\s+(?:계좌이체|카드|현금|자동이체)/) || [])[1] || '').replace(/\s+/g, ' ').trim(),
      attachments: doc.attachments || [], comments: doc.comments || '',
      sites: [], shares: {}, share: null, bundle: false, bundleOK: false, needAttach: false,
    };
    // 지급일 = 마지막 결재자(이도훈) 승인일 — 결의서 화면의 '기안 09/15 승인 09/15 승인 11/17' 중 마지막
    // 결의서 화면 머리(기안일·승인 도장)는 제목이 목록과 같을 때만 믿음 (화면 전환이 늦으면 앞 결의서 것이 남아 있을 수 있음)
    const nz = x => (x || '').replace(/\s+/g, '');
    const hd = doc.header && nz(doc.title) === nz(info.title) ? doc.header : '';
    const dm = /기안일\s*(\d\d)\/(\d\d)\/(\d\d)/.exec(hd);
    if (dm) d.drafted = '20' + dm[1] + '-' + dm[2] + '-' + dm[3];
    const stamps = [...hd.matchAll(/(?:승인|전결|결재|대결)\s*(\d\d)\/(\d\d)/g)];
    if (d.approved && stamps.length && dm) {
      const last = stamps[stamps.length - 1];
      let yy = 2000 + Number(dm[1]);
      if (Number(last[1]) < Number(dm[2])) yy += 1;            // 12월 기안 → 1월 승인
      d.completed = yy + '-' + last[1] + '-' + last[2];
    } else if (d.approved) {
      // 화면에서 못 읽으면 목록 날짜 중 늦은 쪽
      const a = yymmdd(info.drafted), b = yymmdd(info.completed);
      d.completed = a > b ? a : b;
    }
    const found = sitesIn(all, target);
    d.sites = found.map(f => f.site);
    if (!d.sites.includes(target)) d.sites.unshift(target);
    // 결의서 제목에 이 현장만 있으면(다른 현장·'외 n건'·쉼표 나열 없음) 한 현장 건으로 봄
    const ttl = d.title || '';
    const tSites = sitesIn(ttl, target).map(f => f.site);
    const titleSingle = tSites.includes(target) && tSites.length === 1 && !/외\s?\d+\s?건|[,，·]/.test(ttl);
    if (titleSingle) d.sites = [target];
    d.titleHasTarget = tSites.includes(target);
    // 거래처 이름이 발전소 이름과 같은 경우(예: 지안 구조검토)는 발전소로 보지 않음
    const vend = ((body.match(/거\s*래\s*처[ \t]*(\S.*?)\s*지급\s*방법/) || [])[1] || '').replace(/\s+/g, '');
    d.titleOther = tSites.filter(x => x !== target && !(vend && (vend.indexOf(x) >= 0 || x.indexOf(vend) >= 0)));
    // 다른 현장 이름을 못 알아봐도 '○○ 외 n건'이나 쉼표로 나열된 목록이면 묶음으로 봄
    const listHint = /외\s?\d+\s?건/.test(all) || namesOf(target).some(n => n.length >= 1 &&
      new RegExp('[,，·]\\s*' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![가-힣])|(^|[^가-힣])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[,，·]').test(all));
    d.bundle = !titleSingle && (d.sites.length > 1 || listHint);
    if (!d.bundle) { d.share = d.total; d.shares[target] = d.total; return d; }
    // 현장별 금액: 본문에 나오는 모든 현장 이름 위치를 잡고, 이름 ~ 다음 이름(또는 '합 계') 사이에서
    // (공급가액, VAT포함) 짝을 찾아 VAT포함 금액을 씀. 짝이 없으면 바로 뒤 금액 하나만 있을 때 그 금액.
    const occ = [];
    const allSites = new Set(SITES); ALIASES.forEach(a => allSites.add(a.site));
    allSites.forEach(site => namesOf(site).forEach(n => {
      if (n.length < 2 && n !== site) return;
      let from = 0, i;
      while ((i = findName(body.slice(from), n, site !== target)) >= 0) { occ.push({ site, idx: from + i, len: n.length }); from += i + n.length; }
    }));
    occ.sort((a, b) => a.idx - b.idx || b.len - a.len);
    const stops = []; let mm; const reStop = /합\s?계|합계금액|첨부서류|비\s?고/g;
    while ((mm = reStop.exec(body))) stops.push(mm.index);
    occ.forEach((o, i) => {
      if (d.shares[o.site]) return;
      let end = Math.min(body.length, o.idx + 200);
      for (let j = i + 1; j < occ.length; j++) if (occ[j].idx > o.idx + o.len - 1 && occ[j].site !== o.site) { end = Math.min(end, occ[j].idx); break; }
      stops.forEach(sp => { if (sp > o.idx && sp < end) end = sp; });
      const am = amountsIn(body.slice(o.idx + o.len, end)).filter(a => !d.total || a < d.total);
      for (let k = 0; k + 1 < am.length; k++) {
        if (Math.abs(am[k + 1] - Math.round(am[k] * 1.1)) <= 10) { d.shares[o.site] = am[k + 1]; return; }
      }
      if (am.length === 1 && end - o.idx < 80) d.shares[o.site] = am[0];
    });
    d.share = d.shares[target] != null ? d.shares[target] : null;
    const sum = d.sites.reduce((s, x) => s + (d.shares[x] || 0), 0);
    d.bundleOK = d.sites.every(x => d.shares[x]) && d.total > 0 && sum === d.total;
    d.needAttach = !d.bundleOK;
    return d;
  }

  /* ===================== 매칭 ===================== */
  let STATE = null;
  let SEL = null;                                   // 검색 결과 목록 + 체크 상태 (1단계 결과)
  const LBL_RUN = '① 검색';
  const LS_SCOPE = 'hm.scope';
  const SCOPES = { tb: '제목+본문', title: '제목만', body: '본문만', all: '전체' };
  const SCOPE_HINT = {
    tb: '한비로 상세검색의 제목 칸·본문 칸으로 찾습니다. 기안자 이름은 검색에서 빠집니다. (권장)',
    title: '제목에 검색어가 있는 결의서만. 가장 깔끔하지만 제목에 현장명이 없는 묶음 결의서는 못 찾습니다.',
    body: '본문에 검색어가 있는 결의서만. 기안자 이름은 빠집니다.',
    all: '한비로 빠른검색 그대로. 기안자 이름까지 검색돼 같은 이름의 기안자 결의서가 섞입니다.'
  };
  const SC_LABEL = { title: '제목', body: '본문', all: '전체' };
  const getScope = () => (SCOPES[store.get(LS_SCOPE)] ? store.get(LS_SCOPE) : 'tb');
  const splitKw = v => [...new Set(String(v || '').split(/[,，\n]/).map(x => x.trim()).filter(Boolean))];

  function log(msg) { const el = $('#hm-log'); if (el) { el.textContent += msg + '\n'; el.scrollTop = 1e9; } }

  // 검색 중단: 한비로에서 이미 시작한 한 동작(검색 한 번 / 결의서 4건)은 끝난 뒤에 멈춤
  function stopMatch() {
    if (!RUN || RUN.stop) return;
    RUN.stop = true;
    const b = $('#hm-run'); if (b) { b.textContent = '중단 중…'; b.disabled = true; }
    log('⏹ 중단 요청 — 진행 중인 한비로 동작이 끝나면 멈춥니다…');
  }

  // 1단계: 한비로에서 결의서를 찾아 목록만 보여줌 (아직 읽지 않음)
  async function runMatch(site) {
    if (RUN) return;
    if (!site) return alert('발전소명을 넣어 주세요');
    mount();
    const run = RUN = { stop: false };
    const chk = () => { if (run.stop) throw new Error('STOP'); };
    const body = $('#hm-body');
    body.innerHTML = '<div class="hm-log" id="hm-log"></div>';
    $('#hm-apply').disabled = true; $('#hm-cnt').textContent = '선택 0건';
    { const b = $('#hm-run'); b.disabled = false; b.textContent = '⏹ 중단'; }
    try {
      await loadSites();
      const names = namesOf(site);
      const scope = getScope();
      const kwBox = $('#hm-kw');
      let custom = splitKw(kwBox.value);
      if (custom.length && kwBox.dataset.site && kwBox.dataset.site !== site) {
        log('발전소가 바뀌어서 이전 검색어(' + custom.join(', ') + ')는 쓰지 않습니다');
        kwBox.value = ''; custom = [];
      }
      // 검색어: 직접 입력했으면 그것만, 아니면 발전소명 + 별칭(2글자 이상, 최대 3개)
      const kws = custom.length
        ? custom.map(k => ({ k, pages: 5 }))
        : [{ k: site.length <= 1 ? site + ' 태양광발전소' : site, pages: site.length <= 1 ? 15 : 5 }]
            .concat(names.filter(n => n !== site && n.length >= 2).slice(0, 3).map(n => ({ k: n, pages: 3 })));
      const scs = scope === 'tb' ? ['title', 'body'] : [scope];
      log('검색 범위: ' + SCOPES[scope] + (custom.length ? ' · 검색어: ' + custom.join(', ') : ''));
      const found = new Map();
      let nth = 0;
      for (const { k, pages } of kws) for (const sc of scs) {
        chk();
        log('한비로에서 ' + SC_LABEL[sc] + ' "' + k + '" 검색 중…');
        try {
          const r = await ext({ action: 'search', keyword: k, maxPages: pages, scope: sc });
          chk();
          const docs = r.docs || [];
          log('  → ' + (r.total || docs.length) + '건 / 목록 ' + docs.length + '건');
          docs.forEach(x => { if (!found.has(String(x.id))) found.set(String(x.id), x); });
        } catch (e) {
          if (e && e.message === 'STOP') throw e;
          if (nth === 0) throw e;                          // 첫 검색이 안 되면 중단, 나머지(별칭 등)는 건너뜀
          log('  검색 실패: ' + k + ' — ' + e.message);
        }
        nth++;
      }
      let list = [...found.values()];
      if (site.length <= 1 && !custom.length) list = list.filter(x => new RegExp('^' + site + '([ _]|태양광)').test(x.title));
      list.sort((a, b) => String(b.completed || b.drafted || '').localeCompare(String(a.completed || a.drafted || '')));
      log('찾은 결의서 ' + list.length + '건');
      SEL = { site, names, custom: custom.length > 0, scope, list, checked: new Set(list.map(x => String(x.id))), logTxt: '' };
      showPick();
    } catch (e) {
      if (e && e.message === 'STOP') log('⏹ 검색을 중단했습니다.');
      else log('✖ ' + e.message);
    } finally {
      RUN = null;
      const b = $('#hm-run'); if (b) { b.disabled = false; b.textContent = LBL_RUN; }
    }
  }

  // 찾은 결의서 목록 (체크한 것만 검토)
  function showPick() {
    if (!SEL) return;
    const body = $('#hm-body');
    const logEl = $('#hm-log');
    if (logEl) SEL.logTxt = logEl.textContent;
    const { site, names, list, checked } = SEL;
    const titleHit = d => names.concat(SEL.custom ? splitKw($('#hm-kw').value) : []).some(n => String(d.title || '').includes(n));
    const meta = d => [d.completed ? '완료 ' + d.completed : '', d.drafted ? '기안 ' + d.drafted : '', d.current ? esc(d.current) : '', d.docNo ? esc(d.docNo) : ''].filter(Boolean).join(' · ');
    let h = '<div class="hm-pickbar"><span class="cnt" id="hm-pcnt"></span><button id="hm-pall">전체 선택</button><button id="hm-pnone">전체 해제</button>' +
      '<button id="hm-ptitle" title="제목에 검색어가 있는 것만 선택">제목에 있는 것만</button>' +
      '<button class="pri" id="hm-review">② 선택한 것만 검토</button></div>';
    if (!list.length) {
      h += '<div class="hm-warnbar">검색 결과가 없습니다. 검색 범위를 바꾸거나 검색어를 직접 넣어 다시 찾아 보세요.</div>';
    }
    h += list.map(d => {
      const id = String(d.id), hit = titleHit(d);
      return `<div class="hm-pick${checked.has(id) ? '' : ' off'}" data-pid="${esc(id)}"><label><input type="checkbox" data-pk="${esc(id)}"${checked.has(id) ? ' checked' : ''}>
        <span><span class="t">${esc(d.title || '(제목 없음)')}</span>${hit ? '' : ' <span class="hm-tag hm-o">제목엔 없음 · 본문에서 찾음</span>'}
        <div class="m">${meta(d)}</div></span></label></div>`;
    }).join('');
    h += `<details class="hm-logd"><summary>진행 기록</summary><div class="hm-log" id="hm-log">${esc(SEL.logTxt)}</div></details>`;
    body.innerHTML = h;
    const upd = () => {
      const n = checked.size;
      $('#hm-pcnt').textContent = '선택 ' + n + ' / ' + list.length + '건' + (n > MAX_READ ? ' (한 번에 최근 ' + MAX_READ + '건까지만 읽음)' : '');
      $('#hm-review').disabled = n === 0;
      $('#hm-cnt').textContent = '선택 ' + n + ' / ' + list.length + '건 (검토 전)';
      body.querySelectorAll('.hm-pick').forEach(el => el.classList.toggle('off', !checked.has(el.dataset.pid)));
    };
    body.querySelectorAll('input[data-pk]').forEach(cb => cb.addEventListener('change', () => { cb.checked ? checked.add(cb.dataset.pk) : checked.delete(cb.dataset.pk); upd(); }));
    const setAll = fn => { body.querySelectorAll('input[data-pk]').forEach(cb => { cb.checked = fn(cb.dataset.pk); cb.checked ? checked.add(cb.dataset.pk) : checked.delete(cb.dataset.pk); }); upd(); };
    $('#hm-pall').onclick = () => setAll(() => true);
    $('#hm-pnone').onclick = () => setAll(() => false);
    $('#hm-ptitle').onclick = () => setAll(pk => titleHit(list.find(d => String(d.id) === pk)));
    $('#hm-review').onclick = runReview;
    $('#hm-apply').disabled = true;
    upd();
  }

  // 2단계: 체크한 결의서만 읽고 일자별 기록과 대조
  async function runReview() {
    if (RUN || !SEL) return;
    const picked = SEL.list.filter(x => SEL.checked.has(String(x.id)));
    if (!picked.length) return;
    const { site, names } = SEL;
    const partial = { n: picked.length, total: SEL.list.length };
    const run = RUN = { stop: false };
    const chk = () => { if (run.stop) throw new Error('STOP'); };
    const body = $('#hm-body');
    const prev = SEL.logTxt || '';
    body.innerHTML = '<div class="hm-log" id="hm-log"></div>';
    $('#hm-log').textContent = prev ? prev + (prev.endsWith('\n') ? '' : '\n') : '';
    $('#hm-apply').disabled = true;
    { const b = $('#hm-run'); b.disabled = false; b.textContent = '⏹ 중단'; }
    try {
      let list = picked;
      if (list.length > MAX_READ) { log('선택한 결의서가 ' + list.length + '건이라 최근 ' + MAX_READ + '건만 읽습니다'); list = list.slice(0, MAX_READ); }
      // 2) 결의서 읽기
      log('결의서 ' + list.length + '건 읽는 중… (한비로 탭 화면이 바뀝니다)');
      // 4건씩 나눠 읽으면서 사이사이 중단 여부를 확인 (한 번에 다 읽으면 중간에 멈출 수 없음)
      const docs = [];
      const allIds = list.map(x => x.id);
      for (let i = 0; i < allIds.length; i += 4) {
        chk();
        const part = await ext({ action: 'readDocs', ids: allIds.slice(i, i + 4) }, 180000);
        docs.push(...part);
        if (allIds.length > 4) log('  … ' + Math.min(i + 4, allIds.length) + ' / ' + allIds.length + '건 읽음');
      }
      const bad = (doc, i) => !doc.error && (!/[\d,]{5,}/.test(doc.body || '') || !/지급요청금액|지출결의액|합계금액|합\s?계/.test(doc.body || '') ||
        docs.some((o, j) => j !== i && o.body && o.body === doc.body));
      for (let round = 0; round < 2; round++) {
        const redo = docs.map((doc, i) => bad(doc, i) ? i : -1).filter(i => i >= 0);
        if (!redo.length) break;
        log('제대로 못 읽은 결의서 ' + redo.length + '건 다시 읽는 중…');
        for (const i of redo) {
          chk();
          try { const [again] = await ext({ action: 'readDocs', ids: [list[i].id] }, 60000); if (again && again.body) docs[i] = again; } catch (e) {}
        }
      }
      let parsed = docs.map((doc, i) => {
        if (doc.error) return null;
        const p = parseDoc(list[i], doc, site);
        p.bodyExcerpt = (doc.body || '').slice(0, 1500);      // AI 검토에 보낼 본문 일부
        return p;
      }).filter(Boolean);
      // 본문에 이 현장이 실제로 없으면(전문검색 잡음) 제외 — 검색어를 직접 넣은 경우엔 사용자가 고른 대로 둠
      if (!SEL.custom) parsed = parsed.filter(d => sitesIn(d.title + '\n' + (docs.find(x => x.id === d.id) || {}).body, site).some(h => h.site === site));
      log('이 현장 결의서 ' + parsed.length + '건');
      // 3) 시트 읽기
      const amounts = [];
      parsed.forEach(d => { if (d.total) amounts.push(d.total); Object.values(d.shares).forEach(a => amounts.push(a)); });
      chk();
      log('일자별 기록·계산서 읽는 중…');
      const sd = await gs('siteData', { site, names, amounts });
      chk();
      // 4) 대조
      const res = match(site, names, parsed, sd);
      // 5) 실제 지급 확인 (빠진 건만)
      const qs = res.items.filter(it => it.kind === 'missing').map(it => ({ id: it.key, amount: it.amount, keywords: [site].concat(names).concat(it.doc.vendor ? [it.doc.vendor.split(' ')[0]] : []) }));
      if (qs.length) {
        log('전체일정표에서 실제 지급 확인 중…');
        try {
          const pc = await gs('paidCheck', { queries: qs });
          (pc.results || []).forEach(r => {
            const it = res.items.find(x => x.key === r.id); if (!it) return;
            it.paid = r.hits; it.checked = r.hits.length > 0;
            // 일자는 이도훈 승인일 그대로 둠 (지출희망일·일정표 날짜로 바꾸지 않음)
          });
          if (pc.unavailable) log('전체일정표 _검색인덱스 탭이 없어 지급 확인을 건너뜁니다');
        } catch (e) { log('지급 확인 실패: ' + e.message); }
      }
      chk();
      STATE = { site, names, docs: parsed, sd, res, partial };
      render();
    } catch (e) {
      if (e && e.message === 'STOP') log('⏹ 검토를 중단했습니다. 결과는 반영되지 않았습니다.');
      else log('✖ ' + e.message);
      showPick();                                          // 목록으로 돌아가 다시 고를 수 있게
    } finally {
      RUN = null;
      const b = $('#hm-run'); if (b) { b.disabled = false; b.textContent = LBL_RUN; }
    }
  }

  function guessDate(hit, doc) {
    if (hit) {
      let m = /(20\d\d)[-.\/]\s?(\d{1,2})[-.\/]\s?(\d{1,2})/.exec(hit);
      if (m) return m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0');
      m = /(\d{1,2})월\s?(\d{1,2})일/.exec(hit);
      if (m) return (doc.completed || doc.drafted || '2026').slice(0, 4) + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0');
    }
    return doc.completed || doc.drafted;
  }

  function match(site, names, docs, sd) {
    const rows = sd.rows || [];
    const used = new Set();
    const items = [];
    const hasName = r => names.some(n => findName(r.memo, n) >= 0);
    const add = it => { it.key = 'k' + items.length; items.push(it); return it; };

    docs.forEach(d => {
      const base = { doc: d };
      // 제목에 다른 발전소만 있고 이 현장은 없음 → 현장명 잘못 썼거나 참조 잘못 걸림
      if (!d.titleHasTarget && d.titleOther.length) return add(Object.assign(base, { kind: 'check', amount: d.total }));
      if (d.card) return add(Object.assign(base, { kind: 'card', amount: d.share || d.total }));
      if (!d.approved) return add(Object.assign(base, { kind: 'pending', amount: d.share || d.total }));
      if (d.usd && !d.total) return add(Object.assign(base, { kind: 'usd', amount: 0 }));
      const when = d.completed || d.drafted;
      const gap = r => days(r.date, when);                                   // 결의서 날짜와 줄 날짜 차이(일)
      const nearest = list => list.slice().sort((a, b) => (gap(a) || 0) - (gap(b) || 0))[0];   // 날짜가 가장 가까운 줄
      const amt = d.share;
      if (amt) {
        const cand = rows.filter(r => !used.has(r.row) && r.inout !== '입금' && r.amount === amt);
        // 금액·현장이 같아도 날짜가 너무 멀면 다른 건 (날짜 없는 줄은 예전처럼 통과)
        const okRow = nearest(cand.filter(r => r.site === site && !(gap(r) > OK_WINDOW)));
        if (okRow) { used.add(okRow.row); return add(Object.assign(base, { kind: 'ok', amount: amt, row: okRow })); }
        // 적요에 현장명이 있어도 날짜가 가까워야 같은 건
        const named = nearest(cand.filter(r => hasName(r) && gap(r) <= DATE_WINDOW));
        if (named) { used.add(named.row); return add(Object.assign(base, { kind: 'setG', amount: amt, row: named, checked: true })); }
        const near = nearest(cand.filter(r => (r.site === 'X' || r.site === 'x' || !r.site) && gap(r) <= DATE_WINDOW));
        if (near) { used.add(near.row); return add(Object.assign(base, { kind: 'setG', amount: amt, row: near, checked: false, weak: true })); }
      }
      if (d.bundle) {
        // 묶음: 합계가 같고 + 날짜가 가깝고 + G열이 비었거나 X이거나 이 결의서에 적힌 현장일 때만 같은 줄로 봄
        // (G열이 다른 현장으로 이미 지정된 줄은 금액이 같아도 다른 지출)
        const bRow = nearest(rows.filter(r => !used.has(r.row) && r.inout !== '입금' && r.amount === d.total
          && gap(r) <= DATE_WINDOW
          && (!r.site || r.site === 'X' || r.site === 'x' || r.site === site || (d.sites || []).includes(r.site))));
        if (bRow) {
          used.add(bRow.row);
          const parts = d.sites.map(s => ({ site: s, amount: d.shares[s] || 0 }));
          return add(Object.assign(base, { kind: 'split', amount: d.total, row: bRow, parts, checked: d.bundleOK }));
        }
      }
      if (amt) return add(Object.assign(base, { kind: 'missing', amount: amt, amountEdit: amt, siteName: site, memo: memoFor(site, d), date: d.completed || d.drafted, checked: false }));
      // 묶음인데 이 현장 금액을 모름 + 일자별 기록에도 없음
      return add(Object.assign(base, { kind: 'missingBundle', amount: 0, date: d.completed || d.drafted,
        parts: d.sites.map(s => ({ site: s, amount: d.shares[s] || 0 })), checked: false }));
    });

    // 결의서와 안 맞은 이 현장 지출 줄
    const orphan = rows.filter(r => r.site === site && r.inout !== '입금' && !used.has(r.row));
    // 같은 현장·같은 금액 두 줄 이상 → 중복 의심
    const dup = [];
    const bySig = {};
    rows.filter(r => r.site === site && r.inout !== '입금').forEach(r => { const k = r.amount; (bySig[k] = bySig[k] || []).push(r); });
    const stage = r => ((r.memo || '').match(/계약금|선급금|중도금|기성|잔금|1차|2차|3차/) || [''])[0];
    Object.values(bySig).forEach(g => {
      if (g.length < 2 || g[0].amount < 100000) return;
      if (g.every(r => used.has(r.row))) return;                       // 줄마다 각자 결의서가 있음 → 중복 아님
      if (new Set(g.map(stage)).size === g.length && g.every(stage)) return; // 계약금/잔금처럼 단계가 다 다름
      dup.push(g);
    });

    const inc = rows.filter(r => r.site === site && r.inout === '입금').reduce((s, r) => s + r.amount, 0);
    const exp = rows.filter(r => r.site === site && r.inout !== '입금').reduce((s, r) => s + r.amount, 0);
    const inv = (sd.invoices || []).reduce((s, r) => s + (r.amount || 0), 0);
    return { items, orphan, dup, inc, exp, inv };
  }

  /* ===================== 결과 그리기 ===================== */
  const KIND = {
    missing: ['입력 누락', 'hm-r'], missingBundle: ['입력 누락 · 금액 확인', 'hm-r'], check: ['확인 필요', 'hm-o'],
    setG: ['발전소명 수정', 'hm-o'], split: ['묶음 나누기', 'hm-o'],
    ok: ['일치', 'hm-g'], pending: ['미승인', 'hm-n'], card: ['카드', 'hm-n'], usd: ['외화', 'hm-n'],
  };
  const sd6 = s => (s || '').slice(2);   // 2026-10-08 → 26-10-08

  function docLink(d, text) {
    return `<a href="${HANBIRO_DOC(d.id)}" target="_blank" rel="noopener">${esc(text || d.title)}</a>`;
  }
  // 결재선: 김지현 → 이도훈 ✓ 2025-11-26 완료 / 이도훈 대기
  function apprText(d) {
    const line = (d.line || []).filter(Boolean);
    if (!d.approved) return `${esc(line.join(' → '))}${line.length ? ' · ' : ''}<b>${esc(d.current)} 대기</b> <span class="hm-tag hm-n">미승인</span>`;
    return `${esc(line.join(' → '))} ✓ &nbsp;${esc(d.completed || d.drafted)} 완료`;
  }
  function siteText(it) {
    const d = it.doc;
    if (it.kind === 'check') return `<b>${esc(d.titleOther.join(', '))}</b> <span class="hm-tag hm-o">제목 ≠ ${esc(STATE.site)}</span>`;
    if (d.titleHasTarget) return `${esc(STATE.site)} <span class="hm-tag hm-g">제목 일치</span>`;
    if (d.bundle) return `${esc(d.sites.join(', '))} <span class="hm-tag hm-n">${d.sites.length}현장 묶음 · 제목에 발전소 없음</span>`;
    return `${esc(STATE.site)} <span class="hm-tag hm-n">본문 기준</span>`;
  }

  function render() {
    const { site, res } = STATE;
    const body = $('#hm-body');
    const logTxt = $('#hm-log') ? $('#hm-log').textContent : '';
    const notes = ALIASES.filter(a => a.site === site && a.note).map(a => a.note);
    const cnt = k => res.items.filter(i => k.includes(i.kind)).length;
    const nDocs = res.items.length;
    let h = '';
    if (notes.length) h += `<div class="hm-warnbar">⚠ ${esc([...new Set(notes)].join(' / '))}</div>`;
    h += `<div class="hm-tiles">
      <div class="hm-tile"><b>${nDocs}</b><span>결의서</span></div>
      <div class="hm-tile ok"><b>${cnt(['ok'])}</b><span>일치</span></div>
      <div class="hm-tile bad"><b>${cnt(['missing', 'missingBundle', 'setG', 'split'])}</b><span>입력·수정</span></div>
      <div class="hm-tile warn"><b>${cnt(['check'])}</b><span>확인 필요</span></div>
      <div class="hm-tile"><b>${cnt(['pending', 'card', 'usd'])}</b><span>미승인 등</span></div></div>`;
    if (SEL) {
      const pt = STATE.partial;
      h += `<div class="hm-pickbar" style="position:static;margin:0 0 8px"><button id="hm-back">← 결의서 목록으로</button>` +
        `<span class="cnt">${pt ? '목록 ' + pt.total + '건 중 ' + pt.n + '건 검토' : ''}</span></div>`;
      if (pt && pt.n < pt.total) h += `<div class="hm-warnbar">목록 ${pt.total}건 중 ${pt.n}건만 검토했습니다. 아래 <b>'결의서를 못 찾은 지출'</b>은 고르지 않은 결의서와 짝일 수 있으니 참고만 하세요.</div>`;
    }
    h += `<div id="hm-money"></div>`;
    h += aiBar();

    const total = list => won(list.reduce((s, i) => s + (i.amount || 0), 0));
    const sec = (icon, title, sub, list, body) => list.length
      ? `<div class="hm-sec">${icon} ${title} <small>${sub}</small><span class="tot">${total(list)}</span></div>` + body : '';
    const L = k => res.items.filter(i => k.includes(i.kind));

    h += sec('🔴', '입력 누락', '이도훈 승인 끝 · 일자별 기록에 없음', L(['missing', 'missingBundle']), L(['missing', 'missingBundle']).map(cardHtml).join(''));
    h += sec('🟠', '확인 필요', `제목의 발전소가 ${esc(site)}이(가) 아님`, L(['check']), L(['check']).map(cardHtml).join(''));
    h += sec('🟡', '발전소명 수정', '일자별 기록에 있는데 G열이 다름', L(['setG']), L(['setG']).map(cardHtml).join(''));
    h += sec('🟡', '묶음 나누기', '합계가 결의서와 같아야 반영', L(['split']), L(['split']).map(cardHtml).join(''));

    const pend = L(['pending', 'card', 'usd']);
    h += sec('⏳', '미승인 · 카드 · 외화', '입력 안 함 · 승인 끝나면 다시 매칭', pend,
      `<table class="hm-tb"><tr><th>결의서</th><th>상태</th><th class="n">금액</th></tr>` + pend.map(it => {
        const d = it.doc;
        const st = it.kind === 'pending' ? esc(d.current) + ' 대기' : it.kind === 'card' ? '카드결제' : 'US$ ' + esc(d.usd);
        return `<tr><td>${docLink(d, shortTitle(d.title, []) || d.title)}<div class="s">${esc(d.vendor || '거래처 ?')} · 기안 ${esc(sd6(d.drafted))}${d.bundle ? ' · ' + d.sites.length + '현장 묶음' : ''}</div></td><td>${st}</td><td class="n">${won(it.amount)}</td></tr>`;
      }).join('') + `</table>`);

    if (res.dup.length) {
      h += `<div class="hm-sec">⚪ 중복 의심 <small>같은 금액 줄이 여러 개 · 알림만</small></div><table class="hm-tb"><tr><th>행</th><th>일자 · 내용</th><th class="n">금액</th></tr>` +
        res.dup.map(g => g.map(r => `<tr><td>${r.row}</td><td>${esc(r.date)}<div class="s">${esc(r.vendor)} · ${esc(r.memo)}</div></td><td class="n">${won(r.amount)}</td></tr>`).join('')).join('') + `</table>`;
    }
    if (res.orphan.length) {
      h += `<div class="hm-sec">⚪ 결의서를 못 찾은 지출 <small>일자별 기록에만 있음 · 묶음·다른 이름일 수 있음</small><span class="tot">${won(res.orphan.reduce((s, r) => s + r.amount, 0))}</span></div>
        <table class="hm-tb"><tr><th>행</th><th>일자 · 내용</th><th class="n">금액</th></tr>` +
        res.orphan.map(r => `<tr><td>${r.row}</td><td>${esc(r.date)}<div class="s">${esc(r.vendor)} · ${esc(r.memo)}</div></td><td class="n">${won(r.amount)}</td></tr>`).join('') + `</table>`;
    }
    const oks = L(['ok']);
    h += sec('✅', '일치', '결의서 = 일자별 기록', oks,
      `<table class="hm-tb"><tr><th>결재</th><th>내용 · 거래처</th><th class="n">금액</th><th class="n">행</th></tr>` + oks.map(it => {
        const d = it.doc;
        return `<tr><td>${esc(sd6(d.completed || d.drafted))}</td><td>${docLink(d, shortTitle(d.title, namesOf(site)) || d.title)}${d.bundle ? ` <span class="hm-tag hm-n">${d.sites.length}현장 묶음</span>` : ''}
          <div class="s">${esc(d.vendor)}${d.bundle ? ' · 전체 ' + won(d.total) + ' 중 ' + esc(site) + ' 몫' : ''}</div></td><td class="n">${won(it.amount)}</td><td class="n">${it.row.row}</td></tr>`;
      }).join('') + `</table>`);

    h += `<div id="hm-pl"></div>`;
    h += `<details class="hm-logd"><summary>진행 기록</summary><div class="hm-log" id="hm-log">${esc(logTxt)}</div></details>`;
    body.innerHTML = h;
    bindItems();
    { const bk = $('#hm-back'); if (bk) bk.onclick = () => { if (RUN) return; showPick(); }; }
    {
      const b1 = $('#hm-ai-copy'); if (b1) b1.onclick = aiCopy;
      const b2 = $('#hm-ai-paste'); if (b2) b2.onclick = () => { STATE.aiPaste = !STATE.aiPaste; render(); };
      const b3 = $('#hm-ai-apply'); if (b3) b3.onclick = aiApply;
      const ta = $('#hm-ai-ta'); if (ta) ta.oninput = () => { STATE.aiText = ta.value; };
    }
    updateCount();
  }

  function cardHtml(it) {
    const d = it.doc;
    const canCheck = ['missing', 'missingBundle', 'setG', 'split'].includes(it.kind);
    const color = it.kind === 'missing' || it.kind === 'missingBundle' ? 'bad' : 'warn';
    let extra = '';
    if (it.kind === 'missing') {
      extra = `<div class="hm-add"><div class="hm-addr h"><span>일자</span><span>발전소명</span><span>적요</span><span class="n">금액</span></div>
        <div class="hm-addr"><input type="date" data-k="${it.key}" data-f="date" value="${esc(it.date)}"><input data-k="${it.key}" data-f="siteName" value="${esc(it.siteName)}" list="hm-sites">
        <input data-k="${it.key}" data-f="memo" value="${esc(it.memo)}"><input class="num n" data-k="${it.key}" data-f="amountEdit" value="${won(it.amountEdit)}"></div></div>` +
        (it.paid && it.paid.length ? `<div class="hm-note ok">💳 전체일정표 지급 확인: ${esc(it.paid[0])}</div>`
          : `<div class="hm-note">⚠ 전체일정표에서 지급 내역을 못 찾음 — 실제로 나갔는지 확인 후 체크</div>`);
    }
    if (it.kind === 'check') extra = `<div class="hm-note">본문에 '${esc(STATE.site)}'이(가) 들어 있어 같이 검색됨 — 현장명을 잘못 썼거나 참조가 잘못 걸린 건. 한비로에서 확인해 주세요.</div>`;
    if (it.kind === 'setG') extra = `<div class="hm-add">${it.row.row}행 · ${esc(it.row.date)} · ${esc(it.row.memo)}<br>G열 <b>${esc(it.row.site || '(빈칸)')}</b> → <b>${esc(STATE.site)}</b></div>` +
      (it.weak ? `<div class="hm-note">금액·날짜만 맞음 — 같은 건인지 확인 후 체크</div>` : '');
    if (it.kind === 'split' || it.kind === 'missingBundle') extra = `<div class="hm-add">${splitEditor(it)}</div>`;
    const att = d.attachments && d.attachments.length && (it.kind === 'split' || it.kind === 'missingBundle') && d.needAttach
      ? `<div class="hm-note mut">📎 ${d.attachments.map(esc).join(', ')} — ${docLink(d, '한비로에서 첨부 보기')}</div>` : '';
    const cmt = d.comments && !/^0\/0$/.test(d.comments) ? `<div class="hm-note mut">💬 의견/변경기록 ${esc(d.comments)} — 한비로에서 확인</div>` : '';
    return `<div class="hm-card ${color}">
      <label class="r1">${canCheck ? `<input type="checkbox" data-k="${it.key}" ${it.checked ? 'checked' : ''}>` : ''}<span class="ttl">${docLink(d)}</span><span class="amt">${won(it.amount || d.total)}</span></label>
      <div class="hm-kv"><span>발전소</span><span>${siteText(it)}</span><span>거래처</span><span>${esc(d.vendor || '?')}</span><span>결재</span><span>${apprText(d)}</span>
      ${d.bundle && it.kind !== 'check' ? `<span>결의 합계</span><span>${won(d.total)}${d.share ? ' · 이 현장 ' + won(d.share) : ''}</span>` : ''}</div>
      ${extra}${att}${cmt}${aiNote(it)}</div>`;
  }

  /* ===================== AI 검토 (선택 기능 · 비용 없음) =====================
     API를 쓰지 않음(키·결제 없음, 페이지가 외부로 아무것도 보내지 않음).
     [AI 검토용 복사] → 애매한 항목을 텍스트로 복사 → claude.ai 채팅에 붙여넣어 답을 받음 → [결과 붙여넣기]로 가져와 카드에 표시.
     판정은 화면에 표시만 하고, 체크·반영은 절대 자동으로 바뀌지 않음. */
  const AI_RULES = [
    '당신은 태양광 발전소 자금 담당자를 돕는 검토자입니다.',
    '한비로 지출결의서(결재 완료)와 일자별 자금 기록의 지출 행이 "같은 지출"인지 판단합니다.',
    '판단 기준: 거래처, 적요(내용), 현장명, 첨부파일명, 금액, 날짜. 지급은 보통 결의서 완료일 이후에 나갑니다.',
    '규칙:',
    '- 금액이 같다는 이유만으로 같은 건이라고 하지 마세요. 거래처·적요·현장이 맞아야 합니다.',
    '- 행의 G열(site)이 이미 다른 현장으로 지정돼 있고 적요·거래처가 결의서와 맞지 않으면 다른 건입니다.',
    '- 날짜가 수개월 이상 차이 나면 특별한 사정이 없는 한 다른 건입니다.',
    '- 확신이 없으면 unsure 로 답하세요. 추측해서 same 으로 하지 마세요.',
    '입력 JSON의 items 는 결의서별 검토 대상(matchedRow=현재 연결된 행, candidates=같은 금액의 다른 후보 행)입니다.',
    'orphans 는 결의서를 못 찾은 지출 행, unmatchedDocs 는 연결된 행이 없는 결의서입니다. 금액이 달라도 같은 지출로 보이는 짝이 있으면 pairs 로 알려주세요.',
    '출력은 아래 JSON 하나만 (설명 없이):',
    '{"items":[{"id":"<item id>","verdict":"same|different|unsure","row":<실제 지급 행 번호 또는 null>,"reason":"한 문장"}],',
    '"pairs":[{"row":<orphans의 행 번호>,"doc":"<unmatchedDocs의 id>","reason":"한 문장"}]}',
  ].join('\n');

  function buildAiPayload() {
    const rows = (STATE.sd && STATE.sd.rows) || [];
    const rb = r => ({ row: r.row, date: r.date, amount: r.amount, site: r.site || '', vendor: r.vendor || '', memo: r.memo || '' });
    const db = (d, kind) => ({ title: d.title, vendor: d.vendor || '', completed: d.completed || d.drafted, total: d.total, share: d.share || null,
      sites: d.sites, bundle: !!d.bundle, attachments: (d.attachments || []).slice(0, 5), kind });
    const items = STATE.res.items.filter(i => ['split', 'setG', 'check', 'missing', 'missingBundle'].includes(i.kind)).slice(0, 20).map(it => {
      const d = it.doc;
      return { id: it.key, kind: it.kind, doc: Object.assign(db(d, it.kind), { body: (d.bodyExcerpt || '').slice(0, 1200) }),
        matchedRow: it.row ? rb(it.row) : null,
        candidates: rows.filter(r => r.inout !== '입금' && (r.amount === d.total || (d.share && r.amount === d.share)) && !(it.row && r.row === it.row.row)).slice(0, 5).map(rb) };
    });
    const orphans = STATE.res.orphan.slice(0, 25).map(rb);
    const unmatchedDocs = STATE.res.items.filter(i => ['missing', 'missingBundle', 'card', 'usd'].includes(i.kind)).slice(0, 25)
      .map(it => Object.assign({ id: it.key, amount: it.amount }, db(it.doc, it.kind)));
    return { site: STATE.site, items, orphans, unmatchedDocs };
  }

  // 응답 해석 — 우리가 만든 id·행 번호에 해당하는 것만 받아들임 (코드블록·앞뒤 설명이 섞여 있어도 JSON만 찾아 읽음)
  function parseAi(text, payload) {
    const t = String(text || '').replace(/```json|```/g, '').trim();
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b < a) throw new Error('붙여넣은 내용에서 JSON을 찾지 못했습니다');
    let j; try { j = JSON.parse(t.slice(a, b + 1)); } catch (e) { throw new Error('JSON 형식이 올바르지 않습니다 — 답변 전체를 다시 복사해 주세요'); }
    const ids = new Set(payload.items.map(i => i.id)), orphanRows = new Set(payload.orphans.map(r => r.row)), docIds = new Set(payload.unmatchedDocs.map(d => d.id));
    const items = {};
    (j.items || []).forEach(x => {
      if (!x || !ids.has(x.id) || !['same', 'different', 'unsure'].includes(x.verdict)) return;
      items[x.id] = { verdict: x.verdict, row: Number(x.row) || null, reason: String(x.reason || '').slice(0, 200) };
    });
    const pairs = (j.pairs || []).filter(p => p && orphanRows.has(p.row) && docIds.has(p.doc)).map(p => ({ row: p.row, doc: p.doc, reason: String(p.reason || '').slice(0, 200) }));
    if (!Object.keys(items).length && !pairs.length) throw new Error('이 매칭 결과에 해당하는 판정이 없습니다 — 같은 화면에서 복사한 내용에 대한 답인지 확인해 주세요');
    return { items, pairs };
  }

  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch (e) {}
    try { const ta = document.createElement('textarea'); ta.value = t; ta.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; } catch (e) { return false; }
  }
  async function aiCopy() {
    if (!STATE) return;
    const p = buildAiPayload();
    if (!p.items.length && !p.orphans.length) { alert('AI 검토가 필요한 애매한 항목이 없습니다'); return; }
    const text = '아래 규칙대로 검토하고, 결과 JSON만 코드블록 하나로 답해 주세요.\n\n' + AI_RULES + '\n\n[입력]\n' + JSON.stringify(p, null, 1);
    const ok = await copyText(text);
    const m = $('#hm-aimsg');
    if (m) m.textContent = ok ? '복사됨 (결의서 ' + p.items.length + '건 · 지출 ' + p.orphans.length + '건) → claude.ai 채팅에 붙여넣어 답을 받은 뒤 [결과 붙여넣기]를 누르세요'
      : '복사하지 못했습니다 — 브라우저 권한을 확인해 주세요';
  }
  function aiApply() {
    const st = STATE; if (!st) return;
    try { st.ai = parseAi(st.aiText, buildAiPayload()); st.aiErr = ''; st.aiPaste = false; }
    catch (e) { st.aiErr = e.message; }
    render();
  }

  function aiBar() {
    const ai = STATE.ai;
    let h = '<div id="hm-ai" class="hm-aibar"><button class="pri" id="hm-ai-copy">📋 AI 검토용 복사</button> <button id="hm-ai-paste">📥 결과 붙여넣기</button><span class="hm-aimsg" id="hm-aimsg">';
    if (STATE.aiErr) h += '<span style="color:#c62828">✖ ' + esc(STATE.aiErr) + '</span>';
    else if (ai) h += '표시 완료 · 참고용입니다. 체크는 직접 해 주세요 (자동으로 바뀌지 않음)';
    else h += '애매한 항목을 복사해 claude.ai에서 확인 · 비용 없음 · 체크는 자동으로 바뀌지 않음';
    h += '</span>';
    if (STATE.aiPaste) h += '<div class="hm-aipair"><textarea id="hm-ai-ta" rows="6" placeholder="claude.ai의 답변(JSON)을 여기에 붙여넣으세요">' + esc(STATE.aiText || '') + '</textarea><div><button class="pri" id="hm-ai-apply">카드에 표시</button></div></div>';
    if (ai && ai.pairs.length) {
      const rows = (STATE.sd && STATE.sd.rows) || [];
      h += '<div class="hm-aipair"><b>🤖 금액이 달라도 같은 지출로 보이는 짝</b>' + ai.pairs.map(p => {
        const it = item(p.doc), r = rows.find(x => x.row === p.row);
        if (!it || !r) return '';
        const diff = (it.amount || 0) !== r.amount ? ` <span class="hm-tag hm-o">금액 다름 ${won(it.amount)} ↔ ${won(r.amount)}</span>` : '';
        return `<div class="hm-note ai mut">${docLink(it.doc, shortTitle(it.doc.title, []) || it.doc.title)} ↔ ${r.row}행 ${esc(r.date)} ${esc(r.memo || r.vendor || '')}${diff}<br>${esc(p.reason)}</div>`;
      }).join('') + '</div>';
    }
    return h + '</div>';
  }

  function aiNote(it) {
    const v = STATE.ai && STATE.ai.items[it.key];
    if (!v) return '';
    const lab = { same: '같은 건으로 보임', different: '다른 건으로 보임', unsure: '판단 어려움' }[v.verdict];
    const cls = { same: 'ok', different: 'bad', unsure: 'mut' }[v.verdict];
    return `<div class="hm-note ai ${cls}">🤖 AI(참고): ${lab}${v.row ? ' · ' + v.row + '행' : ''}${v.reason ? ' — ' + esc(v.reason) : ''}</div>`;
  }

  function memoFor(site, d) { return site + ' ' + shortTitle(d.title, namesOf(site).concat(d.sites)); }

  function splitEditor(it) {
    const total = it.kind === 'split' ? it.row.amount : it.doc.total;
    const rowsHtml = it.parts.map((p, i) => `<tr><td style="width:45%"><input data-k="${it.key}" data-p="${i}" data-f="site" value="${esc(p.site)}" list="hm-sites"></td>
      <td><input class="num n" data-k="${it.key}" data-p="${i}" data-f="amount" value="${p.amount ? won(p.amount) : ''}"></td>
      <td style="width:30px"><button data-k="${it.key}" data-del="${i}" title="삭제">×</button></td></tr>`).join('');
    const where = it.kind === 'split' ? `${it.row.row}행 · ${esc(it.row.date)} · ${won(it.row.amount)} · ${esc(it.row.memo)} (G열 ${esc(it.row.site || '빈칸')}) → 아래처럼 나눔`
      : `일자별 기록에 묶음 줄도 없음 — 이 현장 몫만 새 줄로 추가 · 일자 <input type="date" data-k="${it.key}" data-f="date" value="${esc(it.date)}">`;
    return `<div>${where}</div>
      <table class="hm-split">${rowsHtml}</table>
      <div style="display:flex;gap:6px;margin-top:4px"><button data-k="${it.key}" data-addp="1">+ 현장</button><button data-k="${it.key}" data-even="1">n분의1</button></div>
      <div class="hm-sum" id="hm-sum-${it.key}"></div>`;
  }

  function bindItems() {
    const body = $('#hm-body');
    body.querySelectorAll('input[type=checkbox][data-k]').forEach(cb => cb.addEventListener('change', () => { item(cb.dataset.k).checked = cb.checked; updateCount(); }));
    body.querySelectorAll('input[data-f]').forEach(inp => inp.addEventListener('input', () => {
      const it = item(inp.dataset.k);
      if (inp.dataset.p != null) {
        const p = it.parts[+inp.dataset.p];
        if (inp.dataset.f === 'amount') p.amount = money(inp.value); else p.site = inp.value.trim();
        checkSplit(it);
      } else if (inp.dataset.f === 'amountEdit') { it.amountEdit = money(inp.value); updateCount(); }
      else it[inp.dataset.f] = inp.value.trim();
    }));
    body.querySelectorAll('input.num[data-k]').forEach(inp => inp.addEventListener('blur', () => { inp.value = money(inp.value) ? won(money(inp.value)) : ''; }));
    body.querySelectorAll('button[data-del]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); const it = item(b.dataset.k); it.parts.splice(+b.dataset.del, 1); render(); }));
    body.querySelectorAll('button[data-addp]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); item(b.dataset.k).parts.push({ site: '', amount: 0 }); render(); }));
    body.querySelectorAll('button[data-even]').forEach(b => b.addEventListener('click', e => {
      e.preventDefault(); const it = item(b.dataset.k); const total = splitTotal(it); const n = it.parts.length; const each = Math.floor(total / n);
      it.parts.forEach((p, i) => { p.amount = i === n - 1 ? total - each * (n - 1) : each; }); render();
    }));
    STATE.res.items.filter(i => i.kind === 'split' || i.kind === 'missingBundle').forEach(checkSplit);
  }
  const item = k => STATE.res.items.find(i => i.key === k);
  const splitTotal = it => it.kind === 'split' ? it.row.amount : it.doc.total;

  function checkSplit(it) {
    const total = splitTotal(it), sum = it.parts.reduce((s, p) => s + (p.amount || 0), 0);
    const named = it.parts.every(p => p.site);
    const ok = sum === total && named && it.parts.length >= 2;
    it.valid = ok;
    const el = $('#hm-sum-' + it.key);
    if (el) { el.className = 'hm-sum ' + (ok ? 'ok' : 'bad'); el.textContent = (ok ? '✔ 합계 일치' : '✖ 합계 불일치') + ` — 입력 ${won(sum)} / 결의서 ${won(total)}` + (named ? '' : ' · 발전소명 빈칸') + (it.parts.length < 2 ? ' · 묶음 결의서라 다른 현장도 추가하세요' : ''); }
    const cb = $(`#hm-body input[type=checkbox][data-k="${it.key}"]`);
    if (cb) { cb.disabled = !ok; if (!ok) { cb.checked = false; it.checked = false; } }
    updateCount();
  }

  // 체크한 것을 반영하면 이 현장 지출이 얼마나 늘어나는지
  function addAmount() {
    let add = 0;
    STATE.res.items.forEach(it => {
      if (!it.checked) return;
      if (it.kind === 'missing') add += (it.siteName || STATE.site) === STATE.site ? (it.amountEdit || 0) : 0;
      if (it.kind === 'setG') add += it.amount;
      if (it.kind === 'split' || it.kind === 'missingBundle') add += (it.parts.find(p => p.site === STATE.site) || {}).amount || 0;
    });
    return add;
  }
  function moneyHtml() {
    const r = STATE.res, add = addAmount();
    return `<div class="hm-money"><div>지금 지출<b>${won(r.exp)}</b></div><div>체크한 것 반영 시<b class="${add ? 'plus' : ''}">${add ? '+' + won(add) : '0'}</b></div><div>반영 후 지출<b>${won(r.exp + add)}</b></div></div>`;
  }
  function plHtml() {
    const r = STATE.res, add = addAmount();
    const invNote = (STATE.sd.invoices || []).length ? '' : ' <small>(계산서발행 탭에 없음)</small>';
    return `<div class="hm-sec">💰 손익 <small>계산서는 '계산서발행' 탭 기준 · ERP 연결 후 바뀜</small></div>
      <table class="hm-tb pl">
      <tr><td>계산서 발행금액${invNote}</td><td class="n">${won(r.inv)}</td></tr>
      <tr><td>입금 합계</td><td class="n">${won(r.inc)}</td></tr>
      <tr><td>미수금</td><td class="n">${won(r.inv - r.inc)}</td></tr>
      <tr><td>지출 (반영 후)</td><td class="n">${won(r.exp + add)}</td></tr>
      <tr class="b"><td>이익 (반영 후)</td><td class="n">${won(r.inv - r.exp - add)}</td></tr></table>`;
  }

  function updateCount() {
    if (!STATE) return;
    const sel = STATE.res.items.filter(i => i.checked);
    $('#hm-cnt').innerHTML = `선택 <b>${sel.length}건</b> · ${won(addAmount())}원`;
    $('#hm-apply').disabled = sel.length === 0;
    const m = $('#hm-money'); if (m) m.innerHTML = moneyHtml();
    const p = $('#hm-pl'); if (p) p.innerHTML = plHtml();
  }

  /* ===================== 반영 ===================== */
  async function applySelected() {
    const site = STATE.site;
    const changes = [];
    STATE.res.items.filter(i => i.checked).forEach(it => {
      if (it.kind === 'setG') changes.push({ type: 'setG', row: it.row.row, expect: { amount: it.row.amount }, value: site });
      if (it.kind === 'missing') changes.push({ type: 'insert', date: it.date, inout: '지출', amount: it.amountEdit || it.amount, vendor: it.doc.vendor, memo: it.memo || memoFor(site, it.doc), site: it.siteName || site });
      if (it.kind === 'split') {
        const base = shortTitle(it.row.memo, it.doc.sites.flatMap(namesOf)) || shortTitle(it.doc.title, it.doc.sites.flatMap(namesOf));
        changes.push({ type: 'split', row: it.row.row, expect: { amount: it.row.amount },
          parts: it.parts.map(p => ({ site: p.site, amount: p.amount, memo: (p.site + ' ' + base).trim() })) });
      }
      if (it.kind === 'missingBundle') {
        const mine = it.parts.find(p => p.site === site);
        if (mine && mine.amount) changes.push({ type: 'insert', date: it.date, inout: '지출', amount: mine.amount, vendor: it.doc.vendor, memo: memoFor(site, it.doc), site });
      }
    });
    if (!changes.length) return;
    if (!confirm(changes.length + '건을 일자별 기록에 반영합니다. 계속할까요?')) return;
    $('#hm-apply').disabled = true;
    try {
      const r = await gs('apply', { changes, user: 'fund-status' });
      const ok = r.results.filter(x => x.ok).length;
      alert('반영 ' + ok + '건 / 실패 ' + (r.results.length - ok) + '건\n\n' + r.results.map(x => (x.ok ? '✔ ' : '✖ ') + x.msg).join('\n'));
      runMatch(site);
    } catch (e) { alert('반영 실패: ' + e.message); $('#hm-apply').disabled = false; }
  }

  /* ===================== 일자별 기록 '분할' 나누기 (2026-12-10) =====================
     일자별 기록 G열이 주황색(분할)인 줄 → 한비로 결의서를 찾아 발전소·금액별로 나눔.
     index.html 의 일자별 기록 화면에서 window.HMSplit 을 불러 씀 */
  const SPL = { rows: null, sites: [], alias: [], sorted: [] };
  const splNz = x => String(x || '').replace(/\s+/g, '');
  const splAmts = seg => (seg.match(/\d{1,3}(?:,\d{3})+/g) || []).map(money).filter(n => n >= 1000);
  function splFindAll(text, name) {
    const re = new RegExp('(^|[^가-힣])' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=[^가-힣]|태양광|발전소|호|$)', 'g'), out = []; let m;
    while ((m = re.exec(text))) { out.push(m.index + m[1].length); re.lastIndex = m.index + m[0].length; }
    return out;
  }
  function splFromBody(body, total) {
    const names = [];
    SPL.sites.forEach(s => { if (s.length >= 2) names.push([s, s]); });
    SPL.alias.forEach(a => { if (a.alias && a.alias.length >= 2) names.push([a.alias, a.site]); });
    const occ = [];
    names.forEach(([n, site]) => splFindAll(body, n).forEach(i => occ.push({ site, idx: i, len: n.length })));
    occ.sort((a, b) => a.idx - b.idx || b.len - a.len);
    const occ2 = occ.filter((o, i) => !occ.some((x, j) => j !== i && x.idx <= o.idx && x.idx + x.len >= o.idx + o.len && x.len > o.len));
    const stops = []; let mm; const reStop = /합\s?계|합계금액|첨부서류|비\s?고/g;
    while ((mm = reStop.exec(body))) stops.push(mm.index);
    const shares = {}, order = [];
    occ2.forEach((o, i) => {
      if (shares[o.site]) return;
      let end = Math.min(body.length, o.idx + 220);
      for (let j = i + 1; j < occ2.length; j++) if (occ2[j].idx > o.idx && occ2[j].site !== o.site) { end = Math.min(end, occ2[j].idx); break; }
      stops.forEach(sp => { if (sp > o.idx && sp < end) end = sp; });
      const am = splAmts(body.slice(o.idx + o.len, end)).filter(a => !total || a < total);
      for (let k = 0; k + 1 < am.length; k++) if (Math.abs(am[k + 1] - Math.round(am[k] * 1.1)) <= 10) { shares[o.site] = am[k + 1]; order.push(o.site); return; }
      if (am.length === 1) { shares[o.site] = am[0]; order.push(o.site); }
    });
    occ2.forEach(o => { if (!order.includes(o.site) && !(o.site in shares)) { shares[o.site] = 0; order.push(o.site); } });
    return order.map(site => ({ site, amount: shares[site] || 0, ok: true }));
  }
  function splSiteInLabel(label) {
    const L = splNz(label);
    for (const a of SPL.alias) if (a.alias && a.alias.length >= 2 && L.includes(splNz(a.alias))) return { site: a.site, ok: true };
    for (const n of SPL.sorted) if (L.includes(splNz(n))) return { site: n, ok: true };
    let t = (label.match(/\(([^()]*(?:\([^()]*\))?[^()]*)\)/) || [])[1] || label;
    t = t.replace(/\(KDN\)|KDN/gi, ' ').replace(/구조검토|진행|설치비|모니터링|사용전검사|수수료|대금|지급/g, ' ').replace(/(^|\s)(식|\d+)(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
    const w = t.split(' '); if (w.length > 1 && /^[가-힣]{2}$/.test(w[0])) w.shift();
    return { site: w.join(' ').trim(), ok: false };
  }
  function splFromLines(body, total) {
    const out = [];
    body.split('\n').forEach(line => {
      if (/지급요청|지출요청|지출결의액|합\s?계|총\s?계약|기지급|잔액|요약|총금액|지출희망/.test(line)) return;
      const clean = line.replace(/\d{2,6}-\d{2,6}-\d{2,}[\d-]*/g, ' ');
      const am = (clean.match(/\d{1,3}(?:,\d{3})+/g) || []).map(money).filter(n => n >= 1000 && n < total);
      if (!am.length) return;
      let v = am[am.length - 1];
      for (let k = 0; k + 1 < am.length; k++) if (Math.abs(am[k + 1] - Math.round(am[k] * 1.1)) <= 10) v = am[k + 1];
      const label = clean.replace(/\d{1,3}(?:,\d{3})+/g, ' ').replace(/[가-힣]+은행|농협|신협|새마을금고|수협/g, ' ').replace(/\s+/g, ' ').trim();
      const st = splSiteInLabel(label);
      const same = out.find(o => o.site === st.site && st.ok);
      if (same) same.amount += v; else out.push({ site: st.site, ok: st.ok, amount: v });
    });
    return out;
  }
  function splEven(total, parts) { const n = parts.length, each = Math.floor(total / n); parts.forEach((p, i) => { p.amount = i === n - 1 ? total - each * (n - 1) : each; }); }
  const splDay = (a, b) => (a && b) ? Math.abs((new Date(a) - new Date(b)) / 864e5) : 999;
  window.HMSplit = {
    // 시트에서 주황색(분할) 줄 읽기 → [{row,date,amount,vendor,memo,site}]
    async load() {
      const d = await gs('orangeRows');
      SPL.sites = d.sites || []; SPL.alias = d.aliases || [];
      SPL.sorted = SPL.sites.filter(x => x.length >= 2).sort((a, b) => b.length - a.length);
      SPL.rows = d.rows || [];
      return SPL.rows;
    },
    // 한비로에서 그 줄의 결의서를 찾아 발전소·금액 나누기 → { doc, parts, even }  (못 찾으면 doc:null)
    async find(r, progress) {
      if (!SPL.rows) await this.load();
      const say = progress || (() => {});
      const words = [];
      const v = String(r.vendor || '').replace(/\(주\)|㈜|주식회사/g, '').trim(); if (v) words.push(v.split(/\s+/)[0]);
      String(r.memo || '').split(/[\s,·_]+/).filter(w => w.length >= 2 && !/^\d/.test(w) && w !== '분할').slice(0, 2).forEach(w => { if (!words.includes(w)) words.push(w); });
      const want = won(r.amount);
      let hit = null;
      for (const w of words) {
        say('한비로에서 "' + w + '" 검색 중…');
        const sr = await ext({ action: 'search', keyword: w, maxPages: 2 });
        const L = (sr.docs || []).filter(x => x.id).sort((a, b) => splDay(yymmdd(a.completed || a.drafted), r.date) - splDay(yymmdd(b.completed || b.drafted), r.date)).slice(0, 8);
        if (!L.length) continue;
        say('결의서 ' + L.length + '건 읽는 중…');
        const docs = await ext({ action: 'readDocs', ids: L.map(x => x.id) }, 600000);
        for (let i = 0; i < docs.length; i++) {
          const dd = docs[i]; if (!dd || dd.error || !dd.body) continue;
          if (dd.body.includes(want)) { hit = { id: L[i].id, title: dd.title || L[i].title, body: dd.body, url: HANBIRO_DOC(L[i].id) }; break; }
        }
        if (hit) break;
      }
      if (!hit) return { doc: null, parts: [{ site: '', amount: 0, ok: false }, { site: '', amount: 0, ok: false }], even: false };
      let parts = splFromLines(hit.body, r.amount), even = false;
      if (!(parts.length >= 2 && parts.reduce((a, p) => a + p.amount, 0) === r.amount)) {
        parts = splFromBody(hit.body, r.amount);
        if (parts.length >= 2 && parts.every(p => p.amount) && parts.reduce((a, p) => a + p.amount, 0) !== r.amount) parts.forEach(p => { p.amount = 0; });
        if (parts.length >= 2 && parts.some(p => !p.amount)) { splEven(r.amount, parts); even = true; }
      }
      if (parts.length < 2) parts = [{ site: '', amount: 0, ok: false }, { site: '', amount: 0, ok: false }];
      parts.forEach(p => { p.ok = SPL.sites.includes(p.site); });
      return { doc: { id: hit.id, title: hit.title, url: hit.url }, parts, even };
    },
    // 시트에 반영: 그 줄을 발전소별로 나눠 넣고 주황색 지움
    async apply(r, parts) {
      let t = ' ' + String(r.memo || '') + ' ';
      parts.forEach(p => { if (p.site) t = t.split(p.site).join(' '); });
      const base = t.replace(/[,·]/g, ' ').replace(/\s+/g, ' ').trim();
      const res = await gs('apply', { user: 'fund-status', changes: [{ type: 'split', row: r.row, expect: { amount: r.amount }, clearBg: true,
        parts: parts.map(p => ({ site: p.site, amount: p.amount, memo: (p.site + ' ' + base).trim() })) }] });
      const x = (res.results || [])[0] || {};
      if (!x.ok) throw new Error(x.msg || '입력 실패');
      SPL.rows = (SPL.rows || []).filter(o => o !== r).map(o => o.row > r.row ? Object.assign({}, o, { row: o.row + parts.length - 1 }) : o);
      return x;
    },
    even: splEven,
    siteNames() { return SPL.sites.slice(); },
    configured() { return !!(store.get(LS_URL) && store.get(LS_KEY)); },
    extReady() { return !!document.documentElement.getAttribute('data-hsef-ext'); },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
  window.HanbiroMatch = { open, run: runMatch, _test: { parseDoc, sitesIn, match, setData(s, a) { SITES = s; ALIASES = a; } } };
})();


/* 정산완료 버튼 */
(function(){var c=document.createElement('style');c.textContent='#hm-settle.hm-settled{background:#e6f4ea;border-color:#2e7d32;color:#2e7d32;font-weight:600}';document.head.appendChild(c);})();

/* 한비로 지결서 매칭 — 탭 필터 + 지급확인 한 줄 요약
   index.html 에서 hanbiro-match.js 바로 아래에 이 파일을 추가해서 사용 */
(function () {
  'use strict';
  if (window.__hmTabs) return; window.__hmTabs = true;

  // 탭 → 보여줄 구역(아이콘 기준). all 은 전부.
  var TABS = {
    all: null,
    ok: ['✅'],
    fix: ['🔴', '🟡'],
    chk: ['🟠'],
    pend: ['⏳']
  };
  var NAME = { all: '결의서', ok: '일치', fix: '입력·수정', chk: '확인 필요', pend: '미승인 등' };
  var cur = 'all';

  var css = document.createElement('style');
  css.textContent =
    '.hm-tile[data-tab]{cursor:pointer;user-select:none}' +
    '.hm-tile[data-tab]:hover{filter:brightness(.97)}' +
    '.hm-tile.hm-on{outline:2px solid #2563eb;outline-offset:-2px}';
  document.head.appendChild(css);

  function tabOfTile(t) {
    var s = (t.querySelector('span') || {}).textContent || '';
    s = s.replace(/\s+/g, '');
    for (var k in NAME) if (NAME[k].replace(/\s+/g, '') === s) return k;
    return null;
  }

  // 지급 확인 원본 행(긴 줄)을 '날짜 · 금액 · 거래처' 한 줄로
  function shortPaid(el) {
    if (el.getAttribute('data-s')) return;
    var tx = el.textContent || '';
    var m = tx.match(/^\s*💳\s*전체일정표 지급 확인:\s*([\s\S]*)$/);
    if (!m) return;
    var parts = m[1].split('|').map(function (x) { return x.trim(); });
    var date = parts[0] || '';
    var amt = '';
    for (var i = 1; i < parts.length; i++) if (/^\d{1,3}(,\d{3})+$/.test(parts[i])) { amt = parts[i]; break; }
    var who = '';
    for (var j = 4; j < parts.length; j++) {
      if (/[가-힣]/.test(parts[j]) && !/^(출금|입금)$/.test(parts[j])) { who = parts[j]; break; }
    }
    el.setAttribute('data-s', '1');
    el.title = m[1];
    el.textContent = '💳 지급 확인 · ' + [date, amt, who].filter(Boolean).join(' · ');
  }

  function apply() {
    var b = document.getElementById('hm-body');
    if (!b) return;
    var tiles = b.querySelectorAll('.hm-tile');
    for (var i = 0; i < tiles.length; i++) {
      var k = tabOfTile(tiles[i]);
      if (!k) continue;
      tiles[i].setAttribute('data-tab', k);
      tiles[i].classList.toggle('hm-on', k === cur);
    }
    var notes = b.querySelectorAll('.hm-note.ok');
    for (var n = 0; n < notes.length; n++) shortPaid(notes[n]);

    var want = TABS[cur], show = true, seenSec = false;
    var kids = b.children;
    for (var c = 0; c < kids.length; c++) {
      var el = kids[c];
      if (el.classList.contains('hm-tiles') || el.id === 'hm-money') { el.style.display = ''; continue; }
      if (el.classList.contains('hm-sec')) {
        seenSec = true;
        var ic = (el.textContent || '').trim().slice(0, 2);
        show = !want || want.some(function (w) { return ic.indexOf(w) === 0; });
      } else if (!seenSec) { el.style.display = ''; continue; }
      el.style.display = show ? '' : 'none';
    }
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('.hm-tile[data-tab]');
    if (!t) return;
    cur = t.getAttribute('data-tab');
    apply();
  });

  var busy = false;
  new MutationObserver(function () {
    if (busy) return; busy = true;
    setTimeout(function () { try { apply(); } finally { busy = false; } }, 0);
  }).observe(document.body, { childList: true, subtree: true });
  apply();
})();


/* ===== 입금예정 (채권관리 달력에서 입력 → 일일자금일보 지출알림 옆에 알람) =====
 * 달력 날짜의 ＋ 버튼으로 입금예정 날짜·금액을 입력하면 자금현황 웹앱(deposits)에 저장되고,
 * 입금예정일이 되면 일일자금일보 상단에 입금확인 전까지 알람이 유지됩니다. */
(function () {
  try {
    var items = [], loaded = false, loading = false, lastTry = 0, mo = null, timer = null;
    function scriptText() { var s = document.scripts; for (var i = 0; i < s.length; i++) if (!s[i].src && s[i].textContent.indexOf('var API') >= 0) return s[i].textContent; return ''; }
    var API = (/var API\s*=\s*'([^']+)'/.exec(scriptText()) || [])[1];
    if (!API) return;
    function key() { try { return localStorage.getItem('fs-key') || ''; } catch (e) { return ''; } }
    function post(body) { body.key = key(); return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) }).then(function (r) { return r.json(); }); }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function won(n) { return Number(n || 0).toLocaleString('ko-KR'); }
    function pad(n) { return ('0' + n).slice(-2); }
    function today() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }); }
    function uid() { return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

    function load() {
      if (loading || !key()) return;
      loading = true; lastTry = Date.now();
      post({ parts: ['deposits'] }).then(function (r) { if (r && r.ok && r.deposits) { items = r.deposits; loaded = true; } }).catch(function () {}).then(function () { loading = false; decorate(true); });
    }
    function save(next, cb) {
      var cutoff = new Date(Date.now() - 90 * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
      next = next.filter(function (x) { return !(x.done && x.date < cutoff); });
      post({ action: 'saveDeposits', items: next }).then(function (r) {
        if (!r || !r.ok) throw new Error((r && r.error) || '저장 실패');
        items = r.deposits || next; loaded = true; decorate(true); cb && cb(null);
      }).catch(function (e) { cb && cb(e); });
    }

    function css() {
      if (document.getElementById('dp-css')) return;
      var s = document.createElement('style'); s.id = 'dp-css';
      s.textContent = '.dp-wrap{margin-top:3px;display:flex;flex-direction:column;gap:2px}' +
        '.dp-chip{display:block;width:100%;text-align:left;border:1px solid #9cc2ee;background:#e8f1fc;color:#0b4f9c;border-radius:4px;padding:1px 4px;font-size:10px;line-height:1.35;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
        '.dp-chip.due{border-color:#e07a72;background:#fdeceb;color:#b3261e;font-weight:700}.dp-chip.done{opacity:.55;text-decoration:line-through}' +
        '.dp-add{align-self:flex-end;border:1px dashed #9cc2ee;background:transparent;color:#0b6bcb;border-radius:4px;font-size:10px;line-height:1.3;padding:0 5px;cursor:pointer;opacity:.45}.cell:hover .dp-add{opacity:1}' +
        '#dp-modal{position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:100000;display:flex;align-items:center;justify-content:center}' +
        '#dp-modal .dp-box{display:block!important;background:#fff;border-radius:12px;padding:16px 18px;width:min(420px,94vw);max-height:90vh;overflow:auto;font:14px/1.5 sans-serif;color:#222;box-shadow:0 10px 40px rgba(0,0,0,.3)}' +
        '#dp-modal h3{margin:0 0 10px;font-size:16px}#dp-modal label{display:block;margin:8px 0 2px;font-size:12px;color:#555}' +
        '#dp-modal input{width:100%;box-sizing:border-box;padding:7px 9px;border:1px solid #bbb;border-radius:6px;font-size:14px}' +
        '#dp-modal .dp-row{display:flex;gap:6px;align-items:center;padding:6px 0;border-top:1px solid #eee;font-size:13px}#dp-modal .dp-row .dp-s{flex:1}' +
        '#dp-modal button{border:1px solid #0b6bcb;background:#fff;color:#0b6bcb;border-radius:6px;padding:5px 10px;cursor:pointer;font-size:13px}' +
        '#dp-modal button.pri{background:#0b6bcb;color:#fff}#dp-modal #dp-msg{color:#c5221f;font-size:12px;min-height:16px;margin-top:6px}';
      document.head.appendChild(s);
    }

    function openModal(date) {
      css(); closeModal();
      var m = document.createElement('div'); m.id = 'dp-modal';
      var names = {}; [].slice.call(document.querySelectorAll('.cell .ev')).forEach(function (b) { names[b.textContent.trim()] = 1; });
      var dl = Object.keys(names).map(function (n) { return '<option value="' + esc(n) + '">'; }).join('');
      m.innerHTML = '<div class="dp-box"><h3>💰 입금예정 입력</h3><div id="dp-list"></div>' +
        '<label>입금예정일</label><input id="dp-date" type="date" value="' + esc(date) + '">' +
        '<label>입금예정 금액(원)</label><input id="dp-amt" inputmode="numeric" placeholder="예: 50,000,000">' +
        '<label>발전소 / 입금처</label><input id="dp-site" list="dp-dl" placeholder="발전소명"><datalist id="dp-dl">' + dl + '</datalist>' +
        '<label>메모 (선택)</label><input id="dp-memo" placeholder="예: 잔금 1차">' +
        '<div id="dp-msg"></div><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px"><button id="dp-cancel">닫기</button><button class="pri" id="dp-save">저장</button></div></div>';
      document.body.appendChild(m);
      m.addEventListener('mousedown', function (e) { if (e.target === m) closeModal(); });
      var amt = m.querySelector('#dp-amt');
      amt.addEventListener('input', function () { var d = amt.value.replace(/[^0-9]/g, ''); amt.value = d ? Number(d).toLocaleString('ko-KR') : ''; });
      m.querySelector('#dp-cancel').onclick = closeModal;
      m.querySelector('#dp-save').onclick = function () {
        var d = m.querySelector('#dp-date').value, a = Number(amt.value.replace(/[^0-9]/g, '')), s = m.querySelector('#dp-site').value.trim(), memo = m.querySelector('#dp-memo').value.trim();
        var msg = m.querySelector('#dp-msg');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { msg.textContent = '입금예정일을 선택해 주세요.'; return; }
        if (!a) { msg.textContent = '입금예정 금액을 입력해 주세요.'; return; }
        if (!key()) { msg.textContent = '접속 키가 없습니다. 자금현황 페이지에서 키를 먼저 입력해 주세요.'; return; }
        msg.textContent = '저장 중…';
        save(items.concat([{ id: uid(), date: d, amount: a, site: s, memo: memo, done: false }]), function (e) {
          if (e) { msg.textContent = '저장 실패: ' + e.message; return; }
          closeModal();
        });
      };
      drawList(date);
      setTimeout(function () { var a = m.querySelector('#dp-amt'); a && a.focus(); }, 50);
    }
    function drawList(date) {
      var box = document.getElementById('dp-list'); if (!box) return;
      var list = items.filter(function (x) { return x.date === date; });
      box.innerHTML = list.length ? ('<div style="font-size:12px;color:#555;margin-bottom:2px">' + esc(date) + ' 등록된 입금예정</div>' + list.map(function (x) {
        return '<div class="dp-row"><span class="dp-s">' + esc(x.site || '(입금처 없음)') + (x.memo ? ' <span style="color:#777">· ' + esc(x.memo) + '</span>' : '') + '<br><b>' + won(x.amount) + '원</b>' + (x.done ? ' <span style="color:#188038">입금확인됨</span>' : '') + '</span>' +
          '<button data-act="done" data-id="' + esc(x.id) + '">' + (x.done ? '확인취소' : '입금확인') + '</button><button data-act="del" data-id="' + esc(x.id) + '">삭제</button></div>';
      }).join('')) : '';
      [].slice.call(box.querySelectorAll('button')).forEach(function (b) {
        b.onclick = function () {
          var id = b.getAttribute('data-id'), act = b.getAttribute('data-act'), next;
          if (act === 'del') { if (!confirm('이 입금예정을 삭제할까요?')) return; next = items.filter(function (x) { return x.id !== id; }); }
          else next = items.map(function (x) { return x.id === id ? { id: x.id, date: x.date, amount: x.amount, site: x.site, memo: x.memo, done: !x.done } : x; });
          b.disabled = true;
          save(next, function (e) { var msg = document.getElementById('dp-msg'); if (e && msg) msg.textContent = '실패: ' + e.message; drawList(date); });
        };
      });
    }
    function closeModal() { var m = document.getElementById('dp-modal'); if (m) m.remove(); }

    function calInfo() {
      var hs = document.querySelectorAll('h2');
      for (var i = 0; i < hs.length; i++) { var m = /^(\d{4})년\s*(\d{1,2})월/.exec(hs[i].textContent.trim()); if (m && hs[i].offsetParent !== null) return { y: +m[1], m: +m[2] }; }
      return null;
    }
    function decorate(force) {
      var info = calInfo(); if (!info) return;
      var cells = document.querySelectorAll('.cell'); if (!cells.length) return;
      if (!loaded && !loading && key() && Date.now() - lastTry > 3000) load();
      css(); if (mo) mo.disconnect();
      try {
        var t = today();
        [].slice.call(cells).forEach(function (c) {
          if (c.classList.contains('out')) return;
          var n = parseInt((c.querySelector('.num') || {}).textContent, 10); if (!n) return;
          var date = info.y + '-' + pad(info.m) + '-' + pad(n);
          var list = items.filter(function (x) { return x.date === date; });
          var sig = date + '|' + list.map(function (x) { return x.id + x.amount + x.done + x.site; }).join(',');
          if (!force && c.getAttribute('data-dp') === sig && c.querySelector('.dp-wrap')) return;
          c.setAttribute('data-dp', sig);
          [].slice.call(c.querySelectorAll('.dp-wrap')).forEach(function (e) { e.remove(); });
          var w = document.createElement('div'); w.className = 'dp-wrap';
          list.forEach(function (x) {
            var b = document.createElement('button'); b.type = 'button';
            b.className = 'dp-chip' + (x.done ? ' done' : (x.date <= t ? ' due' : ''));
            b.textContent = '💰 ' + (x.site ? x.site + ' ' : '') + won(x.amount);
            b.title = x.date + ' 입금예정 ' + won(x.amount) + '원' + (x.memo ? ' · ' + x.memo : '') + (x.done ? ' (입금확인됨)' : '');
            b.onclick = function (e) { e.stopPropagation(); openModal(date); };
            w.appendChild(b);
          });
          var a = document.createElement('button'); a.type = 'button'; a.className = 'dp-add'; a.textContent = '＋입금'; a.title = date + ' 입금예정 추가';
          a.onclick = function (e) { e.stopPropagation(); openModal(date); };
          w.appendChild(a); c.appendChild(w);
        });
      } finally { observe(); }
    }
    function observe() { if (!mo) mo = new MutationObserver(function () { clearTimeout(timer); timer = setTimeout(function () { decorate(false); }, 150); }); mo.observe(document.body, { childList: true, subtree: true }); }
    function start() { load(); decorate(false); observe(); setInterval(function () { if (!document.hidden) load(); }, 300000); }
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
  } catch (e) { try { console.warn('입금예정 초기화 실패', e); } catch (_) {} }
})();


/* ===== 영업비 공제 대기 (영업수당관리에서 입력 → 해당 발전소 영업비 계산 시 차감 알람/팝업) ===== */
(function () {
  try {
    var items = null, loading = false, lastTry = 0, saving = false, noAccess = false, mo = null, timer = null;
    var editId = null, sig = '', popKey = '', lastQ = '';
    function scriptText() { var s = document.scripts; for (var i = 0; i < s.length; i++) if (!s[i].src && s[i].textContent.indexOf('var API') >= 0) return s[i].textContent; return ''; }
    var API = (/var API\s*=\s*'([^']+)'/.exec(scriptText()) || [])[1];
    if (!API) return;
    function key() { try { return localStorage.getItem('fs-key') || ''; } catch (e) { return ''; } }
    function post(body) { body.key = key(); return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) }).then(function (r) { return r.json(); }); }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function won(n) { return Number(n || 0).toLocaleString('ko-KR'); }
    function uid() { return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
    function norm(s) { return String(s || '').replace(/[\s\-_()（）]/g, '').toLowerCase(); }
    function match(site, q) { var a = norm(site), b = norm(q); return a.length >= 2 && b.length >= 2 && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0); }
    function val(id) { var e = document.getElementById(id); return e ? e.value : ''; }
    function setVal(id, v) { var e = document.getElementById(id); if (e) e.value = v; }
    function find(id) { for (var i = 0; items && i < items.length; i++) if (items[i].id === id) return items[i]; return null; }

    function load() {
      if (loading || saving || !key()) return; loading = true; lastTry = Date.now();
      post({ parts: ['deductions'] }).then(function (r) {
        if (r && r.ok && r.deductions) items = r.deductions;
        else if (r && r.ok) noAccess = true;
      }).catch(function () {}).then(function () { loading = false; refresh(); });
    }
    function save(next, cb) {
      if (saving) return; saving = true;
      post({ action: 'saveDeductions', items: next }).then(function (r) {
        if (!r || !r.ok) throw new Error((r && r.error) || '저장 실패');
        items = r.deductions || next; saving = false; sig = ''; refresh(); cb && cb(null);
      }).catch(function (e) { saving = false; cb && cb(e); });
    }
    function css() {
      if (document.getElementById('dd-css')) return;
      var s = document.createElement('style'); s.id = 'dd-css';
      s.textContent = '#dd-alert{margin:10px 0;padding:10px 14px;border:2px solid #d93025;background:#fdeceb;color:#a50e0e;border-radius:10px;font-size:14px;line-height:1.5}' +
        '#dd-alert b.t{font-size:15px}#dd-alert .dd-r{display:flex;gap:8px;align-items:center;margin-top:4px}#dd-alert .dd-r span{flex:1}' +
        '#dd-panel h3{margin:0 0 4px;font-size:16px}#dd-panel .dd-sub{color:#666;font-size:12px;margin-bottom:8px}' +
        '#dd-panel .dd-form{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}#dd-panel .dd-form input{padding:7px 9px;border:1px solid #bbb;border-radius:6px;font-size:13px}' +
        '#dd-panel button,#dd-alert button,#dd-pop button{padding:6px 12px;border:1px solid #1a56db;background:#fff;color:#1a56db;border-radius:6px;font-size:12px;cursor:pointer}' +
        '#dd-panel #dd-add,#dd-pop button.pri{background:#1a56db;color:#fff}' +
        '#dd-panel .dd-row{display:flex;gap:6px;align-items:center;padding:6px 4px;border-top:1px solid #eee;font-size:13px}#dd-panel .dd-row .dd-t{flex:1;min-width:0;word-break:break-all}' +
        '#dd-panel .dd-row.done .dd-t{text-decoration:line-through;color:#999}#dd-panel .dd-row.edit{background:#fff8e1}#dd-panel .dd-empty{color:#888;font-size:12px;padding:6px 0}' +
        '#dd-pop{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.45);z-index:99999;display:flex;align-items:center;justify-content:center}' +
        '#dd-pop .dd-bx{background:#fff;border:3px solid #d93025;border-radius:14px;max-width:460px;width:92%;padding:18px 20px;box-shadow:0 10px 40px rgba(0,0,0,.35)}' +
        '#dd-pop h4{margin:0 0 8px;color:#a50e0e;font-size:18px}#dd-pop .dd-i{display:flex;gap:8px;align-items:center;padding:8px 0;border-top:1px solid #f0c4c1;font-size:14px;line-height:1.5}#dd-pop .dd-i span{flex:1}' +
        '#dd-pop .dd-bt{display:flex;gap:8px;justify-content:flex-end;margin-top:12px}';
      document.head.appendChild(s);
    }
    function section() { var r = document.getElementById('ccRes'); return r && r.closest ? r.closest('section') : null; }
    function matches() {
      if (!items) return [];
      var qs = [val('cc_name'), val('ccSite')];
      return items.filter(function (d) { if (d.done) return false; for (var i = 0; i < qs.length; i++) if (match(d.site, qs[i])) return true; return false; });
    }
    function line(d) { return '<b>' + esc(d.site) + '</b> · ' + won(d.amount) + '원' + (d.reason ? ' · ' + esc(d.reason) : ''); }

    function buildPanel(sec) {
      var p = document.createElement('section'); p.className = 'card sec'; p.id = 'dd-panel';
      p.innerHTML = '<h3>영업비 공제 대기 목록</h3><div class="dd-sub">영업비에서 차감해야 할 건을 미리 등록해 두면, 단가 계산기에서 같은 발전소로 영업비를 계산할 때 차감 알람이 뜹니다. 발전소명은 목록에서 선택하세요.</div>' +
        '<div class="dd-form"><input id="dd-site" list="ccSiteList" autocomplete="off" placeholder="발전소명 (선택/검색)" style="width:210px">' +
        '<input id="dd-amt" inputmode="numeric" autocomplete="off" placeholder="공제 금액(원)" style="width:130px">' +
        '<input id="dd-reason" autocomplete="off" placeholder="공제 사유 (예: 선지급분, 추가공사비)" style="flex:1;min-width:200px">' +
        '<button type="button" id="dd-add">등록</button><button type="button" id="dd-cancel" style="display:none">취소</button></div>' +
        '<div id="dd-list"></div>';
      sec.parentNode.insertBefore(p, sec.nextSibling);
      return p;
    }
    function formMode() {
      var a = document.getElementById('dd-add'), c = document.getElementById('dd-cancel');
      if (a) a.textContent = editId ? '수정 저장' : '등록';
      if (c) c.style.display = editId ? '' : 'none';
    }
    function renderList() {
      var el = document.getElementById('dd-list'); if (!el) return;
      if (!items.length) { el.innerHTML = '<div class="dd-empty">등록된 공제 항목이 없습니다.</div>'; return; }
      el.innerHTML = items.map(function (d) {
        return '<div class="dd-row' + (d.done ? ' done' : '') + (d.id === editId ? ' edit' : '') + '"><span class="dd-t">' + line(d) + '</span>' +
          '<button type="button" data-dd-edit="' + esc(d.id) + '">수정</button>' +
          (d.done ? '<button type="button" data-dd-undo="' + esc(d.id) + '">되돌리기</button>' : '<button type="button" data-dd-done="' + esc(d.id) + '">차감 완료</button>') +
          '<button type="button" data-dd-del="' + esc(d.id) + '">삭제</button></div>';
      }).join('');
    }
    function renderAlert(ms) {
      var res = document.getElementById('ccRes'), a = document.getElementById('dd-alert');
      if (!ms.length || !res || !res.parentNode) { if (a) a.parentNode.removeChild(a); return; }
      var total = 0; ms.forEach(function (d) { total += Number(d.amount || 0); });
      var h = '<b class="t">⚠️ 영업비 차감 필요</b> — 이 발전소에 공제 대기 항목이 있습니다 (합계 ' + won(total) + '원)' +
        ms.map(function (d) { return '<div class="dd-r"><span>' + line(d) + '</span><button type="button" data-dd-done="' + esc(d.id) + '">차감 완료</button></div>'; }).join('');
      if (!a) { a = document.createElement('div'); a.id = 'dd-alert'; }
      if (a.getAttribute('data-h') !== h) { a.innerHTML = h; a.setAttribute('data-h', h); }
      if (a.nextSibling !== res) res.parentNode.insertBefore(a, res);
    }
    function closePop() { var p = document.getElementById('dd-pop'); if (p) p.parentNode.removeChild(p); }
    function showPop(ms) {
      closePop();
      var total = 0; ms.forEach(function (d) { total += Number(d.amount || 0); });
      var p = document.createElement('div'); p.id = 'dd-pop';
      p.innerHTML = '<div class="dd-bx"><h4>⚠️ 영업비 차감 필요</h4><div style="font-size:13px;color:#555;margin-bottom:6px">선택한 발전소에 공제 대기 항목이 있습니다. 영업비 지급 시 아래 금액을 차감하세요. (합계 <b>' + won(total) + '원</b>)</div>' +
        ms.map(function (d) { return '<div class="dd-i"><span>' + line(d) + '</span><button type="button" data-dd-done="' + esc(d.id) + '">차감 완료</button></div>'; }).join('') +
        '<div class="dd-bt"><button type="button" class="pri" id="dd-pop-ok">확인</button></div></div>';
      document.body.appendChild(p);
    }
    function refresh() {
      if (items === null) return;
      css();
      var sec = section(), p = document.getElementById('dd-panel');
      if (!sec) { if (p) p.parentNode.removeChild(p); renderAlert([]); closePop(); return; }
      if (!p) { p = buildPanel(sec); formMode(); sig = ''; }
      else if (p.previousElementSibling !== sec) sec.parentNode.insertBefore(p, sec.nextSibling);
      var ms = matches();
      var s2 = JSON.stringify(items) + '|' + editId + '|' + ms.map(function (d) { return d.id; }).join(',');
      if (s2 !== sig) { sig = s2; renderList(); renderAlert(ms); }
      var mk = ms.map(function (d) { return d.id; }).join(',');
      if (!ms.length) { popKey = ''; closePop(); }
      else if (mk !== popKey) { popKey = mk; showPop(ms); }
    }
    function update(id, fn) { save(items.map(function (d) { if (d.id !== id) return d; var c = {}; for (var k in d) c[k] = d[k]; fn(c); return c; }), function (e) { if (e) alert('저장 실패: ' + e.message); }); }
    function onClick(ev) {
      var t = ev.target; if (!t || !t.closest) return;
      var b;
      if ((b = t.closest('[data-dd-done]'))) { update(b.getAttribute('data-dd-done'), function (c) { c.done = true; }); return; }
      if ((b = t.closest('[data-dd-undo]'))) { update(b.getAttribute('data-dd-undo'), function (c) { c.done = false; }); return; }
      if ((b = t.closest('[data-dd-del]'))) {
        var id = b.getAttribute('data-dd-del'), d = find(id);
        if (d && confirm('"' + d.site + '" 공제 항목을 삭제할까요?')) save(items.filter(function (x) { return x.id !== id; }), function (e) { if (e) alert('삭제 실패: ' + e.message); });
        return;
      }
      if ((b = t.closest('[data-dd-edit]'))) {
        var d2 = find(b.getAttribute('data-dd-edit')); if (!d2) return;
        editId = d2.id; setVal('dd-site', d2.site); setVal('dd-amt', won(d2.amount)); setVal('dd-reason', d2.reason || ''); formMode(); sig = ''; refresh();
        var si = document.getElementById('dd-site'); if (si) { si.scrollIntoView({ block: 'center' }); si.focus(); }
        return;
      }
      if (t.id === 'dd-pop-ok') { closePop(); return; }
      if (t.id === 'dd-cancel') { editId = null; setVal('dd-site', ''); setVal('dd-amt', ''); setVal('dd-reason', ''); formMode(); sig = ''; refresh(); return; }
      if (t.id === 'dd-add') {
        var site = val('dd-site').trim(), amt = parseInt(val('dd-amt').replace(/[^0-9]/g, ''), 10) || 0, reason = val('dd-reason').trim();
        if (!site) { alert('발전소명을 선택하거나 입력하세요.'); return; }
        if (!amt) { alert('공제 금액을 입력하세요.'); return; }
        var next;
        if (editId) next = items.map(function (d) { if (d.id !== editId) return d; var c = {}; for (var k in d) c[k] = d[k]; c.site = site; c.amount = amt; c.reason = reason; return c; });
        else next = items.concat([{ id: uid(), site: site, amount: amt, reason: reason, done: false }]);
        save(next, function (e) {
          if (e) { alert('저장 실패: ' + e.message); return; }
          editId = null; setVal('dd-site', ''); setVal('dd-amt', ''); setVal('dd-reason', ''); formMode(); sig = ''; refresh();
        });
      }
    }
    function onInput(ev) {
      var t = ev.target; if (!t) return;
      if (t.id === 'dd-amt') { var n = t.value.replace(/[^0-9]/g, ''); t.value = n ? Number(n).toLocaleString('ko-KR') : ''; }
      else if (t.id === 'cc_name' || t.id === 'ccSite') refresh();
    }
    function poll() {
      var q = val('cc_name') + '|' + val('ccSite');
      if (q !== lastQ) { lastQ = q; refresh(); }
      if (items === null && !noAccess && Date.now() - lastTry > 3000) load();
    }
    function observe() { if (!mo) mo = new MutationObserver(function () { clearTimeout(timer); timer = setTimeout(refresh, 150); }); mo.observe(document.body, { childList: true, subtree: true }); }
    function start() {
      load(); observe();
      document.addEventListener('click', onClick);
      document.addEventListener('input', onInput);
      document.addEventListener('change', onInput);
      setInterval(poll, 700);
    }
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
  } catch (e) { try { console.warn('영업비 공제 초기화 실패', e); } catch (_) {} }
})();
