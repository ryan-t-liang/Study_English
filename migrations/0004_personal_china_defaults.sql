UPDATE time_tracker.users
   SET timezone = 'Asia/Shanghai', locale = 'zh-CN', updated_at = clock_timestamp()
 WHERE timezone <> 'Asia/Shanghai' OR locale <> 'zh-CN';

ALTER TABLE time_tracker.users
  ADD CONSTRAINT users_timezone_china_only CHECK (timezone = 'Asia/Shanghai'),
  ADD CONSTRAINT users_locale_chinese_only CHECK (locale = 'zh-CN');

