/**
 * The ONLY module that touches SillyTavern globals. Everything else goes through
 * here so pure logic stays testable and ST API drift stays in one file.
 */

export function ctx(): any {
    return SillyTavern.getContext();
}

export function storage(): LocalForage {
    return SillyTavern.libs.localforage;
}

// ---------- settings ----------
export function extensionSettings(): Record<string, any> {
    return ctx().extensionSettings;
}

export function saveSettingsDebounced(): void {
    ctx().saveSettingsDebounced();
}

// ---------- chat metadata ----------
export function chatMetadata(): Record<string, any> {
    return ctx().chatMetadata;
}

export function saveMetadataDebounced(): void {
    const c = ctx();
    (c.saveMetadataDebounced ?? c.saveMetadata)();
}

export function currentChatId(): string | null {
    return ctx().chatId ?? null;
}

// ---------- events ----------
function eventName(c: any, name: string): string {
    return c.eventTypes?.[name] ?? c.event_types?.[name] ?? name;
}

export function onEvent(name: string, handler: (...args: any[]) => void): void {
    const c = ctx();
    c.eventSource.on(eventName(c, name), handler);
}

/** makeLast: run after other extensions' handlers (MessageSummarize's trick). */
export function onEventLast(name: string, handler: (...args: any[]) => void): void {
    const c = ctx();
    const es = c.eventSource;
    if (typeof es.makeLast === 'function') es.makeLast(eventName(c, name), handler);
    else es.on(eventName(c, name), handler);
}

// ---------- chat ----------
export function chat(): any[] {
    return ctx().chat ?? [];
}

export function saveChatDebounced(): void {
    ctx().saveChatDebounced?.();
}

/** Names that refer to the player: persona name + the {{user}} macro literal. */
export function playerNames(): string[] {
    const c = ctx();
    const names = new Set<string>();
    if (typeof c.name1 === 'string' && c.name1) names.add(c.name1);
    names.add('{{user}}');
    return [...names];
}

/** Cooperative-card marker (HintGrammar §5): grammar version string, or null. */
export function cardHintVersion(): string | null {
    const c = ctx();
    const character = c.characters?.[c.characterId];
    const version = character?.data?.extensions?.openworld?.hints;
    return typeof version === 'string' && version ? version : null;
}

// ---------- connection profiles / LLM ----------
export interface ConnectionProfile { id: string; name?: string }

export function connectionProfiles(): ConnectionProfile[] {
    return ctx().extensionSettings?.connectionManager?.profiles ?? [];
}

export function findProfile(idOrName: string): ConnectionProfile | null {
    const needle = idOrName.trim().toLowerCase();
    return connectionProfiles().find((p) =>
        p.id === idOrName || (p.name ?? '').toLowerCase() === needle,
    ) ?? null;
}

/**
 * One extraction call through the Connection Manager (the WREC/MessageSummarize
 * path). overridePayload spreads into the completion payload — json_schema for
 * providers that support native structured output.
 */
export async function sendCompletion(
    profileId: string,
    messages: { role: string; content: string }[],
    maxTokens: number,
    overridePayload: Record<string, unknown> = {},
): Promise<string | object> {
    const c = ctx();
    const service = c.ConnectionManagerRequestService;
    if (!service) throw new Error('ConnectionManagerRequestService unavailable — update SillyTavern');
    const result = await service.sendRequest(profileId, messages, maxTokens, { stream: false, extractData: true }, overridePayload);
    const content = (result as any)?.content;
    // With json_schema set, ST parses client-side and returns an OBJECT
    // (custom-request.js:490) — pass it through; callers validate with zod.
    if (content && typeof content === 'object') return content;
    if (typeof content !== 'string' || !content) throw new Error('empty response');
    return content;
}

// ---------- world info ----------
export async function loadBook(name: string): Promise<{ entries: Record<string, any> } | null> {
    try {
        return (await ctx().loadWorldInfo(name)) ?? null;
    } catch {
        return null;
    }
}

