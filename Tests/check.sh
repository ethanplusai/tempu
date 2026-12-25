#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
for file in Web/*.js; do node --check "$file"; done
node --test Tests/*.cjs
./build.sh
swiftc -parse-as-library -swift-version 5 Studio/UpdatePackage.swift Tests/UpdateCheck.swift -o build/UpdateCheck
build/UpdateCheck
clang++ -std=c++17 -O3 -IVoice Tests/LiveKeys.cpp -o build/LiveKeys
build/LiveKeys
clang++ -std=c++17 -O3 -fobjc-arc -framework Foundation -framework AudioToolbox Tests/KeyQueue.mm -o build/KeyQueue
build/KeyQueue
clang++ -std=c++17 -O3 -IVoice Tests/VocalSweep.cpp -o build/VocalSweep
build/VocalSweep
swiftc -parse-as-library -swift-version 5 -import-objc-header Voice/Vocal.h build/Vocal.o -lc++ Tests/VoiceCheck.swift -o build/VoiceCheck
build/VoiceCheck
swift Tests/RenderParity.swift
# The WKWebView suite requires a logged-in Mac desktop and local audio devices.
if [[ "${1:-}" == "--headless" ]]; then exit 0; fi
swiftc -parse-as-library -swift-version 5 -import-objc-header Voice/KeyOutput.h build/KeyOutput.o -framework AudioToolbox -lc++ Studio/OutputRoute.swift Studio/LiveMonitor.swift Tests/CheckMonitor.swift -o build/CheckMonitor
build/CheckMonitor
"build/TEMPU.app/Contents/MacOS/TEMPU" --check "$@"
