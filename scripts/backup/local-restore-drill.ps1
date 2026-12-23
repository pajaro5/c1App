#Requires -Version 5.1
<#
.SYNOPSIS
  Prueba local del ciclo de copias y restauración de C1 Advanced (H-006).

.DESCRIPTION
  Levanta un PostgreSQL 17 efímero y la imagen de backups en Docker, crea una
  base de prueba con identidad e intentos simulados, hace una copia cifrada con
  age y la restaura en una base vacía. Después prueba:
    - la reaplicación de identity.erasure_log (el usuario borrado no vuelve), y
    - el fail-closed cuando quedan datos huérfanos de un usuario borrado.
  No usa Spaces, ni credenciales reales, ni la base de producción.

  Uso (desde la raíz del repo):
    pwsh scripts/backup/local-restore-drill.ps1
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/local-restore-drill.ps1
    pwsh scripts/backup/local-restore-drill.ps1 -Rebuild -Keep

  Requiere Docker en marcha. Con -Keep deja los contenedores y el directorio
  temporal para depurar (los nombres se imprimen al final).
#>
[CmdletBinding()]
param(
  [string]$Image = 'c1app-backup:local',
  [switch]$Rebuild,
  [switch]$Keep
)

$ErrorActionPreference = 'Stop'

function Invoke-External {
  param(
    [Parameter(Mandatory = $true)][string]$Exe,
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [switch]$AllowFail
  )
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $lines = & $Exe @Arguments 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }
  $text = ($lines -join "`n")
  if ($code -ne 0 -and -not $AllowFail) {
    throw ("Falló '{0} {1}' (código {2}):`n{3}" -f $Exe, ($Arguments -join ' '), $code, $text)
  }
  return [pscustomobject]@{ Code = $code; Output = $text }
}

function Assert-Contains {
  param([string]$Text, [string]$Needle, [string]$What)
  if ($Text -notmatch [regex]::Escape($Needle)) {
    throw ("Fallo la comprobación '{0}': no aparece '{1}' en:`n{2}" -f $What, $Needle, $Text)
  }
}

function Invoke-Sql {
  param([string]$Pg, [string]$Database, [string]$Sql)
  $result = Invoke-External -Exe 'docker' -Arguments @('exec', $Pg, 'psql', '-U', 'c1', '-d', $Database, '-v', 'ON_ERROR_STOP=1', '-Atqc', $Sql)
  return $result.Output.Trim()
}

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$suffix = [guid]::NewGuid().ToString('N').Substring(0, 8)
$network = "c1app-drill-net-$suffix"
$pg = "c1app-drill-pg-$suffix"
$tmp = Join-Path $env:TEMP "c1app-h006-drill-$suffix"
$pgUrl = "postgres://c1:c1@${pg}:5432/c1drill"
$failed = $false

try {
  $imageOk = $false
  if (-not $Rebuild) {
    $inspect = Invoke-External -Exe 'docker' -Arguments @('image', 'inspect', $Image) -AllowFail
    $imageOk = ($inspect.Code -eq 0)
  }
  if (-not $imageOk) {
    Write-Host "== Construyendo $Image"
    Invoke-External -Exe 'docker' -Arguments @('build', '-f', 'scripts/backup/Dockerfile', '-t', $Image, '.') | Out-Null
  }

  New-Item -ItemType Directory -Path $tmp | Out-Null
  Write-Host "== Creando PostgreSQL 17 efímero y red $network"
  Invoke-External -Exe 'docker' -Arguments @('network', 'create', $network) | Out-Null
  Invoke-External -Exe 'docker' -Arguments @(
    'run', '-d', '--name', $pg, '--network', $network,
    '-e', 'POSTGRES_USER=c1', '-e', 'POSTGRES_PASSWORD=c1', '-e', 'POSTGRES_DB=c1drill',
    'postgres:17-alpine'
  ) | Out-Null

  # Ojo: pg_isready puede responder durante la inicialización (servidor temporal)
  # y luego reiniciarse; esperamos a que una consulta real funcione.
  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    $check = Invoke-External -Exe 'docker' -Arguments @('exec', $pg, 'psql', '-U', 'c1', '-d', 'c1drill', '-Atqc', 'select 1') -AllowFail
    if ($check.Code -eq 0 -and $check.Output.Trim() -eq '1') { $ready = $true; break }
    Start-Sleep -Milliseconds 500
  }
  if (-not $ready) { throw 'PostgreSQL de prueba no arrancó a tiempo' }

  Write-Host '== Creando esquema y datos de prueba (identity.users, learner.attempts, identity.erasure_log)'
  $fixture = @'
