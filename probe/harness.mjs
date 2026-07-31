#!/usr/bin/env node
// Extraction probe harness — replays exported ST chats per-message via OpenRouter.
// Zero dependencies; Node 18+. See probe/README.md.
//
// Usage:
//   OPENROUTER_API_KEY=... node probe/harness.mjs [flags]
// Flags:
//   --model <slug>      default: google/gemini-3.1-flash-lite
//   --reasoning <v>     off|low|medium|high (default off — thinking tokens eat the
//                       completion budget and truncate the JSON; see README)
//   --corpus <dir>      default: probe/corpus
//   --out <dir>         default: probe/results
//   --window <n>        context messages before target (default 3)
//   --min-chars <n>     skip shorter messages (default 200 ≈ 50 tokens)
//   --include-user      also extract from user messages (default: narrator only)
//   --limit <n>         max eligible messages per chat (0 = all)
//   --stability <n>     re-run the first n eligible messages twice and diff
//   --delay <ms>        sleep between requests (default 0)
//   --dry               print the first assembled request and exit

import fs from "node:fs";
import path from "node:path";

// ---------- flags ----------
const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return dflt;
  const v = argv[i + 1];
  return v === undefined || v.startsWith("--") ? true : v;
};
const CFG = {
  model: flag("model", "google/gemini-3.1-flash-lite"),
  reasoning: flag("reasoning", "off"),
  corpus: flag("corpus", "probe/corpus"),
  out: flag("out", "probe/results"),
  window: Number(flag("window", 3)),
  minChars: Number(flag("min-chars", 200)),
  includeUser: !!flag("include-user", false),
  limit: Number(flag("limit", 0)),
  stability: Number(flag("stability", 0)),
  delay: Number(flag("delay", 0)),
  dry: !!flag("dry", false),
};

const API_KEY = process.env.OPENROUTER_API_KEY;
if (!API_KEY && !CFG.dry) {
  console.error("OPENROUTER_API_KEY not set. Export it or use --dry.");
  process.exit(1);
}

const here = path.dirname(new URL(import.meta.url).pathname);
const SYSTEM_PROMPT = fs.readFileSync(path.join(here, "prompt.txt"), "utf8");
const SCHEMA = JSON.parse(fs.readFileSync(path.join(here, "schema.json"), "utf8"));

// ---------- corpus loading ----------
// ST JSONL export: first line is chat header (no `mes`), rest are messages.
function loadChat(file) {
  const lines = fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim());
  const msgs = [];
  for (const line of lines) {
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (typeof obj.mes !== "string") continue; // header / junk
    msgs.push({
      name: obj.name ?? "?",
      is_user: !!obj.is_user,
      is_system: !!obj.is_system,
      mes: obj.mes,
    });
  }
  return msgs;
}

function eligible(msg) {
  if (msg.is_system) return { ok: false, reason: "system" };
  if (msg.is_user && !CFG.includeUser) return { ok: false, reason: "user" };
  if (msg.mes.length < CFG.minChars) return { ok: false, reason: "too_short" };
  return { ok: true };
}

function buildUserText(msgs, i) {
  const ctx = msgs.slice(Math.max(0, i - CFG.window), i);
  const fmt = (m) => `[${m.name}]: ${m.mes}`;
  return (
    (ctx.length
      ? `CONTEXT (for resolving names and pronouns only):\n${ctx.map(fmt).join("\n\n")}\n\n`
      : "") +
    `TARGET (extract entities from this message only):\n${fmt(msgs[i])}`
  );
}

