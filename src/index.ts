#!/usr/bin/env node
/**
 * dd-ai-reply-with-approval
 *
 * 1. GET  /whoami                 (whoami)                 check the key and its scopes
 * 2. GET  /chats/all/v2           (list_all_chats_v2)      list unread chats
 * 3. GET  /chats/{id}/v3          (get_chat_messages)      check who is the active chatter
 * 4. POST /chats/{id}/prompt      (generate_chat_ai_reply) draft a reply; this sends nothing
 * 5. a human reads the draft and types "y" to approve it
 * 6. POST /chats/{id}             (send_chat_message)      the real send, only after step 5
 *
 * Every endpoint and field comes from https://api.dirtydialogues.com/skill.md
 */
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { DdApiError, DdClient, requireApiKey, type WhoAmI } from "./dd.js";

const TONES = ["chatty", "flirty", "horny"] as const;
const PERSONAS = ["dirty_debbie", "dirty_harry"] as const;

interface Options {
  chatId?: string;
  draftOnly: boolean;
  language: string;
  tone: (typeof TONES)[number];
  persona: (typeof PERSONAS)[number];
  limit: number;
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    draftOnly: process.env.DD_DRAFT_ONLY === "1",
    language: (process.env.DD_REPLY_LANGUAGE ?? "EN").toUpperCase(),
    // The API defaults to "horny"; we send "flirty" explicitly, like the portal.
    tone: (process.env.DD_REPLY_TONE as Options["tone"]) ?? "flirty",
    persona: (process.env.DD_REPLY_PERSONA as Options["persona"]) ?? "dirty_debbie",
    limit: 10,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--chat") opts.chatId = next();
    else if (a === "--draft-only") opts.draftOnly = true;
    else if (a === "--language") opts.language = next().toUpperCase();
    else if (a === "--tone") opts.tone = next() as Options["tone"];
    else if (a === "--persona") opts.persona = next() as Options["persona"];
    else if (a === "--limit") opts.limit = Math.max(1, Math.min(100, Number(next()) || 10));
    else if (a === "--help" || a === "-h") {
      console.log(
        "Usage: npm start -- [--chat <chat public_id>] [--draft-only] [--language EN] [--tone chatty|flirty|horny] [--persona dirty_debbie|dirty_harry] [--limit 10]",
      );
      process.exit(0);
    } else throw new Error(`Unknown argument: ${a}`);
  }
  if (!TONES.includes(opts.tone)) throw new Error(`--tone must be one of ${TONES.join(", ")}`);
  if (!PERSONAS.includes(opts.persona)) throw new Error(`--persona must be one of ${PERSONAS.join(", ")}`);
  return opts;
}

type Chat = Record<string, unknown>;

/**
 * skill.md documents the chat list response as {total, unread, chats, pinned, allow_auto_read}
 * and says chat ids are the chat `public_id`, but it does not list the fields of each chat
 * entry. So we read the id and a label defensively and print nothing else.
 */
function chatId(c: Chat): string | undefined {
  const v = c.public_id ?? c.id;
  return typeof v === "string" ? v : undefined;
}

