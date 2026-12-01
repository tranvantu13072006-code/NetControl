param()
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\.local\assistant-groq'))
$secureKey = $null
$pointer = [IntPtr]::Zero
$keyBytes = $null
$taskExit = 0
$taskStage = 'GROQ_INPUT_FAILED'
$dialog = $null
try {
    Write-Host 'NetControl Final - Groq configuration (no Main startup or DB writes)'
    Write-Host 'Only filtered questions and intent slots leave the laptop. Backend tools stay read-only.'
    Write-Host 'Use a NEW key. Never reuse a key pasted into chat. No automatic paid fallback.'
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    [Windows.Forms.Application]::EnableVisualStyles()
    $dialog = New-Object Windows.Forms.Form
    $dialog.Text = 'NetControl Final - Groq (private key input)'
    $dialog.ClientSize = New-Object Drawing.Size(590,330)
    $dialog.StartPosition = 'CenterScreen'
    $dialog.FormBorderStyle = 'FixedDialog'
    $dialog.MaximizeBox = $false
    $dialog.Font = New-Object Drawing.Font('Segoe UI',10)
    $note = New-Object Windows.Forms.Label
    $note.SetBounds(20,15,550,48)
    $note.Text = 'Paste the FULL NEW key, starting with gsk_. Do not copy a masked key or its display name. The key never enters source or chat.'
    $modelLabel = New-Object Windows.Forms.Label
    $modelLabel.SetBounds(20,70,130,25)
    $modelLabel.Text = 'Model ID'
    $modelInput = New-Object Windows.Forms.TextBox
    $modelInput.SetBounds(155,67,410,28)
    $modelInput.Text = 'qwen/qwen3.8-27b'
    $keyLabel = New-Object Windows.Forms.Label
    $keyLabel.SetBounds(20,115,130,25)
    $keyLabel.Text = 'New API key'
    $keyInput = New-Object Windows.Forms.TextBox
    $keyInput.SetBounds(155,112,410,28)
    $keyInput.UseSystemPasswordChar = $true
    $keyInput.ShortcutsEnabled = $true
    $keyInput.MaxLength = 220
    $freeInput = New-Object Windows.Forms.CheckBox
    $freeInput.SetBounds(20,160,545,46)
    $freeInput.Text = 'I confirm this key belongs to a Free-quota project without paid billing. No automatic paid fallback.'
    $errorLabel = New-Object Windows.Forms.Label
    $errorLabel.SetBounds(20,215,545,40)
    $errorLabel.ForeColor = [Drawing.Color]::Firebrick
    $saveButton = New-Object Windows.Forms.Button
    $saveButton.SetBounds(300,275,130,35)
    $saveButton.Text = 'Save encrypted'
    $cancelButton = New-Object Windows.Forms.Button
    $cancelButton.SetBounds(440,275,125,35)
    $cancelButton.Text = 'Cancel'
    $cancelButton.DialogResult = [Windows.Forms.DialogResult]::Cancel
    $saveButton.Add_Click({
        if (-not $freeInput.Checked) { $errorLabel.Text = 'Please confirm Free quota using the checkbox.'; return }
        if (@('qwen/qwen3.8-27b','openai/gpt-oss-20b','openai/gpt-oss-120b') -notcontains $modelInput.Text.Trim()) { $errorLabel.Text = 'Choose one of the three approved Groq models: Qwen 3.8 27B, GPT-OSS 20B or GPT-OSS 120B.'; return }
        if ($keyInput.Text.Trim() -notmatch '^gsk_[A-Za-z0-9_-]{16,200}$') { $errorLabel.Text = 'Key format invalid. Paste the full new gsk_ key using Ctrl+V. Masked values such as **** cannot work.'; return }
        $dialog.DialogResult = [Windows.Forms.DialogResult]::OK
        $dialog.Close()
    })
    $dialog.Controls.AddRange(@($note,$modelLabel,$modelInput,$keyLabel,$keyInput,$freeInput,$errorLabel,$saveButton,$cancelButton))
    $dialog.AcceptButton = $saveButton
    $dialog.CancelButton = $cancelButton
    if ($dialog.ShowDialog() -ne [Windows.Forms.DialogResult]::OK) { throw 'GROQ_CONFIGURATION_CANCELLED' }
    $model = $modelInput.Text.Trim()
    $plainKey = $keyInput.Text.Trim()
    $keyInput.Clear()
    $taskStage = 'GROQ_DPAPI_PROTECTION_FAILED'
    Add-Type -AssemblyName System.Security
    $keyBytes = [Text.Encoding]::UTF8.GetBytes($plainKey)
    $protected = [Security.Cryptography.ProtectedData]::Protect($keyBytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    $taskStage = 'GROQ_PRIVATE_FOLDER_PROTECTION_FAILED'
    New-Item -ItemType Directory -Path $taskRoot -Force | Out-Null
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $current = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $system = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
    foreach ($identity in @($current, $system)) {
        $rule = New-Object Security.AccessControl.FileSystemAccessRule($identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
        $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $taskRoot -AclObject $acl
    $taskStage = 'GROQ_CONFIG_SAVE_FAILED'
    $file = Join-Path $taskRoot 'settings.dpapi.json'
    if (Test-Path -LiteralPath $file) {
        Copy-Item -LiteralPath $file -Destination (Join-Path $taskRoot ('settings.previous.' + (Get-Date -Format 'yyyyMMdd_HHmmss_fff') + '.dpapi.json')) -ErrorAction Stop
    }
    $fallbackModels = @('qwen/qwen3.8-27b','openai/gpt-oss-20b','openai/gpt-oss-120b') | Where-Object { $_ -ne $model }
    $settings = @{version=1;configurationId=[Guid]::NewGuid().ToString('N');enabled=$true;scope='MAIN_FILTERED_INTENTS';privacyVersion='filtered-intent-v1';freeQuotaConfirmed=$true;keyProtection='DPAPI_CURRENT_USER';model=$model;fallbackModels=@($fallbackModels);maxRequests=30;protectedKey=[Convert]::ToBase64String($protected);created=(Get-Date).ToUniversalTime().ToString('o')}
    $temporary = Join-Path $taskRoot ('settings.' + [Guid]::NewGuid().ToString('N') + '.tmp')
    [IO.File]::WriteAllText($temporary, ($settings | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $temporary -Destination $file -Force
    Write-Host 'GROQ_CONFIGURED: encrypted with Windows DPAPI for this Windows account.' -ForegroundColor Green
    Write-Host 'Main was not started. QA tests can now use the new key. Main reads it on its next authorized startup.'
    Write-Host 'A running backend must restart to load a replacement key. No key is saved in source/frontend.'
} catch {
    $safeCode = if ($_.Exception.Message -match '^GROQ_[A-Z_]+$') { $_.Exception.Message } else { $taskStage }
    Write-Host $safeCode -ForegroundColor Red
    Write-Host 'Configuration did not finish. Keep this window open; report only the error code, never the key.'
    $taskExit = 1
} finally {
    $plainKey = $null
    if ($keyBytes) { [Array]::Clear($keyBytes, 0, $keyBytes.Length) }
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    if ($secureKey) { $secureKey.Dispose() }
    if ($dialog) { $dialog.Dispose() }
    Read-Host 'Press Enter to close' | Out-Null
}
exit $taskExit

