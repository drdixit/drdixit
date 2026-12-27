# Updates the profile from this PC, because GitHub Actions is unavailable on the account.
#   Set up the hourly task:  powershell -ExecutionPolicy Bypass -File scripts\refresh.ps1 -Install
#   Remove it:               Unregister-ScheduledTask 'Update GitHub profile'
# It works in its own clone, so it never touches the folder you edit in.
# Needs git, node and a signed-in gh. The last run is logged in .git\refresh.log of that clone.
param(
  [switch]$Install,
  [string]$Remote = 'https://github.com/drdixit/drdixit',
  [string]$Clone = "$env:LOCALAPPDATA\drdixit-profile"
)
$ErrorActionPreference = 'Stop'

function Invoke-Checked([string]$exe, [string[]]$arguments) {
  $ErrorActionPreference = 'Continue' # so error text reaches the log instead of ending the run
  & $exe @arguments 2>&1 | ForEach-Object { "$_" } | Out-Host
  if ($LASTEXITCODE) { throw "$exe $($arguments -join ' ') failed ($LASTEXITCODE)" }
}

if ($Install) {
  if (-not (Test-Path "$Clone\.git")) { Invoke-Checked git @('clone', '--quiet', '-c', 'core.autocrlf=false', $Remote, $Clone) }
  # conhost --headless keeps a console window from flashing up every hour.
  $action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument (
    "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$Clone\scripts\refresh.ps1`" -Clone `"$Clone`"")
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Hours 1)
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
  Register-ScheduledTask -TaskName 'Update GitHub profile' -Action $action -Trigger $trigger -Settings $settings -Force
  return
}

Set-Location $Clone
Start-Transcript "$Clone\.git\refresh.log" -Force | Out-Null
try {
  Invoke-Checked git @('fetch', '--quiet', 'origin', 'main')
  Invoke-Checked git @('reset', '--quiet', '--hard', 'origin/main')

  $env:GITHUB_TOKEN = gh auth token
  if (-not $env:GITHUB_TOKEN) { throw 'gh is not signed in, run: gh auth login' }
  Invoke-Checked node @('scripts/profile.mjs')

  Invoke-Checked git @('add', 'README.md', 'assets')
  git diff --cached --quiet
  if ($LASTEXITCODE -eq 0) { 'Nothing changed'; return }
  Invoke-Checked git @('commit', '--quiet', '-m', 'Update profile')
  # Sign in through gh, so a run in the background never waits on a login window.
  Invoke-Checked git @('-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'push', '--quiet', 'origin', 'HEAD:main')
  'Pushed the new numbers'
} finally {
  Stop-Transcript | Out-Null
}
