const MODULE = "openworld";
const JOURNAL_KEY = "openworld_journal";
const LOG_PREFIX = "[OpenWorld]";
const SETTINGS_VERSION = 1;
const LEDGER_VERSION = 1;
const BINDING_VERSION = 1;
const JOURNAL_CAP = 500;
const ledgerKey = (worldId2) => `openworld_world_${worldId2}`;
const BOOK_FOR = {
  character: "Characters",
  location: "Locations",
  item: "Items",
  faction: "Factions",
  event: "Events"
};
const WORLD_BOOK = "World";
const WI_DEFAULTS = {
  character: { constant: false, position: 1, depth: 4, order: 100, probability: 100, selective: true, scanRecursion: true, preventRecursion: false },
  location: { constant: false, position: 1, depth: 4, order: 100, probability: 100, selective: true, scanRecursion: true, preventRecursion: false },
  item: { constant: false, position: 1, depth: 4, order: 80, probability: 100, selective: true, scanRecursion: true, preventRecursion: false },
  faction: { constant: false, position: 1, depth: 4, order: 100, probability: 100, selective: true, scanRecursion: true, preventRecursion: false },
  event: { constant: false, position: 1, depth: 4, order: 90, probability: 100, selective: true, scanRecursion: false, preventRecursion: false }
};
const WI_ROSTER = { constant: true, position: 1, depth: 4, order: 60, probability: 100, selective: false, scanRecursion: false, preventRecursion: true };
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
function randomId(len = 8) {
  const bytes = new Uint8Array(len);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}
