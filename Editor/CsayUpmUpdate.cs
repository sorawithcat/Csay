#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Threading.Tasks;
using UnityEditor;
using UnityEditor.PackageManager.Requests;
using UnityEngine;

namespace Csay.UnityIntegration
{
internal static class CsayUpmUpdate
{
    private const string PackageName = "com.sorawithcat.csay";
    private const string Repository = "https://github.com/sorawithcat/Csay.git";
    private const string StableUrl = Repository + "#upm";
    private const string TagPrefix = "Csay-UPM-";
    private const string TagRef = "refs/tags/" + TagPrefix;
    private const string TagsUrl = "https://api.github.com/repos/sorawithcat/Csay/git/matching-refs/tags/" + TagPrefix;
    private const string Menu = "Csay/Package Manager/";
    private const string LatestKey = "Csay.Unity.Update.Latest";
    private const string AttemptedKey = "Csay.Unity.Update.Attempted";
    private const string StartedKey = "Csay.Unity.Update.Started";
    private static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
    private static Task<string> check;
    private static AddRequest installation;
    private static bool automaticInstallPending;
    private static bool announceCheckResult;
    private static bool? supported;
    private static string status;
    private static EditorWindow preferencesWindow;

    [DataContract]
    private sealed class ProjectManifest
    {
        [DataMember(Name = "dependencies")]
        public Dictionary<string, string> Dependencies { get; set; }
    }

    [Serializable]
    private sealed class TagList
    {
        public Tag[] refs = Array.Empty<Tag>();
    }

    [Serializable]
    private sealed class Tag
    {
        public string @ref = "";
    }

    private static string CheckPreference => "Csay.Unity.CheckUpdates." + CsayEditor.ProjectRoot;
    private static string InstallPreference => "Csay.Unity.AutoInstall." + CsayEditor.ProjectRoot;
    private static bool CheckOnStartup => EditorPrefs.GetBool(CheckPreference, true);
    private static bool AutoInstall => CheckOnStartup && EditorPrefs.GetBool(InstallPreference, false);

    [InitializeOnLoadMethod]
    private static void ScheduleStartupCheck()
    {
        if (Application.isBatchMode || Application.platform != RuntimePlatform.WindowsEditor) return;
        Http.DefaultRequestHeaders.UserAgent.ParseAdd("Csay-Unity");
        Http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
        EditorApplication.delayCall += () =>
        {
            if (!CheckOnStartup) return;
            if (SessionState.GetBool(StartedKey, false)) QueueAutomaticInstall();
            else StartCheck(announce: false);
        };
        AssemblyReloadEvents.beforeAssemblyReload += Http.Dispose;
    }

    private static bool SupportsUpdate => !CsayUpm.HasLegacyImporter && (supported ??= OfficialGitDependency() != null);

    private static string OfficialGitDependency()
    {
        var package = CsayUpm.Package;
        if (package.source != UnityEditor.PackageManager.PackageSource.Git || !TryVersion(package.version, out _)) return null;
        var manifest = Path.Combine(CsayEditor.ProjectRoot, "Packages", "manifest.json");
        if (!File.Exists(manifest)) return null;
        try
        {
            using var input = File.OpenRead(manifest);
            var serializer = new DataContractJsonSerializer(typeof(ProjectManifest),
                new DataContractJsonSerializerSettings { UseSimpleDictionaryFormat = true });
            var dependencies = (serializer.ReadObject(input) as ProjectManifest)?.Dependencies;
            return dependencies != null && dependencies.TryGetValue(PackageName, out var dependency) &&
                (dependency == StableUrl || dependency == GitUrl(package.version)) ? dependency : null;
        }
        catch (IOException) { return null; }
        catch (SerializationException) { return null; }
    }

    private static string GitUrl(string version) => Repository + "#" + TagPrefix + version;

    private static bool TryVersion(string value, out Version version) =>
        Version.TryParse(value, out version) && version.Build >= 0 && version.Revision == -1 && version.ToString() == value;

    private static string AvailableVersion()
    {
        var value = SessionState.GetString(LatestKey, "");
        return TryVersion(value, out var latest) && TryVersion(CsayUpm.Package.version, out var installed) && latest > installed
            ? value : null;
    }

    private static bool IsIdle => !EditorApplication.isCompiling && !EditorApplication.isUpdating &&
        !EditorApplication.isPlayingOrWillChangePlaymode && !CsayEditor.IsGenerating;

