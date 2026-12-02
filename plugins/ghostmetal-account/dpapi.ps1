$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'None'
try {
    [Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    [void][Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a')
    [void][Reflection.Assembly]::Load('System.Web.Extensions, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35')
    $serializer = [Web.Script.Serialization.JavaScriptSerializer]::new()
    $request = $serializer.DeserializeObject([Console]::In.ReadToEnd())
    if ($null -eq $request -or -not ($request -is [Collections.IDictionary])) { throw 'Invalid request' }
    if ($request['action'] -eq 'protect') {
        $bytes = [Text.Encoding]::Unicode.GetBytes([string]$request['value'])
        try {
            $cipher = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
            [Console]::Out.Write(([BitConverter]::ToString($cipher)).Replace('-', '').ToLowerInvariant())
        } finally { [Array]::Clear($bytes, 0, $bytes.Length) }
    } elseif ($request['action'] -eq 'unprotect') {
        $hex = [string]$request['value']
        if ($hex -notmatch '^(?:[0-9a-fA-F]{2})+$') { throw 'Invalid protected data' }
        $cipher = [byte[]]::new($hex.Length / 2)
        for ($i = 0; $i -lt $cipher.Length; $i++) { $cipher[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16) }
        $bytes = [Security.Cryptography.ProtectedData]::Unprotect($cipher, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
        try { [Console]::Out.Write([Text.Encoding]::Unicode.GetString($bytes)) }
        finally { [Array]::Clear($bytes, 0, $bytes.Length) }
    } else { throw 'Invalid action' }
} catch { [Console]::Error.Write('Protected credential operation failed'); exit 1 }
