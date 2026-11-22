$ErrorActionPreference = 'Stop'
$directory = Join-Path $PSScriptRoot '.secrets'
$file = Join-Path $directory 'telegram.env'
$null = [System.IO.Directory]::CreateDirectory($directory)
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = [System.Security.AccessControl.DirectorySecurity]::new()
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true, $false)
$rule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
$acl.AddAccessRule($rule)
Set-Acl -LiteralPath $directory -AclObject $acl
if (!(Test-Path -LiteralPath $file)) {
    $stream = [System.IO.File]::Open($file, 'CreateNew', 'Write', 'None')
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes("TELEGRAM_BOT_TOKEN=`r`n")
        $stream.Write($bytes, 0, $bytes.Length)
    } finally { $stream.Dispose() }
}
Write-Output $file
