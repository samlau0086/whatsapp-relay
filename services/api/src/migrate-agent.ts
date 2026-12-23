import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pool } from "./db.js";
import { retryDatabaseStartup } from "./database-startup-retry.js";

export async function migrateAgentSchema():Promise<void>{
  await retryDatabaseStartup(migrateAgentSchemaOnce,{onRetry:(error,attempt,delayMs)=>console.warn("database unavailable during startup; retrying schema migration",{attempt,delayMs,code:String((error as {code?:unknown}).code??"")})});
}

async function migrateAgentSchemaOnce():Promise<void>{
  const client=await pool.connect();
  try{
  // API 与 Worker 共用会话锁，避免并行重建触发器或执行 DDL。
  await client.query("SELECT pg_advisory_lock(774129703)");
  const legacyMigrations=["014_ai_agent.sql","015_customer_addresses.sql","016_conversation_ai_takeover.sql","017_conversation_agent_modes.sql","018_ai_draft_chinese_translation.sql","019_contact_aliases.sql","020_order_templates.sql","021_order_template_defaults.sql","022_agent_provider_presets.sql","023_paypal_payment_requests.sql","024_product_pricing_cards.sql","025_currency_management.sql","026_currency_rate_metadata.sql","027_product_description.sql","028_paypal_invoice_templates.sql","029_order_item_sku_snapshot.sql","030_contact_profiles.sql","031_paypal_environment_credentials.sql","032_email_delivery.sql","033_collage_materials.sql","034_task_center.sql","035_whatsapp_cloud_api.sql","036_task_timezone_custom_holidays.sql","037_account_default_conversation_mode.sql","038_contact_timezone.sql","039_conversation_list_performance.sql","040_conversation_summaries_events.sql","041_product_order_weights.sql","042_payment_methods_profiles.sql","043_pdf_order_templates.sql","044_contact_social_methods.sql","045_agent_memory_performance.sql","046_task_reminder_indexes.sql","047_product_category_brand.sql","048_whatsapp_status_campaigns.sql","049_status_post_translation.sql","050_contact_preferred_language.sql","051_persistent_login.sql","052_contact_names_default_address.sql","053_order_business_status.sql","054_transcription_source_language.sql"];
  const schema=await client.query("SELECT to_regclass('public.channel_accounts') IS NOT NULL channel_schema");
  const channelMigrations=["055_messenger_channels.sql","056_channel_contact_search.sql","057_messenger_oauth.sql","058_shipping_templates.sql","059_shipping_destinations.sql","060_whatsapp_groups.sql","061_contact_business_location.sql","062_product_internal_pricing.sql","063_order_item_variant_snapshot.sql","064_contact_address_details.sql","065_message_comments.sql","066_paypal_profile_fees.sql","067_paypal_profile_fee_label.sql","068_conversation_failed_message_filter.sql","069_reply_suggestion_settings.sql","070_product_gallery.sql","071_order_internal_comment.sql","072_order_document_templates.sql","073_quotation_document_template.sql","074_order_tracking.sql","075_proactive_outreach.sql","076_account_quick_replies.sql","077_conversation_merge_links.sql","078_product_gallery_external_urls.sql","079_order_item_external_urls.sql","080_inquiry_order_template.sql","081_product_import_sources.sql","082_product_stock_status.sql","083_contact_whatsapp_username.sql","084_contact_provider_identity_optional.sql","085_contact_search_username_index.sql","086_paypal_profile_payment_term.sql","087_note_types.sql","088_task_execution_logs.sql","089_conversation_email.sql"];
  // Keep the email quote column migration in the startup sequence so older
  // production databases can serve the message timeline before the query
  // references message_email_details.quoted_body.
  channelMigrations.push("090_email_collapsed_quotes.sql","090_mailbox_oauth.sql","091_proactive_reply_mode.sql","092_email_reply_timeline.sql","093_email_inline_attachments.sql","094_proactive_email.sql","095_email_html_body.sql","096_email_html_render_version.sql");
  channelMigrations.push("097_livechat_schema.sql","098_livechat_language.sql","099_livechat_visitor_profile.sql","100_livechat_icon.sql","101_livechat_end_requests.sql");
  channelMigrations.push("102_conversation_timeline_merges.sql");
  channelMigrations.push("103_email_provider_instances.sql");
  channelMigrations.push("104_allow_timeline_conversation_delete.sql");
  channelMigrations.push("105_livechat_presence.sql");
  channelMigrations.push("106_conversation_origin_mode.sql");
  channelMigrations.push("107_google_mailbox_labels.sql");
  channelMigrations.push("108_mailbox_direction_switches.sql");
  channelMigrations.push("109_livechat_email_identity.sql");
  channelMigrations.push("110_shared_email_archive.sql");
  channelMigrations.push("111_livechat_ga4_conversions.sql");
  channelMigrations.push("112_google_ads_attribution.sql");
  channelMigrations.push("113_livechat_starter_messages.sql");
  channelMigrations.push("114_livechat_transcript_content_type.sql");
  channelMigrations.push("115_livechat_transcript_template.sql");
  channelMigrations.push("116_livechat_session_boundaries.sql");
  channelMigrations.push("117_livechat_working_hours.sql");
  channelMigrations.push("118_agent_playground.sql");
  channelMigrations.push("119_agent_embedding_provider.sql");
  const migrations=Boolean(schema.rows[0]?.channel_schema)?channelMigrations:[...legacyMigrations,...channelMigrations];
  for(const migration of migrations){
    const candidates=[join(process.cwd(),"migrations",migration),join(process.cwd(),"..","..","infra","postgres","migrations",migration),join(process.cwd(),"infra","postgres","migrations",migration)];
    let sql="";
    for(const file of candidates){try{sql=await readFile(file,"utf8");break;}catch{}}
    if(!sql)throw new Error(`agent_schema_migration_missing:${migration}`);
    try{await client.query(sql);}catch(error){
      throw Object.assign(new Error(`agent_schema_migration_failed:${migration}`,{cause:error}),{code:(error as {code?:unknown}).code});
    }
  }
  }finally{
    try{await client.query("SELECT pg_advisory_unlock(774129703)");}finally{client.release();}
  }
}
