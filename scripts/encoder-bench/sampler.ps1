# One line in (a root pid), one JSON line out: running CPU and GPU totals of that process tree.
# Totals rather than percentages, so two samples give an exact average over the time between them.
$engines = [Diagnostics.PerformanceCounterCategory]::new('GPU Engine')
$null = $engines.ReadCategory() # the first read takes seconds
$trees = @{}
[Console]::Out.WriteLine('{}')
while ($line = [Console]::In.ReadLine()) {
  $root = $line.Trim()
  if (-not $trees[$root]) {
    $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CommandLine
    $kinds = @{ $root = 'main' }
    do {
      $before = $kinds.Count
      foreach ($p in $all) {
        if ($kinds["$($p.ParentProcessId)"] -and -not $kinds["$($p.ProcessId)"]) {
          $kinds["$($p.ProcessId)"] = if ($p.CommandLine -match '--type=(\S+)') { $Matches[1] } else { 'other' }
        }
      }
    } while ($kinds.Count -ne $before)
    $trees[$root] = $kinds
  }
  $kinds = $trees[$root]
  $procs = @(foreach ($id in $kinds.Keys) {
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($p) {
      @{ pid = $id; kind = $kinds[$id]; cpuMs = $p.TotalProcessorTime.TotalMilliseconds; memMB = $p.PrivateMemorySize64 / 1MB
        atMs = [Diagnostics.Stopwatch]::GetTimestamp() / [Diagnostics.Stopwatch]::Frequency * 1000 }
    }
  })
  $gpu = @{}
  $gpuAt = 0
  foreach ($d in $engines.ReadCategory()['Running Time'].Values) {
    if ($d.InstanceName -match '^pid_(\d+)_.*engtype_(.+)$' -and $kinds[$Matches[1]]) {
      $gpu[$Matches[2]] = [long]$gpu[$Matches[2]] + $d.RawValue
      $gpuAt = $d.Sample.TimeStamp100nSec
    }
  }
  [Console]::Out.WriteLine((@{ procs = $procs; gpu = $gpu; gpuAt = $gpuAt } | ConvertTo-Json -Compress -Depth 4))
}