create schema if not exists identity;
create schema if not exists learner;
create table identity.users (id uuid primary key, email text not null, created_at timestamptz not null default now());
create table learner.attempts (id uuid primary key, learner_id uuid not null, created_at timestamptz not null default now());
create table identity.erasure_log (user_id uuid primary key, erased_at timestamptz not null);
insert into identity.users (id, email) values
 ('11111111-1111-1111-1111-111111111111', 'a@example.test'),
 ('22222222-2222-2222-2222-222222222222', 'b@example.test'),
 ('33333333-3333-3333-3333-333333333333', 'c@example.test');
insert into learner.attempts (id, learner_id)
 select gen_random_uuid(), (array['11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333']::uuid[])[1 + (g % 3)]
 from generate_series(1, 10) g;
'@
  $fixturePath = Join-Path $tmp 'fixture.sql'
  Set-Content -Path $fixturePath -Value $fixture -Encoding Ascii
  Invoke-External -Exe 'docker' -Arguments @('cp', $fixturePath, "${pg}:/tmp/fixture.sql") | Out-Null
  Invoke-External -Exe 'docker' -Arguments @('exec', $pg, 'psql', '-U', 'c1', '-d', 'c1drill', '-v', 'ON_ERROR_STOP=1', '-q', '-f', '/tmp/fixture.sql') | Out-Null

  Write-Host '== Generando par de claves age dentro de la imagen de backups'
  Invoke-External -Exe 'docker' -Arguments @('run', '--rm', '--entrypoint', 'age-keygen', '-v', "${tmp}:/keys", $Image, '-o', '/keys/age-identity.txt') | Out-Null
  Invoke-External -Exe 'docker' -Arguments @('run', '--rm', '--entrypoint', 'sh', '-v', "${tmp}:/keys", $Image, '-c', 'age-keygen -y /keys/age-identity.txt > /keys/age-pub.txt') | Out-Null
  $pub = (Get-Content (Join-Path $tmp 'age-pub.txt') -Raw).Trim()

  function New-Backup {
    param([string]$OutDir)
    Remove-Item (Join-Path $tmp $OutDir) -Recurse -Force -ErrorAction SilentlyContinue
    $result = Invoke-External -Exe 'docker' -Arguments @(
      'run', '--rm', '--network', $network, '-v', "${tmp}:/out",
      '-e', "DATABASE_URL=$pgUrl", '-e', "BACKUP_AGE_RECIPIENT=$pub",
      '-e', 'BACKUP_UPLOAD=false', '-e', "BACKUP_LOCAL_OUTPUT_DIR=/out/$OutDir",
      '--entrypoint', '/usr/local/bin/backup-db.sh', $Image
    )
    Assert-Contains $result.Output 'OK: copia' "copia $OutDir"
    $dump = Get-ChildItem (Join-Path $tmp "$OutDir") -Filter '*.dump.age' | Select-Object -First 1
    if (-not $dump) { throw "No se generó el .dump.age en $OutDir" }
    $manifestPath = Join-Path $tmp (Join-Path $OutDir ($dump.Name -replace '\.dump\.age$', '.manifest.json'))
    if (-not (Test-Path $manifestPath)) { throw "No se generó el manifiesto en $OutDir" }
    $manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
    return [pscustomobject]@{ Dump = $dump; Manifest = $manifest; Output = $result.Output }
  }

  function Restore-Backup {
    param([string]$DumpName, [string]$OutDir, [string]$TargetDb)
    return Invoke-External -Exe 'docker' -Arguments @(
      'run', '--rm', '--network', $network, '-v', "${tmp}:/work",
      '-e', "DATABASE_URL=$pgUrl",
      '--entrypoint', '/usr/local/bin/restore-db.sh', $Image,
      '--file', "/work/$OutDir/$DumpName", '--identity', '/work/age-identity.txt', '--target-db', $TargetDb
    ) -AllowFail
  }

  function New-TargetDb {
    param([string]$Name)
    Invoke-External -Exe 'docker' -Arguments @('exec', $pg, 'createdb', '-U', 'c1', $Name) | Out-Null
  }

  Write-Host '== Caso 1: copia y restauración en base vacía'
  $b1 = New-Backup 'backups1'
  if ($b1.Manifest.counts_before_dump.'learner.attempts' -ne 10) { throw 'El manifiesto no registra 10 attempts' }
  if ($b1.Manifest.counts_before_dump.'identity.users' -ne 3) { throw 'El manifiesto no registra 3 usuarios' }
  $localFiles = (Get-ChildItem (Join-Path $tmp 'backups1') | Select-Object -ExpandProperty Name)
  if ($localFiles -match '\.dump$') { throw 'Quedó un dump en claro en la salida local' }
  New-TargetDb 'c1_restore_1'
  $r1 = Restore-Backup -DumpName $b1.Dump.Name -OutDir 'backups1' -TargetDb 'c1_restore_1'
  if ($r1.Code -ne 0) { throw "La restauración 1 falló:`n$($r1.Output)" }
  Assert-Contains $r1.Output 'RESTORE OK' 'restauración 1'
  Assert-Contains $r1.Output 'attempts 10 = 10' 'verificación de attempts'
  if ((Invoke-Sql $pg 'c1_restore_1' 'select count(*) from learner.attempts') -ne '10') { throw 'attempts restaurados != 10' }
  if ((Invoke-Sql $pg 'c1_restore_1' 'select count(*) from identity.users') -ne '3') { throw 'usuarios restaurados != 3' }
  Write-Host '   OK: attempts 10 = 10, usuarios 3, sin dump en claro'

  Write-Host '== Caso 2: erasure_log se reaplica y el usuario borrado no vuelve'
  Invoke-Sql $pg 'c1drill' "insert into identity.erasure_log (user_id, erased_at) values ('11111111-1111-1111-1111-111111111111', now()); delete from learner.attempts where learner_id = '11111111-1111-1111-1111-111111111111'; delete from identity.users where id = '11111111-1111-1111-1111-111111111111';" | Out-Null
  $b2 = New-Backup 'backups2'
  New-TargetDb 'c1_restore_2'
  $r2 = Restore-Backup -DumpName $b2.Dump.Name -OutDir 'backups2' -TargetDb 'c1_restore_2'
  if ($r2.Code -ne 0) { throw "La restauración 2 falló:`n$($r2.Output)" }
  Assert-Contains $r2.Output 'RESTORE OK' 'restauración 2'
  if ((Invoke-Sql $pg 'c1_restore_2' 'select count(*) from identity.users') -ne '2') { throw 'usuarios restaurados != 2' }
  if ((Invoke-Sql $pg 'c1_restore_2' 'select count(*) from learner.attempts') -ne '7') { throw 'attempts restaurados != 7' }
  if ((Invoke-Sql $pg 'c1_restore_2' "select count(*) from identity.users where id = '11111111-1111-1111-1111-111111111111'") -ne '0') { throw 'El usuario borrado reapareció' }
  Write-Host '   OK: 2 usuarios, 7 intentos, el usuario borrado no vuelve'

  Write-Host '== Caso 3: fail-closed si hay datos huérfanos de un usuario borrado'
  Invoke-Sql $pg 'c1drill' "insert into identity.erasure_log (user_id, erased_at) values ('22222222-2222-2222-2222-222222222222', now());" | Out-Null
  $b3 = New-Backup 'backups3'
  New-TargetDb 'c1_restore_3'
  $r3 = Restore-Backup -DumpName $b3.Dump.Name -OutDir 'backups3' -TargetDb 'c1_restore_3'
  if ($r3.Code -eq 0) { throw 'La restauración 3 debió fallar (fail-closed) y no falló' }
  Assert-Contains $r3.Output 'quedan datos de usuarios borrados' 'fail-closed'
  if ((Invoke-Sql $pg 'c1_restore_3' 'select count(*) from identity.users') -ne '2') { throw 'El fail-closed debió revertir el borrado de identity.users' }
  Write-Host '   OK: la restauración se detiene y la base destino no se abre'

  Write-Host ''
  Write-Host 'DRILL OK: copia cifrada, restauración, erasure_log y fail-closed verificados.'
} catch {
  $failed = $true
  Write-Host ''
  Write-Error $_
} finally {
  if ($Keep) {
    Write-Host "Conservados para depurar: contenedor=$pg red=$network tmp=$tmp"
  } else {
    Invoke-External -Exe 'docker' -Arguments @('rm', '-f', $pg) -AllowFail | Out-Null
    Invoke-External -Exe 'docker' -Arguments @('network', 'rm', $network) -AllowFail | Out-Null
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}

if ($failed) { exit 1 }
