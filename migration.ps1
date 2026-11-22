[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('Backup', 'Restore', 'Verify')]
    [string]$Action,
    [string]$KeyFile = (Join-Path $PSScriptRoot '.migration-key')
)

$ErrorActionPreference = 'Stop'
$keyPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($KeyFile)
$archive = Join-Path $PSScriptRoot 'migration-state.tar.gz.gpg'
$statePaths = @('.env', '.secrets', '.sessions', '.wwebjs_cache', 'profile.json', 'users')
$tar = (Get-Command tar.exe -ErrorAction Stop).Source
$gpg = (Get-Command gpg.exe -ErrorAction SilentlyContinue).Source
if (!$gpg) {
    $git = (Get-Command git.exe -ErrorAction Stop).Source
    $gpg = Join-Path (Split-Path (Split-Path $git)) 'usr/bin/gpg.exe'
    if (!(Test-Path -LiteralPath $gpg -PathType Leaf)) {
        throw 'Installe Git pour Windows avec GnuPG, ou ajoute gpg.exe au PATH.'
    }
}

function Invoke-Checked($Executable, $Arguments) {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Executable a échoué (code $LASTEXITCODE)." }
}

$cygpath = Join-Path (Split-Path $gpg) 'cygpath.exe'
function Get-GpgPath($Path) {
    if (Test-Path -LiteralPath $cygpath -PathType Leaf) {
        Invoke-Checked $cygpath @('-u', $Path)
    } else {
        $Path
    }
}

$tempRoot = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
$scratch = Join-Path $tempRoot ('stages-migration-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null
try {
    $gpgHome = (New-Item -ItemType Directory -Path (Join-Path $scratch 'gpg')).FullName
    $tarball = Join-Path $scratch 'state.tar.gz'
    $gpgOptions = @('--homedir', (Get-GpgPath $gpgHome), '--batch', '--yes', '--no-symkey-cache',
        '--pinentry-mode', 'loopback', '--passphrase-file', (Get-GpgPath $keyPath))
    $gpgTarball = Get-GpgPath $tarball

    if ($Action -eq 'Backup') {
        Push-Location -LiteralPath $PSScriptRoot
        try {
            $check = @'
import { accountInUse } from './account-lock.js'
import { listUsers } from './users.js'
const directories = ['.', ...(await listUsers()).map(id => 'users/' + id)]
if ((await Promise.all(directories.map(accountInUse))).some(Boolean)) {
  throw Error('Arrête les comptes avant de sauvegarder les profils Chrome.')
}
'@
            Invoke-Checked 'node.exe' @('--input-type=module', '-e', $check)
        } finally {
            Pop-Location
        }
        if (!(Test-Path -LiteralPath $keyPath -PathType Leaf)) {
            $random = [byte[]]::new(32)
            $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
            try { $rng.GetBytes($random) } finally { $rng.Dispose() }
            $key = [BitConverter]::ToString($random).Replace('-', '')
            $stream = [IO.File]::Open($keyPath, [IO.FileMode]::CreateNew)
            try {
                $bytes = [Text.Encoding]::ASCII.GetBytes($key + "`n")
                $stream.Write($bytes, 0, $bytes.Length)
            } finally { $stream.Dispose() }
        }
        $present = @($statePaths | Where-Object { Test-Path -LiteralPath (Join-Path $PSScriptRoot $_) })
        if (!$present) { throw 'Aucune donnée locale à sauvegarder.' }
        # Chrome reconstitue ses caches et ses composants téléchargés au démarrage.
        $exclude = @('DevToolsActivePort', 'Singleton*', 'LOCK', 'lockfile', 'Cache', 'Code Cache', 'GPUCache',
            'GPUPersistentCache', 'GrShaderCache', 'GraphiteDawnCache', 'ShaderCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
            'component_crx_cache', 'extensions_crx_cache', 'ActorSafetyLists', 'CertificateRevocation',
            'OnDeviceHeadSuggestModel', 'WasmTtsEngine', 'hyphen-data', 'ZxcvbnData',
            'commands_*', 'chat-*_*', 'link-*_*')
        $patterns = @($exclude | ForEach-Object { '--exclude=' + $_ })
        Invoke-Checked $tar (@('-czf', $tarball) + $patterns + @('-C', $PSScriptRoot) + $present)
        $candidate = Join-Path $scratch 'state.tar.gz.gpg'
        Invoke-Checked $gpg ($gpgOptions + @('--cipher-algo', 'AES256', '--compress-algo', 'none',
            '--output', (Get-GpgPath $candidate), '--symmetric', $gpgTarball))
        Move-Item -LiteralPath $candidate -Destination $archive -Force
        Write-Output ('Sauvegarde chiffrée créée ({0:N1} Mio).' -f ((Get-Item -LiteralPath $archive).Length / 1MB))
        return
    }

    if (!(Test-Path -LiteralPath $keyPath -PathType Leaf)) { throw 'Clé de restauration introuvable.' }
    Invoke-Checked $gpg ($gpgOptions + @('--output', $gpgTarball, '--decrypt', (Get-GpgPath $archive)))
    $stage = (New-Item -ItemType Directory -Path (Join-Path $scratch 'restore')).FullName
    Invoke-Checked $tar @('-xzf', $tarball, '-C', $stage)
    $entries = @(Get-ChildItem -LiteralPath $stage -Force)
    if (!$entries -or @($entries | Where-Object { $_.Name -notin $statePaths }).Count) {
        throw 'Contenu de sauvegarde inattendu.'
    }

    if ($Action -eq 'Verify') {
        Write-Output ('Archive déchiffrée et extraite avec succès ({0} fichiers).' -f
            @(Get-ChildItem -LiteralPath $stage -Recurse -Force -File).Count)
        return
    }
    foreach ($entry in $entries) {
        if (Test-Path -LiteralPath (Join-Path $PSScriptRoot $entry.Name)) {
            throw ("La restauration doit partir d’un clone neuf. Existe déjà · " + $entry.Name)
        }
    }
    foreach ($entry in $entries) {
        Move-Item -LiteralPath $entry.FullName -Destination $PSScriptRoot
    }
    Write-Output 'Données restaurées. Tu peux installer les dépendances et lancer le tableau de bord.'
} finally {
    if (Test-Path -LiteralPath $scratch) {
        $resolved = (Resolve-Path -LiteralPath $scratch).Path
        if ((Split-Path -Parent $resolved) -eq $tempRoot -and (Split-Path -Leaf $resolved) -like 'stages-migration-*') {
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
}
