# Account usage dashboard

A single page (Netlify, `netlify-deploy/index.html`) backed by one Supabase edge function (`supabase/functions/claude-usage`). It shows subscription usage limits for Claude accounts and Codex (ChatGPT) accounts.

## Codex accounts

Codex sign-in runs entirely inside the Supabase function. There is no separate worker to host.

1. In the dashboard, click **Add account**, choose **Codex**, then **Sign in with ChatGPT**.
2. Open the OpenAI link, enter the code shown in the dialog, and approve.
3. Return to the dashboard and click **Save**.

The function uses the Codex CLI's device-code sign-in (`auth.openai.com`) and reads limits from `chatgpt.com/backend-api/wham/usage`, the same endpoint the Codex CLI uses. Tokens are stored encrypted in `claude_usage_accounts`, like the Claude ones. This is not an official OpenAI API for hosted services, so it can change without notice.

If OpenAI refuses the code, turn on device code sign-in under ChatGPT Settings > Security for that account.

## Deploying

1. Run `supabase/migrations/202612030001_codex_provider.sql` once (adds the `provider` column; existing accounts default to `claude`).
2. Deploy the function: `supabase functions deploy claude-usage --no-verify-jwt`, or paste `supabase/functions/claude-usage/index.ts` into the function editor in the Supabase dashboard.
3. Deploy the `netlify-deploy` folder to Netlify: either drag the folder onto Netlify, or connect this repo (`netlify.toml` already sets it as the publish folder). The folder holds `index.html` and `_headers` (security headers).

`worker/server.mjs` is the earlier worker-based prototype. Nothing uses it any more and it can be deleted.
