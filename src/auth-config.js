// Account + cloud-sync configuration (PLAN D10).
//
// Fill these two values from your Supabase project (Project Settings -> API):
//   1. Project URL           e.g. https://abcdefghijklm.supabase.co
//   2. Project API anon key  (the public "anon" key, NOT the service_role key)
//
// The anon key is designed to be public: Row Level Security on the `saves` table is what
// protects each learner's row. Never put the service_role key in this file.
// Setup steps and the SQL: docs/CLOUD_SYNC.md.
//
// Leave both empty to ship the app with cloud sync switched off: every screen still works and
// progress is saved locally in this browser.
export const SUPABASE_URL = '';
export const SUPABASE_ANON_KEY = '';

// Tests and local experiments can override the two values above at runtime by setting
//   window.__ICT_CLOUD__ = { url, key }
// before the app boots. Nothing else reads this global.
export function cloudConfig() {
  const override = (typeof window !== 'undefined' && window.__ICT_CLOUD__) || null;
  const url = String((override && override.url) || SUPABASE_URL || '').replace(/\/+$/, '');
  const key = String((override && override.key) || SUPABASE_ANON_KEY || '');
  return { url, key };
}

export function isCloudConfigured(config = cloudConfig()) {
  return /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(config.url) && config.key.length >= 20;
}
