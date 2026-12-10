// Plain-language privacy notice shown from the account card (PLAN D10).
// Keep it short, specific and true: it must match what the code actually stores.
export const PRIVACY_NOTICE = Object.freeze({
  title: 'Privacy and your data',
  updated: '2026-12-09',
  intro: 'This is a learning app, not a broker. It never asks for a trading account and never places trades.',
  sections: Object.freeze([
    {
      heading: 'Without an account',
      body: 'Your progress (lessons, XP, badges, settings) is stored in this browser only, under localStorage key ictlingo:v2:state. It is not sent anywhere. Clearing browser data or using another browser starts fresh; Export/Import moves it by hand.',
    },
    {
      heading: 'With an account',
      body: 'Creating an account sends your email address and password to the Supabase project configured in src/auth-config.js. The password is hashed by Supabase and is never stored by this app. Your progress is stored in one row of the public.saves table, linked to your user id and protected by Row Level Security.',
    },
    {
      heading: 'What is not collected',
      body: 'No analytics, advertising, tracking pixels or crash reporting. No name, phone number, address, payment details or trading account credentials. Market data comes from a public feed only when you open the live chart.',
    },
    {
      heading: 'Signing out and deletion',
      body: 'Signing out removes the session token from this browser but keeps the cloud copy. Use “Delete account” to erase the account and its cloud save, then “Reset Progress” on this device if you also want to clear local data.',
    },
    {
      heading: 'Who can see it',
      body: 'Only you and the person who runs this Supabase project (the database administrator) can read a save row. Do not use an account for anything you would not want the project operator to see.',
    },
  ]),
  contact: 'Questions or a deletion request: open an issue on the project repository or contact the person who gave you this app.',
});