function chatLabel(c: Chat): string {
  for (const k of ["custom_display_name", "display_name", "name"]) {
    const v = c[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "(no display name)";
}

async function ask(rl: ReturnType<typeof createInterface>, q: string): Promise<boolean> {
  const a = (await rl.question(q)).trim().toLowerCase();
  return a === "y" || a === "yes";
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dd = new DdClient(requireApiKey());

  if (!stdin.isTTY) {
    console.error("This tool needs an interactive terminal: every AI call and every send is confirmed by a human.");
    process.exit(1);
  }
  const rl = createInterface({ input: stdin, output: stdout });

  try {
    // 1. whoami: which organisation, which scopes.
    const me = await dd.get<WhoAmI>("/whoami");
    console.log(`Organisation: ${me.organisation.name}  (key level: ${me.access_level})`);
    const has = (s: string) => me.scopes.includes(s);
    for (const s of ["chats:read", "ai:write"]) {
      if (!has(s)) {
        console.error(`This key lacks the ${s} scope, which this example needs. Scopes on this key: ${me.scopes.join(", ") || "(none)"}`);
        process.exit(1);
      }
    }
    const canSend = has("chats:write") && !opts.draftOnly;
    if (!canSend) {
      console.log(
        opts.draftOnly
          ? "Draft-only mode: nothing will be sent."
          : "This key has no chats:write scope, so this run is draft-only: nothing will be sent.",
      );
    }

    // 2. pick a chat.
    let id = opts.chatId;
    if (!id) {
      const list = await dd.get<{ total?: number; unread?: number; chats?: Chat[] }>("/chats/all/v2", {
        query: { models: "ALL", platforms: "ALL", filters: "unread" },
      });
      const chats = (list.chats ?? []).filter((c) => chatId(c)).slice(0, opts.limit);
      if (chats.length === 0) {
        console.log("No unread chats right now.");
        return;
      }
      console.log(`\nUnread chats (${list.unread ?? chats.length} unread in total, showing ${chats.length}):`);
      chats.forEach((c, i) => console.log(`  ${String(i + 1).padStart(2)}. ${chatLabel(c)}  [${chatId(c)}]`));
      const pick = Number((await rl.question("\nPick a chat number (empty to quit): ")).trim());
      if (!pick || pick < 1 || pick > chats.length) return;
      id = chatId(chats[pick - 1])!;
    }

    // 3. is a human already handling this chat?
    const msgs = await dd.get<{ active_chatter?: unknown }>(`/chats/${encodeURIComponent(id)}/v3`);
    if (msgs.active_chatter) {
      console.log(
        `\nNote: this chat has an active chatter (${JSON.stringify(msgs.active_chatter)}). ` +
          "Do not send over a human who is working this chat. Check the DD inbox first.",
      );
    }

    // 4. draft a reply. This costs AI credits but sends nothing to the fan.
    console.log(`\nDrafting with language=${opts.language}, tone=${opts.tone}, persona=${opts.persona}.`);
    if (!(await ask(rl, "Generate an AI draft for this chat? This spends AI credits. [y/N] "))) return;

    let draft: { reply?: string; total_price_usd?: number; blocked?: boolean };
    try {
      draft = await dd.post(`/chats/${encodeURIComponent(id)}/prompt`, {
        body: { language: opts.language, tone: opts.tone, persona: opts.persona },
      });
    } catch (e) {
      if (e instanceof DdApiError && e.status === 403 && JSON.stringify(e.body).includes("NOT_ENOUGH_FUNDS_TRESHOLD")) {
        console.error("Not enough AI credits (balance below 0.5). Top up in Dirty Dialogues; retrying will not help.");
        process.exit(1);
      }
      throw e;
    }
    if (draft.blocked || !draft.reply) {
      console.log("The AI draft was blocked by the safety checks (nothing was charged). Write this reply yourself in the DD inbox.");
      return;
    }

    console.log("\n----- AI draft (not sent) -----");
    console.log(draft.reply);
    console.log("-------------------------------");
    console.log(`Cost of this draft: $${draft.total_price_usd ?? "?"}`);
    console.log("Read the chat in the DD inbox before approving: the draft is based on the last 4 messages only.");
    console.log("Banned words are NOT blocked by the API. Check the wording yourself.");

    if (!canSend) {
      console.log("\nDraft only. Nothing was sent.");
      return;
    }

    // 5. human approval. Default is No.
    const ok = await ask(
      rl,
      "\nSend this exact text to the fan now? This is a real, immediate send with no undo. Type y to send [y/N] ",
    );
    if (!ok) {
      console.log("Not sent.");
      return;
    }

    // 6. the real send.
    try {
      await dd.post(`/chats/${encodeURIComponent(id)}`, { body: { messages: [{ message: draft.reply }] } });
      console.log("Sent.");
    } catch (e) {
      if (e instanceof DdApiError && e.status === 409) {
        console.error(`Not sent: the platform account is not active (${JSON.stringify(e.body)}). Nothing was stored or queued.`);
        process.exit(1);
      }
      throw e;
    }
  } finally {
    rl.close();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
