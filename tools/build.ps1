param([string]$Root = 'D:\Temp\ExamReaderV2')
$ErrorActionPreference = 'Stop'
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-17'
$env:ANDROID_HOME = "$Root\sdk"
$env:ANDROID_USER_HOME = "$Root\android"
$env:GRADLE_USER_HOME = "$Root\gradle"
$env:npm_config_cache = "$Root\npm"
$env:TEMP = $env:TMP = "$Root\tmp"
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
New-Item -ItemType Directory -Force "$Root\app", "$Root\tmp" | Out-Null
Push-Location "$PSScriptRoot\.."
try {
    if ((Resolve-Path .).Path -ne (Resolve-Path "$Root\app").Path) {
        Copy-Item android,core,tests,src,index.js,package.json,package-lock.json,tsconfig.json,metro.config.js,babel.config.js -Destination "$Root\app" -Recurse -Force
    }
    Set-Location "$Root\app"
    npm.cmd ci --no-fund --no-audit
    if ($LASTEXITCODE) { throw 'npm ci' }
    npm.cmd run typecheck
    if ($LASTEXITCODE) { throw 'TypeScript' }
    npm.cmd test
    if ($LASTEXITCODE) { throw 'Tests' }
    Set-Location android
    .\gradlew.bat --max-workers=4 :app:assembleRelease
    if ($LASTEXITCODE) { throw 'Gradle' }
    Copy-Item app\build\outputs\apk\release\app-release.apk "$Root\ExamReader.apk" -Force
    Get-FileHash "$Root\ExamReader.apk"
} finally {
    Pop-Location
}
