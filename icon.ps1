# Render the same vector mark used by the title bar into a Windows multi-size icon.
Add-Type -AssemblyName PresentationCore,WindowsBase
$visual = New-Object System.Windows.Media.DrawingVisual
$dc = $visual.RenderOpen()
$bg = [Windows.Media.BrushConverter]::new().ConvertFromString('#292844')
$fg = [Windows.Media.BrushConverter]::new().ConvertFromString('#C4BDFF')
$accent = [Windows.Media.BrushConverter]::new().ConvertFromString('#FFB57A')
$dc.DrawRoundedRectangle($bg,$null,[Windows.Rect]::new(0,0,44,44),11,11)
$dc.DrawGeometry($fg,$null,[Windows.Media.Geometry]::Parse('M9 8 H16 V22 L22 16 H28 V21 L23 26 L34 36 H24 L16 28 V36 H9 Z'))
$dc.DrawRoundedRectangle($accent,$null,[Windows.Rect]::new(28,8,8,8),1,1)
$dc.Close()
$sizes = @(16,24,32,48,64,128,256)
$stream = [IO.File]::Create((Join-Path $PSScriptRoot 'k64.ico'))
$writer = [IO.BinaryWriter]::new($stream)
$writer.Write([int16]0)
$writer.Write([int16]1)
$writer.Write([int16]$sizes.Count)
$offset = 6+16*$sizes.Count
$buffers = @()
foreach($s in $sizes){
    $bmp = [Windows.Media.Imaging.RenderTargetBitmap]::new($s,$s,96*$s/44,96*$s/44,[Windows.Media.PixelFormats]::Pbgra32)
    $bmp.Render($visual)
    $encoder = [Windows.Media.Imaging.PngBitmapEncoder]::new()
    $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bmp))
    $memory = [IO.MemoryStream]::new()
    $encoder.Save($memory)
    $buffers += ,$memory.ToArray()
    $writer.Write([byte]($s%256))
    $writer.Write([byte]($s%256))
    $writer.Write([int16]0)
    $writer.Write([int16]1)
    $writer.Write([int16]32)
    $writer.Write([int]$memory.Length)
    $writer.Write([int]$offset)
    $offset += $memory.Length
}
foreach($buffer in $buffers){$writer.Write([byte[]]$buffer)}
$writer.Close()
[IO.File]::WriteAllBytes((Join-Path $PSScriptRoot 'native\icon.png'), $buffers[-1])
