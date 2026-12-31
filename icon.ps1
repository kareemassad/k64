# Render the same vector mark used by the title bar into a Windows multi-size icon.
Add-Type -AssemblyName PresentationCore,WindowsBase
$visual = New-Object System.Windows.Media.DrawingVisual
$dc = $visual.RenderOpen()
$bg = [Windows.Media.BrushConverter]::new().ConvertFromString('#14191B')
$fg = [Windows.Media.BrushConverter]::new().ConvertFromString('#7CE4B2')
$dc.DrawRoundedRectangle($bg,$null,[Windows.Rect]::new(0,0,44,44),9,9)
$dc.PushTransform([Windows.Media.TranslateTransform]::new(3,3))
$dc.DrawGeometry($fg,$null,[Windows.Media.Geometry]::Parse('M3 19 L15 6 16 1 21 6 C31 8 34 18 31 29 H12 C13 22 21 20 20 14 L14 19 7 23 Z M10 31 H33 L35 35 H8 Z'))
$dc.DrawEllipse($bg,$null,[Windows.Point]::new(14,12),1.7,1.7)
$dc.DrawGeometry($null,[Windows.Media.Pen]::new($bg,2),[Windows.Media.Geometry]::Parse('M24 11 Q29 16 28 24'))
$dc.Pop()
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
