-- 레슨나라: 선생님 등록 RPC에 학력·전공·졸업 정보 추가 (2026-12-04)
-- 적용: Supabase 대시보드 SQL Editor에서 그대로 실행
-- 변경 요약: p_teacher_type(1 대학생·2 대학졸업·3 대학원생·4 대학원졸업·5 기타),
--            p_school(m_school_1), p_major(m_major_1), p_graduation(m_graduation_1)
-- 기존 10개 인자는 그대로 두고 뒤에 기본값 있는 인자만 추가합니다.
-- (t_member에는 m_scholarship 컬럼이 없어 학력은 m_teacher_type/m_school_1/m_major_1/m_graduation_1로 저장합니다.)

begin;

drop function if exists public.register_teacher(text, int, text, text, int, int, text, int, jsonb, text);

create or replace function public.register_teacher(
  p_name text, p_sex int, p_phone text, p_kakao text,
  p_subject int, p_kind int, p_instrument_name text, p_career int, p_areas jsonb, p_intro text,
  p_teacher_type int default null, p_school text default null,
  p_major text default null, p_graduation text default null
) returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_no int;
  v_name text := btrim(coalesce(p_name, ''));
  v_digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_kst timestamp := (now() at time zone 'Asia/Seoul');
  v_area_text text;
  v_sido text;
  v_gu text;
  v_kind_max int;
  v1 text; v2 text; v3 text;
begin
  if length(v_name) < 1 or length(v_name) > 20 then
    raise exception '활동명을 확인해주세요.';
  end if;
  if p_sex not in (1, 2) then
    raise exception '성별을 선택해주세요.';
  end if;
  if v_digits !~ '^0[0-9]{8,10}$' then
    raise exception '휴대폰 번호를 확인해주세요. (예: 010-0000-0000)';
  end if;
  if coalesce(btrim(p_kakao), '') = '' or length(btrim(p_kakao)) > 50 or btrim(p_kakao) ~ '\s' then
    raise exception '카카오톡 아이디를 정확히 입력해주세요. (공백 없이 2자 이상)';
  end if;
  if p_subject not between 1 and 5 then
    raise exception '레슨 과목을 확인해주세요.';
  end if;
  v_kind_max := case p_subject when 1 then 6 when 2 then 24 when 3 then 14 when 4 then 15 else 4 end;
  if p_kind is null or p_kind < 1 or p_kind > v_kind_max then
    raise exception '세부 악기를 확인해주세요.';
  end if;
  if p_career is not null and p_career not between 1 and 8 then
    raise exception '레슨 경력을 확인해주세요.';
  end if;
  if p_teacher_type is not null and p_teacher_type not between 1 and 5 then
    raise exception '학력 구분을 확인해주세요.';
  end if;
  if length(coalesce(btrim(p_school), '')) > 60 then
    raise exception '출신 학교는 60자 이내로 적어주세요.';
  end if;
  if length(coalesce(btrim(p_major), '')) > 60 then
    raise exception '전공은 60자 이내로 적어주세요.';
  end if;
  if length(coalesce(btrim(p_graduation), '')) > 20 then
    raise exception '졸업 연도를 확인해주세요.';
  end if;
  if p_areas is null or jsonb_typeof(p_areas) <> 'array' or jsonb_array_length(p_areas) < 1
     or jsonb_array_length(p_areas) > 40 then
    raise exception '방문 레슨 가능 지역을 하나 이상 선택해주세요.';
  end if;
  if length(coalesce(p_intro, '')) < 1 or length(p_intro) > 2000 then
    raise exception '자기소개를 확인해주세요. (2000자 이내)';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_areas) e
     where btrim(coalesce(e->>'sido', '')) not in
           ('서울','경기','인천','부산','대구','대전','광주','울산','세종','강원','충북','충남','전북','전남','경북','경남','제주')
        or length(btrim(coalesce(e->>'gu', ''))) > 20
  ) then
    raise exception '방문 레슨 가능 지역을 확인해주세요.';
  end if;

  select string_agg(btrim(e->>'sido') ||
         case when btrim(coalesce(e->>'gu','')) = '' then '' else ' ' || btrim(e->>'gu') end, ', ' order by ord),
         (min(btrim(e->>'sido')) filter (where ord = 1)),
         (min(nullif(btrim(coalesce(e->>'gu','')), '')) filter (where ord = 1))
    into v_area_text, v_sido, v_gu
    from jsonb_array_elements(p_areas) with ordinality as t(e, ord);

  if length(v_digits) = 11 then
    v1 := left(v_digits, 3); v2 := substr(v_digits, 4, 4); v3 := right(v_digits, 4);
  elseif length(v_digits) = 10 then
    v1 := left(v_digits, 3); v2 := substr(v_digits, 4, 3); v3 := right(v_digits, 4);
  else
    v1 := left(v_digits, 3); v2 := null; v3 := right(v_digits, 4);
  end if;

  perform pg_advisory_xact_lock(872312);
  select coalesce(max(m_user_no), 0) + 1 into v_no from t_member;

  insert into t_member (
    m_user_no, m_user_id, m_pwd, m_name, m_sex, ml_code,
    m_cell_1, m_cell_2, m_cell_3, m_kakao_id,
    m_subject_1, m_subject_kind_1, m_instrument_name, m_career,
    m_teacher_type, m_school_1, m_major_1, m_graduation_1,
    m_introduction, m_etc,
    m_lesson_yn, m_sido_1, m_sigungu_1, m_visit_date, m_access_date, m_visit_cnt
  ) values (
    v_no, 'ln' || v_no::text, null, v_name, p_sex, 30,
    v1, v2, v3, btrim(p_kakao),
    p_subject, p_kind, nullif(btrim(coalesce(p_instrument_name,'')),''), p_career,
    p_teacher_type,
    nullif(btrim(coalesce(p_school,'')),''),
    nullif(btrim(coalesce(p_major,'')),''),
    nullif(btrim(coalesce(p_graduation,'')),''),
    v_area_text, p_intro,
    1, v_sido, v_gu, v_kst, v_kst, 0
  );
  return v_no;
end;
$$;

revoke all on function public.register_teacher(text, int, text, text, int, int, text, int, jsonb, text, int, text, text, text) from public;
grant execute on function public.register_teacher(text, int, text, text, int, int, text, int, jsonb, text, int, text, text, text) to anon, authenticated;

-- 인자 목록 확인 (10개 + 기본값 4개)
select p.proname, pg_get_function_identity_arguments(p.oid) as args
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'register_teacher';

commit;
