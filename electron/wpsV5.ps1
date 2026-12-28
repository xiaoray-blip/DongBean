# Only a fixed, hash-pinned automation client may run this worker.
# Payload is base64 JSON from stdin. Never evaluate strings from the caller.
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$stage='request'
function Require-True([bool]$ok) { if (-not $ok) {throw 'refused'} }
$owned=$false
$app=$null
$doc=$null
try {
    $job=ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())))
    Require-True ($job.action -in 'sheet','document')
    $sheet=$job.action -eq 'sheet'
    $kind=@{sheet='et';document='wps'}[$job.action]
    $clsid=@{sheet='{45540001-5750-5300-4B49-4E47534F4655}';document='{000209FF-0000-4b30-A977-D214852036FF}'}[$job.action]
    $local=[Environment]::CurrentDirectory
    $target=[IO.Path]::Combine($local,('report.'+@{sheet='xlsx';document='docx'}[$job.action]))
    $cancel=[IO.Path]::Combine($local,'cancel')
    Require-True ((Split-Path -Leaf $local) -match '^dongbean-app-[a-z0-9_-]{6}$' -and !(Test-Path -LiteralPath $target))
    $base=Join-Path ([Environment]::GetFolderPath('UserProfile')) 'AppData\Local\Kingsoft\WPS Office\12.1.0.30321\office6'
    $binary=$base+'\'+$kind+'.exe'
    $hostExe=$base+'\wps.exe'
    $service='"'+$hostExe+'" /prometheus /'+$kind+' /Automation'
    $stage='registration'
    $key=[Microsoft.Win32.Registry]::ClassesRoot.OpenSubKey("CLSID\$clsid")
    Require-True ($key.OpenSubKey('LocalServer32').GetValue('') -eq $service)
    Require-True (!$key.GetValue('AppID') -and !$key.OpenSubKey('TreatAs') -and !$key.OpenSubKey('InprocServer32') -and !$key.OpenSubKey('InprocHandler32') -and !$key.OpenSubKey('AutoConvertTo'))
    $stage='activation'
    $old=@((Get-Process -Name et,wps,wpp -ErrorAction SilentlyContinue).Id)
    $started=[DateTime]::Now
    $app=[Activator]::CreateInstance([Type]::GetTypeFromCLSID([Guid]$clsid,$true))
    $stage='process'
    # Only examine this launch's fresh worker and its new automation broker.
    $fresh=@(Get-Process -Name $kind -ErrorAction SilentlyContinue | Where-Object {
        $_.Id -notin $old -and $_.StartTime -ge $started -and $_.Path -eq $binary -and !$_.MainWindowHandle.ToInt64()
    } | ForEach-Object {
        Get-CimInstance Win32_Process -Filter ('ProcessId='+$_.Id)
    } | Where-Object {
        $_.CommandLine.StartsWith('"'+$binary+'" /'+$kind+' /from_prome /prome-pipe-token=kprometheus.'+$_.ParentProcessId+'.',[StringComparison]::OrdinalIgnoreCase) -and
        $_.CommandLine.EndsWith(' /Automation -Embedding',[StringComparison]::OrdinalIgnoreCase)
    })
    $stage='newworker'
    Require-True ($fresh.Count -eq 1)
    $worker=$fresh[0]
    $stage='broker'
    $broker=Get-CimInstance Win32_Process -Filter ('ProcessId='+$worker.ParentProcessId)
    Require-True ($broker.ProcessId -notin $old -and $broker.CreationDate -ge $started -and $broker.CommandLine -eq ($service+' -Embedding'))
    $stage='isolation'
    # No GetActiveObject, host-provided filenames, templates or open documents.
    $collection=if($sheet){,$app.Workbooks} else{,$app.Documents}
    function Guard-Worker([int]$expected) {
        $proc=Get-Process -Id $worker.ProcessId
        Require-True (!$app.Visible -and $app.Path -eq $base -and $collection.Count -eq $expected -and
            $proc.StartTime -ge $started -and $proc.Path -eq $binary -and !$proc.MainWindowHandle.ToInt64())
    }
    function Check-Cancel { Require-True (![IO.File]::Exists($cancel)) }
    Guard-Worker 0
    $owned=$true
    $stage='macro'
    $app.AutomationSecurity=3
    if([int]$app.AutomationSecurity -ne 3){$stage='msovalue'+[int]$app.AutomationSecurity;throw 'unavailable'}
    if($sheet){
        $app.EnableEvents=$false
        $app.DisplayAlerts=$false
        Require-True (!$app.EnableEvents)
    } else {$app.DisplayAlerts=0}
    $stage='blank'
    Check-Cancel
    if ($sheet) {$doc=$collection.Add(-4167)}
    else {$doc=$collection.Add()}
    Guard-Worker 1
    $stage='populate'
    if ($sheet){
        $table=$doc.Worksheets.Item(1)
        $table.Name='Results'
        $r=0
        foreach ($row in $job.rows) {
            Check-Cancel
            $r++; $c=0
            foreach ($item in $row.cells) {
                $c++
                $cell=$table.Cells.Item($r,$c)
                if($item.number) {
                    $cell.Value2=[double]::Parse($item.value,[Globalization.CultureInfo]::InvariantCulture)
                } else {
                    $cell.NumberFormat='@'
                    $cell.Value2=[string]$item.value
                }
                Require-True (!$cell.HasFormula)
            }
        }
        $table.UsedRange.Columns.ColumnWidth=22
        if ($r -gt 1) {
            $header=$table.Range($table.Cells.Item(1,1),$table.Cells.Item(1,$c))
            $header.Font.Bold=$true
            $header.Interior.Color=15264439
        }
    } else {
        $doc.Content.Text=([string]$job.parts[0]).Replace([char]10,[char]13)
        $doc.Content.Font.Size=12
        $title=$doc.Paragraphs.Item(1).Range
        $title.Font.Bold=$true
        $title.Font.Size=18
    }
    $stage='save'
    Check-Cancel
    Guard-Worker 1
    Require-True (!(Test-Path -LiteralPath $target))
    if($sheet) {$doc.SaveAs($target,51)}
    else {$doc.SaveAs($target,12)}
    Require-True ([IO.File]::Exists($target))
    $stage='close'
    Guard-Worker 1
    if($sheet){$doc.Close($false)}else{$doc.Close(0)}
    $doc=$null
    $stage='validate'
    Check-Cancel
    $file=Get-Item -LiteralPath $target
    Require-True ($file.Length -le 8388608 -and !($file.Attributes -band [IO.FileAttributes]::ReparsePoint))
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    Add-Type -AssemblyName System.IO.Compression
    # Edit a private memory copy. Never rewrite the WPS file on disk.
    $memory=New-Object IO.MemoryStream
    $bytes=[IO.File]::ReadAllBytes($target)
    $memory.Write($bytes,0,$bytes.Length)
    $memory.Position=0
    $package=[IO.Compression.ZipArchive]::new($memory,[IO.Compression.ZipArchiveMode]::Update,$true)
    try {
        $main=@{sheet='xl/workbook.xml';document='word/document.xml'}[$job.action]
        Require-True ($package.Entries.Count -lt 400 -and $null -ne $package.GetEntry($main))
        $total=0
        $settings=New-Object Xml.XmlReaderSettings
        $settings.DtdProcessing='Prohibit'
        $settings.XmlResolver=$null
        $settings.MaxCharactersInDocument=4194304
        foreach($entry in $package.Entries) {
            $total+=$entry.Length
            Require-True ($total -lt 16777216 -and $entry.FullName -notmatch '\.\.|[:\\]|^/|externalLinks|embeddings|activeX|\.bin$|vbaProject|customUI|\.exe$')
            if($entry.FullName -match '\.(xml|rels)$'){
                $stream=$entry.Open()
                $reader=[Xml.XmlReader]::Create($stream,$settings)
                try {
                    while($reader.Read()){
                        if($reader.NodeType -ne 'Element'){continue}
                        Require-True ($reader.LocalName -notin 'hyperlink','oleObject','attachedTemplate','altChunk','fldSimple','instrText')
                        if($reader.LocalName -eq 'Relationship'){
                            Require-True ($reader.GetAttribute('TargetMode') -ne 'External' -and $reader.GetAttribute('Target') -notmatch '[:\\]|^//')
                        }
                        if($sheet){Require-True ($reader.LocalName -ne 'f')}
                    }
                }finally{$reader.Dispose();$stream.Dispose()}
            }
        }
        $stage='privacy'
        foreach($name in 'docProps/core.xml','docProps/app.xml','docProps/custom.xml','xl/workbook.xml'){
            $entry=$package.GetEntry($name)
            if(!$entry){continue}
            $stream=$entry.Open()
            $reader=[Xml.XmlReader]::Create($stream,$settings)
            $xml=New-Object Xml.XmlDocument
            $xml.XmlResolver=$null
            try{$xml.Load($reader)}finally{$reader.Dispose();$stream.Dispose()}
            if($name -eq 'xl/workbook.xml'){
                foreach($node in @($xml.SelectNodes("//*[local-name()='AlternateContent' and .//*[local-name()='absPath']]"))){
                    [void]$node.ParentNode.RemoveChild($node)
                }
            } else {
                while($xml.DocumentElement.HasChildNodes){[void]$xml.DocumentElement.RemoveChild($xml.DocumentElement.FirstChild)}
            }
            $stream=$entry.Open()
            try{$stream.SetLength(0);$stream.Position=0;$xml.Save($stream)}finally{$stream.Dispose()}
        }
    }finally{$package.Dispose()}
    Check-Cancel
    $stage='return'
    Require-True ($memory.Length -le 8388608)
    $memory.Position=0
    $memory.CopyTo([Console]::OpenStandardOutput())
    $memory.Dispose()
} catch {
    [Console]::Error.Write($stage+' '+$_.InvocationInfo.ScriptLineNumber)
    exit 1
} finally {
    if($owned) {
        try {
            if($null -ne $doc) {
                Guard-Worker 1
                if($sheet){$doc.Close($false)}else{$doc.Close(0)}
            }
            Guard-Worker 0
            $app.Quit()
        } catch {}
    }
    if($app){[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app)}
}
