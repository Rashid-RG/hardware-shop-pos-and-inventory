# WhatsApp payment reminders (acceptance only)

The POS generates local reminder queues without internet. Automatic transmission is off unless the owner configures a branch-specific Meta WhatsApp Business Cloud API integration.

Configure only on the owner-controlled runtime environment:
- ARS_WHATSAPP_AUTO_SEND=true (explicit opt-in after validation)
- ARS_WHATSAPP_SHOP_ID (exact branch ID)
- ARS_WHATSAPP_API_VERSION (supported Meta Graph version, e.g. vNN.N)
- ARS_WHATSAPP_PHONE_ID (registered business phone number ID)
- ARS_WHATSAPP_TOKEN (server-side access token; never commit or expose to UI)
- ARS_WHATSAPP_TEMPLATE (approved generic utility template, no placeholders or balance details)
- ARS_WHATSAPP_LANGUAGE (approved language code)

Record actual customer permission in Outstandings > Payment Collections. Do not enable without approved template and authorized business credentials. Only positive reconciled due-today/overdue balances qualify, at most one accepted or attempted reminder in seven days. Changed phone numbers invalidate consent. No historical message backfill. An uncertain request is marked Review (or remains Submitting after interruption); verify with the provider before sending again. Accepted is not delivered. The integration does not process delivery webhooks. No keys or credentials should be included in installer artifacts. Test with an authorized test number before enabling business delivery.
