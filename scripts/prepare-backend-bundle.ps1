$ErrorActionPreference = "Stop"

Write-Host "[1/3] Packaging Spring Boot ONNX backend JAR..." -ForegroundColor Cyan
mvn -f backend/pom.xml package -DskipTests -B
if ($LASTEXITCODE -ne 0) { throw "Maven package failed" }

$bundleDir = Join-Path $PSScriptRoot "..\build-resources\backend"
$jreDir = Join-Path $bundleDir "jre"
$jarTarget = Join-Path $bundleDir "lidar-detector-backend.jar"

if (Test-Path $bundleDir) {
  Remove-Item -Recurse -Force $bundleDir
}
New-Item -ItemType Directory -Path $bundleDir -Force | Out-Null

Write-Host "[2/3] Copying backend fat JAR..." -ForegroundColor Cyan
$builtJar = Get-ChildItem -Path (Join-Path $PSScriptRoot "..\backend\target") -Filter "lidar-detector-backend-*.jar" |
  Where-Object { $_.Name -notlike "*.original" } |
  Select-Object -First 1
if (-not $builtJar) { throw "Built backend JAR not found in backend/target" }
Copy-Item -Path $builtJar.FullName -Destination $jarTarget -Force

Write-Host "[3/3] Generating minimal Java 21 JRE via jlink..." -ForegroundColor Cyan
$modules = @(
  "java.base",
  "java.logging",
  "java.xml",
  "java.sql",
  "java.desktop",
  "java.management",
  "java.naming",
  "java.instrument",
  "java.net.http",
  "java.security.jgss",
  "jdk.crypto.ec",
  "jdk.crypto.cryptoki",
  "jdk.unsupported",
  "jdk.zipfs",
  "jdk.charsets"
) -join ","

jlink `
  --add-modules $modules `
  --output $jreDir `
  --strip-debug `
  --no-man-pages `
  --no-header-files `
  --compress=zip-6

if ($LASTEXITCODE -ne 0) { throw "jlink failed" }
Write-Host "Done! Bundled backend JAR + minimal JRE ready at: $bundleDir" -ForegroundColor Green
