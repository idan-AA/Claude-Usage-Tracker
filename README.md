# Account usage dashboard

## Deployment status

The existing Claude dashboard uses Netlify for the page and Supabase for the backend. The Codex changes in this folder are a worker-based prototype. They do not provide a Supabase-only deployment.

The previous instructions to expose a Codex worker through a tunnel have been withdrawn. OpenAI documents Codex App Server authentication for local applications and explicitly excludes hosted services. Its public Sign in with ChatGPT documentation directs apps to ChatGPT settings for account usage. A supported hosted interface for reading personal Codex quota windows would be needed to implement this dashboard as requested.

[Codex App Server authentication](https://learn.chatgpt.com/docs/app-server) · [Sign in with ChatGPT usage guidance](https://developers.openai.com/siwc/ui-ux-guidelines)

## Existing Claude installation

Keep the working Netlify deployment and the existing Supabase function named `claude-usage`. The Codex prototype requires no action on an existing installation. If you already ran the provider migration, it can stay in place. Existing accounts default to `claude`.
