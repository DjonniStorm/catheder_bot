[CmdletBinding(SupportsShouldProcess)]
param()

$ErrorActionPreference = 'Stop'
$python = (Get-Command python -ErrorAction Stop).Source
$powerShell = (Get-Command powershell.exe -ErrorAction Stop).Source
$launcher = Join-Path $PSScriptRoot 'start_services.ps1'
$startup = [Environment]::GetFolderPath('Startup')
if (-not (Test-Path -LiteralPath $startup -PathType Container)) {
    throw 'Windows Startup folder was not found.'
}
$shortcutPath = Join-Path $startup 'Catheder News Services.lnk'
if ($PSCmdlet.ShouldProcess($shortcutPath, 'Install per-user startup shortcut')) {
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutPath)
    if ((Test-Path -LiteralPath $shortcutPath) -and -not $shortcut.Arguments.Contains($launcher)) {
        throw "An unrelated shortcut already exists at $shortcutPath"
    }
    $shortcut.TargetPath = $powerShell
    $shortcut.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "{0}" -Python "{1}"' -f $launcher, $python
    $shortcut.WorkingDirectory = $PSScriptRoot
    $shortcut.Description = 'Start the department news REST service and Telegram client'
    $shortcut.Save()
    Write-Output $shortcutPath
}