    internal static void DrawPreferences()
    {
        if (!SupportsUpdate) return;
        preferencesWindow = EditorWindow.focusedWindow;
        EditorGUILayout.Space();
        EditorGUILayout.LabelField("Package Manager 更新", EditorStyles.boldLabel);
        var startup = EditorGUILayout.Toggle("打开 Unity 时检查更新", CheckOnStartup);
        if (startup != CheckOnStartup)
        {
            EditorPrefs.SetBool(CheckPreference, startup);
            if (startup) StartCheck(announce: false);
        }
        using (new EditorGUI.DisabledScope(!startup))
        {
            var autoInstall = EditorPrefs.GetBool(InstallPreference, false);
            var selected = EditorGUILayout.Toggle("自动安装新版本", autoInstall);
            if (selected != autoInstall)
            {
                EditorPrefs.SetBool(InstallPreference, selected);
                if (selected) QueueAutomaticInstall();
            }
        }
        var version = AvailableVersion();
        using (new EditorGUI.DisabledScope(check != null || installation != null))
        {
            if (GUILayout.Button("检查更新")) CheckForUpdate();
            using (new EditorGUI.DisabledScope(version == null || !IsIdle))
                if (GUILayout.Button("安装可用更新")) InstallUpdate();
        }
        EditorGUILayout.LabelField("当前版本 " + CsayUpm.Package.version);
        if (status != null || version != null)
            EditorGUILayout.LabelField(status ?? "可更新到 " + version, EditorStyles.wordWrappedLabel);
    }

    [MenuItem(Menu + "检查更新", true)]
    private static bool CanCheck() => SupportsUpdate && check == null && installation == null;

    [MenuItem(Menu + "检查更新")]
    private static void CheckForUpdate() => StartCheck(announce: true);

    private static void StartCheck(bool announce)
    {
        if (!CanCheck()) return;
        announceCheckResult = announce;
        status = "正在检查 Csay 更新…";
        try
        {
            check = Http.GetStringAsync(TagsUrl);
            StartPolling();
        }
        catch (Exception error) { ReportFailure("检查 Csay 更新失败", error.Message); }
    }

    [MenuItem(Menu + "安装可用更新", true)]
    private static bool CanInstall() => CanCheck() && IsIdle && AvailableVersion() != null;

    [MenuItem(Menu + "安装可用更新")]
    private static void InstallUpdate()
    {
        if (!CanInstall()) return;
        var version = AvailableVersion();
        automaticInstallPending = false;
        var dependency = OfficialGitDependency();
        if (dependency == null)
        {
            supported = false;
            Debug.LogWarning("Csay 的包来源已变更，请在 Package Manager 中检查当前依赖。");
            return;
        }

        SessionState.SetString(AttemptedKey, version);
        try
        {
            installation = UnityEditor.PackageManager.Client.Add(dependency == StableUrl ? StableUrl : GitUrl(version));
            status = "正在安装 Csay " + version + "…";
            StartPolling();
        }
        catch (Exception error)
        {
            ReportFailure("启动 Csay 更新失败", error.Message);
        }
    }

    private static void QueueAutomaticInstall()
    {
        if (!AutoInstall || !SupportsUpdate) return;
        var version = AvailableVersion();
        automaticInstallPending = version != null && SessionState.GetString(AttemptedKey, "") != version;
        if (automaticInstallPending) StartPolling();
    }

    private static void StartPolling()
    {
        EditorApplication.update -= Poll;
        EditorApplication.update += Poll;
    }

    private static void Poll()
    {
        if (check != null && check.IsCompleted) FinishCheck();
        if (installation != null && installation.IsCompleted)
        {
            var operation = installation;
            installation = null;
            if (operation.Status == UnityEditor.PackageManager.StatusCode.Success)
            {
                status = "已安装 Csay " + operation.Result.version;
                SessionState.EraseString(LatestKey);
                Debug.Log(status);
            }
            else ReportFailure("安装 Csay 更新失败", operation.Error?.message ?? operation.Status.ToString());
            if (preferencesWindow != null) preferencesWindow.Repaint();
        }

        if (automaticInstallPending && !AutoInstall) automaticInstallPending = false;
        if (automaticInstallPending && check == null && installation == null && IsIdle)
        {
            automaticInstallPending = false;
            InstallUpdate();
        }
        if (check == null && installation == null && !automaticInstallPending) EditorApplication.update -= Poll;
    }

    private static void FinishCheck()
    {
        var response = check;
        check = null;
        SessionState.SetBool(StartedKey, true);
        try
        {
            var body = response.GetAwaiter().GetResult().Trim();
            if (!body.StartsWith("[", StringComparison.Ordinal)) throw new FormatException("版本列表格式无效。");
            var tags = JsonUtility.FromJson<TagList>("{\"refs\":" + body + "}").refs;
            Version newest = null;
            foreach (var tag in tags)
            {
                var name = tag?.@ref;
                if (name != null && name.StartsWith(TagRef, StringComparison.Ordinal) &&
                    TryVersion(name.Substring(TagRef.Length), out var version) && (newest == null || version > newest)) newest = version;
            }
            SessionState.SetString(LatestKey, newest?.ToString() ?? "");
            var available = AvailableVersion();
            status = available == null ? "当前已是最新版本。" : "可更新到 " + available;
            if (available != null) Debug.Log("Csay " + status + "。在「Csay → Package Manager → 安装可用更新」安装。");
            else if (announceCheckResult) Debug.Log("Csay " + CsayUpm.Package.version + " 已是最新版本。");
            QueueAutomaticInstall();
        }
        catch (Exception error) { ReportFailure("检查 Csay 更新失败", error.Message); }
        if (preferencesWindow != null) preferencesWindow.Repaint();
    }

    private static void ReportFailure(string message, string detail)
    {
        status = message + "：" + detail;
        Debug.LogWarning(status);
    }
}
}
#endif
