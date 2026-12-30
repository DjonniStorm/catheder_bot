[CmdletBinding(SupportsShouldProcess)]
param()

$ErrorActionPreference = 'Stop'
$python = (Get-Command python -ErrorAction Stop).Source
$powerShell = (Get-Command powershell.exe -ErrorAction Stop).Source
$launcher = Join-Path $PSScriptRoot 'start_services.ps1'
$taskName = 'Catheder News Services'
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$startup = [Environment]::GetFolderPath('Startup')
if (-not (Test-Path -LiteralPath $startup -PathType Container)) {
    throw 'Windows Startup folder was not found.'
}
$shortcutPath = Join-Path $startup 'Catheder News Services.lnk'
if ($PSCmdlet.ShouldProcess($taskName, 'Install scheduled task at user logon without a startup delay')) {
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutPath)
    if ((Test-Path -LiteralPath $shortcutPath) -and -not $shortcut.Arguments.Contains($launcher)) {
        throw "An unrelated shortcut already exists at $shortcutPath"
    }
    $arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "{0}" -Python "{1}"' -f $launcher, $python
    $action = New-ScheduledTaskAction -Execute $powerShell -Argument $arguments -WorkingDirectory $PSScriptRoot
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Start the department news REST service and Telegram client at user logon' -Force | Out-Null
    # Remove the old entry only after the replacement has been registered.
    if (Test-Path -LiteralPath $shortcutPath) {
        Remove-Item -LiteralPath $shortcutPath
    }
    Write-Output "Installed scheduled task: $taskName"
}
