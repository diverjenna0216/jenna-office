/* =========================================================
   레슨나라 — 관리자 모드(#/admin)
   - 이 파일에는 비밀 키(service_role)를 절대 넣지 않습니다.
   - 로그인은 Supabase Auth(이메일+비밀번호)로 받고, 받은 액세스 토큰으로
     RLS 정책(is_lessonnara_admin)이 허용한 테이블만 조회·수정합니다.
   ========================================================= */
window.LNAdmin = (function () {
  'use strict';

  const API = window.LNApi;
  const KEY = 'ln_admin_session_v1';
  const PAGE = 20;
  const STATUS = ['대기', '상담중', '연결완료', '보류'];
  const MEMBER_DETAIL_SELECT = 'm_user_no,m_user_id,m_name,m_sex,m_cell_1,m_cell_2,m_cell_3,m_kakao_id,m_email,m_addr_1,m_addr_2,m_post_1,m_visit_date,m_access_date,m_birth_year,m_lesson_yn,m_teacher_type,m_subject_1,m_subject_kind_1,m_subject_2,m_subject_kind_2,m_instrument_name,m_career,m_school_1,m_major_1,m_graduation_1,m_introduction,m_etc,m_lesson_student,m_lesson_style,m_hope_place,m_sido_1,m_sigungu_1,m_verified';
  const STATUS_CLASS = { '대기': 'wait', '상담중': 'ing', '연결완료': 'done', '보류': 'hold' };

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const num = (n) => Number(n || 0).toLocaleString('ko-KR');
  const dash = (v) => (v == null || String(v).trim() === '' ? '-' : String(v));
  const dateOf = (v) => (v ? String(v).slice(0, 10) : '-');
  const clean = (v) => String(v == null ? '' : v).replace(/[(),*"\\%]/g, ' ').replace(/\s+/g, ' ').trim();
  const enc = (v) => encodeURIComponent(v);

  /* ---------- session ---------- */
  function readSession() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || 'null');
      return (s && s.access_token) ? s : null;
    } catch (e) { return null; }
  }
  function writeSession(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ignore */ } }
  function clearSession() { try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ } }
  let session = readSession();

  const state = {
    tab: 'lessons',
    counts: null,
    lesson: { q: '', status: '', page: 1, rows: [], total: 0, open: null, comments: null, loading: false },
    teacher: { q: '', verified: '', page: 1, rows: [], total: 0, open: null, loading: false },
    member: { q: '', page: 1, rows: [], total: 0, open: null, loading: false },
    pwd: false,
    error: '',
  };

  /* ---------- auth fetch ---------- */
  async function tokenFetch(path, opts) {
    opts = opts || {};
    const headers = Object.assign({
      apikey: API.KEY,
      Authorization: 'Bearer ' + session.access_token,
    }, opts.headers || {});
    return fetch(API.BASE + path, Object.assign({}, opts, { headers: headers }));
  }
  async function refreshToken() {
    if (!session || !session.refresh_token) return false;
    const res = await fetch(API.BASE + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: { apikey: API.KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    });
    if (!res.ok) return false;
    const d = await res.json();
    session = {
      access_token: d.access_token,
      refresh_token: d.refresh_token,
      expires_at: Date.now() + ((d.expires_in || 3600) * 1000),
      email: (d.user && d.user.email) || session.email,
    };
    writeSession(session);
    return true;
  }
  async function authFetch(path, opts, noRetry) {
    if (session && session.expires_at && Date.now() > session.expires_at - 60000) await refreshToken();
    let res = await tokenFetch(path, opts);
    if ((res.status === 401 || res.status === 403) && !noRetry) {
      if (await refreshToken()) res = await tokenFetch(path, opts);
    }
    return res;
  }
  async function apiGet(table, params) {
    const res = await authFetch('/rest/v1/' + table + (params.length ? '?' + params.join('&') : ''), { headers: { Prefer: 'count=exact' } });
    if (!res.ok) {
      if (res.status === 401) sessionExpired();
      throw new Error('조회 실패 (HTTP ' + res.status + ')');
    }
    const rows = await res.json();
    const cr = res.headers.get('content-range') || '';
    const m = cr.match(/\/(\d+|\*)$/);
    return { rows: rows, total: (m && m[1] !== '*') ? parseInt(m[1], 10) : rows.length };
  }
  async function apiPatch(table, filter, body) {
    const res = await authFetch('/rest/v1/' + table + '?' + filter, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      if (res.status === 401) sessionExpired();
      throw new Error('저장 실패 (HTTP ' + res.status + ')');
    }
    return res.json();
  }

  function sessionExpired() {
    session = null;
    clearSession();
    state.error = '로그인 세션이 만료되었습니다. 다시 로그인해 주세요.';
    renderRoot();
  }
  async function apiRpc(fn, args) {
    const res = await authFetch('/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args || {}),
    });
    const text = await res.text();
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + text.slice(0, 120));
    try { return JSON.parse(text); } catch (e) { return text; }
  }

  /* ---------- login ---------- */
  async function login(email, password) {
    const res = await fetch(API.BASE + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { apikey: API.KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), password: password }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = (data && (data.error_description || data.msg || data.message)) || '';
      if (/invalid/i.test(msg) || res.status === 400) throw new Error('이메일 또는 비밀번호가 맞지 않습니다.');
      throw new Error(msg || '로그인에 실패했습니다. (HTTP ' + res.status + ')');
    }
    session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Date.now() + ((data.expires_in || 3600) * 1000),
      email: (data.user && data.user.email) || email,
    };
    let isAdmin = false;
    try { isAdmin = await apiRpc('is_lessonnara_admin') === true; } catch (e) { isAdmin = false; }
    if (!isAdmin) {
      session = null;
      clearSession();
      throw new Error('이 계정은 관리자 권한이 없습니다.');
    }
    writeSession(session);
    state.error = '';
  }

  async function changePassword(pw1, pw2) {
    if (!pw1 || pw1.length < 8) throw new Error('비밀번호는 8자 이상으로 정해주세요.');
    if (pw1 !== pw2) throw new Error('새 비밀번호가 서로 다릅니다.');
    const res = await authFetch('/auth/v1/user', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pw1 }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => null);
      const code = (d && d.error_code) || '';
      if (code === 'same_password') throw new Error('이전과 다른 새 비밀번호를 입력해 주세요.');
      if (code === 'weak_password') throw new Error('더 강한 비밀번호를 사용해 주세요. (8자 이상, 영문·숫자 조합 권장)');
      throw new Error((d && (d.msg || d.message)) || '비밀번호를 바꾸지 못했습니다. (HTTP ' + res.status + ')');
    }
  }

  /* ---------- filters ---------- */
  function searchGroup(cols, value) {
    const c = clean(value);
    if (!c) return null;
    const items = cols.map((col) => col + '.ilike.*' + c + '*');
    const digits = c.replace(/[^0-9]/g, '');
    if (digits.length >= 3) {
      cols.filter((x) => /_digits$/.test(x)).forEach((col) => items.push(col + '.ilike.*' + digits + '*'));
    }
    return 'or=(' + enc(items.join(',')) + ')';
  }

  function lessonParams() {
    const s = state.lesson;
    const p = ['select=bd_idx,bd_writer,bd_cell,bd_kakao_id,bd_email,bd_addr_1,bd_addr_2,bd_post_1,bd_subject_1,bd_subject_kind_1,bd_subject_2,bd_subject_kind_2,bd_etc,bd_etc_data,bd_reg_date,bd_hope_day,bd_lesson_cnt,bd_lesson_min,bd_scholarship,bd_hope_place,bd_lesson_form,bd_content,bd_sex,bd_birth_year,bd_study_level,bd_contact_time,bd_purpose'];
    const q = searchGroup(['bd_writer', 'bd_cell', 'bd_cell_digits', 'bd_kakao_id', 'bd_addr_1', 'bd_addr_2', 'bd_etc_data', 'bd_subject'], s.q);
    if (q) p.push(q);
    if (s.status === '대기') p.push('or=(' + enc('bd_etc.is.null,bd_etc.eq.대기') + ')');
    else if (s.status) p.push('bd_etc=eq.' + enc(s.status));
    p.push('order=bd_reg_date.desc.nullslast,bd_idx.desc');
    return p;
  }

  function teacherParams() {
    const s = state.teacher;
    const p = ['select=m_user_no,m_name,m_sex,m_cell_1,m_cell_2,m_cell_3,m_cell_digits,m_kakao_id,m_email,m_addr_1,m_addr_2,m_post_1,m_visit_date,m_subject_1,m_subject_kind_1,m_subject_2,m_subject_kind_2,m_instrument_name,m_career,m_teacher_type,m_school_1,m_major_1,m_graduation_1,m_introduction,m_etc,m_verified,m_lesson_student,m_lesson_style,m_hope_place,m_sido_1,m_sigungu_1,m_lesson_yn'];
    p.push('m_lesson_yn=eq.1');
    const q = clean(s.q);
    if (q) {
      const items = ['m_name', 'm_kakao_id', 'm_sido_1', 'm_sigungu_1', 'm_addr_1', 'm_instrument_name', 'm_major_1'].map((col) => col + '.ilike.*' + q + '*');
      const digits = q.replace(/[^0-9]/g, '');
      if (digits.length >= 3) items.push('m_cell_digits.ilike.*' + digits + '*');
      const codes = API.codesFor(q);
      if (codes) {
        items.push('and(m_subject_1.eq.' + codes.s + ',m_subject_kind_1.eq.' + codes.k + ')');
        items.push('and(m_subject_2.eq.' + codes.s + ',m_subject_kind_2.eq.' + codes.k + ')');
      }
      p.push('or=(' + enc(items.join(',')) + ')');
    }
    if (s.verified === 'y') p.push('m_verified=is.true');
    if (s.verified === 'n') p.push('m_verified=is.false');
    p.push('order=m_visit_date.desc.nullslast,m_user_no.desc');
    return p;
  }

  function memberParams() {
    const s = state.member;
    const p = ['select=m_user_no,m_user_id,m_name,m_sex,m_cell_1,m_cell_2,m_cell_3,m_cell_digits,m_kakao_id,m_email,m_addr_1,m_addr_2,m_post_1,m_visit_date,m_lesson_yn,m_birth_year,m_teacher_type,m_subject_1,m_subject_kind_1,m_instrument_name'];
    const q = searchGroup(['m_name', 'm_user_id', 'm_cell_digits', 'm_kakao_id', 'm_email', 'm_addr_1'], s.q);
    if (q) p.push(q);
    p.push('order=m_visit_date.desc.nullslast,m_user_no.desc');
    return p;
  }

  /* ---------- formatters ---------- */
  function phoneOf(r, keys) {
    const v = keys.map((k) => String(r[k] == null ? '' : r[k]).trim()).filter(Boolean);
    if (!v.length) return '';
    if (v.length >= 3 && v[0].length <= 3) return v.slice(0, 3).join('-');
    return v.join('-');
  }
  function lessonSubject(r) {
    const names = API.parseNames(r.bd_etc_data);
    const a = names.subject_name1 || API.instrumentLabel(r.bd_subject_1, r.bd_subject_kind_1);
    const b = names.subject_name2 || (r.bd_subject_2 ? API.instrumentLabel(r.bd_subject_2, r.bd_subject_kind_2) : '');
    return [a, b].filter(Boolean).join(' / ') || '과목 미기재';
  }
  function teacherSubject(r) {
    const a = r.m_instrument_name || API.instrumentLabel(r.m_subject_1, r.m_subject_kind_1);
    const b = r.m_subject_2 ? API.kindLabel(r.m_subject_2, r.m_subject_kind_2) : '';
    return [a, b].filter(Boolean).join(' / ') || '과목 미기재';
  }
  function statusOf(r) { return (r.bd_etc && String(r.bd_etc).trim()) || '대기'; }
  function statusChip(s) {
    return '<span class="adm-st adm-' + (STATUS_CLASS[s] || 'wait') + '">' + esc(s) + '</span>';
  }
  function phoneLinks(phone) {
    if (!phone || phone === '-') return '<span class="adm-dim">-</span>';
    const tel = phone.replace(/[^0-9+]/g, '');
    return '<a class="adm-tel" href="tel:' + esc(tel) + '">' + esc(phone) + '</a>' +
      '<button class="adm-copy" type="button" data-admin-action="copy" data-copy="' + esc(phone) + '" aria-label="전화번호 복사">복사</button>';
  }
  function field(label, value) {
    return '<div class="adm-field"><dt>' + esc(label) + '</dt><dd>' + (value == null || value === '' ? '<span class="adm-dim">-</span>' : value) + '</dd></div>';
  }

  /* ---------- shell ---------- */
  function page() {
    const html =
      '<section class="adm-head"><div class="container">' +
        '<div class="adm-head-row">' +
          '<div><span class="adm-badge">ADMIN</span>' +
            '<h1>레슨나라 관리자 모드</h1>' +
            '<p>레슨 신청·선생님·회원 정보를 확인하고 처리 상태를 관리합니다. 관리자 계정으로 로그인한 경우에만 데이터가 표시됩니다.</p>' +
          '</div>' +
          '<div id="adm-who"></div>' +
        '</div>' +
      '</div></section>' +
      '<div class="page-body"><div class="container"><div id="admin-root"><div class="list-loading">불러오는 중…</div></div></div></div>';
    return { title: '관리자 — 레슨나라', html: html, after: function () { renderRoot(); } };
  }

  function renderRoot() {
    const root = document.getElementById('admin-root');
    if (!root) return;
    if (!session) {
      root.innerHTML = loginHtml();
      const who = document.getElementById('adm-who');
      if (who) who.innerHTML = '';
      const input = document.getElementById('adm-email');
      if (input) setTimeout(() => input.focus({ preventScroll: true }), 80);
      return;
    }
    root.innerHTML = dashboardHtml();
    renderWho();
    paintCounts();
    switchTab(state.tab, true);
  }

  function renderWho() {
    const who = document.getElementById('adm-who');
    if (!who) return;
    who.innerHTML =
      '<span class="adm-who-mail">' + esc((session && session.email) || '') + '</span>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-admin-action="pwd-open">비밀번호 변경</button>' +
      '<button class="btn btn-primary btn-sm" type="button" data-admin-action="logout">로그아웃</button>';
  }

  function loginHtml() {
    return '<div class="adm-login">' +
      '<div class="adm-login-card">' +
        '<span class="adm-badge">ADMIN</span>' +
        '<h2>관리자 로그인</h2>' +
        '<p class="adm-login-desc">관리자 계정으로만 접속할 수 있습니다. 계정이 없으신가요? 관리자에게 문의해 주세요.</p>' +
        (state.error ? '<div class="adm-alert" role="alert">' + esc(state.error) + '</div>' : '') +
        '<form id="adm-login-form" autocomplete="on">' +
          '<label class="adm-label" for="adm-email">이메일</label>' +
          '<input class="input" id="adm-email" name="email" type="email" autocomplete="username" placeholder="lesson_nara@naver.com" required />' +
          '<label class="adm-label" for="adm-pw">비밀번호</label>' +
          '<input class="input" id="adm-pw" name="password" type="password" autocomplete="current-password" placeholder="비밀번호" required />' +
          '<button class="btn btn-primary btn-block adm-login-btn" type="submit" id="adm-login-btn">로그인</button>' +
        '</form>' +
        '<p class="adm-login-foot">비밀번호를 잊으셨다면 관리자 메일로 문의해 주세요.</p>' +
      '</div>' +
    '</div>';
  }

  function dashboardHtml() {
    return '<div class="adm-summary" id="adm-summary">' +
        summaryCard('레슨 신청', 'lesson', 't_bbs_type_formail 총 건수') +
        summaryCard('대기 중', 'wait', '아직 처리하지 않은 신청') +
        summaryCard('선생님', 'teacher', '공개 프로필 등록 선생님') +
        summaryCard('전체 회원', 'member', '가입 회원 전체') +
      '</div>' +
      '<div class="adm-tabs" role="tablist" aria-label="관리자 메뉴">' +
        tabBtn('lessons', '레슨 신청 관리') +
        tabBtn('teachers', '선생님 관리') +
        tabBtn('members', '전체 회원') +
      '</div>' +
      '<div id="adm-panel"></div>' +
      '<div id="adm-pwd"></div>';
  }

  function summaryCard(label, key, hint) {
    return '<div class="adm-card"><span class="adm-card-label">' + esc(label) + '</span>' +
      '<b class="adm-card-value" id="adm-count-' + key + '">–</b>' +
      '<span class="adm-card-hint">' + esc(hint) + '</span></div>';
  }
  function tabBtn(key, label) {
    return '<button class="adm-tab" type="button" role="tab" data-admin-action="tab" data-tab="' + key + '" aria-selected="false">' + esc(label) + '</button>';
  }

  function paintCounts() {
    apiGet('t_bbs_type_formail', ['select=bd_idx', 'limit=1']).then((r) => setCount('lesson', r.total)).catch(() => {});
    apiGet('t_bbs_type_formail', ['select=bd_idx', 'limit=1', 'or=(' + enc('bd_etc.is.null,bd_etc.eq.대기') + ')']).then((r) => setCount('wait', r.total)).catch(() => {});
    apiGet('t_member', ['select=m_user_no', 'limit=1', 'm_lesson_yn=eq.1']).then((r) => setCount('teacher', r.total)).catch(() => {});
    apiGet('t_member', ['select=m_user_no', 'limit=1']).then((r) => setCount('member', r.total)).catch(() => {});
  }
  function setCount(key, v) {
    const el = document.getElementById('adm-count-' + key);
    if (el) el.textContent = num(v);
  }

  /* ---------- tabs & panels ---------- */
  function switchTab(tab, force) {
    state.tab = tab;
    document.querySelectorAll('[data-admin-action="tab"]').forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    const panel = document.getElementById('adm-panel');
    if (!panel) return;
    panel.innerHTML = tab === 'lessons' ? lessonsPanel() : tab === 'teachers' ? teachersPanel() : membersPanel();
    if (tab === 'lessons') { loadLessons(force); }
    else if (tab === 'teachers') { loadTeachers(force); }
    else { loadMembers(force); }
  }

  function toolbar(idPrefix, q, extra) {
    return '<div class="adm-toolbar">' +
      '<div class="field-inline grow adm-search">' +
        '<input class="input" id="' + idPrefix + '-q" type="search" value="' + esc(q) + '" placeholder="' + esc(extra.placeholder) + '" aria-label="' + esc(extra.placeholder) + '" />' +
      '</div>' +
      (extra.select || '') +
      '<button class="btn btn-primary btn-sm" type="button" data-admin-action="' + idPrefix + '-search">검색</button>' +
      (q || extra.dirty ? '<button class="btn btn-ghost btn-sm" type="button" data-admin-action="' + idPrefix + '-reset">초기화</button>' : '') +
    '</div>';
  }

  function lessonsPanel() {
    const s = state.lesson;
    const sel = '<select class="input adm-select" id="adm-lesson-status" aria-label="진행 상태 필터">' +
      '<option value="">상태 전체</option>' +
      STATUS.map((st) => '<option value="' + esc(st) + '"' + (s.status === st ? ' selected' : '') + '>' + esc(st) + '</option>').join('') +
      '</select>';
    return toolbar('adm-lesson', s.q, { placeholder: '이름·연락처·지역·악기 검색', select: sel, dirty: !!s.status }) +
      '<p class="adm-note">신청 <b id="adm-lesson-total">–</b>건 · 최신 신청 순</p>' +
      '<div class="adm-list" id="adm-lesson-list"><div class="list-loading">불러오는 중…</div></div>' +
      '<div class="adm-pager" id="adm-lesson-pager"></div>' +
      '<div id="adm-lesson-detail"></div>';
  }

  function teachersPanel() {
    const s = state.teacher;
    const sel = '<select class="input adm-select" id="adm-teacher-verified" aria-label="전공 인증 필터">' +
      '<option value="">인증 전체</option>' +
      '<option value="y"' + (s.verified === 'y' ? ' selected' : '') + '>전공 인증</option>' +
      '<option value="n"' + (s.verified === 'n' ? ' selected' : '') + '>미인증</option>' +
      '</select>';
    return toolbar('adm-teacher', s.q, { placeholder: '실명·연락처·카톡·과목·지역 검색', select: sel, dirty: !!s.verified }) +
      '<p class="adm-note">공개 프로필 선생님 <b id="adm-teacher-total">–</b>명 · 최근 등록 순</p>' +
      '<div class="adm-list" id="adm-teacher-list"><div class="list-loading">불러오는 중…</div></div>' +
      '<div class="adm-pager" id="adm-teacher-pager"></div>' +
      '<div id="adm-teacher-detail"></div>';
  }

  function membersPanel() {
    const s = state.member;
    return toolbar('adm-member', s.q, { placeholder: '이름·아이디·연락처·이메일 검색' }) +
      '<p class="adm-note">전체 회원 <b id="adm-member-total">–</b>명 · 최근 가입 순</p>' +
      '<div class="adm-list" id="adm-member-list"><div class="list-loading">불러오는 중…</div></div>' +
      '<div class="adm-pager" id="adm-member-pager"></div>' +
      '<div id="adm-member-detail"></div>';
  }

  /* ---------- lessons ---------- */
  async function loadLessons() {
    const s = state.lesson;
    const list = document.getElementById('adm-lesson-list');
    if (!list) return;
    s.loading = true;
    list.innerHTML = '<div class="list-loading">불러오는 중…</div>';
    try {
      const params = lessonParams();
      params.push('limit=' + PAGE, 'offset=' + ((s.page - 1) * PAGE));
      const res = await apiGet('t_bbs_type_formail', params);
      s.rows = res.rows; s.total = res.total;
      paintLessons();
    } catch (err) {
      list.innerHTML = '<div class="adm-empty">' + esc(err.message || '목록을 불러오지 못했습니다.') + '</div>';
    } finally { s.loading = false; }
  }

  function paintLessons() {
    const s = state.lesson;
    const list = document.getElementById('adm-lesson-list');
    if (!list) return;
    const totalEl = document.getElementById('adm-lesson-total');
    if (totalEl) totalEl.textContent = num(s.total);
    if (!s.rows.length) {
      list.innerHTML = '<div class="adm-empty">조건에 맞는 레슨 신청이 없습니다.</div>';
    } else {
      list.innerHTML = '<div class="adm-row adm-row-head">' +
          '<span>신청자</span><span>연락처</span><span>과목</span><span>지역</span><span>신청일</span><span>상태</span>' +
        '</div>' + s.rows.map((r) => {
        return '<button class="adm-row" type="button" data-admin-action="lesson-open" data-id="' + r.bd_idx + '">' +
          '<span class="adm-name">' + esc(dash(r.bd_writer)) + '</span>' +
          '<span class="adm-mono">' + esc(dash(r.bd_cell)) + '</span>' +
          '<span>' + esc(lessonSubject(r)) + '</span>' +
          '<span class="adm-addr">' + esc([r.bd_addr_1, r.bd_addr_2].filter(Boolean).join(' ').slice(0, 26) || '-') + '</span>' +
          '<span class="adm-date">' + esc(dateOf(r.bd_reg_date)) + '</span>' +
          '<span>' + statusChip(statusOf(r)) + '</span>' +
        '</button>';
      }).join('');
    }
    paintPager('lesson', s, () => loadLessons());
  }

  function lessonDetailHtml(r) {
    const names = API.parseNames(r.bd_etc_data);
    const phone = String(r.bd_cell || '').trim();
    const addr = [r.bd_addr_1, r.bd_addr_2].filter(Boolean).join(' ');
    return '<div class="adm-detail card">' +
      '<div class="adm-detail-head">' +
        '<div><span class="adm-detail-kicker">레슨 신청 #' + esc(r.bd_idx) + '</span>' +
          '<h2>' + esc(dash(r.bd_writer)) + ' 님</h2>' +
          '<p>' + esc(lessonSubject(r)) + ' · ' + esc(dateOf(r.bd_reg_date)) + ' 접수</p></div>' +
        '<button class="adm-close" type="button" data-admin-action="detail-close" data-tab="lessons" aria-label="상세 닫기">✕</button>' +
      '</div>' +
      '<div class="adm-status-row">' +
        '<label for="adm-status-select"><b>진행 상태</b></label>' +
        '<select class="input adm-select" id="adm-status-select" data-admin-action="status-set" data-id="' + esc(r.bd_idx) + '">' +
          STATUS.map((st) => '<option value="' + esc(st) + '"' + (statusOf(r) === st ? ' selected' : '') + '>' + esc(st) + '</option>').join('') +
        '</select>' +
        '<span class="adm-save-hint" id="adm-status-hint"></span>' +
      '</div>' +
      '<dl class="adm-fields">' +
        field('신청자 실명', esc(dash(r.bd_writer))) +
        field('휴대폰', phoneLinks(phone)) +
        field('카카오톡 ID', esc(dash(r.bd_kakao_id))) +
        field('이메일', r.bd_email ? '<a href="mailto:' + esc(r.bd_email) + '">' + esc(r.bd_email) + '</a>' : '') +
        field('상세주소', esc(addr || '-') + (r.bd_post_1 ? ' <span class="adm-dim">(' + esc(r.bd_post_1) + ')</span>' : '')) +
        field('희망 과목', esc(lessonSubject(r)) + (names.subject_name1 ? ' <span class="adm-dim">(' + esc(names.subject_name1) + ')</span>' : '')) +
        field('학년', esc(dash(API.label(API.SCHOLARSHIP, r.bd_scholarship)))) +
        field('성별·출생', (r.bd_sex === 1 ? '남' : r.bd_sex === 2 ? '여' : '-') + ' / ' + esc(dash(r.bd_birth_year))) +
        field('레슨 형태', esc(dash(r.bd_lesson_form))) +
        field('횟수·시간', esc(dash(API.label(API.LESSON_CNT, r.bd_lesson_cnt))) + ' / ' + esc(dash(API.label(API.LESSON_MIN, r.bd_lesson_min)))) +
        field('희망 요일', esc(dash(r.bd_hope_day))) +
        field('희망 장소', esc(dash(r.bd_hope_place))) +
        field('수준', esc(dash(API.label(API.STUDY_LEVEL, r.bd_study_level)))) +
        field('연락 가능 시간', esc(dash(r.bd_contact_time))) +
      '</dl>' +
      '<div class="adm-block"><h3>신청 본문</h3><p class="adm-content">' + (r.bd_content ? esc(r.bd_content) : '<span class="adm-dim">작성된 내용이 없습니다.</span>') + '</p></div>' +
      '<div class="adm-block"><h3>지원 댓글</h3><div id="adm-comments"><span class="adm-dim">불러오는 중…</span></div></div>' +
    '</div>';
  }

  async function openLesson(id) {
    const box = document.getElementById('adm-lesson-detail');
    if (!box) return;
    state.lesson.open = Number(id);
    box.innerHTML = '<div class="list-loading">신청 상세를 불러오는 중…</div>';
    try {
      const res = await apiGet('t_bbs_type_formail', ['select=*', 'bd_idx=eq.' + encodeURIComponent(id), 'limit=1']);
      const row = res.rows[0];
      if (!row) throw new Error('해당 신청을 찾을 수 없습니다. (권한이 없거나 삭제된 글)');
      box.innerHTML = lessonDetailHtml(row);
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
      loadComments(row.bd_idx);
    } catch (err) {
      box.innerHTML = '<div class="adm-empty">' + esc(err.message || '상세를 불러오지 못했습니다.') + '</div>';
    }
  }

  async function loadComments(bdIdx) {
    const box = document.getElementById('adm-comments');
    if (!box) return;
    try {
      const res = await apiGet('t_bbs_comment', ['select=bc_idx,bc_writer,bc_comment,bc_reg_date,bm_bbs_code', 'bd_idx=eq.' + encodeURIComponent(bdIdx), 'order=bc_reg_date.asc', 'limit=50']);
      box.innerHTML = res.rows.length
        ? res.rows.map((c) => '<div class="adm-comment"><div class="adm-comment-head"><b>' + esc(dash(c.bc_writer)) + '</b>' +
            '<span>' + esc(dateOf(c.bc_reg_date)) + (c.bm_bbs_code === 9 ? ' · 관리자' : ' · 지원') + '</span></div>' +
            '<p>' + esc(c.bc_comment || '') + '</p></div>').join('')
        : '<span class="adm-dim">등록된 댓글이 없습니다.</span>';
    } catch (err) {
      box.innerHTML = '<span class="adm-dim">댓글을 불러오지 못했습니다.</span>';
    }
  }

  /* ---------- teachers ---------- */
  async function loadTeachers() {
    const s = state.teacher;
    const list = document.getElementById('adm-teacher-list');
    if (!list) return;
    s.loading = true;
    list.innerHTML = '<div class="list-loading">불러오는 중…</div>';
    try {
      const params = teacherParams();
      params.push('limit=' + PAGE, 'offset=' + ((s.page - 1) * PAGE));
      const res = await apiGet('t_member', params);
      s.rows = res.rows; s.total = res.total;
      paintTeachers();
    } catch (err) {
      list.innerHTML = '<div class="adm-empty">' + esc(err.message || '목록을 불러오지 못했습니다.') + '</div>';
    } finally { s.loading = false; }
  }

  function paintTeachers() {
    const s = state.teacher;
    const list = document.getElementById('adm-teacher-list');
    if (!list) return;
    const totalEl = document.getElementById('adm-teacher-total');
    if (totalEl) totalEl.textContent = num(s.total);
    if (!s.rows.length) {
      list.innerHTML = '<div class="adm-empty">조건에 맞는 선생님이 없습니다.</div>';
    } else {
      list.innerHTML = '<div class="adm-row adm-row-head adm-row-6">' +
          '<span>선생님</span><span>연락처</span><span>과목</span><span>지역</span><span>등록일</span><span>전공 인증</span>' +
        '</div>' + s.rows.map((r) => {
        const phone = phoneOf(r, ['m_cell_1', 'm_cell_2', 'm_cell_3']);
        return '<button class="adm-row adm-row-6" type="button" data-admin-action="teacher-open" data-id="' + r.m_user_no + '">' +
          '<span class="adm-name">' + esc(dash(r.m_name)) + (r.m_verified ? ' <span class="adm-st adm-done">인증</span>' : '') + '</span>' +
          '<span class="adm-mono">' + esc(dash(phone)) + '</span>' +
          '<span>' + esc(teacherSubject(r)) + '</span>' +
          '<span class="adm-addr">' + esc([r.m_sido_1, r.m_sigungu_1].filter(Boolean).join(' ') || '-') + '</span>' +
          '<span class="adm-date">' + esc(dateOf(r.m_visit_date)) + '</span>' +
          '<span>' + (r.m_verified ? '<span class="adm-st adm-done">전공 인증</span>' : '<span class="adm-st adm-wait">미인증</span>') + '</span>' +
        '</button>';
      }).join('');
    }
    paintPager('teacher', s, () => loadTeachers());
  }

  function teacherDetailHtml(r) {
    const phone = phoneOf(r, ['m_cell_1', 'm_cell_2', 'm_cell_3']);
    const addr = [r.m_addr_1, r.m_addr_2].filter(Boolean).join(' ');
    const area = [r.m_sido_1, r.m_sigungu_1].filter(Boolean).join(' ');
    return '<div class="adm-detail card">' +
      '<div class="adm-detail-head">' +
        '<div><span class="adm-detail-kicker">선생님 #' + esc(r.m_user_no) + '</span>' +
          '<h2>' + esc(dash(r.m_name)) + ' 선생님</h2>' +
          '<p>' + esc(teacherSubject(r)) + ' · ' + esc(area || '지역 미기재') + '</p></div>' +
        '<button class="adm-close" type="button" data-admin-action="detail-close" data-tab="teachers" aria-label="상세 닫기">✕</button>' +
      '</div>' +
      '<div class="adm-verify-row">' +
        '<div><b>전공 인증 배지</b><p>승인하면 공개 선생님 목록(#/teachers)에 &lsquo;전공 인증&rsquo; 배지가 바로 표시됩니다.</p></div>' +
        '<span id="adm-verify-state">' + (r.m_verified ? '<span class="adm-st adm-done">전공 인증</span>' : '<span class="adm-st adm-wait">미인증</span>') + '</span>' +
        '<button class="btn ' + (r.m_verified ? 'btn-ghost' : 'btn-primary') + ' btn-sm" type="button" data-admin-action="verify-toggle" data-id="' + esc(r.m_user_no) + '" data-next="' + (r.m_verified ? 'false' : 'true') + '">' +
          (r.m_verified ? '전공 인증 해제' : '전공 인증 승인') + '</button>' +
      '</div>' +
      '<dl class="adm-fields">' +
        field('실명', esc(dash(r.m_name))) +
        field('휴대폰', phoneLinks(phone)) +
        field('카카오톡 ID', esc(dash(r.m_kakao_id))) +
        field('이메일', r.m_email ? '<a href="mailto:' + esc(r.m_email) + '">' + esc(r.m_email) + '</a>' : '') +
        field('거주지', esc(addr || '-') + (r.m_post_1 ? ' <span class="adm-dim">(' + esc(r.m_post_1) + ')</span>' : '')) +
        field('가능 지역', esc(area || '-')) +
        field('과목', esc(teacherSubject(r))) +
        field('희망 장소', esc(dash(r.m_hope_place))) +
        field('학력', esc(dash(r.m_school_1)) + (r.m_graduation_1 ? ' · ' + esc(r.m_graduation_1) : '')) +
        field('전공', esc(dash(r.m_major_1))) +
        field('경력', esc(dash(API.label(API.CAREER, r.m_career)))) +
        field('선생님 구분', esc(dash(API.label(API.TEACHER_TYPE, r.m_teacher_type)))) +
        field('레슨 대상', esc(dash(r.m_lesson_student))) +
        field('레슨 방식', esc(dash(r.m_lesson_style))) +
        field('등록일', esc(dateOf(r.m_visit_date))) +
      '</dl>' +
      '<div class="adm-block"><h3>자기소개(원문)</h3><p class="adm-content">' + (r.m_etc ? esc(r.m_etc) : '<span class="adm-dim">작성된 자기소개가 없습니다.</span>') + '</p></div>' +
      '<div class="adm-block"><h3>레슨 안내 문구</h3><p class="adm-content">' + (r.m_introduction ? esc(r.m_introduction) : '<span class="adm-dim">작성된 내용이 없습니다.</span>') + '</p></div>' +
    '</div>';
  }

  async function openTeacher(id) {
    const box = document.getElementById('adm-teacher-detail');
    if (!box) return;
    state.teacher.open = Number(id);
    box.innerHTML = '<div class="list-loading">선생님 상세를 불러오는 중…</div>';
    try {
      const res = await apiGet('t_member', ['select=' + MEMBER_DETAIL_SELECT, 'm_user_no=eq.' + encodeURIComponent(id), 'limit=1']);
      const row = res.rows[0];
      if (!row) throw new Error('해당 선생님을 찾을 수 없습니다.');
      box.innerHTML = teacherDetailHtml(row);
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      box.innerHTML = '<div class="adm-empty">' + esc(err.message || '상세를 불러오지 못했습니다.') + '</div>';
    }
  }

  async function toggleVerify(id, next, btn) {
    const on = next === 'true';
    if (btn) btn.disabled = true;
    try {
      await apiPatch('t_member', 'm_user_no=eq.' + encodeURIComponent(id), { m_verified: on });
      const st = document.getElementById('adm-verify-state');
      if (st) st.innerHTML = on ? '<span class="adm-st adm-done">전공 인증</span>' : '<span class="adm-st adm-wait">미인증</span>';
      if (btn) {
        btn.dataset.next = on ? 'false' : 'true';
        btn.textContent = on ? '전공 인증 해제' : '전공 인증 승인';
        btn.className = 'btn ' + (on ? 'btn-ghost' : 'btn-primary') + ' btn-sm';
      }
      toastAdmin(on ? '전공 인증을 승인했습니다.' : '전공 인증을 해제했습니다.');
      loadTeachers();
    } catch (err) {
      toastAdmin(err.message || '저장하지 못했습니다.');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /* ---------- members ---------- */
  async function loadMembers() {
    const s = state.member;
    const list = document.getElementById('adm-member-list');
    if (!list) return;
    list.innerHTML = '<div class="list-loading">불러오는 중…</div>';
    try {
      const params = memberParams();
      params.push('limit=' + PAGE, 'offset=' + ((s.page - 1) * PAGE));
      const res = await apiGet('t_member', params);
      s.rows = res.rows; s.total = res.total;
      paintMembers();
    } catch (err) {
      list.innerHTML = '<div class="adm-empty">' + esc(err.message || '목록을 불러오지 못했습니다.') + '</div>';
    }
  }

  function paintMembers() {
    const s = state.member;
    const list = document.getElementById('adm-member-list');
    if (!list) return;
    const totalEl = document.getElementById('adm-member-total');
    if (totalEl) totalEl.textContent = num(s.total);
    if (!s.rows.length) {
      list.innerHTML = '<div class="adm-empty">조건에 맞는 회원이 없습니다.</div>';
    } else {
      list.innerHTML = '<div class="adm-row adm-row-5 adm-row-head">' +
          '<span>이름</span><span>연락처</span><span>이메일</span><span>가입일</span><span>구분</span>' +
        '</div>' + s.rows.map((r) => {
        const phone = phoneOf(r, ['m_cell_1', 'm_cell_2', 'm_cell_3']);
        return '<button class="adm-row adm-row-5" type="button" data-admin-action="member-open" data-id="' + r.m_user_no + '">' +
          '<span class="adm-name">' + esc(dash(r.m_name)) + '</span>' +
          '<span class="adm-mono">' + esc(dash(phone)) + '</span>' +
          '<span class="adm-mail">' + esc(dash(r.m_email)) + '</span>' +
          '<span class="adm-date">' + esc(dateOf(r.m_visit_date)) + '</span>' +
          '<span>' + (r.m_lesson_yn === 1 ? '<span class="adm-st adm-ing">선생님</span>' : '<span class="adm-st adm-wait">회원</span>') + '</span>' +
        '</button>';
      }).join('');
    }
    paintPager('member', s, () => loadMembers());
  }

  async function openMember(id) {
    const box = document.getElementById('adm-member-detail');
    if (!box) return;
    box.innerHTML = '<div class="list-loading">회원 정보를 불러오는 중…</div>';
    try {
      const res = await apiGet('t_member', ['select=' + MEMBER_DETAIL_SELECT, 'm_user_no=eq.' + encodeURIComponent(id), 'limit=1']);
      const r = res.rows[0];
      if (!r) throw new Error('해당 회원을 찾을 수 없습니다.');
      const phone = phoneOf(r, ['m_cell_1', 'm_cell_2', 'm_cell_3']);
      const addr = [r.m_addr_1, r.m_addr_2].filter(Boolean).join(' ');
      box.innerHTML = '<div class="adm-detail card">' +
        '<div class="adm-detail-head">' +
          '<div><span class="adm-detail-kicker">회원 #' + esc(r.m_user_no) + '</span>' +
            '<h2>' + esc(dash(r.m_name)) + '</h2>' +
            '<p>' + (r.m_lesson_yn === 1 ? '선생님 회원' : '일반 회원') + ' · 가입 ' + esc(dateOf(r.m_visit_date)) + '</p></div>' +
          '<button class="adm-close" type="button" data-admin-action="detail-close" data-tab="members" aria-label="상세 닫기">✕</button>' +
        '</div>' +
        '<dl class="adm-fields">' +
          field('이름', esc(dash(r.m_name))) +
          field('아이디', esc(dash(r.m_user_id))) +
          field('휴대폰', phoneLinks(phone)) +
          field('카카오톡 ID', esc(dash(r.m_kakao_id))) +
          field('이메일', r.m_email ? '<a href="mailto:' + esc(r.m_email) + '">' + esc(r.m_email) + '</a>' : '') +
          field('주소', esc(addr || '-')) +
          field('과목', esc(teacherSubject(r))) +
          field('출생연도', esc(dash(r.m_birth_year))) +
          field('가입일', esc(dateOf(r.m_visit_date))) +
          field('최근 접속', esc(dateOf(r.m_access_date))) +
        '</dl>' +
      '</div>';
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      box.innerHTML = '<div class="adm-empty">' + esc(err.message || '회원 정보를 불러오지 못했습니다.') + '</div>';
    }
  }

  /* ---------- pager ---------- */
  function paintPager(kind, s, reload) {
    const el = document.getElementById('adm-' + kind + '-pager');
    if (!el) return;
    const pages = Math.max(1, Math.ceil(s.total / PAGE));
    if (pages <= 1) { el.innerHTML = ''; return; }
    const cur = s.page;
    let start = Math.max(1, cur - 2);
    const end = Math.min(pages, start + 4);
    start = Math.max(1, end - 4);
    let html = '<button class="adm-page" type="button" data-admin-action="page" data-kind="' + kind + '" data-page="' + (cur - 1) + '"' + (cur <= 1 ? ' disabled' : '') + '>이전</button>';
    for (let i = start; i <= end; i++) {
      html += '<button class="adm-page' + (i === cur ? ' on' : '') + '" type="button" data-admin-action="page" data-kind="' + kind + '" data-page="' + i + '"' + (i === cur ? ' aria-current="page"' : '') + '>' + i + '</button>';
    }
    html += '<button class="adm-page" type="button" data-admin-action="page" data-kind="' + kind + '" data-page="' + (cur + 1) + '"' + (cur >= pages ? ' disabled' : '') + '>다음</button>';
    html += '<span class="adm-page-info">' + cur + ' / ' + pages + '</span>';
    el.innerHTML = html;
    el.dataset.reload = '';
  }

  /* ---------- password ---------- */
  function pwdHtml() {
    return '<div class="adm-detail card adm-pwd-card">' +
      '<div class="adm-detail-head"><div><h2>비밀번호 변경</h2><p>관리자 계정의 비밀번호를 새로 정합니다. 변경 후에는 새 비밀번호로 로그인하세요.</p></div>' +
      '<button class="adm-close" type="button" data-admin-action="pwd-close" aria-label="닫기">✕</button></div>' +
      '<div class="adm-pwd-form">' +
        '<label class="adm-label" for="adm-pw1">새 비밀번호</label>' +
        '<input class="input" id="adm-pw1" type="password" autocomplete="new-password" placeholder="8자 이상" />' +
        '<label class="adm-label" for="adm-pw2">새 비밀번호 확인</label>' +
        '<input class="input" id="adm-pw2" type="password" autocomplete="new-password" placeholder="한 번 더 입력" />' +
        '<button class="btn btn-primary btn-sm" type="button" data-admin-action="pwd-save">비밀번호 변경</button>' +
      '</div>' +
      '<p class="adm-hint-line">비밀번호를 잊었을 때는 관리자 메일(lesson_nara@naver.com)로 재설정을 요청해 주세요.</p>' +
    '</div>';
  }

  /* ---------- toast ---------- */
  let toastTimer = null;
  function toastAdmin(msg) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    let el = root.querySelector('.toast.adm-toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast adm-toast';
      root.appendChild(el);
    }
    el.textContent = msg;
    requestAnimationFrame(() => el.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => { if (el.parentNode) el.remove(); }, 240);
    }, 2600);
  }

  /* ---------- events ---------- */
  function current(kind) { return state[kind]; }

  document.addEventListener('submit', (e) => {
    const form = e.target.closest('#adm-login-form');
    if (!form) return;
    e.preventDefault();
    const email = (form.querySelector('#adm-email').value || '').trim();
    const pw = form.querySelector('#adm-pw').value || '';
    const btn = form.querySelector('#adm-login-btn');
    if (btn) { btn.disabled = true; btn.textContent = '로그인 중…'; }
    state.error = '';
    login(email, pw).then(() => {
      renderRoot();
      toastAdmin('관리자로 로그인했습니다.');
    }).catch((err) => {
      state.error = err.message || '로그인에 실패했습니다.';
      const box = document.getElementById('admin-root');
      if (box) box.innerHTML = loginHtml();
    });
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.id === 'adm-lesson-status') {
      state.lesson.status = el.value; state.lesson.page = 1;
      switchTab('lessons');
      return;
    }
    if (el.id === 'adm-teacher-verified') {
      state.teacher.verified = el.value; state.teacher.page = 1;
      switchTab('teachers');
      return;
    }
    if (el.dataset && el.dataset.adminAction === 'status-set') {
      const id = el.dataset.id;
      const val = el.value;
      el.disabled = true;
      apiPatch('t_bbs_type_formail', 'bd_idx=eq.' + encodeURIComponent(id), { bd_etc: val }).then(() => {
        const hint = document.getElementById('adm-status-hint');
        if (hint) hint.textContent = '저장됨 · ' + new Date().toLocaleTimeString('ko-KR');
        toastAdmin('진행 상태를 "' + val + '"(으)로 저장했습니다.');
        loadLessons();
        paintCounts();
      }).catch((err) => {
        toastAdmin(err.message || '상태를 저장하지 못했습니다.');
      }).finally(() => { el.disabled = false; });
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const el = e.target;
    if (el.id === 'adm-lesson-q') { e.preventDefault(); state.lesson.q = el.value; state.lesson.page = 1; switchTab('lessons'); }
    else if (el.id === 'adm-teacher-q') { e.preventDefault(); state.teacher.q = el.value; state.teacher.page = 1; switchTab('teachers'); }
    else if (el.id === 'adm-member-q') { e.preventDefault(); state.member.q = el.value; state.member.page = 1; switchTab('members'); }
  });

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-admin-action]');
    if (!el) return;
    const action = el.dataset.adminAction;
    switch (action) {
      case 'tab':
        switchTab(el.dataset.tab);
        break;
      case 'logout':
        session = null;
        clearSession();
        renderRoot();
        toastAdmin('로그아웃되었습니다.');
        break;
      case 'pwd-open': {
        const box = document.getElementById('adm-pwd');
        if (box) { box.innerHTML = pwdHtml(); box.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        break;
      }
      case 'pwd-close': {
        const box = document.getElementById('adm-pwd');
        if (box) box.innerHTML = '';
        break;
      }
      case 'pwd-save': {
        const p1 = (document.getElementById('adm-pw1') || {}).value || '';
        const p2 = (document.getElementById('adm-pw2') || {}).value || '';
        changePassword(p1, p2).then(() => {
          toastAdmin('비밀번호를 변경했습니다.');
          const box = document.getElementById('adm-pwd');
          if (box) box.innerHTML = '';
        }).catch((err) => toastAdmin(err.message || '변경하지 못했습니다.'));
        break;
      }
      case 'adm-lesson-search':
        state.lesson.q = (document.getElementById('adm-lesson-q') || {}).value || '';
        state.lesson.page = 1;
        switchTab('lessons');
        break;
      case 'adm-lesson-reset':
        state.lesson = { q: '', status: '', page: 1, rows: [], total: 0, open: null, comments: null, loading: false };
        switchTab('lessons');
        break;
      case 'adm-teacher-search':
        state.teacher.q = (document.getElementById('adm-teacher-q') || {}).value || '';
        state.teacher.page = 1;
        switchTab('teachers');
        break;
      case 'adm-teacher-reset':
        state.teacher = { q: '', verified: '', page: 1, rows: [], total: 0, open: null, loading: false };
        switchTab('teachers');
        break;
      case 'adm-member-search':
        state.member.q = (document.getElementById('adm-member-q') || {}).value || '';
        state.member.page = 1;
        switchTab('members');
        break;
      case 'adm-member-reset':
        state.member = { q: '', page: 1, rows: [], total: 0, open: null, loading: false };
        switchTab('members');
        break;
      case 'page': {
        const kind = el.dataset.kind;
        const page = Number(el.dataset.page) || 1;
        if (page < 1) return;
        current(kind).page = page;
        if (kind === 'lesson') loadLessons();
        else if (kind === 'teacher') loadTeachers();
        else loadMembers();
        break;
      }
      case 'lesson-open': openLesson(el.dataset.id); break;
      case 'teacher-open': openTeacher(el.dataset.id); break;
      case 'member-open': openMember(el.dataset.id); break;
      case 'detail-close': {
        const kind = el.dataset.tab;
        const box = document.getElementById('adm-' + (kind === 'teachers' ? 'teacher' : kind === 'members' ? 'member' : 'lesson') + '-detail');
        if (box) box.innerHTML = '';
        break;
      }
      case 'verify-toggle':
        toggleVerify(el.dataset.id, el.dataset.next, el);
        break;
      case 'copy': {
        const text = el.dataset.copy || '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(() => toastAdmin('복사했습니다: ' + text), () => toastAdmin('복사가 차단되었습니다: ' + text));
        } else {
          toastAdmin(text);
        }
        break;
      }
      default: break;
    }
  });

  return { page: page };
})();