const entityId = () => `e_${randomId()}`;
const proposalId = () => `p_${Date.now().toString(36)}_${randomId(4)}`;
const worldId = () => `w_${randomId()}`;
const msgId = () => `m_${randomId()}`;
function slugify$1(name) {
  return name.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "unnamed";
}
function bookBelongsToPrefix(bookName, prefix) {
  if (!prefix) return false;
  const book = String(bookName).toLowerCase();
  const pref = String(prefix).toLowerCase();
  if (book === pref) return true;
  if (!book.startsWith(pref + "_")) return false;
  const suffix = book.slice(pref.length + 1);
  return suffix.length > 0 && !suffix.includes("_");
}
function bookNameFor(prefix, kind) {
  return `${prefix}_${BOOK_FOR[kind]}`;
}
function worldBookName(prefix) {
  return `${prefix}_${WORLD_BOOK}`;
}
function isManagedBook(bookName, prefixes) {
  return prefixes.some((p) => bookBelongsToPrefix(bookName, p));
}
function sanitizePrefix(name) {
  const cleaned = name.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "").slice(0, 32);
  return cleaned || "World";
}
const sandbox = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.defineProperty({
  __proto__: null,
  bookBelongsToPrefix,
  bookNameFor,
  isManagedBook,
  sanitizePrefix,
  worldBookName
}, Symbol.toStringTag, { value: "Module" }));
let debugEnabled = false;
function setDebugLogging(on) {
  debugEnabled = on;
}
const log = (...args) => console.log(LOG_PREFIX, ...args);
const error = (...args) => console.error(LOG_PREFIX, ...args);
const debug = (...args) => {
  if (debugEnabled) console.debug(LOG_PREFIX, ...args);
};
function ctx() {
  return SillyTavern.getContext();
}
function storage() {
  return SillyTavern.libs.localforage;
}
function extensionSettings() {
  return ctx().extensionSettings;
}
function saveSettingsDebounced() {
  ctx().saveSettingsDebounced();
}
function chatMetadata() {
  return ctx().chatMetadata;
}
function saveMetadataDebounced() {
  const c = ctx();
  (c.saveMetadataDebounced ?? c.saveMetadata)();
}
function currentChatId() {
  return ctx().chatId ?? null;
}
function eventName(c, name) {
  return c.eventTypes?.[name] ?? c.event_types?.[name] ?? name;
}
function onEvent(name, handler) {
  const c = ctx();
  c.eventSource.on(eventName(c, name), handler);
}
function onEventLast(name, handler) {
  const c = ctx();
  const es = c.eventSource;
  if (typeof es.makeLast === "function") es.makeLast(eventName(c, name), handler);
  else es.on(eventName(c, name), handler);
}
function chat() {
  return ctx().chat ?? [];
}
function saveChatDebounced() {
  ctx().saveChatDebounced?.();
}
function playerNames() {
  const c = ctx();
  const names = /* @__PURE__ */ new Set();
  if (typeof c.name1 === "string" && c.name1) names.add(c.name1);
  names.add("{{user}}");
  return [...names];
}
function cardHintVersion() {
  const c = ctx();
  const character = c.characters?.[c.characterId];
  const version2 = character?.data?.extensions?.openworld?.hints;
  return typeof version2 === "string" && version2 ? version2 : null;
}
function connectionProfiles() {
  return ctx().extensionSettings?.connectionManager?.profiles ?? [];
}
function findProfile(idOrName) {
  const needle = idOrName.trim().toLowerCase();
  return connectionProfiles().find(
    (p) => p.id === idOrName || (p.name ?? "").toLowerCase() === needle
  ) ?? null;
}
async function sendCompletion(profileId, messages, maxTokens, overridePayload = {}) {
  const c = ctx();
  const service = c.ConnectionManagerRequestService;
  if (!service) throw new Error("ConnectionManagerRequestService unavailable — update SillyTavern");
  const result = await service.sendRequest(profileId, messages, maxTokens, { stream: false, extractData: true }, overridePayload);
  const content = result?.content;
  if (content && typeof content === "object") return content;
  if (typeof content !== "string" || !content) throw new Error("empty response");
  return content;
}
async function loadBook(name) {
  try {
    return await ctx().loadWorldInfo(name) ?? null;
  } catch {
    return null;
  }
}
async function saveBook(name, data) {
  await ctx().saveWorldInfo(name, data, true);
  ctx().reloadWorldInfoEditor?.(name, false);
}
async function bookNames() {
  const c = ctx();
  try {
    if (typeof c.updateWorldInfoList === "function") await c.updateWorldInfoList();
  } catch {
  }
  const names = c.getWorldInfoNames?.() ?? c.world_names ?? [];
  return Array.isArray(names) ? [...names] : [];
}
async function setBookActive(name, active2) {
  const cmd = `/world silent=true state=${active2 ? "on" : "off"} ${name}`;
  const c = ctx();
  if (typeof c.executeSlashCommandsWithOptions === "function") {
    await c.executeSlashCommandsWithOptions(cmd, { handleParserErrors: true, handleExecutionErrors: true });
  } else if (typeof c.executeSlashCommands === "function") {
    await c.executeSlashCommands(cmd);
  }
}
function activeBookNames() {
  const options = document.querySelectorAll("#world_info option:checked");
  return Array.from(options).map((o) => o.text.trim()).filter(Boolean);
}
function toast(kind, message) {
  const t = globalThis.toastr;
  if (t?.[kind]) t[kind](message, "OpenWorld");
  else console.log(`[OpenWorld/${kind}] ${message}`);
}
function echoSystem(text) {
  const c = ctx();
  if (typeof c.sendSystemMessage === "function") {
    const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    c.sendSystemMessage("generic", `<pre style="white-space:pre-wrap">${escaped}</pre>`);
  } else {
    toast("info", text);
  }
}
function registerCommand(opts) {
  const c = ctx();
  const { SlashCommandParser, SlashCommand, SlashCommandNamedArgument, SlashCommandArgument, ARGUMENT_TYPE } = c;
  SlashCommandParser.addCommandObject(SlashCommand.fromProps({
    name: opts.name,
    helpString: opts.help,
    returns: ARGUMENT_TYPE.STRING,
    namedArgumentList: (opts.namedArgs ?? []).map(
      (a) => SlashCommandNamedArgument.fromProps({
        name: a.name,
        description: a.description,
        typeList: [ARGUMENT_TYPE.STRING],
        isRequired: a.isRequired ?? false,
        enumList: a.enumList
      })
    ),
    unnamedArgumentList: opts.unnamedDescription ? [SlashCommandArgument.fromProps({
      description: opts.unnamedDescription,
      typeList: [ARGUMENT_TYPE.STRING],
      isRequired: opts.unnamedRequired ?? false,
      acceptsMultiple: true
    })] : [],
    callback: async (named, unnamed) => {
      const text = Array.isArray(unnamed) ? unnamed.join(" ") : String(unnamed ?? "");
      return await opts.callback(named, text);
    }
  }));
}
function defaultSettings() {
  return {
    v: SETTINGS_VERSION,
    debugMode: false,
    enableInNewChats: "on",
    worlds: {},
    extraction: {
      profileId: "",
      autoExtract: true,
      // safe even when on: no profile → journaled no-op
      includeUser: false,
      minChars: 200,
      lag: 1,
      maxLookback: 20,
      triggerThreshold: 2,
      parallel: 1,
      timeDelayMs: 0,
      retryBudget: 3,
      maxResponseTokens: 2048,
      contextWindow: 3
    },
    backfill: {
      packSize: 5,
      // §5: 500 calls versus 100 is the whole point
      parallel: 2,
      timeDelayMs: 0
    },
    candidacy: {
      minEvidence: 2,
      centralAtOne: true,
      rejectCooldown: 5,
      maxInbox: 25
    },
    compaction: {
      tokenThreshold: 300,
      // §11 default
      maxPerRun: 5
    }
  };
}
const MIGRATIONS = {
  // 1: (prev) => ({ ...prev, v: 2, newField: default }),
};
function migrateSettings(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.v !== "number") {
    return defaultSettings();
  }
  let current = { ...raw };
  while (current.v < SETTINGS_VERSION) {
    const step = MIGRATIONS[current.v];
    if (!step) return { ...defaultSettings(), ...current, v: SETTINGS_VERSION };
    current = step(current);
  }
  const defaults = defaultSettings();
  return {
    ...defaults,
    ...current,
    extraction: { ...defaults.extraction, ...current.extraction ?? {} },
    backfill: { ...defaults.backfill, ...current.backfill ?? {} },
    candidacy: { ...defaults.candidacy, ...current.candidacy ?? {} },
    compaction: { ...defaults.compaction, ...current.compaction ?? {} }
  };
}
let cached$1 = null;
function getSettings() {
  if (cached$1) return cached$1;
  const all = extensionSettings();
  cached$1 = migrateSettings(all[MODULE]);
  all[MODULE] = cached$1;
  setDebugLogging(cached$1.debugMode);
  return cached$1;
}
function saveSettings() {
  saveSettingsDebounced();
}
async function loadLedger(worldIdStr) {
  try {
    const raw = await storage().getItem(ledgerKey(worldIdStr));
    if (!raw || typeof raw !== "object") return null;
    return migrateLedger(raw);
  } catch {
    return null;
  }
}
async function saveLedger(ledger2) {
  try {
    const stored = await storage().getItem(ledgerKey(ledger2.worldId));
    if (stored && stored.rev > ledger2.rev) {
      return { ok: false, conflict: true };
    }
    ledger2.rev += 1;
    await storage().setItem(ledgerKey(ledger2.worldId), ledger2);
    return { ok: true };
  } catch (error2) {
    return { ok: false, error: error2 };
  }
}
function migrateLedger(raw) {
  if (raw.v === LEDGER_VERSION) return raw;
  return raw;
}
async function mintWorld(displayName) {
  const settings = getSettings();
  const id = worldId();
  const base = sanitizePrefix(displayName);
  const taken = new Set(Object.values(settings.worlds).map((w) => w.prefix.toLowerCase()));
  let prefix = base;
  for (let n = 2; taken.has(prefix.toLowerCase()); n++) prefix = `${base}${n}`;
  const ledger2 = {
    v: LEDGER_VERSION,
    worldId: id,
    displayName,
    prefix,
    rev: 0,
    registry: {},
    inbox: []
  };
  const save = await saveLedger(ledger2);
  if (save.ok) {
    settings.worlds[id] = { displayName, prefix };
    saveSettings();
  }
  return { ledger: ledger2, save };
}
function knownPrefixes() {
  return Object.values(getSettings().worlds).map((w) => w.prefix);
}
const ledger = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.defineProperty({
  __proto__: null,
  knownPrefixes,
  loadLedger,
  migrateLedger,
  mintWorld,
  saveLedger
}, Symbol.toStringTag, { value: "Module" }));
function getBinding() {
  const meta = chatMetadata();
  const raw = meta?.[MODULE];
  if (!raw || typeof raw !== "object" || typeof raw.worldId !== "string") return null;
  return { v: raw.v ?? BINDING_VERSION, worldId: raw.worldId, mode: raw.mode ?? "on" };
}
function setBinding(binding) {
  chatMetadata()[MODULE] = binding;
  saveMetadataDebounced();
}
function getMode() {
  const binding = getBinding();
  if (binding) return binding.mode;
  return getSettings().enableInNewChats;
}
function setMode(mode) {
  const binding = getBinding();
  if (binding) {
    setBinding({ ...binding, mode });
  } else {
    chatMetadata()[MODULE] = { v: BINDING_VERSION, worldId: null, mode };
    saveMetadataDebounced();
  }
}
async function ensureWorldForWrite(loadLedger2) {
  const binding = getBinding();
  if (binding?.worldId) {
    const ledger22 = await loadLedger2(binding.worldId);
    if (ledger22) return ledger22;
    return null;
  }
  const chatId = currentChatId();
  const displayName = (chatId ?? "World").replace(/ - \d{4}-\d{2}-\d{2}.*$/, "").trim() || "World";
  const { ledger: ledger2, save } = await mintWorld(displayName);
  if (!save.ok) return null;
  const mode = chatMetadata()[MODULE]?.mode ?? getSettings().enableInNewChats;
  setBinding({ v: BINDING_VERSION, worldId: ledger2.worldId, mode });
  return ledger2;
}
async function syncBookActivation(journal) {
  const binding = getBinding();
  const settings = getSettings();
  const prefixes = knownPrefixes();
  const boundPrefix = binding?.worldId ? settings.worlds[binding.worldId]?.prefix ?? null : null;
  const wantActive = binding !== null && binding.mode !== "off" && boundPrefix !== null;
  const allBooks = await bookNames();
  const active2 = new Set(activeBookNames());
  const desired = wantActive ? allBooks.filter((b) => bookBelongsToPrefix(b, boundPrefix)) : [];
  const desiredSet = new Set(desired);
  for (const book of active2) {
    if (isManagedBook(book, prefixes) && !desiredSet.has(book)) {
      await setBookActive(book, false);
      journal.record("book_deactivated", { book, reason: desiredSet.size ? "other_world" : "mode_or_unbound" });
    }
  }
  for (const book of desired) {
    if (!active2.has(book)) {
      await setBookActive(book, true);
      journal.record("book_activated", { book });
    }
  }
  debug("book activation synced", { boundPrefix, mode: binding?.mode ?? null, desired });
}
const KIND_MAP = {
  NPC: "character",
  LOC: "location",
  ITEM: "item",
  FACTION: "faction",
  EVENT: "event"
};
const HINT_RE = /\((NPC|LOC|ITEM|FACTION|EVENT)(#[A-Za-z0-9_-]{1,16})?\s*:\s*([^)]*)\)/gi;
const HINT_TEST = /\((NPC|LOC|ITEM|FACTION|EVENT)(#[A-Za-z0-9_-]{1,16})?\s*:/i;
const hasHints = (text) => HINT_TEST.test(text);
const norm = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
function parseHints(text) {
  const out = [];
  const byKey = /* @__PURE__ */ new Map();
  for (const m of text.matchAll(HINT_RE)) {
    const kind = KIND_MAP[m[1].toUpperCase()];
    const segments = m[3].split("|").map((s) => s.trim());
    const name = segments[0] ?? "";
    if (!name) continue;
    const aliases = [];
    const seen = /* @__PURE__ */ new Set([norm(name)]);
    for (const a of segments.slice(1)) {
      if (!a || seen.has(norm(a))) continue;
      seen.add(norm(a));
      aliases.push(a);
    }
    const key = `${kind}|${norm(name)}`;
    const existing = byKey.get(key);
    if (existing) {
      const have = /* @__PURE__ */ new Set([norm(existing.name), ...existing.aliases.map(norm)]);
      for (const a of aliases) if (!have.has(norm(a))) {
        existing.aliases.push(a);
        have.add(norm(a));
      }
    } else {
      const hint = { kind, name, aliases, id: m[2] ? m[2].slice(1) : null };
      byKey.set(key, hint);
      out.push(hint);
    }
  }
  return out;
}
function stripHints(text) {
  return text.replace(/ ?\((?:NPC|LOC|ITEM|FACTION|EVENT)(?:#[A-Za-z0-9_-]{1,16})?\s*:\s*[^)]*\)/gi, "").replace(/[ \t]+([.,;!?])/g, "$1").replace(/[ \t]{2,}/g, " ").replace(/[ \t]+$/gm, "");
}
function mergeHints(entities, hints, playerNames2) {
  const player = new Set(playerNames2.map(norm).filter(Boolean));
  const out = entities.map((e) => ({ ...e, aliases: [...e.aliases] }));
  for (const hint of hints) {
    if (player.has(norm(hint.name))) continue;
    const hintNames = /* @__PURE__ */ new Set([norm(hint.name), ...hint.aliases.map(norm)]);
    const target = out.find((e) => [e.name, ...e.aliases].some((n) => hintNames.has(norm(n))));
    if (target) {
      target.kind = hint.kind;
      const have = /* @__PURE__ */ new Set([norm(target.name), ...target.aliases.map(norm)]);
      for (const a of [hint.name, ...hint.aliases]) {
        if (!have.has(norm(a)) && !player.has(norm(a))) {
          target.aliases.push(a);
          have.add(norm(a));
        }
      }
      if (target.salience === "incidental") target.salience = "notable";
    } else {
      out.push({
        kind: hint.kind,
        name: hint.name,
        aliases: hint.aliases.filter((a) => !player.has(norm(a))),
        salience: "notable",
        facts: [],
        relations: []
      });
    }
  }
  return out;
}
function hintsBlock(hints) {
  if (!hints.length) return "";
  const lines = hints.map((h) => {
    const aka = h.aliases.length ? ` (aka ${h.aliases.join(", ")})` : "";
    return `- ${h.name} [${h.kind}]${aka}`;
  });
  return `NARRATOR TAGS (authoritative for kind and names; still extract the facts yourself):
${lines.join("\n")}`;
}
function contentHash(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = (h << 5) + h ^ text.charCodeAt(i);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
function getRecord(message) {
  const raw = message?.extra?.[MODULE];
  if (!raw || typeof raw !== "object" || typeof raw.owMsgId !== "string") return null;
  return raw;
}
function setRecord(message, record) {
  if (!message.extra) message.extra = {};
  message.extra[MODULE] = record;
  mirrorToSwipe(message);
}
function clearRecord(message) {
  if (message.extra) delete message.extra[MODULE];
  mirrorToSwipe(message);
}
function ensureOwMsgId(message) {
  const existing = getRecord(message)?.owMsgId ?? message.extra?.[`${MODULE}_id`];
  if (typeof existing === "string" && existing) return existing;
  const id = msgId();
  if (!message.extra) message.extra = {};
  message.extra[`${MODULE}_id`] = id;
  return id;
}
function messageHash(message) {
  return contentHash(message.mes ?? "");
}
function isStale(message, record) {
  return record.hash !== messageHash(message);
}
function isNewSwipe(message) {
  return typeof message.swipe_id === "number" && Array.isArray(message.swipes) && message.swipe_id === message.swipes.length;
}
function mirrorToSwipe(message) {
  const swipeId = message.swipe_id;
  if (typeof swipeId !== "number" || !message.swipe_info?.[swipeId]) return;
  const info = message.swipe_info[swipeId];
  if (!info.extra) info.extra = {};
  const blob = message.extra?.[MODULE];
  if (blob === void 0) delete info.extra[MODULE];
  else info.extra[MODULE] = structuredClone(blob);
  const id = message.extra?.[`${MODULE}_id`];
  if (id !== void 0) info.extra[`${MODULE}_id`] = id;
}
const STYLE_ID = "openworld-style";
const BADGE_CLASS = "ow-badge";
function injectStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.${BADGE_CLASS} { font-size: calc(var(--mainFontSize, 1rem) * 0.72); opacity: 0.55; margin-top: 4px; font-style: italic; }
.${BADGE_CLASS}.ow-error { opacity: 0.8; color: var(--warning, #e57373); font-style: normal; }
#ow-progress-pill { position: fixed; bottom: 70px; right: 12px; z-index: 4000;
  background: var(--SmartThemeBlurTintColor, rgba(30,30,30,.9)); color: var(--SmartThemeBodyColor, #ddd);
  border: 1px solid var(--SmartThemeBorderColor, #555); border-radius: 14px; padding: 4px 12px;
  font-size: .85em; opacity: .9; pointer-events: none; }
`;
  document.head.appendChild(style);
}
function badgeText(record) {
  if (record.error) {
    return { text: `🌐 extraction failed (${record.error.attempts}): ${record.error.message}`, error: true };
  }
  if (record.skipped) {
    return { text: `🌐 skipped: ${record.skipped}`, error: false };
  }
  const entities = record.entities ?? [];
  if (!entities.length) return { text: "🌐 no entities", error: false };
  const names = entities.slice(0, 4).map((e) => e.name);
  const more = entities.length > names.length ? ` +${entities.length - names.length}` : "";
  return { text: `🌐 ${names.join(" · ")}${more}`, error: false };
}
function stripHintsInDom(index, message) {
  if (!hasHints(message.mes)) return;
  const el = document.querySelector(`div.mes[mesid="${index}"] .mes_text`);
  if (!el) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const stripped = stripHints(node.nodeValue ?? "");
    if (stripped !== node.nodeValue) node.nodeValue = stripped;
  }
}
function refreshMessage(index, message) {
  stripHintsInDom(index, message);
  const mes = document.querySelector(`div.mes[mesid="${index}"] .mes_block`);
  if (!mes) return;
  let badge = mes.querySelector(`.${BADGE_CLASS}`);
  const record = getRecord(message);
  if (!record) {
    badge?.remove();
    return;
  }
  if (!badge) {
    badge = document.createElement("div");
    badge.className = BADGE_CLASS;
    mes.appendChild(badge);
  }
  const { text, error: error2 } = badgeText(record);
  badge.textContent = text;
  badge.classList.toggle("ow-error", error2);
}
function refreshAll() {
  const chat$1 = chat();
  for (let i = 0; i < chat$1.length; i++) refreshMessage(i, chat$1[i]);
}
function showProgressPill(text) {
  let el = document.getElementById("ow-progress-pill");
  if (!el) {
    el = document.createElement("div");
    el.id = "ow-progress-pill";
    document.body.appendChild(el);
  }
  el.textContent = text;
}
function hideProgressPill() {
  document.getElementById("ow-progress-pill")?.remove();
}
function checkInclusion(message, settings) {
  if (!message || typeof message.mes !== "string") return { ok: false, reason: "malformed" };
  if (message.is_system) return { ok: false, reason: "system" };
  if (message.is_user && !settings.includeUser) return { ok: false, reason: "user" };
  if (isOocMessage(message.mes)) return { ok: false, reason: "ooc" };
  if (message.mes.length < settings.minChars) return { ok: false, reason: "too_short" };
  return { ok: true };
}
function isOocMessage(text) {
  return /^\s*(ooc\s*[:\-]|\(\(|\[\s*ooc|\/\/)/i.test(text);
}
const RESOLVE_AT = 0.85;
const AMBIGUOUS_AT = 0.55;
const normalize$3 = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
const STOPWORDS = /* @__PURE__ */ new Set(["the", "a", "an", "of", "and", "la", "le", "el"]);
function nameTokens(name) {
  return normalize$3(name).split(" ").map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")).filter((t) => t.length > 0 && !STOPWORDS.has(t));
}
function tokenContainment(a, b) {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (ta.length === 0 || tb.length === 0) return false;
  const [small, large] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (small.length === 1 && small[0].length < 3) return false;
  const largeSet = new Set(large);
  return small.every((t) => largeSet.has(t));
}
function isSubsetOf(a, b) {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (ta.length === 0 || ta.length > tb.length) return false;
  if (ta.length === 1 && ta[0].length < 3) return false;
  const large = new Set(tb);
  return ta.every((t) => large.has(t));
}
function digitTwins(a, b) {
  const fa = nameTokens(a).join(" ");
  const fb = nameTokens(b).join(" ");
  if (fa === fb) return false;
  return fa.replace(/\d+/g, "") === fb.replace(/\d+/g, "");
}
function trigrams(name) {
  const s = nameTokens(name).join(" ");
  const out = /* @__PURE__ */ new Set();
  for (let i = 0; i <= s.length - 3; i++) out.add(s.slice(i, i + 3));
  return out;
}
function trigramJaccard(a, b) {
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let intersection2 = 0;
  for (const t of ta) if (tb.has(t)) intersection2++;
  const union2 = ta.size + tb.size - intersection2;
  return union2 === 0 ? 0 : intersection2 / union2;
}
function resolveEntity(ledger2, names, kind) {
  const needles = [...new Set(names.map(normalize$3).filter(Boolean))];
  const live = Object.values(ledger2.registry).filter((e) => e.state !== "merged");
  for (const entity of live) {
    const haystack = [entity.canonical, ...entity.aliases].map(normalize$3);
    if (needles.some((n) => haystack.includes(n))) {
      return { entity, band: 1, score: 1, ambiguous: [] };
    }
  }
  for (const entity of live) {
    if (entity.kind !== kind) continue;
    const haystack = [entity.canonical, ...entity.aliases];
    const hit = names.some((n) => haystack.some((h) => isSubsetOf(n, h)) || isSubsetOf(entity.canonical, n));
    if (hit) return { entity, band: 3, score: 1, ambiguous: [] };
  }
  const scored = [];
  for (const entity of live) {
    if (entity.kind !== kind) continue;
    const haystack = [entity.canonical, ...entity.aliases];
    let best = 0;
    for (const n of names) for (const h of haystack) {
      if (digitTwins(n, h)) continue;
      const s = trigramJaccard(n, h);
      if (s > best) best = s;
    }
    if (best >= AMBIGUOUS_AT) scored.push({ entity, score: best });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  if (top && top.score >= RESOLVE_AT) {
    return { entity: top.entity, band: 4, score: top.score, ambiguous: [] };
  }
  if (top) {
    return { entity: null, band: 4, score: top.score, ambiguous: scored };
  }
  return { entity: null, band: 5, score: 0, ambiguous: [] };
}
function bigrams(text) {
  const words = text.toLowerCase().replace(/\[[^\]]*\]/g, "").trim().split(/\s+/).filter(Boolean);
  const out = /* @__PURE__ */ new Set();
  for (let i = 0; i < words.length - 1; i++) out.add(`${words[i]} ${words[i + 1]}`);
  return out;
}
function jaccardSimilarity(a, b) {
  const setA = bigrams(a);
  const setB = bigrams(b);
  if (setA.size === 0 && setB.size === 0) return 0;
  let intersection2 = 0;
  for (const x of setA) if (setB.has(x)) intersection2++;
  const union2 = setA.size + setB.size - intersection2;
  return union2 === 0 ? 0 : intersection2 / union2;
}
function newFacts(candidates, existingLines, threshold = 0.6) {
  return candidates.filter((fact) => {
    const norm2 = fact.trim();
    if (norm2.length < 8) return false;
    return !existingLines.some((line) => jaccardSimilarity(norm2, line) >= threshold);
  });
}
const normalize$2 = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
function createEntity(ledger2, input) {
  const entity = {
    id: entityId(),
    slug: slugify$1(input.canonical),
    kind: input.kind,
    canonical: input.canonical,
    blurb: input.blurb ?? "",
    aliases: dedupeAliases(input.canonical, input.aliases ?? []),
    entryRef: null,
    projHash: null,
    state: "candidate",
    mergedInto: null,
    firstSeen: input.seen ?? null,
    lastSeen: input.seen ?? null
  };
  ledger2.registry[entity.id] = entity;
  return entity;
}
function findByName(ledger2, name) {
  const needle = normalize$2(name);
  if (!needle) return null;
  for (const entity of Object.values(ledger2.registry)) {
    if (entity.state === "merged") continue;
    if (normalize$2(entity.canonical) === needle) return entity;
    if (entity.aliases.some((a) => normalize$2(a) === needle)) return entity;
  }
  return null;
}
function addAlias(entity, alias) {
  const cleaned = alias.trim();
  if (!cleaned) return;
  const norm2 = normalize$2(cleaned);
  if (normalize$2(entity.canonical) === norm2) return;
  if (entity.aliases.some((a) => normalize$2(a) === norm2)) return;
  entity.aliases.push(cleaned);
}
function dedupeAliases(canonical, aliases) {
  const out = [];
  const seen = /* @__PURE__ */ new Set([normalize$2(canonical)]);
  for (const a of aliases) {
    const norm2 = normalize$2(a);
    if (!norm2 || seen.has(norm2)) continue;
    seen.add(norm2);
    out.push(a.trim());
  }
  return out;
}
function mergeEntities(ledger2, loserId, survivorId, now) {
  const loser = ledger2.registry[loserId];
  const survivor = ledger2.registry[survivorId];
  addAlias(survivor, loser.canonical);
  for (const alias of loser.aliases) addAlias(survivor, alias);
  let repointed = 0;
  for (const proposal of ledger2.inbox) {
    if (proposal.entityId !== loserId || proposal.kind === "merge") continue;
    if (proposal.status === "approved" || proposal.status === "auto-approved") {
      proposal.entityId = survivorId;
      repointed++;
    } else if (proposal.status === "pending") {
      proposal.status = "superseded";
      proposal.decidedAt = now;
    }
  }
  loser.state = "merged";
  loser.mergedInto = survivorId;
  loser.entryRef = null;
  loser.projHash = null;
  if (!survivor.firstSeen) survivor.firstSeen = loser.firstSeen;
  if (!survivor.lastSeen) survivor.lastSeen = loser.lastSeen;
  return { repointed };
}
function recordProjection(entity, kind, uid, content) {
  entity.entryRef = { kind, uid };
  entity.projHash = contentHash(content);
  entity.state = "promoted";
}
function isSpecificKey(alias) {
  const trimmed = alias.trim();
  if (trimmed.length < 2) return false;
  return /[A-Z0-9]/.test(trimmed);
}
function selectKeys(canonical, aliases, max = 6) {
  const keys = [];
  const seen = /* @__PURE__ */ new Set();
  for (const candidate of [canonical, ...aliases]) {
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    const norm2 = trimmed.toLowerCase();
    if (seen.has(norm2)) continue;
    if (trimmed !== canonical.trim() && !isSpecificKey(trimmed)) continue;
    seen.add(norm2);
    keys.push(trimmed);
    if (keys.length >= max) break;
  }
  return keys;
}
const SALIENCE_RANK$1 = { incidental: 0, notable: 1, central: 2 };
const normalize$1 = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
function groupObservations(observations, fallbackAnchor) {
  const groups = [];
  const byKey = /* @__PURE__ */ new Map();
  for (const obs of observations) {
    for (const entity of obs.entities) {
      const keys = [normalize$1(entity.name), ...entity.aliases.map(normalize$1)].filter(Boolean);
      let group = keys.map((k) => byKey.get(k)).find(Boolean) ?? null;
      if (!group) {
        group = { names: /* @__PURE__ */ new Map(), aliases: /* @__PURE__ */ new Map(), kinds: /* @__PURE__ */ new Map(), salience: "incidental", facts: [], evidence: [], evidenceIds: /* @__PURE__ */ new Set() };
        groups.push(group);
      }
      group.names.set(normalize$1(entity.name), entity.name);
      for (const a of entity.aliases) group.aliases.set(normalize$1(a), a);
      group.kinds.set(entity.kind, (group.kinds.get(entity.kind) ?? 0) + 1);
      if (SALIENCE_RANK$1[entity.salience] > SALIENCE_RANK$1[group.salience]) group.salience = entity.salience;
      const anchor = obs.when ? `[${obs.when}]` : `[${fallbackAnchor}]`;
      for (const fact of entity.facts) group.facts.push({ text: fact, anchor });
      if (!group.evidenceIds.has(obs.ref.owMsgId)) {
        group.evidenceIds.add(obs.ref.owMsgId);
        group.evidence.push(obs.ref);
      }
      for (const k of keys) byKey.set(k, group);
    }
  }
  return groups;
}
function mergeGroupInto(target, source) {
  for (const [k, v] of source.names) target.names.set(k, v);
  for (const [k, v] of source.aliases) target.aliases.set(k, v);
  for (const [k, n] of source.kinds) target.kinds.set(k, (target.kinds.get(k) ?? 0) + n);
  if (SALIENCE_RANK$1[source.salience] > SALIENCE_RANK$1[target.salience]) target.salience = source.salience;
  target.facts.push(...source.facts);
  for (const ref of source.evidence) {
    if (!target.evidenceIds.has(ref.owMsgId)) {
      target.evidenceIds.add(ref.owMsgId);
      target.evidence.push(ref);
    }
  }
}
const groupNames = (g) => [...g.names.values(), ...g.aliases.values()];
function coalesceByIdentity(ledger2, groups) {
  const out = [];
  for (const group of groups) {
    const names = groupNames(group);
    const kind = kindOf(group);
    const resolution = resolveEntity(ledger2, names, kind);
    let target;
    if (resolution.entity) {
      target = out.find((r) => r.entity?.id === resolution.entity.id);
    } else {
      const norm2 = names.map((n) => n.toLowerCase().replace(/\s+/g, " ").trim());
      target = out.find((r) => !r.entity && kindOf(r.group) === kind && groupNames(r.group).some((h) => {
        const hn = h.toLowerCase().replace(/\s+/g, " ").trim();
        return norm2.includes(hn) || names.some((n) => tokenContainment(n, h));
      }));
    }
    if (target) mergeGroupInto(target.group, group);
    else out.push({ group, entity: resolution.entity, band: resolution.band, score: resolution.score });
  }
  return out;
}
const canonicalOf = (g) => {
  return [...g.names.values()].sort((a, b) => b.length - a.length)[0] ?? "Unnamed";
};
const kindOf = (g) => {
  let best = "character";
  let n = -1;
  for (const [kind, count] of g.kinds) if (count > n) {
    best = kind;
    n = count;
  }
  return best;
};
function runCandidacy(input) {
  const { ledger: ledger2, settings, explainName } = input;
  const tally = {};
  const bump = (k) => {
    tally[k] = (tally[k] ?? 0) + 1;
  };
  const explain = [];
  const trace = (name, line) => {
    if (explainName && normalize$1(name).includes(normalize$1(explainName))) explain.push(line);
  };
  const groups = groupObservations(input.observations, input.fallbackAnchor);
  const drafts = [];
  const newEntityIds = [];
  const touched = /* @__PURE__ */ new Map();
  for (const { group, entity, band, score } of coalesceByIdentity(ledger2, groups)) {
    const canonical = canonicalOf(group);
    const allNames = groupNames(group);
    if (entity && band > 1) {
      const how = band === 3 ? "containment" : `similarity ${score.toFixed(2)}`;
      trace(canonical, `→ resolved to "${entity.canonical}" via ${how} (band ${band})`);
    }
    if (entity) {
      for (const name of allNames) addAlias(entity, name);
      entity.lastSeen = group.evidence[group.evidence.length - 1] ?? entity.lastSeen;
      if (!entity.firstSeen) entity.firstSeen = group.evidence[0] ?? null;
    }
    if (entity?.state === "blacklisted") {
      bump("suppressed_blacklisted");
      trace(canonical, `✗ suppressed: blacklisted ("never propose this") — clear it in the registry to resume`);
      continue;
    }
    if (entity?.state === "merged") {
      bump("suppressed_merged");
      continue;
    }
    if (entity?.state === "rejected") {
      entity.mentionsSinceRejected = (entity.mentionsSinceRejected ?? 0) + group.evidence.length;
      if (entity.mentionsSinceRejected < settings.rejectCooldown) {
        bump("suppressed_rejected");
        trace(canonical, `✗ suppressed: rejected; ${entity.mentionsSinceRejected}/${settings.rejectCooldown} mentions toward cooldown`);
        continue;
      }
      entity.state = "candidate";
      entity.mentionsSinceRejected = 0;
      trace(canonical, `↻ cooldown complete — candidate again`);
    }
    if (entity) touched.set(entity.id, group);
    if (entity?.state === "promoted" && entity.entryRef) {
      const lines = input.entryLines.get(entity.id) ?? [];
      const pendingFacts = group.facts.map((f) => `${f.anchor} ${f.text}`);
      const fresh = newFacts(pendingFacts, lines);
      if (fresh.length === 0) {
        bump("no_new_facts");
        trace(canonical, `= promoted; no new facts beyond the entry`);
        continue;
      }
      trace(canonical, `+ update proposal: ${fresh.length} new fact(s)`);
      drafts.push({
        priority: 100 + group.evidence.length,
        proposal: makeProposal("update", entity.id, group, {
          kind: entity.kind,
          uid: entity.entryRef.uid,
          label: entity.canonical,
          keys: selectKeys(entity.canonical, entity.aliases),
          core: {},
          chronicle: fresh
        })
      });
      continue;
    }
    const salience = group.salience;
    if (salience === "incidental") {
      bump("suppressed_incidental");
      trace(canonical, `✗ never promoted: incidental (${group.evidence.length} mention(s))`);
      continue;
    }
    const evidenceCount = group.evidence.length;
    const needed = salience === "central" && settings.centralAtOne ? 1 : settings.minEvidence;
    if (evidenceCount < needed) {
      bump("held_min_evidence");
      trace(canonical, `… held: evidence ${evidenceCount}/${needed} (${salience})`);
      continue;
    }
    let target = entity;
    if (!target) {
      const { createEntity: createEntity2 } = requireRegistry();
      target = createEntity2(ledger2, {
        kind: kindOf(group),
        canonical,
        blurb: blurbOf(group),
        aliases: allNames.filter((n) => normalize$1(n) !== normalize$1(canonical)),
        seen: group.evidence[0] ?? null
      });
      target.lastSeen = group.evidence[group.evidence.length - 1] ?? null;
      newEntityIds.push(target.id);
      touched.set(target.id, group);
    }
    trace(canonical, `✓ create proposal: ${salience}, evidence ${evidenceCount} (needed ${needed})`);
    drafts.push({
      priority: SALIENCE_RANK$1[salience] * 1e3 + evidenceCount,
      proposal: makeProposal("create", target.id, group, {
        kind: target.kind,
        uid: null,
        label: target.canonical,
        keys: selectKeys(target.canonical, target.aliases),
        core: target.blurb ? { Role: target.blurb } : {},
        chronicle: group.facts.map((f) => `${f.anchor} ${f.text}`)
      })
    });
  }
  const pairSeen = /* @__PURE__ */ new Set();
  const creationOrder = Object.keys(ledger2.registry);
  for (const [touchedId, group] of touched) {
    const entity = ledger2.registry[touchedId];
    if (!entity || entity.state !== "candidate" && entity.state !== "promoted") continue;
    const found = findAmbiguity(ledger2, entity);
    if (!found) continue;
    const pairKey = [entity.id, found.entity.id].sort().join("|");
    if (pairSeen.has(pairKey)) continue;
    pairSeen.add(pairKey);
    const { loser, survivor } = mergeDirection(entity, found.entity, creationOrder);
    bump("merge_proposed");
    trace(entity.canonical, `? "${loser.canonical}" may be the same as "${survivor.canonical}" (${found.why}) — merge proposed`);
    trace(found.entity.canonical, `? "${loser.canonical}" may be the same as "${survivor.canonical}" (${found.why}) — merge proposed`);
    const advice = loser.tieAdvice?.[survivor.id] ?? survivor.tieAdvice?.[loser.id];
    drafts.push({
      priority: 5e3 + found.score * 100,
      // identity questions outrank everything (§6)
      proposal: makeProposal("merge", loser.id, group, {
        kind: loser.kind,
        uid: null,
        label: `${loser.canonical} → ${survivor.canonical}`,
        keys: [],
        core: { Why: found.why, ...advice ? { "Model advice": advice } : {} },
        chronicle: [],
        mergeInto: survivor.id
      })
    });
  }
  drafts.sort((a, b) => b.priority - a.priority);
  const kept = drafts.slice(0, settings.maxInbox);
  if (drafts.length > kept.length) {
    tally["held_max_inbox"] = drafts.length - kept.length;
  }
  const oldPending = ledger2.inbox.filter((p) => p.status === "pending" && p.kind !== "compact" && p.kind !== "revise");
  const newPending = kept.map(({ proposal }) => {
    const prior = oldPending.find((p) => p.entityId === proposal.entityId && p.kind === proposal.kind);
    return prior ? { ...proposal, pid: prior.pid } : proposal;
  });
  const keptPids = new Set(newPending.map((p) => p.pid));
  const withdrawnPids = oldPending.filter((p) => !keptPids.has(p.pid)).map((p) => p.pid);
  return { pending: newPending, withdrawnPids, newEntityIds, tally, explain };
}
function findAmbiguity(ledger2, entity) {
  const names = [entity.canonical, ...entity.aliases];
  let best = null;
  for (const other of Object.values(ledger2.registry)) {
    if (other.id === entity.id || other.kind !== entity.kind) continue;
    if (other.state === "merged" || other.state === "blacklisted") continue;
    if (entity.notSameAs?.includes(other.id) || other.notSameAs?.includes(entity.id)) continue;
    const otherNames = [other.canonical, ...other.aliases];
    let score = 0;
    let why = "";
    for (const a of names) for (const b of otherNames) {
      if (digitTwins(a, b)) continue;
      const s = trigramJaccard(a, b);
      if (s > score) {
        score = s;
        why = `${Math.round(s * 100)}% name similarity`;
      }
      if (score < 1 && tokenContainment(a, b)) {
        score = 1;
        why = "one name contains the other";
      }
    }
    if (score >= AMBIGUOUS_AT && (!best || score > best.score)) best = { entity: other, score, why };
  }
  return best;
}
function mergeDirection(a, b, creationOrder) {
  const aPromoted = a.state === "promoted";
  const bPromoted = b.state === "promoted";
  if (aPromoted !== bPromoted) return aPromoted ? { loser: b, survivor: a } : { loser: a, survivor: b };
  return creationOrder.indexOf(a.id) <= creationOrder.indexOf(b.id) ? { loser: b, survivor: a } : { loser: a, survivor: b };
}
function makeProposal(kind, entityId2, group, payload) {
  return {
    pid: proposalId(),
    kind,
    entityId: entityId2,
    status: "pending",
    evidence: [...group.evidence],
    trigger: group.evidence[group.evidence.length - 1] ?? null,
    payload,
    decidedAt: null,
    decidedPayload: null
  };
}
function blurbOf(group) {
  const central = group.facts[0]?.text ?? "";
  return central.length > 72 ? `${central.slice(0, 69)}…` : central;
}
function requireRegistry() {
  return { createEntity };
}
function applyCandidacy(ledger2, result) {
  const decided = ledger2.inbox.filter((p) => p.status !== "pending");
  const kept = ledger2.inbox.filter((p) => p.status === "pending" && (p.kind === "compact" || p.kind === "revise") && ledger2.registry[p.entityId]?.state === "promoted");
  ledger2.inbox = [...decided, ...kept, ...result.pending];
}
function renderContent(core, chronicle) {
  const parts = [];
  const coreKeys = Object.keys(core);
  if (coreKeys.length > 0) {
    parts.push("[CORE]");
    for (const key of coreKeys) parts.push(`${key}: ${core[key]}`);
    parts.push("[/CORE]");
  }
  for (const line of chronicle) parts.push(line);
  return parts.join("\n");
}
function parseContent(content) {
  const core = {};
  const chronicle = [];
  let inCore = false;
  for (const raw of content.split("\n")) {
    const line = raw.trim();
    if (line === "[CORE]") {
      inCore = true;
      continue;
    }
    if (line === "[/CORE]") {
      inCore = false;
      continue;
    }
    if (!line) continue;
    if (inCore) {
      const m = line.match(/^([^:]+):\s*(.*)$/);
      if (m) core[m[1].trim()] = m[2];
      else chronicle.push(line);
    } else {
      chronicle.push(line);
    }
  }
  return { core, chronicle };
}
function nextUid(entries) {
  let max = -1;
  for (const [key, entry] of Object.entries(entries)) {
    const uid = typeof entry?.uid === "number" ? entry.uid : Number(key);
    if (Number.isFinite(uid) && uid > max) max = uid;
  }
  return max + 1;
}
function buildEntry(uid, label, keys, content, wi) {
  return {
    uid,
    key: keys.slice(0, 6),
    // keyword cap (§11)
    keysecondary: [],
    comment: label,
    content,
    constant: wi.constant,
    selective: wi.selective,
    selectiveLogic: 0,
    addMemo: true,
    order: wi.order,
    position: wi.position,
    disable: false,
    excludeRecursion: !wi.scanRecursion,
    preventRecursion: wi.preventRecursion,
    probability: wi.probability,
    useProbability: true,
    depth: wi.depth,
    group: "",
    groupOverride: false,
    groupWeight: 100,
    scanDepth: null,
    caseSensitive: null,
    matchWholeWords: null,
    useGroupScoring: null,
    automationId: "",
    role: 0,
    vectorized: false,
    sticky: 0,
    cooldown: 0,
    delay: 0
  };
}
function effectiveWi(kind, overrides) {
  return { ...WI_DEFAULTS[kind], ...overrides ?? {} };
}
async function writeEntry(prefix, payload) {
  const book = bookNameFor(prefix, payload.kind);
  try {
    const existing_books = await bookNames();
    const created = !existing_books.includes(book);
    let data = await loadBook(book);
    if (!data || typeof data !== "object" || !data.entries) {
      data = { entries: {} };
    }
    const uid = payload.uid ?? nextUid(data.entries);
    const content = renderContent(payload.core, payload.chronicle);
    const wi = effectiveWi(payload.kind, payload.wi);
    const existing = data.entries[String(uid)];
    if (existing && payload.uid !== null) {
      existing.comment = payload.label;
      existing.key = payload.keys.slice(0, 6);
      existing.content = content;
    } else {
      data.entries[String(uid)] = buildEntry(uid, payload.label, payload.keys, content, wi);
    }
    await saveBook(book, data);
    return { ok: true, book, uid, contentHash: contentHash(content), created };
  } catch (error2) {
    return { ok: false, book, uid: null, contentHash: null, created: false, error: error2 };
  }
}
function foldEntity(ledger2, entityId2) {
  const decided = ledger2.inbox.filter((p) => p.entityId === entityId2 && (p.status === "approved" || p.status === "auto-approved")).sort((a, b) => (a.decidedAt ?? 0) - (b.decidedAt ?? 0));
  let base = null;
  for (const proposal of decided) {
    const payload = proposal.decidedPayload ?? proposal.payload;
    switch (proposal.kind) {
      case "create":
        base = structuredClone(payload);
        break;
      case "update": {
        if (!base) {
          base = structuredClone(payload);
          break;
        }
        const fresh = newFacts(payload.chronicle, base.chronicle);
        base.chronicle.push(...fresh);
        for (const [field, value] of Object.entries(payload.core)) base.core[field] = value;
        if (payload.keys.length) {
          const seen = new Set(base.keys.map((k) => k.toLowerCase()));
          for (const key of payload.keys) {
            if (!seen.has(key.toLowerCase()) && base.keys.length < 6) {
              base.keys.push(key);
              seen.add(key.toLowerCase());
            }
          }
        }
        break;
      }
      case "compact":
        if (base) base.chronicle = [...payload.chronicle];
        break;
      case "external-edit":
      case "revise":
        base = structuredClone(payload);
        break;
    }
  }
  return base;
}
const ROSTER_LABEL = "World Roster (OpenWorld)";
const DEBOUNCE_MS = 4e3;
function rosterContent(ledger2) {
  const promoted = Object.values(ledger2.registry).filter((e) => e.state === "promoted");
  if (!promoted.length) return null;
  const items = promoted.map((e) => e.blurb ? `${e.canonical} (${e.blurb})` : e.canonical);
  return `Known to this world: ${items.join(" · ")}`;
}
async function updateRoster(ledger2, journal) {
  const prefix = getSettings().worlds[ledger2.worldId]?.prefix;
  if (!prefix) return;
  const book = worldBookName(prefix);
  const content = rosterContent(ledger2);
  const existingBooks = await bookNames();
  const bookExists = existingBooks.includes(book);
  if (content === null && !bookExists) return;
  let data = await loadBook(book);
  if (!data || typeof data !== "object" || !data.entries) data = { entries: {} };
  if (content === null) {
    if (ledger2.rosterUid != null && data.entries[String(ledger2.rosterUid)]) {
      delete data.entries[String(ledger2.rosterUid)];
      await saveBook(book, data);
    }
    ledger2.rosterUid = null;
    await saveLedger(ledger2);
    journal.record("roster_removed", { book });
    return;
  }
  const uid = ledger2.rosterUid ?? nextUid(data.entries);
  const existing = data.entries[String(uid)];
  if (existing) {
    if (existing.content === content) return;
    existing.content = content;
    existing.comment = ROSTER_LABEL;
  } else {
    data.entries[String(uid)] = buildEntry(uid, ROSTER_LABEL, [], content, WI_ROSTER);
  }
  await saveBook(book, data);
  if (ledger2.rosterUid !== uid) {
    ledger2.rosterUid = uid;
    await saveLedger(ledger2);
  }
  journal.record("roster_updated", { book, uid, entities: content.split("·").length });
  if (!bookExists) await syncBookActivation(journal);
}
let timer = null;
function scheduleRosterUpdate(worldId2, journal) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void (async () => {
      const ledger2 = await loadLedger(worldId2);
      if (ledger2) await updateRoster(ledger2, journal);
    })().catch((e) => error("roster update failed", e));
  }, DEBOUNCE_MS);
}
function pendingProposal(ledger2, pid) {
  return ledger2.inbox.find((p) => p.pid === pid && p.status === "pending") ?? null;
}
async function captureExternalEdit(ledger2, entity, prefix, beforeMs, journal) {
  if (!entity.entryRef || !entity.projHash) return;
  const book = bookNameFor(prefix, entity.entryRef.kind);
  const data = await loadBook(book);
  const entry = data?.entries?.[String(entity.entryRef.uid)];
  if (!entry || typeof entry.content !== "string") return;
  if (contentHash(entry.content) === entity.projHash) return;
  const { core, chronicle } = parseContent(entry.content);
  ledger2.inbox.push({
    pid: proposalId(),
    kind: "external-edit",
    entityId: entity.id,
    status: "auto-approved",
    // the user already made this change — record, don't ask (§5)
    evidence: [],
    trigger: null,
    payload: {
      kind: entity.entryRef.kind,
      uid: entity.entryRef.uid,
      label: entity.canonical,
      keys: Array.isArray(entry.key) ? entry.key.slice(0, 6) : [],
      core,
      chronicle
    },
    decidedAt: beforeMs,
    decidedPayload: null
  });
  journal.record("external_edit_captured", { entityId: entity.id, book, uid: entity.entryRef.uid });
}
async function approveProposal(ledger2, pid, journal, decidedPayload) {
  if (getMode() !== "on") return { ok: false, message: `blocked: mode is ${getMode()}` };
  const proposal = pendingProposal(ledger2, pid);
  if (!proposal) return { ok: false, message: "proposal not pending" };
  if (decidedPayload) proposal.decidedPayload = decidedPayload;
  const entity = ledger2.registry[proposal.entityId];
  if (!entity) return { ok: false, message: "entity missing from registry" };
  if (proposal.kind === "compact" || proposal.kind === "revise") {
    const prefixC = getSettings().worlds[ledger2.worldId]?.prefix;
    if (!prefixC || !entity.entryRef) return { ok: false, message: "entry missing — nothing to apply this to" };
    const data = await loadBook(bookNameFor(prefixC, entity.entryRef.kind));
    const current = data?.entries?.[String(entity.entryRef.uid)]?.content;
    if (typeof current !== "string") return { ok: false, message: "entry missing — nothing to apply this to" };
    if (contentHash(current) !== proposal.basisHash) {
      const rerun = proposal.kind === "compact" ? "/ow-compact" : "/ow-revise";
      return { ok: false, message: `entry changed since this was computed — reject it and rerun ${rerun}` };
    }
  }
  let survivor = null;
  if (proposal.kind === "merge") {
    survivor = proposal.payload.mergeInto ? ledger2.registry[proposal.payload.mergeInto] ?? null : null;
    if (!survivor || survivor.state === "merged" || survivor.state === "blacklisted") {
      return { ok: false, message: "merge target missing or unavailable" };
    }
  }
  proposal.status = "approved";
  proposal.decidedAt = Date.now();
  const intent = await saveLedger(ledger2);
  if (!intent.ok) {
    proposal.status = "pending";
    proposal.decidedAt = null;
    journal.record("ledger_save_failed", { stage: "approve_intent", pid });
    return { ok: false, message: "ledger save failed — nothing written (§13.3)" };
  }
  journal.record("proposal_approved", { pid, entityId: entity.id, kind: proposal.kind });
  if (proposal.kind === "merge" && survivor) {
    const loserEntry = entity.entryRef;
    const { repointed } = mergeEntities(ledger2, entity.id, survivor.id, Date.now());
    journal.record("entities_merged", { loser: entity.id, survivor: survivor.id, repointed });
    const prefix2 = getSettings().worlds[ledger2.worldId]?.prefix;
    if (!prefix2) {
      await saveLedger(ledger2);
      return { ok: false, message: "merged in ledger, but world missing from index — books not updated" };
    }
    if (loserEntry) {
      const book = bookNameFor(prefix2, loserEntry.kind);
      const data = await loadBook(book);
      if (data?.entries?.[String(loserEntry.uid)]) {
        delete data.entries[String(loserEntry.uid)];
        await saveBook(book, data);
        journal.record("entry_removed", { entityId: entity.id, book, uid: loserEntry.uid });
      }
    }
    await captureExternalEdit(ledger2, survivor, prefix2, (proposal.decidedAt ?? Date.now()) - 1, journal);
    const merged = foldEntity(ledger2, survivor.id);
    if (merged) {
      merged.uid = survivor.entryRef?.uid ?? null;
      merged.label = survivor.canonical;
      const outcome2 = await writeEntry(prefix2, merged);
      if (outcome2.ok && outcome2.uid !== null) {
        survivor.entryRef = { kind: merged.kind, uid: outcome2.uid };
        survivor.projHash = outcome2.contentHash;
        survivor.state = "promoted";
        if (merged.core["Role"]) survivor.blurb = merged.core["Role"];
      } else {
        journal.record("book_write_failed", { pid, book: outcome2.book });
      }
    }
    const done = await saveLedger(ledger2);
    if (!done.ok) journal.record("ledger_save_failed", { stage: "merge_projection", pid });
    scheduleRosterUpdate(ledger2.worldId, journal);
    return { ok: true, message: `${entity.canonical} merged into ${survivor.canonical}` };
  }
  const prefix = getSettings().worlds[ledger2.worldId]?.prefix;
  if (!prefix) return { ok: false, message: "world missing from index" };
  await captureExternalEdit(ledger2, entity, prefix, (proposal.decidedAt ?? Date.now()) - 1, journal);
  const folded = foldEntity(ledger2, entity.id);
  if (!folded) return { ok: false, message: "fold produced nothing (no create approved yet?)" };
  folded.uid = entity.entryRef?.uid ?? null;
  const outcome = await writeEntry(prefix, folded);
  if (!outcome.ok || outcome.uid === null) {
    journal.record("book_write_failed", { pid, book: outcome.book });
    return { ok: false, message: `book write failed (${outcome.book}); intent recorded — reconcile will repair (§13.2)` };
  }
  entity.entryRef = { kind: folded.kind, uid: outcome.uid };
  entity.projHash = outcome.contentHash;
  entity.state = "promoted";
  if (folded.core["Role"]) entity.blurb = folded.core["Role"];
  const final = await saveLedger(ledger2);
  if (!final.ok) journal.record("ledger_save_failed", { stage: "approve_projection", pid });
  journal.record("commit_applied", { pid, entityId: entity.id, book: outcome.book, uid: outcome.uid });
  await syncBookActivation(journal);
  scheduleRosterUpdate(ledger2.worldId, journal);
  return { ok: true, message: `${entity.canonical} → ${outcome.book}::${outcome.uid}` };
}
async function rejectProposal(ledger2, pid, journal) {
  const proposal = pendingProposal(ledger2, pid);
  if (!proposal) return { ok: false, message: "proposal not pending" };
  proposal.status = "rejected";
  proposal.decidedAt = Date.now();
  const entity = ledger2.registry[proposal.entityId];
  if (entity && proposal.kind === "create") {
    entity.state = "rejected";
    entity.mentionsSinceRejected = 0;
  }
  if (entity && proposal.kind === "merge" && proposal.payload.mergeInto) {
    const other = ledger2.registry[proposal.payload.mergeInto];
    if (other) {
      if (!entity.notSameAs?.includes(other.id)) entity.notSameAs = [...entity.notSameAs ?? [], other.id];
      if (!other.notSameAs?.includes(entity.id)) other.notSameAs = [...other.notSameAs ?? [], entity.id];
    }
  }
  const save = await saveLedger(ledger2);
  journal.record("proposal_rejected", { pid, entityId: proposal.entityId, saved: save.ok });
  return { ok: save.ok, message: save.ok ? "rejected" : "rejected (ledger save failed!)" };
}
async function blacklistEntity(ledger2, pid, journal) {
  const proposal = ledger2.inbox.find((p) => p.pid === pid);
  const entity = proposal ? ledger2.registry[proposal.entityId] : null;
  if (!proposal || !entity) return { ok: false, message: "not found" };
  if (proposal.status === "pending") {
    proposal.status = "rejected";
    proposal.decidedAt = Date.now();
  }
  entity.state = "blacklisted";
  const save = await saveLedger(ledger2);
  journal.record("entity_blacklisted", { entityId: entity.id, canonical: entity.canonical, saved: save.ok });
  return { ok: save.ok, message: `${entity.canonical}: never propose again` };
}
async function revertProposal(ledger2, pid, journal) {
  const proposal = ledger2.inbox.find((p) => p.pid === pid && (p.status === "approved" || p.status === "auto-approved"));
  if (!proposal) return { ok: false, message: "proposal is not approved" };
  if (proposal.kind === "merge") return { ok: false, message: "un-merge is not supported — recreate the entity manually if needed" };
  const entity = ledger2.registry[proposal.entityId];
  if (!entity) return { ok: false, message: "entity missing" };
  proposal.status = "rejected";
  proposal.decidedAt = Date.now();
  const intent = await saveLedger(ledger2);
  if (!intent.ok) return { ok: false, message: "ledger save failed" };
  journal.record("proposal_reverted", { pid, entityId: entity.id });
  const prefix = getSettings().worlds[ledger2.worldId]?.prefix;
  if (!prefix) return { ok: false, message: "world missing from index" };
  await captureExternalEdit(ledger2, entity, prefix, Date.now(), journal);
  const folded = foldEntity(ledger2, entity.id);
  if (!folded) {
    if (entity.entryRef) {
      const book = bookNameFor(prefix, entity.entryRef.kind);
      const data = await loadBook(book);
      if (data?.entries && data.entries[String(entity.entryRef.uid)]) {
        delete data.entries[String(entity.entryRef.uid)];
        await saveBook(book, data);
      }
    }
    entity.entryRef = null;
    entity.projHash = null;
    entity.state = "candidate";
    await saveLedger(ledger2);
    journal.record("entry_removed", { entityId: entity.id });
    scheduleRosterUpdate(ledger2.worldId, journal);
    return { ok: true, message: `${entity.canonical}: entry removed, back to candidate` };
  }
  folded.uid = entity.entryRef?.uid ?? null;
  const outcome = await writeEntry(prefix, folded);
  if (outcome.ok && outcome.uid !== null) {
    entity.entryRef = { kind: folded.kind, uid: outcome.uid };
    entity.projHash = outcome.contentHash;
    await saveLedger(ledger2);
    journal.record("entry_refolded", { entityId: entity.id, uid: outcome.uid });
    scheduleRosterUpdate(ledger2.worldId, journal);
    return { ok: true, message: `${entity.canonical}: re-folded without this proposal` };
  }
  return { ok: false, message: `re-fold write failed (${outcome.book})` };
}
async function loadCompactDiffs(ledger2) {
  const out = /* @__PURE__ */ new Map();
  const prefix = getSettings().worlds[ledger2.worldId]?.prefix;
  if (!prefix) return out;
  const cache = /* @__PURE__ */ new Map();
  for (const proposal of ledger2.inbox) {
    if (proposal.kind !== "compact" && proposal.kind !== "revise" || proposal.status !== "pending") continue;
    const entity = ledger2.registry[proposal.entityId];
    if (!entity?.entryRef) continue;
    const book = bookNameFor(prefix, entity.entryRef.kind);
    if (!cache.has(book)) cache.set(book, await loadBook(book));
    const content = cache.get(book)?.entries?.[String(entity.entryRef.uid)]?.content;
    if (typeof content === "string") out.set(proposal.pid, parseContent(content).chronicle);
  }
  return out;
}
async function loadEntryLines(ledger2) {
  const prefix = getSettings().worlds[ledger2.worldId]?.prefix;
  const out = /* @__PURE__ */ new Map();
  if (!prefix) return out;
  const cache = /* @__PURE__ */ new Map();
  for (const entity of Object.values(ledger2.registry)) {
    if (entity.state !== "promoted" || !entity.entryRef) continue;
    const book = bookNameFor(prefix, entity.entryRef.kind);
    if (!cache.has(book)) cache.set(book, await loadBook(book));
    const content = cache.get(book)?.entries?.[String(entity.entryRef.uid)]?.content ?? "";
    out.set(entity.id, content.split("\n").filter(Boolean));
  }
  return out;
}
function gatherObservations() {
  const chatId = currentChatId() ?? "unknown";
  const out = [];
  const chat$1 = chat();
  for (const message of chat$1) {
    const record = getRecord(message);
    if (!record?.entities?.length) continue;
    out.push({
      ref: { chat: chatId, owMsgId: record.owMsgId, swipe: message.swipe_id ?? 0 },
      when: record.when,
      entities: record.entities
    });
  }
  return out;
}
async function runCandidacyPipeline(journal, opts = {}) {
  const mode = getMode();
  if (mode !== "on") {
    journal.record("guard_blocked", { guard: "chat_mode", mode, stage: "candidacy" });
    return `blocked: mode is ${mode}`;
  }
  const observations = gatherObservations();
  if (observations.length === 0) {
    journal.record("candidacy_held", { reason: "no_observations" });
    return "no observations in this chat yet — run /ow-extract first";
  }
  let ledger2;
  if (opts.explainName) {
    const binding = getBinding();
    ledger2 = binding?.worldId ? await loadLedger(binding.worldId) : null;
    if (!ledger2) return "no world bound yet — approve something first (or run /ow-candidacy)";
    ledger2 = structuredClone(ledger2);
  } else {
    ledger2 = await ensureWorldForWrite(loadLedger);
    if (!ledger2) {
      journal.record("candidacy_held", { reason: "no_ledger" });
      return "⚠ could not resolve or mint a world (see /ow-status)";
    }
  }
  const entryLines = await loadEntryLines(ledger2);
  const result = runCandidacy({
    observations,
    ledger: ledger2,
    entryLines,
    settings: getSettings().candidacy,
    fallbackAnchor: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
    explainName: opts.explainName
  });
  if (opts.explainName) {
    return result.explain.length ? result.explain.join("\n") : `no observations matched "${opts.explainName}" — check /ow-journal and the badges`;
  }
  applyCandidacy(ledger2, result);
  const save = await saveLedger(ledger2);
  journal.record("candidacy", {
    observations: observations.length,
    pending: result.pending.length,
    withdrawn: result.withdrawnPids.length,
    newEntities: result.newEntityIds.length,
    tally: result.tally,
    saved: save.ok,
    manual: !!opts.manual
  });
  if (!save.ok) return "⚠ candidacy ran but the ledger save failed (§13.3)";
  notifyPending(ledger2.worldId, result.pending.length, !!opts.manual);
  return `${result.pending.length} pending proposal(s) (${result.newEntityIds.length} new entities, ${result.withdrawnPids.length} withdrawn)`;
}
const lastNotified = /* @__PURE__ */ new Map();
function notifyPending(worldId2, pending, manual) {
  const last = lastNotified.get(worldId2) ?? 0;
  lastNotified.set(worldId2, pending);
  if (manual || pending <= last) return;
  toast("info", `OpenWorld: ${pending} proposal(s) waiting — wand menu → OpenWorld Inbox`);
}
class ExtractionQueue {
  #pending = [];
  #queued = /* @__PURE__ */ new Set();
  #inFlight = /* @__PURE__ */ new Set();
  #activePacks = 0;
  #stopped = false;
  #runner;
  #onIdle;
  parallel = 1;
  delayMs = 0;
  constructor(runner, onIdle = null) {
    this.#runner = runner;
    this.#onIdle = onIdle;
  }
  /** Messages still owed work (queued + in flight). */
  get size() {
    return this.#queued.size + this.#inFlight.size;
  }
  get running() {
    return this.#activePacks > 0;
  }
  /** Enqueue packs; indices already queued or in flight are dropped. Returns indices added. */
  enqueue(packs) {
    this.#stopped = false;
    let added = 0;
    for (const pack of packs) {
      const fresh = pack.filter((i) => !this.#queued.has(i) && !this.#inFlight.has(i));
      if (!fresh.length) continue;
      for (const i of fresh) this.#queued.add(i);
      this.#pending.push(fresh);
      added += fresh.length;
    }
    void this.#pump();
    return added;
  }
  /** Drain everything not yet started; in-flight calls finish naturally. */
  stop() {
    this.#stopped = true;
    const dropped = this.#queued.size;
    this.#pending.length = 0;
    this.#queued.clear();
    return dropped;
  }
  async #pump() {
    while (!this.#stopped && this.#activePacks < Math.max(1, this.parallel) && this.#pending.length > 0) {
      const pack = this.#pending.shift();
      for (const i of pack) {
        this.#queued.delete(i);
        this.#inFlight.add(i);
      }
      this.#activePacks++;
      void this.#run(pack);
      if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    }
  }
  async #run(pack) {
    try {
      await this.#runner(pack);
    } finally {
      for (const i of pack) this.#inFlight.delete(i);
      this.#activePacks--;
      if (this.size === 0) this.#onIdle?.();
      else void this.#pump();
    }
  }
}
function buildPacks(work, packSize, maxGap) {
  const packs = [];
  let current = [];
  for (const index of work) {
    const prev = current[current.length - 1];
    if (current.length >= Math.max(1, packSize) || prev !== void 0 && index - prev > maxGap) {
      packs.push(current);
      current = [];
    }
    current.push(index);
  }
  if (current.length) packs.push(current);
  return packs;
}
function retryDueAt(error2) {
  const backoffMs = Math.min(3e4 * 2 ** Math.max(0, error2.attempts - 1), 6e5);
  return error2.lastAt + backoffMs;
}
function recordNeedsWork(message, record, settings, now) {
  if (!record) return { needs: true, why: "no_record" };
  if (isStale(message, record)) return { needs: true, why: "stale" };
  if (record.error) {
    if (record.error.kind === "permanent") return { needs: false, why: "error_permanent" };
    if (record.error.attempts >= settings.retryBudget) return { needs: false, why: "error_budget_exhausted" };
    if (now >= retryDueAt(record.error)) return { needs: true, why: "error_retry_due" };
    return { needs: false, why: "error_backoff" };
  }
  return { needs: false, why: record.skipped ? "skipped" : "done" };
}
function deriveWorkList(chat2, settings, now) {
  const work = [];
  const tally = {};
  const bump = (k) => {
    tally[k] = (tally[k] ?? 0) + 1;
  };
  let depth = 0;
  for (let i = chat2.length - 1; i >= 0; i--) {
    const message = chat2[i];
    if (isNewSwipe(message)) {
      bump("new_swipe");
      continue;
    }
    const inclusion = checkInclusion(message, settings);
    if (!inclusion.ok) {
      bump(`excluded_${inclusion.reason}`);
      continue;
    }
    depth++;
    if (depth <= settings.lag) {
      bump("lagging");
      continue;
    }
    if (settings.maxLookback > 0 && depth > settings.maxLookback + settings.lag) {
      bump("beyond_lookback");
      break;
    }
    const verdict = recordNeedsWork(message, getRecord(message), settings, now);
    bump(verdict.why);
    if (verdict.needs) work.push(i);
  }
  work.reverse();
  return { work, tally };
}
const REQUEST_OVERHEAD_TOKENS = 1300;
const RESPONSE_TOKENS_PER_MESSAGE = 150;
let active = false;
let poll = null;
let startedWork = 0;
const isBackfillActive = () => active;
function estimateBackfill(chat2, settings, packSize, now) {
  const { work } = deriveWorkList(chat2, { ...settings, maxLookback: 0 }, now);
  const packs = buildPacks(work, packSize, settings.contextWindow);
  let messageChars = 0;
  for (const i of work) messageChars += chat2[i]?.mes.length ?? 0;
  const tokens = Math.round(
    packs.length * REQUEST_OVERHEAD_TOKENS + messageChars / 4 + work.length * RESPONSE_TOKENS_PER_MESSAGE
  );
  return { work, packs, tokens };
}
async function startBackfill(journal, queue) {
  const mode = getMode();
  if (mode !== "on") {
    journal.record("guard_blocked", { guard: "chat_mode", mode, stage: "backfill" });
    return `blocked: mode is ${mode}`;
  }
  const settings = getSettings();
  if (!settings.extraction.profileId) return "no connection profile set — /ow-profile <name>";
  if (active) return "backfill already running — /ow-stop to end it";
  const estimate = estimateBackfill(chat(), settings.extraction, settings.backfill.packSize, Date.now());
  if (estimate.work.length === 0) return "nothing to backfill — every eligible message already has a record";
  const kTokens = (estimate.tokens / 1e3).toFixed(estimate.tokens >= 1e4 ? 0 : 1);
  const html2 = `<div style="text-align:left">
        <h3>OpenWorld Backfill</h3>
        <p><b>${estimate.work.length}</b> eligible message(s) · <b>${estimate.packs.length}</b> request(s) · ~<b>${kTokens}k</b> tokens</p>
        <p style="opacity:.75">Runs newest-first — stopping early (/ow-stop) keeps what's done.
        Proposals arrive once, when the run finishes.</p>
    </div>`;
  const c = ctx();
  const answer = await c.callGenericPopup(html2, c.POPUP_TYPE?.CONFIRM ?? 2, "", { okButton: "Start backfill", cancelButton: "Cancel" });
  if (answer !== 1 && answer !== true) {
    journal.record("backfill_declined", { work: estimate.work.length });
    return "backfill cancelled";
  }
  active = true;
  startedWork = estimate.work.length;
  queue.parallel = settings.backfill.parallel;
  queue.delayMs = settings.backfill.timeDelayMs;
  const newestFirst = [...estimate.packs].reverse();
  const added = queue.enqueue(newestFirst);
  journal.record("backfill_started", { work: estimate.work.length, packs: estimate.packs.length, added, estTokens: estimate.tokens });
  echoSystem(`Backfill started: ${estimate.work.length} message(s) in ${estimate.packs.length} request(s), newest first. /ow-stop to end early.`);
  if (poll) clearInterval(poll);
  showProgressPill(`⏪ Backfill 0/${startedWork}`);
  poll = setInterval(() => {
    showProgressPill(`⏪ Backfill ${Math.max(0, startedWork - queue.size)}/${startedWork}`);
    if (queue.size === 0) void finishBackfill(journal).catch((e) => error("backfill finalize failed", e));
  }, 2e3);
  return `backfilling ${estimate.work.length} message(s)`;
}
async function finishBackfill(journal) {
  if (!active) return;
  active = false;
  if (poll) {
    clearInterval(poll);
    poll = null;
  }
  hideProgressPill();
  const settings = getSettings();
  const remaining = deriveWorkList(chat(), { ...settings.extraction, maxLookback: 0 }, Date.now()).work.length;
  const done = Math.max(0, startedWork - remaining);
  journal.record("backfill_finished", { started: startedWork, done, remaining });
  const candidacy = await runCandidacyPipeline(journal, { manual: true });
  echoSystem(`Backfill finished: ${done}/${startedWork} message(s) extracted${remaining ? ` (${remaining} remaining — rerun /ow-backfill to continue)` : ""}. ${candidacy}`);
}
function cancelBackfill(journal, reason) {
  if (!active) return;
  active = false;
  if (poll) {
    clearInterval(poll);
    poll = null;
  }
  hideProgressPill();
  journal.record("backfill_cancelled", { reason });
}
var _a$1;
function $constructor(name, initializer2, params) {
  function init2(inst, def) {
    if (!inst._zod) {
      Object.defineProperty(inst, "_zod", {
        value: {
          def,
          constr: _,
          traits: /* @__PURE__ */ new Set()
        },
        enumerable: false
      });
    }
    if (inst._zod.traits.has(name)) {
      return;
    }
    inst._zod.traits.add(name);
    initializer2(inst, def);
    const proto = _.prototype;
    const keys = Object.keys(proto);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (!(k in inst)) {
        inst[k] = proto[k].bind(inst);
      }
    }
  }
  const Parent = params?.Parent ?? Object;
  class Definition extends Parent {
  }
  Object.defineProperty(Definition, "name", { value: name });
  function _(def) {
    var _a2;
    const inst = params?.Parent ? new Definition() : this;
    init2(inst, def);
    (_a2 = inst._zod).deferred ?? (_a2.deferred = []);
    for (const fn of inst._zod.deferred) {
      fn();
    }
    return inst;
  }
  Object.defineProperty(_, "init", { value: init2 });
  Object.defineProperty(_, Symbol.hasInstance, {
    value: (inst) => {
      if (params?.Parent && inst instanceof params.Parent)
        return true;
      return inst?._zod?.traits?.has(name);
    }
  });
  Object.defineProperty(_, "name", { value: name });
  return _;
}
class $ZodAsyncError extends Error {
  constructor() {
    super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
  }
}
class $ZodEncodeError extends Error {
  constructor(name) {
    super(`Encountered unidirectional transform during encode: ${name}`);
    this.name = "ZodEncodeError";
  }
}
(_a$1 = globalThis).__zod_globalConfig ?? (_a$1.__zod_globalConfig = {});
const globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
  return globalConfig;
}
function getEnumValues(entries) {
  const numericValues = Object.values(entries).filter((v) => typeof v === "number");
  const values = Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
  return values;
}
function jsonStringifyReplacer(_, value) {
  if (typeof value === "bigint")
    return value.toString();
  return value;
}
function cached(getter) {
  return {
    get value() {
      {
        const value = getter();
        Object.defineProperty(this, "value", { value });
        return value;
      }
    }
  };
}
function nullish(input) {
  return input === null || input === void 0;
}
function cleanRegex(source) {
  const start = source.startsWith("^") ? 1 : 0;
  const end = source.endsWith("$") ? source.length - 1 : source.length;
  return source.slice(start, end);
}
function floatSafeRemainder(val, step) {
  const ratio = val / step;
  const roundedRatio = Math.round(ratio);
  const tolerance = Number.EPSILON * Math.max(Math.abs(ratio), 1);
  if (Math.abs(ratio - roundedRatio) < tolerance)
    return 0;
  return ratio - roundedRatio;
}
const EVALUATING = /* @__PURE__ */ Symbol("evaluating");
function defineLazy(object2, key, getter) {
  let value = void 0;
  Object.defineProperty(object2, key, {
    get() {
      if (value === EVALUATING) {
        return void 0;
      }
      if (value === void 0) {
        value = EVALUATING;
        value = getter();
      }
      return value;
    },
    set(v) {
      Object.defineProperty(object2, key, {
        value: v
        // configurable: true,
      });
    },
    configurable: true
  });
}
function assignProp(target, prop, value) {
  Object.defineProperty(target, prop, {
    value,
    writable: true,
    enumerable: true,
    configurable: true
  });
}
function mergeDefs(...defs) {
  const mergedDescriptors = {};
  for (const def of defs) {
    const descriptors = Object.getOwnPropertyDescriptors(def);
    Object.assign(mergedDescriptors, descriptors);
  }
  return Object.defineProperties({}, mergedDescriptors);
}
function esc$2(str) {
  return JSON.stringify(str);
}
function slugify(input) {
  return input.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
const captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {
};
function isObject(data) {
  return typeof data === "object" && data !== null && !Array.isArray(data);
}
const allowsEval = /* @__PURE__ */ cached(() => {
  if (globalConfig.jitless) {
    return false;
  }
  if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) {
    return false;
  }
  try {
    const F = Function;
    new F("");
    return true;
  } catch (_) {
    return false;
  }
});
function isPlainObject(o) {
  if (isObject(o) === false)
    return false;
  const ctor = o.constructor;
  if (ctor === void 0)
    return true;
  if (typeof ctor !== "function")
    return true;
  const prot = ctor.prototype;
  if (isObject(prot) === false)
    return false;
  if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) {
    return false;
  }
  return true;
}
function shallowClone(o) {
  if (isPlainObject(o))
    return { ...o };
  if (Array.isArray(o))
    return [...o];
  if (o instanceof Map)
    return new Map(o);
  if (o instanceof Set)
    return new Set(o);
  return o;
}
const propertyKeyTypes = /* @__PURE__ */ new Set(["string", "number", "symbol"]);
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
  const cl = new inst._zod.constr(def ?? inst._zod.def);
  if (!def || params?.parent)
    cl._zod.parent = inst;
  return cl;
}
function normalizeParams(_params) {
  const params = _params;
  if (!params)
    return {};
  if (typeof params === "string")
    return { error: () => params };
  if (params?.message !== void 0) {
    if (params?.error !== void 0)
      throw new Error("Cannot specify both `message` and `error` params");
    params.error = params.message;
  }
  delete params.message;
  if (typeof params.error === "string")
    return { ...params, error: () => params.error };
  return params;
}
function optionalKeys(shape) {
  return Object.keys(shape).filter((k) => {
    return shape[k]._zod.optin === "optional" && shape[k]._zod.optout === "optional";
  });
}
const NUMBER_FORMAT_RANGES = {
  safeint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  int32: [-2147483648, 2147483647],
  uint32: [0, 4294967295],
  float32: [-34028234663852886e22, 34028234663852886e22],
  float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
};
function pick(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".pick() cannot be used on object schemas containing refinements");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const newShape = {};
      for (const key in mask) {
        if (!(key in currDef.shape)) {
          throw new Error(`Unrecognized key: "${key}"`);
        }
        if (!mask[key])
          continue;
        newShape[key] = currDef.shape[key];
      }
      assignProp(this, "shape", newShape);
      return newShape;
    },
    checks: []
  });
  return clone(schema, def);
}
function omit(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".omit() cannot be used on object schemas containing refinements");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const newShape = { ...schema._zod.def.shape };
      for (const key in mask) {
        if (!(key in currDef.shape)) {
          throw new Error(`Unrecognized key: "${key}"`);
        }
        if (!mask[key])
          continue;
        delete newShape[key];
      }
      assignProp(this, "shape", newShape);
      return newShape;
    },
    checks: []
  });
  return clone(schema, def);
}
function extend(schema, shape) {
  if (!isPlainObject(shape)) {
    throw new Error("Invalid input to extend: expected a plain object");
  }
  const checks = schema._zod.def.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    const existingShape = schema._zod.def.shape;
    for (const key in shape) {
      if (Object.getOwnPropertyDescriptor(existingShape, key) !== void 0) {
        throw new Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
      }
    }
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const _shape = { ...schema._zod.def.shape, ...shape };
      assignProp(this, "shape", _shape);
      return _shape;
    }
  });
  return clone(schema, def);
}
function safeExtend(schema, shape) {
  if (!isPlainObject(shape)) {
    throw new Error("Invalid input to safeExtend: expected a plain object");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const _shape = { ...schema._zod.def.shape, ...shape };
      assignProp(this, "shape", _shape);
      return _shape;
    }
  });
  return clone(schema, def);
}
function merge(a, b) {
  if (a._zod.def.checks?.length) {
    throw new Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
  }
  const def = mergeDefs(a._zod.def, {
    get shape() {
      const _shape = { ...a._zod.def.shape, ...b._zod.def.shape };
      assignProp(this, "shape", _shape);
      return _shape;
    },
    get catchall() {
      return b._zod.def.catchall;
    },
    checks: b._zod.def.checks ?? []
  });
  return clone(a, def);
}
function partial(Class, schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".partial() cannot be used on object schemas containing refinements");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const oldShape = schema._zod.def.shape;
      const shape = { ...oldShape };
      if (mask) {
        for (const key in mask) {
          if (!(key in oldShape)) {
            throw new Error(`Unrecognized key: "${key}"`);
          }
          if (!mask[key])
            continue;
          shape[key] = Class ? new Class({
            type: "optional",
            innerType: oldShape[key]
          }) : oldShape[key];
        }
      } else {
        for (const key in oldShape) {
          shape[key] = Class ? new Class({
            type: "optional",
            innerType: oldShape[key]
          }) : oldShape[key];
        }
      }
      assignProp(this, "shape", shape);
      return shape;
    },
    checks: []
  });
  return clone(schema, def);
}
function required(Class, schema, mask) {
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const oldShape = schema._zod.def.shape;
      const shape = { ...oldShape };
      if (mask) {
        for (const key in mask) {
          if (!(key in shape)) {
            throw new Error(`Unrecognized key: "${key}"`);
          }
          if (!mask[key])
            continue;
          shape[key] = new Class({
            type: "nonoptional",
            innerType: oldShape[key]
          });
        }
      } else {
        for (const key in oldShape) {
          shape[key] = new Class({
            type: "nonoptional",
            innerType: oldShape[key]
          });
        }
      }
      assignProp(this, "shape", shape);
      return shape;
    }
  });
  return clone(schema, def);
}
function aborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex; i < x.issues.length; i++) {
    if (x.issues[i]?.continue !== true) {
      return true;
    }
  }
  return false;
}
function explicitlyAborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex; i < x.issues.length; i++) {
    if (x.issues[i]?.continue === false) {
      return true;
    }
  }
  return false;
}
function prefixIssues(path, issues) {
  return issues.map((iss) => {
    var _a2;
    (_a2 = iss).path ?? (_a2.path = []);
    iss.path.unshift(path);
    return iss;
  });
}
function unwrapMessage(message) {
  return typeof message === "string" ? message : message?.message;
}
function finalizeIssue(iss, ctx2, config2) {
  const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(ctx2?.error?.(iss)) ?? unwrapMessage(config2.customError?.(iss)) ?? unwrapMessage(config2.localeError?.(iss)) ?? "Invalid input";
  const { inst: _inst, continue: _continue, input: _input, ...rest } = iss;
  rest.path ?? (rest.path = []);
  rest.message = message;
  if (ctx2?.reportInput) {
    rest.input = _input;
  }
  return rest;
}
function getLengthableOrigin(input) {
  if (Array.isArray(input))
    return "array";
  if (typeof input === "string")
    return "string";
  return "unknown";
}
function issue(...args) {
  const [iss, input, inst] = args;
  if (typeof iss === "string") {
    return {
      message: iss,
      code: "custom",
      input,
      inst
    };
  }
  return { ...iss };
}
const initializer$1 = (inst, def) => {
  inst.name = "$ZodError";
  Object.defineProperty(inst, "_zod", {
    value: inst._zod,
    enumerable: false
  });
  Object.defineProperty(inst, "issues", {
    value: def,
    enumerable: false
  });
  inst.message = JSON.stringify(def, jsonStringifyReplacer, 2);
  Object.defineProperty(inst, "toString", {
    value: () => inst.message,
    enumerable: false
  });
};
const $ZodError = $constructor("$ZodError", initializer$1);
const $ZodRealError = $constructor("$ZodError", initializer$1, { Parent: Error });
function flattenError(error2, mapper = (issue2) => issue2.message) {
  const fieldErrors = {};
  const formErrors = [];
  for (const sub of error2.issues) {
    if (sub.path.length > 0) {
      fieldErrors[sub.path[0]] = fieldErrors[sub.path[0]] || [];
      fieldErrors[sub.path[0]].push(mapper(sub));
    } else {
      formErrors.push(mapper(sub));
    }
  }
  return { formErrors, fieldErrors };
}
function formatError(error2, mapper = (issue2) => issue2.message) {
  const fieldErrors = { _errors: [] };
  const processError = (error3, path = []) => {
    for (const issue2 of error3.issues) {
      if (issue2.code === "invalid_union" && issue2.errors.length) {
        issue2.errors.map((issues) => processError({ issues }, [...path, ...issue2.path]));
      } else if (issue2.code === "invalid_key") {
        processError({ issues: issue2.issues }, [...path, ...issue2.path]);
      } else if (issue2.code === "invalid_element") {
        processError({ issues: issue2.issues }, [...path, ...issue2.path]);
      } else {
        const fullpath = [...path, ...issue2.path];
        if (fullpath.length === 0) {
          fieldErrors._errors.push(mapper(issue2));
        } else {
          let curr = fieldErrors;
          let i = 0;
          while (i < fullpath.length) {
            const el = fullpath[i];
            const terminal = i === fullpath.length - 1;
            if (!terminal) {
              curr[el] = curr[el] || { _errors: [] };
            } else {
              curr[el] = curr[el] || { _errors: [] };
              curr[el]._errors.push(mapper(issue2));
            }
            curr = curr[el];
            i++;
          }
        }
      }
    }
  };
  processError(error2);
  return fieldErrors;
}
const _parse = (_Err) => (schema, value, _ctx, _params) => {
  const ctx2 = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx2);
  if (result instanceof Promise) {
    throw new $ZodAsyncError();
  }
  if (result.issues.length) {
    const e = new (_params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx2, config())));
    captureStackTrace(e, _params?.callee);
    throw e;
  }
  return result.value;
};
const _parseAsync = (_Err) => async (schema, value, _ctx, params) => {
  const ctx2 = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx2);
  if (result instanceof Promise)
    result = await result;
  if (result.issues.length) {
    const e = new (params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx2, config())));
    captureStackTrace(e, params?.callee);
    throw e;
  }
  return result.value;
};
const _safeParse = (_Err) => (schema, value, _ctx) => {
  const ctx2 = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx2);
  if (result instanceof Promise) {
    throw new $ZodAsyncError();
  }
  return result.issues.length ? {
    success: false,
    error: new (_Err ?? $ZodError)(result.issues.map((iss) => finalizeIssue(iss, ctx2, config())))
  } : { success: true, data: result.value };
};
const safeParse$1 = /* @__PURE__ */ _safeParse($ZodRealError);
const _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx2 = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx2);
  if (result instanceof Promise)
    result = await result;
  return result.issues.length ? {
    success: false,
    error: new _Err(result.issues.map((iss) => finalizeIssue(iss, ctx2, config())))
  } : { success: true, data: result.value };
};
const safeParseAsync$1 = /* @__PURE__ */ _safeParseAsync($ZodRealError);
const _encode = (_Err) => (schema, value, _ctx) => {
  const ctx2 = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _parse(_Err)(schema, value, ctx2);
};
const _decode = (_Err) => (schema, value, _ctx) => {
  return _parse(_Err)(schema, value, _ctx);
};
const _encodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx2 = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _parseAsync(_Err)(schema, value, ctx2);
};
const _decodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _parseAsync(_Err)(schema, value, _ctx);
};
const _safeEncode = (_Err) => (schema, value, _ctx) => {
  const ctx2 = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParse(_Err)(schema, value, ctx2);
};
const _safeDecode = (_Err) => (schema, value, _ctx) => {
  return _safeParse(_Err)(schema, value, _ctx);
};
const _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx2 = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParseAsync(_Err)(schema, value, ctx2);
};
const _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _safeParseAsync(_Err)(schema, value, _ctx);
};
const cuid = /^[cC][0-9a-z]{6,}$/;
const cuid2 = /^[0-9a-z]+$/;
const ulid = /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/;
const xid = /^[0-9a-vA-V]{20}$/;
const ksuid = /^[A-Za-z0-9]{27}$/;
const nanoid = /^[a-zA-Z0-9_-]{21}$/;
const duration$1 = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/;
const guid = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
const uuid = (version2) => {
  if (!version2)
    return /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
  return new RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${version2}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`);
};
const email = /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
const _emoji$1 = `^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$`;
function emoji() {
  return new RegExp(_emoji$1, "u");
}
const ipv4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
const ipv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
const cidrv4 = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/;
const cidrv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|::|([0-9a-fA-F]{1,4})?::([0-9a-fA-F]{1,4}:?){0,6})\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
const base64 = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/;
const base64url = /^[A-Za-z0-9_-]*$/;
const httpProtocol = /^https?$/;
const e164 = /^\+[1-9]\d{6,14}$/;
const dateSource = `(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`;
const date$1 = /* @__PURE__ */ new RegExp(`^${dateSource}$`);
function timeSource(args) {
  const hhmm = `(?:[01]\\d|2[0-3]):[0-5]\\d`;
  const regex = typeof args.precision === "number" ? args.precision === -1 ? `${hhmm}` : args.precision === 0 ? `${hhmm}:[0-5]\\d` : `${hhmm}:[0-5]\\d\\.\\d{${args.precision}}` : `${hhmm}(?::[0-5]\\d(?:\\.\\d+)?)?`;
  return regex;
}
function time$1(args) {
  return new RegExp(`^${timeSource(args)}$`);
}
function datetime$1(args) {
  const time2 = timeSource({ precision: args.precision });
  const opts = ["Z"];
  if (args.local)
    opts.push("");
  if (args.offset)
    opts.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);
  const timeRegex = `${time2}(?:${opts.join("|")})`;
  return new RegExp(`^${dateSource}T(?:${timeRegex})$`);
}
const string$1 = (params) => {
  const regex = params ? `[\\s\\S]{${params?.minimum ?? 0},${params?.maximum ?? ""}}` : `[\\s\\S]*`;
  return new RegExp(`^${regex}$`);
};
const integer = /^-?\d+$/;
const number$1 = /^-?\d+(?:\.\d+)?$/;
const boolean$1 = /^(?:true|false)$/i;
const lowercase = /^[^A-Z]*$/;
const uppercase = /^[^a-z]*$/;
const $ZodCheck = /* @__PURE__ */ $constructor("$ZodCheck", (inst, def) => {
  var _a2;
  inst._zod ?? (inst._zod = {});
  inst._zod.def = def;
  (_a2 = inst._zod).onattach ?? (_a2.onattach = []);
});
const numericOriginMap = {
  number: "number",
  bigint: "bigint",
  object: "date"
};
const $ZodCheckLessThan = /* @__PURE__ */ $constructor("$ZodCheckLessThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    const curr = (def.inclusive ? bag.maximum : bag.exclusiveMaximum) ?? Number.POSITIVE_INFINITY;
    if (def.value < curr) {
      if (def.inclusive)
        bag.maximum = def.value;
      else
        bag.exclusiveMaximum = def.value;
    }
  });
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value <= def.value : payload.value < def.value) {
      return;
    }
    payload.issues.push({
      origin,
      code: "too_big",
      maximum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckGreaterThan = /* @__PURE__ */ $constructor("$ZodCheckGreaterThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    const curr = (def.inclusive ? bag.minimum : bag.exclusiveMinimum) ?? Number.NEGATIVE_INFINITY;
    if (def.value > curr) {
      if (def.inclusive)
        bag.minimum = def.value;
      else
        bag.exclusiveMinimum = def.value;
    }
  });
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value >= def.value : payload.value > def.value) {
      return;
    }
    payload.issues.push({
      origin,
      code: "too_small",
      minimum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckMultipleOf = /* @__PURE__ */ $constructor("$ZodCheckMultipleOf", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.onattach.push((inst2) => {
    var _a2;
    (_a2 = inst2._zod.bag).multipleOf ?? (_a2.multipleOf = def.value);
  });
  inst._zod.check = (payload) => {
    if (typeof payload.value !== typeof def.value)
      throw new Error("Cannot mix number and bigint in multiple_of check.");
    const isMultiple = typeof payload.value === "bigint" ? payload.value % def.value === BigInt(0) : floatSafeRemainder(payload.value, def.value) === 0;
    if (isMultiple)
      return;
    payload.issues.push({
      origin: typeof payload.value,
      code: "not_multiple_of",
      divisor: def.value,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckNumberFormat = /* @__PURE__ */ $constructor("$ZodCheckNumberFormat", (inst, def) => {
  $ZodCheck.init(inst, def);
  def.format = def.format || "float64";
  const isInt = def.format?.includes("int");
  const origin = isInt ? "int" : "number";
  const [minimum, maximum] = NUMBER_FORMAT_RANGES[def.format];
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.format = def.format;
    bag.minimum = minimum;
    bag.maximum = maximum;
    if (isInt)
      bag.pattern = integer;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    if (isInt) {
      if (!Number.isInteger(input)) {
        payload.issues.push({
          expected: origin,
          format: def.format,
          code: "invalid_type",
          continue: false,
          input,
          inst
        });
        return;
      }
      if (!Number.isSafeInteger(input)) {
        if (input > 0) {
          payload.issues.push({
            input,
            code: "too_big",
            maximum: Number.MAX_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        } else {
          payload.issues.push({
            input,
            code: "too_small",
            minimum: Number.MIN_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        }
        return;
      }
    }
    if (input < minimum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_small",
        minimum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
    if (input > maximum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_big",
        maximum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
  };
});
const $ZodCheckMaxLength = /* @__PURE__ */ $constructor("$ZodCheckMaxLength", (inst, def) => {
  var _a2;
  $ZodCheck.init(inst, def);
  (_a2 = inst._zod.def).when ?? (_a2.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== void 0;
  });
  inst._zod.onattach.push((inst2) => {
    const curr = inst2._zod.bag.maximum ?? Number.POSITIVE_INFINITY;
    if (def.maximum < curr)
      inst2._zod.bag.maximum = def.maximum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length <= def.maximum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_big",
      maximum: def.maximum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckMinLength = /* @__PURE__ */ $constructor("$ZodCheckMinLength", (inst, def) => {
  var _a2;
  $ZodCheck.init(inst, def);
  (_a2 = inst._zod.def).when ?? (_a2.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== void 0;
  });
  inst._zod.onattach.push((inst2) => {
    const curr = inst2._zod.bag.minimum ?? Number.NEGATIVE_INFINITY;
    if (def.minimum > curr)
      inst2._zod.bag.minimum = def.minimum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length >= def.minimum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_small",
      minimum: def.minimum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckLengthEquals = /* @__PURE__ */ $constructor("$ZodCheckLengthEquals", (inst, def) => {
  var _a2;
  $ZodCheck.init(inst, def);
  (_a2 = inst._zod.def).when ?? (_a2.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== void 0;
  });
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.minimum = def.length;
    bag.maximum = def.length;
    bag.length = def.length;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length === def.length)
      return;
    const origin = getLengthableOrigin(input);
    const tooBig = length > def.length;
    payload.issues.push({
      origin,
      ...tooBig ? { code: "too_big", maximum: def.length } : { code: "too_small", minimum: def.length },
      inclusive: true,
      exact: true,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckStringFormat = /* @__PURE__ */ $constructor("$ZodCheckStringFormat", (inst, def) => {
  var _a2, _b;
  $ZodCheck.init(inst, def);
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.format = def.format;
    if (def.pattern) {
      bag.patterns ?? (bag.patterns = /* @__PURE__ */ new Set());
      bag.patterns.add(def.pattern);
    }
  });
  if (def.pattern)
    (_a2 = inst._zod).check ?? (_a2.check = (payload) => {
      def.pattern.lastIndex = 0;
      if (def.pattern.test(payload.value))
        return;
      payload.issues.push({
        origin: "string",
        code: "invalid_format",
        format: def.format,
        input: payload.value,
        ...def.pattern ? { pattern: def.pattern.toString() } : {},
        inst,
        continue: !def.abort
      });
    });
  else
    (_b = inst._zod).check ?? (_b.check = () => {
    });
});
const $ZodCheckRegex = /* @__PURE__ */ $constructor("$ZodCheckRegex", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    def.pattern.lastIndex = 0;
    if (def.pattern.test(payload.value))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "regex",
      input: payload.value,
      pattern: def.pattern.toString(),
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckLowerCase = /* @__PURE__ */ $constructor("$ZodCheckLowerCase", (inst, def) => {
  def.pattern ?? (def.pattern = lowercase);
  $ZodCheckStringFormat.init(inst, def);
});
const $ZodCheckUpperCase = /* @__PURE__ */ $constructor("$ZodCheckUpperCase", (inst, def) => {
  def.pattern ?? (def.pattern = uppercase);
  $ZodCheckStringFormat.init(inst, def);
});
const $ZodCheckIncludes = /* @__PURE__ */ $constructor("$ZodCheckIncludes", (inst, def) => {
  $ZodCheck.init(inst, def);
  const escapedRegex = escapeRegex(def.includes);
  const pattern = new RegExp(typeof def.position === "number" ? `^.{${def.position}}${escapedRegex}` : escapedRegex);
  def.pattern = pattern;
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.patterns ?? (bag.patterns = /* @__PURE__ */ new Set());
    bag.patterns.add(pattern);
  });
  inst._zod.check = (payload) => {
    if (payload.value.includes(def.includes, def.position))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "includes",
      includes: def.includes,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckStartsWith = /* @__PURE__ */ $constructor("$ZodCheckStartsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`^${escapeRegex(def.prefix)}.*`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.patterns ?? (bag.patterns = /* @__PURE__ */ new Set());
    bag.patterns.add(pattern);
  });
  inst._zod.check = (payload) => {
    if (payload.value.startsWith(def.prefix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "starts_with",
      prefix: def.prefix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckEndsWith = /* @__PURE__ */ $constructor("$ZodCheckEndsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`.*${escapeRegex(def.suffix)}$`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.patterns ?? (bag.patterns = /* @__PURE__ */ new Set());
    bag.patterns.add(pattern);
  });
  inst._zod.check = (payload) => {
    if (payload.value.endsWith(def.suffix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "ends_with",
      suffix: def.suffix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckOverwrite = /* @__PURE__ */ $constructor("$ZodCheckOverwrite", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.check = (payload) => {
    payload.value = def.tx(payload.value);
  };
});
class Doc {
  constructor(args = []) {
    this.content = [];
    this.indent = 0;
    if (this)
      this.args = args;
  }
  indented(fn) {
    this.indent += 1;
    fn(this);
    this.indent -= 1;
  }
  write(arg) {
    if (typeof arg === "function") {
      arg(this, { execution: "sync" });
      arg(this, { execution: "async" });
      return;
    }
    const content = arg;
    const lines = content.split("\n").filter((x) => x);
    const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
    const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
    for (const line of dedented) {
      this.content.push(line);
    }
  }
  compile() {
    const F = Function;
    const args = this?.args;
    const content = this?.content ?? [``];
    const lines = [...content.map((x) => `  ${x}`)];
    return new F(...args, lines.join("\n"));
  }
}
const version = {
  major: 4,
  minor: 4,
  patch: 3
};
const $ZodType = /* @__PURE__ */ $constructor("$ZodType", (inst, def) => {
  var _a2;
  inst ?? (inst = {});
  inst._zod.def = def;
  inst._zod.bag = inst._zod.bag || {};
  inst._zod.version = version;
  const checks = [...inst._zod.def.checks ?? []];
  if (inst._zod.traits.has("$ZodCheck")) {
    checks.unshift(inst);
  }
  for (const ch of checks) {
    for (const fn of ch._zod.onattach) {
      fn(inst);
    }
  }
  if (checks.length === 0) {
    (_a2 = inst._zod).deferred ?? (_a2.deferred = []);
    inst._zod.deferred?.push(() => {
      inst._zod.run = inst._zod.parse;
    });
  } else {
    const runChecks = (payload, checks2, ctx2) => {
      let isAborted = aborted(payload);
      let asyncResult;
      for (const ch of checks2) {
        if (ch._zod.def.when) {
          if (explicitlyAborted(payload))
            continue;
          const shouldRun = ch._zod.def.when(payload);
          if (!shouldRun)
            continue;
        } else if (isAborted) {
          continue;
        }
        const currLen = payload.issues.length;
        const _ = ch._zod.check(payload);
        if (_ instanceof Promise && ctx2?.async === false) {
          throw new $ZodAsyncError();
        }
        if (asyncResult || _ instanceof Promise) {
          asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
            await _;
            const nextLen = payload.issues.length;
            if (nextLen === currLen)
              return;
            if (!isAborted)
              isAborted = aborted(payload, currLen);
          });
        } else {
          const nextLen = payload.issues.length;
          if (nextLen === currLen)
            continue;
          if (!isAborted)
            isAborted = aborted(payload, currLen);
        }
      }
      if (asyncResult) {
        return asyncResult.then(() => {
          return payload;
        });
      }
      return payload;
    };
    const handleCanaryResult = (canary, payload, ctx2) => {
      if (aborted(canary)) {
        canary.aborted = true;
        return canary;
      }
      const checkResult = runChecks(payload, checks, ctx2);
      if (checkResult instanceof Promise) {
        if (ctx2.async === false)
          throw new $ZodAsyncError();
        return checkResult.then((checkResult2) => inst._zod.parse(checkResult2, ctx2));
      }
      return inst._zod.parse(checkResult, ctx2);
    };
    inst._zod.run = (payload, ctx2) => {
      if (ctx2.skipChecks) {
        return inst._zod.parse(payload, ctx2);
      }
      if (ctx2.direction === "backward") {
        const canary = inst._zod.parse({ value: payload.value, issues: [] }, { ...ctx2, skipChecks: true });
        if (canary instanceof Promise) {
          return canary.then((canary2) => {
            return handleCanaryResult(canary2, payload, ctx2);
          });
        }
        return handleCanaryResult(canary, payload, ctx2);
      }
      const result = inst._zod.parse(payload, ctx2);
      if (result instanceof Promise) {
        if (ctx2.async === false)
          throw new $ZodAsyncError();
        return result.then((result2) => runChecks(result2, checks, ctx2));
      }
      return runChecks(result, checks, ctx2);
    };
  }
  defineLazy(inst, "~standard", () => ({
    validate: (value) => {
      try {
        const r = safeParse$1(inst, value);
        return r.success ? { value: r.data } : { issues: r.error?.issues };
      } catch (_) {
        return safeParseAsync$1(inst, value).then((r) => r.success ? { value: r.data } : { issues: r.error?.issues });
      }
    },
    vendor: "zod",
    version: 1
  }));
});
const $ZodString = /* @__PURE__ */ $constructor("$ZodString", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = [...inst?._zod.bag?.patterns ?? []].pop() ?? string$1(inst._zod.bag);
  inst._zod.parse = (payload, _) => {
    if (def.coerce)
      try {
        payload.value = String(payload.value);
      } catch (_2) {
      }
    if (typeof payload.value === "string")
      return payload;
    payload.issues.push({
      expected: "string",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
const $ZodStringFormat = /* @__PURE__ */ $constructor("$ZodStringFormat", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  $ZodString.init(inst, def);
});
const $ZodGUID = /* @__PURE__ */ $constructor("$ZodGUID", (inst, def) => {
  def.pattern ?? (def.pattern = guid);
  $ZodStringFormat.init(inst, def);
});
const $ZodUUID = /* @__PURE__ */ $constructor("$ZodUUID", (inst, def) => {
  if (def.version) {
    const versionMap = {
      v1: 1,
      v2: 2,
      v3: 3,
      v4: 4,
      v5: 5,
      v6: 6,
      v7: 7,
      v8: 8
    };
    const v = versionMap[def.version];
    if (v === void 0)
      throw new Error(`Invalid UUID version: "${def.version}"`);
    def.pattern ?? (def.pattern = uuid(v));
  } else
    def.pattern ?? (def.pattern = uuid());
  $ZodStringFormat.init(inst, def);
});
const $ZodEmail = /* @__PURE__ */ $constructor("$ZodEmail", (inst, def) => {
  def.pattern ?? (def.pattern = email);
  $ZodStringFormat.init(inst, def);
});
const $ZodURL = /* @__PURE__ */ $constructor("$ZodURL", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    try {
      const trimmed = payload.value.trim();
      if (!def.normalize && def.protocol?.source === httpProtocol.source) {
        if (!/^https?:\/\//i.test(trimmed)) {
          payload.issues.push({
            code: "invalid_format",
            format: "url",
            note: "Invalid URL format",
            input: payload.value,
            inst,
            continue: !def.abort
          });
          return;
        }
      }
      const url = new URL(trimmed);
      if (def.hostname) {
        def.hostname.lastIndex = 0;
        if (!def.hostname.test(url.hostname)) {
          payload.issues.push({
            code: "invalid_format",
            format: "url",
            note: "Invalid hostname",
            pattern: def.hostname.source,
            input: payload.value,
            inst,
            continue: !def.abort
          });
        }
      }
      if (def.protocol) {
        def.protocol.lastIndex = 0;
        if (!def.protocol.test(url.protocol.endsWith(":") ? url.protocol.slice(0, -1) : url.protocol)) {
          payload.issues.push({
            code: "invalid_format",
            format: "url",
            note: "Invalid protocol",
            pattern: def.protocol.source,
            input: payload.value,
            inst,
            continue: !def.abort
          });
        }
      }
      if (def.normalize) {
        payload.value = url.href;
      } else {
        payload.value = trimmed;
      }
      return;
    } catch (_) {
      payload.issues.push({
        code: "invalid_format",
        format: "url",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
const $ZodEmoji = /* @__PURE__ */ $constructor("$ZodEmoji", (inst, def) => {
  def.pattern ?? (def.pattern = emoji());
  $ZodStringFormat.init(inst, def);
});
const $ZodNanoID = /* @__PURE__ */ $constructor("$ZodNanoID", (inst, def) => {
  def.pattern ?? (def.pattern = nanoid);
  $ZodStringFormat.init(inst, def);
});
const $ZodCUID = /* @__PURE__ */ $constructor("$ZodCUID", (inst, def) => {
  def.pattern ?? (def.pattern = cuid);
  $ZodStringFormat.init(inst, def);
});
const $ZodCUID2 = /* @__PURE__ */ $constructor("$ZodCUID2", (inst, def) => {
  def.pattern ?? (def.pattern = cuid2);
  $ZodStringFormat.init(inst, def);
});
const $ZodULID = /* @__PURE__ */ $constructor("$ZodULID", (inst, def) => {
  def.pattern ?? (def.pattern = ulid);
  $ZodStringFormat.init(inst, def);
});
const $ZodXID = /* @__PURE__ */ $constructor("$ZodXID", (inst, def) => {
  def.pattern ?? (def.pattern = xid);
  $ZodStringFormat.init(inst, def);
});
const $ZodKSUID = /* @__PURE__ */ $constructor("$ZodKSUID", (inst, def) => {
  def.pattern ?? (def.pattern = ksuid);
  $ZodStringFormat.init(inst, def);
});
const $ZodISODateTime = /* @__PURE__ */ $constructor("$ZodISODateTime", (inst, def) => {
  def.pattern ?? (def.pattern = datetime$1(def));
  $ZodStringFormat.init(inst, def);
});
const $ZodISODate = /* @__PURE__ */ $constructor("$ZodISODate", (inst, def) => {
  def.pattern ?? (def.pattern = date$1);
  $ZodStringFormat.init(inst, def);
});
const $ZodISOTime = /* @__PURE__ */ $constructor("$ZodISOTime", (inst, def) => {
  def.pattern ?? (def.pattern = time$1(def));
  $ZodStringFormat.init(inst, def);
});
const $ZodISODuration = /* @__PURE__ */ $constructor("$ZodISODuration", (inst, def) => {
  def.pattern ?? (def.pattern = duration$1);
  $ZodStringFormat.init(inst, def);
});
const $ZodIPv4 = /* @__PURE__ */ $constructor("$ZodIPv4", (inst, def) => {
  def.pattern ?? (def.pattern = ipv4);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.format = `ipv4`;
});
const $ZodIPv6 = /* @__PURE__ */ $constructor("$ZodIPv6", (inst, def) => {
  def.pattern ?? (def.pattern = ipv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.format = `ipv6`;
  inst._zod.check = (payload) => {
    try {
      new URL(`http://[${payload.value}]`);
    } catch {
      payload.issues.push({
        code: "invalid_format",
        format: "ipv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
const $ZodCIDRv4 = /* @__PURE__ */ $constructor("$ZodCIDRv4", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv4);
  $ZodStringFormat.init(inst, def);
});
const $ZodCIDRv6 = /* @__PURE__ */ $constructor("$ZodCIDRv6", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    const parts = payload.value.split("/");
    try {
      if (parts.length !== 2)
        throw new Error();
      const [address, prefix] = parts;
      if (!prefix)
        throw new Error();
      const prefixNum = Number(prefix);
      if (`${prefixNum}` !== prefix)
        throw new Error();
      if (prefixNum < 0 || prefixNum > 128)
        throw new Error();
      new URL(`http://[${address}]`);
    } catch {
      payload.issues.push({
        code: "invalid_format",
        format: "cidrv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
function isValidBase64(data) {
  if (data === "")
    return true;
  if (/\s/.test(data))
    return false;
  if (data.length % 4 !== 0)
    return false;
  try {
    atob(data);
    return true;
  } catch {
    return false;
  }
}
const $ZodBase64 = /* @__PURE__ */ $constructor("$ZodBase64", (inst, def) => {
  def.pattern ?? (def.pattern = base64);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.contentEncoding = "base64";
  inst._zod.check = (payload) => {
    if (isValidBase64(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
function isValidBase64URL(data) {
  if (!base64url.test(data))
    return false;
  const base642 = data.replace(/[-_]/g, (c) => c === "-" ? "+" : "/");
  const padded = base642.padEnd(Math.ceil(base642.length / 4) * 4, "=");
  return isValidBase64(padded);
}
const $ZodBase64URL = /* @__PURE__ */ $constructor("$ZodBase64URL", (inst, def) => {
  def.pattern ?? (def.pattern = base64url);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.contentEncoding = "base64url";
  inst._zod.check = (payload) => {
    if (isValidBase64URL(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64url",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodE164 = /* @__PURE__ */ $constructor("$ZodE164", (inst, def) => {
  def.pattern ?? (def.pattern = e164);
  $ZodStringFormat.init(inst, def);
});
function isValidJWT(token, algorithm = null) {
  try {
    const tokensParts = token.split(".");
    if (tokensParts.length !== 3)
      return false;
    const [header] = tokensParts;
    if (!header)
      return false;
    const parsedHeader = JSON.parse(atob(header));
    if ("typ" in parsedHeader && parsedHeader?.typ !== "JWT")
      return false;
    if (!parsedHeader.alg)
      return false;
    if (algorithm && (!("alg" in parsedHeader) || parsedHeader.alg !== algorithm))
      return false;
    return true;
  } catch {
    return false;
  }
}
const $ZodJWT = /* @__PURE__ */ $constructor("$ZodJWT", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidJWT(payload.value, def.alg))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "jwt",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodNumber = /* @__PURE__ */ $constructor("$ZodNumber", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = inst._zod.bag.pattern ?? number$1;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Number(payload.value);
      } catch (_) {
      }
    const input = payload.value;
    if (typeof input === "number" && !Number.isNaN(input) && Number.isFinite(input)) {
      return payload;
    }
    const received = typeof input === "number" ? Number.isNaN(input) ? "NaN" : !Number.isFinite(input) ? "Infinity" : void 0 : void 0;
    payload.issues.push({
      expected: "number",
      code: "invalid_type",
      input,
      inst,
      ...received ? { received } : {}
    });
    return payload;
  };
});
const $ZodNumberFormat = /* @__PURE__ */ $constructor("$ZodNumberFormat", (inst, def) => {
  $ZodCheckNumberFormat.init(inst, def);
  $ZodNumber.init(inst, def);
});
const $ZodBoolean = /* @__PURE__ */ $constructor("$ZodBoolean", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = boolean$1;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Boolean(payload.value);
      } catch (_) {
      }
    const input = payload.value;
    if (typeof input === "boolean")
      return payload;
    payload.issues.push({
      expected: "boolean",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
const $ZodUnknown = /* @__PURE__ */ $constructor("$ZodUnknown", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload) => payload;
});
const $ZodNever = /* @__PURE__ */ $constructor("$ZodNever", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _ctx) => {
    payload.issues.push({
      expected: "never",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
function handleArrayResult(result, final, index) {
  if (result.issues.length) {
    final.issues.push(...prefixIssues(index, result.issues));
  }
  final.value[index] = result.value;
}
const $ZodArray = /* @__PURE__ */ $constructor("$ZodArray", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx2) => {
    const input = payload.value;
    if (!Array.isArray(input)) {
      payload.issues.push({
        expected: "array",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = Array(input.length);
    const proms = [];
    for (let i = 0; i < input.length; i++) {
      const item = input[i];
      const result = def.element._zod.run({
        value: item,
        issues: []
      }, ctx2);
      if (result instanceof Promise) {
        proms.push(result.then((result2) => handleArrayResult(result2, payload, i)));
      } else {
        handleArrayResult(result, payload, i);
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
});
function handlePropertyResult(result, final, key, input, isOptionalIn, isOptionalOut) {
  const isPresent = key in input;
  if (result.issues.length) {
    if (isOptionalIn && isOptionalOut && !isPresent) {
      return;
    }
    final.issues.push(...prefixIssues(key, result.issues));
  }
  if (!isPresent && !isOptionalIn) {
    if (!result.issues.length) {
      final.issues.push({
        code: "invalid_type",
        expected: "nonoptional",
        input: void 0,
        path: [key]
      });
    }
    return;
  }
  if (result.value === void 0) {
    if (isPresent) {
      final.value[key] = void 0;
    }
  } else {
    final.value[key] = result.value;
  }
}
function normalizeDef(def) {
  const keys = Object.keys(def.shape);
  for (const k of keys) {
    if (!def.shape?.[k]?._zod?.traits?.has("$ZodType")) {
      throw new Error(`Invalid element at key "${k}": expected a Zod schema`);
    }
  }
  const okeys = optionalKeys(def.shape);
  return {
    ...def,
    keys,
    keySet: new Set(keys),
    numKeys: keys.length,
    optionalKeys: new Set(okeys)
  };
}
function handleCatchall(proms, input, payload, ctx2, def, inst) {
  const unrecognized = [];
  const keySet = def.keySet;
  const _catchall = def.catchall._zod;
  const t = _catchall.def.type;
  const isOptionalIn = _catchall.optin === "optional";
  const isOptionalOut = _catchall.optout === "optional";
  for (const key in input) {
    if (key === "__proto__")
      continue;
    if (keySet.has(key))
      continue;
    if (t === "never") {
      unrecognized.push(key);
      continue;
    }
    const r = _catchall.run({ value: input[key], issues: [] }, ctx2);
    if (r instanceof Promise) {
      proms.push(r.then((r2) => handlePropertyResult(r2, payload, key, input, isOptionalIn, isOptionalOut)));
    } else {
      handlePropertyResult(r, payload, key, input, isOptionalIn, isOptionalOut);
    }
  }
  if (unrecognized.length) {
    payload.issues.push({
      code: "unrecognized_keys",
      keys: unrecognized,
      input,
      inst
    });
  }
  if (!proms.length)
    return payload;
  return Promise.all(proms).then(() => {
    return payload;
  });
}
const $ZodObject = /* @__PURE__ */ $constructor("$ZodObject", (inst, def) => {
  $ZodType.init(inst, def);
  const desc = Object.getOwnPropertyDescriptor(def, "shape");
  if (!desc?.get) {
    const sh = def.shape;
    Object.defineProperty(def, "shape", {
      get: () => {
        const newSh = { ...sh };
        Object.defineProperty(def, "shape", {
          value: newSh
        });
        return newSh;
      }
    });
  }
  const _normalized = cached(() => normalizeDef(def));
  defineLazy(inst._zod, "propValues", () => {
    const shape = def.shape;
    const propValues = {};
    for (const key in shape) {
      const field = shape[key]._zod;
      if (field.values) {
        propValues[key] ?? (propValues[key] = /* @__PURE__ */ new Set());
        for (const v of field.values)
          propValues[key].add(v);
      }
    }
    return propValues;
  });
  const isObject$1 = isObject;
  const catchall = def.catchall;
  let value;
  inst._zod.parse = (payload, ctx2) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject$1(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = {};
    const proms = [];
    const shape = value.shape;
    for (const key of value.keys) {
      const el = shape[key];
      const isOptionalIn = el._zod.optin === "optional";
      const isOptionalOut = el._zod.optout === "optional";
      const r = el._zod.run({ value: input[key], issues: [] }, ctx2);
      if (r instanceof Promise) {
        proms.push(r.then((r2) => handlePropertyResult(r2, payload, key, input, isOptionalIn, isOptionalOut)));
      } else {
        handlePropertyResult(r, payload, key, input, isOptionalIn, isOptionalOut);
      }
    }
    if (!catchall) {
      return proms.length ? Promise.all(proms).then(() => payload) : payload;
    }
    return handleCatchall(proms, input, payload, ctx2, _normalized.value, inst);
  };
});
const $ZodObjectJIT = /* @__PURE__ */ $constructor("$ZodObjectJIT", (inst, def) => {
  $ZodObject.init(inst, def);
  const superParse = inst._zod.parse;
  const _normalized = cached(() => normalizeDef(def));
  const generateFastpass = (shape) => {
    const doc = new Doc(["shape", "payload", "ctx"]);
    const normalized = _normalized.value;
    const parseStr = (key) => {
      const k = esc$2(key);
      return `shape[${k}]._zod.run({ value: input[${k}], issues: [] }, ctx)`;
    };
    doc.write(`const input = payload.value;`);
    const ids = /* @__PURE__ */ Object.create(null);
    let counter = 0;
    for (const key of normalized.keys) {
      ids[key] = `key_${counter++}`;
    }
    doc.write(`const newResult = {};`);
    for (const key of normalized.keys) {
      const id = ids[key];
      const k = esc$2(key);
      const schema = shape[key];
      const isOptionalIn = schema?._zod?.optin === "optional";
      const isOptionalOut = schema?._zod?.optout === "optional";
      doc.write(`const ${id} = ${parseStr(key)};`);
      if (isOptionalIn && isOptionalOut) {
        doc.write(`
        if (${id}.issues.length) {
          if (${k} in input) {
            payload.issues = payload.issues.concat(${id}.issues.map(iss => ({
              ...iss,
              path: iss.path ? [${k}, ...iss.path] : [${k}]
            })));
          }
        }
        
        if (${id}.value === undefined) {
          if (${k} in input) {
            newResult[${k}] = undefined;
          }
        } else {
          newResult[${k}] = ${id}.value;
        }
        
      `);
      } else if (!isOptionalIn) {
        doc.write(`
        const ${id}_present = ${k} in input;
        if (${id}.issues.length) {
          payload.issues = payload.issues.concat(${id}.issues.map(iss => ({
            ...iss,
            path: iss.path ? [${k}, ...iss.path] : [${k}]
          })));
        }
        if (!${id}_present && !${id}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${k}]
          });
        }

        if (${id}_present) {
          if (${id}.value === undefined) {
            newResult[${k}] = undefined;
          } else {
            newResult[${k}] = ${id}.value;
          }
        }

      `);
      } else {
        doc.write(`
        if (${id}.issues.length) {
          payload.issues = payload.issues.concat(${id}.issues.map(iss => ({
            ...iss,
            path: iss.path ? [${k}, ...iss.path] : [${k}]
          })));
        }
        
        if (${id}.value === undefined) {
          if (${k} in input) {
            newResult[${k}] = undefined;
          }
        } else {
          newResult[${k}] = ${id}.value;
        }
        
      `);
      }
    }
    doc.write(`payload.value = newResult;`);
    doc.write(`return payload;`);
    const fn = doc.compile();
    return (payload, ctx2) => fn(shape, payload, ctx2);
  };
  let fastpass;
  const isObject$1 = isObject;
  const jit = !globalConfig.jitless;
  const allowsEval$1 = allowsEval;
  const fastEnabled = jit && allowsEval$1.value;
  const catchall = def.catchall;
  let value;
  inst._zod.parse = (payload, ctx2) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject$1(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    if (jit && fastEnabled && ctx2?.async === false && ctx2.jitless !== true) {
      if (!fastpass)
        fastpass = generateFastpass(def.shape);
      payload = fastpass(payload, ctx2);
      if (!catchall)
        return payload;
      return handleCatchall([], input, payload, ctx2, value, inst);
    }
    return superParse(payload, ctx2);
  };
});
function handleUnionResults(results, final, inst, ctx2) {
  for (const result of results) {
    if (result.issues.length === 0) {
      final.value = result.value;
      return final;
    }
  }
  const nonaborted = results.filter((r) => !aborted(r));
  if (nonaborted.length === 1) {
    final.value = nonaborted[0].value;
    return nonaborted[0];
  }
  final.issues.push({
    code: "invalid_union",
    input: final.value,
    inst,
    errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx2, config())))
  });
  return final;
}
const $ZodUnion = /* @__PURE__ */ $constructor("$ZodUnion", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "optin", () => def.options.some((o) => o._zod.optin === "optional") ? "optional" : void 0);
  defineLazy(inst._zod, "optout", () => def.options.some((o) => o._zod.optout === "optional") ? "optional" : void 0);
  defineLazy(inst._zod, "values", () => {
    if (def.options.every((o) => o._zod.values)) {
      return new Set(def.options.flatMap((option) => Array.from(option._zod.values)));
    }
    return void 0;
  });
  defineLazy(inst._zod, "pattern", () => {
    if (def.options.every((o) => o._zod.pattern)) {
      const patterns = def.options.map((o) => o._zod.pattern);
      return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
    }
    return void 0;
  });
  const first = def.options.length === 1 ? def.options[0]._zod.run : null;
  inst._zod.parse = (payload, ctx2) => {
    if (first) {
      return first(payload, ctx2);
    }
    let async = false;
    const results = [];
    for (const option of def.options) {
      const result = option._zod.run({
        value: payload.value,
        issues: []
      }, ctx2);
      if (result instanceof Promise) {
        results.push(result);
        async = true;
      } else {
        if (result.issues.length === 0)
          return result;
        results.push(result);
      }
    }
    if (!async)
      return handleUnionResults(results, payload, inst, ctx2);
    return Promise.all(results).then((results2) => {
      return handleUnionResults(results2, payload, inst, ctx2);
    });
  };
});
const $ZodIntersection = /* @__PURE__ */ $constructor("$ZodIntersection", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx2) => {
    const input = payload.value;
    const left = def.left._zod.run({ value: input, issues: [] }, ctx2);
    const right = def.right._zod.run({ value: input, issues: [] }, ctx2);
    const async = left instanceof Promise || right instanceof Promise;
    if (async) {
      return Promise.all([left, right]).then(([left2, right2]) => {
        return handleIntersectionResults(payload, left2, right2);
      });
    }
    return handleIntersectionResults(payload, left, right);
  };
});
function mergeValues(a, b) {
  if (a === b) {
    return { valid: true, data: a };
  }
  if (a instanceof Date && b instanceof Date && +a === +b) {
    return { valid: true, data: a };
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const bKeys = Object.keys(b);
    const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
    const newObj = { ...a, ...b };
    for (const key of sharedKeys) {
      const sharedValue = mergeValues(a[key], b[key]);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
        };
      }
      newObj[key] = sharedValue.data;
    }
    return { valid: true, data: newObj };
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return { valid: false, mergeErrorPath: [] };
    }
    const newArray = [];
    for (let index = 0; index < a.length; index++) {
      const itemA = a[index];
      const itemB = b[index];
      const sharedValue = mergeValues(itemA, itemB);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
        };
      }
      newArray.push(sharedValue.data);
    }
    return { valid: true, data: newArray };
  }
  return { valid: false, mergeErrorPath: [] };
}
function handleIntersectionResults(result, left, right) {
  const unrecKeys = /* @__PURE__ */ new Map();
  let unrecIssue;
  for (const iss of left.issues) {
    if (iss.code === "unrecognized_keys") {
      unrecIssue ?? (unrecIssue = iss);
      for (const k of iss.keys) {
        if (!unrecKeys.has(k))
          unrecKeys.set(k, {});
        unrecKeys.get(k).l = true;
      }
    } else {
      result.issues.push(iss);
    }
  }
  for (const iss of right.issues) {
    if (iss.code === "unrecognized_keys") {
      for (const k of iss.keys) {
        if (!unrecKeys.has(k))
          unrecKeys.set(k, {});
        unrecKeys.get(k).r = true;
      }
    } else {
      result.issues.push(iss);
    }
  }
  const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
  if (bothKeys.length && unrecIssue) {
    result.issues.push({ ...unrecIssue, keys: bothKeys });
  }
  if (aborted(result))
    return result;
  const merged = mergeValues(left.value, right.value);
  if (!merged.valid) {
    throw new Error(`Unmergable intersection. Error path: ${JSON.stringify(merged.mergeErrorPath)}`);
  }
  result.value = merged.data;
  return result;
}
const $ZodEnum = /* @__PURE__ */ $constructor("$ZodEnum", (inst, def) => {
  $ZodType.init(inst, def);
  const values = getEnumValues(def.entries);
  const valuesSet = new Set(values);
  inst._zod.values = valuesSet;
  inst._zod.pattern = new RegExp(`^(${values.filter((k) => propertyKeyTypes.has(typeof k)).map((o) => typeof o === "string" ? escapeRegex(o) : o.toString()).join("|")})$`);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (valuesSet.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values,
      input,
      inst
    });
    return payload;
  };
});
const $ZodTransform = /* @__PURE__ */ $constructor("$ZodTransform", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  inst._zod.parse = (payload, ctx2) => {
    if (ctx2.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    const _out = def.transform(payload.value, payload);
    if (ctx2.async) {
      const output = _out instanceof Promise ? _out : Promise.resolve(_out);
      return output.then((output2) => {
        payload.value = output2;
        payload.fallback = true;
        return payload;
      });
    }
    if (_out instanceof Promise) {
      throw new $ZodAsyncError();
    }
    payload.value = _out;
    payload.fallback = true;
    return payload;
  };
});
function handleOptionalResult(result, input) {
  if (input === void 0 && (result.issues.length || result.fallback)) {
    return { issues: [], value: void 0 };
  }
  return result;
}
const $ZodOptional = /* @__PURE__ */ $constructor("$ZodOptional", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  inst._zod.optout = "optional";
  defineLazy(inst._zod, "values", () => {
    return def.innerType._zod.values ? /* @__PURE__ */ new Set([...def.innerType._zod.values, void 0]) : void 0;
  });
  defineLazy(inst._zod, "pattern", () => {
    const pattern = def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : void 0;
  });
  inst._zod.parse = (payload, ctx2) => {
    if (def.innerType._zod.optin === "optional") {
      const input = payload.value;
      const result = def.innerType._zod.run(payload, ctx2);
      if (result instanceof Promise)
        return result.then((r) => handleOptionalResult(r, input));
      return handleOptionalResult(result, input);
    }
    if (payload.value === void 0) {
      return payload;
    }
    return def.innerType._zod.run(payload, ctx2);
  };
});
const $ZodExactOptional = /* @__PURE__ */ $constructor("$ZodExactOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  defineLazy(inst._zod, "pattern", () => def.innerType._zod.pattern);
  inst._zod.parse = (payload, ctx2) => {
    return def.innerType._zod.run(payload, ctx2);
  };
});
const $ZodNullable = /* @__PURE__ */ $constructor("$ZodNullable", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "optin", () => def.innerType._zod.optin);
  defineLazy(inst._zod, "optout", () => def.innerType._zod.optout);
  defineLazy(inst._zod, "pattern", () => {
    const pattern = def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : void 0;
  });
  defineLazy(inst._zod, "values", () => {
    return def.innerType._zod.values ? /* @__PURE__ */ new Set([...def.innerType._zod.values, null]) : void 0;
  });
  inst._zod.parse = (payload, ctx2) => {
    if (payload.value === null)
      return payload;
    return def.innerType._zod.run(payload, ctx2);
  };
});
const $ZodDefault = /* @__PURE__ */ $constructor("$ZodDefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx2) => {
    if (ctx2.direction === "backward") {
      return def.innerType._zod.run(payload, ctx2);
    }
    if (payload.value === void 0) {
      payload.value = def.defaultValue;
      return payload;
    }
    const result = def.innerType._zod.run(payload, ctx2);
    if (result instanceof Promise) {
      return result.then((result2) => handleDefaultResult(result2, def));
    }
    return handleDefaultResult(result, def);
  };
});
function handleDefaultResult(payload, def) {
  if (payload.value === void 0) {
    payload.value = def.defaultValue;
  }
  return payload;
}
const $ZodPrefault = /* @__PURE__ */ $constructor("$ZodPrefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx2) => {
    if (ctx2.direction === "backward") {
      return def.innerType._zod.run(payload, ctx2);
    }
    if (payload.value === void 0) {
      payload.value = def.defaultValue;
    }
    return def.innerType._zod.run(payload, ctx2);
  };
});
const $ZodNonOptional = /* @__PURE__ */ $constructor("$ZodNonOptional", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "values", () => {
    const v = def.innerType._zod.values;
    return v ? new Set([...v].filter((x) => x !== void 0)) : void 0;
  });
  inst._zod.parse = (payload, ctx2) => {
    const result = def.innerType._zod.run(payload, ctx2);
    if (result instanceof Promise) {
      return result.then((result2) => handleNonOptionalResult(result2, inst));
    }
    return handleNonOptionalResult(result, inst);
  };
});
function handleNonOptionalResult(payload, inst) {
  if (!payload.issues.length && payload.value === void 0) {
    payload.issues.push({
      code: "invalid_type",
      expected: "nonoptional",
      input: payload.value,
      inst
    });
  }
  return payload;
}
const $ZodCatch = /* @__PURE__ */ $constructor("$ZodCatch", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "optout", () => def.innerType._zod.optout);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx2) => {
    if (ctx2.direction === "backward") {
      return def.innerType._zod.run(payload, ctx2);
    }
    const result = def.innerType._zod.run(payload, ctx2);
    if (result instanceof Promise) {
      return result.then((result2) => {
        payload.value = result2.value;
        if (result2.issues.length) {
          payload.value = def.catchValue({
            ...payload,
            error: {
              issues: result2.issues.map((iss) => finalizeIssue(iss, ctx2, config()))
            },
            input: payload.value
          });
          payload.issues = [];
          payload.fallback = true;
        }
        return payload;
      });
    }
    payload.value = result.value;
    if (result.issues.length) {
      payload.value = def.catchValue({
        ...payload,
        error: {
          issues: result.issues.map((iss) => finalizeIssue(iss, ctx2, config()))
        },
        input: payload.value
      });
      payload.issues = [];
      payload.fallback = true;
    }
    return payload;
  };
});
const $ZodPipe = /* @__PURE__ */ $constructor("$ZodPipe", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "values", () => def.in._zod.values);
  defineLazy(inst._zod, "optin", () => def.in._zod.optin);
  defineLazy(inst._zod, "optout", () => def.out._zod.optout);
  defineLazy(inst._zod, "propValues", () => def.in._zod.propValues);
  inst._zod.parse = (payload, ctx2) => {
    if (ctx2.direction === "backward") {
      const right = def.out._zod.run(payload, ctx2);
      if (right instanceof Promise) {
        return right.then((right2) => handlePipeResult(right2, def.in, ctx2));
      }
      return handlePipeResult(right, def.in, ctx2);
    }
    const left = def.in._zod.run(payload, ctx2);
    if (left instanceof Promise) {
      return left.then((left2) => handlePipeResult(left2, def.out, ctx2));
    }
    return handlePipeResult(left, def.out, ctx2);
  };
});
function handlePipeResult(left, next, ctx2) {
  if (left.issues.length) {
    left.aborted = true;
    return left;
  }
  return next._zod.run({ value: left.value, issues: left.issues, fallback: left.fallback }, ctx2);
}
const $ZodReadonly = /* @__PURE__ */ $constructor("$ZodReadonly", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "propValues", () => def.innerType._zod.propValues);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  defineLazy(inst._zod, "optin", () => def.innerType?._zod?.optin);
  defineLazy(inst._zod, "optout", () => def.innerType?._zod?.optout);
  inst._zod.parse = (payload, ctx2) => {
    if (ctx2.direction === "backward") {
      return def.innerType._zod.run(payload, ctx2);
    }
    const result = def.innerType._zod.run(payload, ctx2);
    if (result instanceof Promise) {
      return result.then(handleReadonlyResult);
    }
    return handleReadonlyResult(result);
  };
});
function handleReadonlyResult(payload) {
  payload.value = Object.freeze(payload.value);
  return payload;
}
const $ZodCustom = /* @__PURE__ */ $constructor("$ZodCustom", (inst, def) => {
  $ZodCheck.init(inst, def);
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _) => {
    return payload;
  };
  inst._zod.check = (payload) => {
    const input = payload.value;
    const r = def.fn(input);
    if (r instanceof Promise) {
      return r.then((r2) => handleRefineResult(r2, payload, input, inst));
    }
    handleRefineResult(r, payload, input, inst);
    return;
  };
});
function handleRefineResult(result, payload, input, inst) {
  if (!result) {
    const _iss = {
      code: "custom",
      input,
      inst,
      // incorporates params.error into issue reporting
      path: [...inst._zod.def.path ?? []],
      // incorporates params.error into issue reporting
      continue: !inst._zod.def.abort
      // params: inst._zod.def.params,
    };
    if (inst._zod.def.params)
      _iss.params = inst._zod.def.params;
    payload.issues.push(issue(_iss));
  }
}
var _a;
class $ZodRegistry {
  constructor() {
    this._map = /* @__PURE__ */ new WeakMap();
    this._idmap = /* @__PURE__ */ new Map();
  }
  add(schema, ..._meta) {
    const meta = _meta[0];
    this._map.set(schema, meta);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.set(meta.id, schema);
    }
    return this;
  }
  clear() {
    this._map = /* @__PURE__ */ new WeakMap();
    this._idmap = /* @__PURE__ */ new Map();
    return this;
  }
  remove(schema) {
    const meta = this._map.get(schema);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.delete(meta.id);
    }
    this._map.delete(schema);
    return this;
  }
  get(schema) {
    const p = schema._zod.parent;
    if (p) {
      const pm = { ...this.get(p) ?? {} };
      delete pm.id;
      const f = { ...pm, ...this._map.get(schema) };
      return Object.keys(f).length ? f : void 0;
    }
    return this._map.get(schema);
  }
  has(schema) {
    return this._map.has(schema);
  }
}
function registry() {
  return new $ZodRegistry();
}
(_a = globalThis).__zod_globalRegistry ?? (_a.__zod_globalRegistry = registry());
const globalRegistry = globalThis.__zod_globalRegistry;
// @__NO_SIDE_EFFECTS__
function _string(Class, params) {
  return new Class({
    type: "string",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _email(Class, params) {
  return new Class({
    type: "string",
    format: "email",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _guid(Class, params) {
  return new Class({
    type: "string",
    format: "guid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uuid(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uuidv4(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v4",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uuidv6(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v6",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uuidv7(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v7",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _url(Class, params) {
  return new Class({
    type: "string",
    format: "url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _emoji(Class, params) {
  return new Class({
    type: "string",
    format: "emoji",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _nanoid(Class, params) {
  return new Class({
    type: "string",
    format: "nanoid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _cuid(Class, params) {
  return new Class({
    type: "string",
    format: "cuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _cuid2(Class, params) {
  return new Class({
    type: "string",
    format: "cuid2",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _ulid(Class, params) {
  return new Class({
    type: "string",
    format: "ulid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _xid(Class, params) {
  return new Class({
    type: "string",
    format: "xid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _ksuid(Class, params) {
  return new Class({
    type: "string",
    format: "ksuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _ipv4(Class, params) {
  return new Class({
    type: "string",
    format: "ipv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _ipv6(Class, params) {
  return new Class({
    type: "string",
    format: "ipv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _cidrv4(Class, params) {
  return new Class({
    type: "string",
    format: "cidrv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _cidrv6(Class, params) {
  return new Class({
    type: "string",
    format: "cidrv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _base64(Class, params) {
  return new Class({
    type: "string",
    format: "base64",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _base64url(Class, params) {
  return new Class({
    type: "string",
    format: "base64url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _e164(Class, params) {
  return new Class({
    type: "string",
    format: "e164",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _jwt(Class, params) {
  return new Class({
    type: "string",
    format: "jwt",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _isoDateTime(Class, params) {
  return new Class({
    type: "string",
    format: "datetime",
    check: "string_format",
    offset: false,
    local: false,
    precision: null,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _isoDate(Class, params) {
  return new Class({
    type: "string",
    format: "date",
    check: "string_format",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _isoTime(Class, params) {
  return new Class({
    type: "string",
    format: "time",
    check: "string_format",
    precision: null,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _isoDuration(Class, params) {
  return new Class({
    type: "string",
    format: "duration",
    check: "string_format",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _number(Class, params) {
  return new Class({
    type: "number",
    checks: [],
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _int(Class, params) {
  return new Class({
    type: "number",
    check: "number_format",
    abort: false,
    format: "safeint",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _boolean(Class, params) {
  return new Class({
    type: "boolean",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _unknown(Class) {
  return new Class({
    type: "unknown"
  });
}
// @__NO_SIDE_EFFECTS__
function _never(Class, params) {
  return new Class({
    type: "never",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _lt(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
// @__NO_SIDE_EFFECTS__
function _lte(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
// @__NO_SIDE_EFFECTS__
function _gt(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
// @__NO_SIDE_EFFECTS__
function _gte(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
// @__NO_SIDE_EFFECTS__
function _multipleOf(value, params) {
  return new $ZodCheckMultipleOf({
    check: "multiple_of",
    ...normalizeParams(params),
    value
  });
}
// @__NO_SIDE_EFFECTS__
function _maxLength(maximum, params) {
  const ch = new $ZodCheckMaxLength({
    check: "max_length",
    ...normalizeParams(params),
    maximum
  });
  return ch;
}
// @__NO_SIDE_EFFECTS__
function _minLength(minimum, params) {
  return new $ZodCheckMinLength({
    check: "min_length",
    ...normalizeParams(params),
    minimum
  });
}
// @__NO_SIDE_EFFECTS__
function _length(length, params) {
  return new $ZodCheckLengthEquals({
    check: "length_equals",
    ...normalizeParams(params),
    length
  });
}
// @__NO_SIDE_EFFECTS__
function _regex(pattern, params) {
  return new $ZodCheckRegex({
    check: "string_format",
    format: "regex",
    ...normalizeParams(params),
    pattern
  });
}
// @__NO_SIDE_EFFECTS__
function _lowercase(params) {
  return new $ZodCheckLowerCase({
    check: "string_format",
    format: "lowercase",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uppercase(params) {
  return new $ZodCheckUpperCase({
    check: "string_format",
    format: "uppercase",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _includes(includes, params) {
  return new $ZodCheckIncludes({
    check: "string_format",
    format: "includes",
    ...normalizeParams(params),
    includes
  });
}
// @__NO_SIDE_EFFECTS__
function _startsWith(prefix, params) {
  return new $ZodCheckStartsWith({
    check: "string_format",
    format: "starts_with",
    ...normalizeParams(params),
    prefix
  });
}
// @__NO_SIDE_EFFECTS__
function _endsWith(suffix, params) {
  return new $ZodCheckEndsWith({
    check: "string_format",
    format: "ends_with",
    ...normalizeParams(params),
    suffix
  });
}
// @__NO_SIDE_EFFECTS__
function _overwrite(tx) {
  return new $ZodCheckOverwrite({
    check: "overwrite",
    tx
  });
}
// @__NO_SIDE_EFFECTS__
function _normalize(form) {
  return /* @__PURE__ */ _overwrite((input) => input.normalize(form));
}
// @__NO_SIDE_EFFECTS__
function _trim() {
  return /* @__PURE__ */ _overwrite((input) => input.trim());
}
// @__NO_SIDE_EFFECTS__
function _toLowerCase() {
  return /* @__PURE__ */ _overwrite((input) => input.toLowerCase());
}
// @__NO_SIDE_EFFECTS__
function _toUpperCase() {
  return /* @__PURE__ */ _overwrite((input) => input.toUpperCase());
}
// @__NO_SIDE_EFFECTS__
function _slugify() {
  return /* @__PURE__ */ _overwrite((input) => slugify(input));
}
// @__NO_SIDE_EFFECTS__
function _array(Class, element, params) {
  return new Class({
    type: "array",
    element,
    // get element() {
    //   return element;
    // },
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _refine(Class, fn, _params) {
  const schema = new Class({
    type: "custom",
    check: "custom",
    fn,
    ...normalizeParams(_params)
  });
  return schema;
}
// @__NO_SIDE_EFFECTS__
function _superRefine(fn, params) {
  const ch = /* @__PURE__ */ _check((payload) => {
    payload.addIssue = (issue$1) => {
      if (typeof issue$1 === "string") {
        payload.issues.push(issue(issue$1, payload.value, ch._zod.def));
      } else {
        const _issue = issue$1;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        _issue.input ?? (_issue.input = payload.value);
        _issue.inst ?? (_issue.inst = ch);
        _issue.continue ?? (_issue.continue = !ch._zod.def.abort);
        payload.issues.push(issue(_issue));
      }
    };
    return fn(payload.value, payload);
  }, params);
  return ch;
}
// @__NO_SIDE_EFFECTS__
function _check(fn, params) {
  const ch = new $ZodCheck({
    check: "custom",
    ...normalizeParams(params)
  });
  ch._zod.check = fn;
  return ch;
}
function initializeContext(params) {
  let target = params?.target ?? "draft-2020-12";
  if (target === "draft-4")
    target = "draft-04";
  if (target === "draft-7")
    target = "draft-07";
  return {
    processors: params.processors ?? {},
    metadataRegistry: params?.metadata ?? globalRegistry,
    target,
    unrepresentable: params?.unrepresentable ?? "throw",
    override: params?.override ?? (() => {
    }),
    io: params?.io ?? "output",
    counter: 0,
    seen: /* @__PURE__ */ new Map(),
    cycles: params?.cycles ?? "ref",
    reused: params?.reused ?? "inline",
    external: params?.external ?? void 0
  };
}
function process(schema, ctx2, _params = { path: [], schemaPath: [] }) {
  var _a2;
  const def = schema._zod.def;
  const seen = ctx2.seen.get(schema);
  if (seen) {
    seen.count++;
    const isCycle = _params.schemaPath.includes(schema);
    if (isCycle) {
      seen.cycle = _params.path;
    }
    return seen.schema;
  }
  const result = { schema: {}, count: 1, cycle: void 0, path: _params.path };
  ctx2.seen.set(schema, result);
  const overrideSchema = schema._zod.toJSONSchema?.();
  if (overrideSchema) {
    result.schema = overrideSchema;
  } else {
    const params = {
      ..._params,
      schemaPath: [..._params.schemaPath, schema],
      path: _params.path
    };
    if (schema._zod.processJSONSchema) {
      schema._zod.processJSONSchema(ctx2, result.schema, params);
    } else {
      const _json = result.schema;
      const processor = ctx2.processors[def.type];
      if (!processor) {
        throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
      }
      processor(schema, ctx2, _json, params);
    }
    const parent = schema._zod.parent;
    if (parent) {
      if (!result.ref)
        result.ref = parent;
      process(parent, ctx2, params);
      ctx2.seen.get(parent).isParent = true;
    }
  }
  const meta = ctx2.metadataRegistry.get(schema);
  if (meta)
    Object.assign(result.schema, meta);
  if (ctx2.io === "input" && isTransforming(schema)) {
    delete result.schema.examples;
    delete result.schema.default;
  }
  if (ctx2.io === "input" && "_prefault" in result.schema)
    (_a2 = result.schema).default ?? (_a2.default = result.schema._prefault);
  delete result.schema._prefault;
  const _result = ctx2.seen.get(schema);
  return _result.schema;
}
function extractDefs(ctx2, schema) {
  const root = ctx2.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const idToSchema = /* @__PURE__ */ new Map();
  for (const entry of ctx2.seen.entries()) {
    const id = ctx2.metadataRegistry.get(entry[0])?.id;
    if (id) {
      const existing = idToSchema.get(id);
      if (existing && existing !== entry[0]) {
        throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
      }
      idToSchema.set(id, entry[0]);
    }
  }
  const makeURI = (entry) => {
    const defsSegment = ctx2.target === "draft-2020-12" ? "$defs" : "definitions";
    if (ctx2.external) {
      const externalId = ctx2.external.registry.get(entry[0])?.id;
      const uriGenerator = ctx2.external.uri ?? ((id2) => id2);
      if (externalId) {
        return { ref: uriGenerator(externalId) };
      }
      const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx2.counter++}`;
      entry[1].defId = id;
      return { defId: id, ref: `${uriGenerator("__shared")}#/${defsSegment}/${id}` };
    }
    if (entry[1] === root) {
      return { ref: "#" };
    }
    const uriPrefix = `#`;
    const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
    const defId = entry[1].schema.id ?? `__schema${ctx2.counter++}`;
    return { defId, ref: defUriPrefix + defId };
  };
  const extractToDef = (entry) => {
    if (entry[1].schema.$ref) {
      return;
    }
    const seen = entry[1];
    const { ref, defId } = makeURI(entry);
    seen.def = { ...seen.schema };
    if (defId)
      seen.defId = defId;
    const schema2 = seen.schema;
    for (const key in schema2) {
      delete schema2[key];
    }
    schema2.$ref = ref;
  };
  if (ctx2.cycles === "throw") {
    for (const entry of ctx2.seen.entries()) {
      const seen = entry[1];
      if (seen.cycle) {
        throw new Error(`Cycle detected: #/${seen.cycle?.join("/")}/<root>

Set the \`cycles\` parameter to \`"ref"\` to resolve cyclical schemas with defs.`);
      }
    }
  }
  for (const entry of ctx2.seen.entries()) {
    const seen = entry[1];
    if (schema === entry[0]) {
      extractToDef(entry);
      continue;
    }
    if (ctx2.external) {
      const ext = ctx2.external.registry.get(entry[0])?.id;
      if (schema !== entry[0] && ext) {
        extractToDef(entry);
        continue;
      }
    }
    const id = ctx2.metadataRegistry.get(entry[0])?.id;
    if (id) {
      extractToDef(entry);
      continue;
    }
    if (seen.cycle) {
      extractToDef(entry);
      continue;
    }
    if (seen.count > 1) {
      if (ctx2.reused === "ref") {
        extractToDef(entry);
        continue;
      }
    }
  }
}
function finalize(ctx2, schema) {
  const root = ctx2.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const flattenRef = (zodSchema) => {
    const seen = ctx2.seen.get(zodSchema);
    if (seen.ref === null)
      return;
    const schema2 = seen.def ?? seen.schema;
    const _cached = { ...schema2 };
    const ref = seen.ref;
    seen.ref = null;
    if (ref) {
      flattenRef(ref);
      const refSeen = ctx2.seen.get(ref);
      const refSchema = refSeen.schema;
      if (refSchema.$ref && (ctx2.target === "draft-07" || ctx2.target === "draft-04" || ctx2.target === "openapi-3.0")) {
        schema2.allOf = schema2.allOf ?? [];
        schema2.allOf.push(refSchema);
      } else {
        Object.assign(schema2, refSchema);
      }
      Object.assign(schema2, _cached);
      const isParentRef = zodSchema._zod.parent === ref;
      if (isParentRef) {
        for (const key in schema2) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (!(key in _cached)) {
            delete schema2[key];
          }
        }
      }
      if (refSchema.$ref && refSeen.def) {
        for (const key in schema2) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (key in refSeen.def && JSON.stringify(schema2[key]) === JSON.stringify(refSeen.def[key])) {
            delete schema2[key];
          }
        }
      }
    }
    const parent = zodSchema._zod.parent;
    if (parent && parent !== ref) {
      flattenRef(parent);
      const parentSeen = ctx2.seen.get(parent);
      if (parentSeen?.schema.$ref) {
        schema2.$ref = parentSeen.schema.$ref;
        if (parentSeen.def) {
          for (const key in schema2) {
            if (key === "$ref" || key === "allOf")
              continue;
            if (key in parentSeen.def && JSON.stringify(schema2[key]) === JSON.stringify(parentSeen.def[key])) {
              delete schema2[key];
            }
          }
        }
      }
    }
    ctx2.override({
      zodSchema,
      jsonSchema: schema2,
      path: seen.path ?? []
    });
  };
  for (const entry of [...ctx2.seen.entries()].reverse()) {
    flattenRef(entry[0]);
  }
  const result = {};
  if (ctx2.target === "draft-2020-12") {
    result.$schema = "https://json-schema.org/draft/2020-12/schema";
  } else if (ctx2.target === "draft-07") {
    result.$schema = "http://json-schema.org/draft-07/schema#";
  } else if (ctx2.target === "draft-04") {
    result.$schema = "http://json-schema.org/draft-04/schema#";
  } else if (ctx2.target === "openapi-3.0") ;
  else ;
  if (ctx2.external?.uri) {
    const id = ctx2.external.registry.get(schema)?.id;
    if (!id)
      throw new Error("Schema is missing an `id` property");
    result.$id = ctx2.external.uri(id);
  }
  Object.assign(result, root.def ?? root.schema);
  const rootMetaId = ctx2.metadataRegistry.get(schema)?.id;
  if (rootMetaId !== void 0 && result.id === rootMetaId)
    delete result.id;
  const defs = ctx2.external?.defs ?? {};
  for (const entry of ctx2.seen.entries()) {
    const seen = entry[1];
    if (seen.def && seen.defId) {
      if (seen.def.id === seen.defId)
        delete seen.def.id;
      defs[seen.defId] = seen.def;
    }
  }
  if (ctx2.external) ;
  else {
    if (Object.keys(defs).length > 0) {
      if (ctx2.target === "draft-2020-12") {
        result.$defs = defs;
      } else {
        result.definitions = defs;
      }
    }
  }
  try {
    const finalized = JSON.parse(JSON.stringify(result));
    Object.defineProperty(finalized, "~standard", {
      value: {
        ...schema["~standard"],
        jsonSchema: {
          input: createStandardJSONSchemaMethod(schema, "input", ctx2.processors),
          output: createStandardJSONSchemaMethod(schema, "output", ctx2.processors)
        }
      },
      enumerable: false,
      writable: false
    });
    return finalized;
  } catch (_err) {
    throw new Error("Error converting schema to JSON.");
  }
}
function isTransforming(_schema, _ctx) {
  const ctx2 = _ctx ?? { seen: /* @__PURE__ */ new Set() };
  if (ctx2.seen.has(_schema))
    return false;
  ctx2.seen.add(_schema);
  const def = _schema._zod.def;
  if (def.type === "transform")
    return true;
  if (def.type === "array")
    return isTransforming(def.element, ctx2);
  if (def.type === "set")
    return isTransforming(def.valueType, ctx2);
  if (def.type === "lazy")
    return isTransforming(def.getter(), ctx2);
  if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault") {
    return isTransforming(def.innerType, ctx2);
  }
  if (def.type === "intersection") {
    return isTransforming(def.left, ctx2) || isTransforming(def.right, ctx2);
  }
  if (def.type === "record" || def.type === "map") {
    return isTransforming(def.keyType, ctx2) || isTransforming(def.valueType, ctx2);
  }
  if (def.type === "pipe") {
    if (_schema._zod.traits.has("$ZodCodec"))
      return true;
    return isTransforming(def.in, ctx2) || isTransforming(def.out, ctx2);
  }
  if (def.type === "object") {
    for (const key in def.shape) {
      if (isTransforming(def.shape[key], ctx2))
        return true;
    }
    return false;
  }
  if (def.type === "union") {
    for (const option of def.options) {
      if (isTransforming(option, ctx2))
        return true;
    }
    return false;
  }
  if (def.type === "tuple") {
    for (const item of def.items) {
      if (isTransforming(item, ctx2))
        return true;
    }
    if (def.rest && isTransforming(def.rest, ctx2))
      return true;
    return false;
  }
  return false;
}
const createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
  const ctx2 = initializeContext({ ...params, processors });
  process(schema, ctx2);
  extractDefs(ctx2, schema);
  return finalize(ctx2, schema);
};
const createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
  const { libraryOptions, target } = params ?? {};
  const ctx2 = initializeContext({ ...libraryOptions ?? {}, target, io, processors });
  process(schema, ctx2);
  extractDefs(ctx2, schema);
  return finalize(ctx2, schema);
};
const formatMap = {
  guid: "uuid",
  url: "uri",
  datetime: "date-time",
  json_string: "json-string",
  regex: ""
  // do not set
};
const stringProcessor = (schema, ctx2, _json, _params) => {
  const json = _json;
  json.type = "string";
  const { minimum, maximum, format, patterns, contentEncoding } = schema._zod.bag;
  if (typeof minimum === "number")
    json.minLength = minimum;
  if (typeof maximum === "number")
    json.maxLength = maximum;
  if (format) {
    json.format = formatMap[format] ?? format;
    if (json.format === "")
      delete json.format;
    if (format === "time") {
      delete json.format;
    }
  }
  if (contentEncoding)
    json.contentEncoding = contentEncoding;
  if (patterns && patterns.size > 0) {
    const regexes = [...patterns];
    if (regexes.length === 1)
      json.pattern = regexes[0].source;
    else if (regexes.length > 1) {
      json.allOf = [
        ...regexes.map((regex) => ({
          ...ctx2.target === "draft-07" || ctx2.target === "draft-04" || ctx2.target === "openapi-3.0" ? { type: "string" } : {},
          pattern: regex.source
        }))
      ];
    }
  }
};
const numberProcessor = (schema, ctx2, _json, _params) => {
  const json = _json;
  const { minimum, maximum, format, multipleOf, exclusiveMaximum, exclusiveMinimum } = schema._zod.bag;
  if (typeof format === "string" && format.includes("int"))
    json.type = "integer";
  else
    json.type = "number";
  const exMin = typeof exclusiveMinimum === "number" && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
  const exMax = typeof exclusiveMaximum === "number" && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
  const legacy = ctx2.target === "draft-04" || ctx2.target === "openapi-3.0";
  if (exMin) {
    if (legacy) {
      json.minimum = exclusiveMinimum;
      json.exclusiveMinimum = true;
    } else {
      json.exclusiveMinimum = exclusiveMinimum;
    }
  } else if (typeof minimum === "number") {
    json.minimum = minimum;
  }
  if (exMax) {
    if (legacy) {
      json.maximum = exclusiveMaximum;
      json.exclusiveMaximum = true;
    } else {
      json.exclusiveMaximum = exclusiveMaximum;
    }
  } else if (typeof maximum === "number") {
    json.maximum = maximum;
  }
  if (typeof multipleOf === "number")
    json.multipleOf = multipleOf;
};
const booleanProcessor = (_schema, _ctx, json, _params) => {
  json.type = "boolean";
};
const neverProcessor = (_schema, _ctx, json, _params) => {
  json.not = {};
};
const unknownProcessor = (_schema, _ctx, _json, _params) => {
};
const enumProcessor = (schema, _ctx, json, _params) => {
  const def = schema._zod.def;
  const values = getEnumValues(def.entries);
  if (values.every((v) => typeof v === "number"))
    json.type = "number";
  if (values.every((v) => typeof v === "string"))
    json.type = "string";
  json.enum = values;
};
const customProcessor = (_schema, ctx2, _json, _params) => {
  if (ctx2.unrepresentable === "throw") {
    throw new Error("Custom types cannot be represented in JSON Schema");
  }
};
const transformProcessor = (_schema, ctx2, _json, _params) => {
  if (ctx2.unrepresentable === "throw") {
    throw new Error("Transforms cannot be represented in JSON Schema");
  }
};
const arrayProcessor = (schema, ctx2, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  const { minimum, maximum } = schema._zod.bag;
  if (typeof minimum === "number")
    json.minItems = minimum;
  if (typeof maximum === "number")
    json.maxItems = maximum;
  json.type = "array";
  json.items = process(def.element, ctx2, {
    ...params,
    path: [...params.path, "items"]
  });
};
const objectProcessor = (schema, ctx2, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  json.type = "object";
  json.properties = {};
  const shape = def.shape;
  for (const key in shape) {
    json.properties[key] = process(shape[key], ctx2, {
      ...params,
      path: [...params.path, "properties", key]
    });
  }
  const allKeys = new Set(Object.keys(shape));
  const requiredKeys = new Set([...allKeys].filter((key) => {
    const v = def.shape[key]._zod;
    if (ctx2.io === "input") {
      return v.optin === void 0;
    } else {
      return v.optout === void 0;
    }
  }));
  if (requiredKeys.size > 0) {
    json.required = Array.from(requiredKeys);
  }
  if (def.catchall?._zod.def.type === "never") {
    json.additionalProperties = false;
  } else if (!def.catchall) {
    if (ctx2.io === "output")
      json.additionalProperties = false;
  } else if (def.catchall) {
    json.additionalProperties = process(def.catchall, ctx2, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
};
const unionProcessor = (schema, ctx2, json, params) => {
  const def = schema._zod.def;
  const isExclusive = def.inclusive === false;
  const options = def.options.map((x, i) => process(x, ctx2, {
    ...params,
    path: [...params.path, isExclusive ? "oneOf" : "anyOf", i]
  }));
  if (isExclusive) {
    json.oneOf = options;
  } else {
    json.anyOf = options;
  }
};
const intersectionProcessor = (schema, ctx2, json, params) => {
  const def = schema._zod.def;
  const a = process(def.left, ctx2, {
    ...params,
    path: [...params.path, "allOf", 0]
  });
  const b = process(def.right, ctx2, {
    ...params,
    path: [...params.path, "allOf", 1]
  });
  const isSimpleIntersection = (val) => "allOf" in val && Object.keys(val).length === 1;
  const allOf = [
    ...isSimpleIntersection(a) ? a.allOf : [a],
    ...isSimpleIntersection(b) ? b.allOf : [b]
  ];
  json.allOf = allOf;
};
const nullableProcessor = (schema, ctx2, json, params) => {
  const def = schema._zod.def;
  const inner = process(def.innerType, ctx2, params);
  const seen = ctx2.seen.get(schema);
  if (ctx2.target === "openapi-3.0") {
    seen.ref = def.innerType;
    json.nullable = true;
  } else {
    json.anyOf = [inner, { type: "null" }];
  }
};
const nonoptionalProcessor = (schema, ctx2, _json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx2, params);
  const seen = ctx2.seen.get(schema);
  seen.ref = def.innerType;
};
const defaultProcessor = (schema, ctx2, json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx2, params);
  const seen = ctx2.seen.get(schema);
  seen.ref = def.innerType;
  json.default = JSON.parse(JSON.stringify(def.defaultValue));
};
const prefaultProcessor = (schema, ctx2, json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx2, params);
  const seen = ctx2.seen.get(schema);
  seen.ref = def.innerType;
  if (ctx2.io === "input")
    json._prefault = JSON.parse(JSON.stringify(def.defaultValue));
};
const catchProcessor = (schema, ctx2, json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx2, params);
  const seen = ctx2.seen.get(schema);
  seen.ref = def.innerType;
  let catchValue;
  try {
    catchValue = def.catchValue(void 0);
  } catch {
    throw new Error("Dynamic catch values are not supported in JSON Schema");
  }
  json.default = catchValue;
};
const pipeProcessor = (schema, ctx2, _json, params) => {
  const def = schema._zod.def;
  const inIsTransform = def.in._zod.traits.has("$ZodTransform");
  const innerType = ctx2.io === "input" ? inIsTransform ? def.out : def.in : def.out;
  process(innerType, ctx2, params);
  const seen = ctx2.seen.get(schema);
  seen.ref = innerType;
};
const readonlyProcessor = (schema, ctx2, json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx2, params);
  const seen = ctx2.seen.get(schema);
  seen.ref = def.innerType;
  json.readOnly = true;
};
const optionalProcessor = (schema, ctx2, _json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx2, params);
  const seen = ctx2.seen.get(schema);
  seen.ref = def.innerType;
};
const ZodISODateTime = /* @__PURE__ */ $constructor("ZodISODateTime", (inst, def) => {
  $ZodISODateTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function datetime(params) {
  return /* @__PURE__ */ _isoDateTime(ZodISODateTime, params);
}
const ZodISODate = /* @__PURE__ */ $constructor("ZodISODate", (inst, def) => {
  $ZodISODate.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function date(params) {
  return /* @__PURE__ */ _isoDate(ZodISODate, params);
}
const ZodISOTime = /* @__PURE__ */ $constructor("ZodISOTime", (inst, def) => {
  $ZodISOTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function time(params) {
  return /* @__PURE__ */ _isoTime(ZodISOTime, params);
}
const ZodISODuration = /* @__PURE__ */ $constructor("ZodISODuration", (inst, def) => {
  $ZodISODuration.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function duration(params) {
  return /* @__PURE__ */ _isoDuration(ZodISODuration, params);
}
const initializer = (inst, issues) => {
  $ZodError.init(inst, issues);
  inst.name = "ZodError";
  Object.defineProperties(inst, {
    format: {
      value: (mapper) => formatError(inst, mapper)
      // enumerable: false,
    },
    flatten: {
      value: (mapper) => flattenError(inst, mapper)
      // enumerable: false,
    },
    addIssue: {
      value: (issue2) => {
        inst.issues.push(issue2);
        inst.message = JSON.stringify(inst.issues, jsonStringifyReplacer, 2);
      }
      // enumerable: false,
    },
    addIssues: {
      value: (issues2) => {
        inst.issues.push(...issues2);
        inst.message = JSON.stringify(inst.issues, jsonStringifyReplacer, 2);
      }
      // enumerable: false,
    },
    isEmpty: {
      get() {
        return inst.issues.length === 0;
      }
      // enumerable: false,
    }
  });
};
const ZodRealError = /* @__PURE__ */ $constructor("ZodError", initializer, {
  Parent: Error
});
const parse = /* @__PURE__ */ _parse(ZodRealError);
const parseAsync = /* @__PURE__ */ _parseAsync(ZodRealError);
const safeParse = /* @__PURE__ */ _safeParse(ZodRealError);
const safeParseAsync = /* @__PURE__ */ _safeParseAsync(ZodRealError);
const encode = /* @__PURE__ */ _encode(ZodRealError);
const decode = /* @__PURE__ */ _decode(ZodRealError);
const encodeAsync = /* @__PURE__ */ _encodeAsync(ZodRealError);
const decodeAsync = /* @__PURE__ */ _decodeAsync(ZodRealError);
const safeEncode = /* @__PURE__ */ _safeEncode(ZodRealError);
const safeDecode = /* @__PURE__ */ _safeDecode(ZodRealError);
const safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
const safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);
const _installedGroups = /* @__PURE__ */ new WeakMap();
function _installLazyMethods(inst, group, methods) {
  const proto = Object.getPrototypeOf(inst);
  let installed = _installedGroups.get(proto);
  if (!installed) {
    installed = /* @__PURE__ */ new Set();
    _installedGroups.set(proto, installed);
  }
  if (installed.has(group))
    return;
  installed.add(group);
  for (const key in methods) {
    const fn = methods[key];
    Object.defineProperty(proto, key, {
      configurable: true,
      enumerable: false,
      get() {
        const bound = fn.bind(this);
        Object.defineProperty(this, key, {
          configurable: true,
          writable: true,
          enumerable: true,
          value: bound
        });
        return bound;
      },
      set(v) {
        Object.defineProperty(this, key, {
          configurable: true,
          writable: true,
          enumerable: true,
          value: v
        });
      }
    });
  }
}
const ZodType = /* @__PURE__ */ $constructor("ZodType", (inst, def) => {
  $ZodType.init(inst, def);
  Object.assign(inst["~standard"], {
    jsonSchema: {
      input: createStandardJSONSchemaMethod(inst, "input"),
      output: createStandardJSONSchemaMethod(inst, "output")
    }
  });
  inst.toJSONSchema = createToJSONSchemaMethod(inst, {});
  inst.def = def;
  inst.type = def.type;
  Object.defineProperty(inst, "_def", { value: def });
  inst.parse = (data, params) => parse(inst, data, params, { callee: inst.parse });
  inst.safeParse = (data, params) => safeParse(inst, data, params);
  inst.parseAsync = async (data, params) => parseAsync(inst, data, params, { callee: inst.parseAsync });
  inst.safeParseAsync = async (data, params) => safeParseAsync(inst, data, params);
  inst.spa = inst.safeParseAsync;
  inst.encode = (data, params) => encode(inst, data, params);
  inst.decode = (data, params) => decode(inst, data, params);
  inst.encodeAsync = async (data, params) => encodeAsync(inst, data, params);
  inst.decodeAsync = async (data, params) => decodeAsync(inst, data, params);
  inst.safeEncode = (data, params) => safeEncode(inst, data, params);
  inst.safeDecode = (data, params) => safeDecode(inst, data, params);
  inst.safeEncodeAsync = async (data, params) => safeEncodeAsync(inst, data, params);
  inst.safeDecodeAsync = async (data, params) => safeDecodeAsync(inst, data, params);
  _installLazyMethods(inst, "ZodType", {
    check(...chks) {
      const def2 = this.def;
      return this.clone(mergeDefs(def2, {
        checks: [
          ...def2.checks ?? [],
          ...chks.map((ch) => typeof ch === "function" ? { _zod: { check: ch, def: { check: "custom" }, onattach: [] } } : ch)
        ]
      }), { parent: true });
    },
    with(...chks) {
      return this.check(...chks);
    },
    clone(def2, params) {
      return clone(this, def2, params);
    },
    brand() {
      return this;
    },
    register(reg, meta) {
      reg.add(this, meta);
      return this;
    },
    refine(check, params) {
      return this.check(refine(check, params));
    },
    superRefine(refinement, params) {
      return this.check(superRefine(refinement, params));
    },
    overwrite(fn) {
      return this.check(/* @__PURE__ */ _overwrite(fn));
    },
    optional() {
      return optional(this);
    },
    exactOptional() {
      return exactOptional(this);
    },
    nullable() {
      return nullable(this);
    },
    nullish() {
      return optional(nullable(this));
    },
    nonoptional(params) {
      return nonoptional(this, params);
    },
    array() {
      return array(this);
    },
    or(arg) {
      return union([this, arg]);
    },
    and(arg) {
      return intersection(this, arg);
    },
    transform(tx) {
      return pipe(this, transform(tx));
    },
    default(d) {
      return _default(this, d);
    },
    prefault(d) {
      return prefault(this, d);
    },
    catch(params) {
      return _catch(this, params);
    },
    pipe(target) {
      return pipe(this, target);
    },
    readonly() {
      return readonly(this);
    },
    describe(description) {
      const cl = this.clone();
      globalRegistry.add(cl, { description });
      return cl;
    },
    meta(...args) {
      if (args.length === 0)
        return globalRegistry.get(this);
      const cl = this.clone();
      globalRegistry.add(cl, args[0]);
      return cl;
    },
    isOptional() {
      return this.safeParse(void 0).success;
    },
    isNullable() {
      return this.safeParse(null).success;
    },
    apply(fn) {
      return fn(this);
    }
  });
  Object.defineProperty(inst, "description", {
    get() {
      return globalRegistry.get(inst)?.description;
    },
    configurable: true
  });
  return inst;
});
const _ZodString = /* @__PURE__ */ $constructor("_ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => stringProcessor(inst, ctx2, json);
  const bag = inst._zod.bag;
  inst.format = bag.format ?? null;
  inst.minLength = bag.minimum ?? null;
  inst.maxLength = bag.maximum ?? null;
  _installLazyMethods(inst, "_ZodString", {
    regex(...args) {
      return this.check(/* @__PURE__ */ _regex(...args));
    },
    includes(...args) {
      return this.check(/* @__PURE__ */ _includes(...args));
    },
    startsWith(...args) {
      return this.check(/* @__PURE__ */ _startsWith(...args));
    },
    endsWith(...args) {
      return this.check(/* @__PURE__ */ _endsWith(...args));
    },
    min(...args) {
      return this.check(/* @__PURE__ */ _minLength(...args));
    },
    max(...args) {
      return this.check(/* @__PURE__ */ _maxLength(...args));
    },
    length(...args) {
      return this.check(/* @__PURE__ */ _length(...args));
    },
    nonempty(...args) {
      return this.check(/* @__PURE__ */ _minLength(1, ...args));
    },
    lowercase(params) {
      return this.check(/* @__PURE__ */ _lowercase(params));
    },
    uppercase(params) {
      return this.check(/* @__PURE__ */ _uppercase(params));
    },
    trim() {
      return this.check(/* @__PURE__ */ _trim());
    },
    normalize(...args) {
      return this.check(/* @__PURE__ */ _normalize(...args));
    },
    toLowerCase() {
      return this.check(/* @__PURE__ */ _toLowerCase());
    },
    toUpperCase() {
      return this.check(/* @__PURE__ */ _toUpperCase());
    },
    slugify() {
      return this.check(/* @__PURE__ */ _slugify());
    }
  });
});
const ZodString = /* @__PURE__ */ $constructor("ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  _ZodString.init(inst, def);
  inst.email = (params) => inst.check(/* @__PURE__ */ _email(ZodEmail, params));
  inst.url = (params) => inst.check(/* @__PURE__ */ _url(ZodURL, params));
  inst.jwt = (params) => inst.check(/* @__PURE__ */ _jwt(ZodJWT, params));
  inst.emoji = (params) => inst.check(/* @__PURE__ */ _emoji(ZodEmoji, params));
  inst.guid = (params) => inst.check(/* @__PURE__ */ _guid(ZodGUID, params));
  inst.uuid = (params) => inst.check(/* @__PURE__ */ _uuid(ZodUUID, params));
  inst.uuidv4 = (params) => inst.check(/* @__PURE__ */ _uuidv4(ZodUUID, params));
  inst.uuidv6 = (params) => inst.check(/* @__PURE__ */ _uuidv6(ZodUUID, params));
  inst.uuidv7 = (params) => inst.check(/* @__PURE__ */ _uuidv7(ZodUUID, params));
  inst.nanoid = (params) => inst.check(/* @__PURE__ */ _nanoid(ZodNanoID, params));
  inst.guid = (params) => inst.check(/* @__PURE__ */ _guid(ZodGUID, params));
  inst.cuid = (params) => inst.check(/* @__PURE__ */ _cuid(ZodCUID, params));
  inst.cuid2 = (params) => inst.check(/* @__PURE__ */ _cuid2(ZodCUID2, params));
  inst.ulid = (params) => inst.check(/* @__PURE__ */ _ulid(ZodULID, params));
  inst.base64 = (params) => inst.check(/* @__PURE__ */ _base64(ZodBase64, params));
  inst.base64url = (params) => inst.check(/* @__PURE__ */ _base64url(ZodBase64URL, params));
  inst.xid = (params) => inst.check(/* @__PURE__ */ _xid(ZodXID, params));
  inst.ksuid = (params) => inst.check(/* @__PURE__ */ _ksuid(ZodKSUID, params));
  inst.ipv4 = (params) => inst.check(/* @__PURE__ */ _ipv4(ZodIPv4, params));
  inst.ipv6 = (params) => inst.check(/* @__PURE__ */ _ipv6(ZodIPv6, params));
  inst.cidrv4 = (params) => inst.check(/* @__PURE__ */ _cidrv4(ZodCIDRv4, params));
  inst.cidrv6 = (params) => inst.check(/* @__PURE__ */ _cidrv6(ZodCIDRv6, params));
  inst.e164 = (params) => inst.check(/* @__PURE__ */ _e164(ZodE164, params));
  inst.datetime = (params) => inst.check(datetime(params));
  inst.date = (params) => inst.check(date(params));
  inst.time = (params) => inst.check(time(params));
  inst.duration = (params) => inst.check(duration(params));
});
function string(params) {
  return /* @__PURE__ */ _string(ZodString, params);
}
const ZodStringFormat = /* @__PURE__ */ $constructor("ZodStringFormat", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  _ZodString.init(inst, def);
});
const ZodEmail = /* @__PURE__ */ $constructor("ZodEmail", (inst, def) => {
  $ZodEmail.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodGUID = /* @__PURE__ */ $constructor("ZodGUID", (inst, def) => {
  $ZodGUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodUUID = /* @__PURE__ */ $constructor("ZodUUID", (inst, def) => {
  $ZodUUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodURL = /* @__PURE__ */ $constructor("ZodURL", (inst, def) => {
  $ZodURL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodEmoji = /* @__PURE__ */ $constructor("ZodEmoji", (inst, def) => {
  $ZodEmoji.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodNanoID = /* @__PURE__ */ $constructor("ZodNanoID", (inst, def) => {
  $ZodNanoID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodCUID = /* @__PURE__ */ $constructor("ZodCUID", (inst, def) => {
  $ZodCUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodCUID2 = /* @__PURE__ */ $constructor("ZodCUID2", (inst, def) => {
  $ZodCUID2.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodULID = /* @__PURE__ */ $constructor("ZodULID", (inst, def) => {
  $ZodULID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodXID = /* @__PURE__ */ $constructor("ZodXID", (inst, def) => {
  $ZodXID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodKSUID = /* @__PURE__ */ $constructor("ZodKSUID", (inst, def) => {
  $ZodKSUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodIPv4 = /* @__PURE__ */ $constructor("ZodIPv4", (inst, def) => {
  $ZodIPv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodIPv6 = /* @__PURE__ */ $constructor("ZodIPv6", (inst, def) => {
  $ZodIPv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodCIDRv4 = /* @__PURE__ */ $constructor("ZodCIDRv4", (inst, def) => {
  $ZodCIDRv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodCIDRv6 = /* @__PURE__ */ $constructor("ZodCIDRv6", (inst, def) => {
  $ZodCIDRv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodBase64 = /* @__PURE__ */ $constructor("ZodBase64", (inst, def) => {
  $ZodBase64.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodBase64URL = /* @__PURE__ */ $constructor("ZodBase64URL", (inst, def) => {
  $ZodBase64URL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodE164 = /* @__PURE__ */ $constructor("ZodE164", (inst, def) => {
  $ZodE164.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodJWT = /* @__PURE__ */ $constructor("ZodJWT", (inst, def) => {
  $ZodJWT.init(inst, def);
  ZodStringFormat.init(inst, def);
});
const ZodNumber = /* @__PURE__ */ $constructor("ZodNumber", (inst, def) => {
  $ZodNumber.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => numberProcessor(inst, ctx2, json);
  _installLazyMethods(inst, "ZodNumber", {
    gt(value, params) {
      return this.check(/* @__PURE__ */ _gt(value, params));
    },
    gte(value, params) {
      return this.check(/* @__PURE__ */ _gte(value, params));
    },
    min(value, params) {
      return this.check(/* @__PURE__ */ _gte(value, params));
    },
    lt(value, params) {
      return this.check(/* @__PURE__ */ _lt(value, params));
    },
    lte(value, params) {
      return this.check(/* @__PURE__ */ _lte(value, params));
    },
    max(value, params) {
      return this.check(/* @__PURE__ */ _lte(value, params));
    },
    int(params) {
      return this.check(int(params));
    },
    safe(params) {
      return this.check(int(params));
    },
    positive(params) {
      return this.check(/* @__PURE__ */ _gt(0, params));
    },
    nonnegative(params) {
      return this.check(/* @__PURE__ */ _gte(0, params));
    },
    negative(params) {
      return this.check(/* @__PURE__ */ _lt(0, params));
    },
    nonpositive(params) {
      return this.check(/* @__PURE__ */ _lte(0, params));
    },
    multipleOf(value, params) {
      return this.check(/* @__PURE__ */ _multipleOf(value, params));
    },
    step(value, params) {
      return this.check(/* @__PURE__ */ _multipleOf(value, params));
    },
    finite() {
      return this;
    }
  });
  const bag = inst._zod.bag;
  inst.minValue = Math.max(bag.minimum ?? Number.NEGATIVE_INFINITY, bag.exclusiveMinimum ?? Number.NEGATIVE_INFINITY) ?? null;
  inst.maxValue = Math.min(bag.maximum ?? Number.POSITIVE_INFINITY, bag.exclusiveMaximum ?? Number.POSITIVE_INFINITY) ?? null;
  inst.isInt = (bag.format ?? "").includes("int") || Number.isSafeInteger(bag.multipleOf ?? 0.5);
  inst.isFinite = true;
  inst.format = bag.format ?? null;
});
function number(params) {
  return /* @__PURE__ */ _number(ZodNumber, params);
}
const ZodNumberFormat = /* @__PURE__ */ $constructor("ZodNumberFormat", (inst, def) => {
  $ZodNumberFormat.init(inst, def);
  ZodNumber.init(inst, def);
});
function int(params) {
  return /* @__PURE__ */ _int(ZodNumberFormat, params);
}
const ZodBoolean = /* @__PURE__ */ $constructor("ZodBoolean", (inst, def) => {
  $ZodBoolean.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => booleanProcessor(inst, ctx2, json);
});
function boolean(params) {
  return /* @__PURE__ */ _boolean(ZodBoolean, params);
}
const ZodUnknown = /* @__PURE__ */ $constructor("ZodUnknown", (inst, def) => {
  $ZodUnknown.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => unknownProcessor();
});
function unknown() {
  return /* @__PURE__ */ _unknown(ZodUnknown);
}
const ZodNever = /* @__PURE__ */ $constructor("ZodNever", (inst, def) => {
  $ZodNever.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => neverProcessor(inst, ctx2, json);
});
function never(params) {
  return /* @__PURE__ */ _never(ZodNever, params);
}
const ZodArray = /* @__PURE__ */ $constructor("ZodArray", (inst, def) => {
  $ZodArray.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => arrayProcessor(inst, ctx2, json, params);
  inst.element = def.element;
  _installLazyMethods(inst, "ZodArray", {
    min(n, params) {
      return this.check(/* @__PURE__ */ _minLength(n, params));
    },
    nonempty(params) {
      return this.check(/* @__PURE__ */ _minLength(1, params));
    },
    max(n, params) {
      return this.check(/* @__PURE__ */ _maxLength(n, params));
    },
    length(n, params) {
      return this.check(/* @__PURE__ */ _length(n, params));
    },
    unwrap() {
      return this.element;
    }
  });
});
function array(element, params) {
  return /* @__PURE__ */ _array(ZodArray, element, params);
}
const ZodObject = /* @__PURE__ */ $constructor("ZodObject", (inst, def) => {
  $ZodObjectJIT.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => objectProcessor(inst, ctx2, json, params);
  defineLazy(inst, "shape", () => {
    return def.shape;
  });
  _installLazyMethods(inst, "ZodObject", {
    keyof() {
      return _enum(Object.keys(this._zod.def.shape));
    },
    catchall(catchall) {
      return this.clone({ ...this._zod.def, catchall });
    },
    passthrough() {
      return this.clone({ ...this._zod.def, catchall: unknown() });
    },
    loose() {
      return this.clone({ ...this._zod.def, catchall: unknown() });
    },
    strict() {
      return this.clone({ ...this._zod.def, catchall: never() });
    },
    strip() {
      return this.clone({ ...this._zod.def, catchall: void 0 });
    },
    extend(incoming) {
      return extend(this, incoming);
    },
    safeExtend(incoming) {
      return safeExtend(this, incoming);
    },
    merge(other) {
      return merge(this, other);
    },
    pick(mask) {
      return pick(this, mask);
    },
    omit(mask) {
      return omit(this, mask);
    },
    partial(...args) {
      return partial(ZodOptional, this, args[0]);
    },
    required(...args) {
      return required(ZodNonOptional, this, args[0]);
    }
  });
});
function object(shape, params) {
  const def = {
    type: "object",
    shape: shape ?? {},
    ...normalizeParams(params)
  };
  return new ZodObject(def);
}
const ZodUnion = /* @__PURE__ */ $constructor("ZodUnion", (inst, def) => {
  $ZodUnion.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => unionProcessor(inst, ctx2, json, params);
  inst.options = def.options;
});
function union(options, params) {
  return new ZodUnion({
    type: "union",
    options,
    ...normalizeParams(params)
  });
}
const ZodIntersection = /* @__PURE__ */ $constructor("ZodIntersection", (inst, def) => {
  $ZodIntersection.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => intersectionProcessor(inst, ctx2, json, params);
});
function intersection(left, right) {
  return new ZodIntersection({
    type: "intersection",
    left,
    right
  });
}
const ZodEnum = /* @__PURE__ */ $constructor("ZodEnum", (inst, def) => {
  $ZodEnum.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => enumProcessor(inst, ctx2, json);
  inst.enum = def.entries;
  inst.options = Object.values(def.entries);
  const keys = new Set(Object.keys(def.entries));
  inst.extract = (values, params) => {
    const newEntries = {};
    for (const value of values) {
      if (keys.has(value)) {
        newEntries[value] = def.entries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
  inst.exclude = (values, params) => {
    const newEntries = { ...def.entries };
    for (const value of values) {
      if (keys.has(value)) {
        delete newEntries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
});
function _enum(values, params) {
  const entries = Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values;
  return new ZodEnum({
    type: "enum",
    entries,
    ...normalizeParams(params)
  });
}
const ZodTransform = /* @__PURE__ */ $constructor("ZodTransform", (inst, def) => {
  $ZodTransform.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => transformProcessor(inst, ctx2);
  inst._zod.parse = (payload, _ctx) => {
    if (_ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    payload.addIssue = (issue$1) => {
      if (typeof issue$1 === "string") {
        payload.issues.push(issue(issue$1, payload.value, def));
      } else {
        const _issue = issue$1;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        _issue.input ?? (_issue.input = payload.value);
        _issue.inst ?? (_issue.inst = inst);
        payload.issues.push(issue(_issue));
      }
    };
    const output = def.transform(payload.value, payload);
    if (output instanceof Promise) {
      return output.then((output2) => {
        payload.value = output2;
        payload.fallback = true;
        return payload;
      });
    }
    payload.value = output;
    payload.fallback = true;
    return payload;
  };
});
function transform(fn) {
  return new ZodTransform({
    type: "transform",
    transform: fn
  });
}
const ZodOptional = /* @__PURE__ */ $constructor("ZodOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => optionalProcessor(inst, ctx2, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
  return new ZodOptional({
    type: "optional",
    innerType
  });
}
const ZodExactOptional = /* @__PURE__ */ $constructor("ZodExactOptional", (inst, def) => {
  $ZodExactOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => optionalProcessor(inst, ctx2, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
  return new ZodExactOptional({
    type: "optional",
    innerType
  });
}
const ZodNullable = /* @__PURE__ */ $constructor("ZodNullable", (inst, def) => {
  $ZodNullable.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => nullableProcessor(inst, ctx2, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
  return new ZodNullable({
    type: "nullable",
    innerType
  });
}
const ZodDefault = /* @__PURE__ */ $constructor("ZodDefault", (inst, def) => {
  $ZodDefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => defaultProcessor(inst, ctx2, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeDefault = inst.unwrap;
});
function _default(innerType, defaultValue) {
  return new ZodDefault({
    type: "default",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
const ZodPrefault = /* @__PURE__ */ $constructor("ZodPrefault", (inst, def) => {
  $ZodPrefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => prefaultProcessor(inst, ctx2, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
  return new ZodPrefault({
    type: "prefault",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
const ZodNonOptional = /* @__PURE__ */ $constructor("ZodNonOptional", (inst, def) => {
  $ZodNonOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => nonoptionalProcessor(inst, ctx2, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
  return new ZodNonOptional({
    type: "nonoptional",
    innerType,
    ...normalizeParams(params)
  });
}
const ZodCatch = /* @__PURE__ */ $constructor("ZodCatch", (inst, def) => {
  $ZodCatch.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => catchProcessor(inst, ctx2, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeCatch = inst.unwrap;
});
function _catch(innerType, catchValue) {
  return new ZodCatch({
    type: "catch",
    innerType,
    catchValue: typeof catchValue === "function" ? catchValue : () => catchValue
  });
}
const ZodPipe = /* @__PURE__ */ $constructor("ZodPipe", (inst, def) => {
  $ZodPipe.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => pipeProcessor(inst, ctx2, json, params);
  inst.in = def.in;
  inst.out = def.out;
});
function pipe(in_, out) {
  return new ZodPipe({
    type: "pipe",
    in: in_,
    out
    // ...util.normalizeParams(params),
  });
}
const ZodReadonly = /* @__PURE__ */ $constructor("ZodReadonly", (inst, def) => {
  $ZodReadonly.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => readonlyProcessor(inst, ctx2, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
  return new ZodReadonly({
    type: "readonly",
    innerType
  });
}
const ZodCustom = /* @__PURE__ */ $constructor("ZodCustom", (inst, def) => {
  $ZodCustom.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx2, json, params) => customProcessor(inst, ctx2);
});
function refine(fn, _params = {}) {
  return /* @__PURE__ */ _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
  return /* @__PURE__ */ _superRefine(fn, params);
}
const estimateTokens = (text) => Math.round(text.length / 4);
function redundancyGroups(lines, threshold = 0.5, stripTokens = []) {
  const strip = new Set(stripTokens.map((t) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean));
  const comparable = lines.map((l) => l.toLowerCase().replace(/\[[^\]]*\]/g, " ").split(/\s+/).filter((w) => w && !strip.has(w.replace(/[^\p{L}\p{N}]/gu, ""))).join(" "));
  const groups = [];
  for (let i = 0; i < lines.length; i++) {
    const home = groups.find((g) => jaccardSimilarity(comparable[g[0]], comparable[i]) >= threshold);
    if (home) home.push(i);
    else groups.push([i]);
  }
  return groups.filter((g) => g.length > 1).map((g) => g.map((i) => lines[i]));
}
function validateCompaction(oldChronicle, newChronicle) {
  if (newChronicle.length === 0) return { ok: false, reason: "empty result" };
  if (newChronicle.length >= oldChronicle.length) return { ok: false, reason: "did not shrink" };
  const oldChars = oldChronicle.join("\n").length;
  const newChars = newChronicle.join("\n").length;
  if (newChars >= oldChars) return { ok: false, reason: "longer than original" };
  if (newChars < oldChars * 0.1) return { ok: false, reason: "suspiciously aggressive (<10% of original)" };
  return { ok: true };
}
const COMPACTION_RULES = `You compress the chronicle of a roleplay lorebook entry. The chronicle is a list of timestamped fact lines about ONE entity.

RULES
1. Preserve every unique fact. Merge lines that restate the same fact; drop nothing that adds information.
2. Keep the line format: each output line is "[time] fact". When merging lines from different times, keep the earliest time or use a range like "[t1 – t2]".
3. NEAR-DUPLICATE GROUPS below were detected mechanically — each group should usually become one line. Lines not listed in any group are more likely unique; keep their content.
4. Target 30–60% of the original line count. Concise, past tense, no commentary.
5. Do not invent, embellish, or reinterpret. When unsure whether two lines are the same fact, keep both.`;
const COMPACTION_JSON_SCHEMA = {
  type: "object",
  properties: { chronicle: { type: "array", items: { type: "string" } } },
  required: ["chronicle"],
  additionalProperties: false
};
const CompactionResponseSchema = object({ chronicle: array(string()) });
function buildCompactionUserText(label, chronicle) {
  const groups = redundancyGroups(chronicle, 0.5, label.split(/\s+/));
  const parts = [`ENTITY: ${label}`, `CHRONICLE (${chronicle.length} lines):`, chronicle.join("\n")];
  if (groups.length) {
    parts.push(`NEAR-DUPLICATE GROUPS (detected mechanically; merge each into one line):`);
    parts.push(groups.map((g, i) => `${i + 1}. ${g.map((l) => JSON.stringify(l)).join(" / ")}`).join("\n"));
  }
  return parts.join("\n\n");
}
function compactIsFresh(proposal, entity) {
  if (!entity || entity.state !== "promoted" || !entity.projHash) return false;
  return proposal.basisHash === entity.projHash;
}
async function runCompaction(journal) {
  const mode = getMode();
  if (mode !== "on") {
    journal.record("guard_blocked", { guard: "chat_mode", mode, stage: "compact" });
    return `blocked: mode is ${mode}`;
  }
  const settings = getSettings();
  if (!settings.extraction.profileId) return "no connection profile set — /ow-profile <name>";
  const binding = getBinding();
  const ledger2 = binding?.worldId ? await loadLedger(binding.worldId) : null;
  if (!ledger2) return "no world bound to this chat";
  const prefix = settings.worlds[ledger2.worldId]?.prefix;
  if (!prefix) return "world missing from index";
  const flagged = [];
  const bookCache = /* @__PURE__ */ new Map();
  for (const entity of Object.values(ledger2.registry)) {
    if (entity.state !== "promoted" || !entity.entryRef) continue;
    const already = ledger2.inbox.some((p) => p.kind === "compact" && p.status === "pending" && p.entityId === entity.id && compactIsFresh(p, entity));
    if (already) continue;
    const book = bookNameFor(prefix, entity.entryRef.kind);
    if (!bookCache.has(book)) bookCache.set(book, await loadBook(book));
    const content = bookCache.get(book)?.entries?.[String(entity.entryRef.uid)]?.content;
    if (typeof content !== "string") continue;
    const tokens = estimateTokens(content);
    if (tokens > settings.compaction.tokenThreshold) flagged.push({ entity, content, tokens });
  }
  flagged.sort((a, b) => b.tokens - a.tokens);
  const targets = flagged.slice(0, settings.compaction.maxPerRun);
  journal.record("compact_scan", { flagged: flagged.length, targeting: targets.length });
  if (!targets.length) return `nothing to compact (threshold ~${settings.compaction.tokenThreshold} tokens)`;
  let proposed = 0;
  for (const { entity, content, tokens } of targets) {
    const { chronicle } = parseContent(content);
    const user = buildCompactionUserText(entity.canonical, chronicle);
    let result = null;
    try {
      const raw = await sendCompletion(
        settings.extraction.profileId,
        [{ role: "system", content: COMPACTION_RULES }, { role: "user", content: user }],
        4096,
        { json_schema: { name: "compaction", strict: true, value: COMPACTION_JSON_SCHEMA } }
      );
      result = typeof raw === "object" ? CompactionResponseSchema.parse(raw) : CompactionResponseSchema.parse(JSON.parse(String(raw).trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "")));
    } catch (e) {
      journal.record("compact_llm_failed", { entityId: entity.id, error: String(e?.message ?? e).slice(0, 160) });
      continue;
    }
    const verdict = validateCompaction(chronicle, result.chronicle);
    if (!verdict.ok) {
      journal.record("compact_rejected_output", { entityId: entity.id, reason: verdict.reason });
      continue;
    }
    ledger2.inbox.push({
      pid: proposalId(),
      kind: "compact",
      entityId: entity.id,
      status: "pending",
      evidence: [],
      trigger: null,
      payload: {
        kind: entity.entryRef.kind,
        uid: entity.entryRef.uid,
        label: entity.canonical,
        keys: [],
        core: {},
        // compact NEVER touches core — the fold enforces it (§11)
        chronicle: result.chronicle
      },
      decidedAt: null,
      decidedPayload: null,
      basisHash: contentHash(content)
    });
    proposed++;
    journal.record("compact_proposed", { entityId: entity.id, from: chronicle.length, to: result.chronicle.length, tokens });
    debug("compact proposed", { entity: entity.canonical, from: chronicle.length, to: result.chronicle.length });
  }
  const save = await saveLedger(ledger2);
  if (!save.ok) return "⚠ compaction ran but the ledger save failed (§13.3)";
  return `${proposed} compact proposal(s) filed (${flagged.length} entries over threshold) — review in /ow-inbox`;
}
const PRONOUNS = /* @__PURE__ */ new Set(["he", "she", "they", "you", "it", "him", "her", "his", "hers", "them", "i", "me", "we", "us"]);
const normalize = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
function postprocessEntities(response, playerNames2) {
  const playerSet = new Set(playerNames2.map(normalize).filter(Boolean));
  const out = [];
  const byName = /* @__PURE__ */ new Map();
  for (const raw of response.entities) {
    const name = raw.name.trim();
    if (!name) continue;
    if (playerSet.has(normalize(name))) continue;
    const aliases = raw.aliases.map((a) => a.trim()).filter((a) => a && !PRONOUNS.has(normalize(a)) && normalize(a) !== normalize(name) && !playerSet.has(normalize(a))).slice(0, 8);
    const entity = {
      kind: raw.kind,
      name,
      aliases,
      salience: raw.salience,
      facts: raw.facts.map((f) => f.trim()).filter(Boolean).slice(0, 12),
      relations: raw.relations.filter((r) => r.to.trim() && r.type.trim()).slice(0, 8)
    };
    const key = normalize(name);
    let target = byName.get(key) ?? null;
    if (!target) {
      for (const existing of out) {
        if (existing.aliases.some((a) => normalize(a) === key) || entity.aliases.some((a) => normalize(a) === normalize(existing.name))) {
          target = existing;
          break;
        }
      }
    }
    if (target) {
      mergeInto(target, entity);
    } else {
      out.push(entity);
      byName.set(key, entity);
    }
  }
  return out;
}
const SALIENCE_RANK = { incidental: 0, notable: 1, central: 2 };
function mergeInto(target, extra) {
  const seen = /* @__PURE__ */ new Set([normalize(target.name), ...target.aliases.map(normalize)]);
  for (const a of [extra.name, ...extra.aliases]) {
    if (!seen.has(normalize(a))) {
      target.aliases.push(a);
      seen.add(normalize(a));
    }
  }
  const facts = new Set(target.facts.map(normalize));
  for (const f of extra.facts) if (!facts.has(normalize(f))) target.facts.push(f);
  if (SALIENCE_RANK[extra.salience] > SALIENCE_RANK[target.salience]) target.salience = extra.salience;
  target.relations.push(...extra.relations);
}
const EXTRACTION_RULES = `You are an entity extractor for a roleplay chat log. You will be given a TARGET message and a few CONTEXT messages that precede it.

Your job: identify durable narrative entities in the TARGET message — characters, locations, items, factions, and events — and report them as structured JSON.

RULES

1. Extract from the TARGET message only. CONTEXT exists solely to resolve names and pronouns.
2. Most messages introduce nothing worth recording. Returning an empty entities list is a normal, correct, and common output. Do not invent significance to have something to report.
3. Record only facts that are stated or directly shown in the TARGET message. Never infer backstory, motives, or relationships that the text does not establish. An entry with fewer, certain facts is better than one with plausible guesses.
4. Names: use the fullest form of the name available anywhere in TARGET or CONTEXT — and if the entity appears in KNOWN ENTITIES, use exactly that name. Put other referring expressions actually used in the text (nicknames, titles, descriptors, identifying labels like an apartment number) in aliases. Never list bare pronouns (he, she, they, you, it, him, her) as aliases — resolve them to the name and discard the pronoun.
5. Facts: short, one clause each, past tense, concrete. No flavor commentary.
6. Salience — assign per entity:
   - central: named, and acts or is acted upon in a way that changes state (speaks with intent, makes a decision, is the subject of the scene), and plausibly recurs.
   - notable: named, or specifically described with distinguishing detail, but passive in this message; or an unnamed entity clearly built to recur.
   - incidental: generic, unnamed, scenery, or one-off props. Use sparingly; when in doubt between omitting and incidental, omit.
7. The player character is NOT an entity. The PLAYER line names them — never create an entity for the player under any name, alias, or descriptor; resolve references to them and omit the entity. Record facts involving the player as relations on the OTHER entity.
8. Events are only entities when they are discrete, referable happenings (a fire, a betrayal, a festival) — not routine actions.
9. relations: only relationships the text establishes (owns, located_in, member_of, ally_of, enemy_of, family_of). Use the related entity's name as it appears.
10. when: if the TARGET message states or clearly implies an in-world time, record it as written; otherwise null.`;
const MAX_KNOWN_ENTITIES = 100;
function knownEntitiesBlock(ledger2) {
  if (!ledger2) return "";
  const lines = [];
  for (const e of Object.values(ledger2.registry)) {
    if (e.state === "merged" || e.state === "blacklisted") continue;
    const aka = e.aliases.length ? ` (aka ${e.aliases.join(", ")})` : "";
    lines.push(`- ${e.canonical}${aka} [${e.kind}]`);
    if (lines.length >= MAX_KNOWN_ENTITIES) break;
  }
  if (!lines.length) return "";
  return `KNOWN ENTITIES (reuse these exact names when they appear):
${lines.join("\n")}`;
}
function playerBlock(playerNames2) {
  const names = playerNames2.filter(Boolean);
  if (!names.length) return "";
  return `PLAYER: The player character is ${names.join(" / ")}. Never create an entity for them (rule 7).`;
}
const formatMessage = (m) => `[${m.name ?? "?"}]: ${m.mes}`;
function buildUserText(chat2, index, windowSize) {
  const from = Math.max(0, index - windowSize);
  const window = chat2.slice(from, index);
  const parts = [];
  if (window.length) {
    parts.push(`CONTEXT (for resolving names and pronouns only):
${window.map(formatMessage).join("\n\n")}`);
  }
  parts.push(`TARGET (extract entities from this message only):
${formatMessage(chat2[index])}`);
  return parts.join("\n\n");
}
function buildSystemPrompt(ledger2, playerNames2) {
  return [EXTRACTION_RULES, playerBlock(playerNames2), knownEntitiesBlock(ledger2)].filter(Boolean).join("\n\n");
}
const JSON_FALLBACK_INSTRUCTION = `Respond with ONLY a JSON object, no prose, no code fences, matching exactly:
{"when": string|null, "entities": [{"kind": "character|location|item|faction|event", "name": string, "aliases": string[], "salience": "incidental|notable|central", "facts": string[], "relations": [{"to": string, "type": string}]}]}`;
const PACKED_ADDENDUM = `PACKED REQUEST: this request contains SEVERAL target messages, each marked "=== TARGET <id> ===". Apply all rules to each target independently — extract each target's entities from that target message only; everything above a target (context and earlier targets) may resolve its names and pronouns. Return one results element per target carrying its exact id. Include EVERY target id exactly once, even when its entities list is empty.`;
function buildPackedSystemPrompt(ledger2, playerNames2) {
  return [EXTRACTION_RULES, PACKED_ADDENDUM, playerBlock(playerNames2), knownEntitiesBlock(ledger2)].filter(Boolean).join("\n\n");
}
function buildPackedUserText(chat2, indices, ids, windowSize) {
  const first = indices[0];
  const last = indices[indices.length - 1];
  const targetAt = /* @__PURE__ */ new Map();
  indices.forEach((idx, n) => targetAt.set(idx, ids[n]));
  const parts = [];
  const from = Math.max(0, first - windowSize);
  const lead = chat2.slice(from, first);
  if (lead.length) {
    parts.push(`CONTEXT (for resolving names and pronouns only):
${lead.map(formatMessage).join("\n\n")}`);
  }
  for (let i = first; i <= last; i++) {
    const message = chat2[i];
    if (!message) continue;
    const id = targetAt.get(i);
    parts.push(id ? `=== TARGET ${id} ===
${formatMessage(message)}` : `CONTEXT:
${formatMessage(message)}`);
  }
  return parts.join("\n\n");
}
const PACKED_JSON_FALLBACK_INSTRUCTION = `Respond with ONLY a JSON object, no prose, no code fences, matching exactly:
{"results": [{"id": string, "when": string|null, "entities": [{"kind": "character|location|item|faction|event", "name": string, "aliases": string[], "salience": "incidental|notable|central", "facts": string[], "relations": [{"to": string, "type": string}]}]}]}
One results element per TARGET, carrying that target's exact id.`;
const EntitiesSchema = array(object({
  kind: _enum(["character", "location", "item", "faction", "event"]),
  name: string().min(1),
  aliases: array(string()),
  salience: _enum(["incidental", "notable", "central"]),
  facts: array(string()),
  relations: array(object({ to: string(), type: string() }))
}));
const ExtractionResponseSchema = object({
  when: string().nullable(),
  entities: EntitiesSchema
});
const PackedExtractionResponseSchema = object({
  results: array(object({
    id: string(),
    when: string().nullable(),
    entities: EntitiesSchema
  }))
});
const EXTRACTION_JSON_SCHEMA = {
  type: "object",
  properties: {
    when: { type: ["string", "null"] },
    entities: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["character", "location", "item", "faction", "event"] },
          name: { type: "string" },
          aliases: { type: "array", items: { type: "string" } },
          salience: { type: "string", enum: ["incidental", "notable", "central"] },
          facts: { type: "array", items: { type: "string" } },
          relations: {
            type: "array",
            items: {
              type: "object",
              properties: { to: { type: "string" }, type: { type: "string" } },
              required: ["to", "type"],
              additionalProperties: false
            }
          }
        },
        required: ["kind", "name", "aliases", "salience", "facts", "relations"],
        additionalProperties: false
      }
    }
  },
  required: ["when", "entities"],
  additionalProperties: false
};
function parseExtractionResponse(raw) {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  return ExtractionResponseSchema.parse(JSON.parse(cleaned));
}
const PACKED_EXTRACTION_JSON_SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          when: EXTRACTION_JSON_SCHEMA.properties.when,
          entities: EXTRACTION_JSON_SCHEMA.properties.entities
        },
        required: ["id", "when", "entities"],
        additionalProperties: false
      }
    }
  },
  required: ["results"],
  additionalProperties: false
};
function parsePackedExtractionResponse(raw) {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  return PackedExtractionResponseSchema.parse(JSON.parse(cleaned));
}
function attributeResults(requestedIds, parsed) {
  const wanted = new Set(requestedIds);
  const byId = /* @__PURE__ */ new Map();
  const unknown2 = [];
  for (const result of parsed.results) {
    if (!wanted.has(result.id)) {
      unknown2.push(result.id);
      continue;
    }
    byId.set(result.id, { when: result.when, entities: result.entities });
  }
  const missing = requestedIds.filter((id) => !byId.has(id));
  return { byId, unknown: unknown2, missing };
}
async function extractMessage(chat2, index, settings, ledger2, journal) {
  const message = chat2[index];
  const owMsgId = ensureOwMsgId(message);
  const hash = messageHash(message);
  const prior = getRecord(message);
  const attempts = (prior?.error?.attempts ?? 0) + 1;
  const system = buildSystemPrompt(ledger2, playerNames());
  const hints = parseHints(message.mes);
  const user = buildUserText(chat2, index, settings.contextWindow) + (hints.length ? `

${hintsBlock(hints)}` : "");
  const baseMessages = [
    { role: "system", content: system },
    { role: "user", content: user }
  ];
  let record;
  try {
    let parsed;
    try {
      const raw = await sendCompletion(settings.profileId, baseMessages, settings.maxResponseTokens, {
        json_schema: { name: "extraction", strict: true, value: EXTRACTION_JSON_SCHEMA }
      });
      parsed = typeof raw === "object" ? ExtractionResponseSchema.parse(raw) : parseExtractionResponse(raw);
    } catch (nativeError) {
      debug("native structured output failed, falling back", nativeError);
      journal.record("extract_fallback_json", { owMsgId, index });
      const raw = await sendCompletion(
        settings.profileId,
        [...baseMessages, { role: "system", content: JSON_FALLBACK_INSTRUCTION }],
        settings.maxResponseTokens
      );
      parsed = typeof raw === "object" ? ExtractionResponseSchema.parse(raw) : parseExtractionResponse(raw);
    }
    const entities = mergeHints(postprocessEntities(parsed, playerNames()), hints, playerNames());
    record = { v: 1, owMsgId, hash, at: Date.now(), when: parsed.when, entities };
    journal.record("extracted", { owMsgId, index, entities: entities.length, salience: entities.map((e) => e.salience), ...hints.length ? { hinted: hints.length } : {} });
  } catch (e) {
    const messageText = String(e?.message ?? e).slice(0, 200);
    record = {
      v: 1,
      owMsgId,
      hash,
      at: Date.now(),
      error: { message: messageText, kind: "transient", attempts, lastAt: Date.now() }
    };
    journal.record("extract_failed", { owMsgId, index, attempts, error: messageText });
  }
  setRecord(message, record);
  saveChatDebounced();
  return record;
}
async function extractPack(chat2, indices, settings, ledger2, journal) {
  if (indices.length === 1) {
    await extractMessage(chat2, indices[0], settings, ledger2, journal);
    return;
  }
  const targets = indices.map((index) => ({ index, message: chat2[index] })).filter((t) => !!t.message);
  if (!targets.length) return;
  const ids = targets.map((t) => ensureOwMsgId(t.message));
  const hashes = targets.map((t) => messageHash(t.message));
  const system = buildPackedSystemPrompt(ledger2, playerNames());
  const user = buildPackedUserText(chat2, targets.map((t) => t.index), ids, settings.contextWindow);
  const baseMessages = [
    { role: "system", content: system },
    { role: "user", content: user }
  ];
  const maxTokens = Math.min(settings.maxResponseTokens * targets.length, 8192);
  let parsed;
  try {
    try {
      const raw = await sendCompletion(settings.profileId, baseMessages, maxTokens, {
        json_schema: { name: "packed_extraction", strict: true, value: PACKED_EXTRACTION_JSON_SCHEMA }
      });
      parsed = typeof raw === "object" ? PackedExtractionResponseSchema.parse(raw) : parsePackedExtractionResponse(raw);
    } catch (nativeError) {
      debug("packed native structured output failed, falling back", nativeError);
      journal.record("pack_fallback_json", { size: targets.length });
      const raw = await sendCompletion(
        settings.profileId,
        [...baseMessages, { role: "system", content: PACKED_JSON_FALLBACK_INSTRUCTION }],
        maxTokens
      );
      parsed = typeof raw === "object" ? PackedExtractionResponseSchema.parse(raw) : parsePackedExtractionResponse(raw);
    }
  } catch (e) {
    journal.record("pack_failed_k1_fallback", { size: targets.length, error: String(e?.message ?? e).slice(0, 200) });
    for (const t of targets) await extractMessage(chat2, t.index, settings, ledger2, journal);
    return;
  }
  const { byId, unknown: unknown2, missing } = attributeResults(ids, parsed);
  if (unknown2.length) journal.record("pack_unknown_ids", { unknown: unknown2 });
  for (let n = 0; n < targets.length; n++) {
    const { index, message } = targets[n];
    const id = ids[n];
    const result = byId.get(id);
    if (!result) continue;
    const hints = parseHints(message.mes);
    const entities = mergeHints(postprocessEntities(result, playerNames()), hints, playerNames());
    const record = { v: 1, owMsgId: id, hash: hashes[n], at: Date.now(), when: result.when, entities };
    setRecord(message, record);
    journal.record("extracted", { owMsgId: id, index, entities: entities.length, packed: true });
  }
  if (missing.length) journal.record("pack_missing_ids", { missing });
  saveChatDebounced();
}
let justOpened = false;
let justAborted = false;
let cachedLedger = null;
let candidacyTimer = null;
function makeQueue(journal) {
  const queue = new ExtractionQueue(
    async (pack) => {
      const chat$1 = chat();
      const alive = pack.filter((i) => !!chat$1[i]);
      if (!alive.length) return;
      await extractPack(chat$1, alive, getSettings().extraction, cachedLedger, journal);
      for (const i of alive) if (chat$1[i]) refreshMessage(i, chat$1[i]);
    },
    () => {
      refreshAll();
      if (isBackfillActive()) {
        void finishBackfill(journal).catch((e) => error("backfill finalize failed", e));
        return;
      }
      if (candidacyTimer) clearTimeout(candidacyTimer);
      candidacyTimer = setTimeout(() => {
        void runCandidacyPipeline(journal).catch((e) => error("candidacy after batch failed", e));
      }, 800);
    }
  );
  return queue;
}
async function runScan(journal, queue, opts = {}) {
  const settings = getSettings();
  const mode = getMode();
  if (mode !== "on") {
    journal.record("guard_blocked", { guard: "chat_mode", mode, manual: !!opts.manual });
    return `blocked: mode is ${mode}`;
  }
  if (!opts.manual && !settings.extraction.autoExtract) {
    journal.record("scan_held", { reason: "auto_extract_off" });
    return "auto-extract off";
  }
  if (!settings.extraction.profileId) {
    journal.record("scan_held", { reason: "no_profile" });
    return "no connection profile set — /ow-profile <name>";
  }
  const binding = getBinding();
  cachedLedger = binding?.worldId ? await loadLedger(binding.worldId) : null;
  const { work, tally } = deriveWorkList(chat(), settings.extraction, Date.now());
  journal.record("scan", { work: work.length, tally, manual: !!opts.manual });
  if (work.length === 0) return "nothing to extract";
  if (!opts.manual && work.length < settings.extraction.triggerThreshold) {
    journal.record("scan_held", { reason: "below_threshold", pending: work.length, threshold: settings.extraction.triggerThreshold });
    return `held: ${work.length} pending < threshold ${settings.extraction.triggerThreshold}`;
  }
  queue.parallel = settings.extraction.parallel;
  queue.delayMs = settings.extraction.timeDelayMs;
  const added = queue.enqueue(work.map((i) => [i]));
  journal.record("enqueued", { added, queueSize: queue.size });
  return `extracting ${added} message(s)`;
}
function wireEvents(journal, queue) {
  onEvent("CHAT_CHANGED", () => {
    void (async () => {
      try {
        justOpened = true;
        setTimeout(() => {
          justOpened = false;
        }, 1e3);
        queue.stop();
        cancelBackfill(journal, "chat_changed");
        journal.record("chat_changed", { chat: currentChatId() });
        await syncBookActivation(journal);
        refreshAll();
      } catch (e) {
        error("CHAT_CHANGED handler failed", e);
      }
    })();
  });
  onEventLast("CHARACTER_MESSAGE_RENDERED", () => {
    void guardedScan("char_message", journal, queue);
  });
  onEvent("USER_MESSAGE_RENDERED", () => {
    if (!getSettings().extraction.includeUser) return;
    void guardedScan("user_message", journal, queue);
  });
  onEvent("MESSAGE_EDITED", (id) => {
    journal.record("message_edited", { index: Number(id) });
    void guardedScan("message_edited", journal, queue);
  });
  onEvent("MESSAGE_SWIPED", (id) => {
    const index = Number(id);
    const message = chat()[index];
    if (message && isNewSwipe(message)) {
      clearRecord(message);
      saveChatDebounced();
      journal.record("swipe_record_cleared", { index });
    }
    refreshAll();
  });
  onEvent("MESSAGE_DELETED", (id) => {
    journal.record("message_deleted", { index: Number(id) });
    refreshAll();
  });
  onEvent("GENERATION_STOPPED", () => {
    justAborted = true;
    journal.record("generation_stopped", {});
  });
}
async function guardedScan(trigger, journal, queue) {
  try {
    if (justOpened) {
      journal.record("guard_blocked", { guard: "just_opened", trigger });
      return;
    }
    if (justAborted) {
      justAborted = false;
      journal.record("guard_blocked", { guard: "just_aborted", trigger });
      return;
    }
    await runScan(journal, queue);
  } catch (e) {
    error(`scan (${trigger}) failed`, e);
  }
}
const REVISE_RULES = `You revise ONE lorebook entry for a roleplay world, following the user's instruction exactly.

The entry has CORE fields (stable identity: Role, Appearance, …) and a CHRONICLE (timestamped fact lines).

RULES
1. Apply the instruction. Change nothing the instruction does not cover.
2. Keep the chronicle line format "[time] fact"; preserve time anchors (ranges like "[t1 – t2]" are fine).
3. Never invent facts. Removing, condensing, or rewording per the instruction is fine.
4. Return EVERY core field the entry should have after revision (a field you omit is deleted), and the FULL revised chronicle.`;
const REVISE_JSON_SCHEMA = {
  type: "object",
  properties: {
    core: {
      type: "array",
      items: {
        type: "object",
        properties: { field: { type: "string" }, value: { type: "string" } },
        required: ["field", "value"],
        additionalProperties: false
      }
    },
    chronicle: { type: "array", items: { type: "string" } }
  },
  required: ["core", "chronicle"],
  additionalProperties: false
};
const ReviseResponseSchema = object({
  core: array(object({ field: string(), value: string() })),
  chronicle: array(string())
});
function coreFromPairs(pairs) {
  const out = {};
  for (const { field, value } of pairs) {
    const key = field.trim();
    if (key) out[key] = value;
  }
  return out;
}
function buildReviseUserText(label, core, chronicle, instruction) {
  return [
    `ENTITY: ${label}`,
    `CORE:
${Object.entries(core).map(([k, v]) => `${k}: ${v}`).join("\n") || "(none)"}`,
    `CHRONICLE (${chronicle.length} lines):
${chronicle.join("\n") || "(empty)"}`,
    `INSTRUCTION:
${instruction}`
  ].join("\n\n");
}
function findPromoted(ledger2, nameArg) {
  const needle = nameArg.toLowerCase().replace(/\s+/g, " ").trim();
  if (!needle) return null;
  const promoted = Object.values(ledger2.registry).filter((e) => e.state === "promoted" && e.entryRef);
  return promoted.find((e) => e.canonical.toLowerCase() === needle) ?? promoted.find((e) => [e.canonical, ...e.aliases].some((n) => n.toLowerCase().includes(needle))) ?? null;
}
async function runRevise(nameArg, instruction, journal) {
  const mode = getMode();
  if (mode !== "on") {
    journal.record("guard_blocked", { guard: "chat_mode", mode, stage: "revise" });
    return `blocked: mode is ${mode}`;
  }
  if (!instruction.trim()) return 'usage: /ow-revise name="Entity" <instruction>';
  const settings = getSettings();
  if (!settings.extraction.profileId) return "no connection profile set — /ow-profile <name>";
  const binding = getBinding();
  const ledger2 = binding?.worldId ? await loadLedger(binding.worldId) : null;
  if (!ledger2) return "no world bound to this chat";
  const prefix = settings.worlds[ledger2.worldId]?.prefix;
  if (!prefix) return "world missing from index";
  const entity = findPromoted(ledger2, nameArg);
  if (!entity?.entryRef) return `no promoted entity matches "${nameArg}" — /ow-status lists the registry`;
  const book = bookNameFor(prefix, entity.entryRef.kind);
  const data = await loadBook(book);
  const entry = data?.entries?.[String(entity.entryRef.uid)];
  if (!entry || typeof entry.content !== "string") return `entry missing from ${book}`;
  const { core, chronicle } = parseContent(entry.content);
  let revised;
  try {
    const raw = await sendCompletion(
      settings.extraction.profileId,
      [
        { role: "system", content: REVISE_RULES },
        { role: "user", content: buildReviseUserText(entity.canonical, core, chronicle, instruction) }
      ],
      4096,
      { json_schema: { name: "revise", strict: true, value: REVISE_JSON_SCHEMA } }
    );
    revised = typeof raw === "object" ? ReviseResponseSchema.parse(raw) : ReviseResponseSchema.parse(JSON.parse(String(raw).trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "")));
  } catch (e) {
    journal.record("revise_llm_failed", { entityId: entity.id, error: String(e?.message ?? e).slice(0, 160) });
    return "⚠ revision call failed — see /ow-journal";
  }
  const revisedCore = coreFromPairs(revised.core);
  if (!Object.keys(revisedCore).length && !revised.chronicle.length) {
    journal.record("revise_rejected_output", { entityId: entity.id, reason: "empty result" });
    return "⚠ the model returned an empty entry — nothing filed";
  }
  for (const p of ledger2.inbox) {
    if (p.kind === "revise" && p.status === "pending" && p.entityId === entity.id) {
      p.status = "superseded";
      p.decidedAt = Date.now();
    }
  }
  ledger2.inbox.push({
    pid: proposalId(),
    kind: "revise",
    entityId: entity.id,
    status: "pending",
    evidence: [],
    trigger: null,
    payload: {
      kind: entity.entryRef.kind,
      uid: entity.entryRef.uid,
      label: entity.canonical,
      // Carry the CURRENT keys: revise folds wholesale, and an empty key
      // list here would wipe the entry's triggers on approve.
      keys: Array.isArray(entry.key) ? entry.key.slice(0, 6) : [],
      core: revisedCore,
      chronicle: revised.chronicle
    },
    decidedAt: null,
    decidedPayload: null,
    basisHash: contentHash(entry.content)
  });
  const save = await saveLedger(ledger2);
  journal.record("revise_proposed", { entityId: entity.id, instruction: instruction.slice(0, 120), saved: save.ok });
  if (!save.ok) return "⚠ revision computed but the ledger save failed (§13.3)";
  return `revision for ${entity.canonical} filed — review the diff in /ow-inbox`;
}
const TIEBREAK_RULES = `You judge whether pairs of named entities from a roleplay world are the SAME entity recorded twice, or genuinely different entities.

For each PAIR, answer: same (true/false), confidence (0-100), and a one-sentence reason grounded in the evidence given. Be conservative: thin or conflicting evidence means same=false with low confidence. Never guess from name similarity alone — the names are already known to be similar; your job is the evidence.`;
const TIEBREAK_JSON_SCHEMA = {
  type: "object",
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          pair: { type: "number" },
          same: { type: "boolean" },
          confidence: { type: "number" },
          reason: { type: "string" }
        },
        required: ["pair", "same", "confidence", "reason"],
        additionalProperties: false
      }
    }
  },
  required: ["verdicts"],
  additionalProperties: false
};
const TieBreakResponseSchema = object({
  verdicts: array(object({
    pair: number(),
    same: boolean(),
    confidence: number(),
    reason: string()
  }))
});
const adviceText = (v) => `${v.same ? "likely the SAME" : "likely DIFFERENT"} (${Math.round(v.confidence)}%) — ${v.reason}`;
function evidenceExcerpts(proposal, cap = 3) {
  const wanted = new Set(proposal.evidence.map((r) => r.owMsgId));
  const out = [];
  for (const message of chat()) {
    if (out.length >= cap) break;
    const record = getRecord(message);
    if (record && wanted.has(record.owMsgId)) out.push(message.mes.slice(0, 300));
  }
  return out;
}
async function runTieBreak(journal) {
  const mode = getMode();
  if (mode !== "on") {
    journal.record("guard_blocked", { guard: "chat_mode", mode, stage: "tiebreak" });
    return `blocked: mode is ${mode}`;
  }
  const settings = getSettings();
  if (!settings.extraction.profileId) return "no connection profile set — /ow-profile <name>";
  const binding = getBinding();
  const ledger2 = binding?.worldId ? await loadLedger(binding.worldId) : null;
  if (!ledger2) return "no world bound to this chat";
  const prefix = settings.worlds[ledger2.worldId]?.prefix;
  const merges = ledger2.inbox.filter((p) => p.kind === "merge" && p.status === "pending" && p.payload.mergeInto);
  if (!merges.length) return "no pending merge proposals to advise on";
  const sections = [];
  for (let i = 0; i < merges.length; i++) {
    const p = merges[i];
    const a = ledger2.registry[p.entityId];
    const b = ledger2.registry[p.payload.mergeInto];
    if (!a || !b) continue;
    const describe = async (e) => {
      const aka = e.aliases.length ? ` (aka ${e.aliases.join(", ")})` : "";
      let lore = "";
      if (prefix && e.entryRef) {
        const data = await loadBook(bookNameFor(prefix, e.entryRef.kind));
        const content = data?.entries?.[String(e.entryRef.uid)]?.content;
        if (typeof content === "string") lore = `
  entry: ${parseContent(content).chronicle.slice(0, 5).join(" | ")}`;
      }
      return `"${e.canonical}" [${e.kind}]${aka}${e.blurb ? ` — ${e.blurb}` : ""}${lore}`;
    };
    const excerpts = evidenceExcerpts(p);
    sections.push([
      `PAIR ${i}:`,
      `A: ${await describe(a)}`,
      `B: ${await describe(b)}`,
      excerpts.length ? `Evidence messages mentioning A:
${excerpts.map((e) => `  > ${e}`).join("\n")}` : ""
    ].filter(Boolean).join("\n"));
  }
  if (!sections.length) return "no resolvable merge pairs";
  let parsed;
  try {
    const raw = await sendCompletion(
      settings.extraction.profileId,
      [{ role: "system", content: TIEBREAK_RULES }, { role: "user", content: sections.join("\n\n") }],
      2048,
      { json_schema: { name: "tiebreak", strict: true, value: TIEBREAK_JSON_SCHEMA } }
    );
    parsed = typeof raw === "object" ? TieBreakResponseSchema.parse(raw) : TieBreakResponseSchema.parse(JSON.parse(String(raw).trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "")));
  } catch (e) {
    journal.record("tiebreak_llm_failed", { pairs: merges.length, error: String(e?.message ?? e).slice(0, 160) });
    return "⚠ tie-break call failed — see /ow-journal";
  }
  let advised = 0;
  for (const verdict of parsed.verdicts) {
    const proposal = merges[verdict.pair];
    if (!proposal) continue;
    const loser = ledger2.registry[proposal.entityId];
    const survivor = ledger2.registry[proposal.payload.mergeInto];
    if (!loser || !survivor) continue;
    const text = adviceText(verdict);
    loser.tieAdvice = { ...loser.tieAdvice ?? {}, [survivor.id]: text };
    proposal.payload.core["Model advice"] = text;
    advised++;
  }
  const save = await saveLedger(ledger2);
  journal.record("tiebreak_advised", { pairs: merges.length, advised, saved: save.ok });
  return `${advised}/${merges.length} merge proposal(s) annotated — the decision stays yours (/ow-inbox)`;
}
const esc$1 = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function compactDiff(oldLines, newLines, cap = 5) {
  const oldSet = new Set(oldLines);
  const newSet = new Set(newLines);
  const removed = oldLines.filter((l) => !newSet.has(l));
  const added = newLines.filter((l) => !oldSet.has(l));
  const side = (lines, sign, color) => {
    const shown = lines.slice(0, cap).map((l) => `<div style="color:${color}">${sign} ${esc$1(l)}</div>`).join("");
    const more = lines.length > cap ? `<div style="opacity:.5">… ${sign}${lines.length - cap} more</div>` : "";
    return shown + more;
  };
  return `<div style="font-size:.8em; font-family:monospace; margin:4px 0">
        <div style="opacity:.7">chronicle: ${oldLines.length} → ${newLines.length} lines</div>
        ${side(removed, "−", "var(--warning,#c66)")}${side(added, "+", "var(--okGreen,#6a6)")}
    </div>`;
}
function proposalCard(ledger2, p, zone, diffs) {
  const entity = ledger2.registry[p.entityId];
  const isMerge = p.kind === "merge";
  const isCompact = p.kind === "compact";
  const isRevise = p.kind === "revise";
  const name = isMerge ? p.payload.label : entity?.canonical ?? p.payload.label;
  const oldLines = diffs.get(p.pid);
  const body = (isCompact || isRevise) && oldLines ? compactDiff(oldLines, p.payload.chronicle) : (() => {
    const chronicle = p.payload.chronicle.slice(0, 2).map((l) => `<div style="opacity:.75">· ${esc$1(l)}</div>`).join("");
    const more = p.payload.chronicle.length > 2 ? `<div style="opacity:.5">… +${p.payload.chronicle.length - 2} more</div>` : "";
    return `<div style="font-size:.85em; margin:4px 0">${chronicle}${more}</div>`;
  })();
  const buttons = zone === "pending" ? isMerge ? `<button class="menu_button" data-ow="approve" data-pid="${p.pid}">⇥ Merge</button>
               <button class="menu_button" data-ow="reject" data-pid="${p.pid}" title="These are different entities — never ask again">✗ Keep separate</button>` : isCompact || isRevise ? `<button class="menu_button" data-ow="approve" data-pid="${p.pid}">${isCompact ? "⇣ Compact" : "✓ Apply revision"}</button>
                   <button class="menu_button" data-ow="reject" data-pid="${p.pid}">${isCompact ? "✗ Keep as is" : "✗ Discard"}</button>` : `<button class="menu_button" data-ow="approve" data-pid="${p.pid}">✓ Approve</button>
                   <button class="menu_button" data-ow="edit" data-pid="${p.pid}" title="Edit before approving">✎ Edit</button>
                   <button class="menu_button" data-ow="reject" data-pid="${p.pid}">✗ Reject</button>
                   <button class="menu_button" data-ow="blacklist" data-pid="${p.pid}" title="Never propose this entity again">🚫 Never</button>` : (p.status === "approved" || p.status === "auto-approved") && !isMerge ? `<button class="menu_button" data-ow="revert" data-pid="${p.pid}">↩ Revert</button>` : "";
  const statusTag = zone === "recent" ? ` <small style="opacity:.6">[${p.status}]</small>` : "";
  const keysLine = p.payload.keys.length ? `<div style="font-size:.85em; margin:4px 0">keys: ${esc$1(p.payload.keys.join(", "))}</div>` : "";
  return `<div style="border:1px solid var(--SmartThemeBorderColor,#444); border-radius:6px; padding:8px 10px; margin:6px 0">
        <div><b>${esc$1(name)}</b> <small>[${p.payload.kind}] ${p.kind}${statusTag} · evidence: ${p.evidence.length} msg(s)</small></div>
        ${keysLine}
        ${Object.entries(p.payload.core).map(([k, v]) => `<div style="font-size:.85em">${esc$1(k)}: ${esc$1(v)}</div>`).join("")}
        ${body}
        <div style="display:flex; gap:6px; margin-top:6px">${buttons}</div>
    </div>`;
}
function render(ledger2, diffs) {
  const pending = ledger2.inbox.filter((p) => p.status === "pending");
  const recent = ledger2.inbox.filter((p) => p.status !== "pending").sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0)).slice(0, 10);
  return `<div style="text-align:left">
        <h3>OpenWorld Inbox — ${esc$1(ledger2.displayName)}</h3>
        <h4>Needs decision (${pending.length})</h4>
        ${pending.map((p) => proposalCard(ledger2, p, "pending", diffs)).join("") || '<p style="opacity:.6">Nothing pending. Chat a while, or /ow-extract then /ow-candidacy.</p>'}
        <h4>Recently decided</h4>
        ${recent.map((p) => proposalCard(ledger2, p, "recent", diffs)).join("") || '<p style="opacity:.6">No history yet.</p>'}
    </div>`;
}
function showEditForm(card, p) {
  if (card.querySelector(".ow-edit-form")) return;
  const roleValue = p.payload.core["Role"] ?? "";
  const form = document.createElement("div");
  form.className = "ow-edit-form";
  form.innerHTML = `
        <div style="display:grid; gap:4px; margin:6px 0; font-size:.9em">
            <label>Name <input class="text_pole" data-owf="label" value="${esc$1(p.payload.label)}"></label>
            <label>Keys (comma-separated) <input class="text_pole" data-owf="keys" value="${esc$1(p.payload.keys.join(", "))}"></label>
            <label>Role <input class="text_pole" data-owf="role" value="${esc$1(roleValue)}"></label>
            <label>Chronicle (one fact per line)
                <textarea class="text_pole" data-owf="chronicle" rows="6">${esc$1(p.payload.chronicle.join("\n"))}</textarea>
            </label>
            <div style="display:flex; gap:6px">
                <button class="menu_button" data-ow="editsave" data-pid="${p.pid}">✓ Save &amp; approve</button>
                <button class="menu_button" data-ow="editcancel" data-pid="${p.pid}">Cancel</button>
            </div>
        </div>`;
  card.appendChild(form);
}
function collectEditForm(card, p) {
  const get = (name) => card.querySelector(`[data-owf="${name}"]`)?.value ?? "";
  const core = { ...p.payload.core };
  const role = get("role").trim();
  if (role) core["Role"] = role;
  else delete core["Role"];
  return {
    ...p.payload,
    label: get("label").trim() || p.payload.label,
    keys: get("keys").split(",").map((k) => k.trim()).filter(Boolean).slice(0, 6),
    core,
    chronicle: get("chronicle").split("\n").map((l) => l.trim()).filter(Boolean)
  };
}
async function openInbox(journal) {
  const binding = getBinding();
  const ledger2 = binding?.worldId ? await loadLedger(binding.worldId) : null;
  if (!ledger2) return "No world bound to this chat yet — nothing to review.";
  const container = document.createElement("div");
  container.innerHTML = render(ledger2, await loadCompactDiffs(ledger2));
  let current = ledger2;
  container.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-ow]");
    if (!btn) return;
    ev.preventDefault();
    const pid = btn.dataset.pid;
    const action = btn.dataset.ow;
    const card = btn.closest('div[style*="border"]');
    if (action === "edit" || action === "editcancel") {
      const proposal = current.inbox.find((p) => p.pid === pid);
      if (action === "edit" && card && proposal) showEditForm(card, proposal);
      if (action === "editcancel") card?.querySelector(".ow-edit-form")?.remove();
      return;
    }
    btn.setAttribute("disabled", "true");
    void (async () => {
      const fresh = binding?.worldId ? await loadLedger(binding.worldId) : null;
      if (!fresh) return;
      let result;
      if (action === "editsave") {
        const proposal = fresh.inbox.find((p) => p.pid === pid);
        if (!proposal || !card) return;
        result = await approveProposal(fresh, pid, journal, collectEditForm(card, proposal));
      } else {
        const op = action === "approve" ? approveProposal : action === "reject" ? rejectProposal : action === "blacklist" ? blacklistEntity : revertProposal;
        result = await op(fresh, pid, journal);
      }
      toast(result.ok ? "success" : "error", result.message);
      const reloaded = binding?.worldId ? await loadLedger(binding.worldId) : null;
      if (reloaded) {
        current = reloaded;
        container.innerHTML = render(reloaded, await loadCompactDiffs(reloaded));
      }
    })();
  });
  const c = ctx();
  void c.callGenericPopup(container, c.POPUP_TYPE?.TEXT ?? 1, "", { wide: true, large: true, allowVerticalScrolling: true, okButton: "Close" });
  journal.record("inbox_opened", { pending: ledger2.inbox.filter((p) => p.status === "pending").length });
  return "inbox opened";
}
const MODES = ["on", "read-only", "off"];
const KINDS = ["character", "location", "item", "faction", "event"];
function registerCommands(journal, queue) {
  registerCommand({
    name: "ow-profile",
    help: "OpenWorld: get or set the connection profile used for extraction. Bare invocation lists profiles.",
    unnamedDescription: "profile name or id",
    callback: (_named, text) => {
      const settings = getSettings();
      const arg = text.trim();
      if (!arg) {
        const current = settings.extraction.profileId;
        const lines = connectionProfiles().map(
          (p) => `${p.id === current ? "→ " : "  "}${p.name ?? p.id}`
        );
        const out = lines.length ? `Extraction profile:
${lines.join("\n")}` : "No connection profiles exist — create one in Connection Manager.";
        echoSystem(out);
        return out;
      }
      const profile = findProfile(arg);
      if (!profile) {
        echoSystem(`No connection profile matching "${arg}".`);
        return "not found";
      }
      settings.extraction.profileId = profile.id;
      saveSettings();
      journal.record("profile_set", { profile: profile.name ?? profile.id });
      toast("success", `Extraction profile: ${profile.name ?? profile.id}`);
      return profile.id;
    }
  });
  registerCommand({
    name: "ow-extract",
    help: "OpenWorld: run an extraction scan now (ignores the trigger threshold; still respects mode and inclusion criteria).",
    callback: async () => {
      const result = await runScan(journal, queue, { manual: true });
      echoSystem(`Extraction: ${result}`);
      return result;
    }
  });
  registerCommand({
    name: "ow-backfill",
    help: "OpenWorld: extract the whole chat history (unbounded lookback, packed requests). Shows an estimate first; /ow-stop ends it early and keeps what’s done.",
    callback: async () => {
      const result = await startBackfill(journal, queue);
      echoSystem(`Backfill: ${result}`);
      return result;
    }
  });
  registerCommand({
    name: "ow-stop",
    help: "OpenWorld: stop queued extractions (in-flight calls finish; a running backfill ends with what it has).",
    callback: () => {
      const dropped = queue.stop();
      journal.record("queue_stopped", { dropped });
      toast("info", `Dropped ${dropped} queued extraction(s).`);
      return String(dropped);
    }
  });
  registerCommand({
    name: "ow-revise",
    help: 'OpenWorld: revise a promoted entry with an instruction (M7). Example: /ow-revise name="Merle Foss" tighten the Role to one clause. Files a diff for approval.',
    namedArgs: [{ name: "name", description: "promoted entity to revise", isRequired: true }],
    unnamedDescription: "the revision instruction",
    unnamedRequired: true,
    callback: async (named, text) => {
      const result = await runRevise(String(named.name ?? ""), text, journal);
      echoSystem(`Revise: ${result}`);
      return result;
    }
  });
  registerCommand({
    name: "ow-advise",
    help: "OpenWorld: ask the model to judge all pending merge proposals in one call (M7). Annotates the cards; never decides.",
    callback: async () => {
      const result = await runTieBreak(journal);
      echoSystem(`Advise: ${result}`);
      return result;
    }
  });
  registerCommand({
    name: "ow-compact",
    help: "OpenWorld: find bloated entries (§11) and file compact proposals with diffs into the inbox. Costs one LLM call per flagged entry.",
    callback: async () => {
      const result = await runCompaction(journal);
      echoSystem(`Compaction: ${result}`);
      return result;
    }
  });
  registerCommand({
    name: "ow-inbox",
    help: "OpenWorld: open the proposal inbox for this chat’s world.",
    callback: async () => await openInbox(journal)
  });
  registerCommand({
    name: "ow-candidacy",
    help: "OpenWorld: run the candidacy reducer now (observations → proposals).",
    callback: async () => {
      const result = await runCandidacyPipeline(journal, { manual: true });
      echoSystem(`Candidacy: ${result}`);
      return result;
    }
  });
  registerCommand({
    name: "ow-why",
    help: "OpenWorld: explain why an entity is or is not being proposed — replays the candidacy rules with a trace (§13.7).",
    unnamedDescription: "entity name (or part of one)",
    unnamedRequired: true,
    callback: async (_named, text) => {
      const name = text.trim();
      if (!name) return "name required";
      const result = await runCandidacyPipeline(journal, { explainName: name });
      echoSystem(`Why "${name}":
${result}`);
      return result;
    }
  });
  registerCommand({
    name: "ow-auto",
    help: "OpenWorld: toggle automatic extraction on new messages.",
    callback: () => {
      const settings = getSettings();
      settings.extraction.autoExtract = !settings.extraction.autoExtract;
      saveSettings();
      journal.record("auto_extract_toggled", { on: settings.extraction.autoExtract });
      toast("info", `Auto-extract: ${settings.extraction.autoExtract}`);
      return String(settings.extraction.autoExtract);
    }
  });
  registerCommand({
    name: "ow-status",
    help: "OpenWorld: show binding, world, and mode for the current chat.",
    callback: async () => {
      const binding = getBinding();
      const settings = getSettings();
      if (!binding?.worldId) {
        const text2 = `Unbound chat. Mode policy for new chats: ${settings.enableInNewChats}. A world is minted on first write.`;
        echoSystem(text2);
        return text2;
      }
      const index = settings.worlds[binding.worldId];
      const ledger2 = await loadLedger(binding.worldId);
      if (!index || !ledger2) {
        const text2 = `⚠ Dangling binding: world "${binding.worldId}" has no ledger. Re-bind or import (§13.4). Nothing will be written.`;
        echoSystem(text2);
        return text2;
      }
      const entities = Object.values(ledger2.registry).filter((e) => e.state !== "merged");
      const text = [
        `World: ${index.displayName} (${binding.worldId}) · prefix "${index.prefix}" · rev ${ledger2.rev}`,
        `Mode: ${binding.mode}`,
        `Registry: ${entities.length} entities (${entities.filter((e) => e.state === "promoted").length} promoted) · inbox: ${ledger2.inbox.length}`,
        ...cardHintVersion() ? [`Cooperative card: hint grammar v${cardHintVersion()}`] : []
      ].join("\n");
      echoSystem(text);
      return text;
    }
  });
  registerCommand({
    name: "ow-mode",
    help: "OpenWorld: get or set the per-chat mode (on | read-only | off). Bare invocation cycles.",
    unnamedDescription: "on | read-only | off (omit to cycle)",
    callback: async (_named, text) => {
      const current = getMode();
      let next;
      const arg = text.trim().toLowerCase();
      if (arg) {
        if (!MODES.includes(arg)) return `Invalid mode "${arg}". Use: ${MODES.join(" | ")}`;
        next = arg;
      } else {
        next = MODES[(MODES.indexOf(current) + 1) % MODES.length];
      }
      setMode(next);
      journal.record("mode_changed", { from: current, to: next });
      await syncBookActivation(journal);
      toast("success", `Mode: ${next}`);
      return next;
    }
  });
  registerCommand({
    name: "ow-journal",
    help: "OpenWorld: print the last N decision-journal events (default 20).",
    unnamedDescription: "number of events",
    callback: (_named, arg) => {
      const n = Math.max(1, Math.min(500, parseInt(arg, 10) || 20));
      const lines = journal.tail(n).map(
        (e) => `#${e.seq} ${new Date(e.at).toLocaleTimeString()} ${e.event} ${JSON.stringify(e.data)}`
      );
      const text = lines.join("\n") || "(journal empty)";
      echoSystem(text);
      return text;
    }
  });
  registerCommand({
    name: "ow-dump",
    help: "OpenWorld: dump diagnostics as JSON (settings, ledger, journal). Prose is not included at M0.",
    callback: async () => {
      const settings = getSettings();
      const binding = getBinding();
      const ledger2 = binding?.worldId ? await loadLedger(binding.worldId) : null;
      const dump = {
        extension: "SillyTavern-OpenWorld-Agent",
        at: (/* @__PURE__ */ new Date()).toISOString(),
        settings,
        binding,
        ledger: ledger2,
        journal: journal.all()
      };
      const text = JSON.stringify(dump, null, 2);
      console.log("[OpenWorld] dump:\n" + text);
      echoSystem(`Dump written to browser console (${text.length} chars). Pipe to a variable or copy from console.`);
      return text;
    }
  });
  registerCommand({
    name: "ow-add",
    help: 'OpenWorld: manually add an entity and write its lorebook entry (the M0 write-path proof). Usage: /ow-add kind=character keys="a,b" blurb="innkeeper" name — content as unnamed text after the name is not supported at M0; core goes in via blurb.',
    namedArgs: [
      { name: "kind", description: "character|location|item|faction|event", isRequired: true, enumList: [...KINDS] },
      { name: "blurb", description: "one-phrase tag (also seeds core Role)" },
      { name: "keys", description: "comma-separated trigger keywords (defaults to the name)" }
    ],
    unnamedDescription: "entity name",
    unnamedRequired: true,
    callback: async (named, text) => {
      const mode = getMode();
      if (mode !== "on") {
        journal.record("write_blocked", { command: "ow-add", mode });
        return `Blocked: chat mode is "${mode}" — the write path is disabled (§7.7).`;
      }
      const name = text.trim();
      if (!name) return "Name required.";
      const kind = String(named.kind ?? "").toLowerCase();
      if (!KINDS.includes(kind)) return `Invalid kind. Use: ${KINDS.join(" | ")}`;
      const ledger2 = await ensureWorldForWrite(loadLedger);
      if (!ledger2) {
        journal.record("write_failed", { reason: "no_ledger" });
        return "⚠ Could not resolve or mint a world (dangling binding or storage failure). See /ow-status.";
      }
      if (findByName(ledger2, name)) {
        journal.record("add_skipped", { name, reason: "exists" });
        return `"${name}" already exists in the registry.`;
      }
      const blurb = String(named.blurb ?? "").trim();
      const keys = String(named.keys ?? "").split(",").map((k) => k.trim()).filter(Boolean);
      const chatId = currentChatId() ?? "unknown";
      const entity = createEntity(ledger2, { kind, canonical: name, blurb });
      const payload = {
        kind,
        uid: null,
        label: name,
        keys: keys.length ? keys : [name],
        core: blurb ? { Role: blurb } : {},
        chronicle: []
      };
      const proposal = {
        pid: proposalId(),
        kind: "create",
        entityId: entity.id,
        status: "approved",
        // manual add = the human already said yes
        evidence: [],
        trigger: null,
        payload,
        decidedAt: Date.now(),
        decidedPayload: null
      };
      ledger2.inbox.push(proposal);
      const intent = await saveLedger(ledger2);
      if (!intent.ok) {
        journal.record("ledger_save_failed", { stage: "intent", conflict: intent.conflict ?? false });
        toast("error", "Ledger save failed — nothing written. See §13.3.");
        return "⚠ Ledger save failed; aborted before any book write.";
      }
      journal.record("commit_intent", { pid: proposal.pid, entityId: entity.id, kind });
      const prefix = getSettings().worlds[ledger2.worldId].prefix;
      const outcome = await writeEntry(prefix, payload);
      if (!outcome.ok || outcome.uid === null) {
        journal.record("book_write_failed", { pid: proposal.pid, book: outcome.book });
        toast("error", `Book write failed for ${outcome.book}. Reconcile will retry (§13.2).`);
        return `⚠ Book write failed (${outcome.book}). Intent is recorded; run reconcile once implemented.`;
      }
      recordProjection(entity, kind, outcome.uid, "");
      entity.projHash = outcome.contentHash;
      const final = await saveLedger(ledger2);
      if (!final.ok) {
        journal.record("ledger_save_failed", { stage: "projection", conflict: final.conflict ?? false });
      }
      journal.record("commit_applied", {
        pid: proposal.pid,
        entityId: entity.id,
        book: outcome.book,
        uid: outcome.uid,
        createdBook: outcome.created
      });
      await syncBookActivation(journal);
      toast("success", `${kind} "${name}" → ${outcome.book}::${outcome.uid}`);
      journal.record("manual_add", { name, kind, chat: chatId });
      return `Added ${kind} "${name}" as ${outcome.book}::${outcome.uid}${outcome.created ? " (book created)" : ""}.`;
    }
  });
  registerCommand({
    name: "ow-debug",
    help: "OpenWorld: toggle debug console logging (journal is always on).",
    callback: () => {
      const settings = getSettings();
      settings.debugMode = !settings.debugMode;
      setDebugLogging(settings.debugMode);
      saveSettings();
      toast("info", `debugMode: ${settings.debugMode}`);
      return `debugMode: ${settings.debugMode}`;
    }
  });
}
const ROOT_ID = "openworld_settings";
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const DRAWER_CSS = `
#${ROOT_ID} .ow-cat { margin: 4px 0; }
#${ROOT_ID} .ow-cat-head { display:flex; justify-content:space-between; align-items:center;
  padding:7px 4px; cursor:pointer; font-weight:700; border-bottom:1px solid color-mix(in srgb, var(--SmartThemeBodyColor) 12%, transparent); }
#${ROOT_ID} .ow-cat-head i { transition: transform .2s ease; opacity:.6; font-size:.85em; }
#${ROOT_ID} .ow-cat.closed .ow-cat-head i { transform: rotate(-90deg); }
#${ROOT_ID} .ow-cat.closed .ow-cat-body { display:none; }
#${ROOT_ID} .ow-cat-body { padding: 8px 4px 4px; }
#${ROOT_ID} .ow-set { margin: 0 0 14px; }
#${ROOT_ID} .ow-set:last-child { margin-bottom: 4px; }
#${ROOT_ID} .ow-label { display:block; font-weight:600; font-size:.95em; margin-bottom:2px; }
#${ROOT_ID} .ow-hint { display:block; opacity:.65; font-size:.85em; line-height:1.35; margin:0 0 6px; }
#${ROOT_ID} .checkbox_label + .ow-hint { margin-left: 1.9em; margin-top: 1px; }
#${ROOT_ID} input[type="number"].text_pole { width: 6em; }
#${ROOT_ID} select.text_pole { width: 100%; max-width: 320px; }
#${ROOT_ID} .ow-status { font-size:.85em; opacity:.7; margin:-4px 0 8px; }
#${ROOT_ID} .ow-actions { display:flex; gap:6px; flex-wrap:wrap; }
`;
function numSet(id, label, hint) {
  return `<div class="ow-set">
        <label class="ow-label" for="${id}">${esc(label)}</label>
        <small class="ow-hint">${esc(hint)}</small>
        <input type="number" id="${id}" class="text_pole">
    </div>`;
}
function checkSet(id, label, hint) {
  return `<div class="ow-set">
        <label class="checkbox_label" for="${id}"><input type="checkbox" id="${id}"><span>${esc(label)}</span></label>
        <small class="ow-hint">${esc(hint)}</small>
    </div>`;
}
function selectSet(id, label, hint, options) {
  return `<div class="ow-set">
        <label class="ow-label" for="${id}">${esc(label)}</label>
        <small class="ow-hint">${esc(hint)}</small>
        <select id="${id}" class="text_pole">${options}</select>
    </div>`;
}
const MODE_OPTIONS = `<option value="on">on — watch, propose, write</option>
    <option value="read-only">read-only — use existing entries, write nothing</option>
    <option value="off">off — fully inactive</option>`;
function category(title, body, open) {
  return `<div class="ow-cat${open ? "" : " closed"}">
        <div class="ow-cat-head"><span>${esc(title)}</span><i class="fa-solid fa-chevron-down"></i></div>
        <div class="ow-cat-body">${body}</div>
    </div>`;
}
function html() {
  return `<style>${DRAWER_CSS}</style><div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
            <b>OpenWorld Agent</b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
            ${selectSet(
    "ow_profile",
    "Extraction profile",
    "Connection profile used for extraction, compaction, revision, and merge advice. Pick a fast, cheap model — every call is small and structured.",
    ""
  )}

            ${category("This chat", `
                ${selectSet(
    "ow_chat_mode",
    "Mode",
    "What OpenWorld may do in the current chat. Read-only keeps existing lorebook entries active but writes nothing new.",
    MODE_OPTIONS
  )}
                <div id="ow_chat_world" class="ow-status"></div>
                <div class="ow-actions">
                    <div class="menu_button" id="ow_btn_inbox" title="Review pending proposals">📥 Inbox</div>
                    <div class="menu_button" id="ow_btn_extract" title="Scan and extract now, ignoring the trigger threshold">🌐 Extract</div>
                    <div class="menu_button" id="ow_btn_backfill" title="Extract the whole history — shows a cost estimate first">⏪ Backfill</div>
                    <div class="menu_button" id="ow_btn_compact" title="Offer compaction for oversized entries">⇣ Compact</div>
                </div>`, true)}

            ${category("Extraction", `
                ${checkSet(
    "ow_autoExtract",
    "Auto-extract new messages",
    "Watch the chat and extract entities from new narrator messages automatically. The 🌐 badge under each message shows what was found."
  )}
                ${checkSet(
    "ow_includeUser",
    "Include user messages",
    "Also extract from your own messages. Off by default — the narrator usually echoes anything that matters."
  )}
                ${numSet(
    "ow_minChars",
    "Minimum message length",
    "Messages shorter than this many characters are skipped as too thin to contain durable entities."
  )}
                ${numSet(
    "ow_lag",
    "Lag",
    "Wait until this many newer messages exist before extracting one — lets swipes and edits settle first."
  )}
                ${numSet(
    "ow_maxLookback",
    "Maximum lookback",
    "How many recent messages the automatic scan may reach back over. Anything deeper needs an explicit Backfill. 0 = unbounded."
  )}
                ${numSet(
    "ow_triggerThreshold",
    "Trigger threshold",
    "Wait until this many messages need extraction before running — fewer, burstier background calls."
  )}`, false)}

            ${category("Candidacy", `
                ${numSet(
    "ow_minEvidence",
    "Minimum evidence",
    "An entity must appear in this many different messages before it is proposed for the lorebook."
  )}
                ${checkSet(
    "ow_centralAtOne",
    "Central promotes at one mention",
    "Entities the extractor marks central — named, active, clearly built to recur — skip the evidence minimum."
  )}
                ${numSet(
    "ow_rejectCooldown",
    "Reject cooldown",
    "After you reject a proposal, the entity may be proposed again once it earns this many further mentions."
  )}
                ${numSet(
    "ow_maxInbox",
    "Maximum pending proposals",
    "Cap on the inbox. When full, lower-priority proposals wait; identity questions always surface first."
  )}`, false)}

            ${category("Backfill", `
                ${numSet(
    "ow_packSize",
    "Messages per request",
    "Backfill packs several messages into one request to cut cost. Live extraction always sends one at a time."
  )}
                ${numSet(
    "ow_bfParallel",
    "Parallel requests",
    "How many backfill requests run at once. Raise for speed, lower for rate-limited APIs."
  )}`, false)}

            ${category("Compaction", `
                ${numSet(
    "ow_tokenThreshold",
    "Flag entries over",
    "Entries above this size (rough token estimate) are offered for compaction when you run ⇣ Compact."
  )}
                ${numSet(
    "ow_maxPerRun",
    "Entries per run",
    "At most this many entries are compacted per run — each costs one model call."
  )}`, false)}

            ${category("General", `
                ${selectSet(
    "ow_enableInNewChats",
    "New chats start",
    "The mode a chat gets the first time OpenWorld sees it. Existing chats keep whatever you set them to.",
    MODE_OPTIONS
  )}
                ${checkSet(
    "ow_debugMode",
    "Debug logging",
    "Verbose OpenWorld logging in the browser console. The /ow-journal decision log is always on regardless."
  )}`, false)}
        </div>
    </div>`;
}
function bindNum(q, id, get, set) {
  const el = q(id);
  el.value = String(get());
  el.addEventListener("input", () => {
    const v = Number(el.value);
    if (Number.isFinite(v)) {
      set(v);
      saveSettings();
    }
  });
}
function bindCheck(q, id, get, set) {
  const el = q(id);
  el.checked = get();
  el.addEventListener("change", () => {
    set(el.checked);
    saveSettings();
  });
}
function syncChatSection(root) {
  const modeSel = root.querySelector("#ow_chat_mode");
  if (modeSel) modeSel.value = getMode();
  const worldDiv = root.querySelector("#ow_chat_world");
  if (worldDiv) {
    const settings = getSettings();
    const binding = chatMetadata()?.openworld;
    const world = binding?.worldId ? settings.worlds[binding.worldId] : null;
    worldDiv.textContent = world ? `World: ${world.displayName} (prefix ${world.prefix})` : "No world bound yet — minted on first write.";
  }
}
function mountSettingsDrawer(journal, queue) {
  if (document.getElementById(ROOT_ID)) return;
  const host = document.getElementById("extensions_settings2") ?? document.getElementById("extensions_settings");
  if (!host) return;
  const root = document.createElement("div");
  root.id = ROOT_ID;
  root.innerHTML = html();
  host.appendChild(root);
  const settings = getSettings();
  const q = (id) => root.querySelector(`#${id}`);
  const profileSel = root.querySelector("#ow_profile");
  profileSel.innerHTML = `<option value="">— none —</option>` + connectionProfiles().map((p) => `<option value="${esc(p.id)}">${esc(p.name ?? p.id)}</option>`).join("");
  profileSel.value = settings.extraction.profileId;
  profileSel.addEventListener("change", () => {
    settings.extraction.profileId = profileSel.value;
    saveSettings();
    journal.record("profile_set", { profile: profileSel.selectedOptions[0]?.textContent ?? profileSel.value, via: "drawer" });
  });
  bindCheck(q, "ow_autoExtract", () => settings.extraction.autoExtract, (v) => {
    settings.extraction.autoExtract = v;
  });
  bindCheck(q, "ow_includeUser", () => settings.extraction.includeUser, (v) => {
    settings.extraction.includeUser = v;
  });
  bindNum(q, "ow_minChars", () => settings.extraction.minChars, (v) => {
    settings.extraction.minChars = v;
  });
  bindNum(q, "ow_lag", () => settings.extraction.lag, (v) => {
    settings.extraction.lag = v;
  });
  bindNum(q, "ow_maxLookback", () => settings.extraction.maxLookback, (v) => {
    settings.extraction.maxLookback = v;
  });
  bindNum(q, "ow_triggerThreshold", () => settings.extraction.triggerThreshold, (v) => {
    settings.extraction.triggerThreshold = v;
  });
  bindNum(q, "ow_minEvidence", () => settings.candidacy.minEvidence, (v) => {
    settings.candidacy.minEvidence = v;
  });
  bindCheck(q, "ow_centralAtOne", () => settings.candidacy.centralAtOne, (v) => {
    settings.candidacy.centralAtOne = v;
  });
  bindNum(q, "ow_rejectCooldown", () => settings.candidacy.rejectCooldown, (v) => {
    settings.candidacy.rejectCooldown = v;
  });
  bindNum(q, "ow_maxInbox", () => settings.candidacy.maxInbox, (v) => {
    settings.candidacy.maxInbox = v;
  });
  bindNum(q, "ow_packSize", () => settings.backfill.packSize, (v) => {
    settings.backfill.packSize = v;
  });
  bindNum(q, "ow_bfParallel", () => settings.backfill.parallel, (v) => {
    settings.backfill.parallel = v;
  });
  bindNum(q, "ow_tokenThreshold", () => settings.compaction.tokenThreshold, (v) => {
    settings.compaction.tokenThreshold = v;
  });
  bindNum(q, "ow_maxPerRun", () => settings.compaction.maxPerRun, (v) => {
    settings.compaction.maxPerRun = v;
  });
  const newChats = root.querySelector("#ow_enableInNewChats");
  newChats.value = settings.enableInNewChats;
  newChats.addEventListener("change", () => {
    settings.enableInNewChats = newChats.value;
    saveSettings();
  });
  bindCheck(q, "ow_debugMode", () => settings.debugMode, (v) => {
    settings.debugMode = v;
    setDebugLogging(v);
  });
  const modeSel = root.querySelector("#ow_chat_mode");
  modeSel.addEventListener("change", () => {
    setMode(modeSel.value);
    journal.record("mode_set", { mode: modeSel.value, via: "drawer" });
  });
  root.querySelector("#ow_btn_inbox").addEventListener("click", () => void openInbox(journal));
  root.querySelector("#ow_btn_extract").addEventListener("click", () => {
    void runScan(journal, queue, { manual: true }).then((r) => toast("info", `Extraction: ${r}`));
  });
  root.querySelector("#ow_btn_backfill").addEventListener("click", () => {
    void startBackfill(journal, queue).then((r) => toast("info", `Backfill: ${r}`));
  });
  root.querySelector("#ow_btn_compact").addEventListener("click", () => {
    void runCompaction(journal).then((r) => toast("info", `Compaction: ${r}`));
  });
  for (const head of root.querySelectorAll(".ow-cat-head")) {
    head.addEventListener("click", () => head.parentElement?.classList.toggle("closed"));
  }
  root.querySelector(".inline-drawer-toggle").addEventListener("click", () => syncChatSection(root));
  onEvent("CHAT_CHANGED", () => syncChatSection(root));
  syncChatSection(root);
}
function mountWandButton(journal) {
  if (document.getElementById("ow_wand_inbox")) return;
  const menu = document.getElementById("extensionsMenu");
  if (!menu) return;
  const item = document.createElement("div");
  item.id = "ow_wand_inbox";
  item.className = "list-group-item flex-container flexGap5 interactable";
  item.title = "Review OpenWorld proposals";
  item.innerHTML = `<i class="fa-solid fa-inbox"></i><span>OpenWorld Inbox</span>`;
  item.addEventListener("click", () => void openInbox(journal));
  menu.appendChild(item);
}
class Journal {
  #store;
  #cap;
  constructor(store, cap = JOURNAL_CAP) {
    this.#store = store;
    this.#cap = cap;
  }
  record(event, data = {}) {
    const events = this.#store.get();
    const seq = (events.length > 0 ? events[events.length - 1].seq : 0) + 1;
    const entry = { at: Date.now(), seq, event, data };
    events.push(entry);
    if (events.length > this.#cap) events.splice(0, events.length - this.#cap);
    this.#store.set(events);
    return entry;
  }
  tail(n) {
    const events = this.#store.get();
    return events.slice(Math.max(0, events.length - n));
  }
  all() {
    return [...this.#store.get()];
  }
}
function chatJournalStore() {
  return {
    get() {
      const meta = chatMetadata();
      if (!Array.isArray(meta[JOURNAL_KEY])) meta[JOURNAL_KEY] = [];
      return meta[JOURNAL_KEY];
    },
    set(events) {
      chatMetadata()[JOURNAL_KEY] = events;
      saveMetadataDebounced();
    }
  };
}
function init() {
  const settings = getSettings();
  setDebugLogging(settings.debugMode);
  const journal = new Journal(chatJournalStore());
  const queue = makeQueue(journal);
  registerCommands(journal, queue);
  wireEvents(journal, queue);
  injectStyles();
  const mountUi = () => {
    try {
      mountSettingsDrawer(journal, queue);
      mountWandButton(journal);
    } catch (e) {
      error("UI mount failed", e);
    }
  };
  mountUi();
  onEvent("APP_READY", mountUi);
  log("OpenWorld Agent initialized. Drawer in Extensions panel; inbox in the wand menu; /ow-status for diagnostics.");
}
globalThis.openworldOnDisable = async function openworldOnDisable() {
  try {
    const { knownPrefixes: knownPrefixes2 } = await Promise.resolve().then(() => ledger);
    const { isManagedBook: isManagedBook2 } = await Promise.resolve().then(() => sandbox);
    const prefixes = knownPrefixes2();
    for (const book of activeBookNames()) {
      if (isManagedBook2(book, prefixes)) await setBookActive(book, false);
    }
    log("disabled: managed books deactivated");
  } catch (e) {
    error("disable hook failed", e);
  }
};
const INIT_FLAG = "__openworld_initialized";
if (!globalThis[INIT_FLAG]) {
  globalThis[INIT_FLAG] = true;
  try {
    init();
  } catch (e) {
    console.error("[OpenWorld] init failed", e);
  }
}
