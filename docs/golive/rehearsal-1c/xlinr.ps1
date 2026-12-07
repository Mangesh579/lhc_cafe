# Rehearsal 1C, second try: the whole English (India) locale, as on the accountant's PC. The user's region key is backed up
# first and restored at the end (Set-Culture back, then the backup imported), whatever happens.
$ErrorActionPreference = "Stop"
$dir = "C:\Users\user\AppData\Local\Temp\claude\b7c401bba350143f\f50a777a-1df1-4f96-8937-5f0357326672\scratchpad\reh\out\xl"
$backup = Join-Path $dir "international-backup.reg"
$before = Get-Culture
"culture before: $($before.Name)"
& reg.exe export "HKCU\Control Panel\International" $backup /y | Out-Null
"backup: $backup ($((Get-Item $backup).Length) bytes)"
try {
  Set-Culture en-IN
  Start-Sleep -Seconds 2
  "culture now (new processes): " + (powershell -NoProfile -Command "(Get-Culture).Name; (1234567.891).ToString('N2')")
  $xl = New-Object -ComObject Excel.Application
  $xl.Visible = $false; $xl.DisplayAlerts = $false
  try {
    foreach ($f in Get-ChildItem $dir -Filter *.xlsx) {
      $wb = $xl.Workbooks.Open($f.FullName, 0, $true)
      $cells = $wb.Worksheets.Item(1).UsedRange.Cells | Where-Object { $_.Value2 -is [double] -and [math]::Abs($_.Value2) -ge 100000 } | Select-Object -First 2
      foreach ($c in $cells) { "  $($f.BaseName) [en-IN]: $($c.Address(0,0)) value $($c.Value2) shows as '$($c.Text)'" }
      $wb.ExportAsFixedFormat(0, (Join-Path $dir "$($f.BaseName)-en-IN.pdf"))
      $wb.Close($false)
    }
  } finally { $xl.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($xl); [GC]::Collect() }
} finally {
  Set-Culture $before.Name
  & reg.exe import $backup 2>$null | Out-Null
  $i = Get-ItemProperty 'HKCU:\Control Panel\International'
  "restored: culture $((Get-Culture).Name), LocaleName $($i.LocaleName), sGrouping $($i.sGrouping), sCurrency $($i.sCurrency), sShortDate $($i.sShortDate)"
}
