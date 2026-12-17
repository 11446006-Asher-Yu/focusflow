param(
    [Parameter(Mandatory = $true)][string]$EditorPath,
    [switch]$BuildWeb
)
$ErrorActionPreference = 'Stop'
$editor = Get-Item -LiteralPath $EditorPath
$version = $editor.VersionInfo.ProductVersion
$probe = Join-Path ([IO.Path]::GetTempPath()) ('FocusFlow-UnityProbe-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path (Join-Path $probe 'Assets/Editor'), (Join-Path $probe 'Packages'), (Join-Path $probe 'ProjectSettings') -Force | Out-Null
'm_EditorVersion: ' + ($version -split '_')[0] | Set-Content -LiteralPath (Join-Path $probe 'ProjectSettings/ProjectVersion.txt') -Encoding UTF8
'{"dependencies":{}}' | Set-Content -LiteralPath (Join-Path $probe 'Packages/manifest.json') -Encoding UTF8
@'
using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
public static class FocusFlowCompilerCheck
{
    public static void Run()
    {
        File.WriteAllText("compile-ok.txt", Application.unityVersion);
        Debug.Log("FOCUSFLOW_COMPILER_OK " + Application.unityVersion);
    }
    public static void BuildWeb()
    {
        Run();
        if (!BuildPipeline.IsBuildTargetSupported(BuildTargetGroup.WebGL, BuildTarget.WebGL))
            throw new InvalidOperationException("Web Build Support is not installed.");
        var scene = EditorSceneManager.NewScene(NewSceneSetup.DefaultGameObjects, NewSceneMode.Single);
        EditorSceneManager.SaveScene(scene, "Assets/Probe.unity");
        PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
        var report = BuildPipeline.BuildPlayer(new[] { "Assets/Probe.unity" }, "Build/Web", BuildTarget.WebGL, BuildOptions.None);
        if (report.summary.result != BuildResult.Succeeded) throw new InvalidOperationException(report.summary.result.ToString());
        File.WriteAllText("web-ok.txt", Application.unityVersion);
    }
}
'@ | Set-Content -LiteralPath (Join-Path $probe 'Assets/Editor/FocusFlowCompilerCheck.cs') -Encoding UTF8
$log = Join-Path $probe 'editor.log'
$method = if ($BuildWeb) { 'FocusFlowCompilerCheck.BuildWeb' } else { 'FocusFlowCompilerCheck.Run' }
$arguments = @('-batchmode', '-quit', '-projectPath', ('"' + $probe + '"'), '-executeMethod', $method, '-logFile', ('"' + $log + '"'))
Write-Output ('Probe: ' + $probe)
$process = Start-Process -FilePath $editor.FullName -ArgumentList $arguments -WindowStyle Hidden -PassThru
Write-Output ('Unity process: ' + $process.Id)
$process.WaitForExit()
$passed = (Test-Path -LiteralPath (Join-Path $probe 'compile-ok.txt')) -and (!$BuildWeb -or (Test-Path -LiteralPath (Join-Path $probe 'web-ok.txt')))
[pscustomobject]@{ Version = $version; ExitCode = $process.ExitCode; Passed = $passed; Log = $log } | ConvertTo-Json
if (!$passed) {
    Select-String -LiteralPath $log -Pattern 'blocked|NiceIO|error|Exception|failed|umbra' | Select-Object -Last 12 | ForEach-Object { $_.Line }
    exit 1
}
