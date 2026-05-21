CREATE TABLE IF NOT EXISTS app_migrations (
  name TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plan_targets (
  id TEXT PRIMARY KEY,

  level TEXT NOT NULL,
  year INTEGER,
  quarter INTEGER,
  month INTEGER,
  iso_year INTEGER,
  iso_week INTEGER,
  date DATE,

  area TEXT,
  line TEXT,
  parent_id TEXT,

  title TEXT NOT NULL,
  metric TEXT,
  target TEXT,
  unit TEXT,
  note TEXT,

  done BOOLEAN DEFAULT FALSE,
  done_at TIMESTAMPTZ,
  done_by TEXT,

  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_plan_targets_year
ON plan_targets(year);

CREATE INDEX IF NOT EXISTS idx_plan_targets_level
ON plan_targets(level);

CREATE INDEX IF NOT EXISTS idx_plan_targets_line
ON plan_targets(line);

CREATE INDEX IF NOT EXISTS idx_plan_targets_parent
ON plan_targets(parent_id);

CREATE INDEX IF NOT EXISTS idx_plan_targets_iso_week
ON plan_targets(iso_year, iso_week);

-- =====================================================
-- STEP 2: Push subscriptions
-- =====================================================
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT,
  auth TEXT,
  subscription JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id
ON push_subscriptions(user_id);


-- =====================================================
-- STEP 2: Notification Center
-- =====================================================
CREATE TABLE IF NOT EXISTS app_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT 'Thông báo',
  body TEXT DEFAULT '',
  meta JSONB DEFAULT '{}'::jsonb,
  is_read BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_app_notifications_user_id_created
ON app_notifications(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_app_notifications_unread
ON app_notifications(user_id, is_read);


-- =====================================================
-- STEP 2: Shift reminder log
-- =====================================================
CREATE TABLE IF NOT EXISTS shift_reminder_logs (
  employee_id TEXT NOT NULL,
  date DATE NOT NULL,
  shift_id TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (employee_id, date, shift_id)
);

CREATE INDEX IF NOT EXISTS idx_shift_reminder_logs_date
ON shift_reminder_logs(date);


-- =====================================================
-- STEP 3: Weekly Tasks
-- =====================================================
CREATE TABLE IF NOT EXISTS weekly_tasks (
  id TEXT PRIMARY KEY,

  week_start DATE,

  title TEXT NOT NULL DEFAULT '',
  description TEXT DEFAULT '',
  priority TEXT DEFAULT 'Normal',

  assignee_id TEXT,
  assignee_name TEXT,
  assignee_role TEXT,

  line TEXT,
  shift TEXT,

  due TEXT,
  remind_minutes INTEGER DEFAULT 0,

  status TEXT DEFAULT 'OPEN',

  cancelled_reason TEXT DEFAULT '',
  cancelled_at TEXT DEFAULT '',
  cancelled_by_id TEXT DEFAULT '',
  cancelled_by_name TEXT DEFAULT '',

  created_by_id TEXT DEFAULT '',
  created_by_name TEXT DEFAULT '',

  created_at TEXT DEFAULT '',
  updated_at TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_weekly_tasks_week_start
ON weekly_tasks(week_start);

CREATE INDEX IF NOT EXISTS idx_weekly_tasks_assignee_week
ON weekly_tasks(assignee_id, week_start);

CREATE INDEX IF NOT EXISTS idx_weekly_tasks_status
ON weekly_tasks(status);

CREATE INDEX IF NOT EXISTS idx_weekly_tasks_line
ON weekly_tasks(line);


-- =====================================================
-- STEP 4: Users
-- =====================================================
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,

  username TEXT NOT NULL UNIQUE,
  password_legacy TEXT DEFAULT '',

  full_name TEXT DEFAULT '',
  role TEXT DEFAULT 'employee',
  email TEXT DEFAULT '',

  lines TEXT DEFAULT '',
  personal_image TEXT DEFAULT '',

  is_active BOOLEAN DEFAULT TRUE,

  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_users_username_lower
ON users (LOWER(username));

CREATE INDEX IF NOT EXISTS idx_users_role
ON users(role);

CREATE INDEX IF NOT EXISTS idx_users_active
ON users(is_active);

CREATE TABLE IF NOT EXISTS user_lines (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  line TEXT NOT NULL,
  PRIMARY KEY (user_id, line)
);

CREATE INDEX IF NOT EXISTS idx_user_lines_line
ON user_lines(line);


-- =====================================================
-- STEP 5: Shifts
-- =====================================================
CREATE TABLE IF NOT EXISTS shifts (
  id TEXT PRIMARY KEY,

  user_id TEXT NOT NULL,
  employee_id TEXT DEFAULT '',
  employee_name TEXT DEFAULT '',

  date DATE NOT NULL,

  shift_id TEXT DEFAULT '',
  shift_name TEXT DEFAULT '',

  line TEXT DEFAULT '',
  start_time TEXT DEFAULT '',
  end_time TEXT DEFAULT '',

  source TEXT DEFAULT 'manual',

  created_at TEXT DEFAULT '',
  updated_at TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_shifts_user_date
ON shifts(user_id, date);

CREATE INDEX IF NOT EXISTS idx_shifts_date
ON shifts(date);

CREATE INDEX IF NOT EXISTS idx_shifts_line
ON shifts(line);

CREATE INDEX IF NOT EXISTS idx_shifts_shift_id
ON shifts(shift_id);


-- =====================================================
-- STEP 5: Shift master
-- =====================================================
CREATE TABLE IF NOT EXISTS shift_master (
  id TEXT PRIMARY KEY,

  shift_id TEXT NOT NULL UNIQUE,
  shift_name TEXT DEFAULT '',

  start_time TEXT DEFAULT '',
  end_time TEXT DEFAULT '',

  order_no INTEGER DEFAULT 0,
  is_active BOOLEAN DEFAULT TRUE,

  created_at TEXT DEFAULT '',
  updated_at TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_shift_master_active
ON shift_master(is_active);

-- =====================================================
-- STEP 6: Checkins
-- thay cho data/checkins.xlsx / sheet checkins
-- =====================================================
CREATE TABLE IF NOT EXISTS checkins (
  id TEXT PRIMARY KEY,

  employee_id TEXT NOT NULL,
  shift_id TEXT DEFAULT '',
  shift_name TEXT DEFAULT '',

  line TEXT DEFAULT '',
  start_time TEXT DEFAULT '',
  end_time TEXT DEFAULT '',

  date DATE NOT NULL,
  checkin_time TEXT DEFAULT '',

  address TEXT DEFAULT '',
  lat TEXT DEFAULT '',
  lon TEXT DEFAULT '',
  photo_path TEXT DEFAULT '',

  created_at TEXT DEFAULT '',
  updated_at TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_checkins_employee_date
ON checkins(employee_id, date);

CREATE INDEX IF NOT EXISTS idx_checkins_date
ON checkins(date);

CREATE INDEX IF NOT EXISTS idx_checkins_shift
ON checkins(shift_id);

CREATE INDEX IF NOT EXISTS idx_checkins_line
ON checkins(line);

-- =====================================================
-- STEP 7: Handovers
-- thay cho data/handovers.xlsx / sheet handovers
-- =====================================================
CREATE TABLE IF NOT EXISTS handovers (
  id TEXT PRIMARY KEY,

  employee_id TEXT NOT NULL,
  employee_name TEXT DEFAULT '',

  shift_id TEXT DEFAULT '',
  shift_name TEXT DEFAULT '',

  line TEXT DEFAULT '',
  start_time TEXT DEFAULT '',
  end_time TEXT DEFAULT '',

  date DATE NOT NULL,
  submitted_at TEXT DEFAULT '',

  inspection_json TEXT DEFAULT '',
  address TEXT DEFAULT '',
  photo_path TEXT DEFAULT '',

  created_at TEXT DEFAULT '',
  updated_at TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_handovers_employee_date
ON handovers(employee_id, date);

CREATE INDEX IF NOT EXISTS idx_handovers_date
ON handovers(date);

CREATE INDEX IF NOT EXISTS idx_handovers_shift
ON handovers(shift_id);

CREATE INDEX IF NOT EXISTS idx_handovers_line
ON handovers(line);

CREATE INDEX IF NOT EXISTS idx_handovers_submitted_at
ON handovers(submitted_at);


-- =====================================================
-- STEP 8: Shift Tasks
-- thay cho data/tasks.xlsx / sheet tasks
-- =====================================================
CREATE TABLE IF NOT EXISTS shift_tasks (
  id TEXT PRIMARY KEY,

  employee_id TEXT NOT NULL,
  line TEXT DEFAULT '',

  date DATE NOT NULL,
  shift_name TEXT DEFAULT '',

  task TEXT DEFAULT '',

  is_done BOOLEAN DEFAULT FALSE,
  done_at TEXT DEFAULT '',
  done_by TEXT DEFAULT '',

  created_at TEXT DEFAULT '',
  by_id TEXT DEFAULT '',

  carry_to_next BOOLEAN DEFAULT FALSE,

  is_cancelled BOOLEAN DEFAULT FALSE,
  cancelled_at TEXT DEFAULT '',
  cancelled_by TEXT DEFAULT '',
  cancel_reason TEXT DEFAULT '',

  updated_at TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_shift_tasks_employee_date
ON shift_tasks(employee_id, date);

CREATE INDEX IF NOT EXISTS idx_shift_tasks_date
ON shift_tasks(date);

CREATE INDEX IF NOT EXISTS idx_shift_tasks_shift_name
ON shift_tasks(shift_name);

CREATE INDEX IF NOT EXISTS idx_shift_tasks_line
ON shift_tasks(line);

CREATE INDEX IF NOT EXISTS idx_shift_tasks_done
ON shift_tasks(is_done);

CREATE INDEX IF NOT EXISTS idx_shift_tasks_cancelled
ON shift_tasks(is_cancelled);

-- =====================================================
-- STEP 9: Improvements
-- thay cho data/improvements.xlsx / sheet improvements
-- =====================================================
CREATE TABLE IF NOT EXISTS improvements (
  id TEXT PRIMARY KEY,

  code TEXT DEFAULT '',
  created_at_text TEXT DEFAULT '',
  updated_at_text TEXT DEFAULT '',

  employee_id TEXT DEFAULT '',
  employee_name TEXT DEFAULT '',
  nhan_vien_thuc_hien TEXT DEFAULT '',
  mi TEXT DEFAULT '',

  khu_vuc TEXT DEFAULT '',
  line TEXT DEFAULT '',
  may TEXT DEFAULT '',

  ten_de_xuat TEXT DEFAULT '',
  van_de TEXT DEFAULT '',
  y_tuong TEXT DEFAULT '',
  loi_ich TEXT DEFAULT '',
  chi_phi TEXT DEFAULT '',

  problem_photo TEXT DEFAULT '',
  idea_photo TEXT DEFAULT '',
  problem_photos TEXT DEFAULT '',
  idea_photos TEXT DEFAULT '',
  result_photos TEXT DEFAULT '',

  status TEXT DEFAULT 'pending',

  confirmed_by TEXT DEFAULT '',
  confirmed_at TEXT DEFAULT '',

  approved_by TEXT DEFAULT '',
  approved_at TEXT DEFAULT '',
  approve_comment TEXT DEFAULT '',

  file_name TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_improvements_employee_id
ON improvements(employee_id);

CREATE INDEX IF NOT EXISTS idx_improvements_line
ON improvements(line);

CREATE INDEX IF NOT EXISTS idx_improvements_status
ON improvements(status);

CREATE INDEX IF NOT EXISTS idx_improvements_created_at_text
ON improvements(created_at_text);

CREATE INDEX IF NOT EXISTS idx_improvements_code
ON improvements(code);

-- =====================================================
-- STEP 10: RCFA Tracking
-- thay cho data/REPORT/RCFA/RCFA_Tracking.xlsx / sheet RCFA_Tracking
-- =====================================================
CREATE TABLE IF NOT EXISTS rcfa_tracking (
  id TEXT PRIMARY KEY,

  date TEXT DEFAULT '',
  line TEXT DEFAULT '',
  machine TEXT DEFAULT '',
  reason TEXT DEFAULT '',

  stop_minutes TEXT DEFAULT '',
  frequency TEXT DEFAULT '',
  solution TEXT DEFAULT '',

  rcfa_name TEXT DEFAULT '',
  status TEXT DEFAULT 'Pending',

  created_at_text TEXT DEFAULT '',
  updated_at_text TEXT DEFAULT '',

  approved_by TEXT DEFAULT '',
  result TEXT DEFAULT '',
  finish_time TEXT DEFAULT '',
  confirm_date TEXT DEFAULT '',
  not_approved_reason TEXT DEFAULT '',

  explain_row_id TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_rcfa_tracking_date
ON rcfa_tracking(date);

CREATE INDEX IF NOT EXISTS idx_rcfa_tracking_line
ON rcfa_tracking(line);

CREATE INDEX IF NOT EXISTS idx_rcfa_tracking_status
ON rcfa_tracking(status);

CREATE INDEX IF NOT EXISTS idx_rcfa_tracking_rcfa_name
ON rcfa_tracking(rcfa_name);

CREATE INDEX IF NOT EXISTS idx_rcfa_tracking_explain_row_id
ON rcfa_tracking(explain_row_id);


-- =====================================================
-- STEP 11: Follow Job
-- thay cho data/REPORT/Follow_Job.xlsx
-- tabs: weekly / daily / key
-- =====================================================
CREATE TABLE IF NOT EXISTS follow_jobs (
  id TEXT PRIMARY KEY,

  tab TEXT NOT NULL,

  area TEXT DEFAULT '',
  lines TEXT DEFAULT '',

  date TEXT DEFAULT '',
  from_date TEXT DEFAULT '',
  to_date TEXT DEFAULT '',

  machine TEXT DEFAULT '',
  code TEXT DEFAULT '',
  description TEXT DEFAULT '',

  status TEXT DEFAULT '',
  action TEXT DEFAULT '',
  assignee TEXT DEFAULT '',
  end_result TEXT DEFAULT '',

  deadline TEXT DEFAULT '',
  note TEXT DEFAULT '',

  plan_type TEXT DEFAULT '',
  job_type TEXT DEFAULT '',
  progress_update TEXT DEFAULT '',

  created_at_text TEXT DEFAULT '',
  updated_at_text TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_follow_jobs_tab
ON follow_jobs(tab);

CREATE INDEX IF NOT EXISTS idx_follow_jobs_lines
ON follow_jobs(lines);

CREATE INDEX IF NOT EXISTS idx_follow_jobs_date
ON follow_jobs(date);

CREATE INDEX IF NOT EXISTS idx_follow_jobs_from_to
ON follow_jobs(from_date, to_date);

CREATE INDEX IF NOT EXISTS idx_follow_jobs_updated_at
ON follow_jobs(updated_at_text);


-- =====================================================
-- STEP 12: SCORING / EMS_DATA.xlsx
-- sheets: BẢNG ĐIỂM, HISTORY, SCORING_AUTO_META
-- =====================================================
CREATE TABLE IF NOT EXISTS scoring_excel_rows (
  id TEXT PRIMARY KEY,

  sheet_name TEXT NOT NULL,

  year_no INTEGER,
  week_no INTEGER,

  employee_id TEXT DEFAULT '',
  employee_name TEXT DEFAULT '',
  line TEXT DEFAULT '',

  updated_at_text TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_scoring_excel_rows_sheet
ON scoring_excel_rows(sheet_name);

CREATE INDEX IF NOT EXISTS idx_scoring_excel_rows_year_week
ON scoring_excel_rows(year_no, week_no);

CREATE INDEX IF NOT EXISTS idx_scoring_excel_rows_employee
ON scoring_excel_rows(employee_id);

CREATE INDEX IF NOT EXISTS idx_scoring_excel_rows_sheet_year_week
ON scoring_excel_rows(sheet_name, year_no, week_no);


-- =====================================================
-- STEP 13: Daily Report line data
-- thay cho data/REPORT/report-l*.xlsx / sheet ngay
-- =====================================================
CREATE TABLE IF NOT EXISTS line_daily_reports (
  id TEXT PRIMARY KEY,

  line TEXT NOT NULL,
  date TEXT NOT NULL,

  supervisor_id TEXT DEFAULT '',
  supervisor_name TEXT DEFAULT '',

  le TEXT DEFAULT '',
  epl TEXT DEFAULT '',

  explain TEXT DEFAULT '',
  daily_jobs_json TEXT DEFAULT '',
  key_jobs_json TEXT DEFAULT '',

  created_at_text TEXT DEFAULT '',
  updated_at_text TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_line_daily_reports_line_date
ON line_daily_reports(line, date);

CREATE INDEX IF NOT EXISTS idx_line_daily_reports_line
ON line_daily_reports(line);

CREATE INDEX IF NOT EXISTS idx_line_daily_reports_date
ON line_daily_reports(date);

CREATE INDEX IF NOT EXISTS idx_line_daily_reports_updated_at
ON line_daily_reports(updated_at_text);


-- =====================================================
-- STEP 14: Critical Control
-- thay cho data/Critical_Control/cr-control {line}.xlsx
-- =====================================================

CREATE TABLE IF NOT EXISTS critical_line_state (
  line TEXT PRIMARY KEY,
  current_hours TEXT DEFAULT '',
  created_at_text TEXT DEFAULT '',
  updated_at_text TEXT DEFAULT '',
  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS critical_tasks (
  id TEXT PRIMARY KEY,

  line TEXT NOT NULL,
  row_index INTEGER NOT NULL DEFAULT 0,

  machine TEXT DEFAULT '',
  group_name TEXT DEFAULT '',
  detail TEXT DEFAULT '',
  code TEXT DEFAULT '',

  works TEXT DEFAULT '',
  reason TEXT DEFAULT '',

  part_number TEXT DEFAULT '',
  qty TEXT DEFAULT '',

  estimated TEXT DEFAULT '',
  do_value TEXT DEFAULT '',
  next_time TEXT DEFAULT '',
  remind TEXT DEFAULT '',

  make_date TEXT DEFAULT '',
  result TEXT DEFAULT '',
  done_by TEXT DEFAULT '',

  created_at_text TEXT DEFAULT '',
  updated_at_text TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_critical_tasks_line
ON critical_tasks(line);

CREATE INDEX IF NOT EXISTS idx_critical_tasks_line_row
ON critical_tasks(line, row_index);

CREATE INDEX IF NOT EXISTS idx_critical_tasks_result
ON critical_tasks(result);


CREATE TABLE IF NOT EXISTS critical_history_logs (
  id BIGSERIAL PRIMARY KEY,

  time_text TEXT DEFAULT '',
  line TEXT DEFAULT '',
  row_index INTEGER DEFAULT 0,

  machine TEXT DEFAULT '',
  group_name TEXT DEFAULT '',
  detail TEXT DEFAULT '',
  works TEXT DEFAULT '',
  reason TEXT DEFAULT '',
  part_number TEXT DEFAULT '',
  qty TEXT DEFAULT '',
  estimated TEXT DEFAULT '',
  next_time TEXT DEFAULT '',
  do_value TEXT DEFAULT '',
  remind TEXT DEFAULT '',
  make_date TEXT DEFAULT '',
  result TEXT DEFAULT '',
  done_by TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_critical_history_line_time
ON critical_history_logs(line, time_text);


CREATE TABLE IF NOT EXISTS critical_audit_logs (
  id BIGSERIAL PRIMARY KEY,

  time_text TEXT DEFAULT '',
  line TEXT DEFAULT '',

  action TEXT DEFAULT '',
  row_index INTEGER DEFAULT 0,
  field TEXT DEFAULT '',

  old_value TEXT DEFAULT '',
  new_value TEXT DEFAULT '',

  actor_id TEXT DEFAULT '',
  actor_name TEXT DEFAULT '',
  actor_role TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_critical_audit_line_time
ON critical_audit_logs(line, time_text);

CREATE INDEX IF NOT EXISTS idx_critical_audit_action
ON critical_audit_logs(action);


-- =====================================================
-- STEP 15: Line Machine Checklist / TODO
-- thay cho:
-- data/Line_Machine/<line>/Machines/<machine>/checklists.xlsx
-- data/Line_Machine/<line>/Machines/<machine>/todo.json
-- =====================================================

CREATE TABLE IF NOT EXISTS machine_checklists (
  id TEXT PRIMARY KEY,

  line_id TEXT NOT NULL,
  machine_id TEXT NOT NULL,

  date TEXT DEFAULT '',

  assigner_id TEXT DEFAULT '',
  assigner_name TEXT DEFAULT '',

  assignee_id TEXT DEFAULT '',
  assignee_name TEXT DEFAULT '',
  assignee_role TEXT DEFAULT '',

  machine_name TEXT DEFAULT '',
  area TEXT DEFAULT '',

  content TEXT DEFAULT '',
  task_images TEXT DEFAULT '[]',

  status TEXT DEFAULT 'pending',

  done_by_id TEXT DEFAULT '',
  done_by_name TEXT DEFAULT '',
  done_at TEXT DEFAULT '',
  done_evidence TEXT DEFAULT '[]',

  created_at_text TEXT DEFAULT '',
  updated_at_text TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_machine_checklists_line_machine
ON machine_checklists(line_id, machine_id);

CREATE INDEX IF NOT EXISTS idx_machine_checklists_line_date
ON machine_checklists(line_id, date);

CREATE INDEX IF NOT EXISTS idx_machine_checklists_status
ON machine_checklists(status);

CREATE INDEX IF NOT EXISTS idx_machine_checklists_assignee
ON machine_checklists(assignee_id);


CREATE TABLE IF NOT EXISTS machine_todos (
  id TEXT PRIMARY KEY,

  line_id TEXT NOT NULL,
  machine_id TEXT NOT NULL,

  text TEXT DEFAULT '',
  done BOOLEAN DEFAULT FALSE,

  created_at_text TEXT DEFAULT '',
  updated_at_text TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_machine_todos_line_machine
ON machine_todos(line_id, machine_id);

CREATE INDEX IF NOT EXISTS idx_machine_todos_done
ON machine_todos(done);


-- =====================================================
-- STEP 16: PM Report
-- lưu dữ liệu Excel PM dạng raw rows
-- =====================================================
CREATE TABLE IF NOT EXISTS pm_report_rows (
  id TEXT PRIMARY KEY,

  source_file TEXT NOT NULL,
  sheet_name TEXT NOT NULL,
  row_index INTEGER DEFAULT 0,

  line TEXT DEFAULT '',
  machine TEXT DEFAULT '',
  date_text TEXT DEFAULT '',
  title TEXT DEFAULT '',
  status TEXT DEFAULT '',
  owner_text TEXT DEFAULT '',

  created_at_text TEXT DEFAULT '',
  updated_at_text TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_pm_report_source_sheet
ON pm_report_rows(source_file, sheet_name);

CREATE INDEX IF NOT EXISTS idx_pm_report_line
ON pm_report_rows(line);

CREATE INDEX IF NOT EXISTS idx_pm_report_machine
ON pm_report_rows(machine);

CREATE INDEX IF NOT EXISTS idx_pm_report_date
ON pm_report_rows(date_text);

CREATE INDEX IF NOT EXISTS idx_pm_report_status
ON pm_report_rows(status);


-- =====================================================
-- STEP 16: PR Tracking
-- lưu dữ liệu Excel PR dạng raw rows
-- =====================================================
CREATE TABLE IF NOT EXISTS pr_tracking_rows (
  id TEXT PRIMARY KEY,

  source_file TEXT NOT NULL,
  sheet_name TEXT NOT NULL,
  row_index INTEGER DEFAULT 0,

  pr_no TEXT DEFAULT '',
  line TEXT DEFAULT '',
  machine TEXT DEFAULT '',
  date_text TEXT DEFAULT '',
  title TEXT DEFAULT '',
  status TEXT DEFAULT '',
  owner_text TEXT DEFAULT '',

  created_at_text TEXT DEFAULT '',
  updated_at_text TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_pr_tracking_source_sheet
ON pr_tracking_rows(source_file, sheet_name);

CREATE INDEX IF NOT EXISTS idx_pr_tracking_pr_no
ON pr_tracking_rows(pr_no);

CREATE INDEX IF NOT EXISTS idx_pr_tracking_line
ON pr_tracking_rows(line);

CREATE INDEX IF NOT EXISTS idx_pr_tracking_status
ON pr_tracking_rows(status);

CREATE INDEX IF NOT EXISTS idx_pr_tracking_date
ON pr_tracking_rows(date_text);


-- =====================================================
-- STEP 17: EMS Device Info / All_Lines
-- thay cho EMS_DATA.xlsx / sheet All_Lines
-- =====================================================
CREATE TABLE IF NOT EXISTS ems_devices (
  id TEXT PRIMARY KEY,

  line TEXT DEFAULT '',
  machine TEXT DEFAULT '',
  location_text TEXT DEFAULT '',
  motor_type TEXT DEFAULT '',
  last_check_date TEXT DEFAULT '',

  updated_at_text TEXT DEFAULT '',
  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_ems_devices_line
ON ems_devices(line);

CREATE INDEX IF NOT EXISTS idx_ems_devices_machine
ON ems_devices(machine);


-- =====================================================
-- STEP 17: Machine Hours
-- thay cho data/EMS_MACHINE_HOURS.xlsx
-- =====================================================
CREATE TABLE IF NOT EXISTS machine_hours (
  id TEXT PRIMARY KEY,

  year_no INTEGER NOT NULL,
  line TEXT NOT NULL,

  week_values JSONB DEFAULT '{}'::jsonb,

  updated_at_text TEXT DEFAULT '',
  updated_by TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_machine_hours_year_line
ON machine_hours(year_no, line);

CREATE INDEX IF NOT EXISTS idx_machine_hours_line
ON machine_hours(line);

CREATE INDEX IF NOT EXISTS idx_machine_hours_year
ON machine_hours(year_no);


CREATE TABLE IF NOT EXISTS machine_hours_history (
  id BIGSERIAL PRIMARY KEY,

  time_text TEXT DEFAULT '',
  action TEXT DEFAULT '',

  year_no INTEGER,
  week_no INTEGER,
  line TEXT DEFAULT '',

  old_hours TEXT DEFAULT '',
  new_hours TEXT DEFAULT '',
  synced_critical TEXT DEFAULT '',

  actor_id TEXT DEFAULT '',
  actor_name TEXT DEFAULT '',
  actor_role TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_machine_hours_history_year_week
ON machine_hours_history(year_no, week_no);

CREATE INDEX IF NOT EXISTS idx_machine_hours_history_line
ON machine_hours_history(line);


-- =====================================================
-- STEP 17: Shift adjustments
-- thay cho data/adjustments.xlsx
-- =====================================================
CREATE TABLE IF NOT EXISTS shift_adjustments (
  id TEXT PRIMARY KEY,

  employee_id TEXT DEFAULT '',
  date TEXT DEFAULT '',
  line TEXT DEFAULT '',

  old_start TEXT DEFAULT '',
  old_end TEXT DEFAULT '',
  new_start TEXT DEFAULT '',
  new_end TEXT DEFAULT '',

  updated_at_text TEXT DEFAULT '',
  supervisor_id TEXT DEFAULT '',

  raw_data JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_shift_adjustments_employee_date
ON shift_adjustments(employee_id, date);

CREATE INDEX IF NOT EXISTS idx_shift_adjustments_line
ON shift_adjustments(line);

CREATE INDEX IF NOT EXISTS idx_shift_adjustments_updated_at
ON shift_adjustments(updated_at_text);