import fs from "node:fs"
import path from "node:path"

const mobileRepo = path.resolve(process.argv[2] || "work/server-mobile")
const moduleDir = path.join(mobileRepo, "modules/seanime-server")
const swiftPath = path.join(moduleDir, "ios/SeanimeServerModule.swift")
let swift = fs.readFileSync(swiftPath, "utf8")

if (!swift.includes("private static func appendDiagnosticLog")) {
  const anchor = "  private static var crashDirURL: URL {\n    dataDirURL.appendingPathComponent(\"seanime-server-offline-logger/crash\", isDirectory: true)\n  }"
  if (!swift.includes(anchor)) throw new Error("Could not locate native crash-log directory")
  const replacement = `${anchor.replace("seanime-server-offline-logger/crash", "Tenji-Logs/crash")}

  // Documents/Tenji-Logs is exposed through the iOS Files app by the
  // accompanying Info.plist file-sharing settings. Keep logs independent of
  // the app process so zContainer closing Tenji does not erase diagnostics.
  private static var diagnosticsDirURL: URL {
    dataDirURL.appendingPathComponent("Tenji-Logs", isDirectory: true)
  }

  private static var diagnosticsLogURL: URL {
    diagnosticsDirURL.appendingPathComponent("startup.log")
  }

  private static let diagnosticsLock = NSLock()

  private static func appendDiagnosticLog(_ message: String) {
    diagnosticsLock.lock()
    defer { diagnosticsLock.unlock() }
    do {
      try FileManager.default.createDirectory(at: diagnosticsDirURL, withIntermediateDirectories: true)
      let timestamp = ISO8601DateFormatter().string(from: Date())
      let line = "[\\(timestamp)] \\(message.replacingOccurrences(of: "\\n", with: " "))\\n"
      let data = Data(line.utf8)
      if FileManager.default.fileExists(atPath: diagnosticsLogURL.path) {
        let handle = try FileHandle(forWritingTo: diagnosticsLogURL)
        try handle.seekToEnd()
        try handle.write(contentsOf: data)
        try handle.synchronize()
        try handle.close()
      } else {
        try data.write(to: diagnosticsLogURL, options: .atomic)
      }
    } catch {
      NSLog("[TenjiDiagnostics] Could not write log: %@", error.localizedDescription)
    }
  }

  static func readDiagnosticsLog() -> [String: Any] {
    appendDiagnosticLog("Diagnostics log requested")
    var sections: [String] = []
    let textURLs = [
      diagnosticsLogURL,
      diagnosticsDirURL.appendingPathComponent("go-startup.log")
    ]
    for url in textURLs {
      if let value = try? String(contentsOf: url, encoding: .utf8), !value.isEmpty {
        sections.append("===== \\(url.lastPathComponent) =====\\n\\(value)")
      }
    }
    let crashDirectoryURL = diagnosticsDirURL.appendingPathComponent("crash", isDirectory: true)
    if let urls = try? FileManager.default.contentsOfDirectory(at: crashDirectoryURL, includingPropertiesForKeys: nil) {
      for url in urls.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
        if let value = try? String(contentsOf: url, encoding: .utf8), !value.isEmpty {
          sections.append("===== crash/\\(url.lastPathComponent) =====\\n\\(value)")
        }
      }
    }
    let content = sections.joined(separator: "\\n\\n")
    return ["path": diagnosticsLogURL.path, "directory": diagnosticsDirURL.path, "content": content]
  }

  static func clearDiagnosticsLog() throws -> [String: Any] {
    try FileManager.default.createDirectory(at: diagnosticsDirURL, withIntermediateDirectories: true)
    try Data().write(to: diagnosticsLogURL, options: .atomic)
    appendDiagnosticLog("Log cleared")
    return readDiagnosticsLog()
  }`
  swift = swift.replace(anchor, replacement)
}

const insertLog = (before, line) => {
  if (!swift.includes(line)) {
    if (!swift.includes(before)) throw new Error("Could not locate Swift diagnostic insertion point: " + before)
    swift = swift.replace(before, line + "\n" + before)
  }
}
insertLog("    try ensureConfigFile()", '    appendDiagnosticLog("start requested port=\\(requestedPort)")')
insertLog("    lock.lock()\n    let shouldStartServer", '    appendDiagnosticLog("config ready; foreground startup prepared")')
insertLog("        MobileEnableCrashRecording(crashDirURL.path)", '        appendDiagnosticLog("foreground startup task entered")')
insertLog("        MobileStartServer(dataDirURL.path, cacheDirURL.path, requestedPort)", '        appendDiagnosticLog("Go crash recording enabled; calling MobileStartServer")')
insertLog("        // Startup may fail or the user may press Stop before this async block", '        appendDiagnosticLog("MobileStartServer returned to Swift")')
const failureAnchor = "  private static func handleFailure(_ reason: String) {"
if (!swift.includes('appendDiagnosticLog("native server failure:')) {
  if (!swift.includes(failureAnchor)) throw new Error("Could not locate Swift failure handler")
  swift = swift.replace(failureAnchor, failureAnchor + '\n    appendDiagnosticLog("native server failure: \\(reason)")')
}
insertLog('    setState("stopping", error: nil)', '    appendDiagnosticLog("stop requested")')
insertLog('    setState("stopped", error: nil)', '    appendDiagnosticLog("server stop completed")')

