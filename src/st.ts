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
export function onEvent(name: string, handler: (...args: any[]) => void): void {
    const c = ctx();
    c.eventSource.on(c.eventTypes?.[name] ?? c.event_types?.[name] ?? name, handler);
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
    const sel = ctx().worldInfoSettings?.globalSelect ?? ctx().selected_world_info ?? [];
    return Array.isArray(sel) ? [...sel] : [];
}

// ---------- UI ----------
export function toast(kind: 'info' | 'success' | 'warning' | 'error', message: string): void {
    const t = (globalThis as any).toastr;
    if (t?.[kind]) t[kind](message, 'OpenWorld');
    else console.log(`[OpenWorld/${kind}] ${message}`);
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
