# Rehearsal 1C: the app's Excel files under the PC's region setting. Exports each workbook to PDF through Excel itself,
# first with the current digit grouping (3;0, US), then with the Indian grouping (3;2;0, as on the accountant's PC set to
# English (India)), and restores the original value at the end, whatever happens.
$ErrorActionPreference = "Stop"
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class Nls {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern bool SetLocaleInfo(uint Locale, uint LCType, string lpLCData);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);
  public static void Broadcast() { UIntPtr r; SendMessageTimeout((IntPtr)0xffff, 0x1A, UIntPtr.Zero, "intl", 2, 5000, out r); }
}
"@
$LOCALE_USER_DEFAULT = 0x400; $LOCALE_SGROUPING = 0x10
$dir = "C:\Users\user\AppData\Local\Temp\claude\b7c401bba350143f\f50a777a-1df1-4f96-8937-5f0357326672\scratchpad\reh\out\xl"
$original = (Get-ItemProperty 'HKCU:\Control Panel\International').sGrouping
"original grouping: $original"
function Export-All($tag) {
  $xl = New-Object -ComObject Excel.Application
  $xl.Visible = $false; $xl.DisplayAlerts = $false
  try {
    foreach ($f in Get-ChildItem $dir -Filter *.xlsx) {
      $wb = $xl.Workbooks.Open($f.FullName, 0, $true)
      $sample = $wb.Worksheets.Item(1).UsedRange.Cells | Where-Object { $_.Value2 -is [double] -and [math]::Abs($_.Value2) -ge 100000 } | Select-Object -First 1
      if ($sample) { "  $($f.BaseName) [$tag]: $($sample.Address(0,0)) value $($sample.Value2) shows as '$($sample.Text)'" }
      $wb.ExportAsFixedFormat(0, (Join-Path $dir "$($f.BaseName)-$tag.pdf"))
      $wb.Close($false)
    }
  } finally { $xl.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($xl); [GC]::Collect() }
}
try {
  if ($env:ONLY_INDIA -ne "1") { Export-All "us" }
  for ($k = 0; $k -lt 30 -and (Get-Process EXCEL -ErrorAction SilentlyContinue); $k++) { Start-Sleep -Seconds 1 }
  "Excel processes still running before the Indian export: " + @(Get-Process EXCEL -ErrorAction SilentlyContinue).Count
  [void][Nls]::SetLocaleInfo($LOCALE_USER_DEFAULT, $LOCALE_SGROUPING, "3;2;0"); [Nls]::Broadcast()
  "grouping now: " + (Get-ItemProperty 'HKCU:\Control Panel\International').sGrouping
  Start-Sleep -Seconds 3
  Export-All "india"
} finally {
  [void][Nls]::SetLocaleInfo($LOCALE_USER_DEFAULT, $LOCALE_SGROUPING, $original); [Nls]::Broadcast()
  "restored grouping: " + (Get-ItemProperty 'HKCU:\Control Panel\International').sGrouping
}
