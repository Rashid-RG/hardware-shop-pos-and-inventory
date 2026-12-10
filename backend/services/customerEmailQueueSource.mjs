// Read-only shared queue projection. Reminder jobs retain their separate
// per-customer/per-day identity without changing ordinary outbox uniqueness.
export const reminderKinds=Object.freeze(['upcoming-reminder','due-reminder','overdue-reminder']);
export const customerEmailQueueSource="(SELECT id,shop_id,customer_id,customer_created_at,preference_revision,recipient,kind,source_id,state,created_at FROM ars_customer_email_outbox UNION ALL SELECT 'reminder:'||jsonb_build_array(shop_id,customer_id,day::text)::text AS id,shop_id,customer_id,customer_created_at,preference_revision,recipient,kind,day::text AS source_id,state,created_at FROM ars_customer_email_reminders)";