if (!swift.includes('AsyncFunction("readDiagnosticsLog")')) {
  const apiAnchor = '    AsyncFunction("getStatus") { () -> [String: Any] in\n      SeanimeServerRuntime.status()\n    }'
  if (!swift.includes(apiAnchor)) throw new Error("Could not locate Expo module API insertion point")
  swift = swift.replace(apiAnchor, apiAnchor + `

    AsyncFunction("readDiagnosticsLog") { () -> [String: Any] in
      SeanimeServerRuntime.readDiagnosticsLog()
    }

    AsyncFunction("clearDiagnosticsLog") { () -> [String: Any] in
      try SeanimeServerRuntime.clearDiagnosticsLog()
    }`)
}
fs.writeFileSync(swiftPath, swift)

const typesPath = path.join(moduleDir, "src/SeanimeServer.types.ts")
let types = fs.readFileSync(typesPath, "utf8")
if (!types.includes("readDiagnosticsLog()")) {
  types = types.replace("    getStatus(): Promise<SeanimeServerStatus>", "    getStatus(): Promise<SeanimeServerStatus>\n    readDiagnosticsLog(): Promise<{ path: string; directory: string; content: string }>\n    clearDiagnosticsLog(): Promise<{ path: string; directory: string; content: string }>")
  fs.writeFileSync(typesPath, types)
}
const indexPath = path.join(moduleDir, "src/index.ts")
let index = fs.readFileSync(indexPath, "utf8")
if (!index.includes("export async function readDiagnosticsLog")) {
  const anchor = "export async function getStatus(): Promise<SeanimeServerStatus> {\n    return requireModule().getStatus()\n}"
  if (!index.includes(anchor)) throw new Error("Could not locate TypeScript diagnostics API insertion point")
  index = index.replace(anchor, anchor + `

export async function readDiagnosticsLog() {
    return requireModule().readDiagnosticsLog()
}

export async function clearDiagnosticsLog() {
    return requireModule().clearDiagnosticsLog()
}`)
  fs.writeFileSync(indexPath, index)
}

const pluginPath = path.join(mobileRepo, "plugins/withSeanimeServerNative.js")
let plugin = fs.readFileSync(pluginPath, "utf8")
const plistAnchor = '        plist.UIBackgroundModes = Array.from(new Set([...currentModes, "audio"]))'
if (!plugin.includes("UIFileSharingEnabled")) {
  if (!plugin.includes(plistAnchor)) throw new Error("Could not locate iOS Info.plist patch point")
  plugin = plugin.replace(plistAnchor, `        // Tenji does not use audio or iOS background modes to keep the server alive.
        plist.UIBackgroundModes = currentModes.filter(mode => mode !== "audio")
        // Make Documents/Tenji-Logs browsable in the iOS Files app.
        plist.UIFileSharingEnabled = true
        plist.LSSupportsOpeningDocumentsInPlace = true`)
}
// Remove server-related Android background execution and battery-optimization workarounds.
plugin = plugin.replace(/^\s*checkPerm\(manifest, "android\.permission\.(?:FOREGROUND_SERVICE|FOREGROUND_SERVICE_DATA_SYNC|WAKE_LOCK|RECEIVE_BOOT_COMPLETED|REQUEST_IGNORE_BATTERY_OPTIMIZATIONS|POST_NOTIFICATIONS)"\)\n/gm, "")
if (/checkPerm\(manifest, "android\.permission\.(?:FOREGROUND_SERVICE|FOREGROUND_SERVICE_DATA_SYNC|WAKE_LOCK|RECEIVE_BOOT_COMPLETED|REQUEST_IGNORE_BATTERY_OPTIMIZATIONS|POST_NOTIFICATIONS)"/.test(plugin)) {
  throw new Error("Android background-service, boot, notification, or battery-optimization permission remains")
}
fs.writeFileSync(pluginPath, plugin)

for (const required of ["Tenji-Logs", "startup.log", "MobileEnableCrashRecording", "readDiagnosticsLog", "clearDiagnosticsLog", 'appendDiagnosticLog("foreground startup task entered")']) {
  if (!swift.includes(required)) throw new Error("Native diagnostics patch incomplete: " + required)
}
for (const forbidden of ["startSilentAudio", "stopSilentAudio", "audioPlayer", "AVAudioSession", "AVAudioPlayer", "UIApplication.shared.perform(#selector(URLSessionTask.suspend))", "exit(0)"]) {
  if (swift.includes(forbidden)) throw new Error("Forbidden keep-alive or forced-exit code remains in native bridge: " + forbidden)
}
if (plugin.includes('currentModes, "audio"')) {
  throw new Error("Audio background mode is still being added by the Seanime Expo plugin")
}
console.log("Installed persistent Tenji diagnostics; verified foreground-only server and no keep-alive/forced-exit code.")
