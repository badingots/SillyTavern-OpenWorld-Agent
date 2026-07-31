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
function slugify(name) {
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
function onEvent(name, handler) {
  const c = ctx();
  c.eventSource.on(c.eventTypes?.[name] ?? c.event_types?.[name] ?? name, handler);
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
async function setBookActive(name, active) {
  const cmd = `/world silent=true state=${active ? "on" : "off"} ${name}`;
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
    worlds: {}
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
  return { ...defaultSettings(), ...current };
}
let cached = null;
function getSettings() {
  if (cached) return cached;
  const all = extensionSettings();
  cached = migrateSettings(all[MODULE]);
  all[MODULE] = cached;
  setDebugLogging(cached.debugMode);
  return cached;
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
  const active = new Set(activeBookNames());
  const desired = wantActive ? allBooks.filter((b) => bookBelongsToPrefix(b, boundPrefix)) : [];
  const desiredSet = new Set(desired);
  for (const book of active) {
    if (isManagedBook(book, prefixes) && !desiredSet.has(book)) {
      await setBookActive(book, false);
      journal.record("book_deactivated", { book, reason: desiredSet.size ? "other_world" : "mode_or_unbound" });
    }
  }
  for (const book of desired) {
    if (!active.has(book)) {
      await setBookActive(book, true);
      journal.record("book_activated", { book });
    }
  }
  debug("book activation synced", { boundPrefix, mode: binding?.mode ?? null, desired });
}
function contentHash(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = (h << 5) + h ^ text.charCodeAt(i);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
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
const normalize = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
function createEntity(ledger2, input) {
  const entity = {
    id: entityId(),
    slug: slugify(input.canonical),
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
  const needle = normalize(name);
  if (!needle) return null;
  for (const entity of Object.values(ledger2.registry)) {
    if (entity.state === "merged") continue;
    if (normalize(entity.canonical) === needle) return entity;
    if (entity.aliases.some((a) => normalize(a) === needle)) return entity;
  }
  return null;
}
function dedupeAliases(canonical, aliases) {
  const out = [];
  const seen = /* @__PURE__ */ new Set([normalize(canonical)]);
  for (const a of aliases) {
    const norm = normalize(a);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(a.trim());
  }
  return out;
}
function recordProjection(entity, kind, uid, content) {
  entity.entryRef = { kind, uid };
  entity.projHash = contentHash(content);
  entity.state = "promoted";
}
const MODES = ["on", "read-only", "off"];
const KINDS = ["character", "location", "item", "faction", "event"];
function registerCommands(journal) {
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
        `Registry: ${entities.length} entities (${entities.filter((e) => e.state === "promoted").length} promoted) · inbox: ${ledger2.inbox.length}`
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
      saveSettings();
      toast("info", `debugMode: ${settings.debugMode}`);
      return `debugMode: ${settings.debugMode}`;
    }
  });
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
  registerCommands(journal);
  onEvent("CHAT_CHANGED", () => {
    void (async () => {
      try {
        journal.record("chat_changed", { chat: currentChatId() });
        await syncBookActivation(journal);
      } catch (e) {
        error("CHAT_CHANGED handler failed", e);
      }
    })();
  });
  log("OpenWorld Agent initialized (M0). Commands: /ow-status /ow-mode /ow-add /ow-journal /ow-dump /ow-debug");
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
