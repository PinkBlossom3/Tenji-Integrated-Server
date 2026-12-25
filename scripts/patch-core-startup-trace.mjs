import fs from "node:fs"
import path from "node:path"

const backend = path.resolve(process.argv[2] || "work/seanime")
const appPath = path.join(backend, "internal/core/app.go")
let source = fs.readFileSync(appPath, "utf8")

if (!source.includes("tenjiStartupTrace")) {
  if (!source.includes('"time"')) {
    const importAnchor = '"sync/atomic"\n'
    if (!source.includes(importAnchor)) throw new Error("Could not add time import to core/app.go")
    source = source.replace(importAnchor, importAnchor + '\t"time"\n')
  }

  const functionAnchor = "func NewApp(configOpts *ConfigOptions, selfupdater *updater.SelfUpdater) *App {"
  if (!source.includes(functionAnchor)) throw new Error("Could not locate core.NewApp")

  const setup = [
    functionAnchor,
    '\ttraceDir := filepath.Join(configOpts.Flags.DataDir, "Tenji-Logs")',
    '\t_ = os.MkdirAll(traceDir, 0700)',
    '\ttenjiStartupTrace := func(stage string) {',
    '\t\tf, err := os.OpenFile(filepath.Join(traceDir, "go-startup.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)',
    '\t\tif err != nil { return }',
    '\t\t_, _ = f.WriteString(time.Now().UTC().Format(time.RFC3339Nano) + " core.NewApp: " + stage + "\\n")',
    '\t\t_ = f.Sync()',
    '\t\t_ = f.Close()',
    '\t}',
    '\ttenjiStartupTrace("entered")'
  ].join("\n")
  source = source.replace(functionAnchor, setup)

  const addBefore = (line, label) => {
    const needle = "\n\t" + line
    const replacement = '\n\ttenjiStartupTrace("' + label + '")' + needle
    if (source.includes(replacement)) return
    if (!source.includes(needle)) throw new Error("Missing core startup point: " + line)
    source = source.replace(needle, replacement)
  }
  const addAfter = (line, label) => {
    const replacement = line + '\n\ttenjiStartupTrace("' + label + '")'
    if (source.includes(replacement)) return
    const index = source.indexOf(line)
    if (index < 0) throw new Error("Missing core startup completion point: " + line)
    source = source.slice(0, index + line.length) + '\n\ttenjiStartupTrace("' + label + '")' + source.slice(index + line.length)
  }

  addBefore("cfg, err := NewConfig(configOpts, logger)", "initializing config")
  addAfter("cfg, err := NewConfig(configOpts, logger)", "config initialized")
  addBefore("database, err := db.NewDatabase(cfg.Data.AppDataDir, cfg.Database.Name, logger)", "initializing database")
  addAfter("database, err := db.NewDatabase(cfg.Data.AppDataDir, cfg.Database.Name, logger)", "database initialized")
  addBefore("fileCacher, err := filecache.NewCacher(cfg.Cache.Dir)", "initializing file cache")
  addBefore("localManager, err := local.NewManager(&local.NewManagerOptions{", "initializing local manager")
  addBefore("offlinePlatform, err := offline_platform.NewOfflinePlatform(localManager, anilistCWRef, logger)", "initializing offline platform")
  addBefore("simulatedPlatform, err := simulated_platform.NewSimulatedPlatform(localManager, anilistCWRef, extensionBankRef, logger, database)", "initializing simulated platform")
  addBefore("app = &App{", "constructing App state")
  addBefore("app.SyncSecurityConfig()", "syncing security config")
  addBefore("app.runMigrations()", "running database migrations")
  addBefore("app.initModulesOnce()", "initializing persistent modules")
  addBefore("app.InitOrRefreshModules()", "initializing settings modules")
  addBefore("LoadCustomSourceExtensions(extensionRepository)", "loading custom source extensions")
  addBefore("app.InitOrRefreshAnilistData()", "initializing AniList data")
  addBefore("app.InitOrRefreshMediastreamSettings()", "initializing media stream settings")
  addBefore("app.InitOrRefreshTorrentstreamSettings()", "initializing torrent stream settings")
  addBefore("app.InitOrRefreshDummyDebridSettings()", "initializing dummy debrid settings")
  addBefore("app.InitOrRefreshDebridSettings()", "initializing debrid settings")
  addBefore("app.performActionsOnce()", "running startup actions")
  addBefore("return app", "NewApp complete")

  fs.writeFileSync(appPath, source)
}

console.log("Instrumented Seanime core initialization stages.")
