import * as React from "react"
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Modal,
    Pressable,
    RefreshControl,
    Text,
    TextInput,
    View,
} from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import { ProfileSubpageHeader } from "@/components/features/profile/profile-menu"
import {
    useGetAllExtensions,
    useGetMarketplaceExtensions,
    useGrantPluginPermissions,
    useInstallExternalExtension,
    useInstallExternalExtensionRepository,
    useReloadExternalExtension,
    useUninstallExternalExtension,
} from "@/api/hooks/extensions.hooks"
import { useServerMutation } from "@/api/client/requests"
import { API_ENDPOINTS } from "@/api/generated/endpoints"
import type {
    Extension_Extension,
    Extension_InvalidExtension,
} from "@/api/generated/types"
import type { SetExternalExtensionDisabled_Variables } from "@/api/generated/endpoint.types"
import { getStoredString, removeStoredKey, setStoredString } from "@/atoms/storage"
import { subscribeWsMessage } from "@/api/components/websocket-hub"
import { toast } from "@/lib/utils/toast"

type Tab = "installed" | "marketplace"
type ExtensionRow = Extension_Extension & { disabled?: boolean; invalid?: Extension_InvalidExtension }

const TYPES: Record<string, string> = {
    plugin: "Plugin",
    "anime-torrent-provider": "Anime torrent provider",
    "manga-provider": "Manga provider",
    "onlinestream-provider": "Online streaming provider",
    "custom-source": "Custom source",
}

