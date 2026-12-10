-- Existing unscoped policies are deliberately retired; default 30 days until reviewed again.
ALTER TABLE mail_customer_reminder_policy ADD COLUMN preference_revision TEXT;
