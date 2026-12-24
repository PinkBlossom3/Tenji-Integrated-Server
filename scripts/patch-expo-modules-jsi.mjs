import fs from "node:fs"
import path from "node:path"

const root = path.resolve(process.argv[2] || "work/tenji")
const packagePath = path.join(root, "node_modules/expo-modules-jsi/package.json")
const sourcePath = path.join(root, "node_modules/expo-modules-jsi/apple/Sources/ExpoModulesJSI/Runtime/Values/JavaScriptObject.swift")
if (!fs.existsSync(packagePath) || !fs.existsSync(sourcePath)) {
  throw new Error("expo-modules-jsi is not installed; run npm install before applying the Swift 6.2 compatibility patch")
}

const pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"))
let source = fs.readFileSync(sourcePath, "utf8")
const originalPointer = "nonisolated(unsafe) let slot = buffer.baseAddress!"
const addressCapture = "let slotAddress = UInt(bitPattern: slot)"
const encodeCall = "try encode(JavaScriptValue.Slot(slot), runtime)"
const pointerReconstruction = "let slot = UnsafeMutablePointer<facebook.jsi.Value>(bitPattern: slotAddress)!"

if (source.includes(pointerReconstruction) && source.includes(addressCapture)) {
  console.log(`expo-modules-jsi ${pkg.version}: Swift 6.2 pointer-transfer workaround already applied.`)
  process.exit(0)
}
if (!source.includes(originalPointer) || !source.includes(encodeCall)) {
  throw new Error(`Unexpected expo-modules-jsi ${pkg.version} JavaScriptObject.swift layout; refusing to apply an unverified patch`)
}

// Swift 6.2 rejects capturing the temporary non-Sendable pointer in the
// JavaScriptActor-isolated closure. Capture its integer address instead,
// then reconstruct the pointer synchronously inside assumeIsolated.
source = source.replace(
  originalPointer,
  "let slot = buffer.baseAddress!\n    // Pass the address as a plain integer so the isolated closure does not capture a non-Sendable pointer.\n    let slotAddress = UInt(bitPattern: slot)"
)
const callIndex = source.indexOf(encodeCall)
if (callIndex < 0 || source.indexOf(encodeCall, callIndex + encodeCall.length) !== -1) {
  throw new Error("Could not uniquely locate the JavaScriptActor encoding call")
}
source = source.slice(0, callIndex) + pointerReconstruction + "\n            " + source.slice(callIndex)
fs.writeFileSync(sourcePath, source)

if (!source.includes(pointerReconstruction) || !source.includes(addressCapture)) {
  throw new Error("Swift 6.2 compatibility patch verification failed")
}
console.log(`Patched expo-modules-jsi ${pkg.version} for the Xcode 26.3 / Swift 6.2 concurrency diagnostic.`)
