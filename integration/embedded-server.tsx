import * as React from "react"
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import { router } from "expo-router"
import { getStatus, startServer, type SeanimeServerStatus } from "seanime-server"
import { useSetServerStatus, useSetServerUrl } from "@/atoms/server.atoms"
import { toast } from "@/lib/utils/toast"

const LOCAL_URL = "http://127.0.0.1:43211"

export default function EmbeddedServerScreen() {
    const [status, setStatus] = React.useState<SeanimeServerStatus | null>(null)
    const [busy, setBusy] = React.useState(false)
    const setServerUrl = useSetServerUrl()
    const setServerStatus = useSetServerStatus()

    const refresh = React.useCallback(async () => {
        try {
            setStatus(await getStatus())
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not read server status")
        }
    }, [])

    React.useEffect(() => { void refresh() }, [refresh])

    const start = React.useCallback(async () => {
        setBusy(true)
        try {
            const next = await startServer({ port: 43211 })
            setStatus(next)
            await setServerStatus(null)
            await setServerUrl(LOCAL_URL)
            toast.success("Embedded Seanime server started")
            router.replace("/(app)/(tabs)/(library)" as never)
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not start embedded server")
            await refresh()
        } finally {
            setBusy(false)
        }
    }, [refresh, setServerStatus, setServerUrl])

    return (
        <SafeAreaView className="flex-1 bg-background">
            <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
                <Text className="text-2xl font-bold text-foreground">Embedded Seanime Server</Text>
                <Text className="text-sm text-muted-foreground">
                    Run the Seanime backend inside Tenji. Your library, downloads, and server data are stored in this app's local documents folder.
                </Text>
                <View className="rounded-xl border border-border p-4 gap-2">
                    <Text className="text-base font-semibold text-foreground">Server status</Text>
                    <Text className="text-sm text-muted-foreground">State: {status?.state ?? "Checking…"}</Text>
                    <Text className="text-sm text-muted-foreground">Address: {LOCAL_URL}</Text>
                    {status?.lastError ? <Text className="text-sm text-destructive">{status.lastError}</Text> : null}
                    <TouchableOpacity accessibilityRole="button" disabled={busy || status?.isRunning} onPress={() => void start()} className="mt-3 rounded-lg bg-primary p-3 items-center">
                        {busy ? <ActivityIndicator /> : <Text className="font-semibold text-primary-foreground">{status?.isRunning ? "Server is running" : "Start embedded server"}</Text>}
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => void refresh()} className="rounded-lg border border-border p-3 items-center">
                        <Text className="text-foreground">Refresh status</Text>
                    </TouchableOpacity>
                </View>
                <Text className="text-xs text-muted-foreground">
                    iOS may suspend background apps. The server bridge uses a background-audio keep-alive, but iOS can still terminate apps under system pressure.
                </Text>
            </ScrollView>
        </SafeAreaView>
    )
}
