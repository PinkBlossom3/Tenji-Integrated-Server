import * as React from "react"
import { ActivityIndicator, Alert, ScrollView, Text, TouchableOpacity, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import { copyToClipboard, getStatus, readDiagnosticsLog, startServer, stopServer, type SeanimeServerStatus } from "seanime-server"
import { useServerUrl, useSetServerUrl } from "@/atoms/server.atoms"
import { ProfileSubpageHeader } from "@/components/features/profile/profile-menu"
import { toast } from "@/lib/utils/toast"
import { useManualOfflineMode, useServerConnectionState } from "@/lib/offline"

const DEFAULT_PORT = 43211
const DEFAULT_URL = `http://127.0.0.1:${DEFAULT_PORT}`

type Reachability = "checking" | "connected" | "disconnected"

async function checkServerHealth(url: string): Promise<void> {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 4000)
    try {
        const response = await fetch(url + "/api/v1/status", { signal: controller.signal })
        if (!response.ok) throw new Error("HTTP " + response.status)
        const payload = await response.json() as { data?: { serverReady?: boolean } }
        if (payload.data?.serverReady !== true) throw new Error("Seanime is still initializing")
    } finally {
        clearTimeout(timeout)
    }
}

export default function EmbeddedServerScreen() {
    const configuredUrl = useServerUrl()
    const tenjiConnectionState = useServerConnectionState()
    const [, setManualOffline] = useManualOfflineMode()
    const setServerUrl = useSetServerUrl()
    const [nativeStatus, setNativeStatus] = React.useState<SeanimeServerStatus | null>(null)
    const [reachability, setReachability] = React.useState<Reachability>("checking")
    const [reachabilityError, setReachabilityError] = React.useState<string | null>(null)
    const [busy, setBusy] = React.useState(false)
    const [diagnosticsPath, setDiagnosticsPath] = React.useState("Documents/Tenji-Logs/startup.log")
    const refreshInFlight = React.useRef(false)
    const refreshRequested = React.useRef(false)
    const startInFlight = React.useRef(false)

    const refresh = React.useCallback(async () => {
        if (refreshInFlight.current) {
            refreshRequested.current = true
            return
        }
        refreshInFlight.current = true
        try {
            do {
                refreshRequested.current = false
                try {
                    const status = await getStatus()
                    setNativeStatus(status)
                    const url = status.url || DEFAULT_URL
                    try {
                        await checkServerHealth(url)
                        setReachability("connected")
                        setReachabilityError(null)
                        if (configuredUrl !== url) await setServerUrl(url)
                    } catch (error) {
                        setReachability("disconnected")
                        setReachabilityError(error instanceof Error ? error.message : "No response from local server")
                    }
                } catch (error) {
                    setNativeStatus(null)
                    setReachability("disconnected")
                    setReachabilityError(error instanceof Error ? error.message : "Native server module unavailable")
                }
            } while (refreshRequested.current)
        } finally {
            refreshInFlight.current = false
            if (refreshRequested.current) void refresh()
        }
    }, [configuredUrl, setServerUrl])

    React.useEffect(() => {
        void refresh()
        const timer = setInterval(() => { void refresh() }, 5000)
        return () => clearInterval(timer)
    }, [refresh])

    const start = React.useCallback(async () => {
        if (startInFlight.current) return
        startInFlight.current = true
        setBusy(true)
        try {
            // If the native process claims to be running but its HTTP health
            // endpoint is dead, stop it cleanly before attempting recovery.
            if (nativeStatus?.isRunning && reachability !== "connected") {
                await stopServer()
            }
            const started = await startServer({ port: DEFAULT_PORT })
            setNativeStatus(started)
            const url = started.url || DEFAULT_URL
            let ready = false
            const startupDeadline = Date.now() + 20000
            while (Date.now() < startupDeadline) {
                try {
                    await checkServerHealth(url)
                    ready = true
                    break
                } catch {
                    // Wait for the native Go server to finish starting.
                }
                await new Promise(resolve => setTimeout(resolve, 500))
            }
            if (!ready) throw new Error("Seanime did not become reachable within 20 seconds")
            await setServerUrl(url)
            setManualOffline(false)
            await refresh()
            toast.success("Embedded Seanime server started and connected")
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not start embedded Seanime server")
            await refresh()
        } finally {
            startInFlight.current = false
            setBusy(false)
        }
    }, [nativeStatus?.isRunning, reachability, refresh, setServerUrl, setManualOffline])

    const stop = React.useCallback(() => {
        Alert.alert(
            "Stop embedded server?",
            "This stops the Seanime backend inside Tenji. Your server data and downloads remain stored on this device.",
            [
                { text: "Cancel", style: "cancel" },
                {
                    text: "Stop server",
                    style: "destructive",
                    onPress: async () => {
                        setBusy(true)
                        try {
                            const stopped = await stopServer()
                            setNativeStatus(stopped)
                            setManualOffline(true)
                            await refresh()
                            toast.success("Embedded Seanime server stopped")
                        } catch (error) {
                            toast.error(error instanceof Error ? error.message : "Could not stop embedded Seanime server")
                            await refresh()
                        } finally {
                            setBusy(false)
                        }
                    },
                },
            ],
        )
    }, [refresh, setManualOffline])

    const loadDiagnostics = React.useCallback(async () => {
        try {
            const result = await readDiagnosticsLog()
            setDiagnosticsPath(result.path)
            if (!result.content) {
                toast.info("No startup events have been recorded yet")
                return
            }
            copyToClipboard(result.content)
            toast.success("Startup log copied to clipboard")
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not read startup log")
        }
    }, [])

    const running = nativeStatus?.isRunning === true
    const connected = reachability === "connected"

    return (
        <SafeAreaView className="flex-1 bg-background">
            <ProfileSubpageHeader title="Embedded Server" detail="Manage and verify the server running inside Tenji" />
            <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 14 }}>
                <View className="rounded-xl border border-border p-4 gap-3">
                    <Text className="text-base font-semibold text-foreground">Server process</Text>
                    <View className="flex-row items-center justify-between">
                        <Text className="text-sm text-muted-foreground">Runtime status</Text>
                        <Text className={running ? "text-sm font-semibold text-green-400" : "text-sm font-semibold text-amber-400"}>
                            {nativeStatus?.state ?? "Unavailable"}
                        </Text>
                    </View>
                    <View className="flex-row items-center justify-between">
                        <Text className="text-sm text-muted-foreground">Port</Text>
                        <Text className="text-sm text-foreground">{nativeStatus?.port ?? DEFAULT_PORT}</Text>
                    </View>
                    <View className="flex-row items-center justify-between">
                        <Text className="text-sm text-muted-foreground">Data directory</Text>
                        <Text numberOfLines={2} className="max-w-[65%] text-right text-xs text-muted-foreground">{nativeStatus?.dataDir ?? "Not available"}</Text>
                    </View>
                    {nativeStatus?.lastError ? <Text className="text-sm text-red-400">{nativeStatus.lastError}</Text> : null}
                </View>

                <View className="rounded-xl border border-border p-4 gap-3">
                    <Text className="text-base font-semibold text-foreground">Tenji connection</Text>
                    <View className="flex-row items-center justify-between">
                        <Text className="text-sm text-muted-foreground">App connection state</Text>
                        <Text className={tenjiConnectionState === "connected" ? "text-sm font-semibold text-green-400" : "text-sm font-semibold text-amber-400"}>{tenjiConnectionState}</Text>
                    </View>
                    <View className="flex-row items-center justify-between">
                        <Text className="text-sm text-muted-foreground">HTTP health check</Text>
                        <Text className={connected ? "text-sm font-semibold text-green-400" : "text-sm font-semibold text-red-400"}>
                            {reachability === "checking" ? "Checking…" : connected ? "Connected" : "Not connected"}
                        </Text>
                    </View>
                    <Text className="text-xs text-muted-foreground">Local address: {nativeStatus?.url || DEFAULT_URL}</Text>
                    <Text className="text-xs text-muted-foreground">Tenji is configured to use: {configuredUrl || "No server URL configured"}</Text>
                    {reachabilityError ? <Text className="text-xs text-red-400">Check failed: {reachabilityError}</Text> : null}
                    <Text className="text-xs text-muted-foreground">
                        Connected means the embedded backend answered its actual /api/v1/status endpoint, not merely that the native process reported itself as running.
                    </Text>
                </View>

                <TouchableOpacity accessibilityRole="button" disabled={busy || (running && (connected || reachability === "checking"))} onPress={() => void start()} className="rounded-xl bg-primary p-4 items-center">
                    {busy ? <ActivityIndicator /> : <Text className="font-semibold text-primary-foreground">{running && connected ? "Server is running" : running && reachability === "checking" ? "Checking server…" : running ? "Recover embedded server" : "Start embedded server"}</Text>}
                </TouchableOpacity>

                <TouchableOpacity accessibilityRole="button" disabled={busy || !running} onPress={stop} className="rounded-xl border border-red-500/50 p-4 items-center">
                    <Text className="font-semibold text-red-400">Stop embedded server{nativeStatus?.canStopWithoutExiting ? "" : " and close Tenji"}</Text>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => void refresh()} className="rounded-xl border border-border p-4 items-center">
                    <Text className="font-semibold text-foreground">Refresh status now</Text>
                </TouchableOpacity>
                <View className="rounded-xl border border-border p-4 gap-3">
                    <Text className="text-base font-semibold text-foreground">Crash diagnostics</Text>
                    <Text className="text-xs text-muted-foreground">
                        Startup events and native failure details are saved automatically. Copy the log here if Tenji closes before you can open Files.
                    </Text>
                    <Text selectable className="text-xs text-muted-foreground">{diagnosticsPath}</Text>
                    <TouchableOpacity accessibilityRole="button" onPress={() => void loadDiagnostics()} className="rounded-lg bg-primary p-3 items-center">
                        <Text className="font-semibold text-primary-foreground">Copy startup log</Text>
                    </TouchableOpacity>
                </View>

                <Text className="text-xs text-muted-foreground">
                    The embedded server can be stopped without closing Tenji. iOS may still suspend or terminate background apps, which can interrupt server availability.
                </Text>
            </ScrollView>
        </SafeAreaView>
    )
}
