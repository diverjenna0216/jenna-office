-- 레슨나라: 레슨 신청 숨김(bd_hidden)·삭제 권한/정책 (2026-12-04 x4)
begin;

alter table public.t_bbs_type_formail add column if not exists bd_hidden boolean not null default false;

drop view if exists public.public_lessons_view;
create view public_lessons_view as
select bd_idx as lesson_no,
       left(bd_writer,1)||'OO' as writer_masked,
       bd_reg_date as reg_date,
       'OO'||substr(bd_subject,strpos(bd_subject,' ')) as title,
       bd_subject_1 as subject_code_1,
       bd_subject_kind_1 as subject_kind_code_1,
       bd_subject_2 as subject_code_2,
       bd_subject_kind_2 as subject_kind_code_2,
       bd_hope_place as hope_place,
       bd_hope_place_etc as hope_place_etc,
       bd_lesson_form as lesson_form,
       bd_lesson_cnt as lesson_cnt,
       bd_lesson_min as lesson_min,
       bd_hope_day as hope_day,
       bd_start_type as start_type,
       bd_start_hour as start_hour,
       bd_end_type as end_type,
       bd_end_hour as end_hour,
       bd_study_level as study_level,
       bd_contact_time as contact_time,
       public.ln_sido(bd_addr_1) as sido,
       public.ln_sigungu(bd_addr_1) as sigungu,
       bd_scholarship as scholarship_code,
       (select count(*) from t_bbs_comment c where c.bd_idx = t_bbs_type_formail.bd_idx and c.bm_bbs_code = 8)::int as comment_count
  from t_bbs_type_formail
 where coalesce(bd_hidden, false) = false;

-- 5) 뷰 생성 후 자동 부여된 쓰기 권한 회수 (단순 뷰는 자동 업데이트 가능)

revoke all on public.public_lessons_view from anon, authenticated;
grant select on public.public_lessons_view to anon, authenticated, service_role;

grant delete on public.t_bbs_type_formail to authenticated;

drop policy if exists ln_admin_delete on public.t_bbs_type_formail;
create policy ln_admin_delete on public.t_bbs_type_formail for delete to authenticated
  using (public.is_lessonnara_admin());

select 'lessons' as v, count(*) from public.public_lessons_view;

commit;
