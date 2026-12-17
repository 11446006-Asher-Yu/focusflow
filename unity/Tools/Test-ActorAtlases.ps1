$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$actorRoot = Join-Path $PSScriptRoot '../Assets/Resources/World/Actors'
$atlases = Get-ChildItem -LiteralPath $actorRoot -Filter '*.png' -Recurse
$report = foreach ($file in $atlases) {
    $bitmap = [Drawing.Bitmap]::new($file.FullName)
    try {
        if ($bitmap.Width -ne 720 -or $bitmap.Height -ne 600) { throw "Incorrect 6 x 4 atlas dimensions: $($file.FullName)" }
        $hashes = [Collections.Generic.HashSet[string]]::new()
        for ($index = 0; $index -lt 24; $index++) {
            $region = [Drawing.Rectangle]::new(($index % 6) * 120, [Math]::Floor($index / 6) * 150, 120, 150)
            $tile = $bitmap.Clone($region, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
            $stream = [IO.MemoryStream]::new()
            try {
                $tile.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
                $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream.ToArray()))
                [void]$hashes.Add($hash)
            } finally { $tile.Dispose(); $stream.Dispose() }
        }
        if ($hashes.Count -ne 24) { throw "Only $($hashes.Count) distinct frames in $($file.FullName)" }
        "$($file.Directory.Name)/$($file.BaseName): 24 distinct frames"
    } finally { $bitmap.Dispose() }
}
$report
"PASS: $($atlases.Count) action atlases, $($atlases.Count * 24) distinct frames within their respective actions."
