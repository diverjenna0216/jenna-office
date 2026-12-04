-- 레슨나라: 선생님 학력(대학교=m_school_2, 대학원=m_school_3, 전공=m_major_1, 기타=m_edu_etc) 저장 + 공개 뷰 재생성 (2026-12-04 x3)
-- 적용: Supabase 대시보드 SQL Editor에서 그대로 실행

begin;

-- 1) 학력구분 '기타' 직접 입력값 컬럼
alter table public.t_member add column if not exists m_edu_etc text;

-- 2) 공개 선생님 뷰: 대학원·학력기타 컬럼을 끝에 추가 (기존 컬럼 순서 유지)
drop view if exists public.public_teachers_view;
create view public.public_teachers_view as
SELECT m_user_no AS teacher_no,
       left(m_name, 1) || 'OO' AS name_masked,
       m_sex AS sex,
       btrim(m_sido_1) AS sido,
       m_sigungu_1 AS sigungu,
       m_introduction AS lesson_area,
       m_subject_1 AS subject_code_1,
       m_subject_2 AS subject_code_2,
       m_teacher_type AS teacher_type_code,
       m_career AS career_code,
       m_school_1 AS school,
       m_major_1 AS major,
       m_graduation_1 AS graduation_year,
       m_lesson_student AS lesson_student,
       m_lesson_style AS lesson_style,
       m_hope_place AS hope_place,
       left(regexp_replace(regexp_replace(m_etc, '01[016789][- .]?[0-9]{3,4}[- .]?[0-9]{4}', '***', 'g'), '[[:alnum:]._%+-]+@[[:alnum:].-]+', '***', 'g'), 4000) AS introduction,
       m_subject_kind_1 AS subject_kind_code_1,
       m_subject_kind_2 AS subject_kind_code_2,
       m_visit_date::date AS reg_date,
       m_instrument_name AS instrument_name,
       coalesce(m_verified, false) AS is_verified,
       m_school_2 AS univ_school,
       m_school_3 AS grad_school,
       m_edu_etc AS edu_etc
  FROM t_member
 WHERE m_lesson_yn = 1;

revoke all on public.public_teachers_view from anon, authenticated;
grant select on public.public_teachers_view to anon, authenticated, service_role;

-- 3) register_teacher: 대학원·학력기타 인자 추가 (기존 인자 뒤, 기본값)
drop function if exists public.register_teacher(text, int, text, text, int, int, text, int, jsonb, text, int, text, text, text);

create or replace function public.register_teacher(
  p_name text, p_sex int, p_phone text, p_kakao text,
  p_subject int, p_kind int, p_instrument_name text, p_career int, p_areas jsonb, p_intro text,
  p_teacher_type int default null, p_school text default null, p_major text default null,
  p_graduation text default null, p_grad_school text default null, p_edu_etc text default null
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
    raise exception '대학교는 60자 이내로 적어주세요.';
  end if;
  if length(coalesce(btrim(p_grad_school), '')) > 60 then
    raise exception '대학원은 60자 이내로 적어주세요.';
  end if;
  if length(coalesce(btrim(p_major), '')) > 60 then
    raise exception '전공은 60자 이내로 적어주세요.';
  end if;
  if length(coalesce(btrim(p_edu_etc), '')) > 40 then
    raise exception '학력 구분은 40자 이내로 적어주세요.';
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
    m_teacher_type, m_school_1, m_school_2, m_school_3, m_major_1, m_graduation_1, m_edu_etc,
    m_introduction, m_etc,
    m_lesson_yn, m_sido_1, m_sigungu_1, m_visit_date, m_access_date, m_visit_cnt
  ) values (
    v_no, 'ln' || v_no::text, null, v_name, p_sex, 30,
    v1, v2, v3, btrim(p_kakao),
    p_subject, p_kind, nullif(btrim(coalesce(p_instrument_name,'')),''), p_career,
    p_teacher_type,
    null,
    nullif(btrim(coalesce(p_school,'')),''),
    nullif(btrim(coalesce(p_grad_school,'')),''),
    nullif(btrim(coalesce(p_major,'')),''),
    nullif(btrim(coalesce(p_graduation,'')),''),
    nullif(btrim(coalesce(p_edu_etc,'')),''),
    v_area_text, p_intro,
    1, v_sido, v_gu, v_kst, v_kst, 0
  );
  return v_no;
end;
$$;

revoke all on function public.register_teacher(text, int, text, text, int, int, text, int, jsonb, text, int, text, text, text, text, text) from public;
grant execute on function public.register_teacher(text, int, text, text, int, int, text, int, jsonb, text, int, text, text, text, text, text) to anon, authenticated;

select p.proname, pg_get_function_identity_arguments(p.oid) as args
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'register_teacher';

commit;
