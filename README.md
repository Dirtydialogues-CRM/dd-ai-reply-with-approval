# dd-ai-reply-with-approval

A small Node/TypeScript command-line example for the [Dirty Dialogues](https://dirtydialogues.com) API. It drafts a reply to a fan with Dirty Dialogues' AI and **sends nothing until a human reads the draft and types `y`**.

> Independent software; not affiliated with OnlyFans or any other platform.
> **18+ only.**

## What it does

| Step | Call | What happens |
| --- | --- | --- |
| 1 | `GET /whoami` | Shows the organisation and checks that the key has the scopes it needs |
| 2 | `GET /chats/all/v2?models=ALL&platforms=ALL&filters=unread` | Lists unread chats. You pick one (or pass `--chat <public_id>`) |
| 3 | `GET /chats/{id}/v3` | Warns you if a chatter is already active on that chat |
| 4 | `POST /chats/{id}/prompt` | Asks you first, then drafts **one** reply suggestion. Spends AI credits. **Sends nothing.** |
| 5 | you | Read the draft. Default answer is **No** |
| 6 | `POST /chats/{id}` | Only after you type `y`: the real, immediate send to the fan |

The MCP tool names for the same calls are `whoami`, `list_all_chats_v2`, `get_chat_messages`, `generate_chat_ai_reply` and `send_chat_message`.

The tool refuses to run without an interactive terminal, so a script or cron job cannot approve a send by itself.

## Setup

Requirements: Node 20.6 or later and a Dirty Dialogues agency account. New agencies get a **14-day trial, starts when you add a card**.

1. In Dirty Dialogues, open **Settings → API keys** (Owner only) and create a key.
   - **Recommended: `chats:read` + `ai:write` only.** That is enough to draft; it cannot send anything to a fan. (There is no fully read-only way to draft: the draft endpoint needs `ai:write` and spends AI credits.)
   - Add `chats:write` only if you want the send step. Without it the tool runs in draft-only mode.
   - Limit the key to the models you test with, and give it an expiry date.
   - The portal's Chatter preset has only `ai:read`, so set the scopes per key.
2. Install and build:

   ```bash
   npm install
   npm run build
   ```

3. Set the key and run:

   ```bash
   export DD_API_KEY=dd_live_xxxxxxxx_xxxxxxxx
   npm start
   ```

   Or copy `.env.example` to `.env` and run `npm run start:env`.

If `DD_API_KEY` is missing, the tool stops with a message that says how to set it.

### Options

```
npm start -- --chat <chat public_id>   skip the chat list
npm start -- --draft-only              never offer the send step
npm start -- --language NL             reply language (default EN)
npm start -- --tone chatty|flirty|horny
npm start -- --persona dirty_debbie|dirty_harry
npm start -- --limit 20                how many unread chats to list (default 10)
```

The API's own default tone is `horny`; this example sends `flirty` unless you choose otherwise.

## Things to know before you send

- `POST /chats/{id}` is a **real, immediate send with no dry run and no undo.**
- If nobody is the active chatter, the key's service user becomes the active chatter, and it is visible in the portal. Don't send over a human who is working the chat.
- Banned words are **not** blocked by the API. A message with one is still sent; a human only gets a notification afterwards.
- The draft is based on the chat's last 4 messages. Read the chat in the Dirty Dialogues inbox before you approve.
- A `409 MODEL_NOT_ACTIVE` means the platform account is off; nothing was stored or queued.
- A `403 NOT_ENOUGH_FUNDS_TRESHOLD` on the draft means the AI-credit balance is below 0.5. Top up; don't retry.

## Limits of this example

- skill.md documents the chat-list response (`{total, unread, chats, pinned, allow_auto_read}`) and that chat ids are the chat `public_id`, but not every field of a chat entry or a message. So the tool shows only a display name and the chat id, and does not print the message history. Read the chat in the inbox.
- Chat lists have no `since` cursor and no webhooks. Don't poll the list faster than every 10 seconds.

## Links

- API reference (source of truth): <https://api.dirtydialogues.com/skill.md>
- Developer docs and MCP setup: <https://dirtydialogues-crm.github.io/>
- Hosted MCP server: `https://mcp.dirtydialogues.com/mcp` (header `x-api-key`)
- Help center: <https://help.dirtydialogues.com/>
- Read-only dashboard example: [dd-mini-crm-dashboard](https://github.com/Dirtydialogues-CRM/dd-mini-crm-dashboard)

## License

MIT, see [LICENSE](./LICENSE).
