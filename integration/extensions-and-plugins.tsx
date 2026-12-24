import * as React from "react"
import { ActivityIndicator, Alert, Image, Linking, Modal, ScrollView, Switch, Text, TextInput, TouchableOpacity, View } from "react-native"
import { useServerMutation } from "@/api/client/requests"
import { API_ENDPOINTS } from "@/api/generated/endpoints"
import type { Extension_Extension, Extension_InvalidExtension } from "@/api/generated/types"
import {
    useFetchExternalExtensionData,
    useGetAllExtensions,
    useGetExtensionUserConfig,
    useGetMarketplaceExtensions,
    useGetPluginSettings,
    useGrantPluginPermissions,
    useInstallExternalExtension,
    useInstallExternalExtensionRepository,
    useReloadExternalExtensions,
    useSaveExtensionUserConfig,
    useSetPluginSettingsPinnedTrays,
} from "@/api/hooks/extensions.hooks"
import { getClientIdentity } from "@/api/client/client-identity"
import { getStoredString, removeStoredKey, setStoredString } from "@/atoms/storage"
import { ProfileSubpageHeader } from "@/components/features/profile/profile-menu"
import { toast } from "@/lib/utils/toast"

const CATEGORIES = [
    ["all", "All"],
    ["plugin", "Plugins"],
    ["anime-torrent-provider", "Anime Torrents"],
    ["manga-provider", "Manga"],
    ["onlinestream-provider", "Online Streaming"],
    ["custom-source", "Custom Sources"],
] as const

type Tab = "installed" | "marketplace"

function ExtensionPreferences({ extension, onClose }: { extension: Extension_Extension; onClose: () => void }) {
    const { data, isLoading } = useGetExtensionUserConfig(extension.id)
    const save = useSaveExtensionUserConfig()
    const [values, setValues] = React.useState<Record<string, string>>({})
    React.useEffect(() => {
        const next: Record<string, string> = {}
        for (const field of data?.userConfig?.fields ?? []) {
            next[field.name] = data?.savedUserConfig?.values?.[field.name] ?? field.default ?? ""
        }
        setValues(next)
    }, [data])
    const fields = data?.userConfig?.fields ?? []
    return (
        <Modal visible transparent animationType="slide" onRequestClose={onClose}>
            <View className="flex-1 justify-end bg-black/70">
                <View className="max-h-[85%] rounded-t-3xl border border-border bg-background p-5">
                    <View className="flex-row items-center justify-between mb-4">
                        <Text className="text-lg font-bold text-foreground">{extension.name} preferences</Text>
                        <TouchableOpacity onPress={onClose}><Text className="text-primary">Close</Text></TouchableOpacity>
                    </View>
                    {isLoading ? <ActivityIndicator /> : fields.length === 0 ? (
                        <Text className="text-sm text-muted-foreground">This extension does not expose configurable preferences.</Text>
                    ) : (
                        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 14 }}>
                            {fields.map(field => (
                                <View key={field.name} className="gap-2">
                                    <Text className="text-sm font-semibold text-foreground">{field.label}</Text>
                                    {field.type === "switch" ? (
                                        <Switch value={(values[field.name] ?? field.default) === "true"} onValueChange={v => setValues(old => ({ ...old, [field.name]: v ? "true" : "false" }))} />
                                    ) : field.type === "select" && field.options ? (
                                        <View className="gap-2">
                                            {field.options.map(option => (
                                                <TouchableOpacity key={option.value} onPress={() => setValues(old => ({ ...old, [field.name]: option.value }))} className={`rounded-xl border p-3 ${(values[field.name] ?? field.default) === option.value ? "border-primary bg-primary/10" : "border-border"}`}>
                                                    <Text className="text-foreground">{option.label}</Text>
                                                </TouchableOpacity>
                                            ))}
                                        </View>
                                    ) : (
                                        <TextInput value={values[field.name] ?? field.default ?? ""} onChangeText={v => setValues(old => ({ ...old, [field.name]: v }))} placeholder={field.label} placeholderTextColor="#888" autoCapitalize="none" className="rounded-xl border border-border bg-card p-3 text-foreground" />
                                    )}
                                </View>
                            ))}
                            <TouchableOpacity disabled={save.isPending} onPress={() => save.mutate({ id: extension.id, version: data?.userConfig?.version ?? 0, values }, { onSuccess: onClose })} className="rounded-xl bg-primary p-4 items-center">
                                <Text className="font-semibold text-primary-foreground">{save.isPending ? "Saving…" : "Save preferences"}</Text>
                            </TouchableOpacity>
                        </ScrollView>
                    )}
                </View>
            </View>
        </Modal>
    )
}