export default function ExtensionsPluginsScreen() {
    const [tab, setTab] = React.useState<Tab>("installed")
    const [search, setSearch] = React.useState("")
    const [marketplaceUrl, setMarketplaceUrl] = React.useState(() => getStoredString("tenji-extension-marketplace-url") ?? "")
    const [marketplaceDraft, setMarketplaceDraft] = React.useState(marketplaceUrl)
    const [manifestUri, setManifestUri] = React.useState("")
    const [repositoryUri, setRepositoryUri] = React.useState("")
    const [settingsOpen, setSettingsOpen] = React.useState(false)
    const [busyId, setBusyId] = React.useState<string | null>(null)
    const pendingGrantRef = React.useRef<string | null>(null)

    const all = useGetAllExtensions(false)
    const marketplace = useGetMarketplaceExtensions(marketplaceUrl || undefined)
    const install = useInstallExternalExtension()
    const installRepository = useInstallExternalExtensionRepository()
    const uninstall = useUninstallExternalExtension()
    const grant = useGrantPluginPermissions()
    const reload = useReloadExternalExtension()
    const setDisabled = useServerMutation<boolean, SetExternalExtensionDisabled_Variables>({
        endpoint: API_ENDPOINTS.EXTENSIONS.SetExternalExtensionDisabled.endpoint,
        method: "POST",
        mutationKey: [API_ENDPOINTS.EXTENSIONS.SetExternalExtensionDisabled.key],
    })

    const refresh = React.useCallback(async () => {
        await Promise.all([all.refetch(), marketplace.refetch()])
    }, [all.refetch, marketplace.refetch])

    React.useEffect(() => subscribeWsMessage(message => {
        if (message.type !== "grant-plugin-permission-check" || typeof message.payload !== "string") return
        const pendingId = pendingGrantRef.current
        if (!pendingId || !message.payload.startsWith(pendingId + "$$$")) return
        pendingGrantRef.current = null
        const token = message.payload.split("$$$")[1] ?? ""
        if (token) void grant.mutateAsync({ id: pendingId, clientId: "CODE:" + token }).then(refresh).catch(() => {})
    }), [grant.mutateAsync, refresh])

    const installedRows = React.useMemo<ExtensionRow[]>(() => {
        const data = all.data
        if (!data) return []
        const enabled = (data.extensions ?? []).map(ext => ({ ...ext, disabled: false }))
        const disabled = (data.disabledExtensions ?? []).map(ext => ({ ...ext, disabled: true }))
        const invalid = (data.invalidExtensions ?? []).map(item => ({ ...item.extension, invalid: item }))
        return [...enabled, ...disabled, ...invalid].sort((a, b) => a.name.localeCompare(b.name))
    }, [all.data])

    const installedIds = React.useMemo(() => new Set(installedRows.map(ext => ext.id)), [installedRows])
    const rows = React.useMemo(() => {
        const source = tab === "installed" ? installedRows : (marketplace.data ?? [])
        const term = search.trim().toLowerCase()
        return source.filter(ext => !term || [ext.name, ext.id, ext.description, ext.author].some(v => v?.toLowerCase().includes(term)))
    }, [tab, installedRows, marketplace.data, search])

    const runAction = async (id: string, action: () => Promise<unknown>, success: string) => {
        if (busyId) return
        setBusyId(id)
        try {
            await action()
            toast.success(success)
            await refresh()
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Extension action failed")
        } finally {
            setBusyId(null)
        }
    }

    const installManifest = (uri: string) => runAction(uri, () => install.mutateAsync({ manifestUri: uri }), "Extension installed")
    const installRepositoryUri = () => runAction(repositoryUri, () => installRepository.mutateAsync({ repositoryUri, install: true }), "Repository extensions installed")

    const requestPermission = (id: string) => {
        Alert.alert(
            "Grant plugin permissions?",
            "Only grant permissions to plugins you trust. This allows the plugin to access the capabilities listed by its author.",
            [
                { text: "Cancel", style: "cancel" },
                {
                    text: "Grant",
                    style: "default",
                    onPress: () => {
                        pendingGrantRef.current = id
                        void grant.mutateAsync({ id, clientId: "" }).then(async granted => {
                            if (granted) await refresh()
                        }).catch(() => { pendingGrantRef.current = null })
                    },
                },
            ],
        )
    }

    const renderItem = ({ item }: { item: ExtensionRow }) => {
        const isInstalled = installedIds.has(item.id)
        const busy = busyId === item.id
        const invalid = item.invalid
        const needsPermission = invalid?.code === "plugin_permissions_not_granted"
        return (
            <View className="rounded-xl border border-border bg-card p-4 gap-2">
                <View className="flex-row items-start gap-3">
                    <View className="h-11 w-11 rounded-lg bg-muted items-center justify-center">
                        <Text className="text-lg font-bold text-foreground">{item.name?.[0]?.toUpperCase() ?? "?"}</Text>
                    </View>
                    <View className="flex-1 gap-1">
                        <Text className="font-semibold text-foreground">{item.name}</Text>
                        <Text className="text-xs text-muted-foreground">{TYPES[item.type] ?? item.type} · {item.id}</Text>
                        {!!item.version && <Text className="text-xs text-muted-foreground">v{item.version}{item.author ? " · " + item.author : ""}</Text>}
                    </View>
                    {item.disabled ? <Text className="text-xs text-amber-400">Disabled</Text> : null}
                    {invalid ? <Text className="text-xs text-red-400">Needs attention</Text> : null}
                </View>
                {!!item.description && <Text className="text-sm text-muted-foreground">{item.description}</Text>}
                {invalid ? (
                    <Text className="text-xs text-red-300">{invalid.reason || invalid.code}</Text>
                ) : null}
                <View className="flex-row flex-wrap gap-2 pt-1">
                    {tab === "marketplace" ? (
                        <ActionButton label={isInstalled ? "Installed" : "Install"} disabled={isInstalled || !!busyId} loading={busy} onPress={() => void installManifest(item.manifestURI)} />
                    ) : (
                        <>
                            {needsPermission ? <ActionButton label="Review & grant permissions" disabled={!!busyId} onPress={() => requestPermission(item.id)} /> : null}
                            <ActionButton label={item.disabled ? "Enable" : "Disable"} disabled={!!busyId || !!invalid} loading={busy} onPress={() => void runAction(item.id, () => setDisabled.mutateAsync({ id: item.id, disabled: !item.disabled }), item.disabled ? "Extension enabled" : "Extension disabled")} />
                            <ActionButton label="Reload" disabled={!!busyId} loading={busy && false} onPress={() => void runAction(item.id, () => reload.mutateAsync({ id: item.id }), "Extension reloaded")} />
                            <ActionButton label="Uninstall" danger disabled={!!busyId} onPress={() => Alert.alert("Uninstall extension?", `Remove "${item.name}" from this Seanime server?`, [{ text: "Cancel", style: "cancel" }, { text: "Uninstall", style: "destructive", onPress: () => void runAction(item.id, () => uninstall.mutateAsync({ id: item.id }), "Extension uninstalled") }])} />
                        </>
                    )}
                </View>
            </View>
        )
    }

    const loading = tab === "installed" ? all.isLoading : marketplace.isLoading
    const error = tab === "installed" ? all.error : marketplace.error

    return (
        <SafeAreaView className="flex-1 bg-background">
            <ProfileSubpageHeader title="Extensions & Plugins" detail="Install and manage Seanime extensions on this device" />
            <View className="flex-row mx-4 mt-3 rounded-xl bg-muted p-1">
                <TabButton label="Installed" active={tab === "installed"} onPress={() => setTab("installed")} />
                <TabButton label="Marketplace" active={tab === "marketplace"} onPress={() => setTab("marketplace")} />
            </View>
            <View className="px-4 pt-3 gap-3">
                <TextInput
                    value={search}
                    onChangeText={setSearch}
                    placeholder={tab === "installed" ? "Search installed extensions…" : "Search marketplace…"}
                    placeholderTextColor="#888"
                    autoCapitalize="none"
                    className="rounded-xl border border-border bg-card px-4 py-3 text-foreground"
                />
                {tab === "marketplace" ? (
                    <View className="gap-2">
                        <TextInput value={manifestUri} onChangeText={setManifestUri} placeholder="Paste extension manifest URL" placeholderTextColor="#888" autoCapitalize="none" className="rounded-xl border border-border bg-card px-4 py-3 text-foreground" />
                        <View className="flex-row gap-2">
                            <ActionButton label="Install from URL" disabled={!manifestUri.trim() || !!busyId} onPress={() => void installManifest(manifestUri.trim())} />
                            <ActionButton label="Marketplace settings" disabled={!!busyId} onPress={() => { setMarketplaceDraft(marketplaceUrl); setSettingsOpen(true) }} />
                        </View>
                        <TextInput value={repositoryUri} onChangeText={setRepositoryUri} placeholder="Repository URL (optional)" placeholderTextColor="#888" autoCapitalize="none" className="rounded-xl border border-border bg-card px-4 py-3 text-foreground" />
                        <ActionButton label="Install repository extensions" disabled={!repositoryUri.trim() || !!busyId} onPress={() => void installRepositoryUri()} />
                    </View>
                ) : (
                    <ActionButton label="Refresh extensions" disabled={loading || !!busyId} onPress={() => void refresh()} />
                )}
                {error ? <Text className="text-sm text-red-400">{error.message}</Text> : null}
            </View>
            {loading ? <View className="flex-1 items-center justify-center"><ActivityIndicator size="large" /></View> : (
                <FlatList
                    data={rows}
                    keyExtractor={item => item.id}
                    renderItem={renderItem}
                    contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 48 }}
                    refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void refresh()} />}
                    ListEmptyComponent={<Text className="py-10 text-center text-sm text-muted-foreground">{tab === "installed" ? "No extensions installed yet." : "No marketplace extensions found."}</Text>}
                />
            )}
            <Modal visible={settingsOpen} transparent animationType="fade" onRequestClose={() => setSettingsOpen(false)}>
                <View className="flex-1 bg-black/70 justify-center px-5">
                    <View className="rounded-2xl bg-background border border-border p-4 gap-3">
                        <Text className="text-lg font-semibold text-foreground">Marketplace URL</Text>
                        <Text className="text-sm text-muted-foreground">Use the default Seanime marketplace or enter a custom marketplace URL.</Text>
                        <TextInput value={marketplaceDraft} onChangeText={setMarketplaceDraft} placeholder="https://…" placeholderTextColor="#888" autoCapitalize="none" className="rounded-xl border border-border px-3 py-3 text-foreground" />
                        <View className="flex-row flex-wrap gap-2">
                            <ActionButton label="Save URL" onPress={() => { const value = marketplaceDraft.trim(); setMarketplaceUrl(value); if (value) setStoredString("tenji-extension-marketplace-url", value); else removeStoredKey("tenji-extension-marketplace-url"); setSettingsOpen(false); setTimeout(() => void marketplace.refetch(), 0) }} />
                            <ActionButton label="Use default" onPress={() => { setMarketplaceUrl(""); removeStoredKey("tenji-extension-marketplace-url"); setMarketplaceDraft(""); setSettingsOpen(false); setTimeout(() => void marketplace.refetch(), 0) }} />
                            <ActionButton label="Cancel" danger onPress={() => setSettingsOpen(false)} />
                        </View>
                    </View>
                </View>
            </Modal>
        </SafeAreaView>
    )
}

function TabButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
    return <Pressable onPress={onPress} className={`flex-1 rounded-lg px-3 py-2.5 items-center ${active ? "bg-background" : ""}`}><Text className={`text-sm font-semibold ${active ? "text-foreground" : "text-muted-foreground"}`}>{label}</Text></Pressable>
}

function ActionButton({ label, onPress, disabled, loading, danger }: { label: string; onPress: () => void; disabled?: boolean; loading?: boolean; danger?: boolean }) {
    return <Pressable onPress={onPress} disabled={disabled} className={`rounded-lg px-3 py-2.5 border ${danger ? "border-red-500/40" : "border-border"} ${disabled ? "opacity-40" : ""}`}>{loading ? <ActivityIndicator size="small" /> : <Text className={`text-xs font-semibold ${danger ? "text-red-400" : "text-foreground"}`}>{label}</Text>}</Pressable>
}
