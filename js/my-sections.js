/* ================================================================
 * my-sections.js — 고교 학생 "내 시간표" (모바일 학생 화면)
 * ----------------------------------------------------------------
 * 학생이 타임(이동수업)마다 자기 분반을 고르면, 우리 반 시간표의 타임 칸을 그 분반의 수업·공강으로 바꾼다.
 * 🔒 고른 것은 그 휴대폰(localStorage)에만 둔다 — 서버로 보내지 않는다(2026-12-23 사용자 결정).
 *
 * 자료 = Supabase student_sections → { lists: [{ term, times }], days: [{ target_date, term, cells }] } (만드는 쪽: lib/student-sections.js)
 *   times = [{ name, slots, classes, items: [{ key, no, subject, short, room, slots, gaps }] }] · cells = [{ k, p, t, s, r }]
 * picks = { 타임 이름: [분반 key] } — 타임을 나눠 듣는 학교는 한 타임에 둘 이상일 수 있다.
 * ================================================================ */
(function (root) {
  'use strict';
  const KO = { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' };
  const slotLabel = slots => slots.map(s => { const [d, p] = s.split('-'); return (KO[d] || d) + p; }).join('·');
  const overlap = (a, b) => a.slots.some(s => b.slots.includes(s));

  // 그 반이 듣는 타임만
  const timesOf = (list, cls) => ((list && list.times) || []).filter(t => !(t.classes || []).length || t.classes.includes(Number(cls)));
  // 고른 분반들 — 목록에서 사라진 분반(수강신청 변경·재편성)은 안 고른 것이 된다
  const pickedOf = (time, picks) => time.items.filter(i => ((picks || {})[time.name] || []).includes(i.key));
  const leftOf = (times, picks) => times.filter(t => !pickedOf(t, picks).length);
  // 고른 것 말고도 더 들을 수 있는 과목이 남았나(타임을 나눠 듣는 경우) — 없으면 다음 타임으로 넘어가도 된다
  const canAdd = (time, picks) => { const got = pickedOf(time, picks); return time.items.some(i => !got.some(g => g.subject === i.subject || overlap(g, i))); };

  // 분반 하나 누르기 → 새 picks. 다시 누르면 빼고, 시간이 겹치거나 같은 과목인 것과는 바꾼다.
  // 한 분반이 두 타임에 걸치면(8학점) 두 타임이 같이 바뀐다
  function toggle(times, picks, timeName, key) {
    const out = {};
    times.forEach(t => { const keys = pickedOf(t, picks).map(i => i.key); if (keys.length) out[t.name] = keys; });
    const drop = k => Object.keys(out).forEach(n => { out[n] = out[n].filter(x => x !== k); if (!out[n].length) delete out[n]; });
    if ((out[timeName] || []).includes(key)) { drop(key); return out; }
    times.forEach(t => {
      const item = t.items.find(i => i.key === key);
      if (!item) return;
      pickedOf(t, out).forEach(g => { if (g.subject === item.subject || overlap(g, item)) drop(g.key); });
    });
    times.forEach(t => { if (t.items.some(i => i.key === key)) out[t.name] = [...(out[t.name] || []), key]; });
    return out;
  }

  // 한 과목은 분반 하나만 듣는다 — 다른 타임에서 같은 과목의 다른 분반을 또 골랐으면 잘못 고른 것. → 그 과목 이름들
  function twice(times, picks) {
    const first = {}, out = [];
    times.forEach(t => pickedOf(t, picks).forEach(i => {
      const base = i.key.slice(0, i.key.lastIndexOf('#'));
      if (first[base] && first[base] !== i.key && !out.includes(i.subject)) out.push(i.subject);
      first[base] = first[base] || i.key;
    }));
    return out;
  }

  // 고르는 줄의 둘째 글자 — 교실, 타임의 일부 시간만 수업하면 요일·교시도. 그래도 같은 줄이 있으면 분반 번호까지
  function itemNote(time, item) {
    const note = i => [i.room, i.slots.length < time.slots.length ? slotLabel(i.slots) : ''].filter(Boolean).join(' · ');
    const mine = note(item);
    return time.items.some(i => i !== item && i.subject === item.subject && note(i) === mine) ? [mine, `${item.no}분반`].filter(Boolean).join(' · ') : mine;
  }

  // 한 주의 우리 반 행 → 내 행. rows = student_timetable 행(정규화된 것), picksOf(학기) = 그 학기에 고른 것.
  //   고르지 않은 타임은 우리 반 칸(타임 이름) 그대로 둔다. 바꾼 행의 my = { kind: 'moving' | 'free' | 'clash', time, place }
  function weekRows(rows, hiddenIds, data, cls, picksOf) {
    const live = i => i.status !== 'vacated' && i.status !== 'absent' && !(i.status === 'normal' && hiddenIds.has(i.id));
    const swap = new Set(), made = [];
    let seq = 0;
    const make = (date, period, dow, x) => made.push({ id: --seq, internal_id: seq, target_date: date, period_num: period, day_of_week: dow, grade: x.grade, class_num: Number(cls), ...x });
    (data.days || []).forEach(day => {
      const list = data.lists.find(l => l.term === day.term);
      if (!list) return;
      const picks = picksOf(day.term) || {}, mine = rows.filter(r => r.target_date === day.target_date);
      const grade = data.grade;
      timesOf(list, cls).forEach(time => {
        const items = pickedOf(time, picks);
        if (!items.length) return;
        const cells = day.cells.filter(c => c.t === time.name && items.some(i => i.key === c.k)), own = new Map();
        mine.forEach(r => {
          if (r.subject_name !== 'fixed_' + time.name) return;
          const p = parseInt(r.period_num);
          if (!own.has(p)) own.set(p, []);
          own.get(p).push(r);
        });
        cells.forEach(c => {
          const item = items.find(i => i.key === c.k);
          (own.get(c.p) || []).forEach(r => swap.add(r));
          make(day.target_date, c.p, '', { grade, subject_name: item.subject, subject_short: item.short || item.subject, room_name: c.r, status: c.s, my: { kind: 'moving', time: time.name, place: c.r } });
        });
        // 우리 반은 타임인데 내 분반 수업이 없는 시간 = 공강. 타임째 다른 데로 옮겨 빈 시간이면 우리 반 칸 그대로
        own.forEach((list2, p) => {
          if (cells.some(c => c.p === p) || !list2.some(live)) return;
          list2.forEach(r => swap.add(r));
          const slot = `${list2[0].day_of_week}-${p}`, place = items.map(i => (i.gaps || {})[slot]).find(Boolean) || '';
          make(day.target_date, p, list2[0].day_of_week, { grade, subject_name: '공강', subject_short: '공강', room_name: place, status: 'normal', my: { kind: 'free', time: time.name, place } });
        });
      });
    });
    const out = rows.filter(r => !swap.has(r)).concat(made);
    // 한 시간에 수업이 둘이면 잘못 고른 것 — 하나를 골라 보이지 않고 드러낸다
    const free = r => !!r.my && r.my.kind === 'free';
    const others = m => out.filter(r => r !== m && !r.is_personal && r.target_date === m.target_date && parseInt(r.period_num) === m.period_num && live(r) && !free(r));
    made.forEach(m => { if (m.my.kind === 'moving' && live(m) && others(m).length) m.my.kind = 'clash'; });
    // 다른 분반이 옮겨 와 타임 칸이 생긴 자리라도 내가 들을 수업이 따로 있으면 공강이 아니다
    return out.filter(m => !free(m) || !others(m).length);
  }

  const api = { slotLabel, timesOf, pickedOf, leftOf, canAdd, toggle, twice, itemNote, weekRows };
  root.MySections = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