export default function ExtensionsAndPluginsScreen() {
    const [tab, setTab] = React.useState<Tab>("installed")
    const [category, setCategory] = React.useState("all")
    const [language, setLanguage] = React.useState("all")
    const [search, setSearch] = React.useState("")
    const [marketplaceUrl, setMarketplaceUrl] = React.useState(getStoredString("marketplace-url") ?? "")
    const [marketplaceUrlDraft, setMarketplaceUrlDraft] = React.useState(getStoredString("marketplace-url") ?? "")
    const [showMarketplaceSettings, setShowMarketplaceSettings] = React.useState(false)
    const [manifestUrl, setManifestUrl] = React.useState("")
    const [manifestPreview, setManifestPreview] = React.useState<Extension_Extension | null>(null)
    const [repositoryUrl, setRepositoryUrl] = React.useState("")
    const [repositoryPreview, setRepositoryPreview] = React.useState<Extension_Extension[]>([])
    const [preferencesExtension, setPreferencesExtension] = React.useState<Extension_Extension | null>(null)

    const all = useGetAllExtensions(true)
    const marketplace = useGetMarketplaceExtensions(marketplaceUrl || undefined)
    const pluginSettings = useGetPluginSettings()
    const setPinnedTrays = useSetPluginSettingsPinnedTrays()
    const install = useInstallExternalExtension()
    const fetchManifest = useFetchExternalExtensionData(null)
    const installRepository = useInstallExternalExtensionRepository()
    const uninstall = useServerMutation<boolean, { id: string }>({
        endpoint: API_ENDPOINTS.EXTENSIONS.UninstallExternalExtension.endpoint,
        method: "POST",
    })
    const toggle = useServerMutation<boolean, { id: string; disabled: boolean }>({
        endpoint: API_ENDPOINTS.EXTENSIONS.SetExternalExtensionDisabled.endpoint,
        method: "POST",
    })
    const grant = useGrantPluginPermissions()
    const reload = useReloadExternalExtensions()
    const [busyId, setBusyId] = React.useState<string | null>(null)

    const installed = React.useMemo(() => [
        ...(all.data?.extensions ?? []).map(ext => ({ ext, disabled: false, invalid: undefined as Extension_InvalidExtension | undefined })),
        ...(all.data?.disabledExtensions ?? []).map(ext => ({ ext, disabled: true, invalid: undefined as Extension_InvalidExtension | undefined })),
        ...(all.data?.invalidExtensions ?? []).map(item => ({ ext: item.extension, disabled: false, invalid: item })),
        ...(all.data?.invalidUserConfigExtensions ?? []).map(item => ({ ext: item.extension, disabled: false, invalid: item })),
    ], [all.data])
    const installedIds = React.useMemo(() => new Set(installed.map(item => item.ext.id)), [installed])
    const safeUpdates = (all.data?.hasUpdate ?? []).filter(update => !all.data?.unsafeExtensions?.[update.extensionID])
    const source = tab === "installed" ? installed.map(item => item.ext) : marketplace.data ?? []
    const languages = Array.from(new Set(source.map(ext => ext.lang?.toLowerCase()).filter((value): value is string => !!value))).sort()
    const filtered = source.filter(ext => (category === "all" || ext.type === category) && (language === "all" || ext.lang?.toLowerCase() === language) && (!search.trim() || [ext.name, ext.id, ext.description].some(v => v?.toLowerCase().includes(search.trim().toLowerCase())))).sort((a,b) => a.name.localeCompare(b.name))
    const refresh = async () => { await Promise.all([all.refetch(), marketplace.refetch()]) }

    const perform = async (id: string, action: () => Promise<unknown>) => {
        if (busyId) return
        setBusyId(id)
        try { await action(); await refresh() }
        catch (error) { toast.error(error instanceof Error ? error.message : "Extension action failed") }
        finally { setBusyId(null) }
    }

    const installByManifest = (uri: string) => perform(uri, async () => {
        await install.mutateAsync({ manifestUri: uri })
        toast.success("Extension installed")
    })
    const uninstallById = (ext: Extension_Extension) => Alert.alert("Uninstall extension", `Uninstall "${ext.name}"?`, [
        { text: "Cancel", style: "cancel" },
        { text: "Uninstall", style: "destructive", onPress: () => void perform(ext.id, async () => { await uninstall.mutateAsync({ id: ext.id }); toast.success("Extension uninstalled") }) },
    ])
    const grantPermissions = (ext: Extension_Extension) => Alert.alert("Grant plugin permissions", `Allow "${ext.name}" to use the permissions listed in its manifest? Only grant permissions to plugins you trust.`, [
        { text: "Cancel", style: "cancel" },
        { text: "Grant", onPress: () => void perform(ext.id, async () => { await grant.mutateAsync({ id: ext.id, clientId: getClientIdentity().clientId }); toast.success("Plugin permissions granted") }) },
    ])

    return (
        <View className="flex-1 bg-background">
            <ProfileSubpageHeader title="Extensions & Plugins" detail="Install and manage Seanime plugins and content providers" />
            <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 14 }} keyboardShouldPersistTaps="handled">
                <View className="rounded-xl border border-border bg-card p-4 gap-2">
                    <Text className="font-semibold text-foreground">Full Seanime plugin interface</Text>
                    <Text className="text-xs text-muted-foreground">Plugins that provide their own custom trays or web panels use Seanime's web interface. Open it to access those plugin-specific screens; extension installation and settings remain available here in Tenji.</Text>
                    <TouchableOpacity onPress={() => { void Linking.openURL("http://127.0.0.1:43211").catch(error => toast.error(error instanceof Error ? error.message : "Could not open the Seanime interface.")) }} className="rounded-xl border border-border p-3 items-center">
                        <Text className="font-semibold text-foreground">Open Seanime web interface</Text>
                    </TouchableOpacity>
                </View>
                <View className="flex-row gap-2">
                    {(["installed", "marketplace"] as const).map(value => (
                        <TouchableOpacity key={value} onPress={() => { setTab(value); setCategory("all"); setLanguage("all") }} className={`flex-1 rounded-xl p-3 items-center ${tab === value ? "bg-primary" : "border border-border bg-card"}`}>
                            <Text className={tab === value ? "font-semibold text-primary-foreground" : "font-semibold text-foreground"}>{value === "installed" ? "Installed" : "Marketplace"}</Text>
                        </TouchableOpacity>
                    ))}
                </View>
                <View className="flex-row gap-2">
                    <TextInput value={search} onChangeText={setSearch} placeholder="Search extensions and plugins…" placeholderTextColor="#888" autoCapitalize="none" className="flex-1 rounded-xl border border-border bg-card px-3 py-3 text-foreground" />
                    <TouchableOpacity onPress={() => { setMarketplaceUrlDraft(marketplaceUrl); setShowMarketplaceSettings(true) }} className="rounded-xl border border-border px-3 justify-center"><Text className="text-foreground">URL</Text></TouchableOpacity>
                    <TouchableOpacity onPress={() => void refresh()} className="rounded-xl border border-border px-3 justify-center"><Text className="text-foreground">↻</Text></TouchableOpacity>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                    {CATEGORIES.map(([id,label]) => (
                        <TouchableOpacity key={id} onPress={() => setCategory(id)} className={`rounded-full border px-3 py-2 ${category === id ? "border-primary bg-primary/10" : "border-border"}`}>
                            <Text className={category === id ? "text-primary" : "text-muted-foreground"}>{label}</Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>
                {languages.length ? (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                        {[["all", "All languages"], ...languages.map(value => [value, value.toUpperCase()])].map(([value, label]) => (
                            <TouchableOpacity key={value} onPress={() => setLanguage(value)} className={`rounded-full border px-3 py-2 ${language === value ? "border-primary bg-primary/10" : "border-border"}`}>
                                <Text className={language === value ? "text-primary" : "text-muted-foreground"}>{label}</Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>
                ) : null}

                <View className="rounded-xl border border-border p-4 gap-3">
                    <Text className="text-sm font-semibold text-foreground">Install from manifest or repository</Text>
                    <TextInput value={manifestUrl} onChangeText={value => { setManifestUrl(value); setManifestPreview(null) }} placeholder="Manifest URL (extension.json)" placeholderTextColor="#888" autoCapitalize="none" className="rounded-xl border border-border bg-card p-3 text-foreground" />
                    <TouchableOpacity disabled={!manifestUrl.trim() || fetchManifest.isPending || !!busyId} onPress={() => { fetchManifest.mutate({ manifestUri: manifestUrl.trim() }, { onSuccess: data => setManifestPreview(data ?? null), onError: error => toast.error(error instanceof Error ? error.message : "Could not fetch extension manifest.") }) }} className="rounded-xl border border-border p-3 items-center">
                        <Text className="text-foreground">{fetchManifest.isPending ? "Looking up manifest…" : "Find manifest"}</Text>
                    </TouchableOpacity>
                    {manifestPreview ? (
                        <View className="gap-2">
                            <Text className="font-semibold text-foreground">{manifestPreview.name}</Text>
                            <Text className="text-xs text-muted-foreground">{manifestPreview.description}</Text>
                            <TouchableOpacity disabled={!!busyId || installedIds.has(manifestPreview.id)} onPress={() => void installByManifest(manifestPreview.manifestURI)} className="rounded-xl bg-primary p-3 items-center">
                                <Text className="font-semibold text-primary-foreground">{installedIds.has(manifestPreview.id) ? "Already installed" : "Install extension"}</Text>
                            </TouchableOpacity>
                        </View>
                    ) : null}
                    <TextInput value={repositoryUrl} onChangeText={value => { setRepositoryUrl(value); setRepositoryPreview([]) }} placeholder="Repository URL (JSON)" placeholderTextColor="#888" autoCapitalize="none" className="rounded-xl border border-border bg-card p-3 text-foreground" />
                    <TouchableOpacity disabled={!repositoryUrl.trim() || installRepository.isPending} onPress={() => installRepository.mutate({ repositoryUri: repositoryUrl.trim(), install: false }, { onSuccess: data => setRepositoryPreview(data?.extensions ?? []), onError: error => toast.error(error.message) })} className="rounded-xl border border-border p-3 items-center">
                        <Text className="text-foreground">{installRepository.isPending ? "Loading repository…" : "Preview repository"}</Text>
                    </TouchableOpacity>
                    {repositoryPreview.length ? (
                        <View className="gap-2">
                            <Text className="text-sm font-semibold text-foreground">{repositoryPreview.length} extensions found</Text>
                            {repositoryPreview.map(ext => <Text key={ext.id} className="text-xs text-muted-foreground">{ext.name} · {ext.type} · v{ext.version}</Text>)}
                            <TouchableOpacity disabled={installRepository.isPending} onPress={() => installRepository.mutate({ repositoryUri: repositoryUrl.trim(), install: true }, { onSuccess: async () => { toast.success("Repository extensions installed"); setRepositoryPreview([]); await refresh() }, onError: error => toast.error(error.message) })} className="rounded-xl bg-primary p-3 items-center">
                                <Text className="font-semibold text-primary-foreground">Install all from repository</Text>
                            </TouchableOpacity>
                        </View>
                    ) : null}
                </View>

                {tab === "installed" ? (
                    <TouchableOpacity disabled={all.isFetching} onPress={() => void all.refetch()} className="rounded-xl border border-border p-3 items-center">
                        <Text className="text-foreground">{all.isFetching ? "Checking for updates…" : "Check for updates"}</Text>
                    </TouchableOpacity>
                ) : null}
                {tab === "installed" && safeUpdates.length ? (
                    <TouchableOpacity disabled={!!busyId} onPress={() => void perform("updates", async () => { for (const update of safeUpdates) await install.mutateAsync({ manifestUri: update.manifestURI }) })} className="rounded-xl bg-primary/10 border border-primary/30 p-3 items-center">
                        <Text className="font-semibold text-primary">Update all safe extensions ({safeUpdates.length})</Text>
                    </TouchableOpacity>
                ) : null}
                {tab === "installed" ? (
                    <TouchableOpacity disabled={reload.isPending} onPress={() => reload.mutate(undefined, { onSuccess: refresh, onError: error => toast.error(error instanceof Error ? error.message : "Could not reload extensions.") })} className="rounded-xl border border-border p-3 items-center">
                        <Text className="text-foreground">Reload extensions</Text>
                    </TouchableOpacity>
                ) : null}

                {tab === "installed" && installed.some(item => item.ext.type === "plugin" && !item.invalid) ? (
                    <View className="rounded-xl border border-border p-4 gap-3">
                        <Text className="font-semibold text-foreground">Plugin tray settings</Text>
                        <Text className="text-xs text-muted-foreground">Choose which installed plugins appear as pinned trays in the Seanime interface. Disabled plugins cannot be newly pinned, but existing pins can be removed.</Text>
                        {pluginSettings.isLoading ? <ActivityIndicator /> : null}
                        {pluginSettings.isError ? (
                            <View className="gap-2">
                                <Text className="text-xs text-red-300">{pluginSettings.error instanceof Error ? pluginSettings.error.message : "Could not load plugin tray settings."}</Text>
                                <TouchableOpacity onPress={() => void pluginSettings.refetch()} className="rounded-lg border border-border p-2 items-center"><Text className="text-foreground">Retry tray settings</Text></TouchableOpacity>
                            </View>
                        ) : null}
                        {installed.filter(item => item.ext.type === "plugin" && !item.invalid).map(({ ext, disabled }) => {
                            const pinned = pluginSettings.data?.pinnedTrayPluginIds ?? []
                            const isPinned = pinned.includes(ext.id)
                            return (
                                <View key={ext.id} className="flex-row items-center justify-between">
                                    <Text className="flex-1 text-sm text-foreground">{ext.name}{disabled ? " · disabled" : ""}</Text>
                                    <Switch
                                        value={isPinned}
                                        disabled={setPinnedTrays.isPending || (disabled && !isPinned) || pluginSettings.isError}
                                        onValueChange={value => {
                                            const next = value ? [...new Set([...pinned, ext.id])] : pinned.filter(id => id !== ext.id)
                                            setPinnedTrays.mutate({ pinnedTrayPluginIds: next }, { onError: error => toast.error(error.message) })
                                        }}
                                    />
                                </View>
                            )
                        })}
                    </View>
                ) : null}

                {(all.isLoading || marketplace.isLoading) ? <ActivityIndicator /> : null}
                {tab === "installed" && all.isError ? (
                    <Text className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{all.error instanceof Error ? all.error.message : "Could not load installed extensions."}</Text>
                ) : null}
                {tab === "marketplace" && marketplace.isError ? (
                    <Text className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{marketplace.error instanceof Error ? marketplace.error.message : "Could not load the marketplace."}</Text>
                ) : null}
                {filtered.map(ext => {
                    const record = installed.find(item => item.ext.id === ext.id)
                    const invalid = record?.invalid
                    const isPlugin = ext.type === "plugin"
                    const permissionMissing = invalid?.code === "plugin_permissions_not_granted"
                    return (
                        <View key={ext.id} className="rounded-2xl border border-border bg-card p-4 gap-3">
                            <View className="flex-row items-center gap-3">
                                {ext.icon ? <Image source={{ uri: ext.icon }} className="h-11 w-11 rounded-xl" /> : <View className="h-11 w-11 rounded-xl bg-background items-center justify-center"><Text className="text-lg font-bold text-foreground">{ext.name.slice(0,1).toUpperCase()}</Text></View>}
                                <View className="flex-1 gap-1">
                                    <Text className="font-semibold text-foreground">{ext.name}</Text>
                                    <Text className="text-xs text-muted-foreground">{isPlugin ? "Plugin" : ext.type} · {ext.author || "Unknown author"} · v{ext.version}</Text>
                                </View>
                                {tab === "marketplace" ? (
                                    <TouchableOpacity disabled={installedIds.has(ext.id) || !!busyId} onPress={() => void installByManifest(ext.manifestURI)} className="rounded-lg bg-primary px-3 py-2">
                                        <Text className="font-semibold text-primary-foreground">{installedIds.has(ext.id) ? "Installed" : "Install"}</Text>
                                    </TouchableOpacity>
                                ) : ext.manifestURI === "builtin" ? <Text className="text-xs text-muted-foreground">Built-in</Text> : (
                                    <Switch value={!record?.disabled && !invalid} disabled={!!invalid || !!busyId} onValueChange={value => void perform(ext.id, async () => { await toggle.mutateAsync({ id: ext.id, disabled: !value }) })} />
                                )}
                            </View>
                            {!!ext.description && <Text className="text-sm text-muted-foreground">{ext.description}</Text>}
                            {isPlugin && ext.plugin?.permissions?.allow ? (
                                <View className="rounded-xl border border-border bg-background p-3 gap-1">
                                    <Text className="text-xs font-semibold text-foreground">Plugin permissions requested</Text>
                                    {!!ext.plugin.permissions.scopes?.length ? <Text className="text-xs text-muted-foreground">Scopes: {ext.plugin.permissions.scopes.join(", ")}</Text> : null}
                                    {!!ext.plugin.permissions.allow.networkAccess?.allowedDomains?.length ? <Text className="text-xs text-muted-foreground">Network: {ext.plugin.permissions.allow.networkAccess.allowedDomains.join(", ")}</Text> : null}
                                    {!!ext.plugin.permissions.allow.readPaths?.length ? <Text className="text-xs text-muted-foreground">Read files: {ext.plugin.permissions.allow.readPaths.join(", ")}</Text> : null}
                                    {!!ext.plugin.permissions.allow.writePaths?.length ? <Text className="text-xs text-muted-foreground">Write files: {ext.plugin.permissions.allow.writePaths.join(", ")}</Text> : null}
                                    {!!ext.plugin.permissions.allow.commandScopes?.length ? <Text className="text-xs text-muted-foreground">Command access: {JSON.stringify(ext.plugin.permissions.allow.commandScopes)}</Text> : null}
                                    {!!ext.plugin.permissions.allow.unsafeFlags?.length ? <Text className="text-xs text-amber-300">Unsafe capabilities: {JSON.stringify(ext.plugin.permissions.allow.unsafeFlags)}</Text> : null}
                                    {!!ext.plugin.permissions.allow.networkAccess?.reasoning ? <Text className="text-xs text-muted-foreground">{ext.plugin.permissions.allow.networkAccess.reasoning}</Text> : null}
                                </View>
                            ) : null}
                            {invalid ? <View className="rounded-xl bg-amber-500/10 p-3 gap-2"><Text className="text-sm text-amber-300">{invalid.pluginPermissionDescription || invalid.reason || invalid.code}</Text>{permissionMissing ? <TouchableOpacity onPress={() => grantPermissions(ext)} className="rounded-lg bg-amber-500/20 p-3 items-center"><Text className="font-semibold text-amber-200">Review and grant permissions</Text></TouchableOpacity> : null}</View> : null}
                            {tab === "installed" && ext.manifestURI !== "builtin" ? (
                                <View className="flex-row flex-wrap gap-2">
                                    <TouchableOpacity onPress={() => setPreferencesExtension(ext)} className="rounded-lg border border-border px-3 py-2"><Text className="text-foreground">Preferences</Text></TouchableOpacity>
                                    <TouchableOpacity onPress={() => uninstallById(ext)} className="rounded-lg border border-red-500/40 px-3 py-2"><Text className="text-red-400">Uninstall</Text></TouchableOpacity>
                                </View>
                            ) : null}
                        </View>
                    )
                })}
                {!filtered.length && !all.isLoading && !marketplace.isLoading && !(tab === "installed" ? all.isError : marketplace.isError) ? <Text className="py-10 text-center text-muted-foreground">No extensions found.</Text> : null}
            </ScrollView>

            <Modal visible={showMarketplaceSettings} transparent animationType="fade" onRequestClose={() => setShowMarketplaceSettings(false)}>
                <View className="flex-1 justify-center bg-black/70 px-6">
                    <View className="rounded-2xl border border-border bg-background p-5 gap-4">
                        <Text className="text-lg font-bold text-foreground">Marketplace settings</Text>
                        <Text className="text-sm text-muted-foreground">Set a custom marketplace registry URL. Leave blank to use Seanime's default marketplace.</Text>
                        <TextInput value={marketplaceUrlDraft} onChangeText={setMarketplaceUrlDraft} placeholder="https://…/marketplace.json" placeholderTextColor="#888" autoCapitalize="none" className="rounded-xl border border-border bg-card p-3 text-foreground" />
                        <View className="flex-row gap-2">
                            <TouchableOpacity onPress={() => { removeStoredKey("marketplace-url"); setMarketplaceUrl(""); setMarketplaceUrlDraft(""); setShowMarketplaceSettings(false) }} className="flex-1 rounded-xl border border-border p-3 items-center"><Text className="text-foreground">Reset</Text></TouchableOpacity>
                            <TouchableOpacity onPress={() => { const value = marketplaceUrlDraft.trim(); if (value) { try { const parsed = new URL(value); if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("Use an HTTP or HTTPS URL"); } catch { toast.error("Enter a valid HTTP or HTTPS marketplace URL."); return } } if (value) setStoredString("marketplace-url", value); else removeStoredKey("marketplace-url"); setMarketplaceUrl(value); setMarketplaceUrlDraft(value); setShowMarketplaceSettings(false) }} className="flex-1 rounded-xl bg-primary p-3 items-center"><Text className="font-semibold text-primary-foreground">Save</Text></TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>
            {preferencesExtension ? <ExtensionPreferences extension={preferencesExtension} onClose={() => setPreferencesExtension(null)} /> : null}
        </View>
    )
}
