// Writes the team assistant's instructions into the workspace's AI chat ("Settings → AI → Instructions").
// Twenty's "Ask AI" chat ignores app agents' prompts, so this is how the chat speaks as Помощник Seatiko.
// Run from crm-app/ after changing src/agents/assistant-prompt.ts:
//   node --no-warnings scripts/set-chat-instructions.mjs
// Signs in with TWENTY_ADMIN_EMAIL / TWENTY_ADMIN_PASSWORD from ../.env; TWENTY_URL defaults to http://crm.localhost.
import { readFileSync } from 'node:fs';

// Plain .mjs so the app build does not typecheck it; Node strips the types of the imported .ts file.
const { CHAT_INSTRUCTIONS } = await import('../src/agents/assistant-prompt.ts');


const env = Object.fromEntries(
  readFileSync(new URL('../../.env', import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).replace(/^["']|["']$/g, '')]),
);
const base = process.env.TWENTY_URL ?? 'http://crm.localhost';

async function metadata(query, variables, token) {
  const res = await fetch(`${base}/metadata`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!json.data || json.errors?.length) throw new Error(json.errors?.map((e) => e.message).join('; ') ?? `HTTP ${res.status}`);
  return json.data;
}

const { getLoginTokenFromCredentials: login } = await metadata(
  'mutation($e:String!,$p:String!,$o:String!){getLoginTokenFromCredentials(email:$e,password:$p,origin:$o){loginToken{token}}}',
  { e: env.TWENTY_ADMIN_EMAIL, p: env.TWENTY_ADMIN_PASSWORD, o: base },
);
const { getAuthTokensFromLoginToken: auth } = await metadata(
  'mutation($t:String!,$o:String!){getAuthTokensFromLoginToken(loginToken:$t,origin:$o){tokens{accessOrWorkspaceAgnosticToken{token}}}}',
  { t: login.loginToken.token, o: base },
);
await metadata('mutation($i:String!){updateWorkspace(data:{aiAdditionalInstructions:$i}){id}}', { i: CHAT_INSTRUCTIONS }, auth.tokens.accessOrWorkspaceAgnosticToken.token);
console.log(`AI chat instructions updated (${CHAT_INSTRUCTIONS.length} characters).`);
