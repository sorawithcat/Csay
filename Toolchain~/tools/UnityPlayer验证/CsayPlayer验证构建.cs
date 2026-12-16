#if UNITY_EDITOR
using System;
using System.IO;
using Csay.Unity;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;

public static class CsayPlayer验证构建
{
    private const string ScenePath = "Assets/CsayPlayerValidation.unity";

    public static void Prepare()
    {
        if (EditorUserBuildSettings.activeBuildTarget != BuildTarget.StandaloneWindows64 ||
            !BuildPipeline.IsBuildTargetSupported(BuildTargetGroup.Standalone, BuildTarget.StandaloneWindows64))
            throw new BuildFailedException("Unity 缺少 Windows x64 构建模块。");
        PlayerSettings.SetScriptingBackend(NamedBuildTarget.Standalone, ScriptingImplementation.CoreCLR);
        PlayerSettings.companyName = "CsayValidation";
        var project = Path.GetDirectoryName(Application.dataPath);
        PlayerSettings.productName = "Player-" + Directory.GetParent(project).Name;

        var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        var root = new GameObject("Csay Player Validation");
        var binding = new GameObject("Inspector Binding").transform;
        binding.SetParent(root.transform, false);
        var component = root.AddComponent<CsayHotBehaviour>();
        Set(component, "initialModule", Asset("Component.csaycomponent.dll.bytes"));
        var bytecode = new GameObject("Bytecode Rule").AddComponent<CsayHotScript>();
        Set(bytecode, "moduleName", "RuleBytecode");
        Set(bytecode, "initialModule", Asset("Rule.csaybc.json"));
        var assembly = new GameObject("DLL Rule").AddComponent<CsayHotScript>();
        Set(assembly, "moduleName", "RuleDll");
        Set(assembly, "initialDllModule", Asset("Rule.csayhot.dll.bytes"));
        var probe = root.AddComponent<CsayPlayer验证探针>();
        Set(probe, "component", component);
        Set(probe, "binding", binding);
        Set(probe, "bytecodeRule", bytecode);
        Set(probe, "dllRule", assembly);
        Set(probe, "componentSource", Asset("ComponentSource.txt"));
        Set(probe, "ruleSource", Asset("RuleSource.txt"));
        Set(probe, "spinSource", Asset("SpinSource.txt"));
        if (!EditorSceneManager.SaveScene(scene, ScenePath)) throw new BuildFailedException("无法保存验收场景。");
        AssetDatabase.SaveAssets();
        Debug.Log("CSAY_PLAYER_SETUP_OK");
    }

    public static void Build()
    {
        if (PlayerSettings.GetScriptingBackend(NamedBuildTarget.Standalone) != ScriptingImplementation.CoreCLR)
            throw new BuildFailedException("没有启用 CoreCLR。");
        const string option = "-csay-validation-build=";
        var path = Array.Find(Environment.GetCommandLineArgs(), arg => arg.StartsWith(option, StringComparison.Ordinal));
        if (path == null) throw new BuildFailedException("缺少 Player 输出路径。");
        var output = path.Substring(option.Length);
        Directory.CreateDirectory(Path.GetDirectoryName(output));
        var setting = "Csay.PlayerCompiler." + Path.GetDirectoryName(Application.dataPath);
        var slim = setting + ".Slim";
        var hadSetting = EditorPrefs.HasKey(setting);
        var hadSlim = EditorPrefs.HasKey(slim);
        var previous = EditorPrefs.GetBool(setting);
        var previousSlim = EditorPrefs.GetBool(slim);
        try
        {
            EditorPrefs.SetBool(setting, true);
            EditorPrefs.SetBool(slim, false);
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { ScenePath },
                locationPathName = output,
                target = BuildTarget.StandaloneWindows64,
                options = BuildOptions.None
            });
            if (report.summary.result != BuildResult.Succeeded)
                throw new BuildFailedException("Csay 验收 Player 构建失败：" + report.summary.result);
            Debug.Log("CSAY_PLAYER_BUILD_OK");
        }
        finally
        {
            if (hadSetting) EditorPrefs.SetBool(setting, previous);
            else EditorPrefs.DeleteKey(setting);
            if (hadSlim) EditorPrefs.SetBool(slim, previousSlim);
            else EditorPrefs.DeleteKey(slim);
        }
    }

    private static TextAsset Asset(string file) => AssetDatabase.LoadAssetAtPath<TextAsset>("Assets/" + file)
        ?? throw new BuildFailedException("Unity 没有导入 TextAsset：" + file);

    private static void Set(UnityEngine.Object target, string field, UnityEngine.Object value)
    {
        var properties = new SerializedObject(target);
        properties.FindProperty(field).objectReferenceValue = value;
        properties.ApplyModifiedPropertiesWithoutUndo();
    }

    private static void Set(UnityEngine.Object target, string field, string value)
    {
        var properties = new SerializedObject(target);
        properties.FindProperty(field).stringValue = value;
        properties.ApplyModifiedPropertiesWithoutUndo();
    }
}
#endif