// ---------- API (OpenRouter, OpenAI-compatible) ----------
async function callModel(userText) {
  const body = {
    model: CFG.model,
    temperature: 0,
    // Generous ceiling: priced per token actually used, and a tight ceiling is what
    // truncates JSON mid-string on thinking models.
    max_tokens: 8192,
    // Thinking models burn completion budget on reasoning before writing the JSON —
    // the 2026-07-30 smoke run lost 13/37 calls to exactly this. Default: off.
    reasoning: CFG.reasoning === "off" ? { enabled: false } : { effort: CFG.reasoning },
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userText },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "extraction", strict: true, schema: SCHEMA },
    },
    // Only route to providers that actually support response_format —
    // a silent fallback to a non-structured provider would corrupt the validity metric.
    provider: { require_parameters: true },
    // Ask OpenRouter to include real cost in the usage block.
    usage: { include: true },
  };
  const t0 = Date.now();
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${API_KEY}`,
      "X-Title": "openworld-extraction-probe",
    },
    body: JSON.stringify(body),
  });
  const ms = Date.now() - t0;
  if (!res.ok) {
    const text = await res.text();
    return { ok: false, error: `HTTP ${res.status}: ${text.slice(0, 300)}`, ms };
  }
  const json = await res.json();
  if (json.error) {
    return { ok: false, error: `API: ${JSON.stringify(json.error).slice(0, 300)}`, ms };
  }
  const usage = json.usage ?? {};
  let raw = json.choices?.[0]?.message?.content;
  if (!raw) return { ok: false, error: "empty response", ms, usage };
  // Safety: some models wrap JSON in fences despite response_format.
  raw = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.entities)) throw new Error("no entities array");
    return { ok: true, parsed, ms, usage };
  } catch (e) {
    return { ok: false, error: `parse: ${e.message}`, raw: raw.slice(0, 500), ms, usage };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nameKey = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();

// ---------- main ----------
async function main() {
  const files = fs
    .readdirSync(CFG.corpus, { withFileTypes: false })
    .filter((f) => /\.(jsonl|json)$/i.test(f))
    .map((f) => path.join(CFG.corpus, f));
  if (!files.length) {
    console.error(`No .jsonl files in ${CFG.corpus}. Export chats from ST and drop them there.`);
    process.exit(1);
  }

  const summary = {
    config: CFG,
    startedAt: new Date().toISOString(),
    chats: {},
    totals: {
      calls: 0, validCalls: 0, failedCalls: 0,
      emptyExtractions: 0, entities: 0,
      byKind: {}, bySalience: {},
      promptTokens: 0, outputTokens: 0, costUsd: 0, msTotal: 0,
    },
    entityFrequency: {}, // nameKey -> { name, count, kinds:Set-ish, saliences, chats }
    stability: [],
  };

  for (const file of files) {
    const chatName = path.basename(file).replace(/\.(jsonl|json)$/i, "");
    const msgs = loadChat(file);
    const outDir = path.join(CFG.out, chatName);
    fs.mkdirSync(outDir, { recursive: true });

    const chatStat = { messages: msgs.length, eligible: 0, skipped: {}, results: [] };
    summary.chats[chatName] = chatStat;
    let processed = 0;

    for (let i = 0; i < msgs.length; i++) {
      const e = eligible(msgs[i]);
      if (!e.ok) {
        chatStat.skipped[e.reason] = (chatStat.skipped[e.reason] ?? 0) + 1;
        continue;
      }
      chatStat.eligible++;
      if (CFG.limit && processed >= CFG.limit) continue;
      processed++;

      const userText = buildUserText(msgs, i);
      if (CFG.dry) {
        console.log(`--- SYSTEM ---\n${SYSTEM_PROMPT}\n--- USER (${chatName} #${i}) ---\n${userText}`);
        return;
      }

      const r = await callModel(userText);
      summary.totals.calls++;
      summary.totals.msTotal += r.ms;
      summary.totals.promptTokens += r.usage?.prompt_tokens ?? 0;
      summary.totals.outputTokens += r.usage?.completion_tokens ?? 0;
      summary.totals.costUsd += r.usage?.cost ?? 0;

      const rec = { index: i, speaker: msgs[i].name, chars: msgs[i].mes.length, ...r };
      fs.writeFileSync(path.join(outDir, `${String(i).padStart(4, "0")}.json`), JSON.stringify(rec, null, 2));

      if (!r.ok) {
        summary.totals.failedCalls++;
        console.log(`✗ ${chatName} #${i}: ${r.error}`);
      } else {
        summary.totals.validCalls++;
        const ents = r.parsed.entities;
        if (!ents.length) summary.totals.emptyExtractions++;
        for (const ent of ents) {
          summary.totals.entities++;
          summary.totals.byKind[ent.kind] = (summary.totals.byKind[ent.kind] ?? 0) + 1;
          summary.totals.bySalience[ent.salience] = (summary.totals.bySalience[ent.salience] ?? 0) + 1;
          const k = nameKey(ent.name);
          const f = (summary.entityFrequency[k] ??= { name: ent.name, count: 0, kinds: {}, saliences: {}, aliases: {} });
          f.count++;
          f.kinds[ent.kind] = (f.kinds[ent.kind] ?? 0) + 1;
          f.saliences[ent.salience] = (f.saliences[ent.salience] ?? 0) + 1;
          for (const a of ent.aliases ?? []) f.aliases[nameKey(a)] = a;
        }
        console.log(`✓ ${chatName} #${i}: ${ents.length} entities (${r.ms}ms)`);
      }
      if (CFG.delay) await sleep(CFG.delay);
    }

    // stability pass: re-run first N eligible, diff entity name sets
    if (CFG.stability > 0) {
      let done = 0;
      for (let i = 0; i < msgs.length && done < CFG.stability; i++) {
        if (!eligible(msgs[i]).ok) continue;
        done++;
        const r2 = await callModel(buildUserText(msgs, i));
        const p1 = path.join(outDir, `${String(i).padStart(4, "0")}.json`);
        if (!fs.existsSync(p1) || !r2.ok) continue;
        const first = JSON.parse(fs.readFileSync(p1, "utf8"));
        if (!first.ok) continue;
        const set1 = new Set(first.parsed.entities.map((x) => nameKey(x.name)));
        const set2 = new Set(r2.parsed.entities.map((x) => nameKey(x.name)));
        const onlyFirst = [...set1].filter((x) => !set2.has(x));
        const onlySecond = [...set2].filter((x) => !set1.has(x));
        summary.stability.push({ chat: chatName, index: i, agree: onlyFirst.length + onlySecond.length === 0, onlyFirst, onlySecond });
        if (CFG.delay) await sleep(CFG.delay);
      }
    }
  }

  // ---------- report ----------
  const t = summary.totals;
  const top = Object.values(summary.entityFrequency).sort((a, b) => b.count - a.count).slice(0, 20);
  summary.finishedAt = new Date().toISOString();
  fs.mkdirSync(CFG.out, { recursive: true });
  fs.writeFileSync(path.join(CFG.out, "summary.json"), JSON.stringify(summary, null, 2));

  console.log("\n=== SUMMARY ===");
  console.log(`calls: ${t.calls}  valid: ${t.validCalls}  failed: ${t.failedCalls}  validity: ${t.calls ? ((100 * t.validCalls) / t.calls).toFixed(1) : 0}%`);
  console.log(`empty extractions: ${t.emptyExtractions}/${t.validCalls} (empty is healthy — see prompt rule 2)`);
  console.log(`entities: ${t.entities}  byKind: ${JSON.stringify(t.byKind)}  bySalience: ${JSON.stringify(t.bySalience)}`);
  console.log(`tokens: prompt ${t.promptTokens}, output ${t.outputTokens}  |  cost: $${t.costUsd.toFixed(4)} (${t.validCalls ? `$${(t.costUsd / t.validCalls).toFixed(6)}/msg` : "n/a"})  |  avg latency: ${t.calls ? Math.round(t.msTotal / t.calls) : 0}ms`);
  if (summary.stability.length) {
    const agree = summary.stability.filter((s) => s.agree).length;
    console.log(`stability: ${agree}/${summary.stability.length} identical re-runs (diffs in summary.json)`);
  }
  console.log("\nTop entities (frequency across messages — eyeball for name drift / duplicates):");
  for (const f of top) {
    const aliases = Object.values(f.aliases).join(", ");
    console.log(`  ${String(f.count).padStart(3)}× ${f.name} [${Object.keys(f.kinds).join("/")}] ${aliases ? `(aka: ${aliases})` : ""}`);
  }
  console.log(`\nFull data: ${path.join(CFG.out, "summary.json")} + per-message files.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
