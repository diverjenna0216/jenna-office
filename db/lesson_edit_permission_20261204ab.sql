-- 레슨나라 관리자 '레슨 글 수정' 권한 점검 (2026-12-04, v=20261204ab)
-- 결론: 스키마 변경 없음. 기존 관리자 RLS 정책(ln_admin_all: FOR ALL USING/WITH CHECK is_lessonnara_admin())과
--       테이블 단위 GRANT(select, update on t_bbs_type_formail to authenticated)가
--       편집 대상 컬럼 전체를 이미 덮고 있어 추가 SQL이 필요 없습니다.
-- 아래는 실제 적용 전/후 확인에 사용한 점검용 SQL입니다(운영 데이터 변경 없음).

-- 1) 컬럼 단위 UPDATE 권한 확인 (결과에 update=true 여야 함)
select column_name, privilege_type
  from information_schema.column_privileges
 where table_schema = 'public'
   and table_name = 't_bbs_type_formail'
   and grantee = 'authenticated'
   and privilege_type = 'UPDATE'
 order by column_name;

-- 2) 테이블 단위 권한 확인
select grantee, privilege_type
  from information_schema.table_privileges
 where table_schema = 'public'
   and table_name = 't_bbs_type_formail'
   and grantee = 'authenticated';

-- 3) 정책 확인 (ln_admin_all, ln_admin_delete 두 개)
select polname, polcmd, pg_get_expr(polqual, polrelid) as using_expr,
       pg_get_expr(polwithcheck, polrelid) as check_expr
  from pg_policy
 where polrelid = 'public.t_bbs_type_formail'::regclass;

-- 4) 실제 쓰기 검증은 '테스트 행 생성 → 관리자 세션 PATCH → 공개 뷰 확인 → 삭제'로 수행했습니다.
--    (bd_writer, bd_subject, bd_sex, bd_birth_year, bd_cell, bd_kakao_id, bd_email,
--     bd_post_1, bd_addr_1, bd_addr_2, bd_scholarship, bd_purpose,
--     bd_subject_1, bd_subject_kind_1, bd_subject_2, bd_subject_kind_2,
--     bd_hope_place, bd_hope_place_etc, bd_lesson_form, bd_lesson_cnt, bd_lesson_min,
--     bd_hope_day, bd_study_level, bd_contact_time, bd_content, bd_etc_data)
--    PATCH 200, public_lessons_view 반영 확인, 테스트 행은 종료 후 DELETE로 제거.