export async function saveBook(name: string, data: { entries: Record<string, any> }): Promise<void> {
    await ctx().saveWorldInfo(name, data, true);
    ctx().reloadWorldInfoEditor?.(name, false);
}

export async function bookNames(): Promise<string[]> {
    const c = ctx();
    try {
        if (typeof c.updateWorldInfoList === 'function') await c.updateWorldInfoList();
    } catch { /* non-fatal */ }
    const names = c.getWorldInfoNames?.() ?? c.world_names ?? [];
    return Array.isArray(names) ? [...names] : [];
}

/** Activate/deactivate a book in the global selection via the /world slash command —
 *  the stable public surface for this (see Docs/Research/ST-API-Spikes.md #3). */
export async function setBookActive(name: string, active: boolean): Promise<void> {
    const cmd = `/world silent=true state=${active ? 'on' : 'off'} ${name}`;
    const c = ctx();
    if (typeof c.executeSlashCommandsWithOptions === 'function') {
        await c.executeSlashCommandsWithOptions(cmd, { handleParserErrors: true, handleExecutionErrors: true });
    } else if (typeof c.executeSlashCommands === 'function') {
        await c.executeSlashCommands(cmd);
    }
}

export function activeBookNames(): string[] {
    // getContext() does NOT expose the global selection (verified against 1.18.0
    // st-context.js). Read the #world_info select instead — the exact surface the
    // /world command manipulates (option text = book name, prop('selected')).
    const options = document.querySelectorAll<HTMLOptionElement>('#world_info option:checked');
    return Array.from(options).map((o) => o.text.trim()).filter(Boolean);
}

// ---------- UI ----------
export function toast(kind: 'info' | 'success' | 'warning' | 'error', message: string): void {
    const t = (globalThis as any).toastr;
    if (t?.[kind]) t[kind](message, 'OpenWorld');
    else console.log(`[OpenWorld/${kind}] ${message}`);
}

/**
 * Show multiline command output in the chat as a system message. Slash-command
 * return values go to the STScript pipe and are INVISIBLE unless piped to /echo
 * — every user-facing command must call this explicitly.
 */
export function echoSystem(text: string): void {
    const c = ctx();
    if (typeof c.sendSystemMessage === 'function') {
        const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        c.sendSystemMessage('generic', `<pre style="white-space:pre-wrap">${escaped}</pre>`);
    } else {
        toast('info', text);
    }
}

// ---------- slash commands ----------
export function registerCommand(opts: {
    name: string;
    help: string;
    namedArgs?: { name: string; description: string; isRequired?: boolean; enumList?: string[] }[];
    unnamedRequired?: boolean;
    unnamedDescription?: string;
    callback: (named: Record<string, any>, unnamed: string) => Promise<string> | string;
}): void {
    const c = ctx();
    const { SlashCommandParser, SlashCommand, SlashCommandNamedArgument, SlashCommandArgument, ARGUMENT_TYPE } = c;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: opts.name,
        helpString: opts.help,
        returns: ARGUMENT_TYPE.STRING,
        namedArgumentList: (opts.namedArgs ?? []).map((a) =>
            SlashCommandNamedArgument.fromProps({
                name: a.name,
                description: a.description,
                typeList: [ARGUMENT_TYPE.STRING],
                isRequired: a.isRequired ?? false,
                enumList: a.enumList,
            }),
        ),
        unnamedArgumentList: opts.unnamedDescription
            ? [SlashCommandArgument.fromProps({
                description: opts.unnamedDescription,
                typeList: [ARGUMENT_TYPE.STRING],
                isRequired: opts.unnamedRequired ?? false,
                acceptsMultiple: true,
            })]
            : [],
        callback: async (named: Record<string, any>, unnamed: any) => {
            const text = Array.isArray(unnamed) ? unnamed.join(' ') : String(unnamed ?? '');
            return await opts.callback(named, text);
        },
    }));
}
