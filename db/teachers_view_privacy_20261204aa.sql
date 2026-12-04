-- 레슨나라: 공개 선생님 뷰에서 상세 프로필 컬럼 제거 (2026-12-04 aa)
-- 일반 방문자는 카드 목록 정보(익명 이름·성별·과목·지역·등록일·인증)만 볼 수 있습니다.
begin;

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
       m_subject_kind_1 AS subject_kind_code_1,
       m_subject_kind_2 AS subject_kind_code_2,
       m_visit_date::date AS reg_date,
       m_instrument_name AS instrument_name,
       coalesce(m_verified, false) AS is_verified
  FROM t_member
 WHERE m_lesson_yn = 1;

revoke all on public.public_teachers_view from anon, authenticated;
grant select on public.public_teachers_view to anon, authenticated, service_role;

select 'teachers' as v, count(*) from public.public_teachers_view;

commit;
