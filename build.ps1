# Build the portable Windows app. Requires MSVC, the Windows SDK and Rust.
param([switch]$Test, [string]$OutputDirectory = 'dist\k64-native')
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    if (!(Get-Command cargo -ErrorAction SilentlyContinue) -and (Test-Path '.build\cargo\bin\cargo.exe')) {
        $env:CARGO_HOME = Join-Path $PWD '.build\cargo'
        $env:RUSTUP_HOME = Join-Path $PWD '.build\rustup'
        $env:PATH = "$env:CARGO_HOME\bin;$env:PATH"
    }
    $target = Join-Path $PWD '.build\target'
    $dest = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
    New-Item -ItemType Directory -Path $dest,'.build' -Force | Out-Null
    $zip = Join-Path $PWD '.build\stockfish.zip'
    if (!(Test-Path -LiteralPath $zip)) {
        Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-windows-x86-64-universal.zip' -OutFile $zip
    }
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne '3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7') {
        throw 'Stockfish archive checksum mismatch. Remove .build\stockfish.zip and retry.'
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($zip)
    try {
        $entry = $archive.GetEntry('stockfish/stockfish-windows-x86-64-universal.exe')
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, "$dest\stockfish.exe", $true)
    } finally { $archive.Dispose() }

    cargo build --locked --release --manifest-path native/Cargo.toml --target-dir $target
    if ($LASTEXITCODE) { throw 'Rust build failed' }
    Copy-Item -LiteralPath "$target\release\k64.exe",'LICENSE','NOTICES.txt','assets\ROOK-LICENSE.txt','assets\Stockfish-AUTHORS.txt' -Destination $dest
    if ($Test) {
        $env:K64_TEST_ENGINE = "$dest\stockfish.exe"
        cargo test --locked --release --manifest-path native/Cargo.toml --target-dir $target
        if ($LASTEXITCODE) { throw 'Rust tests failed' }
        $proc = Start-Process -FilePath "$dest\k64.exe" -ArgumentList '--smoke' -WindowStyle Hidden -PassThru
        if (!$proc.WaitForExit(90000)) { $proc.Kill(); throw 'UI smoke test timed out' }
        Get-Content -LiteralPath 'k64-smoke.log'
        if ($proc.ExitCode -ne 0 -or (Get-Content 'k64-smoke.log' -Tail 1) -ne 'PASS') { throw 'UI smoke test failed' }
    }
    Write-Output "Built $dest\k64.exe"
} finally { Pop-Location }
