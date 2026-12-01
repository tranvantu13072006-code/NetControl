param(
  [Parameter(Mandatory)][ValidateSet('install', 'status', 'start', 'stop', 'restart', 'uninstall')][string]$Action,
  [Parameter(Mandatory)][string]$Config,
  [string]$NodePath
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Get-AccountSid([string]$Account) {
  if ($Account -match '^S-\d-') { return $Account }
  return ([Security.Principal.NTAccount]::new($Account)).Translate([Security.Principal.SecurityIdentifier]).Value
}

function Stop-AgentTask($Task) {
  if ($Task.State -in 2, 4) {
    $Task.Stop(0)
    $limit = [DateTime]::UtcNow.AddSeconds(10)
    while ($Task.State -in 2, 4) {
      if ([DateTime]::UtcNow -ge $limit) { throw 'AGENT_TASK_STOP_TIMEOUT' }
      Start-Sleep -Milliseconds 150
    }
  }
}

function Start-AgentTask($Task) {
  if (!$Task.Enabled) { throw 'AGENT_TASK_DISABLED' }
  if ($Task.State -notin 2, 4) { $null = $Task.Run($null) }
}

try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'AGENT_WINDOWS_REQUIRED' }
  $configFile = (Resolve-Path -LiteralPath $Config).ProviderPath
  $agentScript = Join-Path $PSScriptRoot 'windows.mjs'
  $account = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $bytes = [Text.Encoding]::UTF8.GetBytes($account + '|' + $configFile.ToUpperInvariant())
  $hash = [Security.Cryptography.SHA256]::Create()
  try { $suffix = [BitConverter]::ToString($hash.ComputeHash($bytes)).Replace('-', '').Substring(0, 16) }
  finally { $hash.Dispose() }
  $name = 'NetControl-Agent-' + $suffix
  $arguments = '"{0}" run "{1}"' -f $agentScript, $configFile

  $scheduler = New-Object -ComObject 'Schedule.Service'
  $scheduler.Connect()
  $folder = $scheduler.GetFolder('\')
  $task = $null
  try { $task = $folder.GetTask($name) }
  catch {
    if ($_.Exception.HResult -ne -2147024894) { throw }
  }
  if ($task) {
    $definition = $task.Definition
    $exec = $definition.Actions.Item(1)
    if ((Get-AccountSid $definition.Principal.UserId) -ne $account -or $definition.Principal.LogonType -ne 3 -or
        $definition.Principal.RunLevel -ne 0 -or $definition.Settings.MultipleInstances -ne 2 -or $definition.Actions.Count -ne 1 -or
        $exec.Type -ne 0 -or $exec.Arguments -cne $arguments -or
        [IO.Path]::GetFileName($exec.Path) -ine 'node.exe') { throw 'AGENT_TASK_CONFLICT' }
  }

  if ($Action -eq 'install') {
    if ($task) { $NodePath = $exec.Path }
    if (!$NodePath) { $NodePath = (Get-Command node.exe -CommandType Application).Source }
    $nodeExe = (Resolve-Path -LiteralPath $NodePath).ProviderPath
    if ([IO.Path]::GetFileName($nodeExe) -ine 'node.exe') { throw 'AGENT_NODE_INVALID' }
    & $nodeExe $agentScript check $configFile
    if ($LASTEXITCODE -ne 0) { throw 'AGENT_TASK_IDENTITY_CHECK_FAILED' }

    if (!$task) {
      $definition = $scheduler.NewTask(0)
      $definition.RegistrationInfo.Description = 'NetControl workstation telemetry. Runs at sign-in of the enrolled Windows account.'
      $definition.Principal.UserId = $account
      $definition.Principal.LogonType = 3 # TASK_LOGON_INTERACTIVE_TOKEN
      $definition.Principal.RunLevel = 0 # TASK_RUNLEVEL_LUA
      $trigger = $definition.Triggers.Create(9) # TASK_TRIGGER_LOGON
      $trigger.UserId = $account
      $settings = $definition.Settings
      $settings.ExecutionTimeLimit = 'PT0S'
      $settings.MultipleInstances = 2 # TASK_INSTANCES_IGNORE_NEW
      $settings.DisallowStartIfOnBatteries = $false
      $settings.StopIfGoingOnBatteries = $false
      $exec = $definition.Actions.Create(0) # TASK_ACTION_EXEC
      $exec.Path = $nodeExe
      $exec.Arguments = $arguments
      $exec.WorkingDirectory = $PSScriptRoot
      $task = $folder.RegisterTaskDefinition($name, $definition, 2, $account, $null, 3, $null) # TASK_CREATE
    }
    Start-AgentTask $task
  } elseif (!$task) {
    if ($Action -in 'status', 'uninstall') {
      [pscustomobject]@{ Task = $name; State = 'NotInstalled' } | ConvertTo-Json -Compress
      return
    }
    throw 'AGENT_TASK_NOT_INSTALLED'
  } else {
    switch ($Action) {
      'start' { Start-AgentTask $task }
      'stop' { Stop-AgentTask $task }
      'restart' { Stop-AgentTask $task; Start-AgentTask $task }
      'uninstall' {
        Stop-AgentTask $task
        $folder.DeleteTask($name, 0)
        [pscustomobject]@{ Task = $name; State = 'NotInstalled' } | ConvertTo-Json -Compress
        return
      }
    }
  }
  $states = @('Unknown', 'Disabled', 'Queued', 'Ready', 'Running')
  [pscustomobject]@{ Task = $name; State = $states[$task.State]; LastTaskResult = $task.LastTaskResult } | ConvertTo-Json -Compress
} catch {
  $code = $_.Exception.Message
  if ($code -notmatch '^AGENT_[A-Z_]+$') { $code = 'AGENT_TASK_WINDOWS_ERROR' }
  [Console]::Error.WriteLine($code)
  exit 1
}
