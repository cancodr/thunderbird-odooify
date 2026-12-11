# Odooify selected artwork export, December 8, 2026. GPL-2.0.
# Windows-only asset preparation; normal Node tests/builds use the saved PNGs.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies @('System.Drawing.Common','System.Drawing.Primitives','System.Private.Windows.GdiPlus','System.Private.Windows.Core') -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
public static class OdooifyIconExport {
    public static void Export(string source, string output) {
        using (var original = new Bitmap(source)) {
            int minX=original.Width, minY=original.Height, maxX=-1, maxY=-1;
            for (int y=0; y<original.Height; y++) for (int x=0; x<original.Width; x++) {
                if (original.GetPixel(x,y).A <= 16) continue;
                minX=Math.Min(minX,x); minY=Math.Min(minY,y);
                maxX=Math.Max(maxX,x); maxY=Math.Max(maxY,y);
            }
            if (maxX < minX) throw new InvalidDataException("Selected icon has no visible artwork.");
            minX=Math.Max(0,minX-2); minY=Math.Max(0,minY-2);
            maxX=Math.Min(original.Width-1,maxX+2); maxY=Math.Min(original.Height-1,maxY+2);
            var crop = new Rectangle(minX,minY,maxX-minX+1,maxY-minY+1);
            foreach (int size in new int[]{16,32,48,96,128}) {
                using (var icon = new Bitmap(size,size,PixelFormat.Format32bppArgb)) {
                    using (var graphics = Graphics.FromImage(icon)) {
                        graphics.Clear(Color.Transparent);
                        graphics.CompositingMode=CompositingMode.SourceCopy;
                        graphics.CompositingQuality=CompositingQuality.HighQuality;
                        graphics.InterpolationMode=InterpolationMode.HighQualityBicubic;
                        graphics.PixelOffsetMode=PixelOffsetMode.HighQuality;
                        float available=size-2*Math.Max(1,(float)Math.Round(size*0.03));
                        float scale=available/Math.Max(crop.Width,crop.Height);
                        var destination=new RectangleF((size-crop.Width*scale)/2,(size-crop.Height*scale)/2,crop.Width*scale,crop.Height*scale);
                        graphics.DrawImage(original,destination,crop,GraphicsUnit.Pixel);
                    }
                    icon.Save(Path.Combine(output,"odooify-"+size+".png"),ImageFormat.Png);
                }
            }
        }
    }
}
'@
$projectRoot = Split-Path $PSScriptRoot -Parent
[OdooifyIconExport]::Export((Join-Path $projectRoot 'artwork/odooify-push-original.png'), (Join-Path $projectRoot 'icons'))
Write-Output 'Exported Odooify icons: 16, 32, 48, 96 and 128 pixels.'
